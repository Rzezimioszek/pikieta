//! Operacje na rastrach: przeliczenie układu, przycięcie, mozaika, kalkulator, analizy terenu i warstwice.
//! Wynik to plik GeoTIFF (albo FlatGeobuf dla warstwic): zapisany pod podaną ścieżką albo w pamięci.

use serde_json::Value;
use terrio::ops::calc::{calc, CalcExtent, CalcInput, CalcOptions};
use terrio::ops::contour::{contour_lazy, ContourOptions};
use terrio::ops::dem::{dem, DemOptions, DemProduct};
use terrio::ops::mosaic::{mosaic, MosaicOptions, MosaicSource, ResolutionStrategy};
use terrio::ops::warp::{warp_lazy, Cutline, Nodata, Polygons, WarpOptions};
use terrio::ops::Resampling;
use terrio::raster::DataType;
use terrio::{RasterDataset, RasterWriteOptions, WindowOptions};

use crate::cloud::{Cloud, ToGrid};
use crate::raster::{fits, Raster};
use crate::{err, exact, srs};

/// Wynik operacji: rozszerzenie pliku i treść (pusta, gdy zapisano pod ścieżką).
#[derive(Debug, PartialEq)]
pub struct Made {
    pub ext: &'static str,
    pub bytes: Vec<u8>,
    /// Podsumowanie dla użytkownika.
    pub notes: Vec<String>,
}

impl Made {
    pub fn new(ext: &'static str, bytes: Vec<u8>) -> Self {
        Made {
            ext,
            bytes,
            notes: Vec::new(),
        }
    }
}

fn options() -> RasterWriteOptions {
    RasterWriteOptions {
        compression: Some("deflate".into()),
        tile_size: Some(256),
        ..Default::default()
    }
}

/// Zapisuje raster jako GeoTIFF z kaflami: kolejne odczyty oknami są szybkie.
pub fn finish(ds: &RasterDataset, out: Option<&str>) -> Result<Made, String> {
    let bytes = match out {
        #[cfg(not(target_family = "wasm"))]
        Some(path) => {
            terrio::write_raster_dataset(ds, path, &options()).map_err(err)?;
            Vec::new()
        }
        _ => terrio::memory::write_raster_bytes(ds, "wynik.tif", &options()).map_err(err)?,
    };
    Ok(Made::new("tif", bytes))
}

fn resampling(v: &Value) -> Resampling {
    match v.as_str() {
        Some("nearest") => Resampling::Nearest,
        Some("cubic") => Resampling::Cubic,
        Some("average") => Resampling::Average,
        Some("mode") => Resampling::Mode,
        _ => Resampling::Bilinear,
    }
}

/// Wieloboki GeoJSON (Polygon albo MultiPolygon).
fn polygons(g: &Value) -> Option<Polygons> {
    let ring = |r: &Value| -> Option<Vec<(f64, f64)>> {
        r.as_array()?
            .iter()
            .map(|p| Some((p[0].as_f64()?, p[1].as_f64()?)))
            .collect()
    };
    let poly = |p: &Value| p.as_array()?.iter().map(ring).collect::<Option<Vec<_>>>();
    let c = &g["coordinates"];
    match g["type"].as_str()? {
        "Polygon" => Some(vec![poly(c)?]),
        "MultiPolygon" => c.as_array()?.iter().map(poly).collect(),
        _ => None,
    }
}

/// Operacja na jednym rastrze: `warp`, `clip`, `contour` albo analiza terenu z biblioteki.
pub fn one(r: &mut Raster, op: &str, a: &Value, out: Option<&str>) -> Result<Made, String> {
    match op {
        "warp" => warp(r, a, out),
        "clip" => clip(r, a, out),
        "contour" => contour(r, a),
        _ => terrain(r, op, a, out),
    }
}

fn warp(r: &mut Raster, a: &Value, out: Option<&str>) -> Result<Made, String> {
    let epsg = a["epsg"].as_u64().ok_or("Podaj układ wyniku.")? as u32;
    let cell = a["cell"].as_f64().filter(|c| *c > 0.0);
    let o = WarpOptions {
        src_srs: Some(exact(&r.crs)),
        dst_srs: Some(exact(&srs(epsg)?)),
        resolution: cell.map(|c| (c, c)),
        resampling: resampling(&a["resampling"]),
        ..Default::default()
    };
    let (gt, w, h) = terrio::ops::warp::suggested_grid(
        r.src.width(),
        r.src.height(),
        r.src.geo_transform(),
        &exact(&r.crs),
        &exact(&srs(epsg)?),
    )
    .map_err(err)?;
    let k = cell.map_or(1.0, |c| gt[1] / c);
    fits(
        (w as f64 * k) as usize,
        (h as f64 * k) as usize,
        r.src.band_count(),
    )?;
    let mut ds = warp_lazy(&mut r.src, &o).map_err(err)?;
    // W pliku ma być kod układu, a nie definicja z siatką, której poza Pikietą nikt nie ma.
    ds.raster.crs = srs(epsg)?.to_crs_info();
    finish(&ds, out)
}

/// Wycina prostokąt `bbox` albo wielobok `polygon` (układ `epsg`). Komórki zostają na swoim miejscu
/// i zachowują wartości.
fn clip(r: &mut Raster, a: &Value, out: Option<&str>) -> Result<Made, String> {
    let from = srs(a["epsg"].as_u64().ok_or("Podaj układ obszaru.")? as u32)?;
    let cut = polygons(&a["polygon"]);
    let b: [f64; 4] = match &cut {
        Some(p) => {
            let mut b = [
                f64::INFINITY,
                f64::INFINITY,
                f64::NEG_INFINITY,
                f64::NEG_INFINITY,
            ];
            for (x, y) in p.iter().flatten().flatten() {
                b = [b[0].min(*x), b[1].min(*y), b[2].max(*x), b[3].max(*y)];
            }
            b
        }
        None => {
            let v: Vec<f64> = a["bbox"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_f64)
                .collect();
            v.try_into().map_err(|_| "Podaj obszar.")?
        }
    };
    let b =
        crate::rebox(b, &from, &r.crs).ok_or("Obszaru nie da się przeliczyć do układu rastra.")?;
    let gt = r.src.geo_transform();
    let (w, h) = (r.src.width(), r.src.height());
    let e = r.extent();
    if !crate::overlap(&b, &e) {
        return Err("Obszar leży poza rastrem.".into());
    }
    let b = [
        b[0].max(e[0]),
        b[1].max(e[1]),
        b[2].min(e[2]),
        b[3].min(e[3]),
    ];
    let win = terrio::ops::raster_clip::bbox_window(&gt, w, h, b).map_err(err)?;
    fits(win.width, win.height, r.src.band_count())?;
    let ds = if let Some(p) = cut {
        let at = |c: usize, r: usize| {
            let (c, r) = (c as f64, r as f64);
            (gt[0] + c * gt[1] + r * gt[2], gt[3] + c * gt[4] + r * gt[5])
        };
        let (x0, y1) = at(win.x, win.y);
        let (x1, y0) = at(win.x + win.width, win.y + win.height);
        let declared = r.src.nodata().is_some();
        let real = matches!(r.src.data_type(), DataType::F32 | DataType::F64);
        let o = WarpOptions {
            src_srs: Some(exact(&r.crs)),
            dst_srs: Some(exact(&r.crs)),
            extent: Some((x0, y0, x1, y1)),
            size: Some((win.width, win.height)),
            resampling: Resampling::Nearest,
            // Komórki poza wielobokiem potrzebują wartości „brak danych”.
            dst_nodata: if declared {
                Nodata::Auto
            } else {
                Nodata::Values(vec![if real { -9999.0 } else { 0.0 }])
            },
            cutline: Some(Cutline {
                polygons: p,
                srs: Some(exact(&from)),
            }),
            ..Default::default()
        };
        let mut ds = warp_lazy(&mut r.src, &o).map_err(err)?;
        ds.raster.crs = r.crs.to_crs_info();
        ds
    } else {
        let mut ds = r
            .src
            .read_window(win, &WindowOptions::default())
            .map_err(err)?;
        ds.raster.crs = r.crs.to_crs_info();
        ds
    };
    finish(&ds, out)
}

fn terrain(r: &mut Raster, op: &str, a: &Value, out: Option<&str>) -> Result<Made, String> {
    let product = DemProduct::parse(op).map_err(|_| format!("Nieznana analiza {op}."))?;
    let num = |k: &str, alt: f64| a[k].as_f64().filter(|v| v.is_finite()).unwrap_or(alt);
    let o = DemOptions {
        band: a["band"].as_u64().unwrap_or(1) as usize,
        z: num("exaggeration", 1.0),
        azimuth: num("azimuth", 315.0),
        altitude: num("altitude", 45.0),
        slope_percent: a["percent"].as_bool().unwrap_or(false),
        compute_edges: true,
        ..Default::default()
    };
    // Plik na dysku liczy się pasami, więc rozmiar rastra nie ma znaczenia.
    #[cfg(not(target_family = "wasm"))]
    if let Some(path) = out {
        if !r.assumed {
            terrio::ops::dem::dem_to_path(&mut r.src, product, &o, path, &options())
                .map_err(err)?;
            return Ok(Made::new("tif", Vec::new()));
        }
    }
    finish(&dem(&r.whole()?, product, &o).map_err(err)?, out)
}

fn contour(r: &mut Raster, a: &Value) -> Result<Made, String> {
    let interval = a["interval"]
        .as_f64()
        .filter(|v| *v > 0.0)
        .ok_or("Odstęp warstwic musi być dodatni.")?;
    let s = r.stats(1)?;
    if (s.max - s.min) / interval > 5000.0 {
        return Err("Za mały odstęp warstwic: wyszłoby ich ponad 5000.".into());
    }
    fits(r.src.width(), r.src.height(), 1)?;
    let o = ContourOptions {
        interval: Some(interval),
        offset: a["offset"].as_f64().unwrap_or(0.0),
        field_name: "H".into(),
        layer_name: "warstwice".into(),
        with_z: true,
        ..Default::default()
    };
    let mut layer = contour_lazy(&mut r.src, &o).map_err(err)?;
    if layer.features.is_empty() {
        return Err("Przy tym odstępie nie ma żadnej warstwicy.".into());
    }
    r.crs.apply_to_layer(&mut layer);
    let bytes = terrio::memory::write_vector_bytes(&[layer], "warstwice.fgb", &Default::default())
        .map_err(err)?;
    Ok(Made::new("fgb", bytes))
}

/// Komunikat o nazwie, której nie ma wśród rastrów; biblioteka podaje go po angielsku.
fn calc_error(e: &str, count: usize) -> String {
    let name = e
        .split_once("name '")
        .and_then(|(_, r)| r.split_once("' is not defined"));
    let Some((name, _)) = name else {
        return e.into();
    };
    let have: Vec<String> = (0..count.min(26))
        .map(|i| char::from(b'A' + i as u8).to_string())
        .collect();
    format!(
        "W wyrażeniu jest {name}, a wybrane rastry to: {}.",
        have.join(", ")
    )
}

/// Operacja na kilku rastrach: `mosaic` albo `calc` (rastry nazywają się kolejno A, B, C…).
pub fn many(
    list: &mut [&mut Raster],
    op: &str,
    a: &Value,
    out: Option<&str>,
) -> Result<Made, String> {
    let sum: usize = list
        .iter()
        .map(|r| r.src.width() * r.src.height() * r.src.band_count())
        .sum();
    fits(sum, 1, 1)?;
    let sets: Vec<RasterDataset> = list
        .iter_mut()
        .map(|r| r.whole())
        .collect::<Result<_, _>>()?;
    let ds = match op {
        "mosaic" => {
            let sources: Vec<MosaicSource> = sets
                .iter()
                .enumerate()
                .map(|(i, ds)| MosaicSource {
                    path: format!("{i}.tif"),
                    ds,
                })
                .collect();
            let o = MosaicOptions {
                resolution: ResolutionStrategy::Highest,
                resampling: resampling(&a["resampling"]),
                ..Default::default()
            };
            mosaic(&sources, &o).map_err(err)?
        }
        "calc" => {
            let expr = a["expr"].as_str().unwrap_or("").trim();
            if expr.is_empty() {
                return Err("Puste wyrażenie.".into());
            }
            let inputs: Vec<CalcInput> = sets
                .iter()
                .enumerate()
                .map(|(i, ds)| CalcInput {
                    name: char::from(b'A' + (i % 26) as u8).to_string(),
                    ds,
                    band: 1,
                })
                .collect();
            let o = CalcOptions {
                // Potęga jak w kalkulatorze pól i w QGIS; biblioteka czyta `^` jako działanie na bitach.
                calc: vec![expr.replace('^', "**")],
                output_type: Some(DataType::F32),
                nodata: terrio::ops::calc::CalcNodata::Value(-9999.0),
                extent: CalcExtent::Intersect,
                projection_check: true,
                ..Default::default()
            };
            calc(&inputs, &o).map_err(|e| calc_error(&err(e), sets.len()))?
        }
        _ => return Err(format!("Nieznana operacja {op}.")),
    };
    finish(&ds, out)
}

/// Raster z modelu 3D: `kind` to `dsm` (wysokości) albo `ortho` (barwy widoku z góry).
pub fn from_model(
    m: &mut crate::Model,
    kind: &str,
    a: &Value,
    out: Option<&str>,
) -> Result<Made, String> {
    let ds = m.raster(kind, a["cell"].as_f64().unwrap_or(0.1))?;
    finish(&ds, out)
}

/// Chmura w ustawionym położeniu jako plik LAZ.
pub fn save_cloud(c: &mut Cloud, out: Option<&str>) -> Result<Made, String> {
    c.save(out).map(|bytes| Made::new("laz", bytes))
}

/// Model terenu z chmury punktów.
pub fn from_cloud(c: &mut Cloud, a: &Value, out: Option<&str>) -> Result<Made, String> {
    let ds = c.grid(&ToGrid {
        cell: a["cell"].as_f64().unwrap_or(1.0),
        classes: a["classes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_u64().map(|n| n as u8))
            .collect(),
        method: a["method"].as_str().unwrap_or("tin").into(),
    })?;
    finish(&ds, out)
}
