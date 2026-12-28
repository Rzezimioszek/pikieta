//! Raster otwarty bez wczytywania: opis, statystyki, kafle, wartości w punktach.

use serde_json::{json, Value};
use terrio::crs::SpatialRef;
use terrio::formats::RasterDriver;
use terrio::ops::warp::{warp_lazy, Nodata, WarpOptions};
use terrio::ops::Resampling;
use terrio::raster::DataType;
use terrio::sparse::SparseFile;
use terrio::tiles::TileArchive;
use terrio::{LazyRaster, RasterDataset, ResampledReadOptions, Window, WindowOptions};

use crate::paint::{paint, Mode, Paint, Pixels};
use crate::{epsg_of, err, exact, impossible, overlap, rebox, srs, Tile};

/// Najwięcej komórek czytanych naraz do pamięci.
#[cfg(target_family = "wasm")]
pub(crate) const MAX_CELLS: usize = 60_000_000;
#[cfg(not(target_family = "wasm"))]
pub(crate) const MAX_CELLS: usize = 400_000_000;

/// Komunikat, po którym interfejs otwiera plik jako warstwę obiektów.
pub const VECTOR_TILES: &str = "Plik ma kafle wektorowe, a nie obrazy.";

fn is_archive(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n.ends_with(".mbtiles") || n.ends_with(".pmtiles")
}

pub struct Raster {
    pub(crate) src: LazyRaster,
    pub(crate) crs: SpatialRef,
    /// Układ przyjęty, bo plik go nie podaje.
    pub assumed: bool,
    /// Plik, którego bajty dostarcza przeglądarka.
    pub sparse: Option<SparseFile>,
    stats: Vec<Option<Stats>>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stats {
    pub min: f64,
    pub max: f64,
    /// Percentyle 2 i 98: pojedyncze skrajne wartości nie psują rozciągnięcia.
    pub low: f64,
    pub high: f64,
    /// Policzone ze wszystkich komórek, a nie z próbki.
    pub exact: bool,
}

impl Raster {
    /// Otwiera plik z dysku albo (z cechą `remote`) z adresu.
    #[cfg(not(target_family = "wasm"))]
    pub fn open_path(path: &str, fallback: Option<u32>) -> Result<Self, String> {
        if is_archive(path) {
            return Self::archive(TileArchive::open(path).map_err(err)?, fallback, None);
        }
        if let Some(b) = crate::tables::fixed_file(path) {
            return Self::open_bytes(b, path, fallback);
        }
        Self::new(terrio::open_raster_lazy(path).map_err(err)?, fallback, None)
    }

    pub fn open_bytes(
        mut bytes: Vec<u8>,
        name: &str,
        fallback: Option<u32>,
    ) -> Result<Self, String> {
        if is_archive(name) {
            return Self::archive(TileArchive::from_bytes(bytes).map_err(err)?, fallback, None);
        }
        crate::tables::fix_bytes(&mut bytes);
        let r = terrio::memory::open_raster_lazy_bytes(bytes, name).map_err(err)?;
        Self::new(r, fallback, None)
    }

    /// Obraz z treścią pliku WLD.
    pub fn open_with_world(
        bytes: Vec<u8>,
        name: &str,
        text: &str,
        fallback: Option<u32>,
    ) -> Result<Self, String> {
        let mut r = terrio::memory::open_raster_lazy_bytes(bytes, name).map_err(err)?;
        if r.has_geo_transform() {
            return Self::new(r, fallback, None);
        }
        let place = crate::scan::world(text).ok_or("Plik WLD (JGW, PGW…) nie ma sześciu liczb.")?;
        if matches!(r.driver(), RasterDriver::PNG | RasterDriver::JPEG) {
            return Self::picture(r, place, fallback);
        }
        let (w, h) = (r.width(), r.height());
        fits(w, h, r.band_count())?;
        let mut ds = r
            .read_window(Window::full(w, h), &WindowOptions::default())
            .map_err(err)?;
        ds.set_geo_transform(place);
        Self::new(LazyRaster::from(ds), fallback, None)
    }

    /// Plik czytany kawałkami, które dostarcza wołający.
    pub fn open_sparse(
        file: SparseFile,
        name: &str,
        fallback: Option<u32>,
    ) -> Result<Self, String> {
        if is_archive(name) {
            let a = TileArchive::from_sparse(file.clone()).map_err(err)?;
            return Self::archive(a, fallback, Some(file));
        }
        crate::tables::fix_sparse(&file)?;
        let r = LazyRaster::from_sparse(file.clone())
            .map_err(err)?
            .ok_or("Tylko GeoTIFF da się czytać po kawałku.")?;
        Self::new(r, fallback, Some(file))
    }

    /// Archiwum kafli (MBTiles, PMTiles) z obrazami; poziomy powiększenia są jego piramidą.
    fn archive(
        a: TileArchive,
        fallback: Option<u32>,
        sparse: Option<SparseFile>,
    ) -> Result<Self, String> {
        if a.is_vector() {
            return Err(VECTOR_TILES.into());
        }
        Self::new(
            LazyRaster::from_tile_archive(a).map_err(err)?,
            fallback,
            sparse,
        )
    }

    fn new(
        src: LazyRaster,
        fallback: Option<u32>,
        sparse: Option<SparseFile>,
    ) -> Result<Self, String> {
        if !src.has_geo_transform() {
            return Err(crate::scan::NO_PLACE.into());
        }
        if matches!(src.driver(), RasterDriver::PNG | RasterDriver::JPEG) {
            let place = src.geo_transform();
            return Self::picture(src, place, fallback);
        }
        let mut crs = src.crs().clone();
        let e = src.extent();
        let assumed = crs.is_unknown() || impossible(&crs, &[e.x_min, e.y_min, e.x_max, e.y_max]);
        if assumed {
            if let Some(code) = fallback {
                crs = srs(code)?;
            }
        }
        let bands = src.band_count();
        Ok(Raster {
            src,
            crs,
            assumed,
            sparse,
            stats: vec![None; bands],
        })
    }

    /// Zmienia układ rastra, którego plik nie podaje (siatka ASCII).
    pub fn set_epsg(&mut self, epsg: u32) -> Result<(), String> {
        self.crs = srs(epsg)?;
        Ok(())
    }

    pub fn epsg(&self) -> Option<u32> {
        epsg_of(&self.crs)
    }

    /// `[zachód, południe, wschód, północ]` w układzie rastra.
    pub fn extent(&self) -> [f64; 4] {
        let e = self.src.extent();
        [e.x_min, e.y_min, e.x_max, e.y_max]
    }

    pub fn cell(&self) -> [f64; 2] {
        let g = self.src.geo_transform();
        [g[1].hypot(g[4]), g[2].hypot(g[5])]
    }

    fn nodata(&self, band: usize) -> Option<f64> {
        let each = self.src.band_nodata_values();
        each.get(band - 1).copied().flatten().or(self.src.nodata())
    }

    pub fn info(&self) -> Value {
        let bands: Vec<Value> = (1..=self.src.band_count())
            .map(|b| {
                let m = self.src.band_metadata().get(b - 1);
                json!({
                    "type": self.src.band_data_type(b - 1).as_str(),
                    "nodata": self.nodata(b).filter(|v| v.is_finite()),
                    "name": m.and_then(|m| m.description.clone()),
                })
            })
            .collect();
        json!({
            "width": self.src.width(),
            "height": self.src.height(),
            "bands": bands,
            "epsg": self.epsg(),
            "crs": self.crs.name(),
            "assumed": self.assumed,
            "extent": self.extent(),
            "cell": self.cell(),
            "overviews": self.src.overviews().len(),
            "palette": !self.src.color_table().is_empty(),
            "alpha": self.src.alpha_band(),
            "format": self.src.driver().name(),
        })
    }

    /// Statystyki kanału: ze wszystkich komórek, gdy jest ich mało, inaczej z próbki.
    pub fn stats(&mut self, band: usize) -> Result<Stats, String> {
        if band == 0 || band > self.stats.len() {
            return Err(format!("Raster nie ma kanału {band}."));
        }
        if let Some(s) = self.stats[band - 1] {
            return Ok(s);
        }
        const EXACT: usize = 4_000_000;
        const SIDE: usize = 1024;
        let (w, h) = (self.src.width(), self.src.height());
        // Kafle całego kraju mają więcej pikseli, niż mieści liczba 32-bitowa.
        let exact = w.saturating_mul(h) <= EXACT;
        let ds = if exact {
            let o = WindowOptions {
                bands: vec![band],
                overview: None,
            };
            self.src.read_window(Window::full(w, h), &o)
        } else {
            let k = (w.max(h) as f64 / SIDE as f64).max(1.0);
            self.src.read_resampled(&ResampledReadOptions {
                bands: vec![band],
                size: (
                    ((w as f64 / k) as usize).max(1),
                    ((h as f64 / k) as usize).max(1),
                ),
                ..Default::default()
            })
        }
        .map_err(err)?;
        let no = self.nodata(band);
        let mut v: Vec<f64> = ds
            .raster
            .data
            .iter_f64()
            .filter(|x| x.is_finite() && Some(*x) != no)
            .collect();
        if v.is_empty() {
            return Err("Kanał rastra nie ma danych.".into());
        }
        let (min, max) = v.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |a, x| {
            (a.0.min(*x), a.1.max(*x))
        });
        let mut at = |q: f64| {
            let k = ((v.len() - 1) as f64 * q).round() as usize;
            *v.select_nth_unstable_by(k, f64::total_cmp).1
        };
        let s = Stats {
            min,
            max,
            low: at(0.02),
            high: at(0.98),
            exact,
        };
        self.stats[band - 1] = Some(s);
        Ok(s)
    }

    /// Styl dla świeżo wczytanego rastra: zdjęcie w kolorach, paleta z pliku albo rzeźba terenu.
    pub fn default_paint(&mut self) -> Result<Value, String> {
        let n = self.src.band_count();
        let byte = self.src.data_type() == DataType::U8;
        if !self.src.color_table().is_empty() {
            return Ok(json!({ "mode": "palette", "bands": [1] }));
        }
        let color = n - usize::from(self.src.alpha_band().is_some());
        if color >= 3 {
            let mut range = Vec::new();
            for b in 1..=3 {
                range.push(if byte {
                    json!([0, 255])
                } else {
                    let s = self.stats(b)?;
                    json!([s.low, s.high])
                });
            }
            return Ok(json!({ "mode": "rgb", "bands": [1, 2, 3], "range": range }));
        }
        let s = self.stats(1)?;
        Ok(if byte {
            json!({ "mode": "ramp", "bands": [1], "range": [[0, 255]], "colors": ["#000000", "#ffffff"] })
        } else {
            json!({ "mode": "relief", "bands": [1], "range": [[s.low, s.high]], "exaggeration": 3 })
        })
    }

    /// Kafel RGBA; `None`, gdy raster na niego nie zachodzi.
    pub fn tile(&mut self, t: Tile, p: &Paint) -> Result<Option<Vec<u8>>, String> {
        t.check()?;
        let to = srs(t.epsg)?;
        let area = rebox(t.bbox, &to, &self.crs);
        if !area.is_some_and(|a| overlap(&a, &self.extent())) {
            return Ok(None);
        }
        let cell = [
            (t.bbox[2] - t.bbox[0]) / t.width as f64,
            (t.bbox[3] - t.bbox[1]) / t.height as f64,
        ];
        let b = [
            t.bbox[0] - cell[0],
            t.bbox[1] - cell[1],
            t.bbox[2] + cell[0],
            t.bbox[3] + cell[1],
        ];
        // Numerów palety nie wolno uśredniać, a zdjęcie i teren z bliska mają być gładkie.
        let coarse = cell[0] > self.cell()[0] * 1.5 && t.epsg == self.epsg().unwrap_or(0);
        let resampling = match p.mode {
            Mode::Palette => Resampling::Nearest,
            _ if coarse => Resampling::Average,
            _ => Resampling::Bilinear,
        };
        let nodata: Vec<Option<f64>> = (1..=self.src.band_count())
            .map(|b| self.nodata(b))
            .collect();
        let o = WarpOptions {
            src_srs: Some(exact(&self.crs)),
            dst_srs: Some(exact(&to)),
            extent: Some((b[0], b[1], b[2], b[3])),
            size: Some((t.width + 2, t.height + 2)),
            resampling,
            src_nodata: Nodata::PerBand(nodata),
            dst_nodata: Nodata::Values(vec![f64::NAN]),
            output_type: Some(DataType::F32),
            ..Default::default()
        };
        let ds = warp_lazy(&mut self.src, &o).map_err(err)?;
        let n = (t.width + 2) * (t.height + 2);
        let mut bands: Vec<Vec<f32>> = split(&ds, n);
        // Przezroczyste piksele zdjęcia: kanał alfa zamienia je na brak danych.
        if let Some(a) = self.src.alpha_band().filter(|a| *a <= bands.len()) {
            let mask: Vec<bool> = bands[a - 1]
                .iter()
                .map(|v| v.is_nan() || *v <= 0.0)
                .collect();
            for b in &mut bands {
                for (v, off) in b.iter_mut().zip(&mask) {
                    if *off {
                        *v = f32::NAN;
                    }
                }
            }
        }
        let metres = if srs(t.epsg)?.is_geographic() {
            111_320.0
        } else {
            1.0
        };
        let px = Pixels {
            width: t.width,
            height: t.height,
            bands,
            cell: cell.map(|c| c * metres),
        };
        Ok(Some(paint(&px, p, self.src.color_table())))
    }

    /// Uchwyt do czytania pasami. Raster bez układu w pliku trzeba wczytać, żeby nadać mu przyjęty układ.
    pub fn handle(&mut self) -> Result<LazyRaster, String> {
        if self.assumed {
            return Ok(LazyRaster::from(self.whole()?));
        }
        Ok(self.src.shared())
    }

    pub fn crs(&self) -> &SpatialRef {
        &self.crs
    }

    pub fn band_count(&self) -> usize {
        self.src.band_count()
    }

    /// Wartości kanału w punktach układu `epsg`: interpolacja dwuliniowa między środkami komórek, a gdy
    /// w sąsiedztwie brakuje danych, wartość komórki z punktem. `NaN` poza rastrem.
    pub fn values(
        &mut self,
        band: usize,
        points: &[[f64; 2]],
        epsg: u32,
    ) -> Result<Vec<f64>, String> {
        self.values_with(band, points, epsg, true)
    }

    /// Jak [`Self::values`]; bez `smooth` wartość komórki, w której leży punkt.
    pub fn values_with(
        &mut self,
        band: usize,
        points: &[[f64; 2]],
        epsg: u32,
        smooth: bool,
    ) -> Result<Vec<f64>, String> {
        let at = self.cells_of(points, epsg)?;
        let take = if smooth { Take::Smooth } else { Take::Cell };
        self.values_at(band, &at, take)
    }

    fn values_at(
        &mut self,
        band: usize,
        at: &[Option<[f64; 2]>],
        take: Take,
    ) -> Result<Vec<f64>, String> {
        let mut out = vec![f64::NAN; at.len()];
        let idx: Vec<usize> = (0..at.len()).filter(|&i| at[i].is_some()).collect();
        self.fill_values(band, at, &idx, take, &mut out)?;
        Ok(out)
    }

    /// Jak [`Self::values_with`] na kilku rastrach, np. sąsiednich arkuszach. Gdzie się nakładają, wygrywa pierwszy,
    /// a między skrajnymi komórkami dwóch arkuszy wartość jest interpolowana, jakby były jednym rastrem.
    pub fn values_across(
        rasters: &mut [&mut Raster],
        band: usize,
        points: &[[f64; 2]],
        epsg: u32,
        smooth: bool,
    ) -> Result<Vec<f64>, String> {
        if let Some(n) = rasters.iter().map(|r| r.band_count()).find(|n| band > *n) {
            return Err(format!("Raster ma kanałów: {n}."));
        }
        if let [one] = rasters {
            return one.values_with(band, points, epsg, smooth);
        }
        let mut out = vec![f64::NAN; points.len()];
        let from = srs(epsg)?;
        if smooth {
            Self::first_of(rasters, band, points, &from, Take::Inside, &mut out)?;
            Self::seams(rasters, band, points, &from, &mut out)?;
        }
        Self::first_of(rasters, band, points, &from, Take::Cell, &mut out)?;
        Ok(out)
    }

    /// Uzupełnia brakujące wartości `out` z kolejnych rastrów.
    fn first_of(
        rasters: &mut [&mut Raster],
        band: usize,
        points: &[[f64; 2]],
        from: &SpatialRef,
        take: Take,
        out: &mut [f64],
    ) -> Result<(), String> {
        for r in rasters {
            let left: Vec<usize> = (0..out.len()).filter(|&i| out[i].is_nan()).collect();
            if left.is_empty() {
                break;
            }
            let p: Vec<[f64; 2]> = left.iter().map(|&i| points[i]).collect();
            let at = r.cells_from(&p, from)?;
            for (i, v) in left.into_iter().zip(r.values_at(band, &at, take)?) {
                out[i] = v;
            }
        }
        Ok(())
    }

    /// Punkty przy krawędzi arkusza: brakujące z czterech komórek wokół punktu leżą na innym arkuszu.
    fn seams(
        rasters: &mut [&mut Raster],
        band: usize,
        points: &[[f64; 2]],
        from: &SpatialRef,
        out: &mut [f64],
    ) -> Result<(), String> {
        for k in 0..rasters.len() {
            let left: Vec<usize> = (0..out.len()).filter(|&i| out[i].is_nan()).collect();
            let p: Vec<[f64; 2]> = left.iter().map(|&i| points[i]).collect();
            let at = rasters[k].cells_from(&p, from)?;
            let g = rasters[k].src.geo_transform();
            // Raster bez opisu układu leży w układzie punktów.
            let own = if rasters[k].crs.is_unknown() {
                from.clone()
            } else {
                rasters[k].crs.clone()
            };
            let mut corners = Vec::new();
            let mut found = Vec::new();
            for (i, c) in left.into_iter().zip(at) {
                let Some([c, r]) = c else { continue };
                let (c0, r0) = ((c - 0.5).floor(), (r - 0.5).floor());
                found.push((i, c - 0.5 - c0, r - 0.5 - r0));
                for (dc, dr) in [(0.5, 0.5), (1.5, 0.5), (0.5, 1.5), (1.5, 1.5)] {
                    let (c, r) = (c0 + dc, r0 + dr);
                    corners.push([g[0] + c * g[1] + r * g[2], g[3] + c * g[4] + r * g[5]]);
                }
            }
            let mut v = vec![f64::NAN; corners.len()];
            Self::first_of(rasters, band, &corners, &own, Take::Cell, &mut v)?;
            for ((i, tx, ty), v) in found.into_iter().zip(v.as_chunks::<4>().0) {
                out[i] = bilinear(v, tx, ty);
            }
        }
        Ok(())
    }

    /// Położenie punktów układu `epsg` w komórkach (kolumna, wiersz); `None` poza rastrem.
    pub fn cells_of(
        &self,
        points: &[[f64; 2]],
        epsg: u32,
    ) -> Result<Vec<Option<[f64; 2]>>, String> {
        self.cells_from(points, &srs(epsg)?)
    }

    fn cells_from(
        &self,
        points: &[[f64; 2]],
        from: &SpatialRef,
    ) -> Result<Vec<Option<[f64; 2]>>, String> {
        let same = from.same_as(&self.crs) || self.crs.is_unknown();
        let t = (!same)
            .then(|| terrio::crs::Transformer::new(&exact(from), &exact(&self.crs)))
            .transpose()
            .map_err(err)?;
        let inv =
            invert(&self.src.geo_transform()).ok_or("Raster ma niepoprawną georeferencję.")?;
        Ok(points
            .iter()
            .map(|p| {
                let (x, y) = match &t {
                    Some(t) => t.transform(p[0], p[1]).ok()?,
                    None => (p[0], p[1]),
                };
                let c = inv[0] + x * inv[1] + y * inv[2];
                let r = inv[3] + x * inv[4] + y * inv[5];
                let inside = c >= 0.0
                    && r >= 0.0
                    && c <= self.src.width() as f64
                    && r <= self.src.height() as f64;
                inside.then_some([c, r])
            })
            .collect())
    }

    /// Czyta jedno okno na grupę punktów leżących blisko siebie; rozległą grupę dzieli na pół.
    fn fill_values(
        &mut self,
        band: usize,
        at: &[Option<[f64; 2]>],
        idx: &[usize],
        take: Take,
        out: &mut [f64],
    ) -> Result<(), String> {
        const WINDOW: usize = 1_000_000;
        let mut b = [
            f64::INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::NEG_INFINITY,
        ];
        for p in idx.iter().filter_map(|&i| at[i]) {
            b = [
                b[0].min(p[0]),
                b[1].min(p[1]),
                b[2].max(p[0]),
                b[3].max(p[1]),
            ];
        }
        if idx.is_empty() {
            return Ok(());
        }
        let (w, h) = (self.src.width(), self.src.height());
        let x0 = (b[0] - 1.0).max(0.0) as usize;
        let y0 = (b[1] - 1.0).max(0.0) as usize;
        let (x1, y1) = ((b[2] as usize + 2).min(w), (b[3] as usize + 2).min(h));
        if (x1 - x0) * (y1 - y0) > WINDOW && idx.len() > 1 {
            let (l, r) = idx.split_at(idx.len() / 2);
            self.fill_values(band, at, l, take, out)?;
            return self.fill_values(band, at, r, take, out);
        }
        let win = Window::new(x0, y0, x1 - x0, y1 - y0);
        let o = WindowOptions {
            bands: vec![band],
            overview: None,
        };
        let ds = self.src.read_window(win, &o).map_err(err)?;
        let no = self.nodata(band);
        let get = |c: isize, r: isize| -> f64 {
            let (c, r) = (c - x0 as isize, r - y0 as isize);
            if c < 0 || r < 0 || c >= win.width as isize || r >= win.height as isize {
                return f64::NAN;
            }
            let v = ds.raster.data.get_f64(r as usize * win.width + c as usize);
            if Some(v) == no || !v.is_finite() {
                f64::NAN
            } else {
                v
            }
        };
        for &i in idx {
            let Some([fc, fr]) = at[i] else { continue };
            let (cx, cy) = (fc - 0.5, fr - 0.5);
            let (c0, r0) = (cx.floor() as isize, cy.floor() as isize);
            let (tx, ty) = (cx - c0 as f64, cy - r0 as f64);
            let v = [
                get(c0, r0),
                get(c0 + 1, r0),
                get(c0, r0 + 1),
                get(c0 + 1, r0 + 1),
            ];
            let missing = v.iter().any(|x| x.is_nan());
            out[i] = if take == Take::Cell || (take == Take::Smooth && missing) {
                get(
                    (fc.floor() as isize).min(w as isize - 1),
                    (fr.floor() as isize).min(h as isize - 1),
                )
            } else {
                bilinear(&v, tx, ty)
            };
        }
        Ok(())
    }

    /// Cały raster w pamięci, z układem; błąd, gdy jest za duży.
    pub fn whole(&mut self) -> Result<RasterDataset, String> {
        let (w, h) = (self.src.width(), self.src.height());
        fits(w, h, self.src.band_count())?;
        let mut ds = self
            .src
            .read_window(Window::full(w, h), &WindowOptions::default())
            .map_err(err)?;
        ds.raster.crs = self.crs.to_crs_info();
        Ok(ds)
    }
}

/// Skąd bierze się wartość w punkcie.
#[derive(Clone, Copy, PartialEq)]
enum Take {
    /// Komórka, w której leży punkt.
    Cell,
    /// Interpolacja, a przy krawędzi i obok braku danych sama komórka.
    Smooth,
    /// Tylko interpolacja z czterech komórek.
    Inside,
}

fn bilinear(v: &[f64; 4], tx: f64, ty: f64) -> f64 {
    (v[0] * (1.0 - tx) + v[1] * tx) * (1.0 - ty) + (v[2] * (1.0 - tx) + v[3] * tx) * ty
}

/// Czy raster zmieści się w pamięci.
pub fn fits(w: usize, h: usize, bands: usize) -> Result<(), String> {
    let cells = w.saturating_mul(h).saturating_mul(bands);
    if cells > MAX_CELLS {
        return Err(format!(
            "Ta operacja trzyma raster w pamięci: {} mln komórek to za dużo (najwyżej {} mln). Najpierw przytnij go albo zmniejsz rozdzielczość.",
            cells / 1_000_000,
            MAX_CELLS / 1_000_000
        ));
    }
    Ok(())
}

/// Przekształcenie ze współrzędnych na kolumnę i wiersz.
fn invert(g: &[f64; 6]) -> Option<[f64; 6]> {
    let d = g[1] * g[5] - g[2] * g[4];
    if d == 0.0 || !d.is_finite() {
        return None;
    }
    Some([
        (g[2] * g[3] - g[0] * g[5]) / d,
        g[5] / d,
        -g[2] / d,
        (g[0] * g[4] - g[1] * g[3]) / d,
        -g[4] / d,
        g[1] / d,
    ])
}

fn split(ds: &RasterDataset, n: usize) -> Vec<Vec<f32>> {
    match ds.raster.data.as_f32_slice() {
        Some(v) => v.chunks(n).map(<[f32]>::to_vec).collect(),
        None => {
            let v: Vec<f32> = ds.raster.data.iter_f64().map(|x| x as f32).collect();
            v.chunks(n).map(<[f32]>::to_vec).collect()
        }
    }
}
