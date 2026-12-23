//! Układ 1965 z siatką korekt. Prawdziwej siatki nie ma w repozytorium (regulamin TRANSPOL-u), więc testy
//! używają sztucznej; zgodność z programem GUGiK sprawdza test uruchamiany ze ścieżką do własnego egzemplarza:
//! `PIKIETA_TRANSPOL=/…/PROGRAMY/PL_grid_001.bin cargo test -p pikieta-geo --test uklad1965`.
//!
//! Siatka jest wspólna dla procesu, dlatego wszystko jest w jednym teście.

use pikieta_geo::pl1965::{definition, loaded, sample, set_grid, Frame, CODES, GRID_BYTES};
use pikieta_geo::{Crs, Transform};

fn t(a: &str, b: &str) -> Transform {
    Transform::new(&Crs::parse(a).unwrap(), &Crs::parse(b).unwrap()).unwrap()
}

#[test]
fn grid_1965() {
    // Bez siatki: przeliczenie EPSG o dokładności metra.
    assert!(!loaded() && definition(2172).is_none());
    let places = [
        (21.0, 50.5),
        (21.5, 53.0),
        (17.1, 53.6),
        (16.9, 51.5),
        (19.0, 50.3),
    ];
    let before: Vec<_> = CODES
        .iter()
        .zip(places)
        .map(|(c, p)| {
            t("EPSG:4258", &format!("EPSG:{c}"))
                .point(p.0, p.1)
                .unwrap()
        })
        .collect();

    assert!(set_grid(Some((&[0; 100], Frame::Etrf89)), false).is_err());
    assert!(set_grid(Some((&vec![0; GRID_BYTES], Frame::Etrf89)), false).is_err());
    let grid = sample();
    for frame in [Frame::Etrf89, Frame::Etrf2000] {
        set_grid(Some((&grid, frame)), true).unwrap();
        for ((c, p), old) in CODES.iter().zip(places).zip(&before) {
            let code = format!("EPSG:{c}");
            let there = t("EPSG:4258", &code);
            let (x, y) = there.point(p.0, p.1).unwrap();
            let moved = (x - old.0).hypot(y - old.1);
            assert!(moved > 0.01 && moved < 1.0, "{c}: {moved}");
            // Powrót różni się od początku tylko sposobem ważenia w przesuniętym oczku.
            let (lon, lat) = t(&code, "EPSG:4258").point(x, y).unwrap();
            assert!(
                (lon - p.0).abs() < 2e-9 && (lat - p.1).abs() < 2e-9,
                "{c}: {lon} {lat}"
            );
            assert_eq!(
                there.quality_at(p.0, p.1, 0.0).unwrap().accuracy,
                Some(0.02)
            );
            // Droga dla rastrów (NTv2 w bibliotece) daje to samo miejsce.
            let d = definition(*c).unwrap();
            let r = t("EPSG:4258", &d).point(p.0, p.1).unwrap();
            assert!((r.0 - x).hypot(r.1 - y) < 0.01, "{c} {d}: {r:?} {x} {y}");
        }
    }
    // Lista punktów i sąsiednie strefy: ten sam punkt terenu w dwóch strefach.
    let a = t("EPSG:2178", "EPSG:3120")
        .point(7_500_833.5, 5_700_000.0)
        .unwrap();
    let b = t("EPSG:3120", "EPSG:2172").point(a.0, a.1).unwrap();
    let c = t("EPSG:2178", "EPSG:2172")
        .point(7_500_833.5, 5_700_000.0)
        .unwrap();
    assert!((b.0 - c.0).hypot(b.1 - c.1) < 5e-4, "{b:?} {c:?}");
    let mut list = [(7_500_833.5, 5_700_000.0), (0.0, 0.0)];
    assert_eq!(t("EPSG:2178", "EPSG:3120").points(&mut list).unwrap(), 1);
    assert!((list[0].0 - a.0).abs() < 1e-9 && list[1].0.is_nan());
    // Brzeg bez danych: dokładność metra.
    let q = t("EPSG:4258", "EPSG:3120")
        .quality_at(20.0, 49.1, 0.0)
        .unwrap();
    assert_eq!(q.accuracy, Some(1.0));

    if let Ok(path) = std::env::var("PIKIETA_TRANSPOL") {
        transpol(&std::fs::read(path).unwrap());
    }
    set_grid(None, false).unwrap();
    assert!(!loaded());
}

/// Wyniki programu TRANSPOL 2.06 dla ośmiu punktów: PL-2000 strefa 7 (X, Y) i układ 1965 strefa 2 (X, Y).
fn transpol(grid: &[u8]) {
    set_grid(Some((grid, Frame::Etrf89)), true).unwrap();
    let rows = [
        [5992079.45, 7437933.13, 5924263.8766, 4508141.2349],
        [5991919.70, 7441427.80, 5924079.7569, 4511634.6132],
        [5991614.73, 7441478.60, 5923774.4472, 4511683.2898],
        [5991438.01, 7440026.35, 5923607.8686, 4510229.8881],
        [5991352.45, 7441295.35, 5923513.4638, 4511498.2167],
        [5991349.04, 7441734.82, 5923506.9823, 4511937.6440],
        [5991110.40, 7439980.41, 5923280.5980, 4510181.6612],
        [5990627.11, 7440639.60, 5922792.7314, 4510837.4539],
    ];
    for r in rows {
        let there = t("EPSG:2178", "EPSG:2172").point(r[1], r[0]).unwrap();
        let back = t("EPSG:2172", "EPSG:2178").point(r[3], r[2]).unwrap();
        let raster = t("EPSG:2178", &definition(2172).unwrap())
            .point(r[1], r[0])
            .unwrap();
        assert!(
            (there.0 - r[3]).hypot(there.1 - r[2]) < 1e-3,
            "{r:?} {there:?}"
        );
        assert!(
            (back.0 - r[1]).hypot(back.1 - r[0]) < 2e-3,
            "{r:?} {back:?}"
        );
        assert!(
            (raster.0 - r[3]).hypot(raster.1 - r[2]) < 2e-2,
            "{r:?} {raster:?}"
        );
    }
}

#[test]
fn finds_1965_by_name() {
    let l = pikieta_geo::search_planar("1965", 60);
    assert_eq!(l.len(), 5);
    assert_eq!(l[1].code, "EPSG:2172");
    assert!(l[1].name.starts_with("1965 / 2 "), "{}", l[1].name);
}
