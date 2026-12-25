//! Kalibracja skanu: obraz o znanej treści po przekształceniu ma te same barwy we właściwych miejscach.

use pikieta_grid::{Raster, Scan, Tile};
use serde_json::{json, Value};

const W: usize = 640;
const H: usize = 480;

/// Barwa w miejscu skanu: gładka, więc interpolacja mało ją zmienia.
fn shade(c: f64, r: f64) -> [f64; 3] {
    [40.0 + c * 0.3, 30.0 + r * 0.4, 200.0 - c * 0.15 - r * 0.1]
}

fn picture(color: bool) -> Vec<u8> {
    let mut out = Vec::new();
    let mut e = png::Encoder::new(&mut out, W as u32, H as u32);
    e.set_color(if color {
        png::ColorType::Rgb
    } else {
        png::ColorType::Grayscale
    });
    let mut w = e.write_header().unwrap();
    let mut px = Vec::new();
    for r in 0..H {
        for c in 0..W {
            let s = shade(c as f64 + 0.5, r as f64 + 0.5);
            px.extend(
                s[..if color { 3 } else { 1 }]
                    .iter()
                    .map(|v| v.round() as u8),
            );
        }
    }
    w.write_image_data(&px).unwrap();
    w.finish().unwrap();
    out
}

/// Obrócony o kilka stopni, z krzywizną `bend`.
fn place(c: f64, r: f64, bend: f64) -> [f64; 2] {
    [
        637_000.0 + 0.5 * c + 0.03 * r + bend * c * r,
        487_000.0 + 0.03 * c - 0.5 * r + bend * c * c,
    ]
}

fn points(bend: f64) -> Value {
    let mut out = Vec::new();
    for c in [20.0, 330.0, 610.0] {
        for r in [15.0, 220.0, 460.0] {
            let p = place(c, r, bend);
            out.push(json!([c, r, p[0], p[1]]));
        }
    }
    out.into()
}

#[test]
fn calibrated_scan_lands_in_place() {
    let scan = Scan::open_bytes(picture(true), "skan.png").unwrap();
    for (kind, bend) in [("affine", 0.0), ("poly2", 2e-5), ("spline", 0.0)] {
        let made = scan
            .warp(
                &json!({ "kind": kind, "points": points(bend), "epsg": 2180 }),
                None,
            )
            .unwrap();
        let mut r = Raster::open_bytes(made.bytes, "wynik.tif", None).unwrap();
        assert_eq!(r.epsg(), Some(2180), "{kind}");
        let info = r.info();
        assert_eq!(info["alpha"], 4, "{kind}");
        assert_eq!(info["bands"].as_array().unwrap().len(), 4);
        assert!(info["overviews"].as_u64().unwrap() >= 1);
        assert!((r.cell()[0] - 0.5).abs() < 0.02);
        for (c, y) in [(50.0, 50.0), (320.0, 240.0), (600.0, 100.0), (100.0, 440.0)] {
            let p = place(c, y, bend);
            for (b, want) in shade(c, y).into_iter().enumerate() {
                let got = r.values(b + 1, &[p], 2180).unwrap()[0];
                assert!(
                    (got - want).abs() < 1.5,
                    "{kind} {c} {y} kanał {b}: {got} zamiast {want}"
                );
            }
        }
        // Obrócony skan ma przezroczyste rogi.
        let e = r.extent();
        let corner = r.values(4, &[[e[0] + 1.0, e[3] - 1.0]], 2180).unwrap()[0];
        assert_eq!(corner, 0.0, "{kind}");
    }
}

#[test]
fn chosen_cell_and_gray_scan() {
    let scan = Scan::open_bytes(picture(false), "skan.png").unwrap();
    let args = json!({ "kind": "helmert", "points": points(0.0), "epsg": 2178, "cell": 2.0 });
    let made = scan.warp(&args, None).unwrap();
    let mut r = Raster::open_bytes(made.bytes, "wynik.tif", None).unwrap();
    assert_eq!(r.cell(), [2.0, 2.0]);
    assert_eq!(r.info()["bands"].as_array().unwrap().len(), 2);
    let p = place(320.0, 240.0, 0.0);
    let got = r.values(1, &[p], 2178).unwrap()[0];
    assert!((got - shade(320.0, 240.0)[0]).abs() < 3.0, "{got}");
    assert!(!r.default_paint().unwrap()["mode"].is_null());
}

#[test]
fn wild_points_are_refused() {
    let scan = Scan::open_bytes(picture(true), "skan.png").unwrap();
    // Dwa rogi zamienione miejscami: przekształcenie rzutowe ucieka za horyzont.
    let args = json!({ "kind": "projective", "epsg": 2180, "points": [
        [0, 0, 0, 100], [640, 0, 100, 100], [640, 480, 0, 0], [0, 480, 100, 0]
    ]});
    assert!(scan.warp(&args, None).is_err());
}

#[test]
fn tiles_show_pixels_with_row_axis_down() {
    let scan = Scan::open_bytes(picture(true), "skan.png").unwrap();
    let t = |bbox: [f64; 4], n: usize| Tile {
        epsg: 0,
        bbox,
        width: n,
        height: n,
    };
    let px = scan
        .tile(&t([100.0, -201.0, 101.0, -200.0], 1))
        .unwrap()
        .unwrap();
    let want = shade(100.5, 200.5);
    for (g, w) in px.iter().zip(want) {
        assert!((f64::from(*g) - w).abs() <= 1.0);
    }
    assert!(scan
        .tile(&t([-20.0, 1.0, -1.0, 20.0], 4))
        .unwrap()
        .is_none());
    // Pomniejszenie czyta piramidę, a miejsca poza skanem są przezroczyste.
    let all = scan
        .tile(&t([0.0, -640.0, 640.0, 0.0], 64))
        .unwrap()
        .unwrap();
    assert_eq!(all[3], 255);
    assert_eq!(all[all.len() - 1], 0);
}

#[test]
fn picture_with_world_file_is_a_raster() {
    // WLD podaje środek pierwszego piksela.
    let wld = "0.5\n0\n0\n-0.5\n7500000.25\n5790999.75\n";
    let mut r = Raster::open_with_world(picture(true), "arkusz.png", wld, Some(2180)).unwrap();
    assert_eq!(
        r.extent(),
        [7_500_000.0, 5_790_760.0, 7_500_320.0, 5_791_000.0]
    );
    // Układ rozpoznany po współrzędnych, ale do zmiany.
    assert_eq!((r.epsg(), r.assumed), (Some(2178), true));
    let got = r.values(1, &[[7_500_160.0, 5_790_880.0]], 2178).unwrap()[0];
    assert!((got - shade(320.0, 240.0)[0]).abs() < 1.0, "{got}");
    assert!(Raster::open_with_world(picture(true), "a.png", "1 2", None).is_err());
    assert!(Raster::open_bytes(picture(true), "a.png", None).is_err());
}
