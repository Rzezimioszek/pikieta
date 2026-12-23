//! Formaty z trzecim wymiarem (CityGML, CityJSON, OBJ, DXF 3D) i opis nowej, pustej warstwy.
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

/// Czy treść pliku `.gml` albo `.xml` to CityGML (deklaracja przestrzeni nazw jest na początku).
pub fn is_citygml(bytes: &[u8]) -> bool {
    let head = &bytes[..bytes.len().min(8192)];
    String::from_utf8_lossy(head)
        .to_ascii_lowercase()
        .contains("citygml")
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
/// kolejności (PL-1992) albo żadna, definicja układu.
fn north_first(sample: Option<P>, crs: Option<&Crs>) -> bool {
    let Some(p) = sample else { return false };
    let fits = |x: f64, y: f64| pikieta_crs::guess_epsg(x, y).is_some();
    match (fits(p[0], p[1]), fits(p[1], p[0])) {
        (true, false) => false,
        (false, true) => true,
        _ => crs.is_some_and(Crs::north_first),
    }
}

fn turn(items: &mut [Item], crs: Option<&Crs>) {
    let first = items
        .iter()
        .find_map(|i| i.geom.as_ref().and_then(Geom::first));
    if north_first(first, crs) {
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
    turn(&mut items, crs.as_ref());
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
