//! Chmura i model w układzie lokalnym: ustawienie, wpasowanie na punkty, odczyt i zapis.

use pikieta_grid::{process, Cloud, Model, Place, Raster, Tile};
use serde_json::{json, Value};
use terrio::pointcloud::{from_dimensions, write_points_bytes, Dimension, Values};

/// Skan 30 × 20 punktów co metr w układzie skanera: płaszczyzna z = 1 i jeden punkt na maszcie.
fn scan(name: &str) -> Vec<u8> {
    scan_at(name, 0.0, terrio::crs::SpatialRef::default())
}
fn scan_at(name: &str, shift: f64, crs: terrio::crs::SpatialRef) -> Vec<u8> {
    let f = |k: &dyn Fn(usize) -> f64| Values::F64((0..601).map(k).collect());
    let dims = vec![
        Dimension::new(
            "x",
            f(&|i| shift + if i == 600 { 25.25 } else { (i % 30) as f64 }),
        ),
        Dimension::new("y", f(&|i| if i == 600 { 5.25 } else { (i / 30) as f64 })),
        Dimension::new("z", f(&|i| if i == 600 { 9.0 } else { 1.0 })),
        Dimension::new(
            "red",
            Values::U8(
                (0..601)
                    .map(|i| if i % 30 < 15 { 200 } else { 0 })
                    .collect(),
            ),
        ),
        Dimension::new("green", Values::U8(vec![100; 601])),
        Dimension::new("blue", Values::U8(vec![50; 601])),
    ];
    let mut c = from_dimensions(dims, crs);
    c.header.scale = [0.0001; 3];
    write_points_bytes(&c, name, &Default::default()).unwrap()
}

fn near(a: f64, b: f64, tol: f64) {
    assert!((a - b).abs() < tol, "{a} zamiast {b}");
}
fn reals(v: &Value) -> Vec<f64> {
    serde_json::from_value(v.clone()).unwrap()
}

#[test]
fn placed_cloud_is_read_everywhere() {
    for name in ["skan.ply", "skan.e57", "skan.laz"] {
        let mut c = Cloud::open_bytes(scan(name), name, Some(2180)).unwrap();
        assert_eq!(c.info()["local"], true, "{name}");
        // Obrót o 100 g w prawo: wschód skanera przechodzi na południe, północ na wschód.
        c.set_place(&json!({ "at": [637000, 486000, 100], "turn": 100 }))
            .unwrap();
        let i = c.info();
        for (a, b) in reals(&i["extent"])
            .iter()
            .zip([637_000.0, 485_971.0, 637_019.0, 486_000.0])
        {
            near(*a, b, 1e-6);
        }
        assert_eq!(i["z"], json!([101.0, 109.0]));
        assert_eq!(i["local"], false);
        let bbox = [636_990.0, 485_960.0, 637_030.0, 486_010.0];
        let (xyz, rgb) = c
            .points(2180, bbox, 10_000, &json!({ "by": "rgb" }))
            .unwrap();
        assert_eq!(xyz.len(), 3 * 601);
        // Czerwona połowa skanera leży teraz na północy.
        for (p, c) in xyz.as_chunks::<3>().0.iter().zip(rgb.as_chunks::<3>().0) {
            if p[2] < 105.0 {
                assert_eq!(c[0] > 100, p[1] > 485_985.5, "{name} {p:?} {c:?}");
            }
        }
        let part = c
            .points(
                2180,
                [637_004.5, 485_980.5, 637_006.5, 485_990.5],
                10_000,
                &json!({}),
            )
            .unwrap();
        assert_eq!(part.0.len(), 3 * 20);
        let t = Tile {
            epsg: 2180,
            bbox: [637_000.0, 485_970.0, 637_020.0, 485_990.0],
            width: 20,
            height: 20,
        };
        assert!(c
            .tile(t, &json!({ "size": 1 }))
            .unwrap()
            .unwrap()
            .iter()
            .any(|v| *v > 0));

        // Punkt pod wskazaniem: z wierzchu, we współrzędnych pliku.
        let p = c
            .pick([637_005.2, 485_974.8], None, 0.6, 2180)
            .unwrap()
            .unwrap();
        for (a, b) in p.iter().zip([25.25, 5.25, 9.0]) {
            near(*a, b, 1e-3);
        }
        let p = c
            .pick([637_005.0, 485_990.0], Some(103.0), 0.0, 2180)
            .unwrap()
            .unwrap();
        for (a, b) in p.iter().zip([10.0, 5.0, 3.0]) {
            near(*a, b, 1e-6);
        }
        assert!(c
            .pick([637_100.0, 485_990.0], None, 1.0, 2180)
            .unwrap()
            .is_none());

        // Model wysokościowy i zapis są w nowym położeniu.
        for method in ["mean", "tin"] {
            let made =
                process::from_cloud(&mut c, &json!({ "cell": 1, "method": method }), None).unwrap();
            let mut r = Raster::open_bytes(made.bytes, "x.tif", None).unwrap();
            let h = r.values(1, &[[637_010.4, 485_980.4]], 2180).unwrap()[0];
            near(h, 101.0, 0.01);
        }
        let made = process::save_cloud(&mut c, None).unwrap();
        assert_eq!(made.ext, "laz");
        let mut back = Cloud::open_bytes(made.bytes, "nowa.laz", None).unwrap();
        let j = back.info();
        assert_eq!(
            (&j["epsg"], &j["count"], &j["local"]),
            (&json!(2180), &json!(601), &json!(false))
        );
        for (a, b) in reals(&j["extent"]).iter().zip(reals(&i["extent"])) {
            near(*a, b, 0.002);
        }
        let (_, new) = back
            .points(2180, bbox, 10_000, &json!({ "by": "rgb" }))
            .unwrap();
        assert!(
            new.as_chunks::<3>()
                .0
                .iter()
                .all(|c| c[1] == 100 && c[2] == 50),
            "{name}"
        );
    }
}

#[test]
fn file_on_disk_is_not_overwritten_by_itself() {
    let dir = std::env::temp_dir().join(format!("pikieta-polozenie-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let at = |n: &str| dir.join(n).to_str().unwrap().to_string();
    let bytes = scan("a.laz");
    std::fs::write(at("a.laz"), &bytes).unwrap();
    let mut c = Cloud::open_path(&at("a.laz"), Some(2180)).unwrap();
    c.set_place(&json!({ "at": [637000, 486000, 0], "tilt": [10, 0], "scale": 2 }))
        .unwrap();
    assert!(process::save_cloud(&mut c, Some(&at("a.laz"))).is_err());
    assert_eq!(std::fs::read(at("a.laz")).unwrap(), bytes);
    process::save_cloud(&mut c, Some(&at("b.las"))).unwrap();
    let b = Cloud::open_path(&at("b.las"), None).unwrap().info();
    assert_eq!((&b["format"], &b["count"]), (&json!("LAS"), &json!(601)));
    for (a, b) in reals(&b["extent"]).iter().zip(reals(&c.info()["extent"])) {
        near(*a, b, 0.002);
    }
    std::fs::remove_dir_all(&dir).unwrap();
}

/// Kąty z wpasowania muszą znaczyć to samo co w położeniu, także przy osi Y w górę.
#[test]
fn fit_gives_the_place_it_came_from() {
    for y_up in [false, true] {
        let v = json!({ "at": [637000, 486000, 120], "turn": 130, "tilt": [12, -7], "scale": 1.25, "yUp": y_up });
        let m = Place::read(&v, false).unwrap().motion();
        let local = [
            [0.0, 0.0, 0.0],
            [30.0, 2.0, 1.0],
            [4.0, 25.0, -3.0],
            [18.0, 12.0, 9.0],
        ];
        let points: Vec<Value> = local
            .iter()
            .map(|p| {
                let q = m.apply(*p);
                let back = m.invert(q);
                (0..3).for_each(|k| near(back[k], p[k], 1e-8));
                json!({ "plik": p, "e": q[0], "n": q[1], "h": q[2] })
            })
            .collect();
        let f = pikieta_calc::place::place_json(
            &json!({ "punkty": points, "skala": true, "pochylenie": true, "yUp": y_up }),
        )
        .unwrap();
        for (k, want) in [("turn", 130.0), ("scale", 1.25)] {
            near(f[k].as_f64().unwrap().rem_euclid(400.0), want, 1e-6);
        }
        for (k, want) in [
            ("at", [637_000.0, 486_000.0, 120.0].as_slice()),
            ("tilt", &[12.0, -7.0]),
        ] {
            reals(&f[k])
                .iter()
                .zip(want)
                .for_each(|(a, b)| near(*a, *b, 1e-6));
        }
    }
}

#[test]
fn model_is_tilted_and_picked() {
    let obj = "v 0 0 0\nv 10 0 0\nv 10 10 0\nv 0 10 0\nf 1 2 3 4\n";
    let mut m = Model::open_files(vec![("a.obj".into(), obj.into())], Some(2180)).unwrap();
    // Pochylenie wokół osi x o 50 g (45°): północny brzeg idzie w górę.
    m.set_place(&json!({ "at": [637000, 486000, 100], "tilt": [50, 0] }))
        .unwrap();
    let h = m.values(&[[637_005.0, 486_005.0]], 2180).unwrap()[0];
    near(h, 105.0, 1e-3);
    let p = m.pick([637_005.0, 486_005.0], None, 2180).unwrap().unwrap();
    for (a, b) in p.iter().zip([5.0, 5.0 * 2f64.sqrt(), 0.0]) {
        near(*a, b, 1e-3);
    }
    assert!(m
        .pick([637_005.0, 486_009.0], None, 2180)
        .unwrap()
        .is_none());
}

/// CloudCompare wpisuje do LAS nieznany układ geograficzny, choć współrzędne są w metrach.
#[test]
fn metres_with_geographic_header_have_no_crs() {
    let wgs = || terrio::crs::SpatialRef::from_epsg(4326).unwrap();
    let c = Cloud::open_bytes(scan_at("a.las", 550_000.0, wgs()), "a.las", Some(2180)).unwrap();
    assert_eq!(
        (&c.info()["epsg"], &c.info()["assumed"]),
        (&json!(2180), &json!(true))
    );
    let c = Cloud::open_bytes(scan_at("a.las", 10.0, wgs()), "a.las", Some(2180)).unwrap();
    assert_eq!(
        (&c.info()["epsg"], &c.info()["assumed"]),
        (&json!(4326), &json!(false))
    );
}
