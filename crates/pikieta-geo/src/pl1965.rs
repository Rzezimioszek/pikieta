//! Układ 1965 z poprawkami empirycznymi: wzory odwzorowań z wytycznych technicznych G-1.10 i siatka
//! PL-grid-001 z programu TRANSPOL 2.06 (GUGiK).
//!
//! Osnowa układu 1965 jest zniekształcona względem dzisiejszej nawet o 0,9 m i żaden wzór tego nie opisze,
//! więc bez siatki dokładność przeliczenia to ok. 1 m. Siatki nie ma w programie: regulamin TRANSPOL-u nie
//! pozwala jej rozpowszechniać. Użytkownik wskazuje plik `PL_grid_001.bin` ze swojego egzemplarza.

use pikieta_core::Point2;
use pikieta_crs::{Geodetic, TransverseMercator};
use std::sync::{Arc, RwLock};

/// Elipsoida Krasowskiego.
const KRASOWSKI: (f64, f64) = (6_378_245.0, 298.3);
const GRS80: (f64, f64) = (6_378_137.0, 298.257_222_101);

/// Strefy układu 1965 jako kody EPSG, w kolejności od pierwszej.
pub const CODES: [u32; 5] = [3120, 2172, 2173, 2174, 2175];

/// Numer strefy (1–5) układu 1965 o podanym kodzie EPSG.
pub fn zone_of(epsg: u32) -> Option<u8> {
    CODES.iter().position(|&c| c == epsg).map(|i| i as u8 + 1)
}

/// Strefa quasi-stereograficzna: południk środkowy, współrzędne punktu głównego, promień kuli i długość łuku
/// południka (G-1.10, tab. 6.1).
struct Stereo {
    lat0: f64,
    lon0: f64,
    x0: f64,
    y0: f64,
    rs: f64,
    s0: f64,
}

#[rustfmt::skip]
const STEREO: [Stereo; 4] = [
    Stereo { lat0: 50.0 + 37.5 / 60.0, lon0: 21.0 + 5.0 / 60.0, x0: 5_467_000.0, y0: 4_637_000.0, rs: 6_382_390.164_983_7, s0: 5_610_467.577_041_7 },
    Stereo { lat0: 53.0 + 7.0 / 3600.0, lon0: 21.0 + 30.0 / 60.0 + 10.0 / 3600.0, x0: 5_806_000.0, y0: 4_603_000.0, rs: 6_384_119.427_304_6, s0: 5_874_939.874_115_0 },
    Stereo { lat0: 53.0 + 35.0 / 60.0, lon0: 17.0 + 30.0 / 3600.0, x0: 5_999_000.0, y0: 3_501_000.0, rs: 6_384_536.793_565_5, s0: 5_939_644.770_111_7 },
    Stereo { lat0: 51.0 + 40.25 / 60.0, lon0: 16.0 + 40.0 / 60.0 + 20.0 / 3600.0, x0: 5_627_000.0, y0: 3_703_000.0, rs: 6_383_155.165_129_9, s0: 5_726_819.667_828_8 },
];
/// Skala w punkcie głównym stref 1–4.
const M0: f64 = 0.9998;

/// Odwzorowanie jednej strefy na elipsoidzie Krasowskiego.
struct Zone {
    tm: TransverseMercator,
    stereo: Option<&'static Stereo>,
}

impl Zone {
    fn new(zone: u8) -> Self {
        match STEREO.get(usize::from(zone) - 1) {
            Some(s) => Zone {
                tm: TransverseMercator::new(KRASOWSKI, s.lon0, 1.0, 0.0, 0.0),
                stereo: Some(s),
            },
            None => Zone {
                tm: TransverseMercator::new(
                    KRASOWSKI,
                    18.0 + 57.5 / 60.0,
                    0.999983,
                    237_000.0,
                    -4_700_000.0,
                ),
                stereo: None,
            },
        }
    }

    /// Współrzędne płaskie: x północ, y wschód. Strefy 1–4: W = tg w na współrzędnych Gaussa-Krügera.
    fn forward(&self, g: Geodetic) -> Point2 {
        let p = self.tm.forward(g);
        let Some(s) = self.stereo else { return p };
        let (u, v) = ((p.x - s.s0) / s.rs, p.y / s.rs);
        let d = u.cos() + v.cosh();
        let k = 2.0 * s.rs * M0;
        Point2::new(s.x0 + k * u.sin() / d, s.y0 + k * v.sinh() / d)
    }

    fn inverse(&self, p: Point2) -> Geodetic {
        let Some(s) = self.stereo else {
            return self.tm.inverse(p);
        };
        let k = 2.0 * s.rs * M0;
        let (a, b) = ((p.x - s.x0) / k, (p.y - s.y0) / k);
        let u = (2.0 * a).atan2(1.0 - a * a - b * b) / 2.0;
        let v = (2.0 * b / (1.0 + a * a + b * b)).atanh() / 2.0;
        self.tm
            .inverse(Point2::new(s.s0 + 2.0 * s.rs * u, 2.0 * s.rs * v))
    }
}

/// Transformacja siedmioparametrowa PL-ETRF89 → Pułkowo'42 (opis TRANSPOL 2.06, tab. 5.4).
fn helmert(g: Geodetic) -> Geodetic {
    let (a, f) = (GRS80.0, 1.0 / GRS80.1);
    let e2 = f * (2.0 - f);
    let (b, l) = (g.lat.to_radians(), g.lon.to_radians());
    let n = a / (1.0 - e2 * b.sin() * b.sin()).sqrt();
    let (x, y, z) = (
        n * b.cos() * l.cos(),
        n * b.cos() * l.sin(),
        n * (1.0 - e2) * b.sin(),
    );
    let xx = x + x * 0.84076440e-6 + y * 4.08960694e-6 + z * 0.25613907e-6 - 33.4297;
    let yy = y - x * 4.08960650e-6 + y * 0.84076292e-6 - z * 1.73888787e-6 + 146.5746;
    let zz = z - x * 0.25614618e-6 + y * 1.73888682e-6 + z * 0.84077125e-6 + 76.2865;
    let (a, f) = (KRASOWSKI.0, 1.0 / KRASOWSKI.1);
    let e2 = f * (2.0 - f);
    let p = xx.hypot(yy);
    let mut b = zz.atan2(p * (1.0 - e2));
    for _ in 0..8 {
        let n = a / (1.0 - e2 * b.sin() * b.sin()).sqrt();
        b = (zz + n * e2 * b.sin()).atan2(p);
    }
    Geodetic::new(b.to_degrees(), yy.atan2(xx).to_degrees())
}

/// Siatka PL-grid-001: równoleżniki 49°–55° i południki 14°–24,2° co 0,01°.
const ROWS: usize = 601;
const COLS: usize = 1021;
const LAT0: f64 = 49.0;
const LON0: f64 = 14.0;
/// Długość pliku siatki: osiem liczb całkowitych na węzeł.
pub const GRID_BYTES: usize = ROWS * COLS * 32;

/// Dzisiejszy układ odniesienia współrzędnych PL-2000 i PL-1992.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Frame {
    /// Obowiązujący (współrzędne z ośrodków dokumentacji i z odbiorników ASG-EUPOS).
    #[default]
    Etrf2000,
    /// Dawny, sprzed przejścia ośrodków na PL-ETRF2000.
    Etrf89,
}

/// Węzeł: przesunięcie na Pułkowo'42 i na PL-ETRF2000 względem PL-ETRF89, w stopniach.
#[derive(Clone, Copy)]
struct Node {
    /// W jednostkach 1e-8°.
    pulkovo: [i32; 2],
    /// W jednostkach 1e-9°.
    etrf2000: [i16; 2],
    /// Wartość z siatki, a nie z transformacji siedmioparametrowej (poza Polską).
    measured: bool,
}

pub struct Grid {
    nodes: Vec<Node>,
    frame: Frame,
}

/// Węzeł w położeniu (szerokość, długość) z przesunięciem do odczytania.
type Corner = ([f64; 2], [f64; 2]);

/// Średnia ważona odwrotnością odległości od czterech węzłów oczka (opis TRANSPOL 2.06, p. 5.4.2).
fn weighted(at: Geodetic, corners: [Corner; 4]) -> [f64; 2] {
    let k = at.lat.to_radians().cos();
    let (mut sum, mut out) = (0.0, [0.0; 2]);
    for (p, v) in corners {
        let d = (at.lat - p[0]).hypot((at.lon - p[1]) * k);
        if d < 1e-12 {
            return v;
        }
        sum += 1.0 / d;
        out[0] += v[0] / d;
        out[1] += v[1] / d;
    }
    out.map(|v| v / sum)
}

impl Grid {
    /// Odczytuje plik `PL_grid_001.bin`.
    pub fn parse(bytes: &[u8], frame: Frame) -> Result<Self, String> {
        const BAD: &str =
            "To nie jest siatka PL_grid_001.bin z programu TRANSPOL 2.06 (inna długość albo treść).";
        if bytes.len() != GRID_BYTES {
            return Err(BAD.into());
        }
        let mut nodes = Vec::with_capacity(ROWS * COLS);
        let mut measured = 0;
        for (k, r) in bytes.as_chunks::<32>().0.iter().enumerate() {
            let v =
                |c: usize| i32::from_le_bytes([r[4 * c], r[4 * c + 1], r[4 * c + 2], r[4 * c + 3]]);
            let small = |c: usize| i16::try_from(v(c)).map_err(|_| BAD.to_string());
            let etrf2000 = [small(3)?, small(4)?];
            let g = Geodetic::new(
                LAT0 + (k / COLS) as f64 / 100.0,
                LON0 + (k % COLS) as f64 / 100.0,
            );
            let h = helmert(g);
            let math = [(h.lat - g.lat) * 1e8, (h.lon - g.lon) * 1e8];
            let own = [v(6), v(7)];
            let node = if own == [0, 0] {
                Node {
                    pulkovo: math.map(|m| m.round() as i32),
                    etrf2000,
                    measured: false,
                }
            } else {
                // Poprawki empiryczne różnią się od wzoru najwyżej o ok. 1 m, czyli ok. 1e-5°.
                if (0..2).any(|i| (f64::from(own[i]) - math[i]).abs() > 10_000.0) {
                    return Err(BAD.into());
                }
                measured += 1;
                Node {
                    pulkovo: own,
                    etrf2000,
                    measured: true,
                }
            };
            nodes.push(node);
        }
        if measured == 0 {
            return Err(BAD.into());
        }
        Ok(Grid { nodes, frame })
    }

    /// Oczko siatki z punktem: wiersz i kolumna węzła południowo-zachodniego.
    fn cell(g: Geodetic) -> Option<(usize, usize)> {
        let (i, j) = ((g.lat - LAT0) * 100.0, (g.lon - LON0) * 100.0);
        let ok = (0.0..=(ROWS - 1) as f64).contains(&i) && (0.0..=(COLS - 1) as f64).contains(&j);
        ok.then(|| ((i as usize).min(ROWS - 2), (j as usize).min(COLS - 2)))
    }

    fn corners(&self, (i, j): (usize, usize)) -> [([f64; 2], &Node); 4] {
        [(i, j), (i, j + 1), (i + 1, j), (i + 1, j + 1)].map(|(i, j)| {
            (
                [LAT0 + i as f64 / 100.0, LON0 + j as f64 / 100.0],
                &self.nodes[i * COLS + j],
            )
        })
    }

    /// Czy miejsce leży w oczku z poprawkami wyznaczonymi z osnowy.
    pub fn covers(&self, g: Geodetic) -> bool {
        Self::cell(g).is_some_and(|c| self.corners(c).iter().all(|(_, n)| n.measured))
    }

    /// PL-ETRF89 → Pułkowo'42; `None` poza siatką.
    fn to_pulkovo(&self, g: Geodetic) -> Option<Geodetic> {
        let c = self.corners(Self::cell(g)?);
        let d = weighted(
            g,
            c.map(|(p, n)| (p, n.pulkovo.map(|v| f64::from(v) * 1e-8))),
        );
        Some(Geodetic::new(g.lat + d[0], g.lon + d[1]))
    }

    /// Pułkowo'42 → PL-ETRF89: interpolacja w oczku przesuniętym do układu Pułkowo'42 (p. 5.4.3).
    fn undo_pulkovo(&self, p: Geodetic) -> Option<Geodetic> {
        // Przesunięcie sięga 0,002°, więc oczko szuka się po wstępnym cofnięciu punktu.
        let mut g = p;
        for _ in 0..3 {
            let c = self.corners(Self::cell(g)?);
            let n = c[0].1.pulkovo.map(|v| f64::from(v) * 1e-8);
            g = Geodetic::new(p.lat - n[0], p.lon - n[1]);
        }
        let c = self.corners(Self::cell(g)?);
        let d = weighted(
            p,
            c.map(|(at, n)| {
                let v = n.pulkovo.map(|v| f64::from(v) * 1e-8);
                ([at[0] + v[0], at[1] + v[1]], v)
            }),
        );
        Some(Geodetic::new(p.lat - d[0], p.lon - d[1]))
    }

    /// Poprawka PL-ETRF89 → układ docelowy (dwuliniowo, p. 5.3.2).
    fn frame_shift(&self, g: Geodetic) -> [f64; 2] {
        let Some((i, j)) = Self::cell(g).filter(|_| self.frame == Frame::Etrf2000) else {
            return [0.0; 2];
        };
        let c = self.corners((i, j));
        let (u, v) = ((g.lat - c[0].0[0]) * 100.0, (g.lon - c[0].0[1]) * 100.0);
        let w = [(1.0 - u) * (1.0 - v), (1.0 - u) * v, u * (1.0 - v), u * v];
        [0, 1].map(|a| {
            (0..4)
                .map(|k| w[k] * f64::from(c[k].1.etrf2000[a]) * 1e-9)
                .sum()
        })
    }

    fn geodetic_to_pulkovo(&self, g: Geodetic) -> Option<Geodetic> {
        let s = self.frame_shift(g);
        self.to_pulkovo(Geodetic::new(g.lat - s[0], g.lon - s[1]))
    }

    fn pulkovo_to_geodetic(&self, p: Geodetic) -> Option<Geodetic> {
        let g = self.undo_pulkovo(p)?;
        let s = self.frame_shift(g);
        Some(Geodetic::new(g.lat + s[0], g.lon + s[1]))
    }

    /// Ta sama siatka jako plik NTv2 dla biblioteki układów (rastry): przesunięcia Pułkowo'42 → GRS80
    /// w sekundach, liczone od południowego wschodu, długość dodatnia na zachód.
    pub(crate) fn ntv2(&self) -> Vec<u8> {
        fn text(b: &mut Vec<u8>, key: &str, v: &str) {
            b.extend(format!("{key:<8}{v:<8}").into_bytes());
        }
        fn real(b: &mut Vec<u8>, key: &str, v: f64) {
            b.extend(format!("{key:<8}").into_bytes());
            b.extend(v.to_le_bytes());
        }
        fn int(b: &mut Vec<u8>, key: &str, v: i32) {
            b.extend(format!("{key:<8}").into_bytes());
            b.extend(v.to_le_bytes());
            b.extend([0; 4]);
        }
        let mut b = Vec::with_capacity(ROWS * COLS * 16 + 400);
        int(&mut b, "NUM_OREC", 11);
        int(&mut b, "NUM_SREC", 11);
        int(&mut b, "NUM_FILE", 1);
        text(&mut b, "GS_TYPE", "SECONDS");
        text(&mut b, "VERSION", "NTv2.0");
        text(&mut b, "SYSTEM_F", "PULKOWO");
        text(&mut b, "SYSTEM_T", "ETRS89");
        real(&mut b, "MAJOR_F", KRASOWSKI.0);
        real(&mut b, "MINOR_F", KRASOWSKI.0 * (1.0 - 1.0 / KRASOWSKI.1));
        real(&mut b, "MAJOR_T", GRS80.0);
        real(&mut b, "MINOR_T", GRS80.0 * (1.0 - 1.0 / GRS80.1));
        let (rows, cols) = (ROWS - 2, COLS - 2);
        let (south, west) = (LAT0 + 0.01, LON0 + 0.01);
        text(&mut b, "SUB_NAME", "PL1965");
        text(&mut b, "PARENT", "NONE");
        text(&mut b, "CREATED", "");
        text(&mut b, "UPDATED", "");
        real(&mut b, "S_LAT", south * 3600.0);
        real(
            &mut b,
            "N_LAT",
            (south + (rows - 1) as f64 / 100.0) * 3600.0,
        );
        real(
            &mut b,
            "E_LONG",
            -(west + (cols - 1) as f64 / 100.0) * 3600.0,
        );
        real(&mut b, "W_LONG", -west * 3600.0);
        real(&mut b, "LAT_INC", 36.0);
        real(&mut b, "LONG_INC", 36.0);
        int(&mut b, "GS_COUNT", (rows * cols) as i32);
        for i in 0..rows {
            for j in (0..cols).rev() {
                let p = Geodetic::new(south + i as f64 / 100.0, west + j as f64 / 100.0);
                let d = self
                    .pulkovo_to_geodetic(p)
                    .map_or([0.0; 2], |g| [g.lat - p.lat, p.lon - g.lon]);
                for v in [d[0] * 3600.0, d[1] * 3600.0, 0.0, 0.0] {
                    b.extend((v as f32).to_le_bytes());
                }
            }
        }
        text(&mut b, "END", "");
        b
    }
}

/// Sztuczna siatka w układzie pliku TRANSPOL-u do testów: wzór siedmioparametrowy z falą do ok. 0,45 m, bez
/// danych w pasie 0,2° od południa i zachodu.
#[doc(hidden)]
pub fn sample() -> Vec<u8> {
    let mut b = Vec::with_capacity(GRID_BYTES);
    for i in 0..ROWS {
        for j in 0..COLS {
            let g = Geodetic::new(LAT0 + i as f64 / 100.0, LON0 + j as f64 / 100.0);
            let h = helmert(g);
            let wave = 400.0 * (g.lat * 2.0).sin();
            let v = if i < 20 || j < 20 {
                [0; 2]
            } else {
                [(h.lat - g.lat) * 1e8 + wave, (h.lon - g.lon) * 1e8 - wave]
                    .map(|v| v.round() as i32)
            };
            for n in [0, 0, 0, 200, -200, 0, v[0], v[1]] {
                b.extend(n.to_le_bytes());
            }
        }
    }
    b
}

static GRID: RwLock<Option<Arc<Grid>>> = RwLock::new(None);

pub(crate) fn current() -> Option<Arc<Grid>> {
    GRID.read().unwrap_or_else(|e| e.into_inner()).clone()
}

/// Siatka jest wczytana: przeliczenia układu 1965 mają dokładność centymetrów.
pub fn loaded() -> bool {
    current().is_some()
}

/// Nazwa, pod którą biblioteka układów zna siatkę NTv2; osobna dla każdego układu odniesienia, bo
/// biblioteka może pamiętać wczytany plik.
fn ntv2_name(frame: Frame) -> &'static str {
    match frame {
        Frame::Etrf2000 => "pikieta_1965_etrf2000.gsb",
        Frame::Etrf89 => "pikieta_1965_etrf89.gsb",
    }
}

/// Wczytuje siatkę z bajtów `PL_grid_001.bin` dla całego procesu; `None` ją wyłącza. `rasters` przygotowuje
/// ją także dla przeliczania rastrów.
pub fn set_grid(bytes: Option<(&[u8], Frame)>, rasters: bool) -> Result<(), String> {
    let grid = bytes
        .map(|(b, f)| Grid::parse(b, f).map(Arc::new))
        .transpose()?;
    if let Some(g) = grid.as_ref().filter(|_| rasters) {
        crate::register_grid(ntv2_name(g.frame), g.ntv2());
    }
    *GRID.write().unwrap_or_else(|e| e.into_inner()) = grid;
    Ok(())
}

/// Definicja strefy (napis PROJ) z wczytaną siatką, dla rastrów; `None` bez siatki.
pub fn definition(epsg: u32) -> Option<String> {
    let zone = zone_of(epsg)?;
    let grid = ntv2_name(current()?.frame);
    let base = match STEREO.get(usize::from(zone) - 1) {
        Some(s) => format!(
            "+proj=sterea +lat_0={} +lon_0={} +k={M0} +x_0={} +y_0={}",
            s.lat0, s.lon0, s.y0, s.x0
        ),
        None => format!(
            "+proj=tmerc +lat_0=0 +lon_0={} +k=0.999983 +x_0=237000 +y_0=-4700000",
            18.0 + 57.5 / 60.0
        ),
    };
    Some(format!(
        "{base} +a={} +rf={} +nadgrids={grid} +units=m +no_defs",
        KRASOWSKI.0, KRASOWSKI.1
    ))
}

/// Koniec przeliczenia leżący w układzie 1965: strefa i siatka.
pub(crate) struct End {
    zone: Zone,
    grid: Arc<Grid>,
}

impl End {
    pub fn new(epsg: Option<u32>) -> Option<Self> {
        Some(End {
            zone: Zone::new(zone_of(epsg?)?),
            grid: current()?,
        })
    }

    /// (wschód, północ) → (długość, szerokość) na GRS80.
    pub fn to_geographic(&self, x: f64, y: f64) -> Option<(f64, f64)> {
        let g = self
            .grid
            .pulkovo_to_geodetic(self.zone.inverse(Point2::new(y, x)))?;
        Some((g.lon, g.lat))
    }

    pub fn project(&self, lon: f64, lat: f64) -> Option<(f64, f64)> {
        let p = self
            .zone
            .forward(self.grid.geodetic_to_pulkovo(Geodetic::new(lat, lon))?);
        Some((p.y, p.x))
    }

    pub fn covers(&self, lon: f64, lat: f64) -> bool {
        self.grid.covers(Geodetic::new(lat, lon))
    }
}
