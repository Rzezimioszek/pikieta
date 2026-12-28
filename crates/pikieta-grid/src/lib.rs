//! Rastry, chmury punktów i modele 3D. Plik nie jest wczytywany do pamięci: mapa dostaje kafle RGBA w swoim układzie,
//! liczone z odpowiedniego poziomu piramidy, a analizy czytają go pasami albo mówią, że jest za duży.
//!
//! Współrzędne są zawsze w kolejności wschód, północ.

pub mod change;
pub mod cloud;
pub mod cloud_ops;
pub mod evr;
pub mod evr_write;
pub mod lazcut;
pub mod mbtiles;
pub mod model;
mod model_read;
pub mod paint;
pub mod place;
pub mod process;
pub mod raster;
pub mod scan;
pub mod tables;

pub use cloud::Cloud;
pub use evr::Evr;
pub use model::Model;
pub use place::Place;
pub use raster::Raster;
pub use scan::Scan;
pub use terrio::sparse::SparseFile;

use terrio::crs::SpatialRef;

/// Kafel mapy: prostokąt w układzie `epsg` i rozmiar w pikselach.
#[derive(Debug, Clone, Copy)]
pub struct Tile {
    pub epsg: u32,
    pub bbox: [f64; 4],
    pub width: usize,
    pub height: usize,
}

impl Tile {
    /// Najwięcej pikseli w jednym kaflu.
    const MAX: usize = 4096 * 4096;

    pub fn check(&self) -> Result<(), String> {
        let b = &self.bbox;
        let ok = b.iter().all(|v| v.is_finite()) && b[0] < b[2] && b[1] < b[3];
        if !ok || self.width == 0 || self.height == 0 || self.width * self.height > Self::MAX {
            return Err("Niepoprawny kafel mapy.".into());
        }
        Ok(())
    }
}

pub(crate) fn err(e: terrio::Error) -> String {
    e.to_string()
}

pub(crate) fn srs(epsg: u32) -> Result<SpatialRef, String> {
    SpatialRef::from_epsg(epsg).map_err(err)
}

/// Układ do przeliczania: strefa układu 1965 z wczytaną siatką korekt GUGiK zamiast parametrów z bazy.
pub(crate) fn exact(s: &SpatialRef) -> SpatialRef {
    match s.authority() {
        Some(("EPSG", code)) => pikieta_geo::pl1965::definition(code)
            .and_then(|d| SpatialRef::parse_literal(&d).ok())
            .unwrap_or_else(|| s.clone()),
        _ => s.clone(),
    }
}

/// Kod EPSG układu, także zapisanego definicją bez kodu (np. PRJ albo klucze użytkownika w GeoTIFF).
/// Układ geograficzny przy współrzędnych, które nie mogą być stopniami. Taki opis wpisują do LAS programy,
/// które nie znały układu, więc plik traktuje się tak, jakby układu nie podawał.
pub(crate) fn impossible(crs: &SpatialRef, corners: &[f64]) -> bool {
    crs.is_geographic() && corners.iter().any(|v| v.abs() > 1000.0)
}

pub(crate) fn epsg_of(s: &SpatialRef) -> Option<u32> {
    if let Some(("EPSG", code)) = s.authority() {
        return Some(code);
    }
    let c = pikieta_geo::Crs::parse(&s.to_wkt()?).ok()?;
    c.identified().epsg_code()
}

/// Prostokąt po przeliczeniu układu (z siatki punktów na bokach i wewnątrz); `None`, gdy nic się nie da.
pub(crate) fn rebox(b: [f64; 4], from: &SpatialRef, to: &SpatialRef) -> Option<[f64; 4]> {
    if from.same_as(to) || from.is_unknown() || to.is_unknown() {
        return Some(b);
    }
    let t = terrio::crs::Transformer::new(&exact(from), &exact(to)).ok()?;
    let mut out = [
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    ];
    for i in 0..=10 {
        for j in 0..=10 {
            let x = b[0] + (b[2] - b[0]) * f64::from(i) / 10.0;
            let y = b[1] + (b[3] - b[1]) * f64::from(j) / 10.0;
            if let Ok((x, y)) = t.transform(x, y) {
                if x.is_finite() && y.is_finite() {
                    out = [out[0].min(x), out[1].min(y), out[2].max(x), out[3].max(y)];
                }
            }
        }
    }
    (out[0] <= out[2]).then_some(out)
}

pub(crate) fn overlap(a: &[f64; 4], b: &[f64; 4]) -> bool {
    a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]
}

/// Cały plik z przeglądarki w pamięci: brakujące kawałki zgłasza naraz, a wołający dociąga je i powtarza polecenie.
pub fn fetch_all(f: &SparseFile) -> Result<(), String> {
    const PIECE: u64 = 4 << 20;
    let mut result = Ok(());
    let mut at = 0;
    while at < f.len() {
        let n = PIECE.min(f.len() - at);
        if let Err(e) = f.read_exact_at(at, n as usize) {
            result = Err(e.to_string());
        }
        at += n;
    }
    result
}

/// Punkt układu `epsg` w układzie `to`.
pub(crate) fn convert(at: [f64; 2], epsg: u32, to: &SpatialRef) -> Result<[f64; 2], String> {
    let from = srs(epsg)?;
    if from.same_as(to) || to.is_unknown() {
        return Ok(at);
    }
    terrio::crs::Transformer::new(&exact(&from), &exact(to))
        .and_then(|t| t.transform(at[0], at[1]))
        .map(|(x, y)| [x, y])
        .map_err(err)
}

/// Współrzędne bliskie zera: układ lokalny, plik trzeba ustawić na mapie.
pub(crate) fn local(e: &[f64; 4]) -> bool {
    e.iter().all(|v| v.abs() < 50_000.0)
}
