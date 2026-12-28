//! Zachowanie narzędzi: sprawdzanie parametrów, naprawa, SQL i komunikaty.

use pikieta_grid::Raster;
use pikieta_tools::registry::{check, describe, find, TOOLS};
use pikieta_tools::{run, sql_names, Done, Grid, Source};
use serde_json::{json, Value};
use terrio::{FieldDef, FieldType, FieldValue, Geometry, Layer};

fn source(param: &str, name: &str, l: Layer) -> Source {
    let mut o = terrio::VectorWriteOptions::default();
    o.flatgeobuf.spatial_index = false;
    let bytes = terrio::memory::write_vector_bytes(&[l], "x.fgb", &o).unwrap();
    Source {
        param: param.into(),
        name: name.into(),
        bytes,
    }
}

fn polygon(points: &[(f64, f64)]) -> Geometry {
    Geometry::polygon(
        points
            .iter()
            .map(|p| terrio::vector::Coord::xy(p.0, p.1))
            .collect(),
        Vec::new(),
    )
}

fn plots(list: Vec<(Geometry, i64, &str)>) -> Layer {
    let mut l = Layer::new("d").with_epsg(2180);
    l.add_field(FieldDef::new("pow", FieldType::Integer));
    l.add_field(FieldDef::new("nazwa", FieldType::Text));
    for (g, n, t) in list {
        l.add_feature(
            Some(g),
            &[
                ("pow", FieldValue::Integer(n)),
                ("nazwa", FieldValue::Text(t.into())),
            ],
        )
        .unwrap();
    }
    l
}

fn squares() -> Layer {
    let sq = |x: f64| polygon(&[(x, 0.0), (x + 10.0, 0.0), (x + 10.0, 10.0), (x, 10.0)]);
    plots(vec![
        (sq(0.0), 5, "Łąka"),
        (sq(10.0), 7, "Las"),
        (sq(100.0), 9, "Łąka"),
    ])
}

fn go(name: &str, a: Value, s: Vec<Source>) -> Result<(Done, Layer), String> {
    let d = run(name, &a, 2180, s, Vec::new(), None, &|| false)?;
    let ds = terrio::memory::open_vector_bytes(d.bytes.clone(), "w.fgb", &Default::default());
    Ok((d, ds.unwrap().into_resolved_layers().remove(0)))
}

#[test]
fn arguments_are_checked_the_same_way() {
    let t = find("bufor").unwrap();
    assert_eq!(
        check(t, &json!({ "odleglosc": "12,5" })).unwrap(),
        json!({ "odleglosc": 12.5, "polacz": false, "segmenty": 16.0 })
    );
    let bad = |n: &str, a: Value| check(find(n).unwrap(), &a).unwrap_err();
    assert_eq!(
        bad("bufor", json!({ "odleglosc": "x" })),
        "Odległość [m]: to nie jest liczba."
    );
    assert_eq!(
        bad("bufor", json!({ "segmenty": 0 })),
        "Odcinków na ćwierć okręgu: najmniej 1."
    );
    assert_eq!(
        bad("bufor", json!({ "inne": 1 })),
        "Narzędzie bufor nie ma parametru inne."
    );
    assert!(bad("uprosc", json!({ "metoda": "zla" })).contains("osobno, wspolne"));
    // Odległość jest potrzebna tylko przy warunku „nie dalej niż”.
    assert!(check(find("wybierz").unwrap(), &json!({})).is_ok());
    assert_eq!(
        bad("wybierz", json!({ "relacja": "odleglosc" })),
        "Odległość [m]: podaj wartość."
    );
    assert_eq!(
        check(
            find("statystyki_strefowe").unwrap(),
            &json!({ "statystyki": "mean, max" })
        )
        .unwrap()["statystyki"],
        json!(["mean", "max"])
    );
}

#[test]
fn registry_is_consistent() {
    for t in TOOLS {
        for p in t.params {
            assert!(
                p.default.is_empty() || !p.default_value().is_null(),
                "{} {}",
                t.name,
                p.name
            );
            let named = match p.kind {
                pikieta_tools::registry::Kind::Field { of, .. }
                | pikieta_tools::registry::Kind::Fields { of, .. }
                | pikieta_tools::registry::Kind::Sql { of } => Some(of),
                _ => p.when.map(|w| w.0),
            };
            if let Some(n) = named {
                assert!(
                    t.params.iter().any(|q| q.name == n),
                    "{} {}",
                    t.name,
                    p.name
                );
            }
        }
    }
    // Formularze w programie powstają z tego pliku. Po zmianie rejestru: `PIKIETA_ZAPISZ=1 cargo test -p pikieta-tools`.
    let path = format!(
        "{}/../../app/src/lib/tools.json",
        env!("CARGO_MANIFEST_DIR")
    );
    let now = serde_json::to_string_pretty(&describe()).unwrap() + "\n";
    if std::env::var("PIKIETA_ZAPISZ").is_ok() {
        std::fs::write(&path, &now).unwrap();
    }
    assert!(
        std::fs::read_to_string(&path).unwrap_or_default() == now,
        "app/src/lib/tools.json jest nieaktualny"
    );
}

#[test]
fn invalid_geometry_is_repaired_with_a_note() {
    // Klepsydra: samoprzecięcie w (5, 5).
    let bow = plots(vec![(
        polygon(&[(0.0, 0.0), (10.0, 10.0), (10.0, 0.0), (0.0, 10.0)]),
        1,
        "x",
    )]);
    let (d, l) = go(
        "bufor",
        json!({ "odleglosc": 1 }),
        vec![source("warstwa", "dzialki", bow.clone())],
    )
    .unwrap();
    assert_eq!(l.features.len(), 1);
    assert!(
        d.notes[0].contains("naprawiono geometrię na czas obliczeń, obiektów: 1"),
        "{:?}",
        d.notes
    );
    let (d, _) = go("napraw", json!({}), vec![source("warstwa", "dzialki", bow)]).unwrap();
    assert_eq!(d.notes, ["Zmienione obiekty: 1"]);
    assert_eq!((d.count, d.name.as_str()), (1, "dzialki_napraw"));
}

#[test]
fn sql_reads_layers_by_name() {
    assert_eq!(
        sql_names(&[
            "Działki.gml".into(),
            "działki.shp".into(),
            "2024 rok".into()
        ]),
        ["działki", "działki_2", "_2024_rok"]
    );
    let s = || vec![source("warstwy", "Działki.gml", squares())];
    let q = |t: &str| go("sql", json!({ "zapytanie": t }), s());
    let (_, l) =
        q("SELECT nazwa, ST_Area(geometry) AS m2 FROM działki WHERE pow > 5 ORDER BY pow DESC;")
            .unwrap();
    assert_eq!(l.features.len(), 2);
    assert_eq!(
        l.features[0].attributes,
        [FieldValue::Text("Łąka".into()), FieldValue::Float(100.0)]
    );
    assert!(l.features[0].geometry.is_some());
    // Zestawienie nie ma geometrii.
    let (_, l) =
        q("SELECT nazwa, COUNT(*) AS n, SUM(pow) AS s FROM działki GROUP BY nazwa ORDER BY nazwa")
            .unwrap();
    assert_eq!(l.features.len(), 2);
    assert!(l.features.iter().all(|f| f.geometry.is_none()));
    assert!(q("DELETE FROM działki").unwrap_err().contains("SELECT"));
    assert!(q("SELECT x FROM inna")
        .unwrap_err()
        .contains("Warstwy: działki"));
}

#[test]
fn field_types_survive() {
    let mut l = Layer::new("d").with_epsg(2180);
    for (n, t) in [
        ("i", FieldType::Integer),
        ("r", FieldType::Float),
        ("b", FieldType::Boolean),
        ("d", FieldType::Date),
        ("t", FieldType::DateTime),
    ] {
        l.add_field(FieldDef::new(n, t));
    }
    let v = [
        ("i", FieldValue::Integer(1)),
        ("r", FieldValue::Float(1.5)),
        ("b", FieldValue::Boolean(true)),
        ("d", FieldValue::Date("2024-02-29".into())),
        ("t", FieldValue::DateTime("2024-02-29T10:00:00".into())),
    ];
    l.add_feature(Some(Geometry::point(1.0, 2.0)), &v).unwrap();
    let (_, r) = go("bufor", json!({}), vec![source("warstwa", "p", l)]).unwrap();
    let kinds: Vec<FieldType> = r.schema.fields().iter().map(|f| f.field_type).collect();
    println!("{kinds:?} {:?}", r.features[0].attributes);
    assert_eq!(
        kinds[..3],
        [FieldType::Integer, FieldType::Float, FieldType::Boolean]
    );
    // FlatGeobuf nie ma osobnego typu daty bez godziny.
    assert_eq!(kinds[4], FieldType::DateTime);
}

#[test]
fn messages() {
    let s = || vec![source("warstwa", "dzialki", squares())];
    let points = || {
        let mut l = Layer::new("p").with_epsg(2180);
        l.add_feature(Some(Geometry::point(500.0, 500.0)), &[])
            .unwrap();
        source("druga", "punkty", l)
    };
    assert_eq!(
        go("wybierz", json!({}), s()).unwrap_err(),
        "Druga warstwa: podaj wartość."
    );
    let mut two = s();
    two.push(points());
    let e = go("wybierz", json!({}), two).unwrap_err();
    assert_eq!(
        e,
        "Wynik jest pusty: żaden obiekt nie spełnia warunków. Wybrano obiektów: 0 z 3."
    );
    let mut two = s();
    two.push(points());
    assert_eq!(
        go("suma", json!({}), two).unwrap_err(),
        "Warstwa punkty nie ma wieloboków."
    );
    let stopped = run(
        "wybierz",
        &json!({}),
        2180,
        {
            let mut v = s();
            v.push(points());
            v
        },
        Vec::new(),
        None,
        &|| true,
    );
    assert_eq!(stopped.unwrap_err(), "Przerwano.");
}

#[test]
fn geometry_tools() {
    let s = |l: Layer| vec![source("warstwa", "d", l)];
    // Litera L: środek ciężkości leży poza nią, punkt wewnętrzny nie.
    let l_shape = plots(vec![(
        polygon(&[
            (0.0, 0.0),
            (10.0, 0.0),
            (10.0, 1.0),
            (1.0, 1.0),
            (1.0, 10.0),
            (0.0, 10.0),
        ]),
        1,
        "L",
    )]);
    let at = |a: Value| match go("centroidy", a, s(l_shape.clone())).unwrap().1.features[0].geometry
    {
        Some(Geometry::Point(ref c)) => (c.x, c.y),
        _ => panic!(),
    };
    let (x, y) = at(json!({}));
    assert!(x > 1.0 && y > 1.0);
    let (x, y) = at(json!({ "wewnatrz": true }));
    assert!((0.0..=10.0).contains(&x) && (y <= 1.0 || x <= 1.0));

    let (_, m) = go("pomiary", json!({}), s(squares())).unwrap();
    assert_eq!(
        m.features[1].attributes[2..],
        [100.0, 40.0, 5.0, 15.0].map(FieldValue::Float)
    );

    // Rozpuszczenie łączy dwa stykające się kwadraty, trzeci zostaje osobną częścią.
    let (_, one) = go("rozpusc", json!({}), s(squares())).unwrap();
    assert_eq!(one.features.len(), 1);
    let (_, parts) = go("rozpusc", json!({ "rozdziel": true }), s(squares())).unwrap();
    assert_eq!(parts.features.len(), 2);
    let (_, v) = go("wierzcholki", json!({}), s(squares())).unwrap();
    assert_eq!(v.schema.fields().last().unwrap().name, "nr");
    for how in ["osobno", "wspolne"] {
        let (_, u) = go(
            "uprosc",
            json!({ "tolerancja": 0.5, "metoda": how }),
            s(squares()),
        )
        .unwrap();
        assert_eq!(u.features.len(), 3, "{how}");
    }
}

fn grid<'a>(param: &str, raster: &'a mut Raster) -> Grid<'a> {
    Grid {
        param: param.into(),
        name: "teren.tif".into(),
        raster,
    }
}

#[test]
fn raster_outputs() {
    let open = |f: &str| {
        Raster::open_path(
            &format!(
                "{}/../pikieta-grid/tests/data/{f}",
                env!("CARGO_MANIFEST_DIR")
            ),
            None,
        )
        .unwrap()
    };
    let (mut a, mut b) = (open("teren.tif"), open("teren.tif"));
    let mut plot = squares();
    plot.features.truncate(1);
    plot.features[0].geometry = Some(polygon(&[
        (637100.0, 486700.0),
        (637200.0, 486700.0),
        (637200.0, 486800.0),
        (637100.0, 486800.0),
    ]));
    let d = run(
        "rasteryzuj",
        &json!({ "wartosc": 3 }),
        2180,
        vec![source("warstwa", "d", plot)],
        vec![grid("wzor", &mut a)],
        None,
        &|| false,
    )
    .unwrap();
    // Ta sama siatka co we wzorze, więc kalkulator może użyć obu.
    let mut m = Raster::open_bytes(d.bytes, "m.tif", None).unwrap();
    assert_eq!((m.extent(), m.cell()), (b.extent(), b.cell()));
    let g = vec![grid("rastry", &mut b), grid("rastry", &mut m)];
    let d = run(
        "kalkulator_rastrow",
        &json!({ "wyrazenie": "A * 0 + B" }),
        2180,
        Vec::new(),
        g,
        None,
        &|| false,
    )
    .unwrap();
    let mut r = Raster::open_bytes(d.bytes, "r.tif", None).unwrap();
    assert_eq!(r.values(1, &[[637150.0, 486750.0]], 2180).unwrap()[0], 3.0);
    let d = run(
        "teren",
        &json!({}),
        2180,
        Vec::new(),
        vec![grid("raster", &mut a)],
        None,
        &|| false,
    )
    .unwrap();
    assert_eq!((d.ext, d.name.as_str()), ("tif", "teren_teren"));
    let d = run(
        "warstwice",
        &json!({ "odstep": 2.5 }),
        2180,
        Vec::new(),
        vec![grid("raster", &mut a)],
        None,
        &|| false,
    )
    .unwrap();
    assert_eq!(d.count, 57);
    let e = run(
        "wektoryzuj",
        &json!({ "kanal": 5 }),
        2180,
        Vec::new(),
        vec![grid("raster", &mut a)],
        None,
        &|| false,
    );
    assert_eq!(e.unwrap_err(), "Raster ma kanałów: 1.");
}

fn line(points: &[(f64, f64)]) -> Geometry {
    Geometry::LineString(
        points
            .iter()
            .map(|p| terrio::vector::Coord::xy(p.0, p.1))
            .collect(),
    )
}
fn point(x: f64, y: f64) -> Geometry {
    Geometry::point(x, y)
}
fn rect(x: f64, y: f64, w: f64, h: f64) -> Geometry {
    polygon(&[(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)])
}
fn one(name: &str, a: Value, l: Layer) -> (Done, Layer) {
    go(name, a, vec![source("warstwa", "d", l)]).unwrap()
}
fn values(l: &Layer, name: &str) -> Vec<FieldValue> {
    let k = l.schema.field_index(name).unwrap();
    l.features.iter().map(|f| f.attributes[k].clone()).collect()
}

#[test]
fn topology_finds_overlaps_gaps_and_loose_vertices() {
    // Kwadraty wokół dziury 2 × 2; prawy zachodzi na dolny pasem 1 × 1, a dolny nie ma wierzchołka przy (4, 0).
    let l = plots(vec![
        (rect(0.0, 0.0, 6.0, 2.0), 1, "dolny"),
        (rect(0.0, 4.0, 6.0, 2.0), 2, "górny"),
        (rect(0.0, 2.0, 2.0, 2.0), 3, "lewy"),
        (rect(4.0, 1.0, 2.0, 3.0), 4, "prawy"),
    ]);
    let (d, r) = one("topologia", json!({}), l.clone());
    assert!(
        d.notes.iter().any(|n| n.contains("luka: 1")),
        "{:?}",
        d.notes
    );
    let kinds = values(&r, "blad");
    let count = |t: &str| {
        let t = FieldValue::Text(t.into());
        kinds.iter().filter(|k| **k == t).count()
    };
    assert_eq!((count("nakładanie"), count("luka")), (1, 1));
    // (2, 2) i (6, 1) na dolnym, (2, 4) i (4, 4) na górnym, (6, 2) na prawym.
    assert_eq!(count("wierzchołek bez pary"), 5, "{:?}", d.notes);
    let (_, r) = one(
        "topologia",
        json!({ "postac": "obszary", "bledy": ["nakladanie", "luki"] }),
        l,
    );
    let mut a: Vec<f64> = values(&r, "pow_m2")
        .iter()
        .filter_map(FieldValue::as_f64)
        .collect();
    a.sort_by(f64::total_cmp);
    assert_eq!(a, [2.0, 4.0]);
    // Czysta warstwa kończy się jasnym komunikatem.
    let ok = plots(vec![
        (rect(0.0, 0.0, 5.0, 5.0), 1, "a"),
        (rect(5.0, 0.0, 5.0, 5.0), 2, "b"),
    ]);
    let e = go("topologia", json!({}), vec![source("warstwa", "d", ok)]);
    assert_eq!(e.unwrap_err(), "Nie znaleziono żadnych błędów.");
}

#[test]
fn merging_layers_and_lines() {
    let mut other = Layer::new("x").with_epsg(2180);
    other.add_field(FieldDef::new("POW", FieldType::Text));
    other.add_field(FieldDef::new("uwagi", FieldType::Text));
    other
        .add_feature(
            Some(point(1.0, 2.0)),
            &[
                ("POW", FieldValue::Text("duża".into())),
                ("uwagi", FieldValue::Null),
            ],
        )
        .unwrap();
    let s = vec![
        source("warstwy", "a", squares()),
        source("warstwy", "b", other),
    ];
    let (d, l) = go("polacz_warstwy", json!({}), s).unwrap();
    assert_eq!(d.count, 4);
    let names: Vec<&str> = l.schema.fields().iter().map(|f| f.name.as_str()).collect();
    assert_eq!(names, ["warstwa", "pow", "nazwa", "uwagi"]);
    assert_eq!(values(&l, "pow")[0], FieldValue::Text("5".into()));
    assert_eq!(values(&l, "warstwa")[3], FieldValue::Text("b".into()));
    assert!(d.notes[0].contains("jako tekst: pow"));

    // Trzy odcinki w łańcuchu (środkowy odwrócony), odnoga i pętla.
    let l = plots(vec![
        (line(&[(0.0, 0.0), (1.0, 0.0)]), 1, "a"),
        (line(&[(2.0, 0.0), (1.0, 0.0)]), 1, "a"),
        (line(&[(2.0, 0.0), (3.0, 0.0)]), 1, "a"),
        (line(&[(3.0, 0.0), (4.0, 1.0)]), 1, "b"),
        (line(&[(3.0, 0.0), (4.0, -1.0)]), 1, "b"),
        (line(&[(9.0, 9.0), (10.0, 9.0), (10.0, 10.0)]), 1, "c"),
        (line(&[(10.0, 10.0), (9.0, 9.0)]), 1, "c"),
    ]);
    let (_, r) = one("polacz_linie", json!({}), l.clone());
    let mut n: Vec<i64> = values(&r, "liczba")
        .iter()
        .filter_map(FieldValue::as_i64)
        .collect();
    n.sort_unstable();
    assert_eq!(n, [1, 1, 2, 3]);
    let (_, r) = one("polacz_linie", json!({ "pola": ["nazwa"] }), l);
    assert_eq!(r.features.len(), 3);
    // Punkty kontrolne pętli zostają.
    let (_, r) = one("zbierz", json!({ "pola": ["nazwa"] }), squares());
    assert_eq!(values(&r, "liczba"), [2, 1].map(FieldValue::Integer));
    assert!(matches!(
        r.features[0].geometry,
        Some(Geometry::MultiPolygon(_))
    ));
}

#[test]
fn points_into_lines_in_natural_order() {
    let l = plots(
        [("10", 3.0), ("2", 1.0), ("9a", 2.0), ("1", 0.0)]
            .iter()
            .map(|(t, x)| (point(*x, x * x), 1, *t))
            .collect(),
    );
    let (_, r) = one(
        "punkty_na_linie",
        json!({ "kolejnosc": "nazwa" }),
        l.clone(),
    );
    let x: Vec<f64> = r.features[0]
        .geometry
        .as_ref()
        .unwrap()
        .all_coords()
        .iter()
        .map(|c| c.x)
        .collect();
    assert_eq!(x, [0.0, 1.0, 2.0, 3.0]);
    let (_, r) = one("punkty_na_linie", json!({ "zamknij": true }), l);
    assert!(matches!(
        r.features[0].geometry,
        Some(Geometry::Polygon { .. })
    ));
}

#[test]
fn grids_and_random_points() {
    let l = plots(vec![(rect(105.0, 205.0, 190.0, 90.0), 1, "x")]);
    let (d, r) = one("siatka", json!({}), l.clone());
    assert_eq!(d.count, 2);
    let b = r.clone().bbox().unwrap();
    assert_eq!(
        (b.min_x, b.min_y, b.max_x, b.max_y),
        (100.0, 200.0, 300.0, 300.0)
    );
    let n = |a: Value| one("siatka", a, l.clone()).0.count;
    assert_eq!(n(json!({ "ksztalt": "punkty" })), 6);
    assert_eq!(n(json!({ "ksztalt": "linie" })), 5);
    // Trójkąty pokrywają cały zasięg bez nakładek i mają równe pola.
    let (d, r) = one(
        "siatka",
        json!({ "ksztalt": "trojkaty", "odstep": 40 }),
        l.clone(),
    );
    let b = r.clone().bbox().unwrap();
    assert!(b.min_x <= 105.0 && b.min_y <= 205.0 && b.max_x >= 295.0 && b.max_y >= 295.0);
    let one_area = 40.0 * 40.0 * 3f64.sqrt() / 4.0;
    for f in &r.features {
        let c = f.geometry.as_ref().unwrap().all_coords();
        let s = (c[1].x - c[0].x) * (c[2].y - c[0].y) - (c[2].x - c[0].x) * (c[1].y - c[0].y);
        assert!((s.abs() / 2.0 - one_area).abs() < 1e-6);
    }
    let whole = plots(vec![(rect(105.0, 205.0, 190.0, 90.0), 1, "x")]);
    let (_, cut) = {
        let s = vec![source("warstwa", "a", whole), source("maska", "b", r)];
        go("przytnij", json!({}), s).unwrap()
    };
    let c = cut.features[0].geometry.as_ref().unwrap().all_coords();
    let area: f64 = (0..c.len())
        .map(|i| (&c[i], &c[(i + 1) % c.len()]))
        .map(|(p, q)| (p.x - 100.0) * (q.y - 200.0) - (q.x - 100.0) * (p.y - 200.0))
        .sum();
    assert!(
        (area.abs() / 2.0 - 190.0 * 90.0).abs() < 1e-3,
        "{area} {}",
        d.count
    );
    assert_eq!(n(json!({ "wyrownaj": false, "odstep": 95 })), 2);
    let a = json!({ "liczba": 20, "odstep": 5, "ziarno": 3 });
    let (_, a1) = one("losowe_punkty", a.clone(), l.clone());
    let (_, a2) = one("losowe_punkty", a, l.clone());
    assert_eq!(a1.features.len(), 20);
    assert_eq!(format!("{:?}", a1.features), format!("{:?}", a2.features));
    let (d, _) = one(
        "losowe_punkty",
        json!({ "liczba": 50, "odstep": 100 }),
        l.clone(),
    );
    assert!(d.count < 10 && d.notes[0].starts_with("Nie zmieściło się"));
    assert!(go(
        "siatka",
        json!({ "odstep": 0.001 }),
        vec![source("warstwa", "d", l)]
    )
    .unwrap_err()
    .contains("Zwiększ odstęp"));
}

#[test]
fn moving_and_calculating() {
    let l = plots(vec![(line(&[(0.0, 0.0), (0.0, 10.0)]), 4, "x")]);
    // 100 gradów w prawo: kierunek na północ staje się kierunkiem na wschód.
    let a = json!({ "obrot": 100, "skala": 2, "wschod": 100, "polnoc": 1000 });
    let (_, r) = one("przeksztalc", a, l.clone());
    let c = r.features[0].geometry.as_ref().unwrap().all_coords();
    let close = |a: f64, b: f64| (a - b).abs() < 1e-9;
    assert!(close(c[0].x, 90.0) && close(c[0].y, 1005.0), "{c:?}");
    assert!(close(c[1].x, 110.0) && close(c[1].y, 1005.0), "{c:?}");
    let calc = |a: Value| one("oblicz_pole", a, l.clone()).1;
    let r = calc(json!({ "pole": "pow", "wyrazenie": "\"pow\" * 1.5" }));
    assert_eq!(values(&r, "pow"), [FieldValue::Float(6.0)]);
    let r = calc(json!({ "pole": "dl", "wyrazenie": "$length", "rodzaj": "calkowita" }));
    assert_eq!(values(&r, "dl"), [FieldValue::Integer(10)]);
    let r = calc(json!({ "pole": "t", "wyrazenie": "'nr ' || \"nazwa\"" }));
    assert_eq!(values(&r, "t"), [FieldValue::Text("nr x".into())]);
    let e = go(
        "filtruj",
        json!({ "warunek": "\"brak\" = 1" }),
        vec![source("warstwa", "d", l)],
    );
    assert_eq!(e.unwrap_err(), "Warstwa d nie ma pola brak.");
}

#[test]
fn duplicates_ignore_start_and_direction() {
    let l = plots(vec![
        (rect(0.0, 0.0, 5.0, 5.0), 1, "a"),
        (
            polygon(&[(5.0, 5.0), (5.0, 0.0), (0.0, 0.0), (0.0, 5.0), (5.0, 5.0)]),
            2,
            "b",
        ),
        (rect(0.0, 0.0, 5.0, 6.0), 3, "a"),
    ]);
    let (d, _) = one("duplikaty", json!({}), l.clone());
    assert_eq!(
        (d.count, d.notes[0].as_str()),
        (2, "Usunięte powtórzenia: 1")
    );
    let (_, r) = one(
        "duplikaty",
        json!({ "wedlug": "pola", "pola": ["nazwa"] }),
        l,
    );
    assert_eq!(values(&r, "pow"), [1, 2].map(FieldValue::Integer));
}

fn small(epsg: u32, x: f64, v: &[f32]) -> Raster {
    let g = |i: usize| rect(x + i as f64, 0.0, 1.0, 1.0);
    let l = plots(
        v.iter()
            .enumerate()
            .filter(|(_, v)| v.is_finite())
            .map(|(i, v)| (g(i), *v as i64, ""))
            .collect(),
    );
    let s = vec![source("warstwa", "d", l)];
    let a = json!({ "pole": "pow" });
    let d = run("rasteryzuj", &a, epsg, s, Vec::new(), None, &|| false).unwrap();
    Raster::open_bytes(d.bytes, "r.tif", None).unwrap()
}
fn g<'a>(param: &str, raster: &'a mut Raster) -> Grid<'a> {
    Grid {
        param: param.into(),
        name: "r.tif".into(),
        raster,
    }
}
fn cells(d: Done) -> Vec<f64> {
    let mut r = Raster::open_bytes(d.bytes, "r.tif", None).unwrap();
    let v = r.whole().unwrap().raster.band_to_vec_f64(0);
    v.into_iter().filter(|v| *v != -9999.0).collect()
}

#[test]
fn raster_tools() {
    let (mut a, mut b) = (
        small(2180, 0.0, &[1.0, 2.0, 3.0]),
        small(2180, 2.0, &[7.0, 8.0]),
    );
    let go = |n: &str, a: Value, s: Vec<Source>, g: Vec<Grid>| {
        run(n, &a, 2180, s, g, None, &|| false).unwrap()
    };
    let d = go(
        "polacz_rastry",
        json!({}),
        vec![],
        vec![g("rastry", &mut a), g("rastry", &mut b)],
    );
    // W komórce wspólnej wygrywa pierwszy raster.
    assert_eq!(cells(d), [1.0, 2.0, 3.0, 8.0]);
    let mask = plots(vec![(rect(0.9, -1.0, 1.0, 3.0), 1, "")]);
    let s = vec![source("maska", "m", mask)];
    let d = go("przytnij_raster", json!({}), s, vec![g("raster", &mut a)]);
    assert_eq!(cells(d), [2.0]);
    let mut c = small(2180, 0.0, &[4.0, f32::NAN, 4.0]);
    let d = go(
        "wypelnij",
        json!({ "odleglosc": 1.5 }),
        vec![],
        vec![g("raster", &mut c)],
    );
    let v = cells(d);
    assert_eq!(v, [4.0; 3]);
}

const MODEL: &str = r#"{ "format": "pikieta-model", "version": 1, "title": "Działki blisko", "about": "",
  "params": [
    { "name": "dzialki", "label": "Działki", "kind": { "type": "layer", "shape": "polygon" }, "default": null, "optional": false },
    { "name": "os", "label": "Oś", "kind": { "type": "layer", "shape": "line" }, "default": null, "optional": false },
    { "name": "odleglosc", "label": "Odległość [m]", "kind": { "type": "number", "min": 0, "max": null }, "default": 2, "optional": false }
  ],
  "steps": [
    { "tool": "bufor", "values": { "warstwa": { "param": "os" }, "odleglosc": { "param": "odleglosc" }, "polacz": true } },
    { "tool": "przytnij", "values": { "warstwa": { "param": "dzialki" }, "maska": { "step": 1 } } },
    { "tool": "sql", "names": ["dane"], "values": { "warstwy": [{ "step": 2 }], "zapytanie": "SELECT * FROM dane WHERE pow > 5" } },
    { "tool": "pomiary", "values": { "warstwa": { "step": 3 } } }
  ] }"#;

#[test]
fn model_runs_steps_in_order() {
    use pikieta_tools::model;
    let m = model::parse(MODEL).unwrap();
    assert_eq!((m.tool.name, m.tool.params.len()), ("działki_blisko", 3));
    let axis = plots(vec![(line(&[(-50.0, 0.0), (60.0, 0.0)]), 1, "")]);
    let s = || {
        vec![
            source("dzialki", "ewidencja", squares()),
            source("os", "os", axis.clone()),
        ]
    };
    let run = |a: Value, s: Vec<Source>| model::run(&m, &a, 2180, s, vec![], None, &|| false);
    let d = run(json!({}), s()).unwrap();
    assert_eq!((d.count, d.name.as_str()), (1, "ewidencja_działki_blisko"));
    let ds = terrio::memory::open_vector_bytes(d.bytes, "w.fgb", &Default::default());
    let l = ds.unwrap().into_resolved_layers().remove(0);
    assert_eq!(values(&l, "pow_m2"), [FieldValue::Float(20.0)]);
    let e = run(json!({ "odleglosc": -1 }), s()).unwrap_err();
    assert_eq!(e, "Odległość [m]: najmniej 0.");
    let e = run(json!({}), s()[..0].iter().map(|_| unreachable!()).collect());
    assert_eq!(e.unwrap_err(), "Działki: podaj wartość.");
    // Błąd w środku mówi, który krok go zgłosił.
    let bad = MODEL.replace("pow > 5", "brak > 5");
    let m = model::parse(&bad).unwrap();
    let e = model::run(&m, &json!({}), 2180, s(), vec![], None, &|| false).unwrap_err();
    assert!(e.starts_with("Krok 3 (Zapytanie SQL): "), "{e}");
}

#[test]
fn broken_models_are_refused() {
    let e = |from: &str, to: &str| {
        assert!(MODEL.contains(from));
        pikieta_tools::model::parse(&MODEL.replace(from, to)).unwrap_err()
    };
    assert!(e("pikieta-model", "inny").contains("nie jest plik modelu"));
    assert!(e("\"version\": 1", "\"version\": 2").contains("nowszej"));
    assert!(e("\"tool\": \"sql\"", "\"tool\": \"zly\"").contains("Krok 3"));
    // Krok nie może brać wyniku późniejszego ani własnego.
    assert!(e("{ \"step\": 1 }", "{ \"step\": 2 }").contains("Krok 2, Warstwa obszaru"));
    assert!(e("{ \"param\": \"os\" }", "{ \"param\": \"brak\" }").contains("Krok 1"));
    assert!(e("{ \"param\": \"os\" }", "5").contains("Krok 1"));
}

#[test]
fn model_with_rasters() {
    let text = r#"{ "format": "pikieta-model", "version": 1, "title": "Różnica", "about": "",
      "params": [
        { "name": "a", "label": "A", "kind": { "type": "raster" }, "default": null, "optional": false },
        { "name": "b", "label": "B", "kind": { "type": "raster" }, "default": null, "optional": false }
      ],
      "steps": [
        { "tool": "kalkulator_rastrow", "values": { "rastry": [{ "param": "a" }], "wyrazenie": "A * 10" } },
        { "tool": "kalkulator_rastrow", "values": { "rastry": [{ "step": 1 }, { "param": "b" }], "wyrazenie": "A - B" } }
      ] }"#;
    let m = pikieta_tools::model::parse(text).unwrap();
    let (mut a, mut b) = (small(2180, 0.0, &[1.0, 2.0]), small(2180, 0.0, &[3.0, 4.0]));
    let grids = vec![g("a", &mut a), g("b", &mut b)];
    let d = pikieta_tools::model::run(&m, &json!({}), 2180, vec![], grids, None, &|| false);
    assert_eq!(cells(d.unwrap()), [7.0, 16.0]);
}

#[test]
fn overlay_of_nearly_equal_borders() {
    // Ta sama granica w dwóch warstwach zapisana z różną dokładnością (działki i kontury): bez zaokrąglenia
    // biblioteka przerywa pracę na skrawku bez pola. Wzorzec powierzchni z GEOS.
    let a = polygon(&[
        (645328.2470000004, 252596.39800000004),
        (645353.824, 252604.3239999991),
        (645383.8569999998, 252614.67899999954),
        (645995.9380000001, 253007.125),
        (645376.1100000003, 252605.59100000001),
    ]);
    let b = polygon(&[
        (645420.3737182617, 252631.20770263672),
        (645383.8568725586, 252614.67907714844),
        (645353.8242797852, 252604.3240966797),
    ]);
    let s = vec![
        source("warstwa", "a", plots(vec![(a, 1, "a")])),
        source("druga", "b", plots(vec![(b, 2, "b")])),
    ];
    let (d, l) = go("czesc_wspolna", json!({}), s).unwrap();
    assert!(
        d.notes.iter().any(|n| n.contains("zaokrąglono")),
        "{:?}",
        d.notes
    );
    let c = l.features[0].geometry.as_ref().unwrap().all_coords();
    let o = c[0].clone();
    let area: f64 = (0..c.len())
        .map(|i| (&c[i], &c[(i + 1) % c.len()]))
        .map(|(p, q)| (p.x - o.x) * (q.y - o.y) - (q.x - o.x) * (p.y - o.y))
        .sum();
    assert!((area.abs() / 2.0 - 21.0083).abs() < 0.1, "{area}");
}
