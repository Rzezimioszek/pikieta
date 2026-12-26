//! GeoTIFF z trzema kompletami tablic JPEG w jednym znaczniku, jak ortofotomapy z Geoportalu.

use jpeg_encoder::{ColorType, Encoder, SamplingFactor};
use pikieta_grid::evr_write::save_evr;
use pikieta_grid::paint::Paint;
use pikieta_grid::{Evr, Raster, SparseFile, Tile};

const SIDE: usize = 128;

/// Obraz rozdzielony na tablice i kafel bez nich.
fn split() -> (Vec<u8>, Vec<u8>) {
    let rgb = [200u8, 90, 30].repeat(SIDE * SIDE);
    let mut b = Vec::new();
    let mut e = Encoder::new(&mut b, 90);
    e.set_sampling_factor(SamplingFactor::F_2_2);
    e.encode(&rgb, SIDE as u16, SIDE as u16, ColorType::Rgb)
        .unwrap();
    let (mut tables, mut tile) = (vec![0xff, 0xd8], vec![0xff, 0xd8]);
    let mut at = 2;
    loop {
        let n = 2 + usize::from(u16::from_be_bytes([b[at + 2], b[at + 3]]));
        match b[at + 1] {
            0xdb | 0xc4 => tables.extend(&b[at..at + n]),
            0xda => {
                tile.extend(&b[at..]);
                break;
            }
            _ => tile.extend(&b[at..at + n]),
        }
        at += n;
    }
    tables.extend([0xff, 0xd9]);
    (tables, tile)
}

/// `sets`: ile kompletów tablic trafia do znacznika.
fn tif(sets: usize, little: bool, big: bool) -> Vec<u8> {
    let (tables, tile) = split();
    let tables = tables.repeat(sets);
    let n2 = |v: u16| {
        if little {
            v.to_le_bytes()
        } else {
            v.to_be_bytes()
        }
    };
    let word = |v: u64| match (big, little) {
        (true, true) => v.to_le_bytes().to_vec(),
        (true, false) => v.to_be_bytes().to_vec(),
        (false, true) => (v as u32).to_le_bytes().to_vec(),
        (false, false) => (v as u32).to_be_bytes().to_vec(),
    };
    let shorts = |v: &[u16]| v.iter().flat_map(|x| n2(*x)).collect::<Vec<u8>>();
    let reals = |v: &[f64]| {
        v.iter()
            .flat_map(|x| {
                if little {
                    x.to_le_bytes()
                } else {
                    x.to_be_bytes()
                }
            })
            .collect::<Vec<u8>>()
    };
    let mut out = if little {
        b"II".to_vec()
    } else {
        b"MM".to_vec()
    };
    if big {
        out.extend(shorts(&[43, 8, 0]));
    } else {
        out.extend(n2(42));
    }
    let start = out.len();
    out.extend(word(0));
    let tile_at = out.len() as u64;
    out.extend(&tile);
    let s = SIDE as u16;
    let list: Vec<(u16, u16, usize, Vec<u8>)> = vec![
        (256, 3, 1, shorts(&[s])),
        (257, 3, 1, shorts(&[s])),
        (258, 3, 3, shorts(&[8, 8, 8])),
        (259, 3, 1, shorts(&[7])),
        (262, 3, 1, shorts(&[6])),
        (277, 3, 1, shorts(&[3])),
        (284, 3, 1, shorts(&[1])),
        (322, 3, 1, shorts(&[s])),
        (323, 3, 1, shorts(&[s])),
        (324, if big { 16 } else { 4 }, 1, word(tile_at)),
        (325, if big { 16 } else { 4 }, 1, word(tile.len() as u64)),
        (347, 7, tables.len(), tables),
        (530, 3, 2, shorts(&[2, 2])),
        (33550, 12, 3, reals(&[0.25, 0.25, 0.0])),
        (
            33922,
            12,
            6,
            reals(&[0.0, 0.0, 0.0, 500000.0, 300000.0, 0.0]),
        ),
        (
            34735,
            3,
            12,
            shorts(&[1, 1, 0, 2, 1024, 0, 1, 1, 3072, 0, 1, 2180]),
        ),
    ];
    let size = if big { 8 } else { 4 };
    let mut ifd = if big {
        word(list.len() as u64)
    } else {
        n2(list.len() as u16).to_vec()
    };
    for (tag, kind, count, mut v) in list {
        ifd.extend(n2(tag));
        ifd.extend(n2(kind));
        ifd.extend(word(count as u64));
        if v.len() > size {
            let at = out.len() as u64;
            out.extend(v);
            v = word(at);
        }
        v.resize(size, 0);
        ifd.extend(v);
    }
    ifd.extend(word(0));
    let at = word(out.len() as u64);
    out[start..start + size].copy_from_slice(&at);
    out.extend(ifd);
    out
}

fn check(mut r: Raster) {
    let t = || Tile {
        epsg: 2180,
        bbox: [500000.0, 299968.0, 500032.0, 300000.0],
        width: SIDE,
        height: SIDE,
    };
    let p = Paint::read(&r.default_paint().unwrap());
    let same = |px: Vec<u8>| {
        let c = &px[(64 * SIDE + 64) * 4..][..4];
        let ok = c.iter().zip([200u8, 90, 30, 255]);
        assert!(ok.into_iter().all(|(a, b)| a.abs_diff(b) < 8), "{c:?}");
    };
    same(r.tile(t(), &p).unwrap().unwrap());
    let evr = save_evr(&mut r, &p, "proba", 1, None).unwrap();
    let mut e = Evr::open_bytes(evr.bytes, Some(2180)).unwrap();
    same(e.tile(t()).unwrap().unwrap());
}

#[test]
fn repeated_jpeg_tables() {
    for sets in [1, 3] {
        for (little, big) in [(true, false), (false, false), (true, true), (false, true)] {
            check(Raster::open_bytes(tif(sets, little, big), "a.tif", None).unwrap());
        }
    }
}

#[test]
fn repeated_jpeg_tables_on_disk_and_in_pieces() {
    let b = tif(3, true, false);
    let path = std::env::temp_dir().join(format!("pikieta-tablice-{}.tif", std::process::id()));
    std::fs::write(&path, &b).unwrap();
    check(Raster::open_path(path.to_str().unwrap(), None).unwrap());
    // Plik użytkownika zostaje nietknięty.
    assert_eq!(std::fs::read(&path).unwrap(), b);
    std::fs::remove_file(&path).unwrap();

    let f = SparseFile::with_block_size(b.len() as u64, 256);
    let r = loop {
        match Raster::open_sparse(f.clone(), "a.tif", None) {
            Ok(r) => break r,
            Err(e) => {
                let list = f.missing();
                assert!(!list.is_empty(), "{e}");
                for (at, n) in list {
                    f.insert(at, &b[at as usize..(at + n) as usize]);
                }
            }
        }
    };
    // Reszta pliku, bez nagłówka, w którym jest poprawka.
    let _ = pikieta_grid::fetch_all(&f);
    for (at, n) in f.missing() {
        f.insert(at, &b[at as usize..(at + n) as usize]);
    }
    pikieta_grid::tables::fix_sparse(&f).unwrap();
    check(r);
}
