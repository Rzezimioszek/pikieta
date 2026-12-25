//! Obróbka chmur na scenie o znanej budowie: pochyły teren, dom, trzy punkty szumu, a w drugim pomiarze hałda.

use pikieta_grid::cloud_ops::{change, one};
use pikieta_grid::{Cloud, Tile};
use serde_json::{json, Value};
use terrio::pointcloud::{
    from_dimensions, open_points_bytes, write_points_bytes, Dimension, Values,
};

const E0: f64 = 637_000.0;
const N0: f64 = 487_000.0;

fn ground(x: f64, y: f64) -> f64 {
    100.0 + 0.05 * x + 0.02 * y
}
fn roof(x: f64, y: f64) -> bool {
    (40.0..52.0).contains(&x) && (30.0..45.0).contains(&y)
}
/// Hałda: stożek o promieniu 10 m i wysokości 3 m.
fn heap(x: f64, y: f64) -> f64 {
    (3.0 - 0.3 * (x - 20.0).hypot(y - 70.0)).max(0.0)
}

fn scene(heaped: bool) -> Vec<[f64; 3]> {
    let mut out = Vec::new();
    for i in 0..200 {
        for j in 0..200 {
            let (x, y) = (i as f64 * 0.5 + 0.1, j as f64 * 0.5 + 0.1);
            let jitter = ((i * 31 + j * 17) as f64 * 0.7).sin() * 0.01;
            let z = ground(x, y) + jitter;
            out.push([
                x,
                y,
                if roof(x, y) {
                    ground(46.0, 37.0) + 6.0
                } else if heaped {
                    z + heap(x, y)
                } else {
                    z
                },
            ]);
        }
    }
    out.extend([[10.0, 10.0, 160.0], [80.0, 20.0, 155.0], [60.0, 80.0, 60.0]]);
    out
}

fn cloud(p: &[[f64; 3]]) -> Cloud {
    let col = |k: usize, o: f64| Values::F64(p.iter().map(|p| p[k] + o).collect());
    let c = from_dimensions(
        vec![
            Dimension::new("x", col(0, E0)),
            Dimension::new("y", col(1, N0)),
            Dimension::new("z", col(2, 0.0)),
            Dimension::new("classification", Values::U8(vec![1; p.len()])),
        ],
        terrio::crs::SpatialRef::from_epsg(2180).unwrap(),
    );
    let bytes = write_points_bytes(&c, "scena.laz", &Default::default()).unwrap();
    Cloud::open_bytes(bytes, "scena.laz", None).unwrap()
}

fn column(bytes: &[u8], name: &str) -> Vec<f64> {
    let c = open_points_bytes(bytes.to_vec(), "wynik.laz")
        .unwrap()
        .read(&Default::default())
        .unwrap();
    c.dim(name)
        .unwrap_or_else(|| panic!("brak {name}"))
        .to_f64()
}
fn reopen(bytes: Vec<u8>) -> Cloud {
    Cloud::open_bytes(bytes, "wynik.laz", None).unwrap()
}

#[test]
fn noise_then_ground_then_height_above() {
    let p = scene(false);
    let mut c = cloud(&p);
    let made = one(
        &mut c,
        "noise",
        &json!({ "near": 8, "multiplier": 4 }),
        None,
    )
    .unwrap();
    assert_eq!(made.ext, "laz");
    let class = column(&made.bytes, "classification");
    assert_eq!(
        class.iter().filter(|c| **c == 7.0).count(),
        3,
        "{:?}",
        made.notes
    );
    assert_eq!(&class[class.len() - 3..], [7.0; 3]);
    assert!(
        made.notes[0].starts_with("szum: 3 z 40003"),
        "{:?}",
        made.notes
    );

    let args = json!({ "cell": 1, "slope": 0.2, "window": 20, "threshold": 0.4 });
    for extra in [json!({}), json!({ "method": "csf" })] {
        let mut a = args.clone();
        for (k, v) in extra.as_object().unwrap() {
            a[k] = v.clone();
        }
        let g = one(&mut reopen(made.bytes.clone()), "ground", &a, None).unwrap();
        let class = column(&g.bytes, "classification");
        let wrong = p
            .iter()
            .zip(&class)
            .filter(|(p, c)| p[2] < 130.0 && p[2] > 90.0 && (**c == 2.0) == roof(p[0], p[1]))
            .count();
        assert!(wrong < 200, "{a}: {wrong} źle, {:?}", g.notes);
        assert_eq!(&class[class.len() - 3..], [7.0; 3], "szum zostaje szumem");

        let mut c = reopen(g.bytes);
        let above = one(&mut c, "above", &json!({}), None).unwrap();
        let h = column(&above.bytes, "height_above_ground");
        let i = p
            .iter()
            .position(|p| roof(p[0], p[1]) && p[0] > 46.0 && p[1] > 37.0)
            .unwrap();
        assert!((h[i] - 6.0).abs() < 0.3, "{}", h[i]);
        // Styl: wysokość nad gruntem da się narysować.
        let mut c = reopen(above.bytes);
        let info = c.info();
        assert!(info["above"][1].as_f64().unwrap() > 5.0, "{info}");
        let t = Tile {
            epsg: 2180,
            bbox: [E0, N0, E0 + 100.0, N0 + 100.0],
            width: 100,
            height: 100,
        };
        let px = c
            .tile(t, &json!({ "by": "above", "size": 3, "range": [[0, 6]], "colors": ["#000000", "#ffffff"] }))
            .unwrap()
            .unwrap();
        let at = |x: usize, y: usize| px[((99 - y) * 100 + x) * 4];
        assert!(
            at(46, 37) > 230 && at(80, 80) < 30,
            "{} {}",
            at(46, 37),
            at(80, 80)
        );
    }
    // Bez gruntu nie ma od czego liczyć, a usunięty szum znika z pliku.
    assert!(one(&mut c, "above", &json!({}), None).is_err());
    let less = one(
        &mut c,
        "noise",
        &json!({ "method": "radius", "radius": 2, "near": 3, "remove": true }),
        None,
    )
    .unwrap();
    assert_eq!(column(&less.bytes, "x").len(), 40_000);
}

#[test]
fn heap_between_two_surveys() {
    let clean = |h: bool| {
        let mut p = scene(h);
        p.truncate(40_000);
        p
    };
    let (mut a, mut b) = (cloud(&clean(false)), cloud(&clean(true)));
    let args = json!({ "vertical": true, "width": 2, "depth": 5, "register": 0.01 });
    let made = change(&mut a, &mut b, &args, None).unwrap();
    let (x, y) = (column(&made.bytes, "x"), column(&made.bytes, "y"));
    let (d, l) = (
        column(&made.bytes, "m3c2_distance"),
        column(&made.bytes, "m3c2_limit"),
    );
    for i in 0..x.len() {
        let (x, y) = (x[i] - E0, y[i] - N0);
        let from = (x - 20.0).hypot(y - 70.0);
        if from < 8.5 && from > 1.5 {
            // Średnia z walca na zboczu stożka równa się wysokości w jego osi.
            assert!(
                (d[i] - heap(x, y)).abs() < 0.12,
                "{x} {y}: {} {}",
                d[i],
                heap(x, y)
            );
        } else if from > 12.0 {
            assert!(d[i].abs() <= l[i], "{x} {y}: {} {}", d[i], l[i]);
        }
    }
    assert!(
        made.notes[0].starts_with("istotna zmiana w "),
        "{:?}",
        made.notes
    );
    let info: Value = reopen(made.bytes).info();
    let top = info["change"][1].as_f64().unwrap();
    assert!(
        top > 1.5 && info["change"][0].as_f64() == Some(-top),
        "{info}"
    );

    // Punkty porównania rozrzedzone do 5 m i układy, które się nie zgadzają.
    let few = change(&mut a, &mut b, &json!({ "step": 5, "width": 2 }), None).unwrap();
    let n = column(&few.bytes, "x").len();
    assert!((200..700).contains(&n), "{n}");
    b.set_epsg(2178).unwrap();
    assert!(change(&mut a, &mut b, &args, None).is_err());
}
