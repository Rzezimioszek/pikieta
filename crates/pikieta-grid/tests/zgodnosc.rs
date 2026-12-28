//! Rastry i chmury punktów na plikach z `tests/data/zrob.sh`; wartości wzorcowe policzył GDAL 3.12.

use pikieta_grid::paint::Paint;
use pikieta_grid::{process, Cloud, Raster, SparseFile, Tile};
use serde_json::{json, Value};

fn data(name: &str) -> String {
    format!("{}/tests/data/{name}", env!("CARGO_MANIFEST_DIR"))
}
fn open(name: &str) -> Raster {
    Raster::open_path(&data(name), None).unwrap()
}
/// Wynik operacji otwarty jako raster.
fn made(m: process::Made) -> Raster {
    Raster::open_bytes(m.bytes, "wynik.tif", None).unwrap()
}
/// Wartość w środku komórki (kolumna, wiersz) rastra.
fn cell(r: &mut Raster, c: f64, row: f64) -> f64 {
    let (e, s) = (r.extent(), r.cell());
    let p = [e[0] + (c + 0.5) * s[0], e[3] - (row + 0.5) * s[1]];
    let epsg = r.epsg().unwrap();
    r.values(1, &[p], epsg).unwrap()[0]
}
fn close(a: f64, b: f64, tolerance: f64) {
    assert!((a - b).abs() <= tolerance, "{a} zamiast {b}");
}
const TILE: Tile = Tile {
    epsg: 2180,
    bbox: [637_000.0, 486_600.0, 637_400.0, 487_000.0],
    width: 200,
    height: 200,
};
fn rgba(t: &[u8], c: usize, r: usize) -> [u8; 4] {
    let i = (r * TILE.width + c) * 4;
    [t[i], t[i + 1], t[i + 2], t[i + 3]]
}

#[test]
fn describes_and_samples() {
    let mut r = open("teren.tif");
    let i = r.info();
    assert_eq!(
        (&i["width"], &i["height"], &i["epsg"]),
        (&json!(300), &json!(200), &json!(2180))
    );
    assert_eq!(i["extent"], json!([637000.0, 486600.0, 637600.0, 487000.0]));
    assert_eq!(i["bands"][0]["nodata"], json!(-9999.0));
    assert_eq!(i["overviews"], 2);
    let f = |c: f64, r: f64| 100.0 + 0.05 * c + 8.0 * (c / 25.0).sin() + 5.0 * (r / 18.0).cos();
    close(cell(&mut r, 150.0, 100.0), f(150.0, 100.0), 1e-4);
    // Między środkami komórek: interpolacja dwuliniowa.
    let v = r.values(1, &[[637_302.0, 486_798.0]], 2180).unwrap()[0];
    close(
        v,
        (f(150.0, 100.0) + f(151.0, 100.0) + f(150.0, 101.0) + f(151.0, 101.0)) / 4.0 - 0.0,
        0.2,
    );
    // Dziura w danych i punkt poza rastrem.
    let v = r
        .values(1, &[[637_100.0, 486_950.0], [0.0, 0.0]], 2180)
        .unwrap();
    assert!(v.iter().all(|x| x.is_nan()));
    // Ten sam punkt podany w PL-2000 strefa 7 (gdaltransform -s_srs EPSG:2180 -t_srs EPSG:2178).
    let a = r.values(1, &[[637_301.0, 486_799.0]], 2180).unwrap()[0];
    let b = r
        .values(1, &[[7_500_753.460_694, 5_788_500.519_102]], 2178)
        .unwrap()[0];
    close(a, b, 1e-2);
    let s = r.stats(1).unwrap();
    assert!(s.exact && s.min > 90.0 && s.low > s.min && s.high < s.max);
    assert!(r.stats(2).unwrap_err().contains("kanału 2"));
}

#[test]
fn tiles_are_painted_in_map_crs() {
    let mut r = open("teren.tif");
    let p = Paint::read(&json!({ "range": [[90, 125]], "colors": ["#000000", "#ffffff"] }));
    let t = r.tile(TILE, &p).unwrap().unwrap();
    let v = cell(&mut r, 150.0, 100.0);
    let want = ((v - 90.0) / 35.0 * 255.0).round();
    close(f64::from(rgba(&t, 150, 100)[0]), want, 1.0);
    assert_eq!(rgba(&t, 50, 25)[3], 0, "dziura w danych jest przezroczysta");
    // Kafel z daleka (z piramidy) ma podobny kolor w tym samym miejscu.
    let far = Tile {
        width: 40,
        height: 40,
        ..TILE
    };
    let f = r.tile(far, &p).unwrap().unwrap();
    close(f64::from(f[(20 * 40 + 30) * 4]), want, 12.0);
    let away = Tile {
        bbox: [0.0, 0.0, 100.0, 100.0],
        ..TILE
    };
    assert!(r.tile(away, &p).unwrap().is_none());
    // Ten sam punkt terenu w układzie PL-2000.
    let there = Tile {
        epsg: 2178,
        bbox: [
            7_500_651.226_8,
            5_788_396.373_8,
            7_500_851.226_8,
            5_788_596.373_8,
        ],
        ..TILE
    };
    let t = r.tile(there, &p).unwrap().unwrap();
    close(f64::from(rgba(&t, 100, 100)[0]), want, 3.0);
    let bad = Tile { width: 0, ..TILE };
    assert!(r.tile(bad, &p).is_err());
}

#[test]
fn photo_alpha_and_palette() {
    let mut r = open("zdjecie.tif");
    let p = r.default_paint().unwrap();
    assert_eq!(p["mode"], "rgb");
    let t = r.tile(TILE, &Paint::read(&p)).unwrap().unwrap();
    assert_eq!(rgba(&t, 50, 50)[3], 0);
    assert_eq!(rgba(&t, 150, 50), [200, 100, 50, 255]);
    let mut r = open("klasy.tif");
    let p = r.default_paint().unwrap();
    assert_eq!(p["mode"], "palette");
    let t = r.tile(TILE, &Paint::read(&p)).unwrap().unwrap();
    assert_eq!(
        (rgba(&t, 10, 10), rgba(&t, 40, 10)),
        ([10, 20, 30, 255], [200, 0, 0, 255])
    );
}

#[test]
fn terrain_matches_gdaldem() {
    for (op, mid, corner) in [
        ("slope", 11.367_149, 5.288_018),
        ("aspect", 297.339_355, 267.611_877),
        ("tri", 0.984_964, 0.640_984),
        ("tpi", 0.002_983, -0.138_725),
        ("roughness", 1.083_656, 0.385_338),
    ] {
        let mut m = made(process::one(&mut open("teren.tif"), op, &json!({}), None).unwrap());
        close(cell(&mut m, 150.0, 100.0), mid, 1e-3);
        close(cell(&mut m, 0.0, 0.0), corner, 1e-3);
    }
    // Zapis wprost do pliku daje to samo co w pamięci.
    let out = std::env::temp_dir().join(format!("pikieta-spadki-{}.tif", std::process::id()));
    let path = out.to_str().unwrap();
    process::one(&mut open("teren.tif"), "slope", &json!({}), Some(path)).unwrap();
    close(
        cell(&mut Raster::open_path(path, None).unwrap(), 150.0, 100.0),
        11.367_149,
        1e-3,
    );
    std::fs::remove_file(out).unwrap();
}

#[test]
fn warp_matches_gdalwarp() {
    let a = json!({ "epsg": 2178, "cell": 2, "resampling": "bilinear" });
    let mut m = made(process::one(&mut open("teren.tif"), "warp", &a, None).unwrap());
    let i = m.info();
    assert_eq!(
        (&i["width"], &i["height"], &i["epsg"]),
        (&json!(305), &json!(208), &json!(2178))
    );
    close(m.extent()[0], 7_500_446.964_071, 1e-3);
    let s = m.stats(1).unwrap();
    close(s.min, 92.794_876, 1e-3);
    close(s.max, 122.910_225, 1e-3);
}

#[test]
fn contours_match_gdal() {
    let m = process::one(
        &mut open("teren.tif"),
        "contour",
        &json!({ "interval": 2.5 }),
        None,
    )
    .unwrap();
    assert_eq!(m.ext, "fgb");
    let out = std::env::temp_dir().join(format!("pikieta-warstwice-{}.fgb", std::process::id()));
    std::fs::write(&out, m.bytes).unwrap();
    let ds = terrio::open_vector(out.to_str().unwrap(), &Default::default()).unwrap();
    let l = &ds.layers[0];
    // ogrinfo: 57 linii od 95 do 122,5 m.
    assert_eq!(l.features.len(), 57);
    std::fs::remove_file(out).unwrap();
    let e = process::one(
        &mut open("teren.tif"),
        "contour",
        &json!({ "interval": 0.0001 }),
        None,
    )
    .unwrap_err();
    assert!(e.contains("5000"), "{e}");
}

#[test]
fn clip_keeps_cells_in_place() {
    let bbox = json!({ "epsg": 2180, "bbox": [637_101.0, 486_701.0, 637_199.0, 486_799.0] });
    let mut m = made(process::one(&mut open("teren.tif"), "clip", &bbox, None).unwrap());
    let e = m.extent();
    assert_eq!([e[0], e[3]], [637_100.0, 486_800.0]);
    close(
        cell(&mut m, 10.0, 10.0),
        cell(&mut open("teren.tif"), 60.0, 110.0),
        0.0,
    );
    let tri = json!({ "epsg": 2180, "polygon": { "type": "Polygon", "coordinates":
        [[[637_100, 486_700], [637_200, 486_700], [637_100, 486_800], [637_100, 486_700]]] } });
    let mut m = made(process::one(&mut open("teren.tif"), "clip", &tri, None).unwrap());
    close(
        cell(&mut m, 5.0, 40.0),
        cell(&mut open("teren.tif"), 55.0, 140.0),
        0.0,
    );
    assert!(cell(&mut m, 45.0, 5.0).is_nan());
    let away = json!({ "epsg": 2180, "bbox": [0, 0, 10, 10] });
    assert!(process::one(&mut open("teren.tif"), "clip", &away, None)
        .unwrap_err()
        .contains("poza"));
}

#[test]
fn calculator_and_mosaic() {
    let run = |list: &mut [&mut Raster], op: &str, a: Value| process::many(list, op, &a, None);
    let mut m = made(
        run(
            &mut [&mut open("teren.tif"), &mut open("teren.tif")],
            "calc",
            json!({ "expr": "A + B * 2" }),
        )
        .unwrap(),
    );
    close(
        cell(&mut m, 150.0, 100.0),
        3.0 * cell(&mut open("teren.tif"), 150.0, 100.0),
        1e-3,
    );
    assert!(
        cell(&mut m, 50.0, 25.0).is_nan(),
        "brak danych zostaje brakiem"
    );
    assert!(run(
        &mut [&mut open("teren.tif")],
        "calc",
        json!({ "expr": "__import__('os')" })
    )
    .is_err());
    // Potęga jak w kalkulatorze pól.
    let mut m = made(
        run(
            &mut [&mut open("teren.tif")],
            "calc",
            json!({ "expr": "A^2" }),
        )
        .unwrap(),
    );
    let h = cell(&mut open("teren.tif"), 150.0, 100.0);
    close(cell(&mut m, 150.0, 100.0), h * h, 1e-1);
    let e = run(
        &mut [&mut open("teren.tif")],
        "calc",
        json!({ "expr": "A - B" }),
    )
    .err();
    assert_eq!(
        e.as_deref(),
        Some("W wyrażeniu jest B, a wybrane rastry to: A.")
    );
    // Dwie połówki złożone z powrotem.
    let half = |b: [i32; 4]| {
        let a = json!({ "epsg": 2180, "bbox": b });
        made(process::one(&mut open("teren.tif"), "clip", &a, None).unwrap())
    };
    let (mut a, mut b) = (
        half([637_000, 486_600, 637_300, 487_000]),
        half([637_300, 486_600, 637_600, 487_000]),
    );
    let mut m = made(run(&mut [&mut a, &mut b], "mosaic", json!({})).unwrap());
    assert_eq!(m.info()["width"], 300);
    for (c, r) in [(10.0, 10.0), (250.0, 150.0)] {
        close(cell(&mut m, c, r), cell(&mut open("teren.tif"), c, r), 0.0);
    }
}

/// Plik czytany kawałkami: tyle samo pikseli, a pobrana tylko część pliku.
#[test]
fn reads_only_needed_ranges() {
    let bytes = std::fs::read(data("teren.tif")).unwrap();
    let file = SparseFile::with_block_size(bytes.len() as u64, 1024);
    fn feed<T>(file: &SparseFile, bytes: &[u8], mut f: impl FnMut() -> Result<T, String>) -> T {
        for _ in 0..100 {
            let r = f();
            let m = file.missing();
            if m.is_empty() {
                return r.unwrap();
            }
            for (o, n) in m {
                file.insert(o, &bytes[o as usize..(o + n) as usize]);
            }
        }
        panic!("bez końca");
    }
    let mut r = feed(&file, &bytes, || {
        Raster::open_sparse(file.clone(), "a.tif", None)
    });
    let small = Tile {
        bbox: [637_200.0, 486_700.0, 637_220.0, 486_720.0],
        width: 10,
        height: 10,
        epsg: 2180,
    };
    let p = Paint::read(&json!({ "range": [[90, 125]] }));
    let t = feed(&file, &bytes, || r.tile(small, &p));
    assert_eq!(t, open("teren.tif").tile(small, &p).unwrap());
    let got = file.fetched().0;
    assert!(
        got < bytes.len() as u64 * 2 / 3,
        "pobrano {got} z {}",
        bytes.len()
    );
}

#[test]
fn point_cloud_preview_and_terrain() {
    let mut c = Cloud::open_path(&data("chmura.las"), Some(2180)).unwrap();
    let i = c.info();
    assert_eq!(
        (&i["count"], &i["assumed"], &i["rgb"]),
        (&json!(3700), &json!(true), &json!(true))
    );
    assert_eq!(i["classes"], json!([[2, 3600], [6, 100]]));
    let t = Tile {
        epsg: 2180,
        bbox: [637_000.0, 487_000.0, 637_060.0, 487_060.0],
        width: 60,
        height: 60,
    };
    let at = |v: &[u8], c: usize, r: usize| -> [u8; 4] {
        v[(r * 60 + c) * 4..][..4].try_into().unwrap()
    };
    let v = c
        .tile(t, &json!({ "by": "rgb", "size": 1 }))
        .unwrap()
        .unwrap();
    // Dach zasłania grunt; wiersze od północy.
    assert_eq!(
        (at(&v, 25, 34), at(&v, 5, 5)),
        ([255, 0, 0, 255], [90, 60, 30, 255])
    );
    let v = c
        .tile(t, &json!({ "by": "rgb", "size": 1, "classes": [2] }))
        .unwrap()
        .unwrap();
    assert_eq!(at(&v, 25, 34), [90, 60, 30, 255]);
    // Teren z klasy „grunt”: płaszczyzna H = 100 + 0,1·x także pod dachem.
    for method in ["tin", "mean"] {
        let mut m = made(
            process::from_cloud(
                &mut c,
                &json!({ "cell": 1, "classes": [2], "method": method }),
                None,
            )
            .unwrap(),
        );
        close(cell(&mut m, 25.0, 30.0), 102.55, 0.02);
    }
    let mut m =
        made(process::from_cloud(&mut c, &json!({ "cell": 1, "method": "max" }), None).unwrap());
    close(cell(&mut m, 25.0, 34.0), 110.0, 1e-3);
    assert!(
        process::from_cloud(&mut c, &json!({ "cell": 0.0001 }), None)
            .unwrap_err()
            .contains("za dużo")
    );
}

#[test]
fn damaged_files_are_refused() {
    let tif = std::fs::read(data("teren.tif")).unwrap();
    let las = std::fs::read(data("chmura.las")).unwrap();
    for cut in [0, 3, 40, 200, 1000] {
        assert!(Raster::open_bytes(tif[..cut].to_vec(), "x.tif", None).is_err());
        let _ = Cloud::open_bytes(las[..cut].to_vec(), "x.las", None);
    }
    // Przekłamane bajty mogą dać błąd albo zły obraz, ale nie awarię.
    let p = Paint::default();
    for k in 0..200 {
        let mut b = tif.clone();
        let n = b.len();
        b[(k * 7919) % n] ^= 0xff;
        b[(k * 104_729) % 600] ^= 0x55;
        if let Ok(mut r) = Raster::open_bytes(b, "x.tif", Some(2180)) {
            let _ = r.tile(TILE, &p);
            let _ = r.stats(1);
        }
    }
}

#[test]
fn cloud_points_for_3d_view() {
    let mut c = Cloud::open_path(&data("chmura.las"), Some(2180)).unwrap();
    let e = c.extent();
    let (xyz, rgb) = c.points(2180, e, 1_000_000, &json!({})).unwrap();
    assert_eq!((xyz.len(), rgb.len()), (3700 * 3, 3700 * 3));
    let h: Vec<f64> = xyz.chunks(3).map(|p| p[2]).collect();
    assert!(h.iter().all(|h| (90.0..200.0).contains(h)));
    let half = [e[0], e[1], (e[0] + e[2]) / 2.0, e[3]];
    let (xyz, _) = c
        .points(2180, half, 500, &json!({ "classes": [2] }))
        .unwrap();
    assert_eq!(xyz.len(), 1500);
    assert!(xyz.chunks(3).all(|p| p[0] <= half[2]));
    let away = [0.0, 0.0, 1.0, 1.0];
    assert!(c.points(2180, away, 10, &json!({})).unwrap().0.is_empty());
}
