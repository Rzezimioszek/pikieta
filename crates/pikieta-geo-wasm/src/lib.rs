//! Dowolne układy EPSG w wątku interfejsu: opis, wyszukiwanie, przeliczenia i redukcje. Współrzędne są
//! zawsze w kolejności wschód, północ.

use pikieta_geo::{describe, search_planar, Crs, CrsInfo, Reductions, Transform};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use wasm_bindgen::prelude::*;

fn err(e: pikieta_geo::Error) -> JsError {
    JsError::new(&e.to_string())
}

fn entry(c: &CrsInfo) -> Value {
    json!({ "code": c.code, "name": c.name, "area": c.area, "bounds": c.bounds })
}

/// Opis układu (JSON): kod, nazwa, obszar, czy pierwsza oś to północ i czy nadaje się na układ projektu.
#[wasm_bindgen]
pub fn crs_info(code: u32) -> Result<String, JsError> {
    let crs = Crs::epsg(code).map_err(err)?;
    let info = describe(code).unwrap_or(CrsInfo {
        code: format!("EPSG:{code}"),
        name: crs.name(),
        area: String::new(),
        bounds: None,
    });
    let mut v = entry(&info);
    v["northFirst"] = json!(crs.north_first());
    v["planar"] = json!(crs.is_planar());
    Ok(v.to_string())
}

/// Układy płaskie w metrach pasujące do wszystkich słów (JSON).
#[wasm_bindgen]
pub fn crs_search(text: &str, limit: usize) -> String {
    Value::Array(search_planar(text, limit).iter().map(entry).collect()).to_string()
}

/// Kalibracja skanu na punkty dostosowania; dane i wynik w JSON.
#[wasm_bindgen]
pub fn georef(json: &str) -> Result<String, JsError> {
    let v = serde_json::from_str(json).map_err(|e| JsError::new(&e.to_string()))?;
    pikieta_calc::georef::georef_json(&v)
        .map(|r| r.to_string())
        .map_err(|e| JsError::new(&e))
}

thread_local! {
    static TRANSFORMS: RefCell<HashMap<(u32, u32), Transform>> = RefCell::default();
    static HEIGHTS: RefCell<HashMap<u32, Transform>> = RefCell::default();
    static REDUCTIONS: RefCell<HashMap<u32, Reductions>> = RefCell::default();
}

/// Siatka korekt układu 1965 (`PL_grid_001.bin` z programu TRANSPOL); bez bajtów wyłącza ją.
#[wasm_bindgen]
pub fn set_correction(bytes: Option<Vec<u8>>, etrf89: bool) -> Result<(), JsError> {
    use pikieta_geo::pl1965::{set_grid, Frame};
    let frame = if etrf89 {
        Frame::Etrf89
    } else {
        Frame::Etrf2000
    };
    set_grid(bytes.as_deref().map(|b| (b, frame)), false).map_err(|e| JsError::new(&e))?;
    // Zapamiętane przeliczenia trzymają poprzednią siatkę.
    TRANSFORMS.with_borrow_mut(HashMap::clear);
    Ok(())
}

fn with_transform<T>(
    from: u32,
    to: u32,
    f: impl FnOnce(&Transform) -> Result<T, JsError>,
) -> Result<T, JsError> {
    TRANSFORMS.with_borrow_mut(|m| {
        if !m.contains_key(&(from, to)) {
            let t = Transform::new(&Crs::epsg(from).map_err(err)?, &Crs::epsg(to).map_err(err)?)
                .map_err(err)?;
            m.insert((from, to), t);
        }
        f(&m[&(from, to)])
    })
}

fn with_reductions<T>(
    code: u32,
    f: impl FnOnce(&Reductions) -> Result<T, pikieta_geo::Error>,
) -> Option<T> {
    REDUCTIONS.with_borrow_mut(|m| {
        if !m.contains_key(&code) {
            m.insert(code, Reductions::new(&Crs::epsg(code).ok()?).ok()?);
        }
        f(&m[&code]).ok()
    })
}

fn pairs(xy: &[f64]) -> Vec<(f64, f64)> {
    xy.as_chunks::<2>().0.iter().map(|c| (c[0], c[1])).collect()
}

/// Przelicza pary `[wschód, północ, …]`. Punkty, których nie da się przeliczyć, to `NaN`.
#[wasm_bindgen]
pub fn crs_transform(from: u32, to: u32, xy: &[f64]) -> Result<Vec<f64>, JsError> {
    let mut p = pairs(xy);
    with_transform(from, to, |t| t.points(&mut p).map_err(err))?;
    Ok(p.into_iter().flat_map(|(x, y)| [x, y]).collect())
}

/// Dokładność przeliczenia w miejscu (JSON): metry z bazy EPSG albo `null` i czy przyjęto, że układy
/// odniesienia się pokrywają.
#[wasm_bindgen]
pub fn crs_quality(from: u32, to: u32, x: f64, y: f64) -> Result<String, JsError> {
    let q = with_transform(from, to, |t| t.quality_at(x, y, 0.0).map_err(err))?;
    Ok(
        json!({ "accuracy": q.accuracy, "approximate": q.approximate, "operation": q.operation })
            .to_string(),
    )
}

/// Redukcje odcinka: `[skala, długość na elipsoidzie, zbieżność południków w początku (grady)]`.
#[wasm_bindgen]
pub fn crs_line(code: u32, xa: f64, ya: f64, xb: f64, yb: f64) -> Option<Vec<f64>> {
    let (d, c) = with_reductions(code, |r| {
        Ok((r.distance((xa, ya), (xb, yb))?, r.convergence((xa, ya))?))
    })?;
    let grid = (xb - xa).hypot(yb - ya);
    let scale = if d > 0.0 { grid / d } else { 1.0 };
    Some(vec![scale, d, c.to_degrees() / 0.9])
}

/// Pole wieloboku na elipsoidzie [m²].
#[wasm_bindgen]
pub fn crs_area(code: u32, xy: &[f64]) -> Option<f64> {
    with_reductions(code, |r| r.area(&pairs(xy)))
}

/// Udostępnia siatkę geoidy z pliku GeoTIFF, pod nazwą z PROJ CDN.
#[wasm_bindgen]
pub fn geoid_grid(name: &str, bytes: Vec<u8>) {
    pikieta_geo::register_grid(name, bytes);
    HEIGHTS.with_borrow_mut(HashMap::clear);
}

/// Wysokość normalna z elipsoidalnej (GRS80) w układzie `code`, np. 9651 (PL-EVRF2007-NH).
#[wasm_bindgen]
pub fn normal_height(code: u32, lon: f64, lat: f64, h: f64) -> Result<f64, JsError> {
    HEIGHTS.with_borrow_mut(|m| {
        if !m.contains_key(&code) {
            let to = Crs::parse(&format!("EPSG:4258+{code}")).map_err(err)?;
            m.insert(
                code,
                Transform::new(&Crs::epsg(4937).map_err(err)?, &to).map_err(err)?,
            );
        }
        Ok(m[&code].point_h(lon, lat, h).map_err(err)?.2)
    })
}

/// Obliczenia na JSON wspólne z serwerem MCP: `srednie`, `porownanie`, `punkt_ukryty` i `dziennik`.
#[wasm_bindgen]
pub fn field_calc(name: &str, json: &str) -> Result<String, JsError> {
    let v = serde_json::from_str(json).map_err(|e| JsError::new(&e.to_string()))?;
    pikieta_calc::field_json(name, &v)
        .map(|r| r.to_string())
        .map_err(|e| JsError::new(&e))
}

/// Dziennik z pliku instrumentu (GSI, SDR) albo tabeli.
#[wasm_bindgen]
pub fn read_fieldbook(text: &str) -> Result<String, JsError> {
    pikieta_calc::fieldbook::read_json(text)
        .map(|r| r.to_string())
        .map_err(|e| JsError::new(&e))
}
