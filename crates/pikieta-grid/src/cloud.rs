//! Chmura punktów (LAS, LAZ, COPC, E57, PLY): podgląd jako kafle mapy, filtr klas i siatka terenu.
//!
//! Plik COPC jest czytany kawałkami z drzewa zapisanego w pliku. Zwykły LAS i LAZ nie ma takiego
//! indeksu, więc podgląd to równomierna próbka trzymana w pamięci; siatka liczy się z całego pliku.

use serde_json::{json, Value};
use terrio::crs::SpatialRef;
use terrio::pointcloud::grid::{grid_reader, GridMethod, GridOptions, GridStat};
use terrio::pointcloud::{self, PointCloud, PointCloudReader, PointFilter, PointReadOptions};
use terrio::raster::DataType;
use terrio::sparse::SparseFile;
use terrio::RasterDataset;

use crate::paint::{ramp, CLASS_COLORS};
use crate::raster::fits;
use crate::{epsg_of, err, exact, overlap, rebox, srs, Tile};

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

/// Punkty do rysowania: kolumny, bez zbędnych wymiarów.
#[derive(Default)]
struct Points {
    x: Vec<f64>,
    y: Vec<f64>,
    z: Vec<f32>,
    class: Vec<u8>,
    intensity: Vec<u16>,
    rgb: Vec<[u8; 3]>,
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
        Points {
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

    fn color(&self, p: &Points, i: usize) -> [u8; 3] {
        let unit = |v: f64| (v - self.range[0]) / (self.range[1] - self.range[0]).max(1e-9);
        match self.by {
            By::Class => {
                let c = p.class.get(i).copied().unwrap_or(0) as usize;
                CLASS_COLORS.get(c).copied().unwrap_or([150; 3])
            }
            By::Height => ramp(&self.colors, unit(f64::from(p.z[i]))),
            By::Intensity => {
                [(unit(f64::from(p.intensity.get(i).copied().unwrap_or(0))).clamp(0.0, 1.0) * 255.0)
                    as u8; 3]
            }
            By::Rgb => p.rgb.get(i).copied().unwrap_or([150; 3]),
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
    reader: PointCloudReader,
    crs: SpatialRef,
    assumed: bool,
    pub sparse: Option<SparseFile>,
    copc: bool,
    preview: Option<Preview>,
    /// Liczba punktów klas w próbce.
    classes: Vec<(u8, usize)>,
    sampled: bool,
}

impl Cloud {
    #[cfg(not(target_family = "wasm"))]
    pub fn open_path(path: &str, fallback: Option<u32>) -> Result<Self, String> {
        Self::new(pointcloud::open_points(path).map_err(err)?, fallback, None)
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
        let assumed = crs.is_unknown();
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

    pub fn epsg(&self) -> Option<u32> {
        epsg_of(&self.crs)
    }

    pub fn extent(&self) -> [f64; 4] {
        let h = self.reader.header();
        [h.min[0], h.min[1], h.max[0], h.max[1]]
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
        let area = ((h.max[0] - h.min[0]) * (h.max[1] - h.min[1])).max(1e-9);
        json!({
            "count": h.point_count,
            "epsg": self.epsg(),
            "crs": self.crs.name(),
            "assumed": self.assumed,
            "extent": self.extent(),
            "z": [h.min[2], h.max[2]],
            "density": h.point_count as f64 / area,
            "format": self.reader.format_name(),
            "sampled": self.sampled && !self.copc,
            "classes": self.classes,
            "rgb": p.is_some_and(|p| !p.rgb.is_empty()),
            "heights": p.and_then(|p| range(p.z.iter().map(|v| f64::from(*v)).collect())),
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
        let read;
        let (points, list) = if self.copc {
            let cloud = self
                .reader
                .read(&PointReadOptions {
                    filter: PointFilter {
                        bounds: Some(area),
                        ..Default::default()
                    },
                    resolution: Some((area[2] - area[0]) / t.width as f64 * dots.size as f64),
                    ..Default::default()
                })
                .map_err(err)?;
            read = Points::from(&cloud);
            let n = read.x.len();
            (&read, (0..n).collect())
        } else {
            match &self.preview {
                Some(p) => (&p.points, p.within(&area)),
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
        let mut xy: Vec<(f64, f64)> = list.iter().map(|&i| (points.x[i], points.y[i])).collect();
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
            let color = dots.color(points, i);
            let z = points.z[i];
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
        let read;
        let (points, mut list): (&Points, Vec<usize>) = if self.copc {
            let size = ((area[2] - area[0]) * (area[3] - area[1])).max(1e-9);
            let cloud = self
                .reader
                .read(&PointReadOptions {
                    filter: PointFilter {
                        bounds: Some(area),
                        ..Default::default()
                    },
                    resolution: Some((size / max.max(1) as f64).sqrt()),
                    ..Default::default()
                })
                .map_err(err)?;
            read = Points::from(&cloud);
            let n = read.x.len();
            (&read, (0..n).collect())
        } else {
            match &self.preview {
                Some(p) => (&p.points, p.within(&area)),
                None => return Ok(Default::default()),
            }
        };
        list.retain(|&i| {
            let (x, y) = (points.x[i], points.y[i]);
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
        let mut xy: Vec<(f64, f64)> = list.iter().map(|&i| (points.x[i], points.y[i])).collect();
        if !to.same_as(&self.crs) && !self.crs.is_unknown() {
            terrio::crs::Transformer::new(&exact(&self.crs), &exact(&to))
                .and_then(|t| t.transform_slice(&mut xy))
                .map_err(err)?;
        }
        Ok((
            xy.iter()
                .zip(&list)
                .flat_map(|(p, &i)| [p.0, p.1, f64::from(points.z[i])])
                .collect(),
            list.iter().flat_map(|&i| dots.color(points, i)).collect(),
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
        grid_reader(&mut self.reader, &read, &options, Some(&self.crs)).map_err(err)
    }
}
