//! Sieć pozioma zgodna z wyrównaniem policzonym niezależnie w numpy (data/siec.py).

use pikieta_calc::network_json::{levelling_json, network_json};
use serde_json::{json, Value};

fn data() -> Value {
    serde_json::from_str(include_str!("data/siec.json")).unwrap()
}
fn plain(v: &Value) -> Result<Value, String> {
    network_json(v, &|_, _| 1.0, None)
}
fn near(got: &Value, want: f64, tol: f64, what: &str) {
    let g = got.as_f64().unwrap();
    assert!((g - want).abs() < tol, "{what}: {g} zamiast {want}");
}

fn compare(kind: &str) {
    let d = &data()[kind];
    let r = plain(&d["dane"]).unwrap();
    let want = &d["wynik"];
    near(&r["ocena"]["m0"], want["m0"].as_f64().unwrap(), 1e-4, "m0");
    assert_eq!(r["ocena"]["nadliczbowe"], want["dof"]);
    assert_eq!(r["ocena"]["swobodna"], json!(kind == "swobodna"));
    for (id, w) in want["punkty"].as_object().unwrap() {
        let p = r["punkty"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == json!(id))
            .unwrap();
        for (k, key) in ["x", "y", "mx", "my", "a", "b"].iter().enumerate() {
            near(
                &p[*key],
                w[k].as_f64().unwrap(),
                2e-6,
                &format!("{id} {key}"),
            );
        }
    }
    for (i, o) in r["obserwacje"].as_array().unwrap().iter().enumerate() {
        let unit = if o["rodzaj"] == "kierunek" {
            200.0 / std::f64::consts::PI * 1e4
        } else {
            1000.0
        };
        near(&o["v"], want["v"][i].as_f64().unwrap() * unit, 2e-3, "v");
        near(&o["r"], want["r"][i].as_f64().unwrap(), 1e-5, "r");
    }
}

#[test]
fn tied_network_matches_numpy() {
    compare("nawiazana");
}

#[test]
fn free_network_matches_numpy() {
    compare("swobodna");
}

#[test]
fn gross_error_is_pointed_out() {
    let mut d = data()["nawiazana"]["dane"].clone();
    assert_eq!(plain(&d).unwrap()["ocena"]["podejrzana"], Value::Null);
    let old = d["obserwacje"][4]["dlugosc"].as_f64().unwrap();
    d["obserwacje"][4]["dlugosc"] = json!(old + 0.08);
    let r = plain(&d).unwrap();
    let i = r["ocena"]["podejrzana"].as_u64().unwrap() as usize;
    assert_eq!(r["obserwacje"][i]["wiersz"], 4);
    assert_eq!(r["obserwacje"][i]["rodzaj"], "dlugosc");
    assert!(r["ocena"]["m0"].as_f64() > r["ocena"]["m0_do"].as_f64());
}

#[test]
fn projection_scale_reduces_distances() {
    // Same długości, trzy punkty stałe, skala 0,9993: długości zmierzone są dłuższe od układowych.
    let (x, y) = (400.0, 300.0);
    let k = 0.9993;
    let fixed = [("A", 0.0, 0.0), ("B", 1000.0, 0.0), ("C", 0.0, 900.0)];
    let v = json!({
        "punkty": fixed.iter().map(|(id, x, y)| json!({"id": id, "x": x, "y": y, "staly": true})).collect::<Vec<_>>(),
        "obserwacje": fixed.iter().map(|(id, a, b)| json!({
            "st": "P", "cel": id, "dlugosc": f64::hypot(a - x, b - y) / k})).collect::<Vec<_>>(),
        "bledy": {},
    });
    let r = network_json(&v, &|_, _| k, None).unwrap();
    let p = r["punkty"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == "P")
        .unwrap();
    near(&p["x"], x, 1e-6, "x");
    near(&p["y"], y, 1e-6, "y");
}

#[test]
fn angles_and_free_station() {
    // Stanowisko swobodne z samych kątów (Pothenot z jednym nadliczbowym); wynik znany z góry.
    let p = (5000.0, 5000.0);
    let known = [
        ("A", 5600.0, 4700.0),
        ("B", 5650.0, 5400.0),
        ("C", 4900.0, 5700.0),
        ("D", 4400.0, 4600.0),
    ];
    let az = |x: f64, y: f64| f64::atan2(y - p.1, x - p.0) * 200.0 / std::f64::consts::PI;
    let v = json!({
        "punkty": known.iter().map(|(id, x, y)| json!({"id": id, "x": x, "y": y, "staly": true})).collect::<Vec<_>>(),
        "obserwacje": known.windows(2).map(|w| json!({"st": "P", "wstecz": w[0].0, "cel": w[1].0,
            "kat": (az(w[1].1, w[1].2) - az(w[0].1, w[0].2)).rem_euclid(400.0)})).collect::<Vec<_>>(),
        "bledy": {},
    });
    let v = {
        // Przybliżenie podane z projektu.
        let mut v = v;
        v["punkty"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id": "P", "x": 5030.0, "y": 4980.0}));
        v
    };
    let r = plain(&v).unwrap();
    let q = r["punkty"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == "P")
        .unwrap();
    near(&q["x"], p.0, 1e-5, "x");
    near(&q["y"], p.1, 1e-5, "y");
    assert_eq!(r["ocena"]["nadliczbowe"], 1);
}

#[test]
fn undetermined_network_says_where() {
    let mut v = json!({
        "punkty": [{"id": "A", "x": 0, "y": 0, "staly": true}, {"id": "B", "x": 100, "y": 0, "staly": true},
                   {"id": "P", "x": 50, "y": 50}],
        "obserwacje": [{"st": "A", "cel": "P", "dlugosc": 70.0}],
        "bledy": {},
    });
    // B bez obserwacji nie nawiązuje sieci: zostaje jeden punkt stały i swobodny obrót.
    assert_eq!(plain(&v).unwrap()["ocena"]["swobodna"], true);
    v["obserwacje"]
        .as_array_mut()
        .unwrap()
        .push(json!({"st": "A", "cel": "B", "dlugosc": 100.0}));
    let e = plain(&v).unwrap_err();
    assert!(e.contains("okolicy punktu P"), "{e}");
    let e = plain(&json!({"obserwacje": [{"st": "A", "cel": "Q", "dlugosc": 70.0}]})).unwrap_err();
    assert!(e.contains("przybliżonych"), "{e}");
}

#[test]
fn levelling_weights_by_length() {
    // Dwa ciągi do punktu: 1 km daje 101,000, 4 km daje 101,010; wagi 4:1, średnia 101,002.
    let v = json!({
        "repery": [{"id": "R1", "h": 100.0, "staly": true}, {"id": "R2", "h": 102.0, "staly": true}],
        "odcinki": [{"od": "R1", "do": "P", "dh": 1.0, "km": 1.0}, {"od": "R2", "do": "P", "dh": -0.99, "km": 4.0}],
        "mm_km": 5.0,
    });
    let r = levelling_json(&v).unwrap();
    near(&r["punkty"][2]["h"], 101.002, 1e-9, "h");
    near(&r["obserwacje"][0]["v"], 2.0, 1e-6, "v1");
    near(&r["obserwacje"][1]["v"], -8.0, 1e-6, "v2");
    // m₀² = (2/5)² + (8/10)² = 0,8; mH = m₀·5·√0,8 = 4 mm.
    near(&r["ocena"]["m0"], 0.8f64.sqrt(), 1e-9, "m0");
    near(&r["punkty"][2]["mh"], 0.004, 1e-9, "mh");
}

/// Wektory GNSS z kowariancją, pozycje i tachimetria razem; współrzędne geocentryczne policzył PROJ.
#[test]
fn gnss_matches_numpy() {
    let crs = pikieta_crs::Crs::from_epsg(2178).unwrap();
    let vector = |a, h, d| crs.vector(a, h, d);
    for kind in ["gnss", "gnss_dopasowany"] {
        let d = &data()[kind];
        let r = network_json(&d["dane"], &|_, _| 1.0, Some(&vector)).unwrap();
        let want = &d["wynik"];
        near(&r["ocena"]["m0"], want["m0"].as_f64().unwrap(), 1e-4, "m0");
        assert_eq!(r["ocena"]["nadliczbowe"], want["dof"], "{kind}");
        for (id, w) in want["punkty"].as_object().unwrap() {
            let list = r["punkty"].as_array().unwrap();
            let p = list.iter().find(|p| p["id"] == json!(id)).unwrap();
            for (k, key) in ["x", "y", "mx", "my", "a", "b"].iter().enumerate() {
                near(
                    &p[*key],
                    w[k].as_f64().unwrap(),
                    1e-5,
                    &format!("{kind} {id} {key}"),
                );
            }
        }
        for (k, key) in ["v", "r", "w"].iter().enumerate() {
            for (i, o) in r["obserwacje"].as_array().unwrap().iter().enumerate() {
                let angle = k == 0 && o["rodzaj"] == "kierunek";
                let unit = match k {
                    0 if angle => 200.0 / std::f64::consts::PI * 1e4,
                    0 => 1000.0,
                    _ => 1.0,
                };
                let tol = [0.02, 1e-4, 2e-3][k];
                near(
                    &o[*key],
                    want[*key][i].as_f64().unwrap() * unit,
                    tol,
                    &format!("{kind} {key} {i}"),
                );
            }
        }
        if kind == "gnss_dopasowany" {
            near(
                &r["gnss"]["skala_ppm"],
                want["skala_ppm"].as_f64().unwrap(),
                0.02,
                "skala",
            );
            near(
                &r["gnss"]["obrot_cc"],
                want["obrot_cc"].as_f64().unwrap(),
                0.02,
                "obrót",
            );
        }
    }
}

#[test]
fn gnss_datum_and_errors() {
    let crs = pikieta_crs::Crs::from_epsg(2178).unwrap();
    let vector = |a, h, d| crs.vector(a, h, d);
    let run = |v: &Value| network_json(v, &|_, _| 1.0, Some(&vector));
    // Jeden punkt stały i trójkąt wektorów wystarczą: wektory mają kierunek i skalę.
    let v = json!({
        "punkty": [{ "id": "A", "x": 5788000, "y": 7500000, "h": 100, "staly": true }],
        "wektory": [{ "od": "A", "do": "B", "d": [100, 200, 300] }, { "od": "B", "do": "C", "d": [50, -300, 10] },
            { "od": "C", "do": "A", "d": [-150, 100, -310.004] }],
    });
    let r = run(&v).unwrap();
    assert_eq!(
        (&r["ocena"]["nadliczbowe"], &r["ocena"]["swobodna"]),
        (&json!(2), &json!(false))
    );
    assert_eq!(r["obserwacje"].as_array().unwrap().len(), 6);
    // Sama pozycja nawiązuje punkt, a druga na tym samym punkcie go kontroluje.
    let v = json!({ "pozycje": [{ "id": "P", "x": 10.0, "y": 20.0, "mm": 10 }, { "id": "P", "x": 10.03, "y": 20.0, "mm": 20 }] });
    let r = plain(&v).unwrap();
    near(&r["punkty"][0]["x"], 10.006, 1e-9, "średnia ważona");
    assert_eq!(r["ocena"]["nadliczbowe"], 2);
    let err = |v: &Value| run(v).unwrap_err();
    let one = json!({ "gnss_dopasuj": true, "punkty": [{ "id": "A", "x": 5788000, "y": 7500000, "staly": true }], "wektory": [{ "od": "A", "do": "B", "d": [1, 2, 3] }] });
    assert!(err(&one).contains("dwóch punktach"));
    assert!(plain(&one).unwrap_err().contains("PL-2000"));
    let bad = |k: &str, x: Value| {
        let mut v = one.clone();
        v["gnss_dopasuj"] = json!(false);
        v["wektory"][0][k] = x;
        err(&v)
    };
    assert!(bad("d", json!([1, 2])).contains("ΔZ"));
    assert!(bad("s", json!([1, 2])).contains("dokładność"));
    assert!(bad("cov", json!([1, 9, 0, 1, 0, 1])).contains("Kowariancja"));
}
