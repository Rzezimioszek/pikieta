//! Skany bez georeferencji: podgląd w pikselach i kalibracja do GeoTIFF. Tutaj też obrazy PNG i JPEG
//! z plikiem WLD (JGW, PGW…), które od razu mają swoje miejsce na mapie.

use pikieta_calc::georef::{read_points, GeoKind, Georef};
use serde_json::{json, Value};
use terrio::raster::{CrsInfo, DataType, Raster as Pixels, RasterConfig, RasterData};
use terrio::{LazyRaster, RasterDataset, RasterWriteOptions, Window, WindowOptions};

use crate::process::Made;
use crate::raster::Raster;
use crate::{err, Tile};

/// Komunikat, po którym program proponuje kalibrację.
pub const NO_PLACE: &str = "Raster nie ma georeferencji, więc nie wiadomo, gdzie leży.";

/// Najwięcej bajtów obrazu w pamięci (kanały mają po jednym bajcie).
#[cfg(target_family = "wasm")]
const MAX_BYTES: usize = 240_000_000;
#[cfg(not(target_family = "wasm"))]
const MAX_BYTES: usize = 1_300_000_000;

fn fits(w: usize, h: usize, bands: usize, hint: &str) -> Result<(), String> {
    let n = w.saturating_mul(h).saturating_mul(bands);
    if n > MAX_BYTES {
        return Err(format!(
            "Obraz {w} × {h} zająłby {} MB pamięci (najwyżej {} MB). {hint}",
            n / 1_000_000,
            MAX_BYTES / 1_000_000
        ));
    }
    Ok(())
}

/// Obraz z pomniejszeniami o połowę; kanały jeden za drugim.
pub struct Scan {
    /// 1: odcienie szarości, 3: kolory.
    bands: usize,
    levels: Vec<Level>,
}

struct Level {
    width: usize,
    height: usize,
    data: Vec<u8>,
}

impl Level {
    /// Barwa w miejscu (piksele poziomu, środek pierwszego to 0,5), dwuliniowo; `None` poza obrazem.
    fn at(&self, bands: usize, x: f64, y: f64, smooth: bool) -> Option<[u8; 3]> {
        let (w, h) = (self.width, self.height);
        if !(x >= 0.0 && y >= 0.0 && x < w as f64 && y < h as f64) {
            return None;
        }
        let mut out = [0u8; 3];
        if !smooth {
            let i = y as usize * w + x as usize;
            for (b, o) in out.iter_mut().enumerate().take(bands) {
                *o = self.data[b * w * h + i];
            }
        } else {
            let (x, y) = ((x - 0.5).max(0.0), (y - 0.5).max(0.0));
            let (c, r) = (x as usize, y as usize);
            let (c1, r1) = ((c + 1).min(w - 1), (r + 1).min(h - 1));
            let (fx, fy) = ((x - c as f64) as f32, (y - r as f64) as f32);
            for (b, o) in out.iter_mut().enumerate().take(bands) {
                let v = |r: usize, c: usize| f32::from(self.data[b * w * h + r * w + c]);
                let top = v(r, c) + (v(r, c1) - v(r, c)) * fx;
                let low = v(r1, c) + (v(r1, c1) - v(r1, c)) * fx;
                *o = (top + (low - top) * fy + 0.5) as u8;
            }
        }
        if bands == 1 {
            out = [out[0]; 3];
        }
        Some(out)
    }

    fn half(&self, bands: usize) -> Level {
        let (w, h) = (self.width, self.height);
        let (width, height) = (w.div_ceil(2), h.div_ceil(2));
        let mut data = Vec::with_capacity(width * height * bands);
        for band in self.data.chunks(w * h) {
            for r in 0..height {
                let (a, b) = (2 * r * w, (2 * r + 1).min(h - 1) * w);
                for c in 0..width {
                    let (x, y) = (2 * c, (2 * c + 1).min(w - 1));
                    let s = u16::from(band[a + x])
                        + u16::from(band[a + y])
                        + u16::from(band[b + x])
                        + u16::from(band[b + y]);
                    data.push(((s + 2) / 4) as u8);
                }
            }
        }
        Level {
            width,
            height,
            data,
        }
    }
}

/// Kanały 8-bitowe obrazu: paleta zamieniona na barwy, przezroczyste piksele białe.
fn eight_bit(src: &mut LazyRaster) -> Result<(usize, usize, usize, Vec<u8>), String> {
    let (w, h, n) = (src.width(), src.height(), src.band_count());
    fits(
        w,
        h,
        n.min(4),
        "Zeskanuj go z mniejszą rozdzielczością albo podziel na części.",
    )?;
    let alpha = src.alpha_band();
    let color = n - usize::from(alpha.is_some());
    let mut pick: Vec<usize> = if color >= 3 { vec![1, 2, 3] } else { vec![1] };
    pick.extend(alpha.filter(|a| !pick.contains(a)));
    let palette = src.color_table().to_vec();
    let o = WindowOptions {
        bands: pick.clone(),
        overview: None,
    };
    let ds = src.read_window(Window::full(w, h), &o).map_err(err)?;
    let deep = !matches!(ds.raster.data, RasterData::U8(_));
    let mut data: Vec<u8> = match ds.raster.data {
        RasterData::U8(v) => v,
        other => {
            let v: Vec<f32> = other.iter_f64().map(|x| x as f32).collect();
            let (a, b) = v
                .iter()
                .filter(|x| x.is_finite())
                .fold((f32::INFINITY, f32::NEG_INFINITY), |s, x| {
                    (s.0.min(*x), s.1.max(*x))
                });
            let k = 255.0 / (b - a).max(1e-9);
            v.iter().map(|x| ((x - a) * k) as u8).collect()
        }
    };
    let cells = w * h;
    let mut bands = if color >= 3 { 3 } else { 1 };
    if bands == 1 && !palette.is_empty() && !deep {
        let gray = palette.iter().all(|c| c[0] == c[1] && c[1] == c[2]);
        let index = data;
        bands = if gray { 1 } else { 3 };
        data = Vec::with_capacity(cells * bands);
        for b in 0..bands {
            data.extend(index[..cells].iter().map(|i| {
                let c = palette.get(usize::from(*i)).unwrap_or(&[255; 4]);
                if c[3] == 0 {
                    255
                } else {
                    c[b]
                }
            }));
        }
        return Ok((w, h, bands, data));
    }
    if alpha.is_some() && data.len() > bands * cells {
        let (color, mask) = data.split_at_mut(bands * cells);
        for band in color.chunks_mut(cells) {
            for (v, a) in band.iter_mut().zip(mask.iter()) {
                if *a == 0 {
                    *v = 255;
                }
            }
        }
    }
    data.truncate(bands * cells);
    // Skan czarno-biały: jeden bit na piksel.
    if bands == 1 && !deep && data.iter().all(|v| *v <= 1) {
        data.iter_mut().for_each(|v| *v *= 255);
    }
    Ok((w, h, bands, data))
}

/// Geotransformacja z pliku WLD: podaje on środek pierwszego piksela.
pub fn world(text: &str) -> Option<[f64; 6]> {
    let v: Vec<f64> = text
        .split_whitespace()
        .filter_map(|s| s.replace(',', ".").parse().ok())
        .collect();
    let [a, d, b, e, c, f] = v[..].first_chunk::<6>().copied()?;
    let ok = v.iter().all(|x| x.is_finite()) && a * e - b * d != 0.0;
    ok.then_some([c - a / 2.0 - b / 2.0, a, b, f - d / 2.0 - e / 2.0, d, e])
}

/// Nazwy, pod którymi szuka się pliku WLD obrazu.
pub fn is_world(name: &str) -> bool {
    let e = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    e == "wld" || (e.len() >= 3 && e.len() <= 5 && e.ends_with('w'))
}

fn factors(w: usize, h: usize) -> Vec<usize> {
    (1..12)
        .map(|k| 1usize << k)
        .take_while(|f| w.max(h) / f >= 128)
        .collect()
}

/// Dataset z kanałów 8-bitowych.
fn dataset(
    (cols, rows, bands): (usize, usize, usize),
    data: Vec<u8>,
    epsg: Option<u32>,
) -> Result<RasterDataset, String> {
    let cfg = RasterConfig {
        cols,
        rows,
        bands,
        cell_size: 1.0,
        data_type: DataType::U8,
        crs: epsg.map(CrsInfo::from_epsg).unwrap_or_default(),
        ..Default::default()
    };
    let px = Pixels::from_data_native(cfg, RasterData::U8(data)).map_err(|e| e.to_string())?;
    Ok(RasterDataset::new(px, false))
}

impl Raster {
    /// PNG albo JPEG z georeferencją: w pamięci dostaje kafle i piramidę, bo sam czyta się tylko po kolei.
    pub(crate) fn picture(
        mut src: LazyRaster,
        place: [f64; 6],
        fallback: Option<u32>,
    ) -> Result<Self, String> {
        let crs = src.crs().clone();
        let (w, h, bands, data) = eight_bit(&mut src)?;
        let mut ds = dataset((w, h, bands), data, None)?;
        ds.set_geo_transform(place);
        let o = RasterWriteOptions {
            tile_size: Some(256),
            overviews: factors(w, h),
            overview_resampling: Some("average".into()),
            geo_transform: Some(place),
            ..Default::default()
        };
        let bytes = terrio::memory::write_raster_bytes(&ds, "obraz.tif", &o).map_err(err)?;
        drop(ds);
        let mut r = Raster::open_bytes(bytes, "obraz.tif", fallback)?;
        if !crs.is_unknown() {
            r.crs = crs;
            r.assumed = false;
        } else if let Some(code) = crate::evr::guess_epsg(r.extent()) {
            r.set_epsg(code)?;
        }
        Ok(r)
    }
}

impl Scan {
    #[cfg(not(target_family = "wasm"))]
    pub fn open_path(path: &str) -> Result<Self, String> {
        if let Some(b) = crate::tables::fixed_file(path) {
            return Self::open_bytes(b, path);
        }
        Self::new(terrio::open_raster_lazy(path).map_err(err)?)
    }

    pub fn open_bytes(mut bytes: Vec<u8>, name: &str) -> Result<Self, String> {
        crate::tables::fix_bytes(&mut bytes);
        Self::new(terrio::memory::open_raster_lazy_bytes(bytes, name).map_err(err)?)
    }

    fn new(mut src: LazyRaster) -> Result<Self, String> {
        let (width, height, bands, data) = eight_bit(&mut src)?;
        let mut levels = vec![Level {
            width,
            height,
            data,
        }];
        while let Some(l) = levels.last().filter(|l| l.width.max(l.height) > 256) {
            let next = l.half(bands);
            levels.push(next);
        }
        Ok(Scan { bands, levels })
    }

    pub fn info(&self) -> Value {
        json!({
            "kind": "scan",
            "width": self.levels[0].width,
            "height": self.levels[0].height,
            "bands": self.bands,
        })
    }

    /// Poziom, którego piksel ma najwyżej `step` pikseli obrazu, i jego krotność.
    fn level(&self, step: f64) -> (&Level, f64) {
        let k = (step.max(1.0).log2() + 1e-6).floor() as usize;
        let k = k.min(self.levels.len() - 1);
        (&self.levels[k], (1u64 << k) as f64)
    }

    /// Kafel RGBA; prostokąt w pikselach obrazu, z osią pionową w górę: `[kolumna, −wiersz]`.
    pub fn tile(&self, t: &Tile) -> Result<Option<Vec<u8>>, String> {
        t.check()?;
        let (w, h) = (self.levels[0].width as f64, self.levels[0].height as f64);
        let b = t.bbox;
        if b[2] <= 0.0 || b[0] >= w || b[1] >= 0.0 || b[3] <= -h {
            return Ok(None);
        }
        let step = [
            (b[2] - b[0]) / t.width as f64,
            (b[3] - b[1]) / t.height as f64,
        ];
        let (l, k) = self.level(step[0]);
        // Z bliska widać pojedyncze piksele, żeby dało się trafić w środek krzyżyka.
        let smooth = step[0] > 0.5;
        let mut out = vec![0u8; t.width * t.height * 4];
        for (i, p) in out.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            let x = b[0] + ((i % t.width) as f64 + 0.5) * step[0];
            let y = -b[3] + ((i / t.width) as f64 + 0.5) * step[1];
            if x < 0.0 || y < 0.0 || x >= w || y >= h {
                continue;
            }
            if let Some(c) = l.at(self.bands, x / k, y / k, smooth) {
                p[..3].copy_from_slice(&c);
                p[3] = 255;
            }
        }
        Ok(Some(out))
    }

    /// Skan w układzie mapy jako GeoTIFF z kanałem przezroczystości i piramidą.
    pub fn warp(&self, a: &Value, out: Option<&str>) -> Result<Made, String> {
        let kind = a["kind"]
            .as_str()
            .and_then(GeoKind::parse)
            .ok_or("nieznany rodzaj kalibracji")?;
        let (from, to) = read_points(&a["points"])?;
        let g = Georef::fit(kind, &from, &to)?;
        let epsg = a["epsg"].as_u64().ok_or("brak układu")? as u32;
        let smooth = a["resampling"] != "nearest";
        let (w, h) = (self.levels[0].width as f64, self.levels[0].height as f64);
        let cell = match a["cell"].as_f64() {
            Some(c) if c.is_finite() && c > 0.0 => c,
            Some(_) => return Err("Rozmiar komórki musi być dodatni.".into()),
            None => g.cell([w, h]),
        };
        // Zasięg z siatki punktów na skanie: przy krzywych przekształceniach skrajne bywa wnętrze boku.
        let mut e = [
            f64::INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::NEG_INFINITY,
        ];
        for i in 0..=64 {
            for j in 0..=64 {
                let p = g.apply([w * f64::from(i) / 64.0, h * f64::from(j) / 64.0]);
                if !p.iter().all(|v| v.is_finite()) {
                    return Err(WILD.into());
                }
                e = [
                    e[0].min(p[0]),
                    e[1].min(p[1]),
                    e[2].max(p[0]),
                    e[3].max(p[1]),
                ];
            }
        }
        let size = |a: f64, b: f64| ((b - a) / cell - 1e-6).ceil().max(1.0);
        let (cols, rows) = (size(e[0], e[2]), size(e[1], e[3]));
        if cols * rows > 40.0 * w * h && a["cell"].is_null() {
            return Err(WILD.into());
        }
        if cols > 1e6 || rows > 1e6 {
            return Err(
                "Wynik miałby ponad milion kolumn albo wierszy. Podaj większą komórkę.".into(),
            );
        }
        let (cols, rows) = (cols as usize, rows as usize);
        let bands = self.bands + 1;
        fits(cols, rows, bands, "Podaj większą komórkę.")?;
        let (level, k) = self.level(cell / g.cell([w, h]));

        // Odwrotność liczona w węzłach co `STEP` komórek, a pomiędzy nimi dwuliniowo.
        const STEP: usize = 16;
        let across = cols.div_ceil(STEP) + 1;
        let nodes = |row: usize| -> Vec<Option<[f64; 2]>> {
            let n = e[3] - (row as f64) * cell;
            let mut near = [w / 2.0, h / 2.0];
            (0..across)
                .map(|c| {
                    let at = [e[0] + (c * STEP) as f64 * cell, n];
                    let p = g
                        .pixel(at, near)
                        .or_else(|| g.pixel(at, [w / 2.0, h / 2.0]))
                        .filter(|p| {
                            // Daleko poza skanem krzywe przekształcenia zawijają się z powrotem.
                            let q = g.slopes(*p);
                            let s = q[0][0] * q[1][1] - q[0][1] * q[1][0];
                            let o = g.slopes([w / 2.0, h / 2.0]);
                            s * (o[0][0] * o[1][1] - o[0][1] * o[1][0]) > 0.0
                        });
                    if let Some(p) =
                        p.filter(|p| p[0] > -w && p[1] > -h && p[0] < 2.0 * w && p[1] < 2.0 * h)
                    {
                        near = p;
                    }
                    p
                })
                .collect()
        };
        let cells = cols * rows;
        // Kanały jeden za drugim; wątki dostają rozłączne wiersze bloku, a potem trafiają na miejsce.
        let block = |r0: usize| -> Vec<[u8; 4]> {
            let n = STEP.min(rows - r0);
            let (top, low) = (nodes(r0), nodes(r0 + STEP));
            let mut px = vec![[0u8; 4]; cols * n];
            for (i, p) in px.iter_mut().enumerate() {
                let (r, c) = (i / cols, i % cols);
                let j = c / STEP;
                let (Some(a), Some(b), Some(d), Some(f)) = (top[j], top[j + 1], low[j], low[j + 1])
                else {
                    continue;
                };
                let u = ((c % STEP) as f64 + 0.5) / STEP as f64;
                let v = (r as f64 + 0.5) / STEP as f64;
                let mix = |k: usize| {
                    let x = a[k] + (b[k] - a[k]) * u;
                    let y = d[k] + (f[k] - d[k]) * u;
                    x + (y - x) * v
                };
                if let Some(q) = level.at(self.bands, mix(0) / k, mix(1) / k, smooth) {
                    *p = [q[0], q[1], q[2], 255];
                }
            }
            px
        };
        let mut data = vec![0u8; cells * bands];
        let starts: Vec<usize> = (0..rows).step_by(STEP).collect();
        #[cfg(not(target_family = "wasm"))]
        let threads = std::thread::available_parallelism().map_or(1, |n| n.get());
        #[cfg(target_family = "wasm")]
        let threads = 1;
        for part in starts.chunks(threads) {
            let made: Vec<Vec<[u8; 4]>> = if part.len() > 1 {
                std::thread::scope(|s| {
                    let jobs: Vec<_> = part.iter().map(|r| s.spawn(|| block(*r))).collect();
                    jobs.into_iter()
                        .map(|j| j.join().unwrap_or_else(|e| std::panic::resume_unwind(e)))
                        .collect()
                })
            } else {
                part.iter().map(|r| block(*r)).collect()
            };
            for (r0, px) in part.iter().zip(made) {
                for (i, p) in px.iter().enumerate() {
                    let at = r0 * cols + i;
                    for b in 0..self.bands {
                        data[b * cells + at] = p[b];
                    }
                    data[self.bands * cells + at] = p[3];
                }
            }
        }
        let place = [e[0], cell, 0.0, e[3], 0.0, -cell];
        let mut ds = dataset((cols, rows, bands), data, Some(epsg))?;
        ds.set_geo_transform(place);
        let o = RasterWriteOptions {
            compression: Some("deflate".into()),
            tile_size: Some(256),
            overviews: factors(cols, rows),
            overview_resampling: Some("average".into()),
            creation_options: vec![
                (
                    "PHOTOMETRIC".into(),
                    if self.bands == 3 { "RGB" } else { "MINISBLACK" }.into(),
                ),
                ("ALPHA".into(), "YES".into()),
            ],
            ..Default::default()
        };
        let bytes = match out {
            #[cfg(not(target_family = "wasm"))]
            Some(path) => {
                terrio::write_raster_dataset(&ds, path, &o).map_err(err)?;
                Vec::new()
            }
            _ => terrio::memory::write_raster_bytes(&ds, "skan.tif", &o).map_err(err)?,
        };
        Ok(Made::new("tif", bytes))
    }
}

const WILD: &str = "Przy tych punktach skan rozciąga się w nieskończoność. Sprawdź punkty albo wybierz prostszy rodzaj przekształcenia.";
