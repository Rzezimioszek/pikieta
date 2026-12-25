//! Ortofotomapa EWMAPY (EVR) zbudowana w teście: dwa poziomy, kafel z obrazem, pusty (biały) i z tłem.

use pikieta_grid::evr_write::save_evr;
use pikieta_grid::paint::Paint;
use pikieta_grid::{Evr, Raster, Tile};
use serde_json::json;

const RED: &[u8] = include_bytes!("data/evr-czerwony.jpg");
const WHITE: &[u8] = include_bytes!("data/evr-bialy.jpg");
/// Lewa połowa czarna (tło mozaiki), prawa zielona.
const HALF: &[u8] = include_bytes!("data/evr-polowa.jpg");

/// Poziom: nagłówek, tabela przesunięć i kafle; `next` to położenie następnego poziomu (0: ostatni).
fn level(at: usize, w: u32, h: u32, tiles: &[&[u8]], next: bool) -> Vec<u8> {
    let table = at + 22;
    let start = table + 4 * (tiles.len() + 1);
    let size: usize = tiles.iter().map(|t| t.len()).sum();
    let end = if next { start + size } else { 0 };
    let mut out = 22u16.to_le_bytes().to_vec();
    for v in [w, h, table as u32, start as u32, end as u32] {
        out.extend(v.to_le_bytes());
    }
    let mut o = 0u32;
    out.extend(o.to_le_bytes());
    for t in tiles {
        o += t.len() as u32;
        out.extend(o.to_le_bytes());
    }
    for t in tiles {
        out.extend(*t);
    }
    out
}

/// 384 × 128 px po 0,5 m od (7 500 000, 5 788 000): kafle czerwony, pusty, pusty, połowa; poziom 2: czerwony.
fn file() -> Vec<u8> {
    let mut b = vec![0u8; 0x3f8];
    b[..4].copy_from_slice(b"EWC2");
    b[0x80..0x84].copy_from_slice(&384u32.to_le_bytes());
    b[0x84..0x88].copy_from_slice(&256u32.to_le_bytes());
    for (k, v) in [7_500_000.0f64, 5_788_000.0, 7_500_192.0, 5_788_128.0]
        .iter()
        .enumerate()
    {
        b[0x8c + 8 * k..0x94 + 8 * k].copy_from_slice(&v.to_le_bytes());
    }
    b[0xe4..0xe8].copy_from_slice(&0x3f8u32.to_le_bytes());
    // 384 × 256: 3 × 2 kafle; drugi wiersz pusty poza ostatnim (połowa).
    let first = level(
        0x3f8,
        384,
        256,
        &[RED, WHITE, WHITE, WHITE, WHITE, HALF],
        true,
    );
    let at = 0x3f8 + first.len();
    b.extend(first);
    b.extend(level(at, 192, 128, &[RED, WHITE], false));
    b
}

fn px(v: &[u8], w: usize, c: usize, r: usize) -> [u8; 4] {
    v[(r * w + c) * 4..][..4].try_into().unwrap()
}

#[test]
fn reads_levels_tiles_and_transparency() {
    let mut e = Evr::open_bytes(file(), None).unwrap();
    let i = e.info();
    assert_eq!(
        (&i["width"], &i["height"], &i["epsg"]),
        (&json!(384), &json!(256), &json!(2178))
    );
    assert_eq!((&i["overviews"], &i["format"]), (&json!(1), &json!("EVR")));
    // Piksel 0,5 m: pełna rozdzielczość; górny lewy kafel czerwony, pusty przezroczysty.
    let t = Tile {
        epsg: 2178,
        bbox: [7_500_000.0, 5_788_000.0, 7_500_192.0, 5_788_128.0],
        width: 384,
        height: 256,
    };
    let v = e.tile(t).unwrap().unwrap();
    let red = px(&v, 384, 10, 10);
    assert!(red[0] > 180 && red[1] < 80 && red[3] == 255, "{red:?}");
    assert_eq!(px(&v, 384, 200, 10)[3], 0);
    // Kafel z tłem: czarna połowa przezroczysta, zielona widoczna.
    assert_eq!(px(&v, 384, 260, 200)[3], 0);
    let g = px(&v, 384, 380, 200);
    assert!(g[1] > 120 && g[3] == 255, "{g:?}");
    // Z daleka drugi poziom.
    let far = Tile {
        width: 48,
        height: 32,
        ..t
    };
    assert!(px(&e.tile(far).unwrap().unwrap(), 48, 2, 2)[0] > 180);
    // Poza zasięgiem nic.
    let out = Tile {
        bbox: [7_600_000.0, 5_788_000.0, 7_600_100.0, 5_788_100.0],
        ..t
    };
    assert!(e.tile(out).unwrap().is_none());
    // Wartości kanałów w punktach (wschód, północ).
    let r = e
        .values(
            1,
            &[[7_500_010.0, 5_788_120.0], [7_500_100.0, 5_788_120.0]],
            2178,
        )
        .unwrap();
    assert!(r[0] > 180.0 && r[1].is_nan(), "{r:?}");
    // Ten sam obraz na mapie w PL-1992.
    let b92 = Tile {
        epsg: 2180,
        bbox: [636_556.0, 486_244.0, 636_756.0, 486_444.0],
        width: 64,
        height: 64,
    };
    assert!(e.tile(b92).unwrap().is_some());
}

#[test]
fn refuses_other_files_and_damage() {
    assert!(Evr::open_bytes(b"GIF89a".repeat(100), None).is_err());
    let good = file();
    for cut in [10, 0x100, 0x400, good.len() - 100] {
        let r = Evr::open_bytes(good[..cut].to_vec(), None);
        if let Ok(mut e) = r {
            // Uszkodzenie wychodzi przy czytaniu kafli, bez paniki.
            let t = Tile {
                epsg: 2178,
                bbox: [7_500_000.0, 5_788_000.0, 7_500_192.0, 5_788_128.0],
                width: 384,
                height: 256,
            };
            let _ = e.tile(t);
        }
    }
    assert_eq!(
        pikieta_grid::evr::guess_epsg([7_461_269.0, 5_774_496.0, 7_462_836.0, 5_775_389.0]),
        Some(2178)
    );
    assert_eq!(
        pikieta_grid::evr::guess_epsg([560_000.0, 190_000.0, 600_000.0, 230_000.0]),
        Some(2180)
    );
    assert_eq!(pikieta_grid::evr::guess_epsg([1.0, 2.0, 3.0, 4.0]), None);
}

/// Prawdziwy plik z `test_formaty` (poza repozytorium): `cargo test -p pikieta-grid --test evr -- --ignored`.
#[test]
#[ignore]
fn real_file() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../test_formaty/a20.evr");
    let mut e = Evr::open_path(path, None).unwrap();
    let i = e.info();
    println!("{i}");
    assert_eq!(
        (&i["width"], &i["overviews"], &i["epsg"]),
        (&json!(62644), &json!(11), &json!(2178))
    );
    let ext = e.extent();
    let t0 = std::time::Instant::now();
    let mid = [(ext[0] + ext[2]) / 2.0, (ext[1] + ext[3]) / 2.0];
    for res in [5.0, 0.5, 0.025] {
        let h = 128.0 * res;
        let t = Tile {
            epsg: 2178,
            bbox: [mid[0] - h, mid[1] - h, mid[0] + h, mid[1] + h],
            width: 256,
            height: 256,
        };
        let v = e.tile(t).unwrap().unwrap();
        let seen = v.chunks(4).filter(|p| p[3] == 255).count();
        println!("res {res}: {seen} pikseli, {:?}", t0.elapsed());
        assert!(seen > 1000);
    }
}

/// Nagłówek z wielobokiem wycinającym: lewa połowa pierwszego kafla.
fn clipped() -> Vec<u8> {
    let ring = [
        [7_500_000.0f64, 5_788_000.0],
        [7_500_032.0, 5_788_000.0],
        [7_500_032.0, 5_788_128.0],
        [7_500_000.0, 5_788_128.0],
    ];
    let mut block = (ring.len() as u32).to_le_bytes().to_vec();
    block.extend(ring.iter().flatten().flat_map(|v| v.to_le_bytes()));
    let at = 0x3f8 + block.len();
    let mut b = file()[..0x3f8].to_vec();
    b[0xe4..0xe8].copy_from_slice(&(at as u32).to_le_bytes());
    b[0xf0..0xf4].copy_from_slice(&0x3f8u32.to_le_bytes());
    b.extend(block);
    b.extend(level(
        at,
        384,
        256,
        &[RED, WHITE, WHITE, WHITE, WHITE, HALF],
        false,
    ));
    b
}

const ALL: Tile = Tile {
    epsg: 2178,
    bbox: [7_500_000.0, 5_788_000.0, 7_500_192.0, 5_788_128.0],
    width: 384,
    height: 256,
};

#[test]
fn clip_polygon_hides_the_rest() {
    let mut e = Evr::open_bytes(clipped(), None).unwrap();
    let v = e.tile(ALL).unwrap().unwrap();
    assert_eq!(px(&v, 384, 60, 60)[3], 255);
    assert_eq!(px(&v, 384, 70, 60)[3], 0);
    assert_eq!(px(&v, 384, 380, 200)[3], 0);
}

/// EVR → GeoTIFF → EVR: ten sam obraz, układ, piramida i miejsca przezroczyste.
#[test]
fn converts_to_geotiff_and_back() {
    for source in [file(), clipped()] {
        let mut e = Evr::open_bytes(source, None).unwrap();
        let want = e.tile(ALL).unwrap().unwrap();
        let tif = e.save_tif(None).unwrap();
        assert_eq!(tif.ext, "tif");
        let mut r = Raster::open_bytes(tif.bytes, "x.tif", None).unwrap();
        let i = r.info();
        assert_eq!(
            (&i["width"], &i["epsg"]),
            (&json!(384), &json!(2178)),
            "{i}"
        );
        let style = Paint::read(&r.default_paint().unwrap());
        let got = r.tile(ALL, &style).unwrap().unwrap();
        same(&want, &got, 6);
        let evr = save_evr(&mut r, &style, "wynik", 1, None).unwrap();
        let mut back = Evr::open_bytes(evr.bytes, None).unwrap();
        let i = back.info();
        assert_eq!((&i["width"], &i["overviews"]), (&json!(384), &json!(4)));
        same(&want, &back.tile(ALL).unwrap().unwrap(), 25);
        let far = Tile {
            width: 24,
            height: 16,
            ..ALL
        };
        assert!(px(&back.tile(far).unwrap().unwrap(), 24, 1, 1)[0] > 180);
    }
}

/// Piksele różnią się najwyżej o `tol`, a przezroczystość tylko na krawędziach (kompresja JPEG).
fn same(a: &[u8], b: &[u8], tol: u8) {
    assert_eq!(a.len(), b.len());
    let (mut far, mut alpha) = (0, 0);
    for (p, q) in a.chunks(4).zip(b.chunks(4)) {
        if p[3] != q[3] {
            alpha += 1;
        } else if p[3] == 255 && (0..3).any(|k| p[k].abs_diff(q[k]) > tol) {
            far += 1;
        }
    }
    let n = a.len() / 4;
    assert!(alpha * 100 < n && far * 100 < n, "{alpha} {far} z {n}");
}

/// Prawdziwe pliki: każdy ma być widoczny z każdej odległości, a wynik zamiany czytelny.
#[test]
#[ignore]
fn real_files_far_and_converted() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../test_formaty");
    let tmp = std::env::temp_dir().join("pikieta-evr");
    std::fs::create_dir_all(&tmp).unwrap();
    for name in ["orto_1_1", "orto_1_2", "geoportal_1", "a20"] {
        let mut e = Evr::open_path(&format!("{dir}/{name}.evr"), None).unwrap();
        let x = e.extent();
        let side = (x[2] - x[0]).max(x[3] - x[1]);
        let see = |v: Option<Vec<u8>>| {
            v.map_or(0.0, |v| {
                v.chunks(4).filter(|p| p[3] == 255).count() as f64 / (v.len() / 4) as f64
            })
        };
        let whole = |px: usize| Tile {
            epsg: 2178,
            bbox: [x[0], x[3] - side, x[0] + side, x[3]],
            width: px,
            height: px,
        };
        for px in [2048, 512, 256, 64, 16, 4] {
            let t0 = std::time::Instant::now();
            print!(
                "{px}: {:.3} {:?}; ",
                see(e.tile(whole(px)).unwrap()),
                t0.elapsed()
            );
        }
        println!("{name}");
        let tif = tmp.join(format!("{name}.tif"));
        let t0 = std::time::Instant::now();
        e.save_tif(tif.to_str()).unwrap();
        println!(
            "  tif {:?} {} MB",
            t0.elapsed(),
            tif.metadata().unwrap().len() >> 20
        );
        let mut r = Raster::open_path(tif.to_str().unwrap(), None).unwrap();
        let p = Paint::read(&r.default_paint().unwrap());
        println!("  {} {:.3}", r.info(), see(r.tile(whole(512), &p).unwrap()));
        if name != "a20" {
            let evr = tmp.join(format!("{name}.evr"));
            let t0 = std::time::Instant::now();
            save_evr(&mut r, &p, name, 1, evr.to_str()).unwrap();
            println!(
                "  evr {:?} {} MB",
                t0.elapsed(),
                evr.metadata().unwrap().len() >> 20
            );
            let mut b = Evr::open_path(evr.to_str().unwrap(), None).unwrap();
            println!("  {:.3}", see(b.tile(whole(512)).unwrap()));
        }
    }
}
