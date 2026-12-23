//! Wyniki narzędzi porównane z QGIS i GDAL (`tests/data/zrob.py`).

use std::collections::BTreeMap;

use pikieta_grid::Raster;
use pikieta_tools::{run, Done, Grid, Source};
use serde_json::{json, Value};
use terrio::{FieldValue, Geometry, Layer};

fn data(name: &str) -> String {
    format!("{}/tests/data/{name}", env!("CARGO_MANIFEST_DIR"))
}

fn expected() -> Value {
    serde_json::from_slice(&std::fs::read(data("wzor.json")).unwrap()).unwrap()
}

fn source(param: &str, file: &str) -> Source {
    Source {
        param: param.into(),
        name: file.into(),
        bytes: std::fs::read(data(&format!("{file}.fgb"))).unwrap(),
    }
}

fn raster(file: &str) -> Raster {
    let p = format!(
        "{}/../pikieta-grid/tests/data/{file}",
        env!("CARGO_MANIFEST_DIR")
    );
    Raster::open_path(&p, None).unwrap()
}

fn open(d: &Done) -> Layer {
    let ds = terrio::memory::open_vector_bytes(d.bytes.clone(), "w.fgb", &Default::default());
    ds.unwrap().into_resolved_layers().remove(0)
}

fn made(name: &str, args: Value, inputs: &[(&str, &str)]) -> Done {
    let s = inputs.iter().map(|(p, f)| source(p, f)).collect();
    run(name, &args, 2180, s, Vec::new(), None, &|| false).unwrap()
}

fn layer(name: &str, args: Value, inputs: &[(&str, &str)]) -> Layer {
    open(&made(name, args, inputs))
}

/// Liczba obiektów, pole i długość linii (dla wieloboków obwód).
fn total(l: &Layer) -> (usize, f64, f64) {
    let bytes =
        terrio::memory::write_vector_bytes(std::slice::from_ref(l), "m.fgb", &Default::default())
            .unwrap();
    let s = Source {
        param: "warstwa".into(),
        name: "m".into(),
        bytes,
    };
    let d = run(
        "pomiary",
        &json!({}),
        2180,
        vec![s],
        Vec::new(),
        None,
        &|| false,
    )
    .unwrap();
    let m = open(&d);
    let sum = |names: &[&str]| -> f64 {
        names
            .iter()
            .filter_map(|n| m.schema.field_index(n))
            .flat_map(|k| {
                m.features
                    .iter()
                    .filter_map(move |f| f.attributes[k].as_f64())
            })
            .sum()
    };
    (
        l.features.len(),
        sum(&["pow_m2"]),
        sum(&["obwod_m", "dlugosc_m"]),
    )
}

/// `area` i `length`: dopuszczalna różnica względna.
fn same(l: &Layer, key: &str, relative: f64) {
    let w = &expected()[key];
    let (n, area, length) = total(l);
    let close = |a: f64, b: &Value| {
        let b = b.as_f64().unwrap();
        (a - b).abs() <= relative * b.abs().max(1.0)
    };
    assert_eq!(n as u64, w["n"].as_u64().unwrap(), "{key}: liczba obiektów");
    assert!(
        close(area, &w["pole"]),
        "{key}: pole {area}, wzór {}",
        w["pole"]
    );
    assert!(
        close(length, &w["dlugosc"]),
        "{key}: długość {length}, wzór {}",
        w["dlugosc"]
    );
}

fn text(v: &FieldValue) -> Option<String> {
    match v {
        FieldValue::Null => None,
        FieldValue::Text(s) => Some(s.clone()),
        FieldValue::Integer(i) => Some(i.to_string()),
        FieldValue::Float(x) => Some(x.to_string()),
        other => Some(format!("{other:?}")),
    }
}

/// Wartości pola `value` według pola `key`.
fn column(l: &Layer, key: &str, value: &str) -> BTreeMap<String, Option<String>> {
    let k = l.schema.field_index(key).unwrap();
    let v = l
        .schema
        .field_index(value)
        .unwrap_or_else(|| panic!("nie ma pola {value}: {:?}", l.schema.fields()));
    l.features
        .iter()
        .map(|f| (text(&f.attributes[k]).unwrap(), text(&f.attributes[v])))
        .collect()
}

fn wanted(key: &str) -> BTreeMap<String, Option<String>> {
    let w = expected();
    w[key]
        .as_object()
        .unwrap()
        .iter()
        .map(|(k, v)| (k.clone(), v.as_str().map(str::to_string)))
        .collect()
}

#[test]
fn buffers() {
    let b = |a: Value, f: &str| layer("bufor", a, &[("warstwa", f)]);
    same(&b(json!({ "odleglosc": 50 }), "gaz"), "bufor", 1e-3);
    same(
        &b(json!({ "odleglosc": -5 }), "dzialki"),
        "bufor_ujemny",
        1e-6,
    );
    same(
        &b(json!({ "odleglosc": 25, "polacz": true }), "punkty"),
        "bufor_polaczony",
        1e-2,
    );
    same(&b(json!({ "pole": "szer" }), "gaz"), "bufor_pole", 1e-3);
}

#[test]
fn overlays() {
    let two = |name: &str, a: &str, second: &str, b: &str| {
        layer(name, json!({}), &[("warstwa", a), (second, b)])
    };
    same(
        &two("przytnij", "dzialki", "maska", "strefy"),
        "przytnij",
        1e-6,
    );
    same(
        &two("przytnij", "gaz", "maska", "strefy"),
        "przytnij_linie",
        1e-6,
    );
    same(
        &two("czesc_wspolna", "dzialki", "druga", "strefy"),
        "czesc_wspolna",
        1e-6,
    );
    same(
        &two("czesc_wspolna", "gaz", "druga", "dzialki"),
        "czesc_wspolna_linie",
        1e-6,
    );
    same(
        &two("roznica", "dzialki", "maska", "strefy"),
        "roznica",
        1e-6,
    );
    same(
        &two("roznica_symetryczna", "dzialki", "druga", "strefy"),
        "roznica_symetryczna",
        1e-6,
    );
    // Atrybuty obu warstw; powtórzona nazwa dostaje numer.
    let l = two("czesc_wspolna", "dzialki", "druga", "strefy");
    let names: Vec<&str> = l.schema.fields().iter().map(|f| f.name.as_str()).collect();
    assert_eq!(names, ["nr", "numer", "obreb", "cena", "kod", "cena_2"]);
}

#[test]
fn union_and_dissolve() {
    let zones = made("rozpusc", json!({}), &[("warstwa", "strefy")]);
    let s = vec![
        source("warstwa", "dzialki"),
        Source {
            param: "druga".into(),
            name: "strefy".into(),
            bytes: zones.bytes,
        },
    ];
    let u = run("suma", &json!({}), 2180, s, Vec::new(), None, &|| false).unwrap();
    same(&open(&u), "suma", 1e-6);
    let d = layer(
        "rozpusc",
        json!({ "pola": ["obreb"] }),
        &[("warstwa", "dzialki")],
    );
    same(&d, "rozpusc", 1e-6);
    assert_eq!(
        column(&d, "obreb", "liczba")["A"],
        Some("32".to_string()),
        "liczba połączonych działek"
    );
}

#[test]
fn hulls_and_centroids() {
    same(
        &layer("otoczka", json!({}), &[("warstwa", "punkty")]),
        "otoczka",
        1e-7,
    );
    let c = layer("centroidy", json!({}), &[("warstwa", "dzialki")]);
    for (f, w) in c
        .features
        .iter()
        .zip(expected()["centroidy"].as_array().unwrap())
    {
        let Some(Geometry::Point(p)) = &f.geometry else {
            panic!("to nie punkt")
        };
        assert!((p.x - w[0].as_f64().unwrap()).abs() < 1e-6);
        assert!((p.y - w[1].as_f64().unwrap()).abs() < 1e-6);
    }
}

#[test]
fn places() {
    let numbers = |relation: &str, other: &str, d: f64| -> Vec<u64> {
        let mut a = json!({ "relacja": relation });
        if relation == "odleglosc" {
            a["odleglosc"] = json!(d);
        }
        let l = layer("wybierz", a, &[("warstwa", "dzialki"), ("druga", other)]);
        let k = l.schema.field_index("nr").unwrap();
        let mut v: Vec<u64> = l
            .features
            .iter()
            .filter_map(|f| f.attributes[k].as_i64())
            .map(|x| x as u64)
            .collect();
        v.sort_unstable();
        v
    };
    let w = expected();
    assert_eq!(
        json!(numbers("przecina", "strefy", 0.0)),
        w["wybierz_przecina"]
    );
    assert_eq!(
        json!(numbers("wewnatrz", "strefy", 0.0)),
        w["wybierz_wewnatrz"]
    );
    assert_eq!(
        json!(numbers("zawiera", "punkty", 0.0)),
        w["wybierz_zawiera"]
    );
    assert_eq!(
        json!(numbers("odleglosc", "gaz", 50.0)),
        w["wybierz_odleglosc"]
    );
    // Sąsiednie działki tylko się dotykają: każda „nachodzi” wyłącznie na siebie.
    let own = layer(
        "zlacz_przestrzennie",
        json!({ "relacja": "nachodzi", "sposob": "podsumuj", "pola": ["cena"] }),
        &[("warstwa", "dzialki"), ("druga", "dzialki")],
    );
    let counts = column(&own, "nr", "liczba");
    assert!(
        counts.values().all(|v| v.as_deref() == Some("1")),
        "{counts:?}"
    );
    assert_eq!(column(&own, "nr", "cena"), column(&own, "nr", "suma_cena"));
}

#[test]
fn joins() {
    let two =
        |name: &str, a: Value, x: &str, y: &str| layer(name, a, &[("warstwa", x), ("druga", y)]);
    let l = two("zlacz_przestrzennie", json!({}), "punkty", "dzialki");
    assert_eq!(column(&l, "id", "numer"), wanted("zlacz_punkty"));
    let l = two(
        "zlacz_przestrzennie",
        json!({ "sposob": "najwiekszy" }),
        "dzialki",
        "strefy",
    );
    assert_eq!(column(&l, "nr", "kod"), wanted("zlacz_najwiekszy"));
    // Numer jako tekst łączy się z numerem jako liczbą.
    let l = two(
        "zlacz_tabele",
        json!({ "pole": "nr_dz", "pole_drugiej": "nr", "pola": ["numer"] }),
        "punkty",
        "dzialki",
    );
    assert_eq!(column(&l, "id", "numer"), wanted("zlacz_tabele"));
    let l = two("najblizszy", json!({}), "punkty", "dzialki");
    let w = expected();
    for (id, d) in column(&l, "id", "odleglosc") {
        let d: f64 = d.unwrap().parse().unwrap();
        let e = w["najblizszy"][&id].as_f64().unwrap();
        assert!((d - e).abs() < 1e-3, "punkt {id}: {d}, wzór {e}");
    }
}

fn grid(raster: &mut Raster) -> Vec<Grid<'_>> {
    vec![Grid {
        param: "raster".into(),
        name: "teren.tif".into(),
        raster,
    }]
}

#[test]
fn raster_statistics_and_samples() {
    let mut r = raster("teren.tif");
    let a = json!({ "statystyki": ["count", "sum", "mean", "min", "max"] });
    let s = vec![source("warstwa", "dzialki")];
    let d = run(
        "statystyki_strefowe",
        &a,
        2180,
        s,
        grid(&mut r),
        None,
        &|| false,
    )
    .unwrap();
    let l = open(&d);
    let w = expected();
    for (i, f) in ["r_count", "r_sum", "r_mean", "r_min", "r_max"]
        .iter()
        .enumerate()
    {
        for (nr, v) in column(&l, "nr", f) {
            let v: f64 = v.unwrap().parse().unwrap();
            let e = w["strefowe"][&nr][i].as_f64().unwrap();
            assert!(
                (v - e).abs() < 1e-3 * e.abs().max(1.0),
                "{f} działki {nr}: {v}, wzór {e}"
            );
        }
    }
    let a = json!({ "komorka": true });
    let s = vec![source("warstwa", "punkty")];
    let d = run("probkuj", &a, 2180, s, grid(&mut r), None, &|| false).unwrap();
    for (id, v) in column(&open(&d), "id", "wartosc") {
        let v = v.map(|v| v.parse::<f64>().unwrap());
        match (v, w["probkuj"][&id].as_f64()) {
            (Some(a), Some(b)) => assert!((a - b).abs() < 1e-3, "punkt {id}: {a}, wzór {b}"),
            (a, b) => assert_eq!(a, b, "punkt {id}"),
        }
    }
}

#[test]
fn raster_to_vector_and_back() {
    let mut k = raster("klasy.tif");
    let g = vec![Grid {
        param: "raster".into(),
        name: "klasy.tif".into(),
        raster: &mut k,
    }];
    let d = run("wektoryzuj", &json!({}), 2180, Vec::new(), g, None, &|| {
        false
    })
    .unwrap();
    let l = open(&d);
    let at = l.schema.field_index("wartosc").unwrap();
    let mut by: BTreeMap<String, u64> = BTreeMap::new();
    for f in &l.features {
        *by.entry(text(&f.attributes[at]).unwrap()).or_default() += 1;
    }
    let w = expected();
    let e: BTreeMap<String, u64> = w["wektoryzuj"]
        .as_object()
        .unwrap()
        .iter()
        .map(|(k, v)| (k.clone(), v[0].as_u64().unwrap()))
        .collect();
    assert_eq!(by, e);
    let area: f64 = w["wektoryzuj"]
        .as_object()
        .unwrap()
        .values()
        .map(|v| v[1].as_f64().unwrap())
        .sum();
    assert!((total(&l).1 - area).abs() < 1e-3);

    let a = json!({ "pole": "nr", "komorka": 2 });
    let d = made("rasteryzuj", a, &[("warstwa", "dzialki")]);
    let mut r = Raster::open_bytes(d.bytes, "r.tif", None).unwrap();
    let ds = r.whole().unwrap();
    let v: Vec<f64> = ds
        .raster
        .band_to_vec_f64(0)
        .into_iter()
        .filter(|v| *v != -9999.0)
        .collect();
    let e = &w["rasteryzuj"];
    assert_eq!(json!([ds.raster.cols, ds.raster.rows]), e["rozmiar"]);
    assert_eq!(json!(v.len()), e["liczba"]);
    assert_eq!(json!(v.iter().sum::<f64>()), e["suma"]);
}
