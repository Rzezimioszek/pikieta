//! Zapis do MBTiles i odczyt archiwów kafli.
use pikieta_grid::mbtiles::{save_mbtiles, Options, Source};
use pikieta_grid::paint::Paint;
use pikieta_grid::raster::VECTOR_TILES;
use pikieta_grid::{Raster, Tile};

fn data(name: &str) -> String {
    format!("{}/tests/data/{name}", env!("CARGO_MANIFEST_DIR"))
}

fn save(r: &mut Raster, jpeg: bool, zoom: Option<u8>) -> pikieta_grid::process::Made {
    let paint = Paint::read(&r.default_paint().unwrap());
    let cell = r.cell();
    let s = Source {
        extent: r.extent(),
        crs: r.crs().clone(),
        cell: cell[0].min(cell[1]),
        draw: &mut |t| r.tile(t, &paint),
    };
    let o = Options {
        name: "Próba".into(),
        zoom,
        jpeg,
        quality: 90,
    };
    save_mbtiles(s, &o, None).unwrap()
}

#[test]
fn saved_map_opens_in_the_same_place_with_the_same_colours() {
    for jpeg in [false, true] {
        let mut r = Raster::open_path(&data("zdjecie.tif"), None).unwrap();
        let made = save(&mut r, jpeg, Some(16));
        if let Ok(dir) = std::env::var("MBTILES_DIR") {
            std::fs::write(format!("{dir}/{jpeg}.mbtiles"), &made.bytes).unwrap();
        }
        let mut m = Raster::open_bytes(made.bytes, "mapa.mbtiles", None).unwrap();
        assert_eq!(m.epsg(), Some(3857));
        let (e, epsg) = (r.extent(), r.epsg().unwrap());
        let paint = Paint::read(&r.default_paint().unwrap());
        // Środkowa część obrazu w układzie źródła: obie mapy narysowane tak samo.
        let (w, h) = (e[2] - e[0], e[3] - e[1]);
        let t = Tile {
            epsg,
            bbox: [
                e[0] + w / 4.0,
                e[1] + h / 4.0,
                e[2] - w / 4.0,
                e[3] - h / 4.0,
            ],
            width: 64,
            height: 64,
        };
        let a = r.tile(t, &paint).unwrap().unwrap();
        let p = Paint::read(&m.default_paint().unwrap());
        let b = m.tile(t, &p).unwrap().unwrap();
        // Brzeg przezroczystości zależy od siatki kafli, więc liczą się piksele kryjące w obu.
        let (mut sum, mut n) = (0u32, 0u32);
        for (a, b) in a.as_chunks::<4>().0.iter().zip(b.as_chunks::<4>().0) {
            if a[3] == 255 && b[3] == 255 && b[..3] != [255; 3] {
                sum += (0..3).map(|k| u32::from(a[k].abs_diff(b[k]))).sum::<u32>();
                n += 3;
            }
        }
        assert!(n > 2000, "{n}");
        let mean = f64::from(sum) / f64::from(n);
        assert!(mean < 6.0, "jpeg {jpeg}: średnia różnica {mean}");
    }
}

#[test]
fn too_detailed_level_is_refused_before_work() {
    let mut r = Raster::open_path(&data("teren.tif"), None).unwrap();
    let made = save(&mut r, false, Some(12));
    assert!(made.notes[0].contains("12"), "{:?}", made.notes);
    let s = Source {
        extent: [0.0, 0.0, 700_000.0, 700_000.0],
        crs: terrio::crs::SpatialRef::from_epsg(2180).unwrap(),
        cell: 1.0,
        draw: &mut |_| panic!("nie powinno się zacząć"),
    };
    let o = Options {
        name: String::new(),
        zoom: Some(22),
        jpeg: true,
        quality: 80,
    };
    assert!(save_mbtiles(s, &o, None)
        .unwrap_err()
        .contains("niższy poziom"));
}

#[test]
fn vector_archive_is_told_apart() {
    use terrio::{Feature, Geometry, Layer};
    let mut l = Layer::new("a").with_epsg(3857);
    l.push(Feature {
        fid: 1,
        geometry: Some(Geometry::Point(terrio::vector::Coord::xy(0.0, 0.0))),
        attributes: vec![],
    });
    for name in ["a.mbtiles", "a.pmtiles"] {
        let b =
            terrio::memory::write_vector_bytes(std::slice::from_ref(&l), name, &Default::default())
                .unwrap();
        let e = Raster::open_bytes(b, name, None).err();
        assert_eq!(e.as_deref(), Some(VECTOR_TILES), "{name}");
    }
}
