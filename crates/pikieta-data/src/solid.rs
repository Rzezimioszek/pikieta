//! Formaty z trzecim wymiarem (CityGML, CityJSON, OBJ, DXF 3D, LandXML) i opis nowej, pustej warstwy.
//!
//! Bryła jest wielobokiem wieloczęściowym: jedna część to jedna ściana z wysokościami wierzchołków.

use std::collections::{BTreeMap, HashMap};
use std::fmt::Write;

use pikieta_geo::Crs;
use pikieta_gml::xml::{self, Element};
use pikieta_io::dxf::DxfWriter;
use serde_json::Value as Json;

use crate::model::{close, Field, Geom, Kind, Part, Row, Value, P};
use crate::read::{infer, Loaded};
use crate::source::{Class, Memory};
use crate::table::Table;

/// Rozszerzenie opisu nowej warstwy.
pub const NEW_LAYER: &str = "pikw";
const NEW_FORMAT: &str = "pikieta-warstwa";

/// Czy plik `.gml` albo `.xml` czyta moduł danych, czyli CityGML albo LandXML (deklaracja przestrzeni nazw jest na początku).
pub fn is_citygml(bytes: &[u8]) -> bool {
    let head = &bytes[..bytes.len().min(8192)];
    let head = String::from_utf8_lossy(head).to_ascii_lowercase();
    head.contains("citygml") || head.contains("landxml")
}

fn is_landxml(bytes: &[u8]) -> bool {
    let head = &bytes[..bytes.len().min(8192)];
    String::from_utf8_lossy(head)
        .to_ascii_lowercase()
        .contains("landxml")
}

/// CityGML albo LandXML, zależnie od treści.
pub(crate) fn from_xml(bytes: &[u8]) -> Result<Loaded, String> {
    if is_landxml(bytes) {
        from_landxml(bytes)
    } else {
        from_citygml(bytes)
    }
}

/// Obiekt przed ustaleniem typów pól.
struct Item {
    class: String,
    geom: Option<Geom>,
    attrs: Vec<(String, String)>,
}

/// Klasy z typami pól odgadniętymi z wartości.
fn classes(items: Vec<Item>) -> Vec<Class> {
    let mut by: BTreeMap<String, Vec<Item>> = BTreeMap::new();
    for i in items {
        by.entry(i.class.clone()).or_default().push(i);
    }
    by.into_iter()
        .map(|(name, list)| {
            let mut names: Vec<String> = Vec::new();
            let mut at: HashMap<String, usize> = HashMap::new();
            for (k, _) in list.iter().flat_map(|i| &i.attrs) {
                if !at.contains_key(k) {
                    at.insert(k.clone(), names.len());
                    names.push(k.clone());
                }
            }
            let kinds: Vec<Kind> = names
                .iter()
                .map(|n| {
                    infer(
                        list.iter()
                            .flat_map(|i| &i.attrs)
                            .filter(|(k, _)| k == n)
                            .map(|(_, v)| v.as_str()),
                    )
                })
                .collect();
            let fields: Vec<Field> = names
                .into_iter()
                .zip(kinds)
                .map(|(name, kind)| Field { name, kind })
                .collect();
            let rows = list
                .into_iter()
                .map(|i| {
                    let mut values = vec![Value::Null; fields.len()];
                    for (k, v) in i.attrs {
                        let n = at[&k];
                        // Wartość niezgodna z odgadniętym typem nie może zniknąć: typ zna wszystkie wartości.
                        values[n] =
                            crate::model::parse_value(&v, &fields[n]).unwrap_or(Value::Text(v));
                    }
                    Row {
                        geom: i.geom,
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
        .collect()
}

/// Pierwsza liczba w pliku bywa północą albo wschodem. Rozstrzygają współrzędne w Polsce, a gdy pasują obie
/// kolejności (PL-1992), zwyczaj formatu `both`, a gdy żadna, definicja układu.
fn north_first(sample: Option<P>, crs: Option<&Crs>, both: Option<bool>) -> bool {
    let Some(p) = sample else { return false };
    let fits = |x: f64, y: f64| pikieta_crs::guess_epsg(x, y).is_some();
    match (fits(p[0], p[1]), fits(p[1], p[0])) {
        (true, false) => false,
        (false, true) => true,
        (true, true) if both.is_some() => both == Some(true),
        _ => crs.is_some_and(Crs::north_first),
    }
}

fn turn(items: &mut [Item], crs: Option<&Crs>, both: Option<bool>) {
    let first = items
        .iter()
        .find_map(|i| i.geom.as_ref().and_then(Geom::first));
    if north_first(first, crs, both) {
        for g in items.iter_mut().filter_map(|i| i.geom.as_mut()) {
            g.each_mut(&mut |p| p.swap(0, 1));
        }
    }
}

fn summary(items: &[Item]) -> Vec<String> {
    let faces: usize = items
        .iter()
        .filter_map(|i| i.geom.as_ref())
        .map(|g| g.parts.len())
        .sum();
    vec![format!("Ściany i powierzchnie: {faces}")]
}

// --- CityGML ---

fn xyz(text: &str, dim: usize) -> Option<Vec<P>> {
    let v: Vec<f64> = text
        .split_ascii_whitespace()
        .map(|t| t.parse().ok())
        .collect::<Option<_>>()?;
    if v.is_empty() || dim < 2 || !v.len().is_multiple_of(dim) {
        return None;
    }
    Some(
        v.chunks(dim)
            .map(|c| [c[0], c[1], c.get(2).copied().unwrap_or(f64::NAN)])
            .collect(),
    )
}

fn dim(e: &Element, inherited: usize) -> usize {
    e.attr_local("srsDimension")
        .and_then(|d| d.trim().parse().ok())
        .unwrap_or(inherited)
}

fn city_ring(e: &Element, d: usize) -> Option<Vec<P>> {
    let r = e.elements().find(|x| x.local_name() == "LinearRing")?;
    let d = dim(r, d);
    let pts = match r.child("posList") {
        Some(l) => xyz(&l.text(), dim(l, d))?,
        None => r
            .elements()
            .filter(|x| x.local_name() == "pos")
            .map(|x| xyz(&x.text(), dim(x, d))?.pop())
            .collect::<Option<_>>()?,
    };
    let pts = close(pts);
    (pts.len() > 3).then_some(pts)
}

/// Poziom szczegółowości z nazwy elementu, np. `lod2MultiSurface`.
fn lod_of(name: &str) -> Option<u8> {
    let d = name.strip_prefix("lod")?.bytes().next()?;
    d.is_ascii_digit().then(|| d - b'0')
}

struct City {
    faces: Vec<(u8, Part)>,
    bad: usize,
}

impl City {
    fn walk(&mut self, e: &Element, lod: u8, d: usize) {
        let d = dim(e, d);
        for c in e.elements() {
            let name = c.local_name();
            // Uogólniony zasięg i teksturowanie nie są ścianami obiektu.
            if matches!(name, "boundedBy") && c.child("Envelope").is_some() || name == "appearance"
            {
                continue;
            }
            let lod = lod_of(name).unwrap_or(lod);
            if matches!(name, "Polygon" | "Triangle" | "Rectangle" | "PolygonPatch") {
                let d = dim(c, d);
                let mut rings = Vec::new();
                for r in c.elements() {
                    if matches!(r.local_name(), "exterior" | "interior") {
                        match city_ring(r, d) {
                            Some(v) => rings.push(v),
                            None => self.bad += 1,
                        }
                    }
                }
                if !rings.is_empty() {
                    self.faces.push((lod, Part::Polygon(rings)));
                }
            } else {
                self.walk(c, lod, d);
            }
        }
    }
}

fn city_attrs(e: &Element, out: &mut Vec<(String, String)>) {
    for c in e.elements() {
        let name = c.local_name();
        if name.ends_with("Attribute") {
            if let (Some(n), Some(v)) = (c.attr("name"), c.child("value")) {
                out.push((n, v.text().trim().into()));
            }
        } else if name == "genericAttribute" || name == "adeOfAbstractBuilding" {
            city_attrs(c, out);
        } else if !c.has_elements() {
            let v = c.text().trim().to_string();
            if !v.is_empty() {
                out.push((name.into(), v));
            }
        }
    }
    let mut seen: HashMap<String, usize> = HashMap::new();
    for (n, _) in out.iter_mut() {
        let k = seen.entry(n.clone()).or_insert(0);
        *k += 1;
        if *k > 1 {
            *n = format!("{n}_{k}");
        }
    }
}

fn first_srs(e: &Element) -> Option<String> {
    e.attr("srsName")
        .or_else(|| e.elements().find_map(first_srs))
}

pub(crate) fn from_citygml(bytes: &[u8]) -> Result<Loaded, String> {
    let text = pikieta_gml::decode_bytes(bytes);
    let doc = xml::parse(&text).map_err(|e| format!("Błąd XML w {e}"))?;
    let root = doc.root().ok_or("Plik CityGML jest pusty.")?;
    let crs = first_srs(root)
        .and_then(|s| {
            // Układ złożony: pierwszy kod jest poziomy.
            let one = s.split(',').find(|p| p.contains("EPSG")).unwrap_or(&s);
            pikieta_gml::epsg_from_srs(one).or_else(|| pikieta_gml::epsg_from_srs(&s))
        })
        .and_then(|c| Crs::epsg(c).ok());
    let mut items = Vec::new();
    let mut bad = 0;
    for m in root
        .elements()
        .filter(|m| m.local_name().ends_with("Member") || m.local_name().ends_with("Members"))
    {
        for o in m.elements() {
            let mut c = City {
                faces: Vec::new(),
                bad: 0,
            };
            c.walk(o, 0, 3);
            bad += c.bad;
            let best = c.faces.iter().map(|f| f.0).max().unwrap_or(0);
            let parts: Vec<Part> = c
                .faces
                .into_iter()
                .filter(|f| f.0 == best)
                .map(|f| f.1)
                .collect();
            let mut attrs = Vec::new();
            if let Some(id) = o.attr_local("id") {
                attrs.push(("gml_id".into(), id));
            }
            if !parts.is_empty() {
                attrs.push(("lod".into(), best.to_string()));
            }
            city_attrs(o, &mut attrs);
            items.push(Item {
                class: o.local_name().into(),
                geom: (!parts.is_empty()).then_some(Geom { parts, multi: true }),
                attrs,
            });
        }
    }
    // Modele 3D budynków GUGiK mają wschód pierwszy, choć `srsName` wskazuje EPSG:2180 (północ, wschód).
    turn(&mut items, crs.as_ref(), Some(false));
    let mut notes = summary(&items);
    if bad > 0 {
        notes.push(format!("Niepoprawne pierścienie, pominięte: {bad}"));
    }
    Ok(Loaded {
        classes: classes(items),
        crs,
        notes,
    })
}

// --- LandXML ---

/// Punkty z listy liczb; w LandXML północ jest pierwsza.
fn land_points(text: &str, dim: usize) -> Option<Vec<P>> {
    let mut v = xyz(text, dim)?;
    v.iter_mut().for_each(|p| p.swap(0, 1));
    Some(v)
}

pub(crate) fn from_landxml(bytes: &[u8]) -> Result<Loaded, String> {
    let text = pikieta_gml::decode_bytes(bytes);
    let doc = xml::parse(&text).map_err(|e| format!("Błąd XML w {e}"))?;
    let root = doc.root().ok_or("Plik LandXML jest pusty.")?;
    let crs = root
        .child("CoordinateSystem")
        .and_then(|c| c.attr("epsgCode")?.trim().parse().ok())
        .and_then(|c| Crs::epsg(c).ok());
    let mut notes = Vec::new();
    if let Some(u) = root
        .child("Units")
        .and_then(|u| u.elements().next()?.attr("linearUnit"))
        .filter(|u| u != "meter")
    {
        notes.push(format!("Jednostka pliku to {u}, liczby zostają bez zmian"));
    }
    let mut items = Vec::new();
    let (mut bad, mut hidden) = (0, 0);
    let mut skipped: BTreeMap<String, usize> = BTreeMap::new();
    let named = |e: &Element| ("nazwa".to_string(), e.attr("name").unwrap_or_default());
    let line = |class: &str, name: (String, String), pts: Vec<P>| Item {
        class: class.into(),
        geom: Some(Geom::single(Part::Line(pts))),
        attrs: vec![name],
    };
    for group in root.elements() {
        match group.local_name() {
            "Surfaces" => {
                for s in group.elements().filter(|s| s.local_name() == "Surface") {
                    if let Some(d) = s.child("Definition") {
                        let mut at: HashMap<String, P> = HashMap::new();
                        for p in d.child("Pnts").into_iter().flat_map(Element::elements) {
                            match (p.attr("id"), land_points(&p.text(), 3)) {
                                (Some(id), Some(v)) if v.len() == 1 => {
                                    at.insert(id, v[0]);
                                }
                                _ => bad += 1,
                            }
                        }
                        let mut parts = Vec::new();
                        for f in d
                            .elements()
                            .filter(|f| f.local_name() == "Faces")
                            .flat_map(Element::elements)
                        {
                            // Trójkąt oznaczony `i="1"` leży poza granicą powierzchni.
                            if f.attr("i").as_deref() == Some("1") {
                                hidden += 1;
                                continue;
                            }
                            let ring: Option<Vec<P>> = f
                                .text()
                                .split_ascii_whitespace()
                                .map(|i| at.get(i).copied())
                                .collect();
                            match ring {
                                Some(mut r) if r.len() > 2 => {
                                    r.push(r[0]);
                                    parts.push(Part::Polygon(vec![r]));
                                }
                                _ => bad += 1,
                            }
                        }
                        let mut attrs = vec![named(s)];
                        attrs.extend(s.attr("desc").map(|d| ("opis".into(), d)));
                        attrs.push(("trojkaty".into(), parts.len().to_string()));
                        if !parts.is_empty() {
                            items.push(Item {
                                class: "powierzchnie".into(),
                                geom: Some(Geom { parts, multi: true }),
                                attrs,
                            });
                        }
                    }
                    let source = s.child("SourceData");
                    for b in source
                        .and_then(|s| s.child("Breaklines"))
                        .into_iter()
                        .flat_map(Element::elements)
                    {
                        let list = b.child("PntList3D").map(|l| land_points(&l.text(), 3));
                        match list.flatten() {
                            Some(v) if v.len() > 1 => {
                                items.push(line("linie_nieciaglosci", named(b), v));
                            }
                            _ => bad += 1,
                        }
                    }
                }
            }
            "CgPoints" => {
                for p in group.elements().filter(|p| p.local_name() == "CgPoint") {
                    let text = p.text();
                    let n = text.split_ascii_whitespace().count();
                    // Punkt bez współrzędnych odsyła do innego punktu pliku.
                    if n == 0 {
                        continue;
                    }
                    match land_points(&text, n) {
                        Some(v) if n < 4 && v.len() == 1 => {
                            let code = p.attr("code").or_else(|| p.attr("desc"));
                            items.push(Item {
                                class: "punkty".into(),
                                geom: Some(Geom::single(Part::Point(v[0]))),
                                attrs: std::iter::once(named(p))
                                    .chain(code.map(|c| ("kod".into(), c)))
                                    .collect(),
                            });
                        }
                        _ => bad += 1,
                    }
                }
            }
            "PlanFeatures" => {
                for f in group.elements() {
                    for l in f
                        .elements()
                        .filter(|g| g.local_name() == "CoordGeom")
                        .flat_map(Element::elements)
                    {
                        let pts = match (l.child("PntList3D"), l.child("PntList2D")) {
                            (Some(p), _) => land_points(&p.text(), 3),
                            (None, Some(p)) => land_points(&p.text(), 2),
                            _ => None,
                        };
                        match pts {
                            Some(v) if v.len() > 1 => items.push(line("linie", named(f), v)),
                            _ => *skipped.entry(l.local_name().into()).or_default() += 1,
                        }
                    }
                }
            }
            "Units" | "CoordinateSystem" | "Project" | "Application" | "FeatureDictionary" => {}
            other => *skipped.entry(other.into()).or_default() += 1,
        }
    }
    if items.is_empty() {
        return Err("Plik LandXML nie ma powierzchni, punktów ani linii.".into());
    }
    notes.extend(summary(&items));
    if hidden > 0 {
        notes.push(format!(
            "Trójkąty poza granicą powierzchni, pominięte: {hidden}"
        ));
    }
    if bad > 0 {
        notes.push(format!("Niepoprawne elementy LandXML, pominięte: {bad}"));
    }
    if !skipped.is_empty() {
        let list: Vec<&str> = skipped.keys().map(String::as_str).collect();
        notes.push(format!(
            "Elementy LandXML, których program nie czyta: {}",
            list.join(", ")
        ));
    }
    Ok(Loaded {
        classes: classes(items),
        crs,
        notes,
    })
}

/// Data i czas zapisu (UTC) jako atrybuty nagłówka; przeglądarkowy moduł nie ma zegara i je pomija.
fn now() -> String {
    #[cfg(target_family = "wasm")]
    return String::new();
    #[cfg(not(target_family = "wasm"))]
    {
        let s = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_secs());
        // Dni od 1970 na datę: rok liczony od marca, żeby luty był ostatni.
        let z = s / 86400 + 719_468;
        let (era, doe) = (z / 146_097, z % 146_097);
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let (d, m) = (doy - (153 * mp + 2) / 5 + 1, (mp + 2) % 12 + 1);
        let y = yoe + era * 400 + u64::from(m <= 2);
        format!(
            " date=\"{y:04}-{m:02}-{d:02}\" time=\"{:02}:{:02}:{:02}\"",
            s / 3600 % 24,
            s / 60 % 60,
            s % 60
        )
    }
}

/// Zapis LandXML 1.2: powierzchnie z trójkątów, punkty i linie. Pojedyncze trójkąty warstwy TIN tworzą jedną
/// powierzchnię klasy, a obiekt z wieloma ścianami własną.
pub(crate) fn to_landxml(
    list: &[pikieta_formats::model::Feature],
    labels: &[String],
    epsg: u32,
) -> String {
    let esc = xml::escape;
    let mut surfaces: Vec<(String, Vec<[P; 3]>)> = Vec::new();
    let mut single: HashMap<&str, usize> = HashMap::new();
    let (mut points, mut lines) = (String::new(), String::new());
    for (i, (f, label)) in list.iter().zip(labels).enumerate() {
        let name = if label.trim().is_empty() {
            (i + 1).to_string()
        } else {
            label.trim().to_string()
        };
        let parts = whole(f);
        let faces = parts
            .iter()
            .filter(|p| matches!(p, Part::Polygon(_)))
            .count();
        let at = if faces == 1 {
            *single.entry(f.class.as_str()).or_insert_with(|| {
                surfaces.push((f.class.clone(), Vec::new()));
                surfaces.len() - 1
            })
        } else {
            if faces > 1 {
                surfaces.push((name.clone(), Vec::new()));
            }
            surfaces.len().saturating_sub(1)
        };
        for p in parts {
            match p {
                Part::Point(q) => {
                    let _ = write!(
                        points,
                        "<CgPoint name=\"{}\">{:.4} {:.4}",
                        esc(&name),
                        q[1],
                        q[0]
                    );
                    if q[2].is_finite() {
                        let _ = write!(points, " {:.4}", q[2]);
                    }
                    points.push_str("</CgPoint>\n");
                }
                Part::Line(l) => {
                    let text: Vec<String> = l
                        .iter()
                        .map(up)
                        .map(|p| format!("{:.4} {:.4} {:.4}", p[1], p[0], p[2]))
                        .collect();
                    let end = |t: Option<&String>| t.cloned().unwrap_or_default();
                    let _ = writeln!(
                        lines,
                        "<PlanFeature name=\"{}\"><CoordGeom><IrregularLine><Start>{}</Start><End>{}</End><PntList3D>{}</PntList3D></IrregularLine></CoordGeom></PlanFeature>",
                        esc(&name),
                        end(text.first()),
                        end(text.last()),
                        text.join(" ")
                    );
                }
                Part::Polygon(r) => {
                    let r: Vec<Vec<P>> = r.iter().map(|r| r.iter().map(up).collect()).collect();
                    surfaces[at].1.extend(triangles(&r));
                }
            }
        }
    }
    let mut out = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<LandXML xmlns=\"http://www.landxml.org/schema/LandXML-1.2\" version=\"1.2\"{}>\n<Units><Metric areaUnit=\"squareMeter\" linearUnit=\"meter\" volumeUnit=\"cubicMeter\" temperatureUnit=\"celsius\" pressureUnit=\"milliBars\"/></Units>\n<CoordinateSystem epsgCode=\"{epsg}\"/>\n<Application name=\"Pikieta\"/>\n",
        now()
    );
    if !points.is_empty() {
        let _ = write!(out, "<CgPoints>\n{points}</CgPoints>\n");
    }
    if !lines.is_empty() {
        let _ = write!(out, "<PlanFeatures>\n{lines}</PlanFeatures>\n");
    }
    surfaces.retain(|s| !s.1.is_empty());
    if !surfaces.is_empty() {
        out.push_str("<Surfaces>\n");
        for (name, faces) in &surfaces {
            // Wspólny wierzchołek trójkątów jest zapisany raz: z tego programy odtwarzają sąsiedztwo.
            let mut ids: HashMap<[i64; 3], usize> = HashMap::new();
            let (mut pnts, mut body) = (String::new(), String::new());
            for t in faces {
                let mut f = t.map(|p| {
                    let next = ids.len() + 1;
                    *ids.entry(p.map(|v| (v * 1e4).round() as i64))
                        .or_insert_with(|| {
                            let _ = writeln!(
                                pnts,
                                "<P id=\"{next}\">{:.4} {:.4} {:.4}</P>",
                                p[1], p[0], p[2]
                            );
                            next
                        })
                });
                if f[0] == f[1] || f[1] == f[2] || f[0] == f[2] {
                    continue;
                }
                let turn = (t[1][0] - t[0][0]) * (t[2][1] - t[0][1])
                    - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1]);
                if turn < 0.0 {
                    f.swap(1, 2);
                }
                let _ = writeln!(body, "<F>{} {} {}</F>", f[0], f[1], f[2]);
            }
            let _ = write!(
                out,
                "<Surface name=\"{}\"><Definition surfType=\"TIN\">\n<Pnts>\n{pnts}</Pnts>\n<Faces>\n{body}</Faces>\n</Definition></Surface>\n",
                esc(name)
            );
        }
        out.push_str("</Surfaces>\n");
    }
    out.push_str("</LandXML>\n");
    out
}

// --- CityJSON ---

fn plain(v: &Json) -> Option<String> {
    match v {
        Json::Null => None,
        Json::String(s) => Some(s.clone()),
        v => Some(v.to_string()),
    }
}

/// Pierścienie na dowolnej głębokości: bryła, powłoki i powierzchnie różnią się tylko zagnieżdżeniem.
fn surfaces(v: &Json, at: &dyn Fn(u64) -> Option<P>, out: &mut Vec<Part>) {
    let Some(list) = v.as_array() else { return };
    let ring = |r: &Json| -> Option<Vec<P>> {
        let r = r
            .as_array()?
            .iter()
            .map(|i| at(i.as_u64()?))
            .collect::<Option<Vec<P>>>()?;
        (r.len() > 2).then(|| close(r))
    };
    let is_surface = list
        .first()
        .and_then(|r| r.get(0))
        .is_some_and(Json::is_u64);
    if is_surface {
        let rings: Option<Vec<Vec<P>>> = list.iter().map(ring).collect();
        out.extend(rings.map(Part::Polygon));
    } else {
        list.iter().for_each(|x| surfaces(x, at, out));
    }
}

pub(crate) fn from_cityjson(v: &Json) -> Result<Loaded, String> {
    let triple = |v: &Json| -> Option<[f64; 3]> {
        Some([
            v.get(0)?.as_f64()?,
            v.get(1)?.as_f64()?,
            v.get(2)?.as_f64()?,
        ])
    };
    let scale = triple(&v["transform"]["scale"]).unwrap_or([1.0; 3]);
    let shift = triple(&v["transform"]["translate"]).unwrap_or([0.0; 3]);
    let list: Vec<Option<P>> = v["vertices"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| triple(p).map(|p| std::array::from_fn(|k| p[k] * scale[k] + shift[k])))
        .collect();
    let at = |i: u64| list.get(i as usize).copied().flatten();
    let crs = v["metadata"]["referenceSystem"]
        .as_str()
        .and_then(|s| s.rsplit(['/', ':']).next()?.parse().ok())
        .and_then(|c| Crs::epsg(c).ok());
    let mut items = Vec::new();
    for (id, o) in v["CityObjects"].as_object().into_iter().flatten() {
        let lod = |g: &Json| -> f64 {
            g["lod"]
                .as_f64()
                .or_else(|| g["lod"].as_str()?.parse().ok())
                .unwrap_or(0.0)
        };
        let all: Vec<&Json> = o["geometry"].as_array().into_iter().flatten().collect();
        let best = all.iter().map(|g| lod(g)).fold(f64::NEG_INFINITY, f64::max);
        let mut parts = Vec::new();
        for g in all.iter().filter(|g| lod(g) == best) {
            surfaces(&g["boundaries"], &at, &mut parts);
        }
        let mut attrs = vec![("id".to_string(), id.clone())];
        if let Some(p) = o["parents"].get(0).and_then(Json::as_str) {
            attrs.push(("parent".into(), p.into()));
        }
        for (k, x) in o["attributes"].as_object().into_iter().flatten() {
            attrs.extend(plain(x).map(|x| (k.clone(), x)));
        }
        items.push(Item {
            class: o["type"].as_str().unwrap_or("CityObject").into(),
            geom: (!parts.is_empty()).then_some(Geom { parts, multi: true }),
            attrs,
        });
    }
    // CityJSON ma zawsze wschód jako pierwszą współrzędną.
    Ok(Loaded {
        notes: summary(&items),
        classes: classes(items),
        crs,
    })
}

// --- OBJ ---

pub(crate) fn from_obj(bytes: &[u8], name: &str) -> Result<Loaded, String> {
    let text = String::from_utf8_lossy(bytes);
    let mut at: Vec<P> = Vec::new();
    let (mut offset, mut crs) = ([0.0; 3], None);
    let mut items: Vec<(String, Vec<Part>)> = vec![(String::new(), Vec::new())];
    let mut bad = 0;
    for line in text.lines() {
        let mut w = line.split_ascii_whitespace();
        let index = |t: &str, n: usize| -> Option<usize> {
            let i: i64 = t.split('/').next()?.parse().ok()?;
            let i = if i < 0 { n as i64 + i } else { i - 1 };
            usize::try_from(i).ok().filter(|i| *i < n)
        };
        match w.next() {
            Some("v") => {
                let v: Vec<f64> = w.take(3).filter_map(|t| t.parse().ok()).collect();
                let [x, y, z] = v[..] else {
                    return Err("Plik OBJ ma niepoprawny wierzchołek.".into());
                };
                at.push([x + offset[0], y + offset[1], z + offset[2]]);
            }
            Some(k @ ("f" | "l" | "p")) => {
                let pts: Option<Vec<P>> = w.map(|t| index(t, at.len()).map(|i| at[i])).collect();
                let parts = &mut items.last_mut().ok_or("OBJ")?.1;
                match (k, pts) {
                    ("f", Some(p)) if p.len() > 2 => {
                        // Rzut pionowej ściany może mieć ten sam początek i koniec, więc domykamy zawsze.
                        let mut p = p;
                        p.push(p[0]);
                        parts.push(Part::Polygon(vec![p]));
                    }
                    ("l", Some(p)) if p.len() > 1 => parts.push(Part::Line(p)),
                    ("p", Some(p)) => parts.extend(p.into_iter().map(Part::Point)),
                    _ => bad += 1,
                }
            }
            Some("o" | "g") => {
                items.push((w.collect::<Vec<_>>().join(" "), Vec::new()));
            }
            // Nasz zapis odejmuje przesunięcie, bo programy 3D liczą w pojedynczej precyzji.
            Some("#") => match w.next() {
                Some("pikieta-przesuniecie") => {
                    let v: Vec<f64> = w.filter_map(|t| t.parse().ok()).collect();
                    if let [x, y, z] = v[..] {
                        offset = [x, y, z];
                    }
                }
                Some("pikieta-epsg") => {
                    crs = w
                        .next()
                        .and_then(|t| t.parse().ok())
                        .and_then(|c| Crs::epsg(c).ok());
                }
                _ => {}
            },
            _ => {}
        }
    }
    let items: Vec<Item> = items
        .into_iter()
        .filter(|(_, p)| !p.is_empty())
        .map(|(n, parts)| Item {
            class: name.into(),
            geom: Some(Geom {
                multi: parts.len() > 1,
                parts,
            }),
            attrs: vec![("nazwa".into(), n)],
        })
        .collect();
    let mut notes = summary(&items);
    notes.push("Wysokość to trzecia współrzędna pliku OBJ".into());
    if bad > 0 {
        notes.push(format!("Niepoprawne ściany, pominięte: {bad}"));
    }
    Ok(Loaded {
        classes: classes(items),
        crs,
        notes,
    })
}

/// Kierunek normalnej pierścienia (Newell).
fn normal(r: &[P]) -> P {
    let mut n = [0.0; 3];
    for w in r.windows(2) {
        let (a, b) = (w[0], w[1]);
        n[0] += (a[1] - b[1]) * (a[2] + b[2]);
        n[1] += (a[2] - b[2]) * (a[0] + b[0]);
        n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    n
}

/// Ściana z otworami jako trójkąty: OBJ i 3DFACE otworów nie mają.
pub fn triangles(rings: &[Vec<P>]) -> Vec<[P; 3]> {
    use geo::TriangulateEarcut;
    let Some(outer) = rings.first() else {
        return Vec::new();
    };
    let Some(o) = outer.first().copied() else {
        return Vec::new();
    };
    // Rzut na płaszczyznę układu, na której ściana ma największe pole, liczony od jej wierzchołka.
    let near: Vec<Vec<P>> = rings
        .iter()
        .map(|r| {
            r.iter()
                .map(|p| {
                    [
                        p[0] - o[0],
                        p[1] - o[1],
                        if p[2].is_finite() { p[2] - o[2] } else { 0.0 },
                    ]
                })
                .collect()
        })
        .collect();
    let n = normal(&near[0]).map(f64::abs);
    let (u, v) = if n[2] >= n[0] && n[2] >= n[1] {
        (0, 1)
    } else if n[0] >= n[1] {
        (1, 2)
    } else {
        (0, 2)
    };
    let mut back: HashMap<(u64, u64), P> = HashMap::new();
    let line = |i: usize| {
        geo::LineString::new(
            near[i]
                .iter()
                .map(|p| geo::Coord { x: p[u], y: p[v] })
                .collect(),
        )
    };
    for (r, q) in rings.iter().zip(&near) {
        for (a, b) in r.iter().zip(q) {
            back.entry((b[u].to_bits(), b[v].to_bits())).or_insert(*a);
        }
    }
    let poly = geo::Polygon::new(line(0), (1..near.len()).map(line).collect());
    poly.earcut_triangles_iter()
        .filter_map(|t| {
            let p = t
                .to_array()
                .map(|c| back.get(&(c.x.to_bits(), c.y.to_bits())).copied());
            Some([p[0]?, p[1]?, p[2]?])
        })
        .collect()
}

fn whole(f: &pikieta_formats::model::Feature) -> Vec<Part> {
    f.geom
        .as_ref()
        .map(|g| Geom::from_flat(g).parts)
        .unwrap_or_default()
}

fn up(p: &P) -> P {
    [p[0], p[1], if p[2].is_finite() { p[2] } else { 0.0 }]
}

/// Zapis OBJ. Współrzędne są pomniejszone o przesunięcie zapisane w komentarzu.
pub(crate) fn to_obj(
    list: &[pikieta_formats::model::Feature],
    labels: &[String],
    epsg: u32,
) -> String {
    let first = list
        .iter()
        .find_map(|f| Geom::from_flat(f.geom.as_ref()?).first());
    let o = first.map_or([0.0; 3], |p| [p[0].floor(), p[1].floor(), 0.0]);
    let mut out = format!(
        "# Pikieta\n# pikieta-epsg {epsg}\n# pikieta-przesuniecie {} {} {}\n",
        o[0], o[1], o[2]
    );
    let mut n = 0;
    for (f, label) in list.iter().zip(labels) {
        let name: String = label.split_whitespace().collect::<Vec<_>>().join("_");
        let _ = writeln!(out, "o {}", if name.is_empty() { "obiekt" } else { &name });
        let mut add = |k: char, pts: &[P]| {
            for p in pts.iter().map(up) {
                let _ = writeln!(
                    out,
                    "v {:.4} {:.4} {:.4}",
                    p[0] - o[0],
                    p[1] - o[1],
                    p[2] - o[2]
                );
            }
            out.push(k);
            for i in 0..pts.len() {
                let _ = write!(out, " {}", n + i + 1);
            }
            out.push('\n');
            n += pts.len();
        };
        for p in whole(f) {
            match p {
                Part::Point(q) => add('p', &[q]),
                Part::Line(l) => add('l', &l),
                Part::Polygon(r) if r.len() == 1 => add('f', &r[0][..r[0].len() - 1]),
                Part::Polygon(r) => triangles(&r).iter().for_each(|t| add('f', t)),
            }
        }
    }
    out
}

/// Zapis DXF z wysokościami: punkty, łamane 3D i ściany 3DFACE, klasy na osobnych warstwach.
pub(crate) fn to_dxf(list: &[pikieta_formats::model::Feature]) -> Vec<u8> {
    let mut w = DxfWriter::new();
    let mut colors: HashMap<String, String> = HashMap::new();
    for f in list {
        let n = colors.len() as i16;
        let layer = colors
            .entry(f.class.clone())
            .or_insert_with(|| w.layer(&f.class, n % 7 + 1))
            .clone();
        for p in whole(f) {
            match p {
                Part::Point(q) => {
                    let q = up(&q);
                    w.point(&layer, q[0], q[1], q[2]);
                }
                Part::Line(l) => {
                    let l: Vec<P> = l.iter().map(up).collect();
                    w.polyline(&layer, &l, false);
                }
                Part::Polygon(r) => {
                    let r: Vec<Vec<P>> = r.iter().map(|r| r.iter().map(up).collect()).collect();
                    if r.len() == 1 && matches!(r[0].len(), 4 | 5) {
                        w.face(&layer, &r[0][..r[0].len() - 1]);
                    } else {
                        for t in triangles(&r) {
                            w.face(&layer, &t);
                        }
                    }
                }
            }
        }
    }
    w.finish()
}

// --- Nowa warstwa ---

/// Opis nowej, pustej warstwy: `{format, version, name, epsg, fields: [[nazwa, typ]]}`.
pub(crate) fn from_schema(bytes: &[u8]) -> Result<Loaded, String> {
    let v: Json = serde_json::from_slice(bytes).map_err(|e| format!("Opis nowej warstwy: {e}"))?;
    if v["format"] != NEW_FORMAT {
        return Err("To nie jest opis nowej warstwy Pikiety.".into());
    }
    let name = v["name"].as_str().map(str::trim).unwrap_or("");
    if name.is_empty() {
        return Err("Nowa warstwa musi mieć nazwę.".into());
    }
    let code = v["epsg"].as_u64().unwrap_or(0) as u32;
    let crs = Crs::epsg(code).map_err(|e| e.to_string())?;
    let mut fields: Vec<Field> = Vec::new();
    for f in v["fields"].as_array().into_iter().flatten() {
        let n = f[0].as_str().unwrap_or("").trim();
        let kind = f[1].as_str().and_then(Kind::from_code);
        let kind = kind.ok_or_else(|| format!("Nieznany typ pola {n}."))?;
        if n.is_empty() {
            return Err("Nazwa pola nie może być pusta.".into());
        }
        if fields.iter().any(|f| f.name.eq_ignore_ascii_case(n)) {
            return Err(format!("Pole {n} już istnieje."));
        }
        fields.push(Field {
            name: n.into(),
            kind,
        });
    }
    Ok(Loaded {
        classes: vec![Class {
            name: name.into(),
            fields,
            source: Box::new(Memory::new(Vec::new())),
        }],
        crs: Some(crs),
        notes: Vec::new(),
    })
}

// --- Bufor dla widoku 3D ---

/// Najwięcej wierzchołków w jednym buforze widoku 3D.
const MAX_VERTICES: usize = 6_000_000;

/// Geometria z wysokościami w układzie `epsg`, tylko obiekty przecinające `bbox`. Układ bajtów jak w buforze
/// mapy, ale współrzędne są trójkami (`NaN`: brak wysokości), a za nimi numery i klasy obiektów.
/// Nagłówek: obiekty, liczby opisu, współrzędne, obiekty pominięte ponad limit.
pub fn buffer(
    t: &Table,
    epsg: u32,
    bbox: Option<[f64; 4]>,
    hides: &dyn Fn(usize, usize) -> bool,
) -> Result<Vec<u8>, String> {
    let project = t.projector(epsg)?;
    let (mut coords, mut ops): (Vec<f64>, Vec<u32>) = Default::default();
    let (mut nums, mut cls): (Vec<u32>, Vec<u32>) = Default::default();
    let mut skipped = 0u32;
    t.each(true, &mut |n, c, r| {
        if hides(n, c) {
            return Ok(());
        }
        let Some(g) = r.geom.as_ref().and_then(&project) else {
            return Ok(());
        };
        let near = |b: &[f64; 4]| g.bbox().is_some_and(|g| crate::model::overlaps(&g, b));
        if !bbox.as_ref().is_none_or(near) {
            return Ok(());
        }
        if coords.len() / 3 > MAX_VERTICES {
            skipped += 1;
            return Ok(());
        }
        nums.push(n as u32);
        cls.push(c as u32);
        ops.push(g.parts.len() as u32);
        let mut line = |l: &[P], ops: &mut Vec<u32>| {
            ops.extend([(coords.len() / 3) as u32, l.len() as u32]);
            coords.extend(l.iter().flatten());
        };
        for p in &g.parts {
            match p {
                Part::Point(q) => {
                    ops.push(1);
                    line(&[*q], &mut ops);
                    ops.pop();
                }
                Part::Line(l) => {
                    ops.push(2);
                    line(l, &mut ops);
                }
                Part::Polygon(r) => {
                    ops.extend([3, r.len() as u32]);
                    r.iter().for_each(|l| line(l, &mut ops));
                }
            }
        }
        Ok(())
    })?;
    let mut out = Vec::with_capacity(16 + coords.len() * 8 + ops.len() * 4 + nums.len() * 8);
    for v in [
        nums.len() as u32,
        ops.len() as u32,
        coords.len() as u32,
        skipped,
    ] {
        out.extend(v.to_le_bytes());
    }
    coords.iter().for_each(|c| out.extend(c.to_le_bytes()));
    for v in ops.iter().chain(&nums).chain(&cls) {
        out.extend(v.to_le_bytes());
    }
    Ok(out)
}
