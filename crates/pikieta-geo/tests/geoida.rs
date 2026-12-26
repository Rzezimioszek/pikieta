//! Wysokości normalne z jednej siatki naraz, tak jak rejestruje je przeglądarka (osobny proces: siatki są wspólne).
use pikieta_geo::{Crs, Transform};

#[test]
fn one_grid_per_height_system_is_enough() {
    for (name, code) in [
        ("pl_gugik_geoid2021-PL-EVRF2007-NH.tif", 9651),
        ("pl_gugik_geoid2011-PL-KRON86-NH.tif", 9650),
    ] {
        let path = format!("{}/grids/{name}", env!("CARGO_MANIFEST_DIR"));
        pikieta_geo::register_grid(name, std::fs::read(path).unwrap());
        let t = Transform::new(
            &Crs::epsg(4937).unwrap(),
            &Crs::parse(&format!("EPSG:4258+{code}")).unwrap(),
        )
        .unwrap();
        for l in include_str!("wysokosci.txt").lines() {
            let v: Vec<f64> = l.split(' ').filter_map(|v| v.parse().ok()).collect();
            if v.len() == 5 && v[0] == f64::from(code) {
                let h = t.point_h(v[1], v[2], v[3]).unwrap().2;
                assert!((h - v[4]).abs() < 1e-3, "{l}: {h}");
            }
        }
        assert!(t.point_h(13.4, 52.5, 80.0).is_err());
    }
}
