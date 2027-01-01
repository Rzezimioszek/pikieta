//! Odczyt i zapis formatów porównany z GDAL: pliki i oczekiwane wyniki robi `data/zrob.sh`.

use pikieta_data::model::{Ctl, Geom, Part, Value};
use pikieta_data::{export, open, Input, Table};
use serde_json::Value as Json;

fn path(name: &str) -> String {
    format!("{}/tests/data/pliki/{name}", env!("CARGO_MANIFEST_DIR"))
}

fn load(input: Input) -> Table {
    open(input, &[], Some(2180), &Ctl::NONE).unwrap()
}

/// Wierzchołki wszystkich części po kolei; pierścienie domknięte.
fn coords(g: &Geom) -> Vec<Vec<[f64; 3]>> {
    g.parts
        .iter()
        .flat_map(|p| match p {
            Part::Point(p) => vec![vec![*p]],
            Part::Line(l) => vec![l.clone()],
            Part::Polygon(r) => r.clone(),
        })
        .collect()
}

fn json_coords(v: &Json, out: &mut Vec<Vec<[f64; 3]>>) {
    let a = v.as_array().unwrap();
    if a[0][0].is_number() {
        out.push(
            a.iter()
                .map(|p| {
                    let c = |i: usize| p.get(i).and_then(Json::as_f64).unwrap_or(f64::NAN);
                    [c(0), c(1), c(2)]
                })
                .collect(),
        );
    } else {
        a.iter().for_each(|x| json_coords(x, out));
    }
}

/// Ten sam pierścień niezależnie od początku i kierunku: suma współrzędnych bez domknięcia i pole.
fn signature(r: &[[f64; 3]]) -> [f64; 4] {
    let n = r.len();
    let open = if n > 1 && r[0][..2] == r[n - 1][..2] {
        &r[..n - 1]
    } else {
        r
    };
    let area: f64 = r
        .windows(2)
        .map(|w| {
            (w[0][0] - r[0][0]) * (w[1][1] - r[0][1]) - (w[1][0] - r[0][0]) * (w[0][1] - r[0][1])
        })
        .sum();
    [
        open.iter().map(|p| p[0]).sum::<f64>() / open.len() as f64,
        open.iter().map(|p| p[1]).sum::<f64>() / open.len() as f64,
        open.iter()
            .map(|p| if p[2].is_nan() { 0.0 } else { p[2] })
            .sum::<f64>(),
        area.abs(),
    ]
}

fn same_value(v: &Value, j: &Json, dates: bool) -> bool {
    match (v, j) {
        (Value::Null, Json::Null) => true,
        // Formaty bez pustych wartości: GDAL oddaje raz null, raz pusty tekst.
        (Value::Null, Json::String(s)) => s.is_empty(),
        (Value::Text(s), Json::Null) => s.is_empty(),
        (Value::Int(a), Json::Number(b)) => b.as_f64() == Some(*a as f64),
        (Value::Real(a), Json::Number(b)) => b.as_f64().is_some_and(|b| (a - b).abs() < 1e-9),
        // Liczby zapisane tekstem (KML, CSV).
        (Value::Text(a), Json::Number(b)) => a.parse().ok() == b.as_f64(),
        (Value::Int(_) | Value::Real(_), Json::String(b)) => {
            b.parse::<f64>().ok() == v.show().parse().ok()
        }
        (Value::Text(a), Json::String(b)) if dates => {
            a.replace('/', "-").get(..10) == b.replace('/', "-").get(..10)
        }
        (Value::Text(a), Json::String(b)) => a == b,
        _ => false,
    }
}

/// Porównuje warstwę z odczytem GDAL (te same obiekty, bez względu na kolejność).
fn compare(t: &Table, golden: &str, tol: f64) {
    let text = std::fs::read_to_string(path(golden)).unwrap();
    let json: Json = serde_json::from_str(&text).unwrap();
    let mut want: Vec<&Json> = json["features"].as_array().unwrap().iter().collect();
    assert_eq!(t.len(), want.len(), "{golden}: liczba obiektów");
    let key = if want[0]["properties"].get("numer").is_some() {
        "numer"
    } else {
        "name"
    };
    t.each(true, &mut |_, c, row| {
        let fields = &t.classes()[c].fields;
        let k = fields
            .iter()
            .position(|f| f.name.eq_ignore_ascii_case(key))
            .unwrap();
        let at = want
            .iter()
            .position(|w| w["properties"][key] == Json::String(row.values[k].show()))
            .unwrap_or_else(|| panic!("{golden}: brak {}", row.values[k].show()));
        let w = want.swap_remove(at);
        for f in [
            "numer", "teryt", "liczba", "pole_m2", "data", "opis", "name", "n",
        ] {
            let Some(j) = w["properties"].get(f) else {
                continue;
            };
            let i = fields.iter().position(|x| x.name.eq_ignore_ascii_case(f));
            let v = i.map_or(&Value::Null, |i| &row.values[i]);
            // MapInfo nie zna pustych liczb: GDAL oddaje 0, terrio brak wartości.
            let mif = golden.contains(".mif") && *v == Value::Null && j.as_f64() == Some(0.0);
            assert!(
                mif || same_value(v, j, f == "data"),
                "{golden}: pole {f}: {v:?} i {j}"
            );
        }
        let mut a = coords(row.geom.as_ref().unwrap());
        let mut b = Vec::new();
        json_coords(&w["geometry"]["coordinates"], &mut b);
        assert_eq!(a.len(), b.len(), "{golden}: części");
        let order =
            |x: &Vec<[f64; 3]>, y: &Vec<[f64; 3]>| signature(x)[3].total_cmp(&signature(y)[3]);
        a.sort_by(order);
        b.sort_by(order);
        for (x, y) in a.iter().zip(&b) {
            for (p, q) in signature(x).iter().zip(signature(y)) {
                assert!(
                    (p - q).abs() <= tol * (1.0 + p.abs() * 1e-6),
                    "{golden}: {p} i {q}"
                );
            }
        }
        Ok(())
    })
    .unwrap();
}

#[test]
fn every_format_reads_like_gdal() {
    for (f, epsg) in [
        ("obiekty.gpkg", 2180),
        ("obiekty.fgb", 2180),
        ("obiekty.geojson", 2180),
        ("wgs.geojson", 4326),
        ("obiekty.kml", 4326),
        ("obiekty.csv", 2180),
        ("obiekty.mif", 2180),
        ("obiekty.shp", 2180),
        ("utf.shp", 2180),
        ("linie.gpkg", 25832),
        ("linie.shp", 25832),
        ("linie.fgb", 25832),
    ] {
        let t = load(Input::Path(path(f)));
        let crs = t.crs().unwrap();
        assert_eq!(crs.epsg_code(), Some(epsg), "{f}: układ {}", crs.name());
        compare(&t, &format!("{f}.gdal.json"), 1e-6);
        eprintln!("{f}: {:?}", t.notes);
    }
}

/// MultiSurface zapisane przez GDAL: zwykłe wieloboki, łuk w pierścieniu i obiekt bez geometrii.
#[test]
fn flatgeobuf_surfaces_keep_geometry() {
    let bytes = std::fs::read(path("krzywe.fgb")).unwrap();
    for input in [
        Input::Path(path("krzywe.fgb")),
        Input::Files(vec![("krzywe.fgb".into(), bytes)]),
    ] {
        let t = load(input);
        let mut got: Vec<Option<Geom>> = Vec::new();
        t.each(true, &mut |_, _, row| {
            got.push(row.geom.clone());
            Ok(())
        })
        .unwrap();
        let Some(a) = &got[0] else {
            panic!("brak powierzchni")
        };
        assert!(a.multi);
        let rings: Vec<usize> = a
            .parts
            .iter()
            .map(|p| match p {
                Part::Polygon(r) => r.len(),
                other => panic!("{other:?}"),
            })
            .collect();
        assert_eq!(rings, [2, 1]);
        let Part::Polygon(r) = &got[1].as_ref().unwrap().parts[0] else {
            panic!("łuk nie jest powierzchnią")
        };
        // Łuk zamieniony na łamaną sięga do x = 55.
        let east = r[0].iter().map(|p| p[0]).fold(f64::MIN, f64::max);
        assert!(
            (east - 55.0).abs() < 0.01 && r[0].len() > 8,
            "{east} {}",
            r[0].len()
        );
        assert!(got[2].is_none());
    }
}

/// Przeglądarka: te same pliki z pamięci, Shapefile z plikami towarzyszącymi.
#[test]
fn bytes_read_like_paths() {
    let file = |n: &str| (n.to_string(), std::fs::read(path(n)).unwrap());
    for f in [
        "obiekty.gpkg",
        "obiekty.fgb",
        "obiekty.geojson",
        "obiekty.kml",
        "obiekty.csv",
    ] {
        compare(
            &load(Input::Files(vec![file(f)])),
            &format!("{f}.gdal.json"),
            1e-6,
        );
    }
    let shp = ["obiekty.dbf", "obiekty.shp", "obiekty.shx", "obiekty.prj"].map(file);
    compare(
        &load(Input::Files(shp.to_vec())),
        "obiekty.shp.gdal.json",
        1e-6,
    );
    // Bez SHX i DBF też się otwiera.
    let t = load(Input::Files(vec![file("obiekty.shp")]));
    assert_eq!(t.len(), 3);
    assert!(t.notes.iter().any(|n| n.contains("DBF")), "{:?}", t.notes);
}

/// Polski CSV: średniki, przecinek w liczbie, Windows-1250 i kolumna geometrii o dowolnej nazwie.
#[test]
fn polish_csv() {
    let text = b"nazwa;pole;ksztalt\n\xa3\xb9ka;1,5;\"POLYGON ((637000 487000, 637100 487000, 637100 487100, 637000 487000))\"\n";
    let t = load(Input::Files(vec![("d.csv".into(), text.to_vec())]));
    let r = t.row(0).unwrap();
    assert_eq!(r.values[0].show(), "Łąka");
    assert!(r.geom.is_some(), "{:?}", t.notes);
    assert_eq!(t.crs().unwrap().epsg_code(), Some(2180));
    assert_eq!(t.classes()[0].fields.len(), 2);
}

#[test]
fn gpx_keeps_points_and_tracks() {
    let t = load(Input::Path(path("punkty.gpx")));
    let names: Vec<&str> = t.classes().iter().map(|c| c.name.as_str()).collect();
    assert_eq!(names, ["trasy"]);
    assert_eq!(t.len(), 2);
    assert_eq!(t.classes()[0].fields[0].name, "name");
}

/// GeoParquet ma pełny opis układu: sam identyfikator odrzuca PROJ, a z nim GDAL i QGIS.
#[test]
fn parquet_describes_every_crs() {
    let t = load(Input::Path(path("obiekty.gpkg")));
    for (epsg, kind) in [
        (4326, "GeographicCRS"),
        (4258, "GeographicCRS"),
        (2180, "ProjectedCRS"),
        (2178, "ProjectedCRS"),
        (3857, "ProjectedCRS"),
    ] {
        let bytes = export::export(&t, "parquet", epsg, &[], "o").unwrap().bytes;
        // Metadane w stopce są nieskompresowane: opis zaczyna się od pola `crs`.
        let text = String::from_utf8_lossy(&bytes);
        let from = text.find("\"crs\":").unwrap() + 6;
        let mut json = serde_json::Deserializer::from_str(&text[from..]).into_iter::<Json>();
        let crs = json.next().unwrap().unwrap();
        assert_eq!(crs["type"], kind, "{epsg}");
        assert_eq!(crs["id"]["code"], epsg);
        let base = if kind == "ProjectedCRS" {
            assert!(crs["conversion"]["parameters"].is_array(), "{epsg}");
            &crs["base_crs"]
        } else {
            &crs
        };
        assert!(
            base["datum"].is_object() || base["datum_ensemble"].is_object(),
            "{epsg}"
        );
        assert_eq!(pikieta_formats::parquet::read(&bytes, "o").unwrap().1, epsg);
    }
}

/// Zapis do każdego formatu i ponowny odczyt daje te same obiekty.
#[test]
fn export_round_trip() {
    let t = load(Input::Path(path("obiekty.gpkg")));
    for f in ["gpkg", "fgb", "geojson", "shp", "kml", "csv", "parquet"] {
        let e = export::export(&t, f, 2180, &[], "obiekty").unwrap();
        let ext = if f == "shp" { "shp.zip" } else { f };
        let back = load(Input::Files(vec![(format!("obiekty.{ext}"), e.bytes)]));
        let golden = match f {
            "geojson" | "kml" => "wgs.geojson.gdal.json",
            _ => "obiekty.gpkg.gdal.json",
        };
        compare(&back, golden, 1e-6);
        eprintln!("{f}: {:?}", e.notes);
    }
    let kinds = |t: &Table| {
        t.classes()[0]
            .fields
            .iter()
            .map(|f| (f.name.clone(), f.kind))
            .collect::<Vec<_>>()
    };
    // FlatGeobuf nie ma typu „data”, więc typy pól zachowuje tylko GeoPackage.
    let e = export::export(&t, "gpkg", 2180, &[], "obiekty").unwrap();
    let back = load(Input::Files(vec![("obiekty.gpkg".into(), e.bytes)]));
    assert_eq!(kinds(&back), kinds(&t), "typy pól");
}

/// Pola o nazwach zajętych przez GeoPackage: `fid` jako liczba rzeczywista (Shapefile z QGIS) i `geom`.
#[test]
fn geopackage_keeps_fields_named_like_its_columns() {
    let csv = "fid,geom,nr,wkt\n1.5,a,7,POINT(600000 500000)\n1.5,b,8,POINT(600010 500000)\n";
    let t = load(Input::Files(vec![(
        "punkty.csv".into(),
        csv.as_bytes().to_vec(),
    )]));
    let e = export::export(&t, "gpkg", 2180, &[], "punkty").unwrap();
    assert_eq!(e.notes.len(), 2, "{:?}", e.notes);
    let back = load(Input::Files(vec![("punkty.gpkg".into(), e.bytes)]));
    assert_eq!(back.len(), 2);
    let names: Vec<_> = back.classes()[0]
        .fields
        .iter()
        .map(|f| f.name.as_str())
        .collect();
    assert_eq!(names, ["fid_1", "geom_1", "nr"]);
}

/// Kafle wektorowe: te same obiekty i atrybuty po ponownym odczycie, położenie z dokładnością siatki kafla.
#[test]
fn vector_tiles_round_trip() {
    let t = load(Input::Path(path("obiekty.gpkg")));
    for f in ["mbtiles", "pmtiles"] {
        let e = export::export(&t, f, 2180, &[], "obiekty").unwrap();
        assert!(e.notes[0].contains("–16"), "{:?}", e.notes);
        let back = load(Input::Files(vec![(
            format!("obiekty.{f}"),
            e.bytes.clone(),
        )]));
        assert_eq!(back.crs().and_then(|c| c.epsg_code()), Some(3857));
        let numbers = |t: &Table| {
            let c = &t.classes()[0];
            let i = c.fields.iter().position(|f| f.name == "numer").unwrap();
            let mut out = Vec::new();
            t.each_of(0, false, None, &mut |_, r| {
                if r.geom.is_some() {
                    out.push(format!("{:?}", r.values[i]));
                }
                Ok(())
            })
            .unwrap();
            out.sort();
            out.dedup();
            out
        };
        assert_eq!(numbers(&back), numbers(&t), "{f}");
        if let Ok(dir) = std::env::var("MBTILES_DIR") {
            std::fs::write(format!("{dir}/wektor.{f}"), e.bytes).unwrap();
        }
    }
}

/// Zapisane pliki czyta też GDAL (gdy jest zainstalowany).
#[test]
fn gdal_reads_our_files() {
    let have = std::process::Command::new("ogr2ogr")
        .arg("--version")
        .output()
        .is_ok();
    if !have {
        eprintln!("bez GDAL: pominięte");
        return;
    }
    let dir = std::env::temp_dir().join(format!("pikieta-zgodnosc-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let t = load(Input::Path(path("obiekty.gpkg")));
    for f in ["gpkg", "fgb", "geojson", "shp", "kml", "csv", "parquet"] {
        let e = export::export(&t, f, 2180, &[], "obiekty").unwrap();
        let ext = if f == "shp" { "shp.zip" } else { f };
        let file = dir.join(format!("obiekty.{ext}"));
        std::fs::write(&file, e.bytes).unwrap();
        let src = if f == "shp" {
            format!("/vsizip/{}", file.display())
        } else {
            file.display().to_string()
        };
        let out = dir.join(format!("{f}.json"));
        let mut c = std::process::Command::new("ogr2ogr");
        c.args(["-f", "GeoJSON", "-lco", "RFC7946=NO"])
            .arg(&out)
            .arg(&src);
        if f == "csv" {
            c.args([
                "-oo",
                "GEOM_POSSIBLE_NAMES=WKT",
                "-oo",
                "KEEP_GEOM_COLUMNS=NO",
            ]);
        }
        let r = c.output().unwrap();
        let err = String::from_utf8_lossy(&r.stderr).into_owned();
        if !r.status.success() && f == "parquet" && err.contains("Unable to open") {
            continue; // GDAL bez sterownika Parquet
        }
        assert!(r.status.success(), "{f}: {err}");
        let json: Json = serde_json::from_slice(&std::fs::read(&out).unwrap()).unwrap();
        assert_eq!(json["features"].as_array().unwrap().len(), 3, "{f}: {err}");
        let numbers: Vec<&str> = json["features"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|x| x["properties"]["numer"].as_str())
            .collect();
        assert!(numbers.contains(&"źdźbło; \"x\""), "{f}: {numbers:?} {err}");
        eprintln!("{f}: {err}");
    }
    std::fs::remove_dir_all(&dir).unwrap();
}

/// Warstwę GML zapisaną naszymi pisarzami czyta terrio: te same działki, numery i położenie.
#[test]
fn gml_exports_read_back() {
    let text = include_str!("../../pikieta-gml/tests/data/egib-przyklad.gml");
    let doc = pikieta_gml::GmlDocument::parse(text).unwrap();
    let hidden: Vec<String> = doc
        .features
        .iter()
        .map(|f| f.class.clone())
        .filter(|c| c != "EGB_DzialkaEwidencyjna")
        .collect();
    for f in ["geojson", "kml", "gpx", "csv", "shp", "fgb", "parquet"] {
        let bytes = pikieta_formats::export_layer(&doc, f, 2178, &hidden, "w").unwrap();
        let ext = if f == "shp" { "shp.zip" } else { f };
        let mut t = load(Input::Files(vec![(format!("w.{ext}"), bytes)]));
        assert_eq!(t.len(), 2, "{f}");
        let e = t.extent(2178, &Ctl::NONE).unwrap().unwrap();
        // Układ geograficzny powiększa prostokąt o zapas na krzywiznę.
        for (a, b) in e.iter().zip([7500800.0, 5788400.0, 7501000.0, 5788500.0]) {
            assert!((a - b).abs() < 10.0, "{f}: {e:?}");
        }
        let mut found = false;
        t.each(false, &mut |_, _, r| {
            found |= r.values.iter().any(|v| {
                v.show()
                    .contains(if f == "gpx" { "12/1" } else { "0101.12/1" })
            });
            Ok(())
        })
        .unwrap();
        assert!(found, "{f}: idDzialki");
    }
}
