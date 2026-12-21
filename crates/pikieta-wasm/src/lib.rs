//! Wiązania WebAssembly: cienka warstwa nad crate'ami rdzenia.

use pikieta_calc::LineOffset;
use pikieta_core::{grad_to_rad, rad_to_grad, Point2};
use pikieta_crs::Crs;
use pikieta_io::{ColumnOrder, PointRecord};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct AzimuthDistance {
    /// Azymut w gradach, zakres [0, 400).
    pub azimuth_grad: f64,
    /// Długość w metrach.
    pub distance: f64,
}

/// Azymut i długość odcinka A → B. `x` to północ, `y` to wschód.
/// Zwraca `undefined`, gdy punkty się pokrywają.
#[wasm_bindgen]
pub fn azimuth_distance(xa: f64, ya: f64, xb: f64, yb: f64) -> Option<AzimuthDistance> {
    pikieta_calc::azimuth_distance(Point2::new(xa, ya), Point2::new(xb, yb)).map(|(az, d)| {
        AzimuthDistance {
            azimuth_grad: rad_to_grad(az),
            distance: d,
        }
    })
}

/// Wersja rdzenia, do pokazania w interfejsie.
#[wasm_bindgen]
pub fn core_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Przelicza punkt między układami płaskimi podanymi kodami EPSG.
/// Zwraca `[x, y]` albo `undefined` dla nieobsługiwanego układu.
#[wasm_bindgen]
pub fn transform(from_epsg: u32, to_epsg: u32, x: f64, y: f64) -> Option<Vec<f64>> {
    let from = Crs::from_epsg(from_epsg)?;
    let to = Crs::from_epsg(to_epsg)?;
    let p = pikieta_crs::transform(Point2::new(x, y), from, to);
    Some(vec![p.x, p.y])
}

/// Współrzędne płaskie na geodezyjne. Zwraca `[szerokość, długość]` w stopniach
/// albo `undefined` dla nieobsługiwanego układu.
#[wasm_bindgen]
pub fn to_geodetic(epsg: u32, x: f64, y: f64) -> Option<Vec<f64>> {
    let g = Crs::from_epsg(epsg)?.inverse(Point2::new(x, y));
    Some(vec![g.lat, g.lon])
}

/// Redukcje odwzorowawcze odcinka A → B w układzie o podanym kodzie EPSG.
/// Zwraca `[skala odcinka, długość na elipsoidzie, zbieżność południków w A (grady)]`
/// albo `undefined` dla nieobsługiwanego układu.
#[wasm_bindgen]
pub fn line_reduction(epsg: u32, xa: f64, ya: f64, xb: f64, yb: f64) -> Option<Vec<f64>> {
    let crs = Crs::from_epsg(epsg)?;
    let (a, b) = (Point2::new(xa, ya), Point2::new(xb, yb));
    Some(vec![
        crs.line_scale(a, b),
        crs.ellipsoidal_distance(a, b),
        rad_to_grad(crs.convergence(a)),
    ])
}

fn points_from_flat(coords: &[f64]) -> Vec<Point2> {
    coords
        .as_chunks::<2>()
        .0
        .iter()
        .map(|c| Point2::new(c[0], c[1]))
        .collect()
}

/// Metoda biegunowa: punkt ze stanowiska po azymucie (grady) i długości. Zwraca `[x, y]`.
#[wasm_bindgen]
pub fn polar(xs: f64, ys: f64, azimuth_grad: f64, distance: f64) -> Vec<f64> {
    let p = pikieta_calc::polar(Point2::new(xs, ys), grad_to_rad(azimuth_grad), distance);
    vec![p.x, p.y]
}

/// Domiary punktu P względem linii A → B. Zwraca `[miara bieżąca, domiar]`
/// (domiar dodatni po prawej) albo `undefined`, gdy A i B się pokrywają.
#[wasm_bindgen]
pub fn line_offset(xa: f64, ya: f64, xb: f64, yb: f64, xp: f64, yp: f64) -> Option<Vec<f64>> {
    let m = pikieta_calc::line_offset(
        Point2::new(xa, ya),
        Point2::new(xb, yb),
        Point2::new(xp, yp),
    )?;
    Some(vec![m.along, m.offset])
}

/// Punkt o zadanych domiarach względem linii A → B. Zwraca `[x, y]`.
#[wasm_bindgen]
pub fn point_from_offset(
    xa: f64,
    ya: f64,
    xb: f64,
    yb: f64,
    along: f64,
    offset: f64,
) -> Option<Vec<f64>> {
    let p = pikieta_calc::point_from_offset(
        Point2::new(xa, ya),
        Point2::new(xb, yb),
        LineOffset { along, offset },
    )?;
    Some(vec![p.x, p.y])
}

/// Przecięcie prostych A → B i C → D. `coords` to `[xa, ya, xb, yb, xc, yc, xd, yd]`.
/// Zwraca `[x, y]` albo `undefined` dla prostych równoległych.
#[wasm_bindgen]
pub fn line_intersection(coords: &[f64]) -> Option<Vec<f64>> {
    let [a, b, c, d] = points_from_flat(coords).try_into().ok()?;
    let p = pikieta_calc::line_intersection(a, b, c, d)?;
    Some(vec![p.x, p.y])
}

/// Wcięcie liniowe. Zwraca `[x lewy, y lewy, x prawy, y prawy]` względem kierunku A → B
/// albo `undefined`, gdy okręgi się nie przecinają.
#[wasm_bindgen]
pub fn distance_intersection(
    xa: f64,
    ya: f64,
    ra: f64,
    xb: f64,
    yb: f64,
    rb: f64,
) -> Option<Vec<f64>> {
    let (l, r) =
        pikieta_calc::distance_intersection(Point2::new(xa, ya), ra, Point2::new(xb, yb), rb)?;
    Some(vec![l.x, l.y, r.x, r.y])
}

/// Pole wieloboku. `coords` to `[x1, y1, x2, y2, ...]`. Zwraca `[pole ze współrzędnych,
/// pole na elipsoidzie]` albo `undefined` dla nieobsługiwanego układu.
#[wasm_bindgen]
pub fn polygon_area(epsg: u32, coords: &[f64]) -> Option<Vec<f64>> {
    let points = points_from_flat(coords);
    let crs = Crs::from_epsg(epsg)?;
    Some(vec![
        pikieta_calc::area(&points),
        crs.ellipsoidal_area(&points),
    ])
}

/// Wynik odczytu wykazu współrzędnych.
#[wasm_bindgen]
pub struct ParsedPoints {
    ids: Vec<String>,
    coords: Vec<f64>,
    codes: Vec<String>,
    errors: Vec<String>,
}

#[wasm_bindgen]
impl ParsedPoints {
    #[wasm_bindgen(getter)]
    pub fn ids(&self) -> Vec<String> {
        self.ids.clone()
    }

    /// Trójki `[x, y, h]`; brak wysokości to `NaN`.
    #[wasm_bindgen(getter)]
    pub fn coords(&self) -> Vec<f64> {
        self.coords.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn codes(&self) -> Vec<String> {
        self.codes.clone()
    }

    /// Komunikaty o wierszach, których nie udało się odczytać.
    #[wasm_bindgen(getter)]
    pub fn errors(&self) -> Vec<String> {
        self.errors.clone()
    }
}

fn column_order(yx: bool) -> ColumnOrder {
    if yx {
        ColumnOrder::NrYX
    } else {
        ColumnOrder::NrXY
    }
}

/// Odczytuje tekstowy wykaz współrzędnych. `yx` oznacza kolejność numer, Y, X.
#[wasm_bindgen]
pub fn parse_points(text: &str, yx: bool) -> ParsedPoints {
    let parsed = pikieta_io::parse_points(text, column_order(yx));
    ParsedPoints {
        coords: parsed
            .points
            .iter()
            .flat_map(|p| [p.x, p.y, p.h.unwrap_or(f64::NAN)])
            .collect(),
        codes: parsed.points.iter().map(|p| p.code.clone()).collect(),
        ids: parsed.points.into_iter().map(|p| p.id).collect(),
        errors: parsed
            .errors
            .into_iter()
            .map(|e| format!("wiersz {}: {}", e.line, e.message))
            .collect(),
    }
}

/// Zapisuje wykaz współrzędnych. `coords` to trójki `[x, y, h]`, brak wysokości to `NaN`.
#[wasm_bindgen]
pub fn write_points(
    ids: Vec<String>,
    coords: &[f64],
    codes: Vec<String>,
    yx: bool,
    decimals: usize,
) -> String {
    let points: Vec<PointRecord> = ids
        .into_iter()
        .zip(coords.as_chunks::<3>().0)
        .zip(codes)
        .map(|((id, c), code)| PointRecord {
            id,
            x: c[0],
            y: c[1],
            h: (!c[2].is_nan()).then_some(c[2]),
            code,
        })
        .collect();
    pikieta_io::write_points(&points, column_order(yx), decimals)
}

/// Zaokrągla regułą „do parzystej” i zwraca zapis z kropką dziesiętną.
#[wasm_bindgen]
pub fn fmt(value: f64, decimals: usize) -> String {
    pikieta_core::round_half_even(value, decimals)
}

/// Składa raport z danych w JSON. `format` to `txt` albo `html`.
#[wasm_bindgen]
pub fn render_report(json: &str, format: &str) -> Result<String, JsError> {
    let report = pikieta_report::from_json(json).map_err(|e| JsError::new(&e))?;
    let generator = format!("Pikieta {}", env!("CARGO_PKG_VERSION"));
    match format {
        "txt" => Ok(pikieta_report::to_text(&report)),
        "html" => Ok(pikieta_report::to_html(&report, &generator)),
        _ => Err(JsError::new("nieznany format raportu")),
    }
}

// --- GML ---

/// Wczytany dokument GML; drzewo XML zostaje w pamięci WASM, do JS trafiają widoki.
#[wasm_bindgen]
pub struct GmlDoc(pikieta_gml::GmlDocument);

#[wasm_bindgen]
impl GmlDoc {
    #[wasm_bindgen(constructor)]
    pub fn new(text: &str) -> Result<GmlDoc, JsError> {
        pikieta_gml::GmlDocument::parse(text)
            .map(GmlDoc)
            .map_err(|e| JsError::new(&format!("Błąd XML w {e}")))
    }

    /// Lekki indeks obiektów (JSON).
    pub fn index_json(&self) -> String {
        self.0.index_json()
    }

    /// Geometria do mapy jako bufor binarny, w układzie `target_epsg` (0 = bez przeliczania).
    pub fn render_buffer(&self, target_epsg: u32) -> Vec<u8> {
        self.0
            .render_buffer((target_epsg != 0).then_some(target_epsg))
    }

    /// Teksty kartograficzne (PrezentacjaGraficzna) w układzie `target_epsg` (0 = bez przeliczania).
    pub fn texts_json(&self, target_epsg: u32) -> String {
        self.0.texts_json((target_epsg != 0).then_some(target_epsg))
    }

    /// Rysunek DXF (R12, Windows-1250) w układzie `target_epsg`; klasy z `hidden` pominięte.
    pub fn to_dxf(&self, target_epsg: u32, text_height: f64, hidden: Vec<String>) -> Vec<u8> {
        self.0.to_dxf(
            (target_epsg != 0).then_some(target_epsg),
            text_height,
            &hidden,
        )
    }

    pub fn class_table_json(&self, class: &str) -> String {
        self.0.class_table_json(class)
    }

    pub fn properties_json(&self, feature: usize) -> String {
        self.0.properties_json(feature)
    }

    pub fn issues_json(&self) -> String {
        self.0.issues_json()
    }

    /// Zmienia atrybut; zwraca nową etykietę obiektu.
    pub fn set_property(
        &mut self,
        feature: usize,
        key: &str,
        value: &str,
    ) -> Result<String, JsError> {
        self.0
            .set_property(feature, key, value)
            .map_err(|e| JsError::new(&e))?;
        Ok(self.0.features[feature].label.clone())
    }

    /// Dokument jako tekst; bez zmian identyczny z wczytanym.
    pub fn to_xml(&self) -> String {
        self.0.to_xml()
    }

    /// Geometria obiektu jako GeoJSON (wschód, północ) w układzie `target_epsg` (0 = układ pliku).
    pub fn geometry_geojson(&self, feature: usize, target_epsg: u32) -> Result<String, JsError> {
        self.0
            .geometry_geojson(feature, (target_epsg != 0).then_some(target_epsg))
            .map_err(|e| JsError::new(&e))
    }

    /// Zastępuje geometrię obiektu geometrią GeoJSON w układzie `target_epsg`.
    pub fn set_geometry(
        &mut self,
        feature: usize,
        geojson: &str,
        target_epsg: u32,
    ) -> Result<(), JsError> {
        self.0
            .set_geometry_geojson(feature, geojson, (target_epsg != 0).then_some(target_epsg))
            .map_err(|e| JsError::new(&e))
    }

    pub fn delete_feature(&mut self, feature: usize) -> Result<(), JsError> {
        self.0.delete_feature(feature).map_err(|e| JsError::new(&e))
    }

    pub fn restore_feature(&mut self, feature: usize) -> Result<(), JsError> {
        self.0
            .restore_feature(feature)
            .map_err(|e| JsError::new(&e))
    }

    /// Powiela obiekt; zwraca numer kopii.
    pub fn copy_feature(&mut self, feature: usize) -> Result<usize, JsError> {
        self.0.copy_feature(feature).map_err(|e| JsError::new(&e))
    }

    /// Warstwa jako plik w formacie `format` (`pikieta_formats::EXPORT_FORMATS`); `epsg` to układ projektu.
    pub fn export(
        &self,
        format: &str,
        epsg: u32,
        hidden: Vec<String>,
        name: &str,
    ) -> Result<Vec<u8>, JsError> {
        pikieta_formats::export_layer(&self.0, format, epsg, &hidden, name)
            .map_err(|e| JsError::new(&e))
    }

    /// Kontrola jakości wieloboków (działek) w układzie `epsg` (JSON).
    pub fn quality_json(
        &self,
        epsg: u32,
        hidden: Vec<String>,
        tolerance: f64,
    ) -> Result<String, JsError> {
        pikieta_formats::quality_layer(&self.0, epsg, &hidden, tolerance)
            .map_err(|e| JsError::new(&e))
    }

    /// Numery obiektów stykających się z obiektami `selected`.
    pub fn neighbours(
        &self,
        epsg: u32,
        selected: Vec<u32>,
        tolerance: f64,
    ) -> Result<Vec<u32>, JsError> {
        let sel: Vec<usize> = selected.into_iter().map(|i| i as usize).collect();
        pikieta_formats::neighbours_layer(&self.0, epsg, &sel, tolerance)
            .map(|v| v.into_iter().map(|i| i as u32).collect())
            .map_err(|e| JsError::new(&e))
    }
}

/// Formaty eksportu warstwy jako JSON `[[kod, opis, rozszerzenie], …]`.
#[wasm_bindgen]
pub fn export_formats() -> String {
    serde_json::to_string(pikieta_formats::EXPORT_FORMATS).unwrap_or_default()
}

/// Zapisuje punkty jako GML 3.2. `coords` to trójki `[x, y, h]`, brak wysokości to `NaN`.
#[wasm_bindgen]
pub fn points_to_gml(
    ids: Vec<String>,
    coords: &[f64],
    codes: Vec<String>,
    epsg: u32,
    decimals: usize,
) -> String {
    let points: Vec<pikieta_gml::PointOut> = ids
        .iter()
        .zip(coords.as_chunks::<3>().0)
        .zip(&codes)
        .map(|((id, c), code)| pikieta_gml::PointOut {
            id,
            x: c[0],
            y: c[1],
            h: (!c[2].is_nan()).then_some(c[2]),
            code,
        })
        .collect();
    pikieta_gml::points_to_gml(&points, epsg, decimals)
}

/// Ciąg poligonowy z wyrównaniem przybliżonym.
///
/// `kind`: 0 dwustronnie nawiązany, 1 zamknięty, 2 wiszący. `known` to `[x, y]` kolejno: nawiązanie
/// początkowe, punkt początkowy, punkt końcowy, nawiązanie końcowe (dwa ostatnie tylko dla
/// dwustronnie nawiązanego; inaczej NaN). Kąty w gradach. Zwraca JSON z punktami, azymutami
/// i poprawkami (kąty w gradach) albo błąd z opisem.
#[wasm_bindgen]
pub fn traverse(
    kind: u8,
    known: &[f64],
    angles_grad: &[f64],
    distances: &[f64],
    right_angles: bool,
) -> Result<String, JsError> {
    use pikieta_calc::TraverseKind;
    let at = |i: usize| -> Option<Point2> {
        let (x, y) = (*known.get(2 * i)?, *known.get(2 * i + 1)?);
        (x.is_finite() && y.is_finite()).then(|| Point2::new(x, y))
    };
    let kind = match kind {
        0 => TraverseKind::Connected,
        1 => TraverseKind::Closed,
        2 => TraverseKind::Open,
        _ => return Err(JsError::new("nieznany rodzaj ciągu")),
    };
    let t = pikieta_calc::Traverse {
        kind,
        back: at(0).ok_or_else(|| JsError::new("brak punktu nawiązania"))?,
        start: at(1).ok_or_else(|| JsError::new("brak punktu początkowego"))?,
        end: at(2),
        forward: at(3),
        angles: angles_grad.iter().map(|a| grad_to_rad(*a)).collect(),
        distances: distances.to_vec(),
        right_angles,
    };
    let r = pikieta_calc::traverse(&t).map_err(|e| JsError::new(&e))?;
    let grads = |v: &[f64]| v.iter().map(|a| rad_to_grad(*a)).collect::<Vec<_>>();
    Ok(serde_json::json!({
        "points": r.points.iter().flat_map(|p| [p.x, p.y]).collect::<Vec<_>>(),
        "azimuths": grads(&r.azimuths),
        "angleCorrections": grads(&r.angle_corrections),
        "dxCorrections": r.dx_corrections,
        "dyCorrections": r.dy_corrections,
        "angularMisclosure": r.angular_misclosure.map(rad_to_grad),
        "fx": r.misclosure.map(|m| m.0),
        "fy": r.misclosure.map(|m| m.1),
        "length": r.length,
    })
    .to_string())
}

/// Orientacja stanowiska. `refs` to trójki `[x, y, kierunek_g]` nawiązań. Zwraca
/// `[stała_g, odchyłka1_g, długość1, odchyłka2_g, długość2, ...]` albo błąd.
#[wasm_bindgen]
pub fn tachy_orientation(xs: f64, ys: f64, refs: &[f64]) -> Result<Vec<f64>, JsError> {
    let list: Vec<(Point2, f64)> = refs
        .as_chunks::<3>()
        .0
        .iter()
        .map(|r| (Point2::new(r[0], r[1]), grad_to_rad(r[2])))
        .collect();
    let o = pikieta_calc::orientation(Point2::new(xs, ys), &list).map_err(|e| JsError::new(&e))?;
    let mut out = vec![rad_to_grad(o.constant)];
    for (r, d) in o.residuals.iter().zip(&o.distances) {
        out.extend([rad_to_grad(*r), *d]);
    }
    Ok(out)
}

/// Pikieta tachimetryczna. Brak wysokości stanowiska lub kąta zenitalnego jako NaN.
/// Zwraca `[x, y, azymut_g, odl_pozioma, odl_zredukowana, przewyższenie, wysokość]` (NaN, gdy brak).
#[wasm_bindgen]
#[allow(clippy::too_many_arguments)]
pub fn tachy_shot(
    xs: f64,
    ys: f64,
    station_h: f64,
    instrument: f64,
    constant_grad: f64,
    hz_grad: f64,
    zenith_grad: f64,
    distance: f64,
    target: f64,
    curvature: bool,
    to_ellipsoid: bool,
    scale: f64,
) -> Result<Vec<f64>, JsError> {
    let opt = |v: f64| v.is_finite().then_some(v);
    let st = pikieta_calc::Station {
        at: Point2::new(xs, ys),
        height: opt(station_h),
        instrument,
    };
    let m = pikieta_calc::Shot {
        hz: grad_to_rad(hz_grad),
        zenith: opt(zenith_grad).map(grad_to_rad),
        distance,
        target,
    };
    let o = pikieta_calc::ShotOptions {
        curvature,
        to_ellipsoid,
        scale,
    };
    let r = pikieta_calc::shot(&st, grad_to_rad(constant_grad), &m, &o)
        .map_err(|e| JsError::new(&e))?;
    Ok(vec![
        r.point.x,
        r.point.y,
        rad_to_grad(r.azimuth),
        r.horizontal,
        r.reduced,
        r.dh.unwrap_or(f64::NAN),
        r.height.unwrap_or(f64::NAN),
    ])
}

/// Elementy tyczenia: stanowisko, nawiązanie z odczytem [g] i punkt tyczony.
/// Zwraca `[azymut_g, odczyt_g, kąt_g, długość_w_układzie]` albo `undefined`, gdy punkty się pokrywają.
#[wasm_bindgen]
pub fn stakeout(coords: &[f64], ref_reading_grad: f64) -> Option<Vec<f64>> {
    let p = points_from_flat(coords);
    let [st, reference, target] = p.as_slice() else {
        return None;
    };
    let e = pikieta_calc::stakeout(*st, *reference, grad_to_rad(ref_reading_grad), *target)?;
    Some(vec![
        rad_to_grad(e.azimuth),
        rad_to_grad(e.reading),
        rad_to_grad(e.angle),
        e.grid,
    ])
}

/// Długość w układzie na długość do odmierzenia w terenie (wysokość NaN: bez redukcji na elipsoidę).
#[wasm_bindgen]
pub fn grid_to_terrain(grid: f64, scale: f64, height: f64) -> f64 {
    pikieta_calc::grid_to_terrain(grid, scale, height.is_finite().then_some(height))
}

/// Wcięcie wstecz. `obs` to trójki `[x, y, odczyt_g]` punktów znanych (co najmniej trzy).
/// Zwraca `[x, y, stała_g, m0_cc, mx, my, wskaźnik_okręgu, odchyłka1_cc, odchyłka2_cc, ...]`
/// (m0, mx, my jako NaN bez obserwacji nadliczbowych) albo błąd.
#[wasm_bindgen]
pub fn resection(obs: &[f64]) -> Result<Vec<f64>, JsError> {
    let list: Vec<(Point2, f64)> = obs
        .as_chunks::<3>()
        .0
        .iter()
        .map(|r| (Point2::new(r[0], r[1]), grad_to_rad(r[2])))
        .collect();
    let r = pikieta_calc::resection(&list).map_err(|e| JsError::new(&e))?;
    let cc = |rad: f64| rad_to_grad(rad) * 10_000.0;
    let (mx, my) = r.mxy.unwrap_or((f64::NAN, f64::NAN));
    let mut out = vec![
        r.point.x,
        r.point.y,
        rad_to_grad(r.orientation),
        r.m0.map_or(f64::NAN, cc),
        mx,
        my,
        r.danger,
    ];
    out.extend(r.residuals.iter().map(|v| cc(*v)));
    Ok(out)
}

/// Wcięcie kątowe w przód: punkty A, B (`[xa, ya, xb, yb]`), kąty α i β [g], strona względem A→B.
/// Zwraca `[x, y]` albo `undefined`, gdy kąty nie wyznaczają punktu.
#[wasm_bindgen]
pub fn angle_intersection(
    coords: &[f64],
    alpha_grad: f64,
    beta_grad: f64,
    left: bool,
) -> Option<Vec<f64>> {
    let p = points_from_flat(coords);
    let [a, b] = p.as_slice() else { return None };
    pikieta_calc::angle_intersection(
        *a,
        *b,
        grad_to_rad(alpha_grad),
        grad_to_rad(beta_grad),
        left,
    )
    .map(|q| vec![q.x, q.y])
}

/// Wcięcie z wyrównaniem. `obs` to szóstki `[rodzaj, x1, y1, x2, y2, wartość]`: rodzaj 0 to długość
/// od punktu 1 [m] (punkt 2 pomijany), 1 to kąt [g] na punkcie 1 od kierunku na punkt 2.
/// Błędy średnie: kąta [cc], długości [mm]. Zwraca JSON z punktem, poprawkami (cc albo mm),
/// m₀, mx, my i listą rozwiązań ścisłych.
#[wasm_bindgen]
pub fn intersection_lsq(
    obs: &[f64],
    sigma_cc: f64,
    sigma_mm: f64,
    pick: usize,
) -> Result<String, JsError> {
    use pikieta_calc::Observation;
    let list: Vec<Observation> = obs
        .as_chunks::<6>()
        .0
        .iter()
        .map(|o| {
            let (p1, p2) = (Point2::new(o[1], o[2]), Point2::new(o[3], o[4]));
            if o[0] == 0.0 {
                Observation::Distance {
                    from: p1,
                    distance: o[5],
                }
            } else {
                Observation::Angle {
                    at: p1,
                    reference: p2,
                    angle: grad_to_rad(o[5]),
                }
            }
        })
        .collect();
    let r = pikieta_calc::intersection(
        &list,
        grad_to_rad(sigma_cc / 10_000.0),
        sigma_mm / 1000.0,
        pick,
    )
    .map_err(|e| JsError::new(&e))?;
    let res: Vec<f64> = list
        .iter()
        .zip(&r.residuals)
        .map(|(o, v)| match o {
            Observation::Distance { .. } => v * 1000.0,
            Observation::Angle { .. } => rad_to_grad(*v) * 10_000.0,
        })
        .collect();
    Ok(serde_json::json!({
        "x": r.point.x,
        "y": r.point.y,
        "residuals": res,
        "m0": r.m0,
        "mx": r.mxy.0,
        "my": r.mxy.1,
        "solutions": r.solutions.iter().map(|p| [p.x, p.y]).collect::<Vec<_>>(),
    })
    .to_string())
}

fn flat_points(pts: &[Point2]) -> Vec<f64> {
    pts.iter().flat_map(|p| [p.x, p.y]).collect()
}

/// Przecięcie prostej A→B z okręgiem (`[xa, ya, xb, yb, xc, yc]`, promień). Zwraca `[x1, y1, x2, y2]`.
#[wasm_bindgen]
pub fn line_circle(coords: &[f64], r: f64) -> Vec<f64> {
    match points_from_flat(coords).as_slice() {
        [a, b, c] => flat_points(&pikieta_calc::line_circle(*a, *b, *c, r)),
        _ => vec![],
    }
}

/// Przecięcie prostej równoległej do A→B (odsunięcie w prawo dodatnie) z prostą C→D.
#[wasm_bindgen]
pub fn parallel_intersection(coords: &[f64], offset: f64) -> Option<Vec<f64>> {
    match points_from_flat(coords).as_slice() {
        [a, b, c, d] => {
            pikieta_calc::parallel_intersection(*a, *b, offset, *c, *d).map(|p| vec![p.x, p.y])
        }
        _ => None,
    }
}

/// Podział odcinka A→B: na `n` części albo (gdy `step` > 0) co `step` metrów.
#[wasm_bindgen]
pub fn divide_segment(coords: &[f64], n: usize, step: f64) -> Vec<f64> {
    match points_from_flat(coords).as_slice() {
        [a, b] if step > 0.0 => flat_points(&pikieta_calc::divide_every(*a, *b, step)),
        [a, b] => flat_points(&pikieta_calc::divide(*a, *b, n)),
        _ => vec![],
    }
}

/// Spodek prostopadłej z P na prostą A→B (`[xa, ya, xb, yb, xp, yp]`).
#[wasm_bindgen]
pub fn perpendicular_foot(coords: &[f64]) -> Option<Vec<f64>> {
    match points_from_flat(coords).as_slice() {
        [a, b, p] => pikieta_calc::foot(*a, *b, *p).map(|q| vec![q.x, q.y]),
        _ => None,
    }
}

/// Transformacja płaska z punktów dostosowania (`from`, `to`: płaskie listy x, y) i przeliczenie
/// punktów `points`. `kind`: 0 Helmert, 1 afiniczna. Zwraca `[m0, skala x, skala y, obrót x [g],
/// obrót y [g], vx, vy…(na punktach dostosowania), d, dop…(kontrola bez punktu: odległość i odchyłka
/// dopuszczalna; NaN, gdy punktu nie da się sprawdzić), x, y…(punkty przetransformowane)]`;
/// m0 = NaN bez punktów nadliczbowych.
#[wasm_bindgen]
pub fn plane_transform(
    kind: u8,
    from: &[f64],
    to: &[f64],
    points: &[f64],
    hausbrandt: bool,
) -> Result<Vec<f64>, JsError> {
    let kind = match kind {
        0 => pikieta_calc::TransformKind::Helmert,
        _ => pikieta_calc::TransformKind::Affine,
    };
    let from = points_from_flat(from);
    let to = points_from_flat(to);
    let fit = pikieta_calc::fit_transform(kind, &from, &to).map_err(|e| JsError::new(&e))?;
    let (sx, sy) = fit.transform.scales();
    let (rx, ry) = fit.transform.rotations();
    let mut out = vec![
        fit.m0.unwrap_or(f64::NAN),
        sx,
        sy,
        rad_to_grad(rx),
        rad_to_grad(ry),
    ];
    out.extend(flat_points(&fit.residuals));
    for c in pikieta_calc::check_control(kind, &from, &to) {
        out.extend(c.map_or([f64::NAN; 2], |c| [c.misfit, c.limit]));
    }
    let moved: Vec<Point2> = points_from_flat(points)
        .into_iter()
        .map(|p| fit.apply(&from, p, hausbrandt))
        .collect();
    out.extend(flat_points(&moved));
    Ok(out)
}

/// Podział działki `poly` (płaska lista x, y) na części o polach `parts` [m² w układzie]:
/// prostymi równoległymi do prostej `[xa, ya, xb, yb]` (`dir`), a gdy `dir` puste, z wierzchołka
/// `start`. Zwraca JSON `{cuts: [[[x, y], …], …], areas: […], outside}`.
#[wasm_bindgen]
pub fn divide_parcel(
    poly: &[f64],
    dir: &[f64],
    start: usize,
    parts: &[f64],
) -> Result<String, JsError> {
    let poly = points_from_flat(poly);
    let r = match points_from_flat(dir).as_slice() {
        [a, b] => pikieta_calc::divide_parallel(&poly, *a, *b, parts),
        _ => pikieta_calc::divide_from_point(&poly, start, parts),
    }
    .map_err(|e| JsError::new(&e))?;
    Ok(serde_json::json!({
        "cuts": r.cuts.iter().map(|c| c.iter().map(|p| [p.x, p.y]).collect::<Vec<_>>()).collect::<Vec<_>>(),
        "areas": r.areas,
        "outside": r.outside,
    })
    .to_string())
}

/// Rozrzucenie odchyłki pola na części, z zaokrągleniem do `unit` i zachowaniem sumy.
#[wasm_bindgen]
pub fn distribute_area(total: f64, parts: &[f64], unit: f64) -> Result<Vec<f64>, JsError> {
    pikieta_calc::distribute_area(total, parts, unit).map_err(|e| JsError::new(&e))
}

// --- Rastry wysokościowe (NMT) ---

/// Raster wysokościowy wczytany z GeoTIFF albo siatki ASCII; współrzędne wschód, północ.
#[wasm_bindgen]
pub struct Raster {
    grid: pikieta_raster::Grid,
}

#[wasm_bindgen]
impl Raster {
    /// Czyta raster; `epsg` (0 = brak) to układ przyjęty, gdy plik go nie podaje.
    #[wasm_bindgen(constructor)]
    pub fn new(bytes: &[u8], epsg: u32) -> Result<Raster, JsError> {
        let grid = pikieta_raster::read(bytes, (epsg != 0).then_some(epsg))
            .map_err(|e| JsError::new(&e.0))?;
        Ok(Raster { grid })
    }

    pub fn width(&self) -> usize {
        self.grid.width
    }

    pub fn height(&self) -> usize {
        self.grid.height
    }

    /// Układ z pliku albo przyjęty; 0, gdy nieznany.
    pub fn epsg(&self) -> u32 {
        self.grid.epsg.unwrap_or(0)
    }

    pub fn cell(&self) -> f64 {
        self.grid.dx.min(self.grid.dy)
    }

    /// `[zachód, południe, wschód, północ]`.
    pub fn extent(&self) -> Vec<f64> {
        self.grid.extent().to_vec()
    }

    /// `[min, max]` albo pusta tablica, gdy raster nie ma danych.
    pub fn range(&self) -> Vec<f64> {
        self.grid
            .min_max()
            .map(|(a, b)| vec![a as f64, b as f64])
            .unwrap_or_default()
    }

    /// Wysokości dla par (wschód, północ); `NaN` poza rastrem.
    pub fn sample(&self, coords: &[f64]) -> Vec<f64> {
        coords
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&[e, n]| self.grid.sample(e, n))
            .collect()
    }

    /// Profil: (odległość, wysokość) na przemian.
    pub fn profile(&self, ea: f64, na: f64, eb: f64, nb: f64, step: f64) -> Vec<f64> {
        self.grid
            .profile([ea, na], [eb, nb], step)
            .into_iter()
            .flat_map(|(d, h)| [d, h])
            .collect()
    }

    /// Wymiary obrazu cieniowania `[szerokość, wysokość]` dla najdłuższego boku `max_side`.
    pub fn shade_size(&self, max_side: usize) -> Vec<usize> {
        let (w, h, _) = self.grid.shade_size(max_side);
        vec![w, h]
    }

    /// Cieniowanie rzeźby jako RGBA (wymiary z `shade_size`).
    pub fn hillshade(&self, max_side: usize) -> Vec<u8> {
        self.grid.hillshade(max_side)
    }
}

/// Punkty jako DXF (R12, Windows-1250): `coords` to trójki `[x, y, h]`, brak wysokości to `NaN`.
#[wasm_bindgen]
pub fn points_dxf(
    ids: Vec<String>,
    coords: &[f64],
    codes: Vec<String>,
    text_height: f64,
    heights: bool,
    with_codes: bool,
) -> Vec<u8> {
    let points: Vec<PointRecord> = ids
        .into_iter()
        .zip(coords.as_chunks::<3>().0)
        .zip(codes)
        .map(|((id, c), code)| PointRecord {
            id,
            x: c[0],
            y: c[1],
            h: (!c[2].is_nan()).then_some(c[2]),
            code,
        })
        .collect();
    pikieta_io::dxf::points_to_dxf(
        &points,
        &pikieta_io::dxf::PointsDxf {
            text_height,
            heights,
            codes: with_codes,
            h_decimals: 2,
        },
    )
}

/// Plik zamieniony na GML (warstwa w Pikiecie: DXF, Shapefile) z opisem tego, co wczytano.
#[wasm_bindgen]
pub struct Converted {
    gml: String,
    summary: String,
}

#[wasm_bindgen]
impl Converted {
    pub fn gml(&self) -> String {
        self.gml.clone()
    }

    /// Opis wczytanych i pominiętych obiektów po polsku.
    pub fn summary(&self) -> String {
        self.summary.clone()
    }
}

/// DXF (tekstowy) → GML w układzie `epsg` (rysunek nie zapisuje układu).
#[wasm_bindgen]
pub fn dxf_to_gml(bytes: &[u8], epsg: u32) -> Result<Converted, JsError> {
    let (gml, r) = pikieta_io::dxf_read::dxf_to_gml(bytes, epsg).map_err(|e| JsError::new(&e))?;
    let list = |m: &std::collections::BTreeMap<String, usize>| {
        m.iter()
            .map(|(k, v)| format!("{k} {v}"))
            .collect::<Vec<_>>()
            .join(", ")
    };
    let mut summary = format!(
        "warstwy: {}, obiekty: {}",
        r.layers,
        if r.read.is_empty() {
            "brak".into()
        } else {
            list(&r.read)
        }
    );
    if !r.skipped.is_empty() {
        summary.push_str(&format!("; pominięte: {}", list(&r.skipped)));
    }
    summary.push_str(&format!("; tekst {}", r.encoding));
    summary.push_str(&match r.epsg_guess {
        Some(c) => format!("; układ rozpoznany po współrzędnych: EPSG:{c}"),
        None => format!("; przyjęto układ projektu EPSG:{epsg}"),
    });
    Ok(Converted { gml, summary })
}

/// Shapefile → GML: `dbf`, `prj`, `cpg` puste, gdy ich nie ma; `epsg` przyjęty, gdy PRJ nie wskazuje układu.
#[wasm_bindgen]
pub fn shp_to_gml(
    name: &str,
    shp: &[u8],
    dbf: &[u8],
    prj: &str,
    cpg: &str,
    epsg: u32,
) -> Result<Converted, JsError> {
    let opt = |s: &str| (!s.trim().is_empty()).then(|| s.to_string());
    let (gml, r) = pikieta_io::shp::shp_to_gml(
        name,
        shp,
        (!dbf.is_empty()).then_some(dbf),
        opt(prj).as_deref(),
        opt(cpg).as_deref(),
        epsg,
    )
    .map_err(|e| JsError::new(&e))?;
    let mut summary = format!(
        "{} obiektów ({}), pola: {}",
        r.records, r.shape_type, r.fields
    );
    if r.nulls > 0 {
        summary.push_str(&format!(", bez geometrii: {}", r.nulls));
    }
    summary.push_str(&match (r.epsg_from_prj, r.epsg_guess) {
        (Some(c), _) => format!(", układ z PRJ: EPSG:{c}"),
        (None, Some(c)) => format!(", układ rozpoznany po współrzędnych: EPSG:{c} (brak PRJ)"),
        (None, None) => format!(", układ przyjęty: EPSG:{epsg} (brak albo nieznany PRJ)"),
    });
    if r.encoding != "—" {
        summary.push_str(&format!(", tekst {}", r.encoding));
    }
    Ok(Converted { gml, summary })
}

/// Warstwa z pliku GeoJSON, KML, GPX albo CSV z WKT (po rozszerzeniu `name`) jako GML w układzie `epsg`.
#[wasm_bindgen]
pub fn convert_layer(name: &str, bytes: &[u8], epsg: u32) -> Result<Converted, JsError> {
    let (gml, summary) =
        pikieta_formats::convert(name, bytes, epsg).map_err(|e| JsError::new(&e))?;
    Ok(Converted { gml, summary })
}
