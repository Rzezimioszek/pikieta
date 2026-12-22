use super::*;
use serde_json::json;

const EGIB: &str = include_str!("../../pikieta-gml/tests/data/egib-przyklad.gml");

fn data(name: &str) -> String {
    format!(
        "{}/../pikieta-data/tests/data/pliki/{name}",
        env!("CARGO_MANIFEST_DIR")
    )
}

fn json_of(r: Reply) -> Value {
    match r {
        Reply::Json(s) => serde_json::from_str(&s).unwrap(),
        Reply::Bytes(b) => panic!("bajty: {}", b.len()),
    }
}

fn nums_of(r: Reply) -> Vec<u32> {
    match r {
        Reply::Bytes(b) => b
            .chunks(4)
            .map(|c| u32::from_le_bytes(c.try_into().unwrap()))
            .collect(),
        Reply::Json(s) => panic!("{s}"),
    }
}

fn file_of(r: Reply) -> (Vec<u8>, Value) {
    let Reply::Bytes(b) = r else { panic!("json") };
    let n = u32::from_le_bytes(b[..4].try_into().unwrap()) as usize;
    (
        b[4 + n..].to_vec(),
        serde_json::from_slice(&b[4..4 + n]).unwrap(),
    )
}

/// Te same polecenia na GML i na warstwie z tabelą.
#[test]
fn every_command_works_for_every_driver() {
    let e = Engine::default();
    let gml = e.open_text(EGIB).unwrap();
    let table = e
        .open_path(
            &data("obiekty.gpkg"),
            &json!({ "only": ["obiekty"] }),
            &Job::NONE,
        )
        .unwrap();
    for (doc, class, key, n) in [
        (&gml, "EGB_DzialkaEwidencyjna", "numerKW", 2),
        (&table, "obiekty", "numer", 3),
    ] {
        let call = |op: &str, a: Value| e.call(doc, op, &a, &Job::NONE).unwrap();
        let index = json_of(call("index", json!({})));
        assert!(index["classes"].as_array().unwrap().contains(&json!(class)));
        let Reply::Bytes(b) = call("render", json!({ "epsg": 2178 })) else {
            panic!()
        };
        assert_eq!(
            u32::from_le_bytes(b[..4].try_into().unwrap()) as usize,
            index["cls"].as_array().unwrap().len()
        );
        let fields = json_of(call("fields", json!({ "class": class })));
        let k = fields["keys"]
            .as_array()
            .unwrap()
            .iter()
            .position(|x| x == key)
            .unwrap();
        assert_eq!(fields["editable"][k], true);
        let rows = nums_of(call("rows", json!({ "class": class, "sort": key })));
        assert_eq!(rows.len(), n);
        let cells = json_of(call("cells", json!({ "list": rows })));
        let first = &cells[0];
        let (i, id) = (first[0].clone(), first[2].clone());
        assert_eq!(first[3], 3);
        assert_eq!(
            json_of(call("find", json!({ "ids": [id, "nie-ma"] }))),
            json!([i, null])
        );
        let old = first[4][k].as_str().unwrap().to_string();
        call(
            "set",
            json!({ "feature": i, "key": key, "value": "zmiana" }),
        );
        let cells = json_of(call("cells", json!({ "list": [i] })));
        assert_eq!(cells[0][4][k], "zmiana");
        assert_eq!(
            nums_of(call("rows", json!({ "class": class, "search": "ZMIANA" }))).len(),
            1
        );
        call("set", json!({ "feature": i, "key": key, "value": old }));
        let g = json_of(call("geometry", json!({ "feature": i, "epsg": 2178 })));
        call(
            "setGeometry",
            json!({ "feature": i, "epsg": 2178, "geojson": g.to_string() }),
        );
        let copy = json_of(call("feature", json!({ "feature": i, "op": "copy" })));
        assert_eq!(
            nums_of(call("rows", json!({ "class": class }))).len(),
            n + 1
        );
        call("feature", json!({ "feature": copy, "op": "delete" }));
        assert_eq!(nums_of(call("rows", json!({ "class": class }))).len(), n);
        let q = json_of(call(
            "quality",
            json!({ "epsg": 2178, "hidden": [], "tolerance": 0.01 }),
        ));
        assert!(q["checked"].as_u64().unwrap() >= 2);
        call(
            "neighbours",
            json!({ "epsg": 2178, "selected": [i], "tolerance": 0.01 }),
        );
        call("texts", json!({ "epsg": 2178 }));
        call("issues", json!({}));
        for f in [
            "gml", "dxf", "geojson", "kml", "gpx", "csv", "shp", "fgb", "parquet", "gpkg",
        ] {
            let a = json!({ "format": f, "epsg": 2178, "hidden": [], "name": "warstwa", "textHeight": 1.0 });
            let (bytes, notes) = file_of(call("export", a));
            assert!(bytes.len() > 100, "{f}");
            assert!(notes.is_array());
        }
    }
    e.close(&gml);
    assert!(e.call(&gml, "index", &json!({}), &Job::NONE).is_err());
}

/// Każde polecenie z listy jest znane sterownikom (brak argumentu to inny błąd niż brak polecenia).
#[test]
fn command_list_is_complete() {
    let e = Engine::default();
    let gml = e.open_text(EGIB).unwrap();
    let table = e
        .open_path(&data("obiekty.fgb"), &json!({}), &Job::NONE)
        .unwrap();
    for c in COMMANDS {
        for d in [&gml, &table] {
            if let Err(m) = e.call(d, c.name, &json!({}), &Job::NONE) {
                assert!(!m.contains("nieznane polecenie"), "{}: {m}", c.name);
            }
        }
    }
    assert!(e
        .call(&gml, "nie-ma", &json!({}), &Job::NONE)
        .unwrap_err()
        .contains("nieznane"));
}

#[test]
fn gml_saves_through_temporary_file() {
    let dir = std::env::temp_dir().join(format!("pikieta-engine-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("w.gml");
    std::fs::write(&path, EGIB).unwrap();
    let p = path.display().to_string();
    let e = Engine::default();
    let d = e.open_path(&p, &json!({}), &Job::NONE).unwrap();
    e.call(&d, "save", &json!({ "path": p }), &Job::NONE)
        .unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), EGIB);
    assert_eq!(
        std::fs::read_dir(&dir).unwrap().count(),
        1,
        "bez plików tymczasowych"
    );
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn cancelled_open_reports_it() {
    let e = Engine::default();
    let stop = AtomicBool::new(true);
    let job = Job {
        progress: &|_, _, _| {},
        cancelled: &stop,
    };
    let r = e.open_path(&data("obiekty.gpkg"), &json!({ "only": ["obiekty"] }), &job);
    assert_eq!(r.unwrap_err(), "Przerwano.");
}

/// GML w UTM (oś wschód–północ) i mapa poza Polską: to samo miejsce, a po zmianie kolejność osi pliku zostaje.
#[test]
fn foreign_gml_keeps_axis_order() {
    let text = r#"<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2"><gml:featureMember><Haus gml:id="a"><g><gml:Point gml:id="p" srsName="urn:ogc:def:crs:EPSG::25832"><gml:pos>500100.5 5600200.25</gml:pos></gml:Point></g></Haus></gml:featureMember></gml:FeatureCollection>"#;
    let e = Engine::default();
    let d = e.open_text(text).unwrap();
    let at = |epsg: u32| {
        let r = e.call(
            &d,
            "geometry",
            &json!({ "feature": 0, "epsg": epsg }),
            &Job::NONE,
        );
        let g = json_of(r.unwrap());
        [
            g["coordinates"][0].as_f64().unwrap(),
            g["coordinates"][1].as_f64().unwrap(),
        ]
    };
    assert_eq!(at(25832), [500100.5, 5600200.25]);
    let m = at(3857);
    // Wynik programu cs2cs (PROJ).
    assert!(
        (m[0] - 1_002_033.34).abs() < 0.02 && (m[1] - 6_542_730.73).abs() < 0.02,
        "{m:?}"
    );
    let g = json!({ "type": "Point", "coordinates": [500200.0, 5600300.0] }).to_string();
    e.call(
        &d,
        "setGeometry",
        &json!({ "feature": 0, "epsg": 25832, "geojson": g }),
        &Job::NONE,
    )
    .unwrap();
    let a = json!({ "format": "gml", "epsg": 0, "hidden": [], "name": "w" });
    let (xml, _) = file_of(e.call(&d, "export", &a, &Job::NONE).unwrap());
    let xml = String::from_utf8(xml).unwrap();
    assert!(
        xml.contains(">500200.00 5600300.00<") || xml.contains(">500200 5600300<"),
        "{xml}"
    );
    assert_eq!(at(25832), [500200.0, 5600300.0]);
    let r = e.call(&d, "render", &json!({ "epsg": 999_999 }), &Job::NONE);
    assert!(r.unwrap_err().contains("999999"));
}
