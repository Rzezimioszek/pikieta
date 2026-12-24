//! Odczyt DWG: rysunek zapisany biblioteką acadrust i (test pominięty) pliki z `test_formaty`.
#![cfg(feature = "dwg")]

use acadrust::entities::{EntityType, Face3D, Line, LwPolyline, Point, Text};
use acadrust::tables::Layer;
use acadrust::types::{DxfVersion, Vector2, Vector3};
use acadrust::{CadDocument, DwgWriter};
use pikieta_io::dwg_read;
use pikieta_io::dxf_read::Geom;

fn on(layer: &str, mut e: EntityType) -> EntityType {
    e.common_mut().layer = layer.into();
    e
}

fn drawing() -> Vec<u8> {
    let mut doc = CadDocument::with_version(DxfVersion::AC1032);
    for l in ["granice", "budynki", "teren", "pikiety", "opisy"] {
        doc.layers.add(Layer::new(l)).unwrap();
    }
    let v = |x, y, z| Vector3::new(7_500_000.0 + x, 5_600_000.0 + y, z);
    let add = |doc: &mut CadDocument, e| doc.add_entity(e).unwrap();
    add(
        &mut doc,
        on(
            "granice",
            EntityType::Line(Line::from_points(v(0.0, 0.0, 0.0), v(10.0, 0.0, 0.0))),
        ),
    );
    let mut lw = LwPolyline::from_points(vec![
        Vector2::new(7_500_000.0, 5_600_000.0),
        Vector2::new(7_500_010.0, 5_600_000.0),
        Vector2::new(7_500_010.0, 5_600_010.0),
    ]);
    lw.is_closed = true;
    add(&mut doc, on("budynki", EntityType::LwPolyline(lw)));
    add(
        &mut doc,
        on(
            "teren",
            EntityType::Face3D(Face3D::new(
                v(0.0, 0.0, 101.0),
                v(5.0, 0.0, 102.0),
                v(5.0, 5.0, 103.0),
                v(5.0, 5.0, 103.0),
            )),
        ),
    );
    let mut p = Point::new();
    p.location = v(1.0, 2.0, 150.25);
    add(&mut doc, on("pikiety", EntityType::Point(p)));
    let mut t = Text::new();
    t.value = "Dz. 12/3".into();
    t.insertion_point = v(3.0, 3.0, 0.0);
    add(&mut doc, on("opisy", EntityType::Text(t)));
    DwgWriter::write_to_vec(&doc).unwrap()
}

#[test]
fn reads_basic_entities() {
    let (list, rep) = dwg_read::read(drawing()).unwrap();
    let kinds: Vec<&str> = list.iter().map(|e| e.kind).collect();
    assert_eq!(kinds, ["LINE", "LWPOLYLINE", "3DFACE", "POINT", "TEXT"]);
    assert_eq!(list[0].layer, "granice");
    assert!(matches!(&list[1].geom, Geom::Polygon(p) if p.len() == 3));
    assert!(matches!(&list[2].geom, Geom::Polygon(p) if p.len() == 3 && p[2][2] == 103.0));
    assert_eq!(
        list[3].geom,
        Geom::Point([7_500_001.0, 5_600_002.0, 150.25])
    );
    assert_eq!(list[4].text, "Dz. 12/3");
    assert_eq!(rep.layers, 5);
    assert_eq!(rep.epsg_guess, Some(2178));
}

#[test]
fn rejects_other_files() {
    assert!(dwg_read::read(b"not a drawing".to_vec()).is_err());
    assert!(dwg_read::read(b"AC1032 broken".to_vec()).is_err());
}

/// Pliki użytkownika z `test_formaty` (nie ma ich w repozytorium):
/// `cargo test -p pikieta-io --features dwg-solids --release --test dwg -- --ignored --nocapture`.
#[test]
#[ignore]
fn real_files() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../test_formaty");
    for f in [
        "BUDYNKI3D.dwg",
        "MDCP_numeryczny_model_terenu_(3D).dwg",
        "NMT_AMST_TIN.dwg",
        "20230630_MODEL_LOD300.dwg",
    ] {
        let t = std::time::Instant::now();
        let (list, rep) = match dwg_read::read(std::fs::read(format!("{dir}/{f}")).unwrap()) {
            Ok(r) => r,
            Err(e) => {
                println!("{f}: {e}");
                continue;
            }
        };
        let faces: usize = list
            .iter()
            .map(|e| {
                if let Geom::Faces(f) = &e.geom {
                    f.len()
                } else {
                    0
                }
            })
            .sum();
        println!(
            "{f}: {} obiektów, {faces} trójkątów brył, {:?}, pominięte {:?}, układ {:?}, {:.1} s",
            list.len(),
            rep.read,
            rep.skipped,
            rep.epsg_guess,
            t.elapsed().as_secs_f64()
        );
    }
}
