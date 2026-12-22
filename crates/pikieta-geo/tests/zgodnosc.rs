//! Zgodność z dotychczasowym `pikieta-crs`, z PROJ (wzorce zapisane w plikach) i zachowanie przy brakach.

use pikieta_core::Point2;
use pikieta_geo::{Crs, Error, Transform};

fn numbers(s: &[&str]) -> Vec<f64> {
    s.iter().map(|v| v.parse().unwrap()).collect()
}

/// Siatka co 0,25° na całej Polsce, wszystkie układy znane `pikieta-crs`: różnica do 0,1 mm w obie strony.
#[test]
fn same_as_pikieta_crs() {
    let codes = [2176, 2177, 2178, 2179, 2180, 25833, 25834, 25835];
    let mut worst: f64 = 0.0;
    let mut n = 0;
    for from in codes {
        for to in codes.into_iter().filter(|&c| c != from) {
            let (a, b) = (
                pikieta_crs::Crs::from_epsg(from).unwrap(),
                pikieta_crs::Crs::from_epsg(to).unwrap(),
            );
            let t = Transform::new(&Crs::epsg(from).unwrap(), &Crs::epsg(to).unwrap()).unwrap();
            for i in 0..=24 {
                for j in 0..=44 {
                    let g = pikieta_crs::Geodetic {
                        lat: 49.0 + 0.25 * i as f64,
                        lon: 14.0 + 0.25 * j as f64,
                    };
                    let p: Point2 = a.forward(g);
                    let old = pikieta_crs::transform(p, a, b);
                    // Stary kod: x północ, y wschód; nowy: wschód, północ.
                    let (e, nn) = t.point(p.y, p.x).unwrap();
                    worst = worst.max((e - old.y).abs()).max((nn - old.x).abs());
                    n += 1;
                }
            }
        }
    }
    assert_eq!(n, 56 * 25 * 45);
    assert!(worst < 1e-4, "największa różnica {worst} m");
}

/// Układy polskie, 1965, sąsiedzi i świat względem GDAL/PROJ.
#[test]
fn same_as_proj() {
    let mut n = 0;
    for l in include_str!("proj.txt")
        .lines()
        .filter(|l| !l.starts_with('#'))
    {
        let f: Vec<&str> = l.split(' ').collect();
        let v = numbers(&f[2..]);
        let t = Transform::new(&Crs::parse(f[0]).unwrap(), &Crs::parse(f[1]).unwrap()).unwrap();
        let (x, y) = t.point(v[0], v[1]).unwrap();
        assert!(
            (x - v[2]).abs() < 1e-3 && (y - v[3]).abs() < 1e-3,
            "{l}: {x} {y}"
        );
        n += 1;
    }
    assert_eq!(n, 91);
}

/// Jeden test, bo zarejestrowane siatki są wspólne dla całego procesu: najpierw bez nich, potem z nimi.
#[test]
fn heights_need_grids() {
    let geo = Crs::epsg(4979).unwrap();
    let pl92 = |v: u32| Crs::parse(&format!("EPSG:2180+{v}")).unwrap();
    for code in [9650, 9651] {
        let t = Transform::new(&geo, &Crs::parse(&format!("EPSG:4326+{code}")).unwrap()).unwrap();
        assert_eq!(t.point_h(21.0, 52.0, 150.0), Err(Error::HeightNotConverted));
    }
    let kron_evrf = Transform::new(&pl92(9650), &pl92(9651)).unwrap();
    match kron_evrf.point_h(637000.0, 486000.0, 100.0) {
        Err(Error::MissingGrid(g)) => assert_eq!(g.len(), 2, "{g:?}"),
        other => panic!("bez siatek ma być błąd, a jest {other:?}"),
    }
    for f in std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/grids")).unwrap() {
        let f = f.unwrap();
        let name = f.file_name().into_string().unwrap();
        if name.ends_with(".tif") {
            pikieta_geo::register_grid(&name, std::fs::read(f.path()).unwrap());
        }
    }
    for l in include_str!("wysokosci.txt")
        .lines()
        .filter(|l| !l.starts_with('#'))
    {
        let f: Vec<&str> = l.split(' ').collect();
        let v = numbers(&f[1..]);
        let t = Transform::new(&geo, &Crs::parse(&format!("EPSG:4326+{}", f[0])).unwrap()).unwrap();
        let h = t.point_h(v[0], v[1], v[2]).unwrap().2;
        assert!((h - v[3]).abs() < 1e-4, "{l}: {h}");
    }
    // Kronsztad 86 → EVRF2007 w PL-1992 (gdaltransform z siatkami: 100.156340246369).
    let t = Transform::new(&pl92(9650), &pl92(9651)).unwrap();
    let h = t.point_h(637000.0, 486000.0, 100.0).unwrap().2;
    assert!((h - 100.156340).abs() < 1e-5, "{h}");
    // Berlin: poza siatką GUGiK, więc błąd, a nie wysokość przepisana bez zmian.
    let t = Transform::new(&geo, &Crs::parse("EPSG:4326+9651").unwrap()).unwrap();
    assert_eq!(t.point_h(13.4, 52.5, 80.0), Err(Error::HeightNotConverted));
}

#[test]
fn describes_crs() {
    let pl = Crs::epsg(2178).unwrap();
    assert_eq!(pl.code().as_deref(), Some("EPSG:2178"));
    assert!(pl.name().contains("CS2000/21"), "{}", pl.name());
    assert!(pl.north_first() && !pl.is_geographic() && !pl.has_height());
    assert!(!Crs::epsg(25832).unwrap().north_first());
    assert!(Crs::parse("EPSG:2180+9651").unwrap().has_height());
    for bad in ["EPSG:999999", "", "bzdura", "/etc/passwd", "../plik.prj"] {
        assert!(
            matches!(Crs::parse(bad), Err(Error::UnknownCrs(_))),
            "{bad}"
        );
    }
}

#[test]
fn search_by_name_and_code() {
    let codes = |q| -> Vec<String> {
        pikieta_geo::search(q, 50)
            .into_iter()
            .map(|c| c.code)
            .collect()
    };
    assert!(codes("CS2000/21").contains(&"EPSG:2178".to_string()));
    assert_eq!(codes("2180").first().map(String::as_str), Some("EPSG:2180"));
    assert!(codes("utm zone 32N ETRS89").contains(&"EPSG:25832".to_string()));
    assert_eq!(pikieta_geo::search("", 7).len(), 7);
}

/// Punkty poza zakresem nie psują reszty.
#[test]
fn bad_points_become_nan() {
    let t = Transform::new(&Crs::epsg(4326).unwrap(), &Crs::epsg(3857).unwrap()).unwrap();
    let mut p = [(21.0, 52.0), (f64::NAN, 52.0), (17.0, 51.0)];
    assert_eq!(t.points(&mut p).unwrap(), 1);
    assert!(p[0].0.is_finite() && p[1].0.is_nan() && p[2].0.is_finite());
    assert!(t.point(f64::INFINITY, 0.0).is_err());
}

/// Układ 1965: dokładność podana przez bazę to metry, a nie centymetry.
#[test]
fn reports_accuracy_of_1965() {
    let t = Transform::new(&Crs::epsg(3120).unwrap(), &Crs::epsg(2180).unwrap()).unwrap();
    let q = t.quality_at(4637000.0, 5467000.0, 0.0).unwrap();
    assert!(q.accuracy.is_none_or(|a| a >= 0.5), "{q:?}");
}

/// Redukcje liczone linią geodezyjną zgadzają się ze wzorami dla układów polskich.
#[test]
fn reductions_same_as_pikieta_crs() {
    use pikieta_core::Point2;
    for (code, e, n) in [
        (2178u32, 7_500_833.5, 5_788_456.5),
        (2178, 7_590_000.0, 5_500_000.0),
        (2180, 637_382.2, 486_757.2),
        (2180, 200_000.0, 700_000.0),
    ] {
        let r = pikieta_geo::Reductions::new(&Crs::epsg(code).unwrap()).unwrap();
        let own = pikieta_crs::Crs::from_epsg(code).unwrap();
        let (a, b) = (Point2::new(n, e), Point2::new(n + 800.0, e - 1200.0));
        let d = r.distance((e, n), (e - 1200.0, n + 800.0)).unwrap();
        assert!(
            (d - own.ellipsoidal_distance(a, b)).abs() < 5e-4,
            "{code}: {d}"
        );
        let c = r.convergence((e, n)).unwrap();
        assert!(
            (c - own.convergence(a)).abs() < 1e-7,
            "{code}: {c} {}",
            own.convergence(a)
        );
        let ring = [
            (e, n),
            (e + 300.0, n),
            (e + 300.0, n + 400.0),
            (e, n + 400.0),
        ];
        let pts: Vec<Point2> = ring.iter().map(|p| Point2::new(p.1, p.0)).collect();
        let area = r.area(&ring).unwrap();
        assert!(
            (area - own.ellipsoidal_area(&pts).abs()).abs() < 0.01,
            "{code}: {area}"
        );
    }
    // Układ geograficzny i układ w stopach się nie nadają.
    assert!(pikieta_geo::Reductions::new(&Crs::epsg(4326).unwrap()).is_err());
    assert!(!Crs::epsg(2263).unwrap().is_planar());
}

#[test]
fn planar_search_and_area() {
    let list = pikieta_geo::search_planar("etrs89 utm 32", 50);
    let utm = list.iter().find(|c| c.code == "EPSG:25832").unwrap();
    assert!(
        utm.bounds.unwrap()[0] >= 5.9 && !utm.area.is_empty(),
        "{utm:?}"
    );
    assert!(pikieta_geo::search_planar("4326", 50)
        .iter()
        .all(|c| c.code != "EPSG:4326"));
    assert_eq!(pikieta_geo::describe(2180).unwrap().code, "EPSG:2180");
}
