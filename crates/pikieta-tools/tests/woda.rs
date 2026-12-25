//! Spływ wody, widoczność i czyszczenie pokrycia na terenach, dla których wynik da się policzyć ręcznie.

use pikieta_grid::Raster;
use pikieta_tools::{run, Done, Grid, Source};
use serde_json::{json, Value};
use terrio::raster::{CrsInfo, DataType, Raster as Pixels, RasterConfig, RasterData};
use terrio::{FieldDef, FieldType, FieldValue, Geometry, Layer, RasterDataset};

const E: f64 = 637_000.0;
const N: f64 = 487_000.0;
const SIDE: usize = 101;

/// Teren 101 × 101 komórek po metrze; `z` dostaje odległość od lewego dolnego rogu [m].
fn dem(z: impl Fn(f64, f64) -> f64) -> Raster {
    let mut data = Vec::new();
    for r in 0..SIDE {
        for c in 0..SIDE {
            data.push(z(c as f64, (SIDE - 1 - r) as f64) as f32);
        }
    }
    let cfg = RasterConfig {
        cols: SIDE,
        rows: SIDE,
        bands: 1,
        x_min: E,
        y_min: N,
        cell_size: 1.0,
        nodata: -9999.0,
        data_type: DataType::F32,
        crs: CrsInfo::from_epsg(2180),
        ..Default::default()
    };
    let px = Pixels::from_data_native(cfg, RasterData::F32(data)).unwrap();
    let ds = RasterDataset::new(px, true);
    let b = terrio::memory::write_raster_bytes(&ds, "t.tif", &Default::default()).unwrap();
    Raster::open_bytes(b, "t.tif", None).unwrap()
}

fn points(list: &[(f64, f64)]) -> Source {
    let mut l = Layer::new("p").with_epsg(2180);
    l.add_field(FieldDef::new("nr", FieldType::Integer));
    for (i, p) in list.iter().enumerate() {
        l.add_feature(
            Some(Geometry::point(E + p.0, N + p.1)),
            &[("nr", FieldValue::Integer(i as i64 + 1))],
        )
        .unwrap();
    }
    source("punkty", l)
}
fn source(param: &str, l: Layer) -> Source {
    let mut o = terrio::VectorWriteOptions::default();
    o.flatgeobuf.spatial_index = false;
    Source {
        param: param.into(),
        name: "p".into(),
        bytes: terrio::memory::write_vector_bytes(&[l], "x.fgb", &o).unwrap(),
    }
}
fn go(name: &str, a: Value, s: Vec<Source>, r: &mut Raster) -> Result<Done, String> {
    let g = Grid {
        param: "raster".into(),
        name: "t.tif".into(),
        raster: r,
    };
    run(name, &a, 2180, s, vec![g], None, &|| false)
}
fn layer(d: &Done) -> Layer {
    terrio::memory::open_vector_bytes(d.bytes.clone(), "w.fgb", &Default::default())
        .unwrap()
        .into_resolved_layers()
        .remove(0)
}
fn column(l: &Layer, name: &str) -> Vec<f64> {
    let k = l.schema.field_index(name).unwrap();
    l.features
        .iter()
        .map(|f| match &f.attributes[k] {
            FieldValue::Integer(v) => *v as f64,
            FieldValue::Float(v) => *v,
            other => panic!("{other:?}"),
        })
        .collect()
}
/// Powierzchnia wszystkich wieloboków warstwy.
fn area_of(l: &Layer) -> f64 {
    let ring = |r: &terrio::vector::Ring| {
        let n = r.0.len();
        let s: f64 = (0..n)
            .map(|i| (&r.0[i], &r.0[(i + 1) % n]))
            .map(|(a, b)| (a.x - E) * (b.y - N) - (b.x - E) * (a.y - N))
            .sum();
        s.abs() / 2.0
    };
    fn parts(g: &Geometry, out: &mut Vec<Geometry>) {
        match g {
            Geometry::MultiPolygon(_) | Geometry::GeometryCollection(_) => {
                for p in terrio::ops::vector_filter::explode(g) {
                    parts(&p, out)
                }
            }
            g => out.push(g.clone()),
        }
    }
    let mut all = Vec::new();
    l.features
        .iter()
        .filter_map(|f| f.geometry.as_ref())
        .for_each(|g| parts(g, &mut all));
    all.iter()
        .map(|g| match g {
            Geometry::Polygon {
                exterior,
                interiors,
            } => ring(exterior) - interiors.iter().map(ring).sum::<f64>(),
            _ => 0.0,
        })
        .sum()
}
fn near(a: f64, b: f64, tol: f64) {
    assert!((a - b).abs() <= tol, "{a} zamiast {b}");
}

/// Dolina wzdłuż x = 50, opadająca na południe.
fn valley(x: f64, y: f64) -> f64 {
    100.0 + (x - 50.0).abs() * 0.1 + y * 0.01
}

#[test]
fn one_valley_has_one_stream_and_exact_catchments() {
    let mut r = dem(valley);
    let d = go("cieki", json!({ "prog": 0.2 }), vec![], &mut r).unwrap();
    let l = layer(&d);
    assert_eq!(l.features.len(), 1);
    // Każdy rząd oddaje 101 komórek: próg 2000 komórek jest w 20. rzędzie od góry.
    let Some(Geometry::LineString(c)) = &l.features[0].geometry else {
        panic!()
    };
    assert!(c.iter().all(|c| c.x == E + 50.5));
    near(c[0].y, N + 81.5, 0.0);
    near(c[c.len() - 1].y, N + 0.5, 0.0);
    near(column(&l, "dlugosc_m")[0], 81.0, 1e-6);
    near(column(&l, "spadek_proc")[0], 1.0, 1e-3);
    near(column(&l, "zlewnia_ha")[0], 1.0201, 1e-9);
    assert_eq!(column(&l, "rzad"), [1.0]);

    // Ujście 2 m obok cieku, 40 m od południa: 61 rzędów po 101 komórek.
    let a = json!({ "promien": 3 });
    let d = go(
        "zlewnie",
        a,
        vec![points(&[(52.5, 40.5), (900.0, 0.0)])],
        &mut r,
    )
    .unwrap();
    assert!(
        d.notes
            .iter()
            .any(|n| n == "Punkty poza rastrem albo bez danych: 1"),
        "{:?}",
        d.notes
    );
    let l = layer(&d);
    assert_eq!(l.features.len(), 1);
    // Ujście przesuwa się w promieniu 3 m także w dół cieku.
    near(column(&l, "pow_ha")[0], 0.6262, 0.0101);
    near(column(&l, "droga_m")[0], 60.0 + 50.0, 3.01);
    near(column(&l, "h_max")[0], 106.0, 1e-3);
    assert_eq!(column(&l, "nr"), [1.0]);
    let area = area_of(&l);
    near(area, column(&l, "pow_ha")[0] * 10_000.0, 1e-6);
}

#[test]
fn two_streams_join_into_second_order() {
    let mut r = dem(|x, y| {
        if y > 20.0 {
            5.0 + (x - 25.0).abs().min((x - 75.0).abs()) * 0.1 + y * 0.01
        } else {
            (y - 10.0).abs() * 0.1 + (100.0 - x) * 0.01
        }
    });
    let l = layer(&go("cieki", json!({ "prog": 0.1 }), vec![], &mut r).unwrap());
    let mut ranks = column(&l, "rzad");
    ranks.sort_by(f64::total_cmp);
    assert_eq!(ranks, [1.0, 1.0, 2.0]);
    // Zlewnie cząstkowe tych samych trzech odcinków pokrywają cały spływ do kanału.
    let d = go("zlewnie", json!({ "prog": 0.1 }), vec![], &mut r).unwrap();
    let l = layer(&d);
    let mut ranks = column(&l, "rzad");
    ranks.sort_by(f64::total_cmp);
    ranks.dedup();
    assert_eq!(ranks, [1.0, 2.0]);
    let all: f64 = column(&l, "pow_ha").iter().sum();
    near(all, 1.0201, 0.05);
}

#[test]
fn pit_is_filled_and_drained() {
    // Zagłębienie 11 × 11 m o głębokości 2 m poniżej doliny.
    let pit = |x: f64, y: f64| (45.0..=55.0).contains(&x) && (45.0..=55.0).contains(&y);
    let mut r = dem(move |x, y| if pit(x, y) { 98.0 } else { valley(x, y) });
    let at = |r: &mut Raster, kind: &str, x: f64, y: f64| -> f64 {
        let d = go("splyw", json!({ "wynik": kind }), vec![], r).unwrap();
        let mut o = Raster::open_bytes(d.bytes, "w.tif", None).unwrap();
        assert_eq!(o.epsg(), Some(2180));
        o.values_with(1, &[[E + x + 0.5, N + y + 0.5]], 2180, false)
            .unwrap()[0]
    };
    // Woda przelewa się w osi doliny na południe: poziom 100 + 44·0,01.
    near(at(&mut r, "wypelniony", 50.0, 50.0), 100.44, 1e-4);
    near(at(&mut r, "zaglebienia", 50.0, 50.0), 2.44, 1e-4);
    near(at(&mut r, "zaglebienia", 10.0, 50.0), 0.0, 0.0);
    // Mimo zagłębienia cała woda wypływa na południu.
    near(at(&mut r, "zlewnia", 50.0, 0.0), 10_201.0, 0.0);
    near(at(&mut r, "kierunek", 50.0, 20.0), 180.0, 0.0);
    near(at(&mut r, "kierunek", 10.0, 20.0), 90.0, 0.0);
    near(at(&mut r, "kierunek", 90.0, 20.0), 270.0, 0.0);
}

#[test]
fn wall_hides_what_is_behind_it() {
    // Ściana o wysokości 10 m wzdłuż x = 60.
    let mut r = dem(|x, _| if x == 60.0 { 110.0 } else { 100.0 });
    let a = json!({ "oko": 2, "cel": 0 });
    let d = go(
        "widocznosc",
        a,
        vec![points(&[(20.5, 50.5), (80.5, 50.5)])],
        &mut r,
    )
    .unwrap();
    let mut o = Raster::open_bytes(d.bytes, "w.tif", None).unwrap();
    let v = o
        .values_with(
            1,
            &[
                [E + 30.5, N + 50.5],
                [E + 60.5, N + 50.5],
                [E + 90.5, N + 50.5],
            ],
            2180,
            false,
        )
        .unwrap();
    assert_eq!(v, [1.0, 2.0, 1.0], "{:?}", d.notes);
    let far = json!({ "zasieg": 15 });
    let d = go("widocznosc", far, vec![points(&[(20.5, 50.5)])], &mut r).unwrap();
    let mut o = Raster::open_bytes(d.bytes, "w.tif", None).unwrap();
    let v = o
        .values_with(
            1,
            &[[E + 30.5, N + 50.5], [E + 50.5, N + 50.5]],
            2180,
            false,
        )
        .unwrap();
    assert_eq!(v, [1.0, 0.0]);
}

#[test]
fn coverage_loses_overlaps_and_narrow_gaps_only() {
    let rect = |x: f64, y: f64, w: f64, h: f64| {
        let p = [(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)];
        let c = p
            .iter()
            .map(|p| terrio::vector::Coord::xy(p.0, p.1))
            .collect();
        Geometry::polygon(c, Vec::new())
    };
    let mut l = Layer::new("d").with_epsg(2180);
    l.add_field(FieldDef::new("nr", FieldType::Integer));
    // Druga działka zachodzi na pierwszą o 0,2 m. Trzecia i czwarta zostawiają zamkniętą lukę 0,05 m,
    // a piąta i szósta zamkniętą lukę 2 m.
    let list = [
        rect(0.0, 0.0, 10.0, 10.0),
        rect(9.8, 0.0, 10.2, 10.0),
        rect(0.0, 10.05, 20.0, 9.95),
        rect(-5.0, 0.0, 5.0, 20.0),
        rect(20.0, 0.0, 5.0, 20.0),
    ];
    for (i, g) in list.into_iter().enumerate() {
        l.add_feature(Some(g), &[("nr", FieldValue::Integer(i as i64 + 1))])
            .unwrap();
    }
    let clean = |a: Value| {
        let d = run(
            "czyszczenie",
            &a,
            2180,
            vec![source("warstwa", l.clone())],
            vec![],
            None,
            &|| false,
        )
        .unwrap();
        (layer(&d), d.notes)
    };
    let (out, notes) = clean(json!({ "luka": 0.1 }));
    let total = area_of(&out);
    near(total, 600.0, 1e-6);
    assert!(
        notes
            .iter()
            .any(|n| n.starts_with("Obiekty o zmienionej powierzchni: ")),
        "{notes:?}"
    );
    assert_eq!(out.features.len(), 5);
    // Kontrola topologii nie znajduje już nic.
    let e = run(
        "topologia",
        &json!({}),
        2180,
        vec![source("warstwa", out)],
        vec![],
        None,
        &|| false,
    );
    assert!(e.is_err(), "{:?}", e.map(|d| d.notes));
    let (open, _) = clean(json!({ "luka": 0 }));
    near(area_of(&open), 599.0, 1e-6);
}

#[test]
fn heat_map_keeps_the_number_of_points() {
    let mut l = Layer::new("d").with_epsg(2180);
    l.add_field(FieldDef::new("waga", FieldType::Float));
    for (x, y, w) in [(0.0, 0.0, 2.0), (3.0, 4.0, 1.0), (200.0, 0.0, 5.0)] {
        l.add_feature(
            Some(Geometry::point(E + x, N + y)),
            &[("waga", FieldValue::Float(w))],
        )
        .unwrap();
    }
    let go = |a: Value| {
        let d = run(
            "gestosc",
            &a,
            2180,
            vec![source("warstwa", l.clone())],
            vec![],
            None,
            &|| false,
        )
        .unwrap();
        let mut r = Raster::open_bytes(d.bytes, "w.tif", None).unwrap();
        let e = r.extent();
        let ds = r.whole().unwrap();
        let sum: f64 = ds
            .raster
            .band_to_vec_f64(0)
            .iter()
            .filter(|v| **v > 0.0)
            .sum();
        let peak = r
            .values_with(1, &[[E + 200.5, N + 0.5]], 2180, false)
            .unwrap()[0];
        (sum, peak, e)
    };
    let (sum, _, e) = go(json!({ "promien": 20, "komorka": 1 }));
    // Suma gęstości razy powierzchnia komórki (0,0001 ha) to liczba punktów.
    near(sum / 10_000.0, 3.0, 0.01);
    assert_eq!(e, [E - 20.0, N - 20.0, E + 220.0, N + 24.0]);
    let (sum, peak, _) = go(json!({ "promien": 20, "komorka": 1, "pole": "waga" }));
    near(sum / 10_000.0, 8.0, 0.02);
    // Szczyt pojedynczego punktu: 3·w/(π·r²) na metr.
    near(
        peak,
        3.0 * 5.0 / (std::f64::consts::PI * 400.0) * 10_000.0,
        0.5,
    );
}
