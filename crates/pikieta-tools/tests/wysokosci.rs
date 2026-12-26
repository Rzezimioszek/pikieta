//! Wysokości i bryły: wyniki porównane ze wzorami dla prostych kształtów.

use pikieta_grid::Raster;
use pikieta_tools::{run, Done, Grid, Source};
use serde_json::{json, Value};
use terrio::vector::Coord;
use terrio::{FieldDef, FieldType, FieldValue, Geometry, Layer};

fn source(param: &str, l: Layer) -> Source {
    let mut o = terrio::VectorWriteOptions::default();
    o.flatgeobuf.spatial_index = false;
    Source {
        param: param.into(),
        name: param.into(),
        bytes: terrio::memory::write_vector_bytes(&[l], "x.fgb", &o).unwrap(),
    }
}
fn read(d: &Done) -> Layer {
    let ds = terrio::memory::open_vector_bytes(d.bytes.clone(), "w.fgb", &Default::default());
    ds.unwrap().into_resolved_layers().remove(0)
}
fn go(name: &str, a: Value, s: Vec<Source>, g: Vec<Grid>) -> Result<(Done, Layer), String> {
    let d = run(name, &a, 2180, s, g, None, &|| false)?;
    let l = read(&d);
    Ok((d, l))
}
fn layer(list: Vec<(Geometry, f64)>) -> Layer {
    let mut l = Layer::new("d").with_epsg(2180);
    l.add_field(FieldDef::new("h", FieldType::Float));
    for (g, h) in list {
        l.add_feature(Some(g), &[("h", FieldValue::Float(h))])
            .unwrap();
    }
    l
}
fn c(p: &[f64]) -> Coord {
    match p {
        [x, y, z] => Coord::xyz(*x, *y, *z),
        p => Coord::xy(p[0], p[1]),
    }
}
fn line(p: &[&[f64]]) -> Geometry {
    Geometry::LineString(p.iter().map(|p| c(p)).collect())
}
fn poly(p: &[&[f64]]) -> Geometry {
    Geometry::polygon(p.iter().map(|p| c(p)).collect(), Vec::new())
}
fn points(p: &[[f64; 3]]) -> Layer {
    layer(p.iter().map(|p| (Geometry::Point(c(p)), p[2])).collect())
}
fn zs(l: &Layer, i: usize) -> Vec<f64> {
    let g = l.features[i].geometry.as_ref().unwrap();
    g.all_coords().iter().map(|c| c.z.unwrap()).collect()
}
fn num(l: &Layer, i: usize, k: &str) -> f64 {
    l.features[i].attributes[l.schema.field_index(k).unwrap()]
        .as_f64()
        .unwrap()
}
/// Płaszczyzna H = 100 + 0,1·x + 0,2·y jako raster 1 m na kwadracie 0–40.
fn plane() -> Raster {
    sheet(0.0, 40.0, 0.0)
}
/// Ta sama płaszczyzna podniesiona o `up` na pasie od `west` do `east`.
fn sheet(west: f64, east: f64, up: f64) -> Raster {
    let h = |x: f64, y: f64| 100.0 + up + 0.1 * x + 0.2 * y;
    let p: Vec<[f64; 3]> = [(west, 0.0), (east, 0.0), (east, 40.0), (west, 40.0)]
        .iter()
        .map(|(x, y)| [*x, *y, h(*x, *y)])
        .collect();
    let a = json!({ "komorka": 1 });
    let s = vec![source("warstwa", points(&p))];
    let d = run("interpoluj", &a, 2180, s, vec![], None, &|| false).unwrap();
    Raster::open_bytes(d.bytes, "nmt.tif", None).unwrap()
}
fn grid<'a>(param: &str, raster: &'a mut Raster) -> Grid<'a> {
    Grid {
        param: param.into(),
        name: "nmt.tif".into(),
        raster,
    }
}

#[test]
fn heights_from_raster_with_extra_vertices() {
    let mut r = plane();
    let l = layer(vec![(line(&[&[5.0, 5.0], &[25.0, 5.0]]), 1.0)]);
    let a = json!({ "odstep": 5, "dodaj": 0.5 });
    let (_, out) = go(
        "wysokosci",
        a,
        vec![source("warstwa", l)],
        vec![grid("raster", &mut r)],
    )
    .unwrap();
    let z = zs(&out, 0);
    assert_eq!(z.len(), 5);
    for (i, z) in z.iter().enumerate() {
        let want = 100.0 + 0.1 * (5.0 + 5.0 * i as f64) + 1.0 + 0.5;
        assert!((z - want).abs() < 1e-3, "{z} {want}");
    }
}

#[test]
fn heights_from_several_sheets() {
    let (mut a, mut b) = (sheet(0.0, 40.0, 0.0), sheet(40.0, 80.0, 0.0));
    // Linia przez styk arkuszy (x = 40), z wierzchołkami także pół komórki od niego.
    let l = || {
        let l = layer(vec![(line(&[&[35.0, 5.3], &[45.0, 5.3]]), 1.0)]);
        vec![source("warstwa", l)]
    };
    let step = json!({ "odstep": 0.2 });
    let two = vec![grid("raster", &mut a), grid("raster", &mut b)];
    let (d, out) = go("wysokosci", step.clone(), l(), two).unwrap();
    let z = zs(&out, 0);
    assert_eq!(z.len(), 51);
    for (i, z) in z.iter().enumerate() {
        let want = 100.0 + 0.1 * (35.0 + 0.2 * i as f64) + 0.2 * 5.3;
        assert!((z - want).abs() < 1e-3, "{i}: {z} {want}");
    }
    assert!(d.notes.is_empty(), "{:?}", d.notes);
    // Sam pierwszy arkusz nie sięga za styk.
    let (d, _) = go("wysokosci", step, l(), vec![grid("raster", &mut a)]).unwrap();
    assert!(d.notes[0].starts_with("Wierzchołki bez wysokości: 2"));

    // Na zakładce liczy się raster podany wcześniej.
    let mut c = sheet(0.0, 80.0, 5.0);
    let at = || {
        vec![source(
            "warstwa",
            points(&[[20.0, 20.0, 0.0], [60.0, 20.0, 0.0]]),
        )]
    };
    let list = vec![grid("raster", &mut a), grid("raster", &mut c)];
    let (_, out) = go("probkuj", json!({ "pole": "nmt" }), at(), list).unwrap();
    assert!((num(&out, 0, "nmt") - 106.0).abs() < 1e-3);
    assert!((num(&out, 1, "nmt") - 115.0).abs() < 1e-3);

    // Objętość między powierzchniami, z których każda ma dwa arkusze.
    let area = poly(&[&[30.0, 10.0], &[50.0, 10.0], &[50.0, 30.0], &[30.0, 30.0]]);
    let args = json!({ "odniesienie": "raster" });
    let grids = vec![
        grid("raster", &mut c),
        grid("drugi", &mut a),
        grid("drugi", &mut b),
    ];
    let s = vec![source("warstwa", layer(vec![(area, 0.0)]))];
    let (_, v) = go("objetosc", args, s, grids).unwrap();
    assert!((num(&v, 0, "wykop_m3") - 2000.0).abs() < 0.5);
}

/// Dach dwuspadowy o kalenicy x = 10 na wysokości 5 i okapach na 2.
fn roof() -> Layer {
    layer(vec![
        (
            poly(&[
                &[0.0, 0.0, 2.0],
                &[10.0, 0.0, 5.0],
                &[10.0, 20.0, 5.0],
                &[0.0, 20.0, 2.0],
            ]),
            0.0,
        ),
        (
            poly(&[
                &[10.0, 0.0, 5.0],
                &[20.0, 0.0, 2.0],
                &[20.0, 20.0, 2.0],
                &[10.0, 20.0, 5.0],
            ]),
            0.0,
        ),
        // Ściana pionowa i podłoga nie mogą przesłonić dachu.
        (
            poly(&[
                &[0.0, 0.0, 0.0],
                &[0.0, 20.0, 0.0],
                &[0.0, 20.0, 2.0],
                &[0.0, 0.0, 2.0],
            ]),
            0.0,
        ),
        (
            poly(&[
                &[0.0, 0.0, 0.0],
                &[20.0, 0.0, 0.0],
                &[20.0, 20.0, 0.0],
                &[0.0, 20.0, 0.0],
            ]),
            0.0,
        ),
    ])
}

#[test]
fn projection_onto_3d_layer_follows_its_edges() {
    let l = layer(vec![
        (line(&[&[5.0, 7.0], &[15.0, 7.0]]), 1.0),
        (
            poly(&[&[4.0, 4.0], &[8.0, 4.0], &[8.0, 8.0], &[4.0, 8.0]]),
            2.0,
        ),
        (line(&[&[15.0, 3.0], &[25.0, 3.0]]), 3.0),
    ]);
    let a = json!({ "skad": "warstwa" });
    let s = vec![source("warstwa", l), source("powierzchnia", roof())];
    let (d, out) = go("wysokosci", a, s, vec![]).unwrap();
    let near = |a: f64, b: f64| (a - b).abs() < 1e-6;
    let g = out.features[0]
        .geometry
        .as_ref()
        .unwrap()
        .all_coords()
        .into_iter()
        .cloned()
        .collect::<Vec<_>>();
    // Linia dostaje wierzchołek na kalenicy i nigdzie nie odstaje od dachu.
    assert!(
        g.iter().any(|p| near(p.x, 10.0) && near(p.z.unwrap(), 5.0)),
        "{g:?}"
    );
    for p in &g {
        assert!(near(p.z.unwrap(), 5.0 - 0.3 * (p.x - 10.0).abs()), "{p:?}");
    }
    for p in out.features[1].geometry.as_ref().unwrap().all_coords() {
        assert!(near(p.z.unwrap(), 2.0 + 0.3 * p.x), "{p:?}");
    }
    assert!(zs(&out, 2).iter().all(|z| z.is_finite()));
    assert!(
        d.notes.iter().any(|n| n.contains("bez wysokości: 1")),
        "{:?}",
        d.notes
    );
}

#[test]
fn heights_from_field_shift_and_removal() {
    let l = || layer(vec![(line(&[&[0.0, 0.0], &[3.0, 4.0]]), 12.5)]);
    let set = |a: Value, l: Layer| go("wysokosci", a, vec![source("warstwa", l)], vec![]);
    let (_, a) = set(json!({ "skad": "pole", "pole": "h" }), l()).unwrap();
    assert_eq!(zs(&a, 0), [12.5, 12.5]);
    let (_, b) = set(json!({ "skad": "obecna", "dodaj": -2.5 }), a).unwrap();
    assert_eq!(zs(&b, 0), [10.0, 10.0]);
    let (_, n) = set(json!({ "skad": "brak" }), b).unwrap();
    let g = n.features[0].geometry.as_ref().unwrap();
    assert!(g.all_coords().iter().all(|c| c.z.is_none()));
    assert!(set(json!({ "skad": "obecna" }), l())
        .unwrap_err()
        .contains("Żaden wierzchołek"));
    assert_eq!(set(json!({}), l()).unwrap_err(), "Wybierz raster.");
}

#[test]
fn tin_respects_breaklines_and_area() {
    // Kwadrat z grzbietem na przekątnej: bez linii nieciągłości triangulacja może wybrać drugą przekątną.
    let p = points(&[
        [0.0, 0.0, 10.0],
        [10.0, 0.0, 0.0],
        [10.0, 10.0, 10.0],
        [0.0, 10.0, 0.0],
    ]);
    let height_at_center = |ridge: &[&[f64]]| {
        let s = vec![
            source("warstwa", p.clone()),
            source("linie", layer(vec![(line(ridge), 0.0)])),
        ];
        let (_, t) = go("tin", json!({}), s, vec![]).unwrap();
        assert_eq!(t.features.len(), 2);
        let l = layer(vec![(Geometry::Point(c(&[5.0, 5.0])), 0.0)]);
        let s = vec![source("warstwa", l), source("powierzchnia", t)];
        zs(
            &go("wysokosci", json!({ "skad": "warstwa" }), s, vec![])
                .unwrap()
                .1,
            0,
        )[0]
    };
    assert_eq!(
        height_at_center(&[&[0.0, 0.0, 10.0], &[10.0, 10.0, 10.0]]),
        10.0
    );
    assert_eq!(
        height_at_center(&[&[10.0, 0.0, 0.0], &[0.0, 10.0, 0.0]]),
        0.0
    );
    let s = vec![
        source("warstwa", p.clone()),
        source(
            "obszar",
            layer(vec![(poly(&[&[0.0, 0.0], &[5.0, 0.0], &[0.0, 5.0]]), 0.0)]),
        ),
    ];
    let one = go("tin", json!({}), s, vec![]);
    assert!(one.map(|r| r.1.features.len()).unwrap_or(0) < 2);
}

/// Czy krawędzie trójkątów pokrywają cały odcinek (także podzielony na części).
fn covered(t: &Layer, a: [f64; 2], b: [f64; 2]) -> bool {
    let len = (b[0] - a[0]).hypot(b[1] - a[1]);
    let on = |p: &Coord| {
        let (dx, dy) = (p.x - a[0], p.y - a[1]);
        let off = (dx * (b[1] - a[1]) - dy * (b[0] - a[0])) / len;
        let s = (dx * (b[0] - a[0]) + dy * (b[1] - a[1])) / len;
        (off.abs() < 1e-6 && s > -1e-6 && s < len + 1e-6).then_some(s)
    };
    let mut parts: Vec<(i64, i64)> = Vec::new();
    for f in &t.features {
        let g = f.geometry.as_ref().unwrap();
        for w in g.all_coords().windows(2) {
            if let (Some(p), Some(q)) = (on(w[0]), on(w[1])) {
                let mm = |v: f64| (v * 1000.0).round() as i64;
                parts.push((mm(p.min(q)), mm(p.max(q))));
            }
        }
    }
    parts.sort_unstable();
    parts.dedup();
    parts.iter().map(|(p, q)| q - p).sum::<i64>() == (len * 1000.0).round() as i64
}

#[test]
fn breaklines_without_heights_and_crossing_ones() {
    // Płaszczyzna H = x + 2y w siatce punktów co 10 m.
    let h = |x: f64, y: f64| x + 2.0 * y;
    let p: Vec<[f64; 3]> = (0..36)
        .map(|i| (f64::from(i % 6) * 10.0, f64::from(i / 6) * 10.0))
        .map(|(x, y)| [x, y, h(x, y)])
        .collect();
    let l = layer(vec![
        // Bez wysokości; druga przecina pierwszą; trzecia ma wysokość tylko na końcach.
        (line(&[&[3.0, 4.0], &[47.0, 41.0]]), 0.0),
        (line(&[&[4.0, 43.0], &[44.0, 6.0]]), 0.0),
    ]);
    let s = vec![source("warstwa", points(&p)), source("linie", l)];
    let (d, t) = go("tin", json!({}), s, vec![]).unwrap();
    assert!(covered(&t, [3.0, 4.0], [47.0, 41.0]));
    assert!(covered(&t, [4.0, 43.0], [44.0, 6.0]));
    for f in &t.features {
        for c in f.geometry.as_ref().unwrap().all_coords() {
            assert!((c.z.unwrap() - h(c.x, c.y)).abs() < 1e-6, "{c:?}");
        }
    }
    let has = |t: &str| d.notes.iter().any(|n| n.contains(t));
    assert!(has("z sąsiednich punktów: 4"), "{:?}", d.notes);
    assert!(has("w miejscu przecięcia: 1"), "{:?}", d.notes);

    // Bez linii ta sama liczba punktów i żadnych uwag; krótki limit boku usuwa wszystko poza siatką co 10 m.
    let (d, t) = go(
        "tin",
        json!({}),
        vec![source("warstwa", points(&p))],
        vec![],
    )
    .unwrap();
    assert_eq!((t.features.len(), d.notes.len()), (50, 0), "{:?}", d.notes);
    let mut far = p.clone();
    far.push([500.0, 25.0, 7.0]);
    let a = json!({ "najdluzszy": 20 });
    let (_, t) = go("tin", a, vec![source("warstwa", points(&far))], vec![]).unwrap();
    assert_eq!(t.features.len(), 50);

    // Wysokość tylko na końcach linii: środek jest liczony wzdłuż niej, a nie z terenu.
    let mixed = Geometry::LineString(vec![
        Coord::xyz(5.0, 25.0, 100.0),
        Coord::xyz(25.0, 25.0, f64::NAN),
        Coord::xyz(45.0, 25.0, 200.0),
    ]);
    let s = vec![
        source("warstwa", points(&p)),
        source("linie", layer(vec![(mixed, 0.0)])),
    ];
    let (_, t) = go("tin", json!({}), s, vec![]).unwrap();
    let mid = t
        .features
        .iter()
        .flat_map(|f| f.geometry.as_ref().unwrap().all_coords())
        .find(|c| c.x == 25.0 && c.y == 25.0)
        .unwrap();
    assert!((mid.z.unwrap() - 150.0).abs() < 1e-9);
}

#[test]
fn solids_have_walls_floor_and_roof() {
    let hole = Geometry::polygon(
        [[0.0, 0.0], [10.0, 0.0], [10.0, 8.0], [0.0, 8.0]]
            .iter()
            .map(|p| c(p))
            .collect(),
        vec![[[2.0, 2.0], [4.0, 2.0], [4.0, 4.0], [2.0, 4.0]]
            .iter()
            .map(|p| c(p))
            .collect()],
    );
    let l = layer(vec![(hole, 5.0)]);
    let a = json!({ "pole": "h", "poziom": 100 });
    let (_, b) = go("bryly", a, vec![source("warstwa", l)], vec![]).unwrap();
    let Some(Geometry::MultiPolygon(f)) = &b.features[0].geometry else {
        panic!()
    };
    assert_eq!(f.len(), 2 + 4 + 4);
    assert_eq!((num(&b, 0, "h_dolu"), num(&b, 0, "h_gory")), (100.0, 105.0));
    let (_, m) = go("pomiary_3d", json!({}), vec![source("warstwa", b)], vec![]).unwrap();
    // Dwie podstawy po 76 m² i ściany: (36 + 8) m · 5 m.
    assert!((num(&m, 0, "pow_3d") - (2.0 * 76.0 + 220.0)).abs() < 1e-6);
    assert_eq!(num(&m, 0, "h_roznica"), 5.0);
    // Na stoku dół bryły jest w najniższym narożniku.
    let mut r = plane();
    let l = layer(vec![(
        poly(&[&[10.0, 10.0], &[20.0, 10.0], &[20.0, 20.0], &[10.0, 20.0]]),
        3.0,
    )]);
    let a = json!({ "pole": "h", "podstawa": "raster" });
    let (_, b) = go(
        "bryly",
        a,
        vec![source("warstwa", l)],
        vec![grid("raster", &mut r)],
    )
    .unwrap();
    assert!((num(&b, 0, "h_dolu") - 103.0).abs() < 1e-3);
}

#[test]
fn volumes_match_the_formula() {
    let mut r = plane();
    // Płaszczyzna nad kwadratem 10–30 ma średnio 106 m; poziom 106 dzieli bryłę na równe części.
    let area = || {
        let p = poly(&[&[10.0, 10.0], &[30.0, 10.0], &[30.0, 30.0], &[10.0, 30.0]]);
        vec![source("warstwa", layer(vec![(p, 0.0)]))]
    };
    let a = json!({ "poziom": 100, "krok": 0.5 });
    let (_, v) = go("objetosc", a, area(), vec![grid("raster", &mut r)]).unwrap();
    assert!((num(&v, 0, "wykop_m3") - 400.0 * 6.0).abs() < 0.5);
    assert_eq!(num(&v, 0, "nasyp_m3"), 0.0);
    let a = json!({ "poziom": 106, "krok": 0.5 });
    let (_, v) = go("objetosc", a, area(), vec![grid("raster", &mut r)]).unwrap();
    assert!(num(&v, 0, "bilans_m3").abs() < 0.5);
    assert!(num(&v, 0, "wykop_m3") > 100.0);
    assert!((num(&v, 0, "pow_m2") - 400.0).abs() < 1e-6);
}
