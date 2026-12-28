//! Wyniki narzędzi porównane z QGIS i GDAL (`tests/data/zrob.py`).

use std::collections::BTreeMap;

use pikieta_grid::{process, Raster};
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
fn statistics_without_any_cells_say_so() {
    let a = json!({ "expr": "log(0 - A)" });
    let m = process::many(&mut [&mut raster("teren.tif")], "calc", &a, None).unwrap();
    let mut r = Raster::open_bytes(m.bytes, "puste.tif", None).unwrap();
    let d = run(
        "statystyki_strefowe",
        &json!({ "statystyki": ["count", "mean"] }),
        2180,
        vec![source("warstwa", "dzialki")],
        grid(&mut r),
        None,
        &|| false,
    )
    .unwrap();
    assert!(
        d.notes
            .iter()
            .any(|n| n.starts_with("Żaden wielobok nie obejmuje")),
        "{:?}",
        d.notes
    );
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

#[test]
fn split_zones_and_lines() {
    let two =
        |name: &str, p: &str, a: Value, x: &str, y: &str| layer(name, a, &[("warstwa", x), (p, y)]);
    same(
        &two("podziel", "linie", json!({}), "dzialki", "ciecia"),
        "podziel",
        1e-6,
    );
    let a = json!({ "odstep": 20, "liczba": 3 });
    let z = layer("pierscienie", a, &[("warstwa", "gaz")]);
    // QGIS bierze tu 40 odcinków na ćwierć okręgu, my 16: pole różni się o ułamek procenta.
    let (n, area, _) = total(&z);
    let w = expected();
    assert_eq!(json!(n), w["pierscienie"]["n"]);
    let e = w["pierscienie"]["pole"].as_f64().unwrap();
    assert!((area - e).abs() < 3e-3 * e, "{area}, wzór {e}");
    let l = layer("wieloboki_na_linie", json!({}), &[("warstwa", "dzialki")]);
    same(&l, "wieloboki_na_linie", 1e-7);
    let a = json!({ "dlugosc": 70 });
    let l = layer("podziel_linie", a, &[("warstwa", "gaz")]);
    same(&l, "podziel_linie", 1e-7);
    // Granice działek i linie cięcia razem, bez wcześniejszego rozcinania w przecięciach.
    let s = vec![
        Source {
            param: "warstwy".into(),
            name: "granice".into(),
            bytes: made("wieloboki_na_linie", json!({}), &[("warstwa", "dzialki")]).bytes,
        },
        source("warstwy", "ciecia"),
    ];
    let all = run(
        "polacz_warstwy",
        &json!({}),
        2180,
        s,
        Vec::new(),
        None,
        &|| false,
    )
    .unwrap();
    let s = vec![Source {
        param: "warstwa".into(),
        name: "l".into(),
        bytes: all.bytes,
    }];
    let d = run(
        "linie_na_wieloboki",
        &json!({}),
        2180,
        s,
        Vec::new(),
        None,
        &|| false,
    );
    same(&open(&d.unwrap()), "linie_na_wieloboki", 1e-6);
    let l = two("przeciecia", "druga", json!({}), "gaz", "ciecia");
    let mut p: Vec<[f64; 2]> = l
        .features
        .iter()
        .map(|f| {
            let c = f.geometry.as_ref().unwrap().all_coords()[0].clone();
            [c.x, c.y]
        })
        .collect();
    p.sort_by(|a, b| a[0].total_cmp(&b[0]));
    let e = w["przeciecia"].as_array().unwrap();
    assert_eq!(p.len(), e.len());
    for (a, b) in p.iter().zip(e) {
        assert!((a[0] - b[0].as_f64().unwrap()).abs() < 1e-6);
        assert!((a[1] - b[1].as_f64().unwrap()).abs() < 1e-6);
    }
}

#[test]
fn triangles_and_voronoi() {
    let l = layer("voronoi", json!({}), &[("warstwa", "punkty")]);
    let w = expected();
    // Ramka może być inna niż w QGIS, więc porównujemy obszary, które jej nie dotykają.
    let k = l.schema.field_index("id").unwrap();
    let (mut frame, mut sizes) = ([f64::MAX, f64::MAX, f64::MIN, f64::MIN], Vec::new());
    for f in &l.features {
        let c = f.geometry.as_ref().unwrap().all_coords();
        let mut b = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
        for c in &c {
            b = [b[0].min(c.x), b[1].min(c.y), b[2].max(c.x), b[3].max(c.y)];
        }
        frame = [
            frame[0].min(b[0]),
            frame[1].min(b[1]),
            frame[2].max(b[2]),
            frame[3].max(b[3]),
        ];
        let o = &c[0];
        let area: f64 = c
            .windows(2)
            .map(|w| (w[0].x - o.x) * (w[1].y - o.y) - (w[1].x - o.x) * (w[0].y - o.y))
            .sum::<f64>()
            / 2.0;
        sizes.push((text(&f.attributes[k]).unwrap(), b, area));
    }
    assert_eq!(sizes.len(), 150);
    let mut checked = 0;
    for (id, b, area) in &sizes {
        if b[0] > frame[0] && b[1] > frame[1] && b[2] < frame[2] && b[3] < frame[3] {
            let e = w["voronoi"][id].as_f64().unwrap();
            assert!((area - e).abs() < 1e-4, "{id}: {area}, wzór {e}");
            checked += 1;
        }
    }
    assert!(checked > 100, "{checked}");
    let sum: f64 = sizes.iter().map(|s| s.2).sum();
    let whole = (frame[2] - frame[0]) * (frame[3] - frame[1]);
    assert!((sum - whole).abs() < 1e-4, "bez luk i nakładania");
    let d = layer("delaunay", json!({}), &[("warstwa", "punkty")]);
    same(&d, "delaunay", 1e-7);
}

#[test]
fn shapes_like_qgis() {
    let one = |name: &str, a: Value, f: &str| layer(name, a, &[("warstwa", f)]);
    let boxes = one("prostokat", json!({ "obrocony": true }), "dzialki");
    // Dwa prostokąty mogą mieć to samo najmniejsze pole i różne boki, więc porównujemy samo pole.
    let e = expected()["prostokat"]["pole"].as_f64().unwrap();
    assert!((total(&boxes).1 - e).abs() < 1e-2);
    same(
        &one("usun_otwory", json!({}), "strefy"),
        "usun_otwory",
        1e-7,
    );
    same(&one("wygladz", json!({}), "gaz"), "wygladz", 1e-6);
    same(
        &one("wygladz", json!({}), "dzialki"),
        "wygladz_wieloboki",
        1e-6,
    );
    let w = expected();
    let l = one("zageszczenie", json!({ "odstep": 7 }), "dzialki");
    let n: usize = l
        .features
        .iter()
        .map(|f| f.geometry.as_ref().unwrap().all_coords().len())
        .sum();
    // Biblioteka nie powtarza pierwszego wierzchołka na końcu pierścienia, a QGIS go liczy.
    assert_eq!(json!(n + l.features.len()), w["zageszczenie"]);
    let l = one(
        "punkty_wzdluz",
        json!({ "odstep": 70, "koniec": false }),
        "gaz",
    );
    let e = w["punkty_wzdluz"].as_array().unwrap();
    assert_eq!(l.features.len(), e.len());
    let at = |n: &str| l.schema.field_index(n).unwrap();
    let (d, az) = (at("odleglosc"), at("azymut_g"));
    for (f, e) in l.features.iter().zip(e) {
        let c = f.geometry.as_ref().unwrap().all_coords()[0].clone();
        let v = |k: usize| f.attributes[k].as_f64().unwrap();
        assert!((v(d) - e[1].as_f64().unwrap()).abs() < 1e-3);
        assert!((c.x - e[3].as_f64().unwrap()).abs() < 1e-6);
        assert!((c.y - e[4].as_f64().unwrap()).abs() < 1e-6);
        // W wierzchołku QGIS uśrednia kierunki, w pozostałych miejscach jest jeden.
        let want = e[2].as_f64().unwrap() / 0.9;
        assert!((v(az) - want).abs() < 0.01, "{} {want}", v(az));
    }
    let a = json!({ "ksztalt": "szesciokaty", "odstep": 30, "wyrownaj": false, "tylko_na": true });
    let (n, area, _) = total(&one("siatka", a, "dzialki"));
    let side = 30.0 / 3f64.sqrt();
    assert!((area / n as f64 - 1.5 * side * 30.0).abs() < 1e-3);
}

#[test]
fn reprojection_and_expressions() {
    let l = layer(
        "zmien_uklad",
        json!({ "epsg": "EPSG:2178" }),
        &[("warstwa", "dzialki")],
    );
    assert_eq!(l.crs.as_ref().and_then(|c| c.epsg), Some(2178));
    same(&l, "zmien_uklad", 1e-7);
    let a = json!({ "warunek": "\"cena\" > 50 AND \"obreb\" <> 'A' OR $area > 2000" });
    let l = layer("filtruj", a, &[("warstwa", "dzialki")]);
    let k = l.schema.field_index("nr").unwrap();
    let mut n: Vec<i64> = l
        .features
        .iter()
        .filter_map(|f| f.attributes[k].as_i64())
        .collect();
    n.sort_unstable();
    assert_eq!(json!(n), expected()["filtruj"]);
}

#[test]
fn interpolation() {
    let a = json!({ "pole": "id", "komorka": 4 });
    let d = made("interpoluj", a, &[("warstwa", "punkty")]);
    let mut r = Raster::open_bytes(d.bytes, "r.tif", None).unwrap();
    assert_eq!(r.epsg(), Some(2180));
    let ds = r.whole().unwrap();
    let (gt, cols) = (ds.geo_transform(), ds.raster.cols);
    let v = ds.raster.band_to_vec_f64(0);
    // Ta sama siatka komórek co we wzorcu, tylko większy zasięg.
    let (mut n, mut sum) = (0, 0.0);
    for (i, v) in v.iter().enumerate().filter(|(_, v)| **v != -9999.0) {
        let x = gt[0] + ((i % cols) as f64 + 0.5) * gt[1];
        let y = gt[3] + ((i / cols) as f64 + 0.5) * gt[5];
        if x > 637_000.0 && x < 637_400.0 && y > 486_600.0 && y < 486_900.0 {
            n += 1;
            sum += v;
        }
    }
    let w = &expected()["tin"];
    assert_eq!(json!(n), w["liczba"]);
    let e = w["suma"].as_f64().unwrap();
    assert!((sum - e).abs() < 1e-3 * e, "{sum}, wzór {e}");
}
