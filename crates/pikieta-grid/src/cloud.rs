//! Chmura punktów (LAS, LAZ, COPC, E57, PLY): podgląd jako kafle mapy, filtr klas i siatka terenu.
//!
//! Plik COPC jest czytany kawałkami z drzewa zapisanego w pliku. Zwykły LAS i LAZ nie ma takiego
//! indeksu, więc podgląd to równomierna próbka trzymana w pamięci; siatka liczy się z całego pliku.
//!
//! Chmura ze skanera bywa w układzie lokalnym, więc ma położenie ([`Place`]). Punkty zostają w pamięci
//! tak jak w pliku, a przelicza się dopiero te, które są potrzebne.

use serde_json::{json, Value};
use terrio::crs::SpatialRef;
use terrio::pointcloud::grid::{grid, grid_reader, GridBuilder, GridMethod, GridOptions, GridStat};
use terrio::pointcloud::{
    self, from_dimensions, Dimension, PointCloud, PointCloudReader, PointFilter, PointReadOptions,
    PointWriteOptions, Values,
};
use terrio::raster::DataType;
use terrio::sparse::SparseFile;
use terrio::RasterDataset;

use crate::paint::{ramp, CLASS_COLORS};
use crate::place::{bounds, hull, Motion, Place};
use crate::raster::fits;
use crate::{epsg_of, err, exact, impossible, overlap, rebox, srs, Tile};

/// Najwięcej punktów próbki do podglądu.
#[cfg(target_family = "wasm")]
const PREVIEW: u64 = 2_000_000;
#[cfg(not(target_family = "wasm"))]
const PREVIEW: u64 = 6_000_000;
/// Najwięcej punktów siatki trójkątów.
#[cfg(target_family = "wasm")]
const MAX_TIN: u64 = 3_000_000;
#[cfg(not(target_family = "wasm"))]
const MAX_TIN: u64 = 20_000_000;
/// Najwięcej punktów zapisywanych w przeglądarce, gdzie wynik powstaje w pamięci.
#[cfg(target_family = "wasm")]
const MAX_SAVE: u64 = 15_000_000;

/// Wymiary dopisywane przez operacje na chmurze.
pub(crate) const ABOVE: &str = "height_above_ground";
pub(crate) const CHANGE: &str = "m3c2_distance";
pub(crate) const LIMIT: &str = "m3c2_limit";

/// Punkty do rysowania: kolumny, bez zbędnych wymiarów.
#[derive(Default)]
struct Points {
    x: Vec<f64>,
    y: Vec<f64>,
    z: Vec<f32>,
    class: Vec<u8>,
    intensity: Vec<u16>,
    rgb: Vec<[u8; 3]>,
    /// Wysokość nad gruntem.
    above: Vec<f32>,
    /// Zmiana względem drugiej chmury; `NaN`, gdy jest poniżej progu istotności.
    change: Vec<f32>,
}

impl Points {
    fn from(c: &PointCloud) -> Self {
        let col = |n: &str| c.dim(n).map(|d| d.to_f64()).unwrap_or_default();
        let intensity = col("intensity");
        // LAS trzyma liczby całkowite, PLY i skanery bywa że ułamki 0–1.
        let top = intensity.iter().copied().fold(0.0, f64::max);
        let shine = if top > 0.0 && top <= 1.0 {
            65535.0
        } else {
            1.0
        };
        let (r, g, b) = (col("red"), col("green"), col("blue"));
        // Kolory zapisuje się w 16 bitach, ale część programów wpisuje wartości 0–255.
        let deep = r.iter().chain(&g).chain(&b).any(|v| *v > 255.0);
        let k = if deep { 257.0 } else { 1.0 };
        let limit = col(LIMIT);
        Points {
            above: col(ABOVE).iter().map(|v| *v as f32).collect(),
            change: col(CHANGE)
                .iter()
                .enumerate()
                .map(|(i, d)| {
                    if limit.get(i).is_some_and(|l| d.abs() > *l) {
                        *d as f32
                    } else {
                        f32::NAN
                    }
                })
                .collect(),
            x: col("x"),
            y: col("y"),
            z: col("z").iter().map(|v| *v as f32).collect(),
            class: col("classification").iter().map(|v| *v as u8).collect(),
            intensity: intensity.iter().map(|v| (*v * shine) as u16).collect(),
            rgb: r
                .iter()
                .zip(&g)
                .zip(&b)
                .map(|((r, g), b)| [r, g, b].map(|v| (v / k) as u8))
                .collect(),
        }
    }
}

impl Points {
    /// Współrzędne w pliku.
    fn at(&self, i: usize) -> [f64; 3] {
        [self.x[i], self.y[i], f64::from(self.z[i])]
    }
}

/// Próbka podzielona na komórki, żeby kafel nie przeglądał wszystkich punktów.
struct Preview {
    points: Points,
    /// Początek listy każdej komórki w `order`; ostatni element to koniec.
    start: Vec<u32>,
    order: Vec<u32>,
    origin: [f64; 2],
    size: f64,
    cols: usize,
    rows: usize,
}

impl Preview {
    fn new(points: Points) -> Self {
        let mm = |v: &[f64]| {
            v.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |a, x| {
                (a.0.min(*x), a.1.max(*x))
            })
        };
        let ((x0, x1), (y0, y1)) = (mm(&points.x), mm(&points.y));
        const SIDE: usize = 256;
        let size = ((x1 - x0).max(y1 - y0) / SIDE as f64).max(1e-9);
        let (cols, rows) = (
            ((x1 - x0) / size) as usize + 1,
            ((y1 - y0) / size) as usize + 1,
        );
        let cell = |i: usize| {
            let c = ((points.x[i] - x0) / size) as usize;
            let r = ((points.y[i] - y0) / size) as usize;
            r.min(rows - 1) * cols + c.min(cols - 1)
        };
        let n = points.x.len();
        let mut start = vec![0u32; cols * rows + 1];
        (0..n).for_each(|i| start[cell(i) + 1] += 1);
        for i in 1..start.len() {
            start[i] += start[i - 1];
        }
        let mut at = start.clone();
        let mut order = vec![0u32; n];
        for i in 0..n {
            let c = cell(i);
            order[at[c] as usize] = i as u32;
            at[c] += 1;
        }
        Preview {
            points,
            start,
            order,
            origin: [x0, y0],
            size,
            cols,
            rows,
        }
    }

    /// Numery punktów z komórek przecinających prostokąt.
    fn within(&self, b: &[f64; 4]) -> Vec<usize> {
        let at = |v: f64, o: f64, n: usize| {
            ((v - o) / self.size).floor().clamp(0.0, (n - 1) as f64) as usize
        };
        let (c0, c1) = (
            at(b[0], self.origin[0], self.cols),
            at(b[2], self.origin[0], self.cols),
        );
        let (r0, r1) = (
            at(b[1], self.origin[1], self.rows),
            at(b[3], self.origin[1], self.rows),
        );
        let mut out = Vec::new();
        for r in r0..=r1 {
            let (a, z) = (
                self.start[r * self.cols + c0],
                self.start[r * self.cols + c1 + 1],
            );
            out.extend(
                self.order[a as usize..z as usize]
                    .iter()
                    .map(|i| *i as usize),
            );
        }
        out
    }
}

/// Kolorowanie punktów.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum By {
    Class,
    Height,
    Intensity,
    Rgb,
    Above,
    Change,
}

/// Styl chmury z JSON: `by`, `classes`, `size`, `range`, `colors`.
struct Dots {
    by: By,
    /// Pokazywane klasy; pusta lista: wszystkie.
    classes: Vec<u8>,
    size: usize,
    range: [f64; 2],
    colors: Vec<[u8; 3]>,
}

impl Dots {
    fn read(v: &Value) -> Self {
        let p = crate::paint::Paint::read(v);
        Dots {
            by: match v["by"].as_str() {
                Some("height") => By::Height,
                Some("intensity") => By::Intensity,
                Some("rgb") => By::Rgb,
                Some("above") => By::Above,
                Some("change") => By::Change,
                _ => By::Class,
            },
            classes: v["classes"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|x| x.as_u64().map(|n| n as u8))
                .collect(),
            size: v["size"].as_u64().unwrap_or(2).clamp(1, 12) as usize,
            range: p.range[0],
            colors: p.colors,
        }
    }

    /// Barwa punktu `i`; `z` to jego wysokość po ustawieniu chmury.
    fn color(&self, p: &Points, i: usize, z: f64) -> [u8; 3] {
        let unit = |v: f64| (v - self.range[0]) / (self.range[1] - self.range[0]).max(1e-9);
        match self.by {
            By::Class => {
                let c = p.class.get(i).copied().unwrap_or(0) as usize;
                CLASS_COLORS.get(c).copied().unwrap_or([150; 3])
            }
            By::Height => ramp(&self.colors, unit(z)),
            By::Intensity => {
                [(unit(f64::from(p.intensity.get(i).copied().unwrap_or(0))).clamp(0.0, 1.0) * 255.0)
                    as u8; 3]
            }
            By::Rgb => p.rgb.get(i).copied().unwrap_or([150; 3]),
            By::Above | By::Change => {
                let v = if self.by == By::Above {
                    &p.above
                } else {
                    &p.change
                };
                match v.get(i) {
                    Some(v) if v.is_finite() => ramp(&self.colors, unit(f64::from(*v))),
                    _ => [170; 3],
                }
            }
        }
    }
}

/// Sposób liczenia siatki terenu.
#[derive(Debug, Clone, PartialEq)]
pub struct ToGrid {
    pub cell: f64,
    /// Klasy punktów; pusta lista: wszystkie.
    pub classes: Vec<u8>,
    /// `tin`, `mean`, `min`, `max`.
    pub method: String,
}

pub struct Cloud {
    pub(crate) reader: PointCloudReader,
    pub(crate) crs: SpatialRef,
    assumed: bool,
    pub sparse: Option<SparseFile>,
    copc: bool,
    preview: Option<Preview>,
    /// Liczba punktów klas w próbce.
    classes: Vec<(u8, usize)>,
    sampled: bool,
    place: Place,
    /// Zasięg po ustawieniu: minimum i maksimum trzech osi.
    world: [[f64; 3]; 2],
    /// Plik na dysku.
    #[cfg(not(target_family = "wasm"))]
    path: Option<String>,
}

impl Cloud {
    #[cfg(not(target_family = "wasm"))]
    pub fn open_path(path: &str, fallback: Option<u32>) -> Result<Self, String> {
        let mut c = Self::new(pointcloud::open_points(path).map_err(err)?, fallback, None)?;
        c.path = Some(path.into());
        Ok(c)
    }

    pub fn open_bytes(bytes: Vec<u8>, name: &str, fallback: Option<u32>) -> Result<Self, String> {
        Self::new(
            pointcloud::open_points_bytes(bytes, name).map_err(err)?,
            fallback,
            None,
        )
    }

    /// COPC czytany kawałkami, które dostarcza wołający.
    pub fn open_sparse(
        file: SparseFile,
        name: &str,
        fallback: Option<u32>,
    ) -> Result<Self, String> {
        let r = pointcloud::open_points_sparse(file.clone(), name).map_err(err)?;
        Self::new(r, fallback, Some(file))
    }

    fn new(
        mut reader: PointCloudReader,
        fallback: Option<u32>,
        sparse: Option<SparseFile>,
    ) -> Result<Self, String> {
        let h = reader.header().clone();
        if h.point_count == 0 {
            return Err("Chmura nie ma punktów.".into());
        }
        // Czytnik E57 rozpakowuje cały skan naraz, a pamięć przeglądarki ma sztywną granicę.
        #[cfg(target_family = "wasm")]
        if reader.format_name() == "E57" && h.point_count > 15_000_000 {
            return Err("Tak duży plik E57 otworzy tylko wersja na komputer. Możesz go też zamienić na LAZ.".into());
        }
        let mut crs = reader.crs().clone();
        let assumed =
            crs.is_unknown() || impossible(&crs, &[h.min[0], h.min[1], h.max[0], h.max[1]]);
        if assumed {
            if let Some(code) = fallback {
                crs = srs(code)?;
            }
        }
        let copc = reader.copc_info().is_some();
        // Próbka: dla COPC wystarczy kilka poziomów drzewa, bo resztę dociągają kafle.
        let limit = if copc { 200_000 } else { PREVIEW };
        let sample = reader
            .read(&PointReadOptions {
                max_points: Some(limit),
                ..Default::default()
            })
            .map_err(err)?;
        let points = Points::from(&sample);
        let mut n = [0usize; 256];
        points.class.iter().for_each(|c| n[usize::from(*c)] += 1);
        Ok(Cloud {
            place: Place::default(),
            world: [h.min, h.max],
            #[cfg(not(target_family = "wasm"))]
            path: None,
            sampled: (points.x.len() as u64) < h.point_count,
            classes: (0..=255u8)
                .filter(|c| n[usize::from(*c)] > 0)
                .map(|c| (c, n[usize::from(c)]))
                .collect(),
            preview: (!points.x.is_empty()).then(|| Preview::new(points)),
            reader,
            crs,
            assumed,
            sparse,
            copc,
        })
    }

    pub fn set_epsg(&mut self, epsg: u32) -> Result<(), String> {
        self.crs = srs(epsg)?;
        Ok(())
    }

    /// Ustawia chmurę w układzie warstwy (opis w [`Place::read`]).
    pub fn set_place(&mut self, v: &Value) -> Result<(), String> {
        self.place = Place::read(v, false)?;
        let m = self.place.motion();
        let h = self.reader.header();
        self.world = match &self.preview {
            // Zasięg obróconego prostopadłościanu jest za duży, więc gdy są wszystkie punkty, liczy się z nich.
            Some(p) if !(m.same || self.sampled || self.copc) => {
                let p = &p.points;
                bounds((0..p.x.len()).map(|i| m.apply(p.at(i))))
            }
            _ => hull([h.min, h.max], |p| m.apply(p)),
        };
        Ok(())
    }

    /// Prostokąt układu warstwy w układzie pliku.
    fn back(&self, m: &Motion, b: [f64; 4]) -> [f64; 4] {
        if m.same {
            return b;
        }
        let z = [self.world[0][2], self.world[1][2]];
        let [a, b] = hull([[b[0], b[1], z[0]], [b[2], b[3], z[1]]], |p| m.invert(p));
        [a[0], a[1], b[0], b[1]]
    }

    pub fn epsg(&self) -> Option<u32> {
        epsg_of(&self.crs)
    }

    pub fn extent(&self) -> [f64; 4] {
        let [a, b] = self.world;
        [a[0], a[1], b[0], b[1]]
    }

    pub fn info(&self) -> Value {
        let h = self.reader.header();
        let p = self.preview.as_ref().map(|p| &p.points);
        let range = |v: Vec<f64>| -> Option<[f64; 2]> {
            let mut v = v;
            let at = |v: &mut Vec<f64>, q: f64| {
                let k = ((v.len() - 1) as f64 * q) as usize;
                *v.select_nth_unstable_by(k, f64::total_cmp).1
            };
            (!v.is_empty()).then(|| [at(&mut v, 0.02), at(&mut v, 0.98)])
        };
        let m = self.place.motion();
        let side = |k: usize| (h.max[k] - h.min[k]) * self.place.scale;
        let area = (side(0) * side(if self.place.y_up { 2 } else { 1 })).max(1e-9);
        let [low, high] = self.world;
        json!({
            "count": h.point_count,
            "epsg": self.epsg(),
            "crs": self.crs.name(),
            "assumed": self.assumed,
            "extent": self.extent(),
            "z": [low[2], high[2]],
            "density": h.point_count as f64 / area,
            "format": self.reader.format_name(),
            "sampled": self.sampled && !self.copc,
            "classes": self.classes,
            "rgb": p.is_some_and(|p| !p.rgb.is_empty()),
            "heights": p.and_then(|p| range((0..p.x.len()).map(|i| m.apply(p.at(i))[2]).collect())),
            // Współrzędne bliskie zera: chmurę trzeba ustawić na mapie.
            "local": m.same && self.assumed && crate::local(&self.extent()),
            "place": self.place.json(),
            // Budynki i drzewa bywają małą częścią chmury, więc górna granica jest blisko maksimum.
            "above": p.filter(|p| !p.above.is_empty()).map(|p| {
                let mut v = finite(&p.above);
                let k = (v.len().saturating_sub(1) as f64 * 0.995) as usize;
                let top = if v.is_empty() {
                    0.0
                } else {
                    *v.select_nth_unstable_by(k, f64::total_cmp).1
                };
                [0.0, top.max(0.5)]
            }),
            "change": p.filter(|p| !p.change.is_empty()).map(|p| {
                // Zakres symetryczny, żeby zero miało środkową barwę.
                let [a, b] = range(finite(&p.change)).unwrap_or([0.0, 0.0]);
                let top = a.abs().max(b.abs()).max(0.01);
                [-top, top]
            }),
            "intensities": p.and_then(|p| range(p.intensity.iter().map(|v| f64::from(*v)).collect())),
        })
    }

    /// Kafel RGBA; `None`, gdy chmura na niego nie zachodzi. Wyższe punkty zasłaniają niższe.
    pub fn tile(&mut self, t: Tile, style: &Value) -> Result<Option<Vec<u8>>, String> {
        t.check()?;
        let to = srs(t.epsg)?;
        let dots = Dots::read(style);
        let res = [
            (t.bbox[2] - t.bbox[0]) / t.width as f64,
            (t.bbox[3] - t.bbox[1]) / t.height as f64,
        ];
        // Punkt z sąsiedniego kafla może wystawać na ten.
        let pad = dots.size as f64;
        let wide = [
            t.bbox[0] - pad * res[0],
            t.bbox[1] - pad * res[1],
            t.bbox[2] + pad * res[0],
            t.bbox[3] + pad * res[1],
        ];
        let Some(area) = rebox(wide, &to, &self.crs).filter(|a| overlap(a, &self.extent())) else {
            return Ok(None);
        };
        let m = self.place.motion();
        let inside = self.back(&m, area);
        let read;
        let (points, list) = if self.copc {
            let cloud = self
                .reader
                .read(&PointReadOptions {
                    filter: PointFilter {
                        bounds: Some(inside),
                        ..Default::default()
                    },
                    resolution: Some(
                        (area[2] - area[0]) / t.width as f64 * dots.size as f64 / self.place.scale,
                    ),
                    ..Default::default()
                })
                .map_err(err)?;
            read = Points::from(&cloud);
            let n = read.x.len();
            (&read, (0..n).collect())
        } else {
            match &self.preview {
                Some(p) => (&p.points, p.within(&inside)),
                None => return Ok(None),
            }
        };
        let keep = |i: usize| {
            dots.classes.is_empty()
                || points
                    .class
                    .get(i)
                    .is_some_and(|c| dots.classes.contains(c))
        };
        let list: Vec<usize> = list.into_iter().filter(|&i| keep(i)).collect();
        let (mut xy, z): (Vec<(f64, f64)>, Vec<f64>) = list
            .iter()
            .map(|&i| {
                let [x, y, z] = m.apply(points.at(i));
                ((x, y), z)
            })
            .unzip();
        if !to.same_as(&self.crs) && !self.crs.is_unknown() {
            terrio::crs::Transformer::new(&exact(&self.crs), &exact(&to))
                .and_then(|t| t.transform_slice(&mut xy))
                .map_err(err)?;
        }
        let mut out = vec![0u8; t.width * t.height * 4];
        let mut top = vec![f32::NEG_INFINITY; t.width * t.height];
        let half = (dots.size / 2) as isize;
        for (k, &i) in list.iter().enumerate() {
            let c = ((xy[k].0 - t.bbox[0]) / res[0]).floor();
            let r = ((t.bbox[3] - xy[k].1) / res[1]).floor();
            if !(c.is_finite() && r.is_finite()) {
                continue;
            }
            let color = dots.color(points, i, z[k]);
            let z = z[k] as f32;
            for dr in 0..dots.size as isize {
                for dc in 0..dots.size as isize {
                    let (x, y) = (c as isize + dc - half, r as isize + dr - half);
                    if x < 0 || y < 0 || x >= t.width as isize || y >= t.height as isize {
                        continue;
                    }
                    let at = y as usize * t.width + x as usize;
                    if z > top[at] {
                        top[at] = z;
                        out[at * 4..at * 4 + 3].copy_from_slice(&color);
                        out[at * 4 + 3] = 255;
                    }
                }
            }
        }
        Ok(Some(out))
    }

    /// Punkty w prostokącie `bbox` układu `epsg` dla widoku 3D: najwyżej `max`, równomiernie przerzedzone,
    /// z kolorami według stylu. Zwraca współrzędne (wschód, północ, wysokość) i kolory RGB.
    pub fn points(
        &mut self,
        epsg: u32,
        bbox: [f64; 4],
        max: usize,
        style: &Value,
    ) -> Result<(Vec<f64>, Vec<u8>), String> {
        let to = srs(epsg)?;
        let dots = Dots::read(style);
        let Some(area) = rebox(bbox, &to, &self.crs).filter(|a| overlap(a, &self.extent())) else {
            return Ok(Default::default());
        };
        let m = self.place.motion();
        let inside = self.back(&m, area);
        let read;
        let (points, mut list): (&Points, Vec<usize>) = if self.copc {
            let size = ((area[2] - area[0]) * (area[3] - area[1])).max(1e-9);
            let cloud = self
                .reader
                .read(&PointReadOptions {
                    filter: PointFilter {
                        bounds: Some(inside),
                        ..Default::default()
                    },
                    resolution: Some((size / max.max(1) as f64).sqrt() / self.place.scale),
                    ..Default::default()
                })
                .map_err(err)?;
            read = Points::from(&cloud);
            let n = read.x.len();
            (&read, (0..n).collect())
        } else {
            match &self.preview {
                Some(p) => (&p.points, p.within(&inside)),
                None => return Ok(Default::default()),
            }
        };
        list.retain(|&i| {
            let [x, y, _] = m.apply(points.at(i));
            x >= area[0]
                && x <= area[2]
                && y >= area[1]
                && y <= area[3]
                && (dots.classes.is_empty()
                    || points
                        .class
                        .get(i)
                        .is_some_and(|c| dots.classes.contains(c)))
        });
        if list.len() > max {
            // Kolejność w pliku bywa liniami lotu, więc co któryś punkt z listy posortowanej po komórkach.
            let step = list.len() as f64 / max as f64;
            list = (0..max).map(|k| list[(k as f64 * step) as usize]).collect();
        }
        let (mut xy, z): (Vec<(f64, f64)>, Vec<f64>) = list
            .iter()
            .map(|&i| {
                let [x, y, z] = m.apply(points.at(i));
                ((x, y), z)
            })
            .unzip();
        if !to.same_as(&self.crs) && !self.crs.is_unknown() {
            terrio::crs::Transformer::new(&exact(&self.crs), &exact(&to))
                .and_then(|t| t.transform_slice(&mut xy))
                .map_err(err)?;
        }
        Ok((
            xy.iter()
                .zip(&z)
                .flat_map(|(p, z)| [p.0, p.1, *z])
                .collect(),
            list.iter()
                .zip(&z)
                .flat_map(|(&i, z)| dots.color(points, i, *z))
                .collect(),
        ))
    }

    /// Siatka wysokości z punktów wybranych klas, w układzie chmury. Granice są wielokrotnościami komórki.
    pub fn grid(&mut self, o: &ToGrid) -> Result<RasterDataset, String> {
        if !(o.cell.is_finite() && o.cell > 0.0) {
            return Err("Rozmiar komórki musi być dodatni.".into());
        }
        let e = self.extent();
        let b = [
            (e[0] / o.cell).floor() * o.cell,
            (e[1] / o.cell).floor() * o.cell,
            (e[2] / o.cell).floor() * o.cell,
            (e[3] / o.cell).floor() * o.cell,
        ];
        fits(
            ((b[2] - b[0]) / o.cell) as usize + 1,
            ((b[3] - b[1]) / o.cell) as usize + 1,
            1,
        )?;
        let tin = o.method == "tin";
        let read = PointReadOptions {
            filter: PointFilter {
                classes: o.classes.clone(),
                ..Default::default()
            },
            max_points: tin.then_some(MAX_TIN),
            ..Default::default()
        };
        let options = GridOptions {
            resolution: o.cell,
            method: if tin {
                GridMethod::Linear
            } else {
                GridMethod::Statistics
            },
            stats: vec![match o.method.as_str() {
                "min" => GridStat::Min,
                "max" => GridStat::Max,
                _ => GridStat::Mean,
            }],
            // Poza obrysem punktów nie ma terenu.
            radius: tin.then_some(0.0),
            bin_mode: !tin,
            bounds: Some(b),
            data_type: DataType::F32,
            ..Default::default()
        };
        let m = self.place.motion();
        if m.same {
            return grid_reader(&mut self.reader, &read, &options, Some(&self.crs)).map_err(err);
        }
        self.reader.start_chunks(&read, 0).map_err(err)?;
        if tin {
            let mut all: [Vec<f64>; 3] = Default::default();
            while let Some(c) = self.reader.next_chunk().map_err(err)? {
                for (a, v) in all.iter_mut().zip(moved(&c, &m)) {
                    a.extend(v);
                }
            }
            return grid(&cloud_of(all, &self.crs), &options).map_err(err);
        }
        let mut g = GridBuilder::new(&options, b, self.crs.clone()).map_err(err)?;
        while let Some(c) = self.reader.next_chunk().map_err(err)? {
            g.add(&cloud_of(moved(&c, &m), &self.crs)).map_err(err)?;
        }
        g.finish().map_err(err)
    }

    /// Punkt chmury pod wskazaniem: współrzędne w pliku. Bez `h` jest to punkt z wierzchu w promieniu
    /// `radius`; z `h` dokładnie podane miejsce.
    pub fn pick(
        &mut self,
        at: [f64; 2],
        h: Option<f64>,
        radius: f64,
        epsg: u32,
    ) -> Result<Option<[f64; 3]>, String> {
        let [x, y] = crate::convert(at, epsg, &self.crs)?;
        let m = self.place.motion();
        if let Some(h) = h {
            return Ok(Some(m.invert([x, y, h])));
        }
        let area = [x - radius, y - radius, x + radius, y + radius];
        let inside = self.back(&m, area);
        let read;
        let (points, list) = if self.copc {
            let cloud = self
                .reader
                .read(&PointReadOptions {
                    filter: PointFilter {
                        bounds: Some(inside),
                        ..Default::default()
                    },
                    ..Default::default()
                })
                .map_err(err)?;
            read = Points::from(&cloud);
            (&read, (0..read.x.len()).collect())
        } else {
            match &self.preview {
                Some(p) => (&p.points, p.within(&inside)),
                None => return Ok(None),
            }
        };
        let near: Vec<(usize, f64, f64)> = list
            .into_iter()
            .map(|i| {
                let p = m.apply(points.at(i));
                (i, (p[0] - x).hypot(p[1] - y), p[2])
            })
            .filter(|p| p.1 <= radius)
            .collect();
        let top = near.iter().fold(f64::NEG_INFINITY, |a, p| a.max(p.2));
        // Mapa pokazuje wierzch, więc punkt pod spodem nie wygrywa bliskością.
        Ok(near
            .iter()
            .filter(|p| p.2 >= top - radius)
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .map(|p| points.at(p.0)))
    }

    fn write_options(&self) -> PointWriteOptions {
        let unit = if self.crs.is_geographic() {
            1e-7
        } else {
            0.001
        };
        PointWriteOptions {
            scale: Some([unit, unit, 0.001]),
            offset: Some(self.world[0].map(f64::floor)),
            ..Default::default()
        }
    }

    /// Poprawki przed zapisem do LAS: położenie i układ chmury oraz zakres intensywności i barw.
    fn fixer(&mut self) -> Result<impl Fn(PointCloud) -> PointCloud, String> {
        let m = self.place.motion();
        // LAS trzyma intensywność i barwy jako liczby 16-bitowe; w PLY i E57 bywają ułamki i bajty.
        let sample = self
            .reader
            .read(&PointReadOptions {
                max_points: Some(100_000),
                ..Default::default()
            })
            .map_err(err)?;
        let top = |names: &[&str]| {
            names
                .iter()
                .filter_map(|n| sample.dim(n))
                .flat_map(|d| d.to_f64())
                .fold(0.0, f64::max)
        };
        let foreign = matches!(self.reader.format_name(), "PLY" | "E57");
        let (shine, deep) = (top(&["intensity"]), top(&["red", "green", "blue"]));
        let shine = if foreign && shine <= 1.0 {
            65535.0
        } else {
            1.0
        };
        let deep = if foreign && deep <= 255.0 { 257.0 } else { 1.0 };
        let crs = self.crs.clone();
        Ok(move |mut c: PointCloud| -> PointCloud {
            for (name, v) in ["x", "y", "z"].into_iter().zip(moved(&c, &m)) {
                put(&mut c, name, Values::F64(v));
            }
            if foreign {
                for (name, k) in [
                    ("intensity", shine),
                    ("red", deep),
                    ("green", deep),
                    ("blue", deep),
                ] {
                    if let Some(v) = c.dim(name).map(|d| d.to_f64()) {
                        let v = v.iter().map(|v| (v * k).round() as u16).collect();
                        put(&mut c, name, Values::U16(v));
                    }
                }
            }
            c.assign_crs(crs.clone());
            c
        })
    }

    /// Plik wyniku nie może być tym, który jest właśnie czytany.
    #[cfg(not(target_family = "wasm"))]
    fn check_out(&self, out: &str) -> Result<(), String> {
        let same = |a: &str| std::fs::canonicalize(a).ok();
        match &self.path {
            Some(p) if same(p).is_some() && same(p) == same(out) => {
                Err("Zapisz chmurę pod inną nazwą: ten plik jest właśnie czytany.".into())
            }
            _ => Ok(()),
        }
    }

    /// Wszystkie punkty w ustawionym położeniu; `most`: najwięcej punktów, które operacja utrzyma w pamięci.
    pub(crate) fn everything(&mut self, most: u64) -> Result<PointCloud, String> {
        let n = self.reader.header().point_count;
        if n > most {
            return Err(format!(
                "Ta operacja trzyma całą chmurę w pamięci: {} mln punktów to za dużo (najwyżej {} mln). Podziel chmurę na części.",
                n.div_ceil(1_000_000),
                most / 1_000_000
            ));
        }
        let fix = self.fixer()?;
        let c = self
            .reader
            .read(&PointReadOptions::default())
            .map_err(err)?;
        Ok(fix(c))
    }

    /// Zapisuje punkty wyniku jako LAZ: do pliku albo do pamięci.
    pub(crate) fn write(&self, c: &PointCloud, out: Option<&str>) -> Result<Vec<u8>, String> {
        let options = self.write_options();
        #[cfg(not(target_family = "wasm"))]
        if let Some(path) = out {
            self.check_out(path)?;
            pointcloud::write_points(c, path, &options).map_err(err)?;
            return Ok(Vec::new());
        }
        let _ = out;
        pointcloud::write_points_bytes(c, "chmura.laz", &options).map_err(err)
    }

    /// Cała chmura w ustawionym położeniu jako LAZ (albo LAS, gdy tak kończy się `out`).
    pub fn save(&mut self, out: Option<&str>) -> Result<Vec<u8>, String> {
        #[cfg(not(target_family = "wasm"))]
        if let Some(path) = out {
            self.check_out(path)?;
            let options = self.write_options();
            let fix = self.fixer()?;
            let template = fix(self.reader.template().map_err(err)?);
            let mut w = pointcloud::PointWriter::create(path, &template, &options).map_err(err)?;
            self.reader
                .start_chunks(&PointReadOptions::default(), 0)
                .map_err(err)?;
            while let Some(c) = self.reader.next_chunk().map_err(err)? {
                w.write(&fix(c)).map_err(err)?;
            }
            w.finish().map_err(err)?;
            return Ok(Vec::new());
        }
        #[cfg(target_family = "wasm")]
        if self.reader.header().point_count > MAX_SAVE {
            return Err("Tak dużą chmurę zapisze tylko wersja na komputer.".into());
        }
        let c = self.everything(u64::MAX)?;
        self.write(&c, out)
    }
}

fn finite(v: &[f32]) -> Vec<f64> {
    v.iter()
        .filter(|v| v.is_finite())
        .map(|v| f64::from(*v))
        .collect()
}

pub(crate) fn put(c: &mut PointCloud, name: &str, v: Values) {
    match c.dim_mut(name) {
        Some(d) => *d = Dimension::new(name, v),
        None => c.dimensions.push(Dimension::new(name, v)),
    }
}

/// Kolumny x, y, z po ustawieniu chmury.
fn moved(c: &PointCloud, m: &Motion) -> [Vec<f64>; 3] {
    let mut v = ["x", "y", "z"].map(|n| c.dim(n).map(|d| d.to_f64()).unwrap_or_default());
    if !m.same {
        for i in 0..v[0].len() {
            let p = m.apply([v[0][i], v[1][i], v[2][i]]);
            (0..3).for_each(|k| v[k][i] = p[k]);
        }
    }
    v
}

fn cloud_of(v: [Vec<f64>; 3], crs: &SpatialRef) -> PointCloud {
    let [x, y, z] = v.map(Values::F64);
    from_dimensions(
        vec![
            Dimension::new("x", x),
            Dimension::new("y", y),
            Dimension::new("z", z),
        ],
        crs.clone(),
    )
}
