//! Formaty z trzecim wymiarem: bryły z CityGML, CityJSON, OBJ i DXF, wysokości po zapisie i odczycie,
//! nowa warstwa z obiektami rysowanymi w 3D.

use pikieta_data::model::{Geom, Part, Value, P};
use pikieta_data::{export::export, open, solid, Ctl, Input, Table};
use serde_json::{json, Value as Json};

fn table(name: &str, bytes: &[u8]) -> Table {
    let f = Input::Files(vec![(name.into(), bytes.to_vec())]);
    open(f, &[], Some(2180), &Ctl::NONE).unwrap_or_else(|e| panic!("{name}: {e}"))
}

/// Budynek 10 × 8 × 5 m bez dachu, zapisany jak w paczkach GUGiK: wschód pierwszy wbrew `srsName`.
const CITY: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<core:CityModel xmlns:core="http://www.opengis.net/citygml/2.0" xmlns:bldg="http://www.opengis.net/citygml/building/2.0"
  xmlns:gml="http://www.opengis.net/gml" xmlns:gen="http://www.opengis.net/citygml/generics/2.0">
 <gml:boundedBy><gml:Envelope srsName="urn:ogc:def:crs,crs:EPSG::2180,crs:EPSG::9651" srsDimension="3"><gml:lowerCorner>637000 486000 100</gml:lowerCorner><gml:upperCorner>637010 486010 105</gml:upperCorner></gml:Envelope></gml:boundedBy>
 <core:cityObjectMember><bldg:Building gml:id="B1">
  <gen:stringAttribute name="rodzaj"><gen:value>mieszkalny</gen:value></gen:stringAttribute>
  <bldg:measuredHeight uom="m">5.0</bldg:measuredHeight>
  <bldg:lod1Solid><gml:Solid><gml:exterior><gml:CompositeSurface><gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing>
   <gml:posList>637000 486000 100 637000 486008 100 637010 486008 100 637000 486000 100</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:CompositeSurface></gml:exterior></gml:Solid></bldg:lod1Solid>
  <bldg:boundedBy><bldg:GroundSurface><bldg:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing>
   <gml:posList srsDimension="3">637000 486000 100 637000 486008 100 637010 486008 100 637010 486000 100 637000 486000 100</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:MultiSurface></bldg:lod2MultiSurface></bldg:GroundSurface></bldg:boundedBy>
  <bldg:boundedBy><bldg:WallSurface><bldg:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing>
   <gml:pos>637000 486000 100</gml:pos><gml:pos>637010 486000 100</gml:pos><gml:pos>637010 486000 105</gml:pos><gml:pos>637000 486000 105</gml:pos><gml:pos>637000 486000 100</gml:pos></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:MultiSurface></bldg:lod2MultiSurface></bldg:WallSurface></bldg:boundedBy>
 </bldg:Building></core:cityObjectMember>
</core:CityModel>"#;

fn rings(t: &Table, n: usize) -> Vec<Vec<P>> {
    let g = t.row(n).unwrap().geom.unwrap();
    g.parts
        .into_iter()
        .map(|p| match p {
            Part::Polygon(r) => r[0].clone(),
            p => panic!("{p:?}"),
        })
        .collect()
}

fn walls() -> Vec<Vec<P>> {
    let (e, n) = (637_000.0, 486_000.0);
    vec![
        vec![
            [e, n, 100.0],
            [e, n + 8.0, 100.0],
            [e + 10.0, n + 8.0, 100.0],
            [e + 10.0, n, 100.0],
            [e, n, 100.0],
        ],
        vec![
            [e, n, 100.0],
            [e + 10.0, n, 100.0],
            [e + 10.0, n, 105.0],
            [e, n, 105.0],
            [e, n, 100.0],
        ],
    ]
}

#[test]
fn citygml_best_level_with_attributes() {
    assert!(solid::is_citygml(CITY.as_bytes()));
    let t = table("model.gml", CITY.as_bytes());
    assert_eq!(t.crs().and_then(|c| c.epsg_code()), Some(2180));
    assert_eq!((t.len(), t.classes()[0].name.as_str()), (1, "Building"));
    // Tylko LOD2, bez trójkąta z LOD1.
    assert_eq!(rings(&t, 0), walls());
    let get = |k: &str| {
        let i = t.classes()[0].fields.iter().position(|f| f.name == k);
        t.row(0).unwrap().values[i.unwrap_or_else(|| panic!("{k}"))].clone()
    };
    assert_eq!(get("rodzaj"), Value::Text("mieszkalny".into()));
    assert_eq!(get("measuredHeight"), Value::Real(5.0));
    assert_eq!(get("lod"), Value::Int(2));
}

/// W strefach PL-2000 kolejność widać ze współrzędnych, więc plik z północą na początku też trafia na miejsce.
#[test]
fn citygml_axis_order_from_coordinates() {
    let text = CITY
        .replace("EPSG::2180", "EPSG::2178")
        .replace("637000 486", "5788000 7500")
        .replace("637010 486", "5788010 7500");
    let t = table("model.gml", text.as_bytes());
    assert_eq!(rings(&t, 0)[0][0], [7_500_000.0, 5_788_000.0, 100.0]);
}

#[test]
fn walls_survive_every_format_with_heights() {
    let t = table("model.gml", CITY.as_bytes());
    for (f, ext) in [
        ("gpkg", "gpkg"),
        ("fgb", "fgb"),
        ("obj", "obj"),
        ("dxf3d", "dxf"),
        ("csv", "csv"),
        ("parquet", "parquet"),
    ] {
        let e = export(&t, f, 2180, &[], "model").unwrap_or_else(|e| panic!("{f}: {e}"));
        let r = table(&format!("model.{ext}"), &e.bytes);
        let got: Vec<Vec<P>> = (0..r.len()).flat_map(|n| rings(&r, n)).collect();
        assert_eq!(got.len(), 2, "{f}: {got:?}");
        for (a, b) in got.iter().zip(&walls()) {
            assert_eq!(a.len(), b.len(), "{f}: {a:?}");
            for (p, q) in a.iter().zip(b) {
                assert!(
                    (0..3).all(|k| (p[k] - q[k]).abs() < 1e-3),
                    "{f}: {p:?} {q:?}"
                );
            }
        }
    }
}

#[test]
fn cityjson_with_transform_and_hole() {
    let v = json!({
        "type": "CityJSON", "version": "2.0",
        "metadata": { "referenceSystem": "https://www.opengis.net/def/crs/EPSG/0/2180" },
        "transform": { "scale": [0.001, 0.001, 0.001], "translate": [637000.0, 486000.0, 100.0] },
        "vertices": [[0,0,0],[10000,0,0],[10000,8000,0],[0,8000,0],[2000,2000,0],[4000,2000,0],[4000,4000,0]],
        "CityObjects": { "b": { "type": "Building", "attributes": { "h": 5.5, "puste": null },
            "geometry": [{ "type": "Solid", "lod": "2.2", "boundaries": [[[[0,1,2,3],[4,5,6]]]] }] } }
    });
    let t = table("miasto.json", v.to_string().as_bytes());
    let Some(Geom { parts, .. }) = t.row(0).unwrap().geom else {
        panic!()
    };
    let Part::Polygon(r) = &parts[0] else {
        panic!()
    };
    assert_eq!((r.len(), r[0].len(), r[1].len()), (2, 5, 4));
    assert_eq!(r[0][1], [637_010.0, 486_000.0, 100.0]);
    let area: f64 = solid::triangles(r)
        .iter()
        .map(|t| {
            ((t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1]))
                .abs()
                / 2.0
        })
        .sum();
    assert!((area - 78.0).abs() < 1e-6, "{area}");
    // Zwykły GeoJSON dalej czyta swój czytnik.
    let g = json!({ "type": "FeatureCollection", "features": [{ "type": "Feature", "properties": {},
        "geometry": { "type": "Point", "coordinates": [21.0, 52.0, 100.5] } }] });
    let t = table("p.geojson", g.to_string().as_bytes());
    assert_eq!(t.row(0).unwrap().geom.unwrap().first().unwrap()[2], 100.5);
}

#[test]
fn obj_with_groups_and_negative_indices() {
    let t = table(
        "a.obj",
        b"# test\nv 0 0 0\nv 1 0 0\nv 1 0 2\no dom\nf 1/1 2/2/1 3\no os\nl -3 -1\n",
    );
    assert_eq!(t.len(), 2);
    assert_eq!(rings(&t, 0)[0].len(), 4);
    assert_eq!(t.row(1).unwrap().values, [Value::Text("os".into())]);
    let bad = open(
        Input::Files(vec![("a.obj".into(), b"v 1 2\n".to_vec())]),
        &[],
        None,
        &Ctl::NONE,
    );
    assert!(bad.is_err());
}

fn empty(fields: Json) -> Result<Table, String> {
    let v = json!({ "format": "pikieta-warstwa", "version": 1, "name": "Ogrodzenia", "epsg": 2180, "fields": fields });
    open(
        Input::Files(vec![("n.pikw".into(), v.to_string().into_bytes())]),
        &[],
        None,
        &Ctl::NONE,
    )
}

#[test]
fn new_layer_is_drawn_and_edited_with_heights() {
    let mut t = empty(json!([["nr", "int"], ["opis", "text"]])).unwrap();
    assert_eq!((t.len(), t.classes()[0].name.as_str()), (0, "Ogrodzenia"));
    let line = json!({ "type": "LineString", "coordinates": [[637000.0, 486000.0, 101.5], [637010.0, 486000.0, 102.5]] });
    let n = t.add("Ogrodzenia", &line.to_string(), 2180).unwrap();
    assert!(t.add("Ogrodzenia", "{}", 2180).is_err() && t.len() == 1);
    t.set(n, "nr", "7").unwrap();
    let z = |t: &Table| -> Vec<f64> {
        let mut out = Vec::new();
        t.row(n)
            .unwrap()
            .geom
            .unwrap()
            .each(&mut |p| out.push(p[2]));
        out
    };
    assert_eq!(z(&t), [101.5, 102.5]);
    // Mapa 2D oddaje geometrię bez wysokości: nieruszone wierzchołki je zachowują.
    let flat = t.geometry(n, 2180, false).unwrap();
    assert!(!flat.contains("101.5"));
    t.set_geometry(n, &flat, 2180).unwrap();
    assert_eq!(z(&t), [101.5, 102.5]);
    // Wysokość podana wprost zmienia ją, a poprzedni zapis z wysokościami przywraca.
    let before = t.geometry(n, 2180, true).unwrap();
    t.set_geometry(n, &before.replace("101.5", "99.25"), 2180)
        .unwrap();
    assert_eq!(z(&t), [99.25, 102.5]);
    t.set_geometry(n, &before, 2180).unwrap();
    assert_eq!(z(&t), [101.5, 102.5]);
    // Zapis i odczyt w formatach z polami.
    for f in ["gpkg", "fgb", "geojson"] {
        let e = export(&t, f, 2180, &[], "o").unwrap();
        let r = table(&format!("o.{f}"), &e.bytes);
        assert_eq!(r.row(0).unwrap().values[0], Value::Int(7), "{f}");
        assert_eq!(z(&r), [101.5, 102.5], "{f}");
    }
    // Bufor widoku 3D: jeden obiekt, dwa wierzchołki po trzy współrzędne.
    let b = solid::buffer(&t, 2180, None, &|_, _| false).unwrap();
    let u = |i: usize| u32::from_le_bytes(b[4 * i..4 * i + 4].try_into().unwrap());
    assert_eq!([u(0), u(1), u(2), u(3)], [1, 4, 6, 0]);
    let none = solid::buffer(&t, 2180, Some([0.0, 0.0, 1.0, 1.0]), &|_, _| false).unwrap();
    assert_eq!(none.len(), 16);
}

#[test]
fn new_layer_schema_is_checked() {
    assert!(empty(json!([["a", "int"], ["A", "text"]]))
        .err()
        .unwrap()
        .contains("już istnieje"));
    assert!(empty(json!([["a", "zly"]]))
        .err()
        .unwrap()
        .contains("Nieznany typ"));
    assert!(empty(json!([["", "int"]])).is_err());
}

const LAND: &str = r#"<?xml version="1.0"?>
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">
 <Units><Metric linearUnit="meter" areaUnit="squareMeter" volumeUnit="cubicMeter" temperatureUnit="celsius" pressureUnit="HPA"/></Units>
 <CoordinateSystem epsgCode="2180"/>
 <CgPoints><CgPoint name="P1" code="dr">486001.5 637002.5 101.25</CgPoint><CgPoint name="P2" pntRef="P1"/><CgPoint name="P3">486003 637004</CgPoint></CgPoints>
 <Surfaces><Surface name="Teren" desc="istniejący">
  <SourceData><Breaklines><Breakline name="skarpa"><PntList3D>486000 637000 100 486010 637000 101</PntList3D></Breakline></Breaklines></SourceData>
  <Definition surfType="TIN"><Pnts><P id="1">486000 637000 100</P><P id="2">486000 637010 100</P><P id="3">486010 637010 102</P><P id="4">486010 637000 101</P></Pnts>
   <Faces><F>1 2 3</F><F>1 3 4</F><F i="1">1 2 4</F></Faces></Definition></Surface></Surfaces>
 <Alignments><Alignment name="oś"/></Alignments>
</LandXML>"#;

#[test]
fn landxml_surfaces_points_and_breaklines() {
    assert!(solid::is_citygml(LAND.as_bytes()));
    let t = table("teren.xml", LAND.as_bytes());
    assert_eq!(t.crs().and_then(|c| c.epsg_code()), Some(2180));
    let names: Vec<&str> = t.classes().iter().map(|c| c.name.as_str()).collect();
    assert_eq!(names, ["linie_nieciaglosci", "powierzchnie", "punkty"]);
    let (e, n) = (637_000.0, 486_000.0);
    let faces = [
        [
            [e, n, 100.0],
            [e + 10.0, n, 100.0],
            [e + 10.0, n + 10.0, 102.0],
        ],
        [
            [e, n, 100.0],
            [e + 10.0, n + 10.0, 102.0],
            [e, n + 10.0, 101.0],
        ],
    ];
    let same = |t: &Table, row: usize| {
        let got = rings(t, row);
        assert_eq!(got.len(), 2);
        for (g, w) in got.iter().zip(&faces) {
            let mut a = g[..3].to_vec();
            let mut b = w.to_vec();
            a.sort_by(|p, q| p.partial_cmp(q).unwrap());
            b.sort_by(|p, q| p.partial_cmp(q).unwrap());
            assert_eq!(a, b);
        }
    };
    same(&t, 1);
    let first = |n: usize| t.row(n).unwrap().geom.unwrap().first().unwrap();
    assert_eq!(first(2), [637_002.5, 486_001.5, 101.25]);
    assert!(first(3)[2].is_nan());

    let out = export(&t, "landxml", 2180, &[], "teren").unwrap();
    let text = String::from_utf8(out.bytes.clone()).unwrap();
    // Cztery wierzchołki, każdy raz, mimo dwóch trójkątów.
    assert_eq!(text.matches("<P id=").count(), 4, "{text}");
    let back = table("teren.xml", &out.bytes);
    assert_eq!(back.len(), 4);
    let row = (0..4)
        .find(|n| {
            matches!(
                back.row(*n).unwrap().geom.unwrap().parts[0],
                Part::Polygon(_)
            )
        })
        .unwrap();
    same(&back, row);
}

#[test]
fn single_triangles_become_one_landxml_surface() {
    let tri = |a: [f64; 3], b: [f64; 3], c: [f64; 3]| json!({ "type": "Feature", "properties": {}, "geometry": { "type": "Polygon", "coordinates": [[a, b, c, a]] } });
    let g = json!({ "type": "FeatureCollection", "crs": { "type": "name", "properties": { "name": "urn:ogc:def:crs:EPSG::2180" } }, "features": [
        tri([0.0, 0.0, 1.0], [10.0, 0.0, 1.0], [10.0, 10.0, 2.0]), tri([0.0, 0.0, 1.0], [10.0, 10.0, 2.0], [0.0, 10.0, 3.0])] });
    let t = table("tin.geojson", g.to_string().as_bytes());
    let text = String::from_utf8(export(&t, "landxml", 2180, &[], "tin").unwrap().bytes).unwrap();
    assert_eq!(
        (
            text.matches("<Surface ").count(),
            text.matches("<F>").count(),
            text.matches("<P id=").count()
        ),
        (1, 2, 4),
        "{text}"
    );
}
