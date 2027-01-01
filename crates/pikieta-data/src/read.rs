//! Czytanie plików jako klas obiektów. Formaty wymiany czyta terrio, GeoParquet i DXF nasze czytniki
//! (Parquet z terrio powiększa moduł przeglądarkowy o 1,7 MB, a nasz DXF zna polskie strony kodowe).

use std::collections::{BTreeMap, HashMap};

use pikieta_geo::Crs;
use pikieta_io::dxf_read as dxf;
use terrio::{FieldType, FieldValue, Geometry};

use crate::model::{close, Field, Geom, Kind, Part, Row, Value, P};
use crate::source::{Class, Memory};

/// Plik do otwarcia: ścieżka albo treść (Shapefile razem z plikami towarzyszącymi).
pub enum Input {
    Path(String),
    Files(Vec<(String, Vec<u8>)>),
}

/// Klasy obiektów z pliku i to, co użytkownik powinien wiedzieć o wczytaniu.
pub struct Loaded {
    pub classes: Vec<Class>,
    pub crs: Option<Crs>,
    pub notes: Vec<String>,
}

/// Rozszerzenia plików czytanych przez [`read`].
pub const EXTENSIONS: &[&str] = &[
    "geojson",
    "json",
    "kml",
    "kmz",
    "gpx",
    "csv",
    "shp",
    "zip",
    "fgb",
    "gpkg",
    "mbtiles",
    "pmtiles",
    "parquet",
    "geoparquet",
    "dxf",
    "dwg",
    "mif",
    "tab",
    "gml",
    "xml",
    "obj",
    "pikw",
];

pub fn extension(name: &str) -> String {
    name.rsplit('.').next().unwrap_or("").to_ascii_lowercase()
}

/// Nazwa pliku bez katalogu i rozszerzenia.
pub fn stem(name: &str) -> &str {
    let n = name.rsplit(['/', '\\']).next().unwrap_or(name);
    n.rsplit_once('.').map_or(n, |(s, _)| s)
}

fn p(c: &terrio::vector::Coord) -> P {
    [c.x, c.y, c.z.unwrap_or(f64::NAN)]
}

fn line(c: &[terrio::vector::Coord]) -> Vec<P> {
    c.iter().map(p).collect()
}

/// Geometria terrio jako nasza; łuki jako łamane.
pub(crate) fn geom(g: &Geometry) -> Option<Geom> {
    fn walk(g: &Geometry, out: &mut Vec<Part>) {
        let ring = |r: &terrio::vector::Ring| close(line(&r.0));
        let poly = |e: &terrio::vector::Ring, h: &[terrio::vector::Ring]| {
            Part::Polygon(std::iter::once(ring(e)).chain(h.iter().map(ring)).collect())
        };
        match g {
            Geometry::Point(c) if c.x.is_finite() && c.y.is_finite() => out.push(Part::Point(p(c))),
            Geometry::Point(_) => {}
            Geometry::LineString(l) if l.len() > 1 => out.push(Part::Line(line(l))),
            Geometry::LineString(_) => {}
            Geometry::Polygon {
                exterior,
                interiors,
            } if !exterior.is_empty() => out.push(poly(exterior, interiors)),
            Geometry::Polygon { .. } => {}
            Geometry::MultiPoint(v) => out.extend(v.iter().map(|c| Part::Point(p(c)))),
            Geometry::MultiLineString(v) => out.extend(
                v.iter()
                    .filter(|l| l.len() > 1)
                    .map(|l| Part::Line(line(l))),
            ),
            Geometry::MultiPolygon(v) => out.extend(
                v.iter()
                    .filter(|(e, _)| !e.is_empty())
                    .map(|(e, h)| poly(e, h)),
            ),
            Geometry::GeometryCollection(v) => v.iter().for_each(|x| walk(x, out)),
            curved => walk(&curved.to_linear(), out),
        }
    }
    let mut parts = Vec::new();
    walk(g, &mut parts);
    let multi = parts.len() > 1
        || matches!(
            g,
            Geometry::MultiPoint(_)
                | Geometry::MultiLineString(_)
                | Geometry::MultiPolygon(_)
                | Geometry::MultiCurve(_)
                | Geometry::MultiSurface(_)
                | Geometry::GeometryCollection(_)
        );
    (!parts.is_empty()).then_some(Geom { parts, multi })
}

fn kind(t: FieldType) -> Kind {
    match t {
        FieldType::Integer => Kind::Int,
        FieldType::Float => Kind::Real,
        FieldType::Text => Kind::Text,
        FieldType::Boolean => Kind::Bool,
        FieldType::Blob => Kind::Blob,
        FieldType::Date => Kind::Date,
        FieldType::DateTime => Kind::DateTime,
        FieldType::Json => Kind::Json,
    }
}

fn value(v: FieldValue) -> Value {
    match v {
        FieldValue::Integer(x) => Value::Int(x),
        FieldValue::Float(x) => Value::Real(x),
        FieldValue::Text(s) | FieldValue::Date(s) | FieldValue::DateTime(s) => Value::Text(s),
        FieldValue::Boolean(b) => Value::Bool(b),
        FieldValue::Blob(b) => Value::Blob(b),
        FieldValue::Null => Value::Null,
    }
}

/// Układ warstwy: kod EPSG z pliku albo definicja (WKT).
fn layer_crs(l: &terrio::Layer) -> Option<Crs> {
    l.crs_epsg()
        .and_then(|c| Crs::epsg(c).ok())
        .or_else(|| l.crs_wkt().and_then(|w| Crs::parse(w).ok()))
        .map(Crs::identified)
}

/// Nazwy klas GPX po polsku; punkty śladów i tras powtarzają geometrię linii, więc odpadają.
fn gpx_class(name: &str) -> Option<&'static str> {
    match name {
        "waypoints" => Some("punkty"),
        "routes" => Some("trasy"),
        "tracks" => Some("ślady"),
        _ => None,
    }
}

/// Pola, które czytnik KML dodaje zawsze, bez treści od autora pliku.
const KML_EXTRA: &[&str] = &[
    "timestamp",
    "begin",
    "end",
    "altitudeMode",
    "tessellate",
    "extrude",
    "visibility",
    "drawOrder",
    "icon",
    "OGR_STYLE",
];

fn from_terrio(ds: terrio::VectorDataset, ext: &str, name: &str) -> Result<Loaded, String> {
    let mut out = Loaded {
        classes: Vec::new(),
        crs: None,
        notes: Vec::new(),
    };
    let (mut arcs, mut measures, mut empty) = (0usize, 0usize, 0usize);
    let single = ds.layers.len() == 1;
    for l in ds.layers {
        let class = match ext {
            "gpx" => match gpx_class(&l.name) {
                Some(c) => c.to_string(),
                None => continue,
            },
            // Jedna warstwa pliku nosi nazwę pliku: nazwy wewnętrzne bywają przypadkowe.
            "geojson" | "json" | "csv" | "fgb" if single => stem(name).to_string(),
            _ if l.name.trim().is_empty() => stem(name).to_string(),
            _ => l.name.clone(),
        };
        if l.features.is_empty() {
            continue;
        }
        let crs = layer_crs(&l);
        match (&out.crs, crs) {
            (None, c) => out.crs = c,
            (Some(a), Some(b)) if a.code() != b.code() => {
                return Err(format!(
                    "Warstwy pliku mają różne układy ({} i {}). Wczytaj je osobno.",
                    a.name(),
                    b.name()
                ))
            }
            _ => {}
        }
        let mut fields: Vec<Field> = l
            .schema
            .fields()
            .iter()
            .map(|f| Field {
                name: f.name.clone(),
                kind: kind(f.field_type),
            })
            .collect();
        let mut rows: Vec<Row> = Vec::with_capacity(l.features.len());
        for f in l.features {
            let g = f.geometry.as_ref();
            arcs += usize::from(g.is_some_and(Geometry::has_arcs));
            measures += usize::from(g.is_some_and(Geometry::has_m));
            let geom = g.and_then(geom);
            empty += usize::from(geom.is_none());
            let mut values: Vec<Value> = f.attributes.into_iter().map(value).collect();
            values.resize(fields.len(), Value::Null);
            rows.push(Row { geom, values });
        }
        if matches!(ext, "gpx" | "kml" | "kmz") {
            let keep: Vec<bool> = fields
                .iter()
                .enumerate()
                .map(|(i, f)| {
                    !(ext != "gpx" && KML_EXTRA.contains(&f.name.as_str()))
                        && rows.iter().any(|r| !r.values[i].is_empty())
                })
                .collect();
            let filter = |i: &mut usize| {
                *i += 1;
                keep[*i - 1]
            };
            let mut i = 0;
            fields.retain(|_| filter(&mut i));
            for r in &mut rows {
                let mut i = 0;
                r.values.retain(|_| filter(&mut i));
            }
        }
        // Foldery KML o tej samej nazwie to jedna klasa tylko wtedy, gdy mają te same pola.
        let mut unique = class.clone();
        let mut n = 2;
        while out.classes.iter().any(|c| c.name == unique) {
            unique = format!("{class} ({n})");
            n += 1;
        }
        out.classes.push(Class {
            name: unique,
            fields,
            source: Box::new(Memory::new(rows)),
        });
    }
    let mut note = |n: usize, text: &str| {
        if n > 0 {
            out.notes.push(format!("{text}: {n}"));
        }
    };
    note(arcs, "Obiekty z łukami zamienionymi na łamane");
    note(
        measures,
        "Obiekty z miarą M, której Pikieta nie przechowuje",
    );
    note(empty, "Obiekty bez geometrii");
    Ok(out)
}

/// Najwięcej kafli czytanych do pamięci jako obiekty.
const MAX_TILES: usize = 1500;

/// Kafle wektorowe (MBTiles, PMTiles) jako klasy: najdokładniejszy poziom, który nie ma za dużo kafli.
fn from_tiles(mut a: terrio::tiles::TileArchive, name: &str) -> Result<Loaded, String> {
    let fail = |e: terrio::Error| format!("Nie udało się odczytać {name}: {e}");
    if !a.is_vector() {
        return Err("Plik ma kafle z obrazami. Otwórz go jako raster.".into());
    }
    let (low, high) = a.zoom_range();
    let mut zoom = high;
    while zoom > low && a.tiles_at_zoom(zoom).map_err(fail)?.len() > MAX_TILES {
        zoom -= 1;
    }
    let mut options = terrio::VectorOpenOptions::default();
    options.tiles.zoom_level = Some(zoom);
    let terrio::Dataset::Vector(ds) = a.into_dataset(name, &options).map_err(fail)? else {
        return Err("Plik nie ma obiektów.".into());
    };
    let mut out = from_terrio(ds, "mbtiles", name)?;
    out.notes.push(format!(
        "Obiekty przecięte na granicach kafli, poziom {zoom} z {high}"
    ));
    Ok(out)
}

fn from_dxf(bytes: &[u8]) -> Result<Loaded, String> {
    let (list, rep) = dxf::read(bytes)?;
    from_drawing(list, rep, true)
}

fn from_dwg(bytes: Vec<u8>) -> Result<Loaded, String> {
    let (list, rep) = pikieta_io::dwg_read::read(bytes)?;
    from_drawing(list, rep, false)
}

/// Obiekty rysunku DXF albo DWG: warstwa rysunku to klasa, pola typ, tekst, z, kąt.
fn from_drawing(
    list: Vec<dxf::Entity>,
    rep: dxf::DxfReport,
    encoding: bool,
) -> Result<Loaded, String> {
    let field = |n: &str, kind| Field {
        name: n.into(),
        kind,
    };
    let mut by_layer: BTreeMap<String, Vec<Row>> = BTreeMap::new();
    for e in list {
        // Wysokość 0 w rysunku znaczy zwykle jej brak.
        let flat = |v: &[[f64; 3]]| v.iter().all(|p| p[2] == 0.0);
        let pts = |v: Vec<[f64; 3]>| -> Vec<P> {
            if flat(&v) {
                v.into_iter().map(|p| [p[0], p[1], f64::NAN]).collect()
            } else {
                v
            }
        };
        let geom = match e.geom {
            dxf::Geom::Point(p) => Geom::single(Part::Point(pts(vec![p])[0])),
            dxf::Geom::Line(v) => Geom::single(Part::Line(pts(v))),
            dxf::Geom::Polygon(v) => Geom::single(Part::Polygon(vec![close(pts(v))])),
            dxf::Geom::Rings(r) => Geom::single(Part::Polygon(
                r.into_iter().map(|v| close(pts(v))).collect(),
            )),
            // Bryła: wielobok wieloczęściowy ze ścian.
            dxf::Geom::Faces(f) => Geom {
                parts: f
                    .into_iter()
                    .map(|v| Part::Polygon(vec![close(pts(v))]))
                    .collect(),
                multi: true,
            },
        };
        let text = |s: String| {
            if s.is_empty() {
                Value::Null
            } else {
                Value::Text(s)
            }
        };
        let z = geom.first().map_or(f64::NAN, |p| p[2]);
        by_layer.entry(e.layer).or_default().push(Row {
            geom: Some(geom),
            values: vec![
                Value::Text(e.kind.into()),
                text(e.text),
                if z.is_finite() {
                    Value::Real(z)
                } else {
                    Value::Null
                },
                if e.angle != 0.0 {
                    Value::Real((e.angle * 1e4).round() / 1e4)
                } else {
                    Value::Null
                },
            ],
        });
    }
    let mut notes = Vec::new();
    if encoding {
        notes.push(format!("Tekst {}", rep.encoding));
    }
    if !rep.skipped.is_empty() {
        let list: Vec<String> = rep
            .skipped
            .iter()
            .map(|(k, v)| format!("{k} {v}"))
            .collect();
        notes.push(format!("Pominięte obiekty rysunku: {}", list.join(", ")));
    }
    Ok(Loaded {
        classes: by_layer
            .into_iter()
            .map(|(name, rows)| Class {
                name,
                fields: vec![
                    field("typ", Kind::Text),
                    field("tekst", Kind::Text),
                    field("z", Kind::Real),
                    field("kat", Kind::Real),
                ],
                source: Box::new(Memory::new(rows)),
            })
            .collect(),
        crs: None,
        notes,
    })
}

/// Obiekty o atrybutach tekstowych jako klasy; typ pola z wartości (zera wiodące to tekst, np. TERYT).
pub(crate) fn from_features(list: Vec<pikieta_formats::Feature>, epsg: u32) -> Loaded {
    let mut groups: Vec<(String, Vec<pikieta_formats::Feature>)> = Vec::new();
    let mut at: HashMap<String, usize> = HashMap::new();
    for f in list {
        let k = *at.entry(f.class.clone()).or_insert_with(|| {
            groups.push((f.class.clone(), Vec::new()));
            groups.len() - 1
        });
        groups[k].1.push(f);
    }
    let classes = groups
        .into_iter()
        .map(|(name, list)| {
            let mut fields: Vec<Field> = Vec::new();
            let mut at: HashMap<&str, usize> = HashMap::new();
            let mut columns: Vec<Vec<&str>> = Vec::new();
            for (k, v) in list.iter().flat_map(|f| &f.attrs) {
                let i = *at.entry(k.as_str()).or_insert_with(|| {
                    fields.push(Field {
                        name: k.clone(),
                        kind: Kind::Text,
                    });
                    columns.push(Vec::new());
                    fields.len() - 1
                });
                if !v.is_empty() {
                    columns[i].push(v);
                }
            }
            for (f, c) in fields.iter_mut().zip(columns) {
                f.kind = infer(c.into_iter());
            }
            let rows = list
                .iter()
                .map(|f| {
                    let mut values = vec![Value::Null; fields.len()];
                    for (k, v) in &f.attrs {
                        let i = at[k.as_str()];
                        values[i] = crate::model::parse_value(v, &fields[i])
                            .unwrap_or_else(|_| Value::Text(v.clone()));
                    }
                    Row {
                        geom: f.geom.as_ref().map(Geom::from_flat),
                        values,
                    }
                })
                .collect();
            Class {
                name,
                fields,
                source: Box::new(Memory::new(rows)),
            }
        })
        .collect();
    Loaded {
        classes,
        crs: Crs::epsg(epsg).ok().filter(|_| epsg != 0),
        notes: Vec::new(),
    }
}

fn from_parquet(bytes: &[u8], name: &str) -> Result<Loaded, String> {
    let (list, epsg) = pikieta_formats::parquet::read(bytes, stem(name))?;
    Ok(from_features(list, epsg))
}

/// Typ pola z wartości tekstowych; liczba z zerem na początku (kod) zostaje tekstem.
pub fn infer<'a>(values: impl Iterator<Item = &'a str>) -> Kind {
    let mut t: Option<Kind> = None;
    for v in values {
        let d = v.trim_start_matches('-');
        if (d.len() > 1 && d.starts_with('0') && !d.starts_with("0.")) || v.starts_with('+') {
            return Kind::Text;
        }
        if t != Some(Kind::Real) && v.parse::<i64>().is_ok() {
            t = Some(Kind::Int);
        } else if d.starts_with(|c: char| c.is_ascii_digit()) && v.parse::<f64>().is_ok() {
            t = Some(Kind::Real);
        } else {
            return Kind::Text;
        }
    }
    t.unwrap_or(Kind::Text)
}

/// Kolumna CSV z geometrią WKT, rozpoznana po treści: nazwy bywają dowolne (`geometria`, `ksztalt`).
fn wkt_column(text: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(text)
        .ok()?
        .trim_start_matches('\u{feff}');
    let head = text.lines().next()?;
    let sep = [';', ',', '\t', '|']
        .into_iter()
        .max_by_key(|c| head.matches(*c).count())?;
    let split = |l: &str| -> Vec<String> {
        let (mut out, mut quoted) = (vec![String::new()], false);
        for c in l.chars() {
            match c {
                '"' => quoted = !quoted,
                c if c == sep && !quoted => out.push(String::new()),
                c => {
                    if let Some(s) = out.last_mut() {
                        s.push(c);
                    }
                }
            }
        }
        out
    };
    let names = split(head);
    const KINDS: [&str; 7] = [
        "POINT",
        "LINESTRING",
        "POLYGON",
        "MULTIPOINT",
        "MULTILINESTRING",
        "MULTIPOLYGON",
        "GEOMETRYCOLLECTION",
    ];
    text.lines().skip(1).take(50).find_map(|l| {
        let at = split(l).iter().position(|v| {
            let v = v.trim().to_ascii_uppercase();
            let word = v.split([' ', '(']).next().unwrap_or("");
            v.contains('(') && KINDS.contains(&word)
        })?;
        names.get(at).cloned()
    })
}

/// Bajty w UTF-8 (bez zmian) albo Windows-1250 zamienione na UTF-8.
fn utf8(bytes: Vec<u8>, notes: &mut Vec<String>) -> Vec<u8> {
    if std::str::from_utf8(&bytes).is_ok() {
        return bytes;
    }
    notes.push("Tekst Windows-1250".into());
    let s: String = bytes
        .iter()
        .map(|&b| pikieta_core::cp1250::decode(b))
        .collect();
    s.into_bytes()
}

/// Strona kodowa DBF bez pliku CPG: polskie programy zapisują Windows-1250, a w nagłówku zwykle Latin-1.
fn dbf_encoding(dbf: Option<Vec<u8>>, cpg: bool, notes: &mut Vec<String>) -> Option<String> {
    let b = dbf.filter(|_| !cpg)?;
    let head = u16::from_le_bytes([*b.get(8)?, *b.get(9)?]) as usize;
    let body = b.get(head..)?;
    if body.is_ascii() {
        return None;
    }
    let enc = if std::str::from_utf8(body).is_ok() {
        "UTF-8"
    } else {
        "CP1250"
    };
    notes.push(format!("Brak pliku CPG, tekst odczytany jako {enc}"));
    Some(enc.into())
}

/// CityJSON ma ten sam kształt co GeoJSON: obiekt z polem `type`.
fn is_cityjson(bytes: &[u8]) -> bool {
    bytes
        .windows(10)
        .take(1 << 20)
        .any(|w| w == b"\"CityJSON\"")
}

/// Wszystkie warstwy pliku.
pub fn read(input: Input, only: &[String]) -> Result<Loaded, String> {
    let mut options = terrio::VectorOpenOptions {
        layers: only.to_vec(),
        ..Default::default()
    };
    // Kolumny X i Y w polskich plikach to często północ i wschód; kolejność sprawdza `settle_crs`.
    options.csv.keep_geom_columns = false;
    let fail = |name: &str, e: terrio::Error| format!("Nie udało się odczytać {name}: {e}");
    let mut notes = Vec::new();
    let _ = terrio::warnings::take();
    let mut out = match input {
        Input::Path(path) => {
            let name = path.rsplit(['/', '\\']).next().unwrap_or(&path).to_string();
            let ext = extension(&name);
            match ext.as_str() {
                "dxf" | "dwg" | "parquet" | "geoparquet" | "csv" | "json" | "geojson" | "gml"
                | "xml" | "obj" | "pikw" => {
                    let bytes = std::fs::read(&path)
                        .map_err(|e| format!("Nie można odczytać pliku {name}: {e}"))?;
                    return read(Input::Files(vec![(name, bytes)]), only);
                }
                "shp" => {
                    let side = |e: &str| {
                        [e.to_string(), e.to_uppercase()].iter().find_map(|e| {
                            std::fs::read(std::path::Path::new(&path).with_extension(e)).ok()
                        })
                    };
                    let dbf = side("dbf");
                    if dbf.is_none() {
                        notes.push("Brak pliku DBF: warstwa bez atrybutów".into());
                    }
                    options.shapefile.encoding =
                        dbf_encoding(dbf, side("cpg").is_some(), &mut notes);
                }
                _ => {}
            }
            if matches!(ext.as_str(), "mbtiles" | "pmtiles") {
                let a = terrio::tiles::TileArchive::open(&path).map_err(|e| fail(&name, e))?;
                from_tiles(a, &name)?
            } else {
                let mut ds = terrio::open_vector(&path, &options).map_err(|e| fail(&name, e))?;
                if ext == "fgb" {
                    crate::curves::fill(&mut ds, || {
                        std::fs::File::open(&path)
                            .map(std::io::BufReader::new)
                            .map_err(|e| format!("Nie można odczytać pliku {name}: {e}"))
                    })?;
                }
                from_terrio(ds, &ext, &name)?
            }
        }
        Input::Files(mut files) => {
            let main = files
                .iter()
                .position(|(n, _)| {
                    let e = extension(n);
                    EXTENSIONS.contains(&e.as_str())
                })
                .ok_or("Nie ma pliku w obsługiwanym formacie.")?;
            let ext = extension(&files[main].0);
            if ext == "shp" || ext == "tab" || ext == "mif" {
                // Zestaw plików czyta się z archiwum w pamięci.
                let name = files[main].0.clone();
                if ext == "shp" {
                    let side = |e: &str| files.iter().find(|(n, _)| extension(n) == e);
                    if side("dbf").is_none() {
                        notes.push("Brak pliku DBF: warstwa bez atrybutów".into());
                    }
                    options.shapefile.encoding = dbf_encoding(
                        side("dbf").map(|f| f.1.clone()),
                        side("cpg").is_some(),
                        &mut notes,
                    );
                }
                let zip = pikieta_formats::export::zip(&files);
                let ds = terrio::memory::open_vector_bytes(zip, &format!("{name}.zip"), &options)
                    .map_err(|e| fail(&name, e))?;
                from_terrio(ds, &ext, &name)?
            } else {
                let (name, bytes) = files.swap_remove(main);
                match ext.as_str() {
                    "dxf" => from_dxf(&bytes)?,
                    "dwg" => from_dwg(bytes)?,
                    "obj" => crate::solid::from_obj(&bytes, stem(&name))?,
                    // Zwykły GML ma własny silnik, tu trafia tylko CityGML i LandXML.
                    "gml" | "xml" => crate::solid::from_xml(&bytes)?,
                    // Nowa warstwa jest pusta, więc nie przechodzi przez sprawdzenie na końcu.
                    crate::solid::NEW_LAYER => return crate::solid::from_schema(&bytes),
                    "json" if is_cityjson(&bytes) => {
                        let v = serde_json::from_slice(&bytes)
                            .map_err(|e| format!("Nie udało się odczytać {name}: {e}"))?;
                        crate::solid::from_cityjson(&v)?
                    }
                    "parquet" | "geoparquet" => from_parquet(&bytes, &name)?,
                    "mbtiles" | "pmtiles" => from_tiles(
                        terrio::tiles::TileArchive::from_bytes(bytes)
                            .map_err(|e| fail(&name, e))?,
                        &name,
                    )?,
                    _ => {
                        let bytes = if ext == "csv" {
                            let b = utf8(bytes, &mut notes);
                            options.csv.geom_possible_names.extend(wkt_column(&b));
                            b
                        } else {
                            bytes
                        };
                        let copy = (ext == "fgb" && crate::curves::possible(&bytes))
                            .then(|| bytes.clone());
                        let mut ds = terrio::memory::open_vector_bytes(bytes, &name, &options)
                            .map_err(|e| fail(&name, e))?;
                        if let Some(b) = copy {
                            crate::curves::fill(&mut ds, || Ok(b.as_slice()))?;
                        }
                        from_terrio(ds, &ext, &name)?
                    }
                }
            }
        }
    };
    out.notes.extend(notes);
    out.notes.extend(
        terrio::warnings::take()
            .into_iter()
            .take(20)
            .map(|w| format!("Czytnik: {w}")),
    );
    if out.classes.is_empty() {
        return Err("W pliku nie ma obiektów.".into());
    }
    Ok(out)
}

/// Warstwy pliku w pamięci (GeoPackage w przeglądarce).
pub fn list_bytes(name: &str, bytes: &[u8]) -> Result<Vec<crate::Listed>, String> {
    let ds = terrio::memory::open_vector_bytes(bytes.to_vec(), name, &Default::default())
        .map_err(|e| format!("Nie udało się odczytać {name}: {e}"))?;
    Ok(ds
        .layers
        .iter()
        .map(|l| crate::Listed {
            name: l.name.clone(),
            count: l.features.len(),
            geometry: terrio::vector::geometry_type_name(l),
            epsg: l.crs_epsg().unwrap_or(0),
        })
        .collect())
}
