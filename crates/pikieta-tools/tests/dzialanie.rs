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
