//! Układy współrzędnych i wysokości. Jedyne miejsce w Pikiecie, które zna `terrio-crs`: reszta kodu używa
//! typów stąd, więc zmiana biblioteki dotyczy tylko tego pliku.
//!
//! Kolejność współrzędnych jest wszędzie taka sama: wschód (długość), północ (szerokość), bez względu na
//! kolejność osi w definicji układu. Geodezyjne X (północ), Y (wschód) należą do interfejsu.

pub mod pl1965;

use geographiclib_rs::{Geodesic, InverseGeodesic, PolygonArea, Winding};
use std::fmt;
use terrio_crs as t;

/// Błąd układu albo przeliczenia, z opisem dla użytkownika.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// Nieznany układ.
    UnknownCrs(String),
    /// Nie da się przeliczyć (np. punkt poza zakresem odwzorowania).
    Transform(String),
    /// Brakuje siatek (nazwy plików z PROJ CDN), a bez nich wysokości byłyby błędne.
    MissingGrid(Vec<String>),
    /// Przeliczenie wysokości byłoby tylko przepisaniem liczb: brak siatki, której nazwy biblioteka nie
    /// podaje, punkt poza siatką albo brak przeliczenia między tymi układami.
    HeightNotConverted,
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::UnknownCrs(s) => write!(f, "Nieznany układ współrzędnych: {s}"),
            Error::Transform(s) => write!(f, "Nie udało się przeliczyć współrzędnych: {s}"),
            Error::MissingGrid(g) => {
                write!(f, "Brak siatek do przeliczenia wysokości: {}", g.join(", "))
            }
            Error::HeightNotConverted => {
                write!(
                    f,
                    "Nie da się przeliczyć wysokości: brak siatki geoidy, punkt jest poza jej zasięgiem albo nie ma przeliczenia między tymi układami"
                )
            }
        }
    }
}
impl std::error::Error for Error {}

/// Układ współrzędnych: EPSG, WKT, PROJJSON albo napis PROJ.
#[derive(Clone)]
pub struct Crs(t::SpatialRef);

impl Crs {
    /// Układ z zapisu, np. `EPSG:2180`, `EPSG:2180+9651` (z wysokościami) albo WKT. Nie czyta plików,
    /// więc napis z obcych danych jest bezpieczny.
    pub fn parse(text: &str) -> Result<Self, Error> {
        match t::SpatialRef::parse_literal(text.trim()) {
            Ok(s) if !s.is_unknown() => Ok(Crs(s)),
            _ => Err(Error::UnknownCrs(text.chars().take(80).collect())),
        }
    }

    pub fn epsg(code: u32) -> Result<Self, Error> {
        t::SpatialRef::from_epsg(code)
            .map(Crs)
            .map_err(|_| Error::UnknownCrs(format!("EPSG:{code}")))
    }

    /// Kod, np. `EPSG:2180`; `None` dla układu opisanego tylko parametrami.
    pub fn code(&self) -> Option<String> {
        self.0.authority_code()
    }

    /// Układ z definicji bez kodu (np. PRJ w stylu ESRI): ten sam układ z bazy EPSG, gdy parametry się
    /// zgadzają, inaczej bez zmian.
    pub fn identified(self) -> Self {
        if self.code().is_some() {
            return self;
        }
        if let Some(c) = self.0.to_wkt().and_then(|w| t::identify_epsg(&w)) {
            return Crs::epsg(c).unwrap_or(self);
        }
        self.polish().unwrap_or(self)
    }

    /// PL-2000 albo PL-1992 zapisane bez kodu i z nazwą układu odniesienia, której baza nie zna
    /// (`ETRF2000-PL_CS92`). Rozpoznanie po wyniku: te same współrzędne w kilku miejscach strefy.
    fn polish(&self) -> Option<Self> {
        if self.is_geographic() {
            return None;
        }
        let wgs = Crs::epsg(4258).ok()?;
        let own = Transform::new(&wgs, self).ok()?;
        // Środek strefy: długość południka osiowego i punkt w bok od niego.
        [
            (2176, 15.0),
            (2177, 18.0),
            (2178, 21.0),
            (2179, 24.0),
            (2180, 19.0),
        ]
        .into_iter()
        .find_map(|(code, lon)| {
            let crs = Crs::epsg(code).ok()?;
            let known = Transform::new(&wgs, &crs).ok()?;
            let same = [(lon, 52.0), (lon + 1.0, 50.0)].into_iter().all(|(x, y)| {
                match (own.point(x, y), known.point(x, y)) {
                    (Ok(a), Ok(b)) => (a.0 - b.0).abs() < 0.001 && (a.1 - b.1).abs() < 0.001,
                    _ => false,
                }
            });
            same.then_some(crs)
        })
    }

    /// Kod EPSG jako liczba.
    pub fn epsg_code(&self) -> Option<u32> {
        self.code()?.strip_prefix("EPSG:")?.parse().ok()
    }

    /// Pełny opis w PROJJSON (np. do GeoParquet); `None`, gdy układu nie da się tak zapisać.
    pub fn projjson(&self) -> Option<String> {
        self.0.to_projjson().ok()
    }

    pub fn name(&self) -> String {
        self.0.name().unwrap_or_else(|| self.0.label())
    }

    pub fn is_geographic(&self) -> bool {
        self.0.is_geographic()
    }

    /// Układ płaski w metrach: tylko w takim mają sens obliczenia geodezyjne na płaszczyźnie.
    pub fn is_planar(&self) -> bool {
        !self.is_geographic() && !self.has_height() && (self.metres_per_unit() - 1.0).abs() < 1e-12
    }

    pub fn has_height(&self) -> bool {
        self.0.has_height()
    }

    /// Definicja podaje najpierw północ (jak PL-2000 i PL-1992): dla interfejsu i formatów, które
    /// trzymają się kolejności z definicji (GML).
    pub fn north_first(&self) -> bool {
        self.0.has_north_east_axis_order()
    }

    pub fn metres_per_unit(&self) -> f64 {
        self.0.metres_per_unit()
    }
}

/// Pozycja listy układów do wyboru.
#[derive(Debug, Clone, PartialEq)]
pub struct CrsInfo {
    pub code: String,
    pub name: String,
    /// Nazwa obszaru stosowania i jego prostokąt: zachód, południe, wschód, północ [°].
    pub area: String,
    pub bounds: Option<[f64; 4]>,
}

impl From<t::CrsEntry> for CrsInfo {
    fn from(e: t::CrsEntry) -> Self {
        let zone = e.authority_code().starts_with("EPSG:").then_some(e.code);
        let name = match zone.and_then(pl1965::zone_of) {
            Some(z) => format!("1965 / {z} ({})", e.name),
            None => e.name.clone(),
        };
        CrsInfo {
            code: e.authority_code(),
            name,
            area: e.area_name.unwrap_or_default(),
            bounds: e.bounds,
        }
    }
}

/// Opis układu z bazy EPSG.
pub fn describe(code: u32) -> Option<CrsInfo> {
    let query = t::CrsQuery {
        authorities: vec!["EPSG".into()],
        text: Some(code.to_string()),
        ..Default::default()
    };
    t::list_crs(&query)
        .into_iter()
        .find(|e| e.code == code)
        .map(CrsInfo::from)
}

/// Układy, w których można prowadzić projekt: płaskie, w metrach. Pasują wszystkie słowa.
pub fn search_planar(text: &str, limit: usize) -> Vec<CrsInfo> {
    // Baza zna układ 1965 tylko jako „Poland zone I–V”.
    if text.split_whitespace().any(|w| w == "1965" || w == "65") {
        return pl1965::CODES
            .into_iter()
            .filter_map(describe)
            .take(limit)
            .collect();
    }
    let query = t::CrsQuery {
        authorities: vec!["EPSG".into()],
        kinds: vec![t::CrsKind::Projected],
        text: Some(text.to_string()),
        ..Default::default()
    };
    t::list_crs(&query)
        .into_iter()
        .filter(|e| Crs::epsg(e.code).is_ok_and(|c| c.is_planar()))
        .take(limit)
        .map(CrsInfo::from)
        .collect()
}

/// Układy pasujące do wszystkich słów (nazwa albo początek kodu), bez wycofanych.
pub fn search(text: &str, limit: usize) -> Vec<CrsInfo> {
    let query = t::CrsQuery {
        authorities: vec!["EPSG".into()],
        text: Some(text.to_string()),
        ..Default::default()
    };
    t::list_crs(&query)
        .into_iter()
        .take(limit)
        .map(CrsInfo::from)
        .collect()
}

/// Jak dokładne jest przeliczenie w danym miejscu.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Quality {
    /// Dokładność w metrach z bazy EPSG; `None`, gdy baza jej nie podaje.
    pub accuracy: Option<f64>,
    /// Baza nie zna przeliczenia między tymi układami odniesienia: przyjęto, że się pokrywają.
    pub approximate: bool,
    /// Nazwa użytego przeliczenia; pusta, gdy układy mają ten sam układ odniesienia.
    pub operation: String,
}

/// Przeliczenie między układami.
pub struct Transform {
    inner: t::Transformer,
    heights: bool,
    /// Układ 1965 z siatką GUGiK po jednej albo obu stronach; `inner` liczy wtedy resztę drogi od i do
    /// współrzędnych geograficznych ETRS89.
    from_1965: Option<pl1965::End>,
    to_1965: Option<pl1965::End>,
}

impl Transform {
    pub fn new(from: &Crs, to: &Crs) -> Result<Self, Error> {
        let heights = from.has_height() && to.has_height();
        let (from_1965, to_1965) = (
            pl1965::End::new(from.epsg_code()),
            pl1965::End::new(to.epsg_code()),
        );
        let etrs = Crs::epsg(4258)?;
        let a = if from_1965.is_some() { &etrs } else { from };
        let b = if to_1965.is_some() { &etrs } else { to };
        Ok(Transform {
            heights,
            from_1965,
            to_1965,
            ..Self::plain(a, b)?
        })
    }

    /// Samo przeliczenie z bazy EPSG.
    fn plain(from: &Crs, to: &Crs) -> Result<Self, Error> {
        Ok(Transform {
            inner: t::Transformer::new(&from.0, &to.0)
                .map_err(|e| Error::Transform(e.to_string()))?,
            heights: from.has_height() && to.has_height(),
            from_1965: None,
            to_1965: None,
        })
    }

    /// Początek drogi: układ 1965 na współrzędne geograficzne, reszta bez zmian.
    fn enter(&self, x: f64, y: f64) -> Option<(f64, f64)> {
        match &self.from_1965 {
            Some(e) => e.to_geographic(x, y),
            None => Some((x, y)),
        }
    }

    fn leave(&self, (x, y): (f64, f64)) -> Option<(f64, f64)> {
        match &self.to_1965 {
            Some(e) => e.project(x, y),
            None => Some((x, y)),
        }
    }

    /// Punkt (wschód, północ).
    pub fn point(&self, x: f64, y: f64) -> Result<(f64, f64), Error> {
        let out = || Error::Transform("punkt poza zakresem układu".into());
        let (x, y) = self.enter(x, y).ok_or_else(out)?;
        let p = self
            .inner
            .transform(x, y)
            .map_err(|e| Error::Transform(e.to_string()))?;
        let p = self.leave(p).ok_or_else(out)?;
        if p.0.is_finite() && p.1.is_finite() {
            Ok(p)
        } else {
            Err(out())
        }
    }

    /// Wiele punktów w miejscu. Punkty, których nie da się przeliczyć, dostają NaN; zwraca ich liczbę.
    pub fn points(&self, xy: &mut [(f64, f64)]) -> Result<usize, Error> {
        let nan = (f64::NAN, f64::NAN);
        if self.from_1965.is_some() {
            for p in xy.iter_mut() {
                *p = self.enter(p.0, p.1).unwrap_or(nan);
            }
        }
        let mut failed = self
            .inner
            .transform_slice_or_nan(xy)
            .map_err(|e| Error::Transform(e.to_string()))?;
        if self.to_1965.is_some() {
            for p in xy.iter_mut() {
                *p = self.leave(*p).unwrap_or(nan);
            }
        }
        if self.from_1965.is_some() || self.to_1965.is_some() {
            failed = xy
                .iter()
                .filter(|p| !p.0.is_finite() || !p.1.is_finite())
                .count();
        }
        Ok(failed)
    }

    /// Punkt z wysokością. Brak siatki geoidy jest błędem: biblioteka zwróciłaby wtedy wysokość bez
    /// zmian, czyli wynik błędny nawet o kilkadziesiąt metrów, z samym ostrzeżeniem.
    pub fn point_h(&self, x: f64, y: f64, h: f64) -> Result<(f64, f64, f64), Error> {
        let fail = |e: t::Error| Error::Transform(e.to_string());
        if self.heights {
            let missing: Vec<String> = self
                .inner
                .best_operation_grids_at(x, y, h)
                .map_err(fail)?
                .into_iter()
                .filter(|g| !g.available && !g.optional)
                .map(|g| g.name)
                .collect();
            if !missing.is_empty() {
                return Err(Error::MissingGrid(missing));
            }
            if self.quality_at(x, y, h)?.approximate {
                return Err(Error::HeightNotConverted);
            }
        }
        if self.from_1965.is_some() || self.to_1965.is_some() {
            // Układ 1965 nie ma wysokości, więc przechodzi bez zmian.
            return self.point(x, y).map(|(x, y)| (x, y, h));
        }
        self.inner.transform_3d(x, y, h).map_err(fail)
    }

    pub fn quality_at(&self, x: f64, y: f64, h: f64) -> Result<Quality, Error> {
        if let Some(end) = self.from_1965.as_ref().or(self.to_1965.as_ref()) {
            let out = || Error::Transform("punkt poza zakresem układu".into());
            let g = self.enter(x, y).ok_or_else(out)?;
            let g = match &self.from_1965 {
                Some(_) => g,
                None => self
                    .inner
                    .transform(g.0, g.1)
                    .map_err(|e| Error::Transform(e.to_string()))?,
            };
            // Zgodność z katalogiem osnowy: do 2 cm (opis TRANSPOL 2.06, tab. 7.1).
            return Ok(Quality {
                accuracy: Some(if end.covers(g.0, g.1) { 0.02 } else { 1.0 }),
                approximate: false,
                operation: "PL-grid-001 (TRANSPOL 2.06)".into(),
            });
        }
        let op = self
            .inner
            .operation_at(x, y, h)
            .map_err(|e| Error::Transform(e.to_string()))?;
        Ok(match op {
            None => Quality {
                accuracy: Some(0.0),
                ..Default::default()
            },
            Some(o) => Quality {
                accuracy: o.accuracy,
                approximate: o.ballpark,
                operation: o.name,
            },
        })
    }
}

/// Redukcje odwzorowawcze w dowolnym układzie płaskim w metrach: porównanie z linią geodezyjną na
/// elipsoidzie układu, więc działa dla każdego odwzorowania.
pub struct Reductions {
    to_geographic: Transform,
    ellipsoid: Geodesic,
}

/// Półoś wielka i odwrotność spłaszczenia z definicji układu.
fn ellipsoid(wkt: &str) -> Option<(f64, f64)> {
    let at = wkt
        .find("SPHEROID[")
        .map(|i| i + 9)
        .or_else(|| wkt.find("ELLIPSOID[").map(|i| i + 10))?;
    // Nazwa w cudzysłowie może mieć przecinek.
    let rest = wkt[at..].strip_prefix('"')?;
    let rest = &rest[rest.find('"')? + 1..];
    let mut n = rest
        .split([',', ']', '['])
        .filter_map(|v| v.trim().parse::<f64>().ok());
    let (a, rf) = (n.next()?, n.next()?);
    (a > 6.0e6 && a < 7.0e6).then_some((a, rf))
}

impl Reductions {
    pub fn new(crs: &Crs) -> Result<Self, Error> {
        let fail = || Error::Transform("układ nie nadaje się do redukcji".into());
        if !crs.is_planar() {
            return Err(fail());
        }
        let (a, rf) = crs
            .0
            .to_wkt()
            .as_deref()
            .and_then(ellipsoid)
            .ok_or_else(fail)?;
        let base = crs
            .0
            .geographic_wkt()
            .and_then(|w| Crs::parse(&w).ok())
            .ok_or_else(fail)?;
        Ok(Reductions {
            // Redukcje dotyczą elipsoidy układu, więc bez przejścia na inną.
            to_geographic: Transform::plain(crs, &base)?,
            ellipsoid: Geodesic::new(a, if rf == 0.0 { 0.0 } else { 1.0 / rf }),
        })
    }

    /// Szerokość i długość [°] punktu (wschód, północ).
    fn geographic(&self, p: (f64, f64)) -> Result<(f64, f64), Error> {
        self.to_geographic
            .point(p.0, p.1)
            .map(|(lon, lat)| (lat, lon))
    }

    /// Długość na elipsoidzie odcinka między punktami (wschód, północ).
    pub fn distance(&self, a: (f64, f64), b: (f64, f64)) -> Result<f64, Error> {
        let (p, q) = (self.geographic(a)?, self.geographic(b)?);
        Ok(self.ellipsoid.inverse(p.0, p.1, q.0, q.1))
    }

    /// Zbieżność południków w punkcie [rad]: kąt od północy geograficznej do północy siatki,
    /// dodatni zgodnie z ruchem wskazówek zegara.
    pub fn convergence(&self, p: (f64, f64)) -> Result<f64, Error> {
        let (a, b) = (
            self.geographic((p.0, p.1 - 50.0))?,
            self.geographic((p.0, p.1 + 50.0))?,
        );
        // Azymut w środku odcinka: średnia z azymutów na końcach.
        let (start, end, _): (f64, f64, f64) = self.ellipsoid.inverse(a.0, a.1, b.0, b.1);
        Ok(((start + end) / 2.0).to_radians())
    }

    /// Pole wieloboku na elipsoidzie [m²].
    pub fn area(&self, points: &[(f64, f64)]) -> Result<f64, Error> {
        let mut poly = PolygonArea::new(&self.ellipsoid, Winding::CounterClockwise);
        for p in points {
            let (lat, lon) = self.geographic(*p)?;
            poly.add_point(lat, lon);
        }
        Ok(poly.compute(true).1.abs())
    }
}

/// Udostępnia siatkę przeliczeń z bajtów, pod nazwą z PROJ CDN.
pub fn register_grid(name: &str, bytes: Vec<u8>) {
    t::register_grid(name, bytes);
}
