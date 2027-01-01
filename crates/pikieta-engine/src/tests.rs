use super::*;
use crate::look::{HIDDEN, OTHER};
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
            "mbtiles", "pmtiles",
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

fn open(e: &Engine, name: &str, text: &str) -> String {
    let files = vec![(name.to_string(), text.as_bytes().to_vec())];
    e.open_files(files, &json!({ "epsg": 2178 }), &Job::NONE)
        .unwrap()
}

/// Kwadraty o boku `10·i` m z numerem, rodzajem i brakiem rodzaju w ostatnim.
fn squares() -> String {
    let f: Vec<String> = (1..=5)
        .map(|i| {
            let (x, y, s) = (7_500_000 + i * 1000, 5_788_000, i * 10);
            let kind = ["\"las\"", "\"łąka\"", "\"las\"", "\"woda\"", "null"][i - 1];
            format!(
                r#"{{"type":"Feature","properties":{{"nr":{i},"rodzaj":{kind}}},"geometry":{{"type":"Polygon","coordinates":[[[{x},{y}],[{},{y}],[{},{}],[{x},{}],[{x},{y}]]]}}}}"#,
                x + s, x + s, y + s, y + s
            )
        })
        .collect();
    format!(
        r#"{{"type":"FeatureCollection","crs":{{"type":"name","properties":{{"name":"urn:ogc:def:crs:EPSG::2178"}}}},"features":[{}]}}"#,
        f.join(",")
    )
}

#[test]
fn look_filters_classifies_and_labels() {
    let e = Engine::default();
    let d = open(&e, "kwadraty.geojson", &squares());
    let call = |op: &str, a: Value| e.call(&d, op, &a, &Job::NONE);
    let class = json_of(call("index", json!({})).unwrap())["classes"][0].clone();
    let set = |v: Value| {
        let mut looks = serde_json::Map::new();
        looks.insert(class.as_str().unwrap().into(), v);
        call("look", json!({ "epsg": 2178, "looks": looks })).map(json_of)
    };
    let r = set(json!({
        "filter": "nr < 5",
        "by": { "kind": "values", "expr": "\"rodzaj\"", "values": ["las", "woda"] },
        "label": "nr || ': ' || round($area)",
        "vars": ["nr * 2", null, "rodzaj", ""]
    }))
    .unwrap();
    assert_eq!(r["vars"][1], json!([1, [4.0, null, "łąka", null]]));
    assert_eq!(r["vars"].as_array().unwrap().len(), 4);
    assert_eq!(r["style"], json!([0, OTHER, 0, 1, HIDDEN]));
    assert_eq!(r["labels"][2], json!([2, "3: 900"]));
    assert_eq!(r["hidden"], 1);
    // Wygląd liczony na bok nie zmienia ustawionego.
    let mut looks = serde_json::Map::new();
    looks.insert(class.as_str().unwrap().into(), json!({ "label": "'x'" }));
    let aside = json_of(
        call(
            "look",
            json!({ "epsg": 2178, "looks": looks, "aside": true }),
        )
        .unwrap(),
    );
    assert_eq!(
        (&aside["labels"][0][1], &aside["hidden"]),
        (&json!("x"), &json!(0))
    );
    assert_eq!(
        json_of(call("look", json!({ "list": [1] })).unwrap())["labels"][0][1],
        "2: 400"
    );
    // Filtr dotyczy tabeli i kalkulatora.
    let rows = nums_of(
        call(
            "rows",
            json!({ "class": class, "sort": "nr", "desc": true }),
        )
        .unwrap(),
    );
    assert_eq!(rows, [3, 2, 1, 0]);
    let c = json_of(
        call(
            "calculate",
            json!({ "class": class, "key": "rodzaj", "expr": "upper(rodzaj)", "epsg": 2178 }),
        )
        .unwrap(),
    );
    assert_eq!(c["seen"], 4);
    assert_eq!(c["changes"][1][2], "ŁĄKA");
    assert_eq!(c["changes"][1][3].as_str().unwrap().len(), 17);
    // Zmiana atrybutu przelicza klasę stylu bez ustawiania wyglądu od nowa.
    call(
        "set",
        json!({ "feature": 1, "key": "rodzaj", "value": "woda" }),
    )
    .unwrap();
    let one = json_of(call("look", json!({ "list": [1] })).unwrap());
    assert_eq!(one["style"], json!([1]));
    let r = set(
        json!({ "by": { "kind": "ranges", "expr": "$area", "breaks": [100.0, 400.0, 1600.0] } }),
    )
    .unwrap();
    assert_eq!(r["style"], json!([0, 0, 1, 1, OTHER]));
    assert_eq!(r["labels"], json!([]));
    let r =
        set(json!({ "by": { "kind": "rules", "rules": ["nr = 2", "$x > 7503000", ""] } })).unwrap();
    assert_eq!(r["style"], json!([2, 0, 1, 1, 1]));
    let err = set(json!({ "filter": "nr <" })).unwrap_err();
    assert!(err.starts_with("Filtr: "), "{err}");
    // Błędny wygląd nie zostawia starego.
    assert_eq!(
        json_of(call("look", json!({ "list": [1] })).unwrap()),
        Value::Null
    );
}

#[test]
fn style_helpers() {
    let e = Engine::default();
    let d = open(&e, "kwadraty.geojson", &squares());
    let call = |op: &str, a: Value| e.call(&d, op, &a, &Job::NONE).map(json_of);
    let class = call("index", json!({})).unwrap()["classes"][0].clone();
    let v = call("distinct", json!({ "class": class, "expr": "rodzaj" })).unwrap();
    assert_eq!(
        v["values"],
        json!([["las", 2], ["łąka", 1], ["woda", 1], ["", 1]])
    );
    let v = call(
        "distinct",
        json!({ "class": class, "expr": "rodzaj", "sum": "2" }),
    )
    .unwrap();
    assert_eq!(v["values"][0], json!(["las", 2, 4.0]));
    assert_eq!(v["total"], 4);
    let b = call(
        "breaks",
        json!({ "class": class, "expr": "sqrt($area)", "epsg": 2178, "method": "equal", "n": 2 }),
    )
    .unwrap();
    assert_eq!((b["breaks"][1].as_f64().unwrap() * 1e6).round(), 30e6);
    assert_eq!(b["counts"], json!([3, 2]));
    let c = call("check", json!({ "class": class, "expr": "nr + brak" })).unwrap();
    assert_eq!(c, json!({ "missing": ["brak"], "sample": "" }));
    assert!(call(
        "breaks",
        json!({ "class": class, "expr": "rodzaj", "n": 3 })
    )
    .unwrap_err()
    .contains("liczby"));
}

#[test]
fn new_field_calculated_and_saved_in_geopackage() {
    let path = std::env::temp_dir().join(format!("pikieta-pole-{}.gpkg", std::process::id()));
    std::fs::copy(data("obiekty.gpkg"), &path).unwrap();
    let p = path.to_str().unwrap();
    let e = Engine::default();
    let only = json!({ "only": ["obiekty"] });
    let d = e.open_path(p, &only, &Job::NONE).unwrap();
    let call = |op: &str, a: Value| e.call(&d, op, &a, &Job::NONE);
    let field = |name: &str| json!({ "class": "obiekty", "name": name, "type": "real" });
    call("addField", field("pow_m2")).unwrap();
    assert!(call("addField", field("POW_M2"))
        .unwrap_err()
        .contains("istnieje"));
    assert!(call("addField", field("geom"))
        .unwrap_err()
        .contains("istnieje"));
    call("addField", field("zbedne")).unwrap();
    call("dropField", field("zbedne")).unwrap();
    assert!(call("dropField", field("numer")).is_err());
    let c = json_of(
        call(
            "calculate",
            json!({ "class": "obiekty", "key": "pow_m2", "expr": "round($area, 2)", "epsg": 2180 }),
        )
        .unwrap(),
    );
    let values: Vec<Value> = c["changes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| json!([x[0], x[2]]))
        .collect();
    // ogrinfo -dialect sqlite: ST_Area(geom).
    let areas: Vec<&str> = values.iter().map(|v| v[1].as_str().unwrap()).collect();
    assert_eq!(areas, ["9600", "9993.85", "5000"]);
    let r = json_of(call("setMany", json!({ "key": "pow_m2", "values": values })).unwrap());
    assert_eq!(r["failed"], json!([]));
    // Wartość niezgodna z typem pola jest pomijana, a reszta zostaje.
    let r = json_of(
        call(
            "setMany",
            json!({ "key": "pow_m2", "values": [[0, "abc"]] }),
        )
        .unwrap(),
    );
    assert_eq!(r["failed"], json!([0]));
    call("save", json!({})).unwrap();
    let d2 = e.open_path(p, &only, &Job::NONE).unwrap();
    let f = json_of(
        e.call(&d2, "fields", &json!({ "class": "obiekty" }), &Job::NONE)
            .unwrap(),
    );
    let k = f["keys"]
        .as_array()
        .unwrap()
        .iter()
        .position(|x| x == "pow_m2")
        .unwrap();
    assert_eq!(f["kinds"][k], "real");
    let cells = json_of(
        e.call(&d2, "cells", &json!({ "list": [values[0][0]] }), &Job::NONE)
            .unwrap(),
    );
    assert_eq!(cells[0][4][k], values[0][1]);
    // Windows nie usunie pliku, który silnik ma otwarty.
    drop(e);
    std::fs::remove_file(&path).unwrap();
}

#[test]
fn look_works_for_gml() {
    let e = Engine::default();
    let d = e.open_text(EGIB).unwrap();
    let looks = json!({ "EGB_DzialkaEwidencyjna": {
        "by": { "kind": "rules", "rules": ["$area > 0"] }, "label": "\"numerKW\"" } });
    let r = json_of(
        e.call(
            &d,
            "look",
            &json!({ "epsg": 2178, "looks": looks }),
            &Job::NONE,
        )
        .unwrap(),
    );
    assert_eq!(r["labels"].as_array().unwrap().len(), 2);
    assert_eq!(r["hidden"], 0);
}

/// Zaznaczanie: warunek na polach i położenie względem drugiej warstwy dają numery obiektów, z pominięciem
/// usuniętych i odrzuconych przez filtr.
#[cfg(feature = "rasters")]
#[test]
fn selection_gives_feature_numbers() {
    let e = Engine::default();
    let ints = |r: Reply| -> Vec<u32> {
        let Reply::Bytes(b) = r else { panic!() };
        b.as_chunks::<4>()
            .0
            .iter()
            .map(|c| u32::from_le_bytes(*c))
            .collect()
    };
    let gml = e.open_text(EGIB).unwrap();
    let doc = open(&e, "kwadraty.geojson", &squares());
    for (id, class) in [
        (&gml, "EGB_DzialkaEwidencyjna".to_string()),
        (&doc, {
            let i = json_of(e.call(&doc, "index", &json!({}), &Job::NONE).unwrap());
            i["classes"][0].as_str().unwrap().to_string()
        }),
    ] {
        let call = |op: &str, a: Value| ints(e.call(id, op, &a, &Job::NONE).unwrap());
        let all = call("numbers", json!({ "class": class }));
        assert!(all.len() > 1);
        assert_eq!(
            call(
                "matching",
                json!({ "class": class, "expr": "$area > 0", "epsg": 2178 })
            ),
            all
        );
        assert_eq!(
            call("numbers", json!({ "class": class, "list": [all[1]] })),
            [all[1]]
        );
        let bad = json!({ "class": class, "expr": "brak = 1", "epsg": 2178 });
        assert!(e.call(id, "matching", &bad, &Job::NONE).is_err());
        // Każdy obiekt leży wewnątrz siebie: po usunięciu pierwszego pozycje wskazują pozostałe.
        e.call(
            id,
            "feature",
            &json!({ "feature": all[0], "op": "delete" }),
            &Job::NONE,
        )
        .unwrap();
        let left = call("numbers", json!({ "class": class }));
        assert_eq!(left, all[1..]);
        let one =
            json!({ "param": "druga", "name": "b", "doc": id, "class": class, "list": [left[0]] });
        let a = json!({ "epsg": 2178, "pick": true, "params": { "relacja": "wewnatrz" }, "rasters": [],
            "layers": [{ "param": "warstwa", "name": "a", "doc": id, "class": class }, one] });
        let (bytes, head) = file_of(e.tool("wybierz", &a, Vec::new(), &Job::NONE).unwrap());
        assert_eq!(
            (ints(Reply::Bytes(bytes)), &head["count"]),
            (vec![0], &json!(1))
        );
    }
}

/// Narzędzia dostają warstwę ze zmianami, filtrem i wyborem obiektów, z dokumentu albo z bajtów.
#[cfg(feature = "rasters")]
#[test]
fn tools_read_open_layers() {
    let e = Engine::default();
    let gml = e.open_text(EGIB).unwrap();
    let doc = open(&e, "kwadraty.geojson", &squares());
    let index = json_of(e.call(&doc, "index", &json!({}), &Job::NONE).unwrap());
    let class = index["classes"][0].as_str().unwrap().to_string();
    let run = |layer: Value, files: Vec<Vec<u8>>| {
        let a =
            json!({ "epsg": 2178, "params": { "odleglosc": 1 }, "layers": [layer], "rasters": [] });
        file_of(e.tool("bufor", &a, files, &Job::NONE).unwrap())
    };
    let all = json_of(e.call(&doc, "index", &json!({}), &Job::NONE).unwrap())["count"].clone();
    let whole = json!({ "param": "warstwa", "name": "kwadraty", "doc": doc, "class": class });
    let (_, head) = run(whole.clone(), Vec::new());
    assert_eq!((&head["ext"], &head["count"]), (&json!("fgb"), &all));
    assert_eq!(head["name"], "kwadraty_bufor");
    // Wybrane obiekty.
    let mut some = whole.clone();
    some["list"] = json!([1, 0]);
    assert_eq!(run(some, Vec::new()).1["count"], 2);
    // Usunięty obiekt i filtr warstwy.
    e.call(
        &doc,
        "feature",
        &json!({ "feature": 0, "op": "delete" }),
        &Job::NONE,
    )
    .unwrap();
    let left = run(whole.clone(), Vec::new()).1["count"].as_u64().unwrap();
    assert_eq!(left + 1, all.as_u64().unwrap());
    // Ta sama treść jako bajty: tak przekazuje ją przeglądarka między modułami.
    let Reply::Bytes(b) = e
        .call(
            &doc,
            "features",
            &json!({ "class": class, "epsg": 2178 }),
            &Job::NONE,
        )
        .unwrap()
    else {
        panic!()
    };
    let sent = json!({ "param": "warstwa", "name": "kwadraty" });
    assert_eq!(run(sent, vec![b]).1["count"], left);
    // GML: usunięta działka nie trafia do narzędzia, wynik otwiera się jak każda warstwa.
    let plots = json!({ "param": "warstwa", "name": "egib", "doc": gml, "class": "EGB_DzialkaEwidencyjna" });
    let (file, head) = run(plots.clone(), Vec::new());
    assert_eq!(head["count"], 2);
    let n = json_of(e.call(&gml, "index", &json!({}), &Job::NONE).unwrap());
    let classes: Vec<&str> = n["classes"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    let plot = n["cls"]
        .as_array()
        .unwrap()
        .iter()
        .position(|c| classes[c.as_u64().unwrap() as usize] == "EGB_DzialkaEwidencyjna")
        .unwrap();
    e.call(
        &gml,
        "feature",
        &json!({ "feature": plot, "op": "delete" }),
        &Job::NONE,
    )
    .unwrap();
    assert_eq!(run(plots, Vec::new()).1["count"], 1);
    let r = e
        .open_files(vec![("w.fgb".into(), file)], &json!({}), &Job::NONE)
        .unwrap();
    let r = json_of(e.call(&r, "index", &json!({}), &Job::NONE).unwrap());
    assert_eq!((&r["epsg"], &r["count"]), (&json!(2178), &json!(2)));
}

/// Przesunięty narożnik działki przechodzi na sąsiadów: w GML razem z punktem granicznym, w tabeli także
/// na obiekty wcześniej zmienione, bez klas ukrytych i usuniętych obiektów.
#[test]
fn shared_vertices_follow_the_edited_object() {
    let e = Engine::default();
    let gml = e.open_text(EGIB).unwrap();
    let index = json_of(e.call(&gml, "index", &json!({}), &Job::NONE).unwrap());
    let polygon = |d: &str, n: usize, epsg: u32| {
        json_of(
            e.call(
                d,
                "geometry",
                &json!({ "feature": n, "epsg": epsg }),
                &Job::NONE,
            )
            .unwrap(),
        )
    };
    let geom = index["geom"].as_array().unwrap();
    // Układ mapy inny niż układ pliku: strefa 7 i PL-1992.
    for epsg in [2178, 2180] {
        let mut most = 0;
        for n in (0..geom.len()).filter(|n| geom[*n] == 3) {
            let before = polygon(&gml, n, epsg);
            let mut after = before.clone();
            let p = after["coordinates"][0][1].clone();
            let to = json!([p[0].as_f64().unwrap() + 1.0, p[1].as_f64().unwrap() - 2.0]);
            after["coordinates"][0][1] = to.clone();
            let a = json!({ "feature": n, "before": before.to_string(), "after": after.to_string(), "epsg": epsg, "tolerance": 0.002, "hidden": [] });
            let r = json_of(e.call(&gml, "shared", &a, &Job::NONE).unwrap());
            for x in r["list"].as_array().unwrap() {
                assert_ne!(x[0], json!(n));
                let old = polygon(&gml, x[0].as_u64().unwrap() as usize, epsg).to_string();
                let new = x[1].as_str().unwrap();
                assert!(
                    new.contains(&to.to_string()[1..to.to_string().len() - 1]),
                    "{old} {new}"
                );
            }
            most = most.max(r["list"].as_array().unwrap().len());
        }
        assert!(most > 0, "przykład ma działki o wspólnych granicach");
    }

    let square = |x: i64, cls: &str| {
        format!(
            r#"{{"type":"Feature","properties":{{"nr":{x}{cls}}},"geometry":{{"type":"Polygon","coordinates":[[[{0},5788000],[{1},5788000],[{1},5788010],[{0},5788010],[{0},5788000]]]}}}}"#,
            7_500_000 + x,
            7_500_010 + x
        )
    };
    let text = format!(
        r#"{{"type":"FeatureCollection","crs":{{"type":"name","properties":{{"name":"urn:ogc:def:crs:EPSG::2178"}}}},"features":[{},{},{}]}}"#,
        square(0, ""),
        square(10, ""),
        square(20, "")
    );
    let d = open(&e, "dzialki.geojson", &text);
    let call = |op: &str, a: Value| json_of(e.call(&d, op, &a, &Job::NONE).unwrap());
    let shared = |n: usize, from: Value, to: Value| {
        let before = polygon(&d, n, 2178).to_string();
        let after = before.replace(&from.to_string(), &to.to_string());
        assert_ne!(before, after);
        call(
            "shared",
            json!({ "feature": n, "before": before, "after": after, "epsg": 2178, "tolerance": 0.002, "hidden": [] }),
        )
    };
    let r = shared(
        1,
        json!([7_500_010.0, 5_788_010.0]),
        json!([7_500_011.0, 5_788_012.0]),
    );
    assert_eq!(r["list"].as_array().unwrap().len(), 1);
    assert_eq!(
        (&r["list"][0][0], &r["left"], &r["broken"]),
        (&json!(0), &json!(0), &json!(0))
    );
    // Zapisany sąsiad jest już obiektem zmienionym i dalej się znajduje.
    call(
        "setGeometry",
        json!({ "feature": 0, "epsg": 2178, "geojson": r["list"][0][1] }),
    );
    let g = polygon(&d, 0, 2178)
        .to_string()
        .replace("7500011.0,5788012.0", "7500010.0,5788010.0");
    call(
        "setGeometry",
        json!({ "feature": 0, "epsg": 2178, "geojson": g }),
    );
    let r = shared(
        1,
        json!([7_500_010.0, 5_788_010.0]),
        json!([7_500_011.0, 5_788_012.0]),
    );
    assert_eq!(r["list"].as_array().unwrap().len(), 1);
    call("feature", json!({ "feature": 0, "op": "delete" }));
    let r = shared(
        1,
        json!([7_500_010.0, 5_788_010.0]),
        json!([7_500_011.0, 5_788_012.0]),
    );
    assert_eq!(r["list"], json!([]));
}

/// Druga warstwa z właścicielami: numer jako tekst, powtórzony wiersz i wiersz bez obiektu.
fn owners() -> String {
    let row = |nr: &str, name: &str, share: &str| {
        format!(
            r#"{{"type":"Feature","properties":{{"dzialka":"{nr}","osoba":"{name}","udzial":{share}}},"geometry":null}}"#
        )
    };
    format!(
        r#"{{"type":"FeatureCollection","features":[{}]}}"#,
        [
            row("1", "Żuk", "0.5"),
            row("2", "Ącki", "1"),
            row("1", "Lis", "0.5"),
            row("9", "Nikt", "1"),
        ]
        .join(",")
    )
}

#[test]
fn joined_fields_work_like_own() {
    let e = Engine::default();
    let d = open(&e, "kwadraty.geojson", &squares());
    let o = open(&e, "wlasciciele.geojson", &owners());
    let run = |id: &str, op: &str, a: Value| e.call(id, op, &a, &Job::NONE);
    let class = |id: &str| {
        let i = json_of(run(id, "index", json!({})).unwrap());
        i["classes"][0].as_str().unwrap().to_string()
    };
    let (c, oc) = (class(&d), class(&o));
    let t = json_of(
        run(
            &o,
            "lookup",
            json!({ "class": oc, "key": "dzialka", "fields": ["osoba", "udzial"] }),
        )
        .unwrap(),
    );
    assert_eq!(
        (t["repeated"].as_u64(), &t["rows"][0][1][0]),
        (Some(1), &json!("Żuk"))
    );
    // Styl ustawiony przed dołączeniem ma dalej działać.
    let look = |v: Value| {
        let mut looks = serde_json::Map::new();
        looks.insert(c.clone(), v);
        json_of(run(&d, "look", json!({ "epsg": 2178, "looks": looks })).unwrap())
    };
    look(json!({ "filter": "nr < 5" }));
    let joins =
        json!([{ "class": c, "key": "nr", "names": ["wl_osoba", "wl_udzial"], "rows": t["rows"] }]);
    let r = json_of(run(&d, "join", json!({ "joins": joins })).unwrap());
    assert_eq!(r, json!([[2, 5]]));

    let f = json_of(run(&d, "fields", json!({ "class": c })).unwrap());
    let last = |k: &str| {
        f[k].as_array()
            .unwrap()
            .iter()
            .rev()
            .take(2)
            .cloned()
            .collect::<Vec<_>>()
    };
    assert_eq!(last("keys"), [json!("wl_udzial"), json!("wl_osoba")]);
    assert_eq!(last("kinds"), [json!("real"), json!("text")]);
    assert_eq!(last("editable"), [json!(false), json!(false)]);
    let cells = json_of(run(&d, "cells", json!({ "list": [2, 0] })).unwrap());
    let tail = |k: usize| {
        cells[k][4]
            .as_array()
            .unwrap()
            .iter()
            .rev()
            .take(2)
            .rev()
            .cloned()
            .collect::<Vec<_>>()
    };
    assert_eq!(
        (tail(0), tail(1)),
        (vec![json!(""), json!("")], vec![json!("Żuk"), json!("0.5")])
    );
    let p = json_of(run(&d, "properties", json!({ "feature": 1 })).unwrap());
    assert!(p
        .as_array()
        .unwrap()
        .contains(&json!(["wl_osoba", "Ącki", false])));

    let rows = |a: Value| {
        let mut m = a.as_object().unwrap().clone();
        m.insert("class".into(), json!(c));
        match run(&d, "rows", Value::Object(m)).unwrap() {
            Reply::Bytes(b) => b
                .as_chunks::<4>()
                .0
                .iter()
                .map(|x| u32::from_le_bytes(*x))
                .collect::<Vec<_>>(),
            _ => panic!(),
        }
    };
    assert_eq!(rows(json!({ "search": "żuk" })), [0]);
    assert_eq!(rows(json!({ "search": "las" })), [0, 2]);
    // Filtr warstwy ukrywa piąty obiekt; puste na końcu, Ą przed Ż.
    assert_eq!(rows(json!({ "sort": "wl_osoba" })), [1, 0, 2, 3]);

    let r = look(
        json!({ "filter": "wl_udzial > 0", "label": "\"wl_osoba\"", "by": { "kind": "values", "expr": "wl_osoba", "values": ["Ącki"] } }),
    );
    assert_eq!(
        (&r["hidden"], &r["labels"][0]),
        (&json!(3), &json!([0, "Żuk"]))
    );
    assert_eq!(r["style"][1], 0);
    // Zmiana klucza od razu daje inny wiersz, a nowe pole nie przesuwa dołączonych.
    run(
        &d,
        "addField",
        json!({ "class": c, "name": "nowe", "type": "text" }),
    )
    .unwrap();
    run(
        &d,
        "set",
        json!({ "feature": 2, "key": "nr", "value": "2" }),
    )
    .unwrap();
    let r = json_of(run(&d, "look", json!({ "epsg": 2178, "list": [2] })).unwrap());
    assert_eq!(r["labels"], json!([[2, "Ącki"]]));

    // Bez złączeń wszystko wraca do pól własnych.
    run(&d, "join", json!({ "joins": [] })).unwrap();
    let f = json_of(run(&d, "fields", json!({ "class": c })).unwrap());
    assert!(!f["keys"].as_array().unwrap().contains(&json!("wl_osoba")));
}

/// Porcje pobierania z usługi zbiorczej: pierwsza zakłada GeoPackage, kolejne dopisują.
#[cfg(feature = "gpkg")]
#[test]
fn downloaded_gml_goes_to_geopackage_in_parts() {
    let gml = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../app/tests/data/uslugi/egib-dzialki.xml"
    ))
    .unwrap();
    let path = std::env::temp_dir().join(format!("pikieta-porcje-{}.gpkg", std::process::id()));
    let path = path.to_str().unwrap();
    for (first, epsg) in [(true, 2178), (false, 2178), (false, 2178)] {
        assert_eq!(
            crate::gpkg_part(path, "egib-dzialki_1209", &gml, epsg, first, &Job::NONE).unwrap(),
            1
        );
    }
    // Obiekty dowolnej usługi przychodzą jako GeoJSON w układzie pliku.
    let json = br#"{"type":"FeatureCollection","crs":{"type":"name","properties":{"name":"urn:ogc:def:crs:EPSG::2178"}},"features":[{"type":"Feature","id":"dz.9","properties":{"nr":9},"geometry":{"type":"Polygon","coordinates":[[[7500000,5700000],[7500010,5700000],[7500010,5700010],[7500000,5700000]]]}}]}"#;
    assert_eq!(
        crate::gpkg_part(path, "egib-dzialki_1209", json, 2178, false, &Job::NONE).unwrap(),
        1
    );
    let e = Engine::default();
    let id = e
        .open_path(path, &json!({ "only": ["egib-dzialki_1209"] }), &Job::NONE)
        .unwrap();
    let index = json_of(e.call(&id, "index", &json!({}), &Job::NONE).unwrap());
    assert_eq!((&index["count"], &index["epsg"]), (&json!(4), &json!(2178)));
    // Te same obiekty jako FlatGeobuf i GeoParquet: liczba, układ i atrybuty bez zmian.
    let fields = |id: &str| {
        json_of(
            e.call(
                id,
                "fields",
                &json!({ "class": index["classes"][0] }),
                &Job::NONE,
            )
            .unwrap(),
        )
    };
    let keys = fields(&id)["keys"].clone();
    for format in ["fgb", "parquet"] {
        let to = format!("{path}.{format}");
        assert_eq!(
            crate::gpkg_convert(path, &to, format, 2178, &Job::NONE).unwrap(),
            4
        );
        let new = e.open_path(&to, &json!({}), &Job::NONE).unwrap();
        let i = json_of(e.call(&new, "index", &json!({}), &Job::NONE).unwrap());
        assert_eq!((&i["count"], &i["epsg"]), (&json!(4), &json!(2178)));
        let f = json_of(
            e.call(
                &new,
                "fields",
                &json!({ "class": i["classes"][0] }),
                &Job::NONE,
            )
            .unwrap(),
        );
        // GeoParquet nie zapisuje kolumn pustych we wszystkich obiektach.
        let empty = ["POLE_EWIDENYJNE", "KLASOUZYTKI_EGIB"];
        let want: Vec<&Value> = keys
            .as_array()
            .unwrap()
            .iter()
            .filter(|k| format == "fgb" || !empty.contains(&k.as_str().unwrap()))
            .collect();
        assert_eq!(f["keys"], json!(want), "{format}");
        e.close(&new);
        std::fs::remove_file(to).unwrap();
    }
    // Windows nie usuwa otwartego pliku.
    drop(e);
    std::fs::remove_file(path).unwrap();
}

/// Kontrola pliku: wynik, zamiana łuku i powiązanie rzędnej z cofnięciem przez polecenia silnika.
#[test]
fn gml_control_and_fixes() {
    let e = Engine::default();
    let d = e
        .open_text(include_str!("../../../app/tests/data/formats/kontrola.gml"))
        .unwrap();
    let call = |op: &str, a: Value| e.call(&d, op, &a, &Job::NONE);
    let left = || {
        let r = json_of(call("control", json!({})).unwrap());
        ["arcs", "heights", "areas"].map(|k| r[k].as_array().unwrap().len())
    };
    assert_eq!(left(), [2, 1, 1]);
    let op = |f: usize, op: &str| {
        call(
            "feature",
            json!({ "feature": f, "op": op, "to": 0, "tolerance": 0.01 }),
        )
    };
    op(0, "straighten").unwrap();
    op(3, "link").unwrap();
    assert_eq!(left(), [1, 0, 1]);
    op(3, "unlink").unwrap();
    op(0, "unstraighten").unwrap();
    assert_eq!(left(), [2, 1, 1]);
    assert!(op(0, "unstraighten").is_err());
}
