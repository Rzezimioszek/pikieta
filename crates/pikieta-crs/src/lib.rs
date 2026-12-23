//! Polskie układy współrzędnych płaskich na elipsoidzie GRS80:
//! PL-2000 (EPSG:2176–2179), PL-1992 (EPSG:2180) i UTM (EPSG:25833–25835).
//!
//! Wszystkie są odwzorowaniem Gaussa-Krügera i różnią się tylko parametrami,
//! więc przeliczenie między nimi idzie przez współrzędne geodezyjne bez zmiany
//! układu odniesienia.

mod tm;

use pikieta_core::Point2;
pub use tm::TransverseMercator;

/// Współrzędne geodezyjne na GRS80, w stopniach dziesiętnych.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Geodetic {
    /// Szerokość (B), dodatnia na północ.
    pub lat: f64,
    /// Długość (L), dodatnia na wschód.
    pub lon: f64,
}

impl Geodetic {
    pub const fn new(lat: f64, lon: f64) -> Self {
        Self { lat, lon }
    }
}

/// Półoś wielka i kwadrat mimośrodu elipsoidy GRS80.
const GRS80: (f64, f64) = {
    let f = 1.0 / 298.257_222_101;
    (6_378_137.0, f * (2.0 - f))
};

/// Współrzędne geocentryczne X, Y, Z [m] punktu o wysokości elipsoidalnej `h`.
pub fn geocentric(g: Geodetic, h: f64) -> [f64; 3] {
    let (a, e2) = GRS80;
    let ((sb, cb), (sl, cl)) = (g.lat.to_radians().sin_cos(), g.lon.to_radians().sin_cos());
    let n = a / (1.0 - e2 * sb * sb).sqrt();
    [
        (n + h) * cb * cl,
        (n + h) * cb * sl,
        (n * (1.0 - e2) + h) * sb,
    ]
}

/// Współrzędne geodezyjne i wysokość elipsoidalna ze współrzędnych geocentrycznych.
pub fn geodetic([x, y, z]: [f64; 3]) -> (Geodetic, f64) {
    let (a, e2) = GRS80;
    let p = x.hypot(y);
    let mut lat = z.atan2(p * (1.0 - e2));
    let mut n = a;
    // Blisko powierzchni Ziemi zbiega się o trzy rzędy wielkości na krok.
    for _ in 0..8 {
        let s = lat.sin();
        n = a / (1.0 - e2 * s * s).sqrt();
        lat = (z + e2 * n * s).atan2(p);
    }
    let (s, c) = lat.sin_cos();
    let h = p * c + z * s - a * a / n;
    (Geodetic::new(lat.to_degrees(), y.atan2(x).to_degrees()), h)
}

/// Układ współrzędnych płaskich.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Crs {
    /// PL-2000, strefy 5–8 (południki osiowe 15°, 18°, 21°, 24°).
    Pl2000 { zone: u8 },
    /// PL-1992, jedna strefa dla całego kraju.
    Pl1992,
    /// UTM, strefy 33–35.
    Utm { zone: u8 },
}

impl Crs {
    /// Wszystkie obsługiwane układy.
    pub const ALL: [Crs; 8] = [
        Crs::Pl2000 { zone: 5 },
        Crs::Pl2000 { zone: 6 },
        Crs::Pl2000 { zone: 7 },
        Crs::Pl2000 { zone: 8 },
        Crs::Pl1992,
        Crs::Utm { zone: 33 },
        Crs::Utm { zone: 34 },
        Crs::Utm { zone: 35 },
    ];

    /// Układ o podanym kodzie EPSG albo `None`, gdy nie jest obsługiwany.
    pub fn from_epsg(code: u32) -> Option<Crs> {
        match code {
            2176..=2179 => Some(Crs::Pl2000 {
                zone: (code - 2171) as u8,
            }),
            2180 => Some(Crs::Pl1992),
            25833..=25835 => Some(Crs::Utm {
                zone: (code - 25800) as u8,
            }),
            _ => None,
        }
    }

    pub fn epsg(self) -> u32 {
        match self {
            Crs::Pl2000 { zone } => 2171 + u32::from(zone),
            Crs::Pl1992 => 2180,
            Crs::Utm { zone } => 25800 + u32::from(zone),
        }
    }

    /// Strefa PL-2000 właściwa dla długości geodezyjnej (w stopniach).
    pub fn pl2000_for_longitude(lon: f64) -> Crs {
        let zone = (lon / 3.0).round().clamp(5.0, 8.0) as u8;
        Crs::Pl2000 { zone }
    }

    /// Parametry odwzorowania.
    pub fn projection(self) -> TransverseMercator {
        match self {
            Crs::Pl2000 { zone } => {
                let z = f64::from(zone);
                TransverseMercator::grs80(3.0 * z, 0.999923, z * 1_000_000.0 + 500_000.0, 0.0)
            }
            Crs::Pl1992 => TransverseMercator::grs80(19.0, 0.9993, 500_000.0, -5_300_000.0),
            Crs::Utm { zone } => {
                let lon0 = 6.0 * f64::from(zone) - 183.0;
                TransverseMercator::grs80(lon0, 0.9996, 500_000.0, 0.0)
            }
        }
    }

    /// Współrzędne geodezyjne na płaskie.
    pub fn forward(self, g: Geodetic) -> Point2 {
        self.projection().forward(g)
    }

    /// Współrzędne płaskie na geodezyjne.
    pub fn inverse(self, p: Point2) -> Geodetic {
        self.projection().inverse(p)
    }

    /// Skala liniowa odwzorowania w punkcie (długość na płaszczyźnie / długość na elipsoidzie).
    pub fn scale(self, p: Point2) -> f64 {
        let tm = self.projection();
        tm.scale_convergence(tm.inverse(p)).0
    }

    /// Zbieżność południków w punkcie, w radianach; dodatnia na wschód od południka
    /// osiowego. Azymut geodezyjny = azymut topograficzny + zbieżność.
    pub fn convergence(self, p: Point2) -> f64 {
        let tm = self.projection();
        tm.scale_convergence(tm.inverse(p)).1
    }

    /// Średnia skala odcinka `a → b` wzorem Simpsona (końce i środek).
    pub fn line_scale(self, a: Point2, b: Point2) -> f64 {
        let mid = Point2::new((a.x + b.x) / 2.0, (a.y + b.y) / 2.0);
        (self.scale(a) + 4.0 * self.scale(mid) + self.scale(b)) / 6.0
    }

    /// Długość odcinka na elipsoidzie: długość ze współrzędnych podzielona przez
    /// średnią skalę. Nie uwzględnia redukcji na poziom terenu.
    pub fn ellipsoidal_distance(self, a: Point2, b: Point2) -> f64 {
        (b.x - a.x).hypot(b.y - a.y) / self.line_scale(a, b)
    }

    /// Przyrosty płaskie (północ, wschód) wektora geocentrycznego `d` = ΔX, ΔY, ΔZ [m] zaczepionego w punkcie `a`
    /// o wysokości elipsoidalnej `h`, i ich pochodne po ΔX, ΔY, ΔZ.
    pub fn vector(self, a: Point2, h: f64, d: [f64; 3]) -> ([f64; 2], [[f64; 3]; 2]) {
        let start = geocentric(self.inverse(a), h);
        let to = |d: [f64; 3]| {
            let g = geodetic(std::array::from_fn(|k| start[k] + d[k])).0;
            self.forward(g)
        };
        let b = to(d);
        let mut j = [[0.0; 3]; 2];
        for k in 0..3 {
            let mut e = d;
            e[k] += 1.0;
            let q = to(e);
            j[0][k] = q.x - b.x;
            j[1][k] = q.y - b.y;
        }
        ([b.x - a.x, b.y - a.y], j)
    }

    /// Pole wieloboku na elipsoidzie: pole ze współrzędnych podzielone przez kwadrat
    /// skali w środku ciężkości wierzchołków.
    ///
    /// To przybliżenie właściwe dla działek i obrębów; dla obszarów o rozmiarach
    /// dziesiątek kilometrów skala zmienia się zbyt mocno w obrębie figury.
    pub fn ellipsoidal_area(self, points: &[Point2]) -> f64 {
        if points.len() < 3 {
            return 0.0;
        }
        let n = points.len() as f64;
        let centroid = Point2::new(
            points.iter().map(|p| p.x).sum::<f64>() / n,
            points.iter().map(|p| p.y).sum::<f64>() / n,
        );
        let k = self.scale(centroid);
        pikieta_calc::area(points) / (k * k)
    }
}

/// Przelicza punkt między dwoma układami płaskimi.
/// Układ odgadnięty z wielkości współrzędnych (wschód, północ) dla plików bez opisu układu (CSV,
/// DXF, Shapefile bez PRJ): PL-2000 (strefa z pierwszej cyfry wschodniej), PL-1992 albo WGS 84
/// w granicach Polski. `None`, gdy współrzędne nie pasują do żadnego (np. lokalny układ rysunku).
pub fn guess_epsg(e: f64, n: f64) -> Option<u32> {
    if (5_000_000.0..9_000_000.0).contains(&e) && (5_300_000.0..6_200_000.0).contains(&n) {
        return Some(2171 + (e / 1_000_000.0).floor() as u32);
    }
    if (100_000.0..=900_000.0).contains(&e) && (100_000.0..=800_000.0).contains(&n) {
        return Some(2180);
    }
    if (13.0..=25.0).contains(&e) && (48.0..=56.0).contains(&n) {
        return Some(4326);
    }
    None
}

/// Przeliczenie punktu `[północ, wschód]` między układami; dla układów geograficznych `[szerokość, długość]`.
pub type Between = Box<dyn Fn([f64; 2]) -> [f64; 2] + Send + Sync>;

/// Układy spoza tego crate'u: przeliczenie i to, czy definicja podaje najpierw północ.
pub struct External {
    pub between: fn(u32, u32) -> Option<Between>,
    pub north_first: fn(u32) -> Option<bool>,
}

static EXTERNAL: std::sync::OnceLock<External> = std::sync::OnceLock::new();

/// Podłącza pełną bazę układów (`pikieta-geo`). Moduł startowy przeglądarki jest bez niej, bo waży 1,9 MB.
pub fn set_external(e: External) {
    let _ = EXTERNAL.set(e);
}

/// Przeliczenie między układami o podanych kodach EPSG: własne wzory dla układów polskich, dla pozostałych
/// podłączona baza. `None`, gdy któregoś układu nie znamy albo układy są te same.
pub fn between(from: u32, to: u32) -> Option<Between> {
    if from == to {
        return None;
    }
    if let (Some(a), Some(b)) = (Crs::from_epsg(from), Crs::from_epsg(to)) {
        let (a, b) = (a.projection(), b.projection());
        return Some(Box::new(move |p| {
            let q = b.forward(a.inverse(Point2::new(p[0], p[1])));
            [q.x, q.y]
        }));
    }
    (EXTERNAL.get()?.between)(from, to)
}

/// Czy definicja układu podaje najpierw północ. Bez podłączonej bazy: najczęstsze układy wschód–północ to
/// UTM i Web Mercator.
pub fn north_first(epsg: u32) -> bool {
    if let Some(n) = EXTERNAL.get().and_then(|e| (e.north_first)(epsg)) {
        return n;
    }
    !matches!(epsg, 3857 | 25828..=25838 | 32601..=32660 | 32701..=32760)
}

pub fn transform(p: Point2, from: Crs, to: Crs) -> Point2 {
    if from == to {
        return p;
    }
    to.forward(from.inverse(p))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guess_epsg_from_coordinates() {
        assert_eq!(guess_epsg(7_500_833.51, 5_788_456.49), Some(2178));
        assert_eq!(guess_epsg(5_499_000.0, 5_900_000.0), Some(2176));
        assert_eq!(guess_epsg(637_000.0, 487_000.0), Some(2180));
        assert_eq!(guess_epsg(19.94, 50.06), Some(4326));
        assert_eq!(guess_epsg(10.0, 20.0), None);
    }

    /// (EPSG, długość, szerokość, wschód, północ) z programu `proj` (PROJ, +ellps=GRS80).
    /// Część punktów leży celowo daleko poza strefą.
    const REFERENCE: &[(u32, f64, f64, f64, f64)] = &[
        (2176, 14.25, 49.1, 5445235.54310, 5440600.69483),
        (2176, 15.0, 52.0, 5500000.00000, 5762899.77243),
        (2176, 16.4, 54.7, 5590249.07311, 6064267.11706),
        (2176, 24.1, 53.9, 6097346.29372, 6012791.37903),
        (2177, 14.25, 49.1, 6226204.38477, 5447106.68142),
        (2177, 15.0, 52.0, 6294004.53939, 5767151.18801),
        (2177, 16.4, 54.7, 6396859.24410, 6064542.62960),
        (2178, 21.0122, 52.2297, 7500833.51239, 5788456.48654),
        (2178, 22.5, 49.3, 7609086.73257, 5463653.46145),
        (2178, 24.1, 53.9, 7703725.74586, 5978780.49429),
        (2179, 24.1, 53.9, 8506572.77639, 5974330.19718),
        (2179, 23.99, 51.25, 8499301.85608, 5679461.08502),
        (2179, 17.03, 51.11, 8012173.97924, 5687033.43389),
        (2180, 14.25, 49.1, 153429.71543, 147810.29757),
        (2180, 15.0, 52.0, 225534.13777, 466864.29239),
        (2180, 16.4, 54.7, 332512.54939, 762691.75188),
        (2180, 18.6, 54.35, 474008.48612, 720730.23242),
        (2180, 19.0, 50.06, 500000.00000, 243637.55551),
        (2180, 21.0122, 52.2297, 637382.20444, 486757.20948),
        (2180, 22.5, 49.3, 754357.87523, 165060.62207),
        (2180, 24.1, 53.9, 834867.38197, 682658.73702),
        (25834, 19.0, 50.06, 356849.39374, 5547217.77223),
        (25834, 21.0122, 52.2297, 500833.24315, 5786586.67112),
        (25834, 22.5, 49.3, 609051.49484, 5461888.56548),
    ];

    /// 0,02 mm: dokładność zapisu wartości referencyjnych (5 miejsc) z zapasem.
    const TOL_M: f64 = 2e-5;

    #[test]
    fn forward_matches_proj() {
        for &(epsg, lon, lat, east, north) in REFERENCE {
            let p = Crs::from_epsg(epsg)
                .unwrap()
                .forward(Geodetic::new(lat, lon));
            assert!(
                (p.x - north).abs() < TOL_M && (p.y - east).abs() < TOL_M,
                "EPSG:{epsg} ({lat}, {lon}): {p:?}, oczekiwano x={north} y={east}"
            );
        }
    }

    #[test]
    fn inverse_matches_proj() {
        // 1e-10° to około 0,01 mm na powierzchni Ziemi.
        for &(epsg, lon, lat, east, north) in REFERENCE {
            let g = Crs::from_epsg(epsg)
                .unwrap()
                .inverse(Point2::new(north, east));
            assert!(
                (g.lat - lat).abs() < 3e-10 && (g.lon - lon).abs() < 3e-10,
                "EPSG:{epsg}: {g:?}, oczekiwano ({lat}, {lon})"
            );
        }
    }

    #[test]
    fn transform_between_systems_matches_proj() {
        // Warszawa: PL-2000 strefa 7 → PL-1992.
        let p = transform(
            Point2::new(5788456.48654, 7500833.51239),
            Crs::Pl2000 { zone: 7 },
            Crs::Pl1992,
        );
        assert!((p.x - 486757.20948).abs() < 5e-5, "{p:?}");
        assert!((p.y - 637382.20444).abs() < 5e-5, "{p:?}");
    }

    #[test]
    fn round_trip_all_systems() {
        for crs in Crs::ALL {
            let g = Geodetic::new(51.7, 19.4);
            let back = crs.inverse(crs.forward(g));
            assert!((back.lat - g.lat).abs() < 1e-10, "{crs:?}");
            assert!((back.lon - g.lon).abs() < 1e-10, "{crs:?}");
        }
    }

    /// (EPSG, długość, szerokość, skala, zbieżność w stopniach) z `proj -V`.
    const FACTORS: &[(u32, f64, f64, f64, f64)] = &[
        (2178, 21.0122, 52.2297, 0.99992301, 0.00964377),
        (2178, 22.5, 49.3, 1.00006913, 1.13731294),
        (2176, 14.25, 49.1, 0.99995983, -0.56690410),
        (2180, 14.25, 49.1, 1.00077624, -3.59386202),
        (2180, 24.1, 53.9, 1.00067669, 4.12455321),
    ];

    #[test]
    fn scale_and_convergence_match_proj() {
        for &(epsg, lon, lat, scale, conv_deg) in FACTORS {
            let crs = Crs::from_epsg(epsg).unwrap();
            let p = crs.forward(Geodetic::new(lat, lon));
            let (k, gamma) = (crs.scale(p), crs.convergence(p).to_degrees());
            assert!(
                (k - scale).abs() < 1e-8,
                "EPSG:{epsg}: skala {k}, oczekiwano {scale}"
            );
            assert!(
                (gamma - conv_deg).abs() < 1e-7,
                "EPSG:{epsg}: zbieżność {gamma}, oczekiwano {conv_deg}"
            );
        }
    }

    #[test]
    fn scale_on_central_meridian() {
        let crs = Crs::Pl2000 { zone: 6 };
        let p = crs.forward(Geodetic::new(52.0, 18.0));
        assert!((crs.scale(p) - 0.999923).abs() < 1e-12);
        assert!(crs.convergence(p).abs() < 1e-15);
    }

    #[test]
    fn scale_agrees_with_finite_difference() {
        // Skala z definicji: przyrost na płaszczyźnie do przyrostu łuku południka.
        let crs = Crs::Pl1992;
        let (lat, lon, d) = (50.5, 23.0, 1e-5_f64);
        let a = crs.forward(Geodetic::new(lat - d, lon));
        let b = crs.forward(Geodetic::new(lat + d, lon));
        let grid = (b.x - a.x).hypot(b.y - a.y);
        // Promień krzywizny południka GRS80.
        let (ae, e2) = (6_378_137.0_f64, 0.006_694_380_022_903_416_f64);
        let m = ae * (1.0 - e2) / (1.0 - e2 * lat.to_radians().sin().powi(2)).powf(1.5);
        let arc = m * (2.0 * d).to_radians();
        let k = crs.scale(crs.forward(Geodetic::new(lat, lon)));
        assert!((grid / arc - k).abs() < 1e-8, "{} vs {k}", grid / arc);
    }

    #[test]
    fn reductions() {
        // Na skraju PL-1992 skala wynosi około 1,00078: 1 km na płaszczyźnie
        // to około 0,78 m mniej na elipsoidzie.
        let crs = Crs::Pl1992;
        let a = crs.forward(Geodetic::new(49.1, 14.25));
        let b = Point2::new(a.x, a.y + 1000.0);
        let k = crs.line_scale(a, b);
        assert!((k - 1.00077).abs() < 1e-5, "{k}");
        assert!((crs.ellipsoidal_distance(a, b) - 1000.0 / k).abs() < 1e-9);

        let square = [
            a,
            Point2::new(a.x + 100.0, a.y),
            Point2::new(a.x + 100.0, a.y + 100.0),
            Point2::new(a.x, a.y + 100.0),
        ];
        let area = crs.ellipsoidal_area(&square);
        let kc = crs.scale(Point2::new(a.x + 50.0, a.y + 50.0));
        assert!((area - 10_000.0 / (kc * kc)).abs() < 1e-6, "{area}");
        assert!((10_000.0 - area - 15.5).abs() < 0.1, "{area}");
        assert_eq!(crs.ellipsoidal_area(&square[..2]), 0.0);
    }

    #[test]
    fn epsg_codes() {
        for crs in Crs::ALL {
            assert_eq!(Crs::from_epsg(crs.epsg()), Some(crs));
        }
        assert_eq!(Crs::from_epsg(4326), None);
        assert_eq!(Crs::from_epsg(2180), Some(Crs::Pl1992));
        assert_eq!(Crs::Utm { zone: 34 }.projection().lon0_deg(), 21.0);
    }

    #[test]
    fn zone_for_longitude() {
        assert_eq!(Crs::pl2000_for_longitude(14.2), Crs::Pl2000 { zone: 5 });
        assert_eq!(Crs::pl2000_for_longitude(16.6), Crs::Pl2000 { zone: 6 });
        assert_eq!(Crs::pl2000_for_longitude(21.0), Crs::Pl2000 { zone: 7 });
        assert_eq!(Crs::pl2000_for_longitude(24.1), Crs::Pl2000 { zone: 8 });
    }

    /// Współrzędne geocentryczne porównane z PROJ (`+proj=cart +ellps=GRS80`).
    #[test]
    fn geocentric_round_trip_and_vector() {
        let g = Geodetic::new(52.25, 21.0);
        let v = geocentric(g, 150.0);
        for (a, b) in v.iter().zip([3653188.4976, 1402327.6774, 5020000.1922]) {
            assert!((a - b).abs() < 1e-4, "{v:?}");
        }
        let (b, h) = geodetic(v);
        assert!((b.lat - g.lat).abs() < 1e-12 && (b.lon - g.lon).abs() < 1e-12);
        assert!((h - 150.0).abs() < 1e-8);
        // Wektor między dwoma punktami wraca do różnicy ich współrzędnych.
        let c = Crs::from_epsg(2178).unwrap();
        let (p, q) = (
            Point2::new(5_788_000.0, 7_530_000.0),
            Point2::new(5_792_000.0, 7_533_000.0),
        );
        let (a, e) = (
            geocentric(c.inverse(p), 120.0),
            geocentric(c.inverse(q), 260.0),
        );
        let ([dx, dy], j) = c.vector(p, 120.0, std::array::from_fn(|k| e[k] - a[k]));
        assert!(
            (dx - 4000.0).abs() < 1e-6 && (dy - 3000.0).abs() < 1e-6,
            "{dx} {dy}"
        );
        // Pochodne to obrót: wiersze jednostkowe (razy skala) i prostopadłe.
        let dot = |a: [f64; 3], b: [f64; 3]| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        assert!((dot(j[0], j[0]) - 1.0).abs() < 3e-4 && dot(j[0], j[1]).abs() < 1e-5);
    }
}
