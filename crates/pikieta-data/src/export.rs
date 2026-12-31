//! Zapis warstwy do pliku. Shapefile, FlatGeobuf, GeoPackage i GeoJSON zapisuje terrio, z typami pól;
//! KML, GPX, CSV i GeoParquet nasze pisarze (opisy, foldery klas, ślady z obrysów, polski CSV).

use pikieta_formats as formats;
use pikieta_geo::Crs;
use terrio::vector::{Coord, Ring};
use terrio::{Feature, FieldDef, FieldType, FieldValue, Geometry, GeometryType, Layer};

use crate::model::{same, Geom, Kind, Part, Row, Value, P};
use crate::table::Table;

fn coord(p: &P) -> Coord {
    if p[2].is_finite() {
        Coord::xyz(p[0], p[1], p[2])
    } else {
        Coord::xy(p[0], p[1])
    }
}

/// Pierścień bez powtórzonego wierzchołka: tak trzyma je terrio.
fn ring(r: &[P]) -> Ring {
    let open = match r {
        [first, .., last] if same(first, last) => &r[..r.len() - 1],
        _ => r,
    };
    Ring::new(open.iter().map(coord).collect())
}

pub(crate) fn to_terrio(g: &Geom) -> Geometry {
    let one = |p: &Part| match p {
        Part::Point(q) => Geometry::Point(coord(q)),
        Part::Line(l) => Geometry::LineString(l.iter().map(coord).collect()),
        Part::Polygon(r) => Geometry::Polygon {
            exterior: ring(&r[0]),
            interiors: r[1..].iter().map(|x| ring(x)).collect(),
        },
    };
    if let ([p], false) = (g.parts.as_slice(), g.multi) {
        return one(p);
    }
    let same = |f: fn(&Part) -> bool| g.parts.iter().all(f);
    if same(|p| matches!(p, Part::Point(_))) {
        Geometry::MultiPoint(
            g.parts
                .iter()
                .filter_map(|p| {
                    if let Part::Point(q) = p {
                        Some(coord(q))
                    } else {
                        None
                    }
                })
                .collect(),
        )
    } else if same(|p| matches!(p, Part::Line(_))) {
        Geometry::MultiLineString(
            g.parts
                .iter()
                .filter_map(|p| match p {
                    Part::Line(l) => Some(l.iter().map(coord).collect()),
                    _ => None,
                })
                .collect(),
        )
    } else if same(|p| matches!(p, Part::Polygon(_))) {
        Geometry::MultiPolygon(
            g.parts
                .iter()
                .filter_map(|p| match p {
                    Part::Polygon(r) => {
                        Some((ring(&r[0]), r[1..].iter().map(|x| ring(x)).collect()))
                    }
                    _ => None,
                })
                .collect(),
        )
    } else {
        Geometry::GeometryCollection(g.parts.iter().map(one).collect())
    }
}

fn field_type(k: Kind) -> FieldType {
    match k {
        Kind::Int => FieldType::Integer,
        Kind::Real => FieldType::Float,
        Kind::Text => FieldType::Text,
        Kind::Bool => FieldType::Boolean,
        Kind::Date => FieldType::Date,
        Kind::DateTime => FieldType::DateTime,
        Kind::Json => FieldType::Json,
        Kind::Blob => FieldType::Blob,
    }
}

fn field_value(v: Value, k: Kind) -> FieldValue {
    match v {
        Value::Null => FieldValue::Null,
        Value::Int(x) => FieldValue::Integer(x),
        Value::Real(x) => FieldValue::Float(x),
        Value::Text(s) if k == Kind::Date => FieldValue::Date(s),
        Value::Text(s) if k == Kind::DateTime => FieldValue::DateTime(s),
        Value::Text(s) => FieldValue::Text(s),
        Value::Bool(b) => FieldValue::Boolean(b),
        Value::Blob(b) => FieldValue::Blob(b),
    }
}

/// Rodzaj geometrii do podziału na pliki Shapefile: 1 punkty, 2 linie, 3 wieloboki, 0 brak albo mieszana.
fn family(r: &Row) -> u8 {
    let mut out = None;
    for p in r.geom.iter().flat_map(|g| &g.parts) {
        let k = match p {
            Part::Point(_) => 1,
            Part::Line(_) => 2,
            Part::Polygon(_) => 3,
        };
        if out.is_some_and(|o| o != k) {
            return 0;
        }
        out = Some(k);
    }
    out.unwrap_or(0)
}

/// Wspólny rodzaj geometrii wierszy, wieloczęściowy, gdy choć jeden jest wieloczęściowy.
fn layer_type(rows: &[Row]) -> Option<GeometryType> {
    let mut fam = None;
    let mut multi = false;
    for r in rows.iter().filter(|r| r.geom.is_some()) {
        let k = family(r);
        if k == 0 || fam.is_some_and(|f| f != k) {
            return None;
        }
        fam = Some(k);
        multi |= r
            .geom
            .as_ref()
            .is_some_and(|g| g.multi || g.parts.len() > 1);
    }
    Some(match (fam?, multi) {
        (1, false) => GeometryType::Point,
        (1, true) => GeometryType::MultiPoint,
        (2, false) => GeometryType::LineString,
        (2, true) => GeometryType::MultiLineString,
        (_, false) => GeometryType::Polygon,
        (_, true) => GeometryType::MultiPolygon,
    })
}

/// Nazwa rodzaju geometrii wierszy w GeoPackage.
#[cfg(feature = "gpkg")]
pub(crate) fn type_name(rows: &[Row]) -> &'static str {
    match layer_type(rows) {
        Some(GeometryType::Point) => "POINT",
        Some(GeometryType::MultiPoint) => "MULTIPOINT",
        Some(GeometryType::LineString) => "LINESTRING",
        Some(GeometryType::MultiLineString) => "MULTILINESTRING",
        Some(GeometryType::Polygon) => "POLYGON",
        Some(GeometryType::MultiPolygon) => "MULTIPOLYGON",
        _ => "GEOMETRY",
    }
}

/// Zapisana warstwa i uwagi o tym, czego format nie pomieścił.
pub struct Exported {
    pub bytes: Vec<u8>,
    pub notes: Vec<String>,
}

fn build(
    table: &Table,
    class: usize,
    name: &str,
    rows: Vec<Row>,
    epsg: u32,
    with_class: bool,
) -> Layer {
    let c = &table.classes()[class];
    let mut l = Layer::new(name).with_epsg(epsg);
    l.geom_type = layer_type(&rows);
    if with_class {
        l.add_field(FieldDef::new("klasa", FieldType::Text));
    }
    for f in &c.fields {
        l.add_field(FieldDef::new(f.name.clone(), field_type(f.kind)));
    }
    for (i, r) in rows.into_iter().enumerate() {
        let mut attributes = Vec::with_capacity(c.fields.len() + 1);
        if with_class {
            attributes.push(FieldValue::Text(c.name.clone()));
        }
        attributes.extend(
            r.values
                .into_iter()
                .zip(&c.fields)
                .map(|(v, f)| field_value(v, f.kind)),
        );
        l.push(Feature {
            fid: i as u64 + 1,
            geometry: r.geom.as_ref().map(to_terrio),
            attributes,
        });
    }
    l
}

/// Kilka klas w jednej warstwie: suma pól i pole `klasa`. Pole o różnych typach staje się tekstem.
fn merge(layers: Vec<Layer>, name: &str, epsg: u32) -> Layer {
    let mut out = Layer::new(name).with_epsg(epsg);
    for l in &layers {
        for f in l.schema.fields() {
            match out.schema.field_index(&f.name) {
                None => out.add_field(FieldDef::new(f.name.clone(), f.field_type)),
                Some(i) if out.schema.fields()[i].field_type != f.field_type => {
                    out.schema
                        .upsert_field(FieldDef::new(f.name.clone(), FieldType::Text));
                }
                Some(_) => {}
            }
        }
    }
    let types: Vec<FieldType> = out.schema.fields().iter().map(|f| f.field_type).collect();
    let mut fid = 0;
    for l in layers {
        let at: Vec<usize> = l
            .schema
            .fields()
            .iter()
            .map(|f| out.schema.field_index(&f.name).unwrap_or(0))
            .collect();
        for f in l.features {
            let mut attributes = vec![FieldValue::Null; types.len()];
            for (v, &i) in f.attributes.into_iter().zip(&at) {
                attributes[i] = match (types[i], v) {
                    (FieldType::Text, v @ (FieldValue::Null | FieldValue::Text(_))) => v,
                    (FieldType::Text, FieldValue::Integer(x)) => FieldValue::Text(x.to_string()),
                    (FieldType::Text, FieldValue::Float(x)) => FieldValue::Text(x.to_string()),
                    (FieldType::Text, FieldValue::Boolean(x)) => FieldValue::Text(x.to_string()),
                    (FieldType::Text, FieldValue::Date(x) | FieldValue::DateTime(x)) => {
                        FieldValue::Text(x)
                    }
                    (_, v) => v,
                };
            }
            fid += 1;
            out.push(Feature {
                fid,
                geometry: f.geometry,
                attributes,
            });
        }
    }
    let kinds: Vec<Option<GeometryType>> = out
        .features
        .iter()
        .filter_map(|f| f.geometry.as_ref())
        .map(|g| Some(g.geom_type()))
        .collect();
    out.geom_type = kinds
        .first()
        .copied()
        .flatten()
        .filter(|t| kinds.iter().all(|k| *k == Some(*t)));
    out
}

/// Dopasowuje wartości do DBF: co się nie mieści, jest zamieniane albo pomijane z uwagą.
fn fit_dbf(l: &mut Layer, notes: &mut Vec<String>) {
    let names: Vec<(String, FieldType)> = l
        .schema
        .fields()
        .iter()
        .map(|f| (f.name.clone(), f.field_type))
        .collect();
    for (i, (name, kind)) in names.into_iter().enumerate() {
        let long_int = kind == FieldType::Integer
            && l.features.iter().any(
                |f| matches!(f.attributes[i], FieldValue::Integer(x) if x.to_string().len() > 18),
            );
        let wide_real = kind == FieldType::Float
            && l.features.iter().any(
                |f| matches!(f.attributes[i], FieldValue::Float(x) if !x.is_finite() || format!("{x:.15}").len() > 24),
            );
        let text = matches!(
            kind,
            FieldType::Text | FieldType::DateTime | FieldType::Json | FieldType::Blob
        ) || long_int
            || wide_real;
        if text && kind != FieldType::Text {
            l.schema
                .upsert_field(FieldDef::new(name.clone(), FieldType::Text));
        }
        let (mut cut, mut dropped) = (0, 0);
        for f in &mut l.features {
            let v = std::mem::replace(&mut f.attributes[i], FieldValue::Null);
            f.attributes[i] = match v {
                FieldValue::Null => FieldValue::Null,
                FieldValue::Blob(_) => {
                    dropped += 1;
                    FieldValue::Null
                }
                FieldValue::Text(s) | FieldValue::DateTime(s) => fit_text(s, &mut cut),
                FieldValue::Integer(x) if text => FieldValue::Text(x.to_string()),
                FieldValue::Float(x) if text => FieldValue::Text(x.to_string()),
                // W polu innego typu niż wartość (GeoPackage na to pozwala) zostaje tylko zgodna wartość.
                v @ FieldValue::Integer(_) if kind == FieldType::Integer => v,
                v @ FieldValue::Float(_) if kind == FieldType::Float => v,
                v @ FieldValue::Boolean(_) if kind == FieldType::Boolean => v,
                v @ FieldValue::Date(_) if kind == FieldType::Date => v,
                _ => {
                    dropped += 1;
                    FieldValue::Null
                }
            };
        }
        if cut > 0 {
            notes.push(format!(
                "Shapefile: pole {name}, teksty ucięte do 254 bajtów: {cut}"
            ));
        }
        if dropped > 0 {
            notes.push(format!(
                "Shapefile: pole {name}, wartości, których format nie mieści: {dropped}"
            ));
        }
    }
}

/// Tekst dla DBF: bez końcowych spacji (format ich nie odróżnia), najwyżej 254 bajty; pusty to brak wartości.
fn fit_text(s: String, cut: &mut usize) -> FieldValue {
    let s = s.replace('\0', "");
    let mut t = s.trim_end_matches(' ');
    if t.len() > 254 {
        let mut end = 254;
        while !t.is_char_boundary(end) {
            end -= 1;
        }
        t = t[..end].trim_end_matches(' ');
        *cut += 1;
    }
    if t.is_empty() {
        FieldValue::Null
    } else {
        FieldValue::Text(t.into())
    }
}

fn shapefile(
    table: &Table,
    rows: Vec<(usize, Vec<Row>)>,
    epsg: u32,
    name: &str,
    notes: &mut Vec<String>,
) -> Result<Vec<u8>, String> {
    let many = rows.len() > 1;
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut skipped = 0;
    for (c, rows) in rows {
        let class = &table.classes()[c];
        let mut groups: [Vec<Row>; 4] = Default::default();
        rows.into_iter()
            .for_each(|r| groups[family(&r) as usize].push(r));
        skipped += groups[0].len();
        groups[0].clear();
        let split = groups.iter().filter(|g| !g.is_empty()).count() > 1;
        // Nazwy pól DBF mają najwyżej 10 znaków.
        let long: Vec<&str> = class
            .fields
            .iter()
            .filter(|f| f.name.len() > 10)
            .map(|f| f.name.as_str())
            .collect();
        if !long.is_empty() {
            notes.push(format!(
                "Shapefile skraca nazwy pól do 10 znaków: {}",
                long.join(", ")
            ));
        }
        for (k, rows) in groups
            .into_iter()
            .enumerate()
            .filter(|(_, g)| !g.is_empty())
        {
            let mut stem = if many {
                formats::model::element_name(&class.name)
            } else {
                name.to_string()
            };
            if split {
                stem.push_str(["", "_punkty", "_linie", "_wieloboki"][k]);
            }
            let mut layer = build(table, c, &stem, rows, epsg, false);
            fit_dbf(&mut layer, notes);
            let zip = terrio::memory::write_vector_bytes(
                &[layer],
                &format!("{stem}.shp.zip"),
                &Default::default(),
            )
            .map_err(|e| format!("Zapis Shapefile: {e}"))?;
            files.push((stem, zip));
        }
    }
    if skipped > 0 {
        notes.push(format!(
            "Shapefile nie mieści obiektów bez geometrii i o mieszanej geometrii, pominięte: {skipped}"
        ));
    }
    match files.len() {
        0 => Err("Warstwa nie ma obiektów, które mieszczą się w Shapefile.".into()),
        1 => Ok(files.swap_remove(0).1),
        // Kilka warstw: archiwum z osobnym archiwum dla każdej byłoby nieczytelne, więc pliki obok siebie.
        _ => Ok(formats::export::zip(
            &files
                .iter()
                .map(|(_, z)| unzip(z))
                .collect::<Result<Vec<_>, _>>()?
                .concat(),
        )),
    }
}

/// Pliki z archiwum zapisanego przez terrio (metody „stored” i „deflate”).
fn unzip(z: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    let err = || "Nieoczekiwany układ archiwum Shapefile.".to_string();
    let u16_at = |i: usize| {
        z.get(i..i + 2)
            .map(|b| u16::from_le_bytes([b[0], b[1]]) as usize)
    };
    let u32_at = |i: usize| {
        z.get(i..i + 4)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
    };
    let end = z
        .windows(4)
        .rposition(|w| w == b"PK\x05\x06")
        .ok_or_else(err)?;
    let n = u16_at(end + 10).ok_or_else(err)?;
    let mut at = u32_at(end + 16).ok_or_else(err)?;
    let mut out = Vec::with_capacity(n);
    for _ in 0..n {
        let get = || -> Option<(String, Vec<u8>, usize)> {
            let (method, size) = (u16_at(at + 10)?, u32_at(at + 20)?);
            let (name, extra, comment) = (u16_at(at + 28)?, u16_at(at + 30)?, u16_at(at + 32)?);
            let local = u32_at(at + 42)?;
            let title = String::from_utf8_lossy(z.get(at + 46..at + 46 + name)?).into_owned();
            let data = local + 30 + u16_at(local + 26)? + u16_at(local + 28)?;
            let body = z.get(data..data + size)?;
            let bytes = match method {
                0 => body.to_vec(),
                8 => formats::inflate(body)?,
                _ => return None,
            };
            Some((title, bytes, at + 46 + name + extra + comment))
        };
        let (title, bytes, next) = get().ok_or_else(err)?;
        out.push((title, bytes));
        at = next;
    }
    Ok(out)
}

/// Obiekty jednej klasy dla narzędzi analizy: FlatGeobuf w układzie `epsg`, w kolejności warstwy. `only`
/// (rosnąco) ogranicza je do podanych numerów, `hides` pomija obiekty odrzucone przez filtr.
pub fn features(
    table: &Table,
    class: &str,
    epsg: u32,
    only: Option<&[usize]>,
    hides: &dyn Fn(usize) -> bool,
) -> Result<Vec<u8>, String> {
    let c = table.classes().iter().position(|c| c.name == class);
    let c = c.ok_or_else(|| format!("nie ma klasy {class}"))?;
    let project = table.projector(epsg)?;
    let mut rows = Vec::new();
    table.each_of(c, true, only, &mut |n, r| {
        if !hides(n) {
            rows.push(Row {
                geom: r.geom.as_ref().and_then(&project),
                values: r.values.clone(),
            });
        }
        Ok(())
    })?;
    let layer = build(table, c, "warstwa", rows, epsg, false);
    let mut o = terrio::VectorWriteOptions::default();
    o.flatgeobuf.spatial_index = false;
    terrio::memory::write_vector_bytes(&[layer], "warstwa.fgb", &o).map_err(|e| e.to_string())
}

/// Poziomy kafli wektorowych: od takiego, na którym warstwa mieści się w jednym kaflu, do 16 (siatka
/// współrzędnych ok. 9 cm), albo niższego, gdy kafli byłoby za dużo.
fn zooms(
    rows: &[(usize, Vec<Row>)],
    name: &str,
    notes: &mut Vec<String>,
) -> terrio::tiles::TileWriteOptions {
    const WORLD: f64 = 2.0 * 6378137.0 * std::f64::consts::PI;
    const MOST: f64 = 20_000.0;
    let mut b = [
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    ];
    let geoms = rows
        .iter()
        .flat_map(|(_, r)| r)
        .filter_map(|r| r.geom.as_ref());
    for part in geoms.flat_map(|g| &g.parts) {
        let mut add = |p: &P| {
            b = [
                b[0].min(p[0]),
                b[1].min(p[1]),
                b[2].max(p[0]),
                b[3].max(p[1]),
            ];
        };
        match part {
            Part::Point(p) => add(p),
            Part::Line(l) => l.iter().for_each(add),
            Part::Polygon(r) => r.iter().flatten().for_each(add),
        }
    }
    let (w, h) = ((b[2] - b[0]).max(1.0), (b[3] - b[1]).max(1.0));
    let count = |z: u8| {
        let s = WORLD / f64::from(1u32 << z);
        (w / s + 1.0) * (h / s + 1.0)
    };
    let max = (0..=16).rev().find(|z| count(*z) <= MOST).unwrap_or(0);
    let min = ((WORLD / w.max(h)).log2().floor().max(0.0) as u8).min(max);
    let cell = WORLD / f64::from(1u32 << max) / 4096.0;
    notes.push(format!(
        "Kafle wektorowe: poziomy {min}–{max}, współrzędne zaokrąglone do ok. {:.2} m",
        cell / ((b[1] + b[3]) / 2.0 / 6378137.0).cosh()
    ));
    terrio::tiles::TileWriteOptions {
        min_zoom: Some(min),
        max_zoom: Some(max),
        name: Some(name.into()),
        ..Default::default()
    }
}

/// Kolumny, które GeoPackage zakłada sam. Pole `fid` z niepowtarzalnymi liczbami całkowitymi jest kluczem, a inne
/// (np. liczba rzeczywista po zapisie z QGIS do Shapefile) dostaje nową nazwę, bo inaczej plik by nie powstał.
fn free_key(l: &mut Layer, notes: &mut Vec<String>) {
    let mut schema = terrio::vector::Schema::new();
    for (i, f) in l.schema.fields().iter().enumerate() {
        let mut f = f.clone();
        let low = f.name.to_lowercase();
        let mut seen = std::collections::HashSet::new();
        let key = low == "fid"
            && l.features.iter().all(|x| match x.attributes.get(i) {
                Some(FieldValue::Integer(v)) => seen.insert(*v),
                _ => false,
            });
        if (low == "fid" && !key) || low == "geom" {
            let taken = |n: &str| {
                l.schema
                    .fields()
                    .iter()
                    .any(|x| x.name.eq_ignore_ascii_case(n))
            };
            let new = (1..)
                .map(|k| format!("{}_{k}", f.name))
                .find(|n| !taken(n))
                .unwrap_or_default();
            notes.push(format!(
                "Pole {} zapisane jako {new}: tę nazwę GeoPackage rezerwuje dla siebie",
                f.name
            ));
            f.name = new;
        }
        schema.add_field(f);
    }
    l.schema = schema;
}

/// Zapisuje warstwę w formacie `format` (kody z `pikieta_formats::EXPORT_FORMATS`); `epsg` to układ
/// projektu, a GeoJSON, KML i GPX są zawsze w WGS 84.
pub fn export(
    table: &Table,
    format: &str,
    epsg: u32,
    hidden: &[String],
    name: &str,
) -> Result<Exported, String> {
    let mut notes = Vec::new();
    let wgs = matches!(format, "geojson" | "kml" | "gpx");
    let tiles = matches!(format, "mbtiles" | "pmtiles");
    let to = if wgs {
        4326
    } else if tiles {
        3857
    } else {
        epsg
    };
    let title = formats::model::element_name(name);
    let empty = || "Warstwa nie ma obiektów do zapisu (sprawdź ukryte klasy).".to_string();
    let bytes = match format {
        "shp" | "fgb" | "gpkg" | "geojson" | "mbtiles" | "pmtiles" => {
            Crs::epsg(to).map_err(|e| e.to_string())?;
            let (rows, failed) = table.typed(to, hidden)?;
            if rows.is_empty() {
                return Err(empty());
            }
            if failed > 0 {
                notes.push(format!(
                    "Obiekty bez geometrii, bo nie da się ich przeliczyć: {failed}"
                ));
            }
            if format == "shp" {
                shapefile(table, rows, to, &title, &mut notes)?
            } else {
                let many = rows.len() > 1;
                // GeoPackage i kafle trzymają klasy w osobnych warstwach.
                let merged = many && format != "gpkg" && !tiles;
                let options = terrio::VectorWriteOptions {
                    tiles: if tiles {
                        zooms(&rows, &title, &mut notes)
                    } else {
                        Default::default()
                    },
                    ..Default::default()
                };
                let mut layers: Vec<Layer> = rows
                    .into_iter()
                    .map(|(c, r)| {
                        let n = if many {
                            table.classes()[c].name.as_str()
                        } else {
                            title.as_str()
                        };
                        build(table, c, n, r, to, merged)
                    })
                    .collect();
                if format == "gpkg" {
                    for l in &mut layers {
                        free_key(l, &mut notes);
                    }
                }
                if merged {
                    layers = vec![merge(layers, &title, to)];
                }
                terrio::memory::write_vector_bytes(&layers, &format!("{title}.{format}"), &options)
                    .map_err(|e| format!("Zapis nie powiódł się: {e}"))?
            }
        }
        "kml" | "gpx" | "csv" | "parquet" | "gml" | "obj" | "dxf3d" | "landxml" => {
            let f = table.features(to, hidden)?;
            if f.list.is_empty() {
                return Err(empty());
            }
            if f.lost_parts > 0 {
                notes.push(format!(
                    "Części geometrii mieszanych, których format nie mieści: {}",
                    f.lost_parts
                ));
            }
            if f.unprojected > 0 {
                notes.push(format!(
                    "Obiekty bez geometrii, bo nie da się ich przeliczyć: {}",
                    f.unprojected
                ));
            }
            match format {
                "kml" => formats::export::kml(&f.list, &f.labels, name).into_bytes(),
                "gpx" => {
                    let none = f.list.iter().filter(|x| x.geom.is_none()).count();
                    if none > 0 {
                        notes.push(format!("GPX pomija obiekty bez geometrii: {none}"));
                    }
                    formats::export::gpx(&f.list, &f.labels).into_bytes()
                }
                "csv" => formats::export::csv(&f.list).into_bytes(),
                "obj" => crate::solid::to_obj(&f.list, &f.labels, to).into_bytes(),
                "landxml" => crate::solid::to_landxml(&f.list, &f.labels, to).into_bytes(),
                "dxf3d" => crate::solid::to_dxf(&f.list),
                "parquet" => {
                    let crs = pikieta_geo::Crs::epsg(to)
                        .ok()
                        .and_then(|c| c.projjson())
                        .and_then(|j| serde_json::from_str(&j).ok());
                    formats::parquet::write(&f.list, to, crs)
                }
                _ => formats::model::to_gml(&f.list, to, "w").into_bytes(),
            }
        }
        other => return Err(format!("Nieznany format eksportu {other}.")),
    };
    notes.extend(
        terrio::warnings::take()
            .into_iter()
            .take(20)
            .map(|w| format!("Zapis: {w}")),
    );
    Ok(Exported { bytes, notes })
}
