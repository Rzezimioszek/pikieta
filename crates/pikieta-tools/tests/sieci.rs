//! Trasy i zasięgi porównane z QGIS (`tests/data/sieci.py`), kriging z niezależnym rozwiązaniem.
use pikieta_tools::{run, Done, Source};
use serde_json::{json, Value};
use terrio::{FieldDef, FieldType, FieldValue, Geometry, Layer};

fn data(name: &str) -> Vec<u8> {
    std::fs::read(format!("{}/tests/data/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}
fn fgb(l: Layer) -> Vec<u8> {
    let mut o = terrio::VectorWriteOptions::default();
    o.flatgeobuf.spatial_index = false;
    terrio::memory::write_vector_bytes(&[l], "x.fgb", &o).unwrap()
}
fn file(param: &str, name: &str) -> Source {
    let ds = terrio::memory::open_vector_bytes(data(name), name, &Default::default()).unwrap();
    Source {
        param: param.into(),
        name: name.into(),
        bytes: fgb(ds.into_resolved_layers().remove(0)),
    }
}
fn go(name: &str, a: Value, s: Vec<Source>) -> Result<(Done, Layer), String> {
    let d = run(name, &a, 2180, s, Vec::new(), None, &|| false)?;
    let ds = terrio::memory::open_vector_bytes(d.bytes.clone(), "w.fgb", &Default::default());
    Ok((d, ds.unwrap().into_resolved_layers().remove(0)))
}
fn col(l: &Layer, f: &terrio::Feature, name: &str) -> FieldValue {
    f.attributes[l.schema.field_index(name).unwrap()].clone()
}
fn num(l: &Layer, f: &terrio::Feature, name: &str) -> f64 {
    col(l, f, name).as_f64().unwrap()
}
fn word(l: &Layer, f: &terrio::Feature, name: &str) -> String {
    match col(l, f, name) {
        FieldValue::Text(s) => s,
        v => panic!("{v:?}"),
    }
}
fn length(g: &Geometry) -> f64 {
    let of = |l: &[terrio::vector::Coord]| {
        l.windows(2)
            .map(|w| (w[0].x - w[1].x).hypot(w[0].y - w[1].y))
            .sum::<f64>()
    };
    match g {
        Geometry::LineString(l) => of(l),
        Geometry::MultiLineString(m) => m.iter().map(|l| of(l)).sum(),
        g => panic!("{g:?}"),
    }
}
fn net() -> Vec<Source> {
    vec![
        file("warstwa", "sieci.geojson"),
        file("punkty", "punkty-sieci.geojson"),
    ]
}

#[test]
fn routes_agree_with_qgis() {
    let want: Value = serde_json::from_slice(&data("sieci.json")).unwrap();
    for (kind, extra) in [
        ("dlugosc", json!({})),
        (
            "czas",
            json!({ "koszt": "czas", "pole_predkosci": "v", "pole_kierunku": "kier", "w_przod": "zgodnie", "w_tyl": "pod prąd" }),
        ),
    ] {
        let mut seen = 0;
        // Cele to te same punkty: macierz wszystkich połączeń.
        let mut a = json!({ "nazwa": "n", "nazwa_celu": "n", "ile": 10 });
        a.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        let mut s = net();
        s.push(file("cele", "punkty-sieci.geojson"));
        let (_, l) = go("najblizszy_cel", a, s).unwrap();
        for f in &l.features {
            let (from, to) = (word(&l, f, "od"), word(&l, f, "do"));
            if from == to {
                assert_eq!(num(&l, f, "dlugosc"), 0.0);
                continue;
            }
            let w = &want[kind][format!("{from}-{to}")];
            let (cost, len) = (w[0].as_f64().unwrap(), w[1].as_f64().unwrap());
            let ours = num(&l, f, "dlugosc");
            assert!((length(f.geometry.as_ref().unwrap()) - ours).abs() < 1e-3);
            if kind == "czas" {
                // QGIS podaje godziny.
                let t = num(&l, f, "czas_min");
                assert!(
                    (t - cost * 60.0).abs() < 2e-4,
                    "{from}-{to}: {t} {}",
                    cost * 60.0
                );
            }
            assert!(
                (ours - len).abs() < 2e-3,
                "{kind} {from}-{to}: {ours} {len}"
            );
            seen += 1;
        }
        let all = want[kind].as_object().unwrap().values();
        assert_eq!(seen, all.filter(|v| !v.is_null()).count(), "{kind}");
    }
}

#[test]
fn service_area_agrees_with_dense_graph() {
    let want: Value = serde_json::from_slice(&data("sieci.json")).unwrap();
    let a = json!({ "nazwa": "n", "progi": "300", "podzial": false });
    let (_, l) = go("zasieg_sieci", a, net()).unwrap();
    for f in &l.features {
        let name = word(&l, f, "punkt");
        let (ours, w) = (
            num(&l, f, "dlugosc"),
            want["zasieg"][&name].as_f64().unwrap(),
        );
        assert!((ours - w).abs() < 0.3, "{name}: {ours} {w}");
    }
    // Podział na dwa progi: razem ta sama długość, a każde miejsce tylko raz.
    let (_, one) = go(
        "zasieg_sieci",
        json!({ "progi": "300", "podzial": true }),
        net(),
    )
    .unwrap();
    let (_, two) = go(
        "zasieg_sieci",
        json!({ "progi": "300; 120,5", "podzial": true }),
        net(),
    )
    .unwrap();
    let sum = |l: &Layer| l.features.iter().map(|f| num(l, f, "dlugosc")).sum::<f64>();
    assert!((sum(&one) - sum(&two)).abs() < 1e-2);
    assert!(two.features.len() > one.features.len());
    let (_, o) = go(
        "zasieg_sieci",
        json!({ "progi": "200;400", "wynik": "obszar" }),
        net(),
    )
    .unwrap();
    assert_eq!(num(&o, &o.features[0], "do"), 400.0, "większe pod spodem");
}

/// Kratownica 3 × 3 co 100 m: poziome co wiersz, pionowe co kolumnę, bez wspólnych wierzchołków w środku.
fn lattice() -> Vec<u8> {
    let mut l = Layer::new("s").with_epsg(2180);
    l.add_field(FieldDef::new("id", FieldType::Integer));
    for i in 0..3 {
        let v = f64::from(i) * 100.0;
        for g in [[(0.0, v), (200.0, v)], [(v, 0.0), (v, 200.0)]] {
            let c = g
                .iter()
                .map(|p| terrio::vector::Coord::xy(p.0, p.1))
                .collect();
            l.add_feature(
                Some(Geometry::LineString(c)),
                &[("id", FieldValue::Integer(i.into()))],
            )
            .unwrap();
        }
    }
    fgb(l)
}
fn spots(p: &[(f64, f64)]) -> Vec<u8> {
    let mut l = Layer::new("p").with_epsg(2180);
    l.add_field(FieldDef::new("id", FieldType::Integer));
    for (i, p) in p.iter().enumerate() {
        l.add_feature(
            Some(Geometry::point(p.0, p.1)),
            &[("id", FieldValue::Integer(i as i64))],
        )
        .unwrap();
    }
    fgb(l)
}
fn src(param: &str, bytes: Vec<u8>) -> Source {
    Source {
        param: param.into(),
        name: param.into(),
        bytes,
    }
}

#[test]
fn crossings_order_and_parts() {
    let ends = || {
        src(
            "punkty",
            spots(&[(103.0, 150.0), (200.0, 50.0), (0.0, 0.0)]),
        )
    };
    let go2 = |a: Value| go("trasa", a, vec![src("warstwa", lattice()), ends()]);
    // Środkowe linie przecinają się bez węzła: bez opcji trasa idzie dookoła.
    let (_, l) = go2(json!({})).unwrap();
    assert_eq!(l.features.len(), 2);
    let (d, l) = go2(json!({ "przeciecia": true })).unwrap();
    assert_eq!(num(&l, &l.features[0], "dlugosc"), 200.0);
    assert_eq!(d.notes, ["Razem 0,450 km"]);
    // Najkrótsza kolejność z powrotem i trasa z pierwszego do każdego.
    let (_, l) = go2(json!({ "przeciecia": true, "kolejnosc": "gwiazda" })).unwrap();
    assert!(l.features.iter().all(|f| word(&l, f, "od") == "1"));
    let (_, l) =
        go2(json!({ "przeciecia": true, "kolejnosc": "najkrotsza", "powrot": true })).unwrap();
    assert_eq!(l.features.len(), 3);
    assert_eq!(word(&l, &l.features[2], "do"), "1");
    // Punkt daleko od sieci.
    let e = go2(json!({ "odleglosc": 1 })).unwrap();
    assert!(
        e.0.notes
            .iter()
            .any(|n| n.contains("za daleko od sieci, pominięte: 1")),
        "{:?}",
        e.0.notes
    );

    // Osobna linia to druga część sieci.
    let mut l = Layer::new("s").with_epsg(2180);
    for g in [
        [(0.0, 0.0), (10.0, 0.0)],
        [(5.0, 0.0), (5.0, 7.0)],
        [(5.0, 7.5), (5.0, 9.0)],
    ] {
        let c = g
            .iter()
            .map(|p| terrio::vector::Coord::xy(p.0, p.1))
            .collect();
        l.add_feature(Some(Geometry::LineString(c)), &[]).unwrap();
    }
    let b = fgb(l);
    let part = |a: Value| {
        let (d, l) = go("spojnosc_sieci", a, vec![src("warstwa", b.clone())]).unwrap();
        let v: Vec<f64> = l
            .features
            .iter()
            .map(|f| num(&l, f, "czesc_sieci"))
            .collect();
        (v, d.notes)
    };
    let (v, notes) = part(json!({}));
    assert_eq!(v, [1.0, 1.0, 2.0], "{notes:?}");
    assert_eq!(part(json!({ "tolerancja": 0.6 })).0, [1.0, 1.0, 1.0]);
}

/// Gładka powierzchnia z 40 punktów: mały błąd w punktach i rozsądna ocena dokładności.
#[test]
fn kriging_follows_smooth_surface() {
    let mut seed = 5u64;
    let mut rnd = || {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 33) as f64 / f64::from(1u32 << 31)
    };
    let pts: Vec<[f64; 3]> = (0..40)
        .map(|_| {
            let (x, y) = (637000.0 + rnd() * 200.0, 486000.0 + rnd() * 100.0);
            [
                x,
                y,
                100.0 + 10.0 * (x / 40.0).sin() + 5.0 * (y / 30.0).cos(),
            ]
        })
        .collect();
    let mut l = Layer::new("p").with_epsg(2180);
    l.add_field(FieldDef::new("h", FieldType::Float));
    for p in &pts {
        l.add_feature(
            Some(Geometry::point(p[0], p[1])),
            &[("h", FieldValue::Float(p[2]))],
        )
        .unwrap();
    }
    let b = fgb(l);
    let made = |a: Value| {
        run(
            "kriging",
            &a,
            2180,
            vec![src("warstwa", b.clone())],
            Vec::new(),
            None,
            &|| false,
        )
        .unwrap()
    };
    let d = made(json!({ "pole": "h", "komorka": 5, "sasiadow": 40, "model": "sferyczny" }));
    assert!(
        d.notes[0].starts_with("Wariogram sferyczny: samorodek "),
        "{:?}",
        d.notes
    );
    let mut r = pikieta_grid::Raster::open_bytes(d.bytes, "k.tif", None).unwrap();
    // W punktach pomiaru komórka obok ma wartość bliską pomiarowi, a wszystko mieści się w sensownym zakresie.
    let at: Vec<[f64; 2]> = pts.iter().map(|p| [p[0], p[1]]).collect();
    let v = r.values(1, &at, 2180).unwrap();
    let miss = v
        .iter()
        .zip(&pts)
        .map(|(v, p)| (v - p[2]).powi(2))
        .sum::<f64>()
        / v.len() as f64;
    assert!(miss.sqrt() < 1.0, "{}", miss.sqrt());
    let e = made(json!({ "pole": "h", "komorka": 5, "wynik": "blad", "zasieg": 15 }));
    let mut e = pikieta_grid::Raster::open_bytes(e.bytes, "k.tif", None).unwrap();
    let s = e.stats(1).unwrap();
    assert!(s.min >= 0.0 && s.max < 20.0, "{s:?}");
}
