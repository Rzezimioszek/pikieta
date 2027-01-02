//! Edycja geometrii i obiektów: geometria jako GeoJSON w układzie mapy (wschód, północ), zapis
//! z powrotem do elementu GML w układzie i kolejności osi pliku; usuwanie (z możliwością
//! przywrócenia) i powielanie obiektów. Numery obiektów się nie zmieniają: usunięty obiekt zostaje
//! pustym miejscem w drzewie, powielony dostaje kolejny numer.

use std::cell::Cell;
use std::collections::HashMap;
use std::sync::Arc;

use serde_json::{json, Value};

use crate::geometry::{self, Geometry, GmlNames, P};
use crate::view::Reproject;
use crate::xml::{self, Element, Node};
use crate::{build_feature, epsg_from_srs, gml_id_of, is_member, GmlDocument};

/// Punkt pliku z wysokością (`NaN`: bez niej).
type P3 = [f64; 3];

/// Ścieżka elementu geometrii w obiekcie (jak przy odczycie: pierwsza geometria poza `boundedBy`).
pub(crate) fn geometry_path(names: &GmlNames, el: &Element) -> Option<Vec<usize>> {
    fn find(names: &GmlNames, e: &Element, path: &mut Vec<usize>) -> bool {
        if names.is_geometry(e) {
            return true;
        }
        for (i, c) in e.children.iter().enumerate() {
            if let Node::Element(c) = c {
                path.push(i);
                if find(names, c, path) {
                    return true;
                }
                path.pop();
            }
        }
        false
    }
    for (i, c) in el.children.iter().enumerate() {
        let Node::Element(c) = c else { continue };
        if names.is_gml(c) && c.local_name() == "boundedBy" {
            continue;
        }
        let mut path = vec![i];
        if find(names, c, &mut path) {
            return Some(path);
        }
    }
    None
}

/// Największa liczba miejsc po przecinku we współrzędnych elementu (do zapisu nowych), 3 domyślnie.
fn decimals(e: &Element) -> usize {
    let mut best: Option<usize> = None;
    let mut visit = |t: &str| {
        for n in t.split(|c: char| c.is_whitespace() || c == ',') {
            if let Some((_, frac)) = n.split_once('.') {
                if n.parse::<f64>().is_ok() {
                    best = Some(
                        best.unwrap_or(0)
                            .max(frac.trim_end_matches(|c: char| !c.is_ascii_digit()).len()),
                    );
                }
            } else if !n.is_empty() && n.parse::<f64>().is_ok() {
                best = Some(best.unwrap_or(0));
            }
        }
    };
    fn walk(e: &Element, f: &mut dyn FnMut(&str)) {
        if matches!(e.local_name(), "pos" | "posList" | "coordinates") {
            f(&e.text());
        }
        for c in e.elements() {
            walk(c, f);
        }
    }
    walk(e, &mut visit);
    // Pełne metry w pliku nie mogą zaokrąglać do metra nowych wierzchołków.
    best.unwrap_or(3).clamp(2, 9)
}

fn num(v: f64, d: usize) -> String {
    let s = format!("{v:.d$}");
    if s.starts_with('-')
        && s.trim_start_matches('-')
            .chars()
            .all(|c| c == '0' || c == '.')
    {
        s[1..].to_string()
    } else {
        s
    }
}

/// `out` jest wołane po kolei dla każdego wierzchołka.
fn geojson_coords(g: &Geometry, out: &dyn Fn(P) -> Value) -> Value {
    let pts = |v: &[P]| Value::Array(v.iter().map(|p| out(*p)).collect());
    match g {
        Geometry::Point(p) => json!({"type": "Point", "coordinates": out(*p)}),
        Geometry::Line(l) => json!({"type": "LineString", "coordinates": pts(l)}),
        Geometry::Polygon(r) => {
            json!({"type": "Polygon", "coordinates": r.iter().map(|x| pts(x)).collect::<Vec<_>>()})
        }
        Geometry::Multi(parts) => {
            let all = |k: &str| parts.iter().all(|p| p.kind() == k);
            if all("point") {
                json!({"type": "MultiPoint", "coordinates": parts.iter().map(|p| match p { Geometry::Point(q) => out(*q), _ => Value::Null }).collect::<Vec<_>>()})
            } else if all("line") {
                json!({"type": "MultiLineString", "coordinates": parts.iter().map(|p| match p { Geometry::Line(l) => pts(l), _ => Value::Null }).collect::<Vec<_>>()})
            } else if all("polygon") {
                json!({"type": "MultiPolygon", "coordinates": parts.iter().map(|p| match p { Geometry::Polygon(r) => Value::Array(r.iter().map(|x| pts(x)).collect()), _ => Value::Null }).collect::<Vec<_>>()})
            } else {
                json!({"type": "GeometryCollection", "geometries": parts.iter().map(|p| geojson_coords(p, out)).collect::<Vec<_>>()})
            }
        }
    }
}

/// Punkty z tablicy GeoJSON `[[x, y], …]`.
fn points(v: &Value, map: &dyn Fn([f64; 3]) -> P3) -> Result<Vec<P3>, String> {
    v.as_array()
        .ok_or("współrzędne nie są tablicą")?
        .iter()
        .map(|p| {
            let a = p.as_array().ok_or("punkt nie jest tablicą")?;
            match (
                a.first().and_then(Value::as_f64),
                a.get(1).and_then(Value::as_f64),
            ) {
                (Some(x), Some(y)) if x.is_finite() && y.is_finite() => Ok(map([
                    x,
                    y,
                    a.get(2).and_then(Value::as_f64).unwrap_or(f64::NAN),
                ])),
                _ => Err("punkt bez dwóch liczb".to_string()),
            }
        })
        .collect()
}

/// Budowa elementów GML z przedrostkiem `p`, nazwą atrybutu identyfikatora `id_attr` i bazą
/// identyfikatorów `id`.
pub(crate) struct Writer<'a> {
    pub(crate) p: &'a str,
    pub(crate) id_attr: &'a str,
    pub(crate) id: String,
    pub(crate) n: usize,
    pub(crate) d: usize,
}

impl Writer<'_> {
    fn el(&self, name: &str) -> Element {
        Element::new(&if self.p.is_empty() {
            name.to_string()
        } else {
            format!("{}:{name}", self.p)
        })
    }

    fn with_id(&mut self, name: &str) -> Element {
        let mut e = self.el(name);
        self.n += 1;
        e.set_attr(self.id_attr, &format!("{}_{}", self.id, self.n));
        e
    }

    fn text(&self, name: &str, pts: &[P3]) -> Element {
        let mut e = self.el(name);
        let high = pts.iter().any(|p| p[2].is_finite());
        let s: Vec<String> = pts
            .iter()
            .map(|p| {
                let n = if high { 3 } else { 2 };
                p[..n]
                    .iter()
                    .map(|v| num(if v.is_finite() { *v } else { 0.0 }, self.d))
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .collect();
        if high {
            e.set_attr("srsDimension", "3");
        }
        e.children.push(Node::Text(Arc::from(s.join(" "))));
        e
    }

    fn wrap(&self, name: &str, child: Element) -> Element {
        let mut e = self.el(name);
        e.children.push(Node::Element(Box::new(child)));
        e
    }

    fn point(&mut self, p: P3) -> Element {
        let mut e = self.with_id("Point");
        e.children
            .push(Node::Element(Box::new(self.text("pos", &[p]))));
        e
    }

    fn line(&mut self, l: &[P3]) -> Result<Element, String> {
        if l.len() < 2 {
            return Err("linia musi mieć co najmniej dwa wierzchołki".into());
        }
        let mut e = self.with_id("LineString");
        e.children
            .push(Node::Element(Box::new(self.text("posList", l))));
        Ok(e)
    }

    fn polygon(&mut self, rings: &[Vec<P3>]) -> Result<Element, String> {
        let mut e = self.with_id("Polygon");
        for (k, r) in rings.iter().enumerate() {
            let mut r = r.clone();
            if r.first().map(|p| [p[0], p[1]]) != r.last().map(|p| [p[0], p[1]]) {
                if let Some(&f) = r.first() {
                    r.push(f);
                }
            }
            if r.len() < 4 {
                return Err(
                    "pierścień wieloboku musi mieć co najmniej trzy różne wierzchołki".into(),
                );
            }
            let ring = self.wrap("LinearRing", self.text("posList", &r));
            e.children.push(Node::Element(Box::new(
                self.wrap(if k == 0 { "exterior" } else { "interior" }, ring),
            )));
        }
        if rings.is_empty() {
            return Err("wielobok bez pierścienia".into());
        }
        Ok(e)
    }

    /// Element geometrii z GeoJSON (współrzędne już w układzie i kolejności osi pliku).
    pub(crate) fn geometry(
        &mut self,
        g: &Value,
        map: &dyn Fn([f64; 3]) -> P3,
    ) -> Result<Element, String> {
        let c = g.get("coordinates").unwrap_or(&Value::Null);
        let kind = g.get("type").and_then(Value::as_str).unwrap_or("");
        let multi = |w: &mut Self, outer: &str, member: &str, parts: Vec<Element>| {
            let mut e = w.with_id(outer);
            for p in parts {
                e.children.push(Node::Element(Box::new(w.wrap(member, p))));
            }
            e
        };
        Ok(match kind {
            "Point" => {
                let p = points(&Value::Array(vec![c.clone()]), map)?;
                self.point(p[0])
            }
            "LineString" => self.line(&points(c, map)?)?,
            "Polygon" => {
                let rings = c
                    .as_array()
                    .ok_or("wielobok bez pierścieni")?
                    .iter()
                    .map(|r| points(r, map))
                    .collect::<Result<Vec<_>, _>>()?;
                self.polygon(&rings)?
            }
            "MultiPoint" => {
                let pts = points(c, map)?;
                let parts = pts.into_iter().map(|p| self.point(p)).collect();
                multi(self, "MultiPoint", "pointMember", parts)
            }
            "MultiLineString" => {
                let mut parts = Vec::new();
                for l in c.as_array().ok_or("brak linii")? {
                    parts.push(self.line(&points(l, map)?)?);
                }
                multi(self, "MultiCurve", "curveMember", parts)
            }
            "MultiPolygon" => {
                let mut parts = Vec::new();
                for p in c.as_array().ok_or("brak wieloboków")? {
                    let rings = p
                        .as_array()
                        .ok_or("wielobok bez pierścieni")?
                        .iter()
                        .map(|r| points(r, map))
                        .collect::<Result<Vec<_>, _>>()?;
                    parts.push(self.polygon(&rings)?);
                }
                multi(self, "MultiSurface", "surfaceMember", parts)
            }
            "GeometryCollection" => {
                let mut parts = Vec::new();
                for g in g
                    .get("geometries")
                    .and_then(Value::as_array)
                    .ok_or("brak geometrii")?
                {
                    parts.push(self.geometry(g, map)?);
                }
                multi(self, "MultiGeometry", "geometryMember", parts)
            }
            other => return Err(format!("nieobsługiwany rodzaj geometrii {other}")),
        })
    }
}

impl GmlDocument {
    pub(crate) fn default_srs(&self) -> Option<String> {
        let find = || {
            let root = self.doc.root()?;
            root.child("boundedBy")
                .and_then(|b| b.child("Envelope"))
                .and_then(|e| e.attr("srsName"))
                .or_else(|| root.attr_local("srsName"))
        };
        self.srs.get_or_init(find).clone()
    }

    pub(crate) fn check(&self, feature: usize) -> Result<(), String> {
        if feature >= self.features.len() {
            return Err("nie ma takiego obiektu".into());
        }
        if self.deleted.contains_key(&feature) {
            return Err("obiekt jest usunięty".into());
        }
        Ok(())
    }

    /// Czy obiekt został usunięty.
    pub fn is_deleted(&self, feature: usize) -> bool {
        self.deleted.contains_key(&feature)
    }

    /// Numery usuniętych obiektów (rosnąco).
    pub fn deleted(&self) -> Vec<usize> {
        let mut v: Vec<usize> = self.deleted.keys().copied().collect();
        v.sort_unstable();
        v
    }

    fn file_epsg(&self, feature: usize) -> Option<u32> {
        self.features[feature]
            .srs
            .as_deref()
            .and_then(epsg_from_srs)
            .or_else(|| self.epsg())
    }

    /// Geometria obiektu jako GeoJSON (współrzędne wschód, północ) w układzie `target` (bez
    /// przeliczenia, gdy `None` albo układ pliku jest nieznany). Łuki są już zagęszczone.
    /// `heights` dopisuje wysokości, gdy geometria je ma.
    pub fn geometry_geojson(
        &self,
        feature: usize,
        target: Option<u32>,
        heights: bool,
    ) -> Result<String, String> {
        self.check(feature)?;
        let f = &self.features[feature];
        let g = f.geometry.as_ref().ok_or_else(|| {
            f.geometry_error
                .clone()
                .unwrap_or_else(|| "obiekt nie ma geometrii".into())
        })?;
        let re = Reproject::new(self.file_epsg(feature), target);
        let z = f.z.as_ref().filter(|_| heights);
        let n = Cell::new(0);
        let out = |p: P| {
            let q = re.as_ref().map_or(p, |r| r.apply(p));
            let k = n.replace(n.get() + 1);
            match z.and_then(|z| z.get(k)).filter(|z| z.is_finite()) {
                Some(z) => json!([q[1], q[0], z]),
                None => json!([q[1], q[0]]),
            }
        };
        Ok(geojson_coords(g, &out).to_string())
    }

    /// Obiekty z wierzchołkiem w odległości najwyżej `tol` od jednego z miejsc (wschód, północ w układzie `target`).
    pub fn near(&self, places: &[[f64; 2]], target: Option<u32>, tol: f64) -> Vec<usize> {
        let mut re: Option<(Option<u32>, Option<Reproject>)> = None;
        (0..self.features.len())
            .filter(|&i| {
                let Some(g) = &self.features[i].geometry else {
                    return false;
                };
                let from = self.file_epsg(i);
                if re.as_ref().is_none_or(|r| r.0 != from) {
                    re = Some((from, Reproject::new(from, target)));
                }
                let re = re.as_ref().and_then(|r| r.1.as_ref());
                g.any_vertex(&mut |p| {
                    let [n, e] = re.map_or(p, |r| r.apply(p));
                    places
                        .iter()
                        .any(|q| (q[0] - e).abs() <= tol && (q[1] - n).abs() <= tol)
                })
            })
            .collect()
    }

    /// Czy geometria obiektu ma w pliku łuki. Zmiana geometrii zapisuje je jako łamane.
    pub fn has_arcs(&self, feature: usize) -> bool {
        fn arc(e: &Element) -> bool {
            e.local_name().starts_with("Arc")
                || e.local_name().starts_with("Circle")
                || e.elements().any(arc)
        }
        self.element(feature)
            .and_then(|e| self.names.find_geometry(e))
            .is_some_and(arc)
    }

    /// Zastępuje geometrię obiektu geometrią GeoJSON w układzie `target` (wschód, północ). Element
    /// geometrii zachowuje identyfikator i `srsName`; łuki stają się łamanymi. Wysokości zostają, jeśli geometria
    /// je miała; warstwa płaska pozostaje płaska.
    pub fn set_geometry_geojson(
        &mut self,
        feature: usize,
        geojson: &str,
        target: Option<u32>,
    ) -> Result<(), String> {
        self.check(feature)?;
        let g: Value = serde_json::from_str(geojson).map_err(|e| format!("błędny GeoJSON: {e}"))?;
        let path = self.paths[feature].clone();
        let el = self
            .element(feature)
            .ok_or("nie znaleziono elementu obiektu")?;
        let sub =
            geometry_path(&self.names, el).ok_or("obiekt nie ma elementu geometrii do zmiany")?;
        let old = el.element_at(&sub).ok_or("nie znaleziono geometrii")?;
        let id_attr = old
            .attrs
            .iter()
            .find(|a| xml::local(&a.name) == "id" && self.names.is_gml_attr(&a.name))
            .map(|a| a.name.to_string())
            .unwrap_or_else(|| {
                if old.prefix().is_empty() {
                    "id".into()
                } else {
                    format!("{}:id", old.prefix())
                }
            });
        let id = gml_id_of(&self.names, old)
            .unwrap_or_else(|| format!("{}_g", self.features[feature].id));
        let srs = old.attr("srsName");
        let prefix = old.prefix().to_string();
        let d = decimals(old);
        let re = Reproject::new(target, self.file_epsg(feature));
        // Do pliku w kolejności osi jego układu.
        let swapped = crate::east_first(self.features[feature].srs.as_deref());
        // Wysokości: podana, dawna w niezmienionym wierzchołku, a w nowym poprzedniego wierzchołka.
        let f = &self.features[feature];
        let shown = Reproject::new(self.file_epsg(feature), target);
        let key = |v: f64| (v / 1e-4).round() as i64;
        let old_z: Option<HashMap<(i64, i64), f64>> =
            f.z.as_ref().zip(f.geometry.as_ref()).map(|(z, g)| {
                let at = g.vertices().into_iter().zip(z);
                at.map(|(p, z)| (shown.as_ref().map_or(p, |r| r.apply(p)), *z))
                    .map(|(p, z)| ((key(p[1]), key(p[0])), z))
                    .collect()
            });
        let first = f.z.iter().flatten().copied().find(|z| z.is_finite());
        let last = Cell::new(first.unwrap_or(f64::NAN));
        let map = |q: [f64; 3]| -> P3 {
            let p = [q[1], q[0]];
            let mut p = re.as_ref().map_or(p, |r| r.apply(p));
            if swapped {
                p.swap(0, 1);
            }
            let Some(old) = &old_z else {
                return [p[0], p[1], f64::NAN];
            };
            let (x, y) = (key(q[0]), key(q[1]));
            let kept = || {
                (-1..=1)
                    .flat_map(|i| (-1..=1).map(move |j| (x + i, y + j)))
                    .find_map(|k| old.get(&k).copied())
            };
            let z = Some(q[2]).filter(|z| z.is_finite()).or_else(kept);
            if let Some(z) = z.filter(|z| z.is_finite()) {
                last.set(z);
            }
            [p[0], p[1], last.get()]
        };
        let mut w = Writer {
            p: &prefix,
            id_attr: &id_attr,
            id: id.clone(),
            n: 0,
            d,
        };
        let mut new = w.geometry(&g, &map)?;
        // Główny element geometrii: dawny identyfikator i układ.
        new.set_attr(&id_attr, &id);
        if let Some(s) = srs {
            new.set_attr("srsName", &s);
        }
        let (mut geom, z) = geometry::read_z(&new, 2)?;
        if swapped {
            geom.swap_axes();
        }
        self.touch(feature);
        let (last, parent) = sub.split_last().ok_or("pusta ścieżka geometrii")?;
        let full: Vec<usize> = path.iter().chain(parent).copied().collect();
        let parent = self
            .doc
            .root_mut()
            .and_then(|r| r.element_at_mut(&full))
            .ok_or("nie znaleziono elementu")?;
        parent.children[*last] = Node::Element(Box::new(new));
        let f = &mut self.features[feature];
        f.geometry = Some(geom);
        f.z = z;
        f.geometry_error = None;
        Ok(())
    }

    /// Ścieżka węzła do usunięcia: element `…member` z jednym obiektem albo sam obiekt.
    pub(crate) fn removable(&self, feature: usize) -> Vec<usize> {
        let path = &self.paths[feature];
        if path.len() >= 2 {
            let parent = &path[..path.len() - 1];
            if let Some(p) = self.doc.root().and_then(|r| r.element_at(parent)) {
                if is_member(p.local_name()) && p.elements().count() == 1 {
                    return parent.to_vec();
                }
            }
        }
        path.clone()
    }

    pub(crate) fn node_at_mut(&mut self, path: &[usize]) -> Option<&mut Node> {
        let (last, parent) = path.split_last()?;
        self.doc
            .root_mut()?
            .element_at_mut(parent)?
            .children
            .get_mut(*last)
    }

    /// Usuwa obiekt z dokumentu (numer obiektu zostaje, bez geometrii); [`Self::restore_feature`] cofa.
    pub fn delete_feature(&mut self, feature: usize) -> Result<(), String> {
        self.check(feature)?;
        let target = self.removable(feature);
        if target.is_empty() {
            return Err("nie można usunąć głównego elementu dokumentu".into());
        }
        let node = self
            .node_at_mut(&target)
            .ok_or("nie znaleziono elementu obiektu")?;
        let old = std::mem::replace(node, Node::Text(Arc::from("")));
        let f = self.features[feature].clone();
        let blank = &mut self.features[feature];
        blank.geometry = None;
        blank.z = None;
        blank.geometry_error = None;
        self.deleted.insert(feature, (target, old, f));
        Ok(())
    }

    /// Przywraca usunięty obiekt.
    pub fn restore_feature(&mut self, feature: usize) -> Result<(), String> {
        let entry = self
            .deleted
            .remove(&feature)
            .ok_or("obiekt nie jest usunięty")?;
        let Some(slot) = self.node_at_mut(&entry.0) else {
            // Bez miejsca w dokumencie obiekt zostaje wśród usuniętych, żeby nie przepadł.
            self.deleted.insert(feature, entry);
            return Err("nie znaleziono miejsca obiektu".into());
        };
        *slot = entry.1;
        self.features[feature] = entry.2;
        Ok(())
    }

    /// Powiela obiekt (z atrybutami i geometrią) na końcu kolekcji; identyfikatory `gml:id`
    /// w kopii dostają przyrostek. Zwraca numer nowego obiektu.
    pub fn copy_feature(&mut self, feature: usize) -> Result<usize, String> {
        self.check(feature)?;
        let target = self.removable(feature);
        if target.is_empty() {
            return Err("dokument ma jeden obiekt bez kolekcji: nie można go powielić".into());
        }
        let n = self.features.len();
        let names = &self.names;
        let mut node = self
            .doc
            .root()
            .and_then(|r| {
                let (last, parent) = target.split_last()?;
                r.element_at(parent)?.children.get(*last).cloned()
            })
            .ok_or("nie znaleziono elementu obiektu")?;
        fn renumber(e: &mut Element, names: &GmlNames, n: usize) {
            for a in e.attrs.iter_mut() {
                if xml::local(&a.name) == "id" && names.is_gml_attr(&a.name) {
                    a.raw = format!("{}_k{n}", a.raw);
                }
            }
            e.clear_raw();
            for c in e.children.iter_mut() {
                if let Node::Element(c) = c {
                    renumber(c, names, n);
                }
            }
        }
        let Node::Element(el) = &mut node else {
            return Err("obiekt nie jest elementem".into());
        };
        renumber(el, names, n);
        // Kopia na końcu elementu nadrzędnego (kolekcji): za ostatnim elementem, przed końcowym tekstem.
        let (_, parent) = target.split_last().ok_or("pusta ścieżka")?;
        let parent_path = parent.to_vec();
        let inner = self.paths[feature][target.len()..].to_vec();
        let container = self
            .doc
            .root_mut()
            .and_then(|r| r.element_at_mut(&parent_path))
            .ok_or("nie znaleziono kolekcji")?;
        let at = container
            .children
            .iter()
            .rposition(|c| matches!(c, Node::Element(_)))
            .map_or(container.children.len(), |i| i + 1);
        container.children.insert(at, node);
        // Wstawienie przesuwa późniejsze węzły tej kolekcji: poprawka ścieżek obiektów za miejscem wstawienia.
        let depth = parent_path.len();
        let shift = |p: &mut Vec<usize>| {
            if p.len() > depth && p[..depth] == parent_path[..] && p[depth] >= at {
                p[depth] += 1;
            }
        };
        self.paths.iter_mut().for_each(shift);
        self.deleted.values_mut().for_each(|(p, _, _)| shift(p));
        let mut path = parent_path.clone();
        path.push(at);
        path.extend(inner);
        let default_srs = self.default_srs();
        let el = self
            .doc
            .root()
            .and_then(|r| r.element_at(&path))
            .ok_or("nie znaleziono kopii")?;
        let f = build_feature(&self.names, el, default_srs.as_deref());
        self.features.push(f);
        self.paths.push(path);
        Ok(n)
    }
}

#[cfg(test)]
mod tests {
    use crate::GmlDocument;

    const DOC: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:egb="urn:egb" gml:id="c">
  <gml:featureMember>
    <egb:EGB_DzialkaEwidencyjna gml:id="d1">
      <egb:idDzialki>120907_4.0001.1</egb:idDzialki>
      <egb:geometria><gml:Polygon gml:id="g1" srsName="urn:ogc:def:crs:EPSG::2178"><gml:exterior><gml:LinearRing><gml:posList>5500000.00 7500000.00 5500000.00 7500010.00 5500010.00 7500010.00 5500000.00 7500000.00</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></egb:geometria>
    </egb:EGB_DzialkaEwidencyjna>
  </gml:featureMember>
  <gml:featureMember>
    <egb:EGB_PunktGraniczny gml:id="p1">
      <egb:idPunktu>P.1</egb:idPunktu>
      <egb:geometria><gml:Point gml:id="g2" srsName="urn:ogc:def:crs:EPSG::2178"><gml:pos>5500000.00 7500000.00</gml:pos></gml:Point></egb:geometria>
    </egb:EGB_PunktGraniczny>
  </gml:featureMember>
</gml:FeatureCollection>
"#;

    #[test]
    fn geometry_round_trip_without_change_keeps_coordinates() {
        let mut d = GmlDocument::parse(DOC).unwrap();
        let g = d.geometry_geojson(0, Some(2178), false).unwrap();
        assert!(g.contains("[7500000.0,5500000.0]"), "{g}");
        d.set_geometry_geojson(0, &g, Some(2178)).unwrap();
        let xml = d.to_xml();
        assert!(
            xml.contains("<gml:Polygon gml:id=\"g1\" srsName=\"urn:ogc:def:crs:EPSG::2178\">"),
            "{xml}"
        );
        assert!(
            xml.contains("5500000.00 7500000.00 5500000.00 7500010.00"),
            "{xml}"
        );
        assert_eq!(d.features[0].geometry.as_ref().unwrap().rings()[0].len(), 4);
    }

    #[test]
    fn move_vertex_and_reproject() {
        let mut d = GmlDocument::parse(DOC).unwrap();
        // Wierzchołek przesunięty o 1 m na wschód, z mapy w tym samym układzie.
        d.set_geometry_geojson(
            1,
            r#"{"type":"Point","coordinates":[7500001,5500000]}"#,
            Some(2178),
        )
        .unwrap();
        assert!(d
            .to_xml()
            .contains("<gml:pos>5500000.00 7500001.00</gml:pos>"));
        // Z mapy w PL-1992: z powrotem do strefy 7 (ten sam punkt przeliczony tam i z powrotem).
        let in92 = d.geometry_geojson(1, Some(2180), false).unwrap();
        d.set_geometry_geojson(1, &in92, Some(2180)).unwrap();
        assert!(
            d.to_xml()
                .contains("<gml:pos>5500000.00 7500001.00</gml:pos>"),
            "{}",
            d.to_xml()
        );
    }

    #[test]
    fn delete_restore_and_copy() {
        let mut d = GmlDocument::parse(DOC).unwrap();
        d.delete_feature(0).unwrap();
        assert!(!d.to_xml().contains("d1"));
        assert!(d.features[0].geometry.is_none());
        assert!(d.is_deleted(0));
        assert!(d.properties(0).is_empty());
        // Drugi obiekt nadal ma atrybuty pod swoim numerem.
        assert_eq!(d.property(1, "idPunktu").as_deref(), Some("P.1"));
        // Nieudane przywrócenie nie gubi obiektu: po naprawie miejsca da się je powtórzyć.
        let target = std::mem::replace(&mut d.deleted.get_mut(&0).unwrap().0, vec![999]);
        assert!(d.restore_feature(0).is_err());
        assert!(d.is_deleted(0));
        d.deleted.get_mut(&0).unwrap().0 = target;
        d.restore_feature(0).unwrap();
        assert_eq!(d.to_xml(), DOC);
        let k = d.copy_feature(0).unwrap();
        assert_eq!(k, 2);
        assert_eq!(d.features[2].class, "EGB_DzialkaEwidencyjna");
        assert_eq!(d.features[2].id, "d1_k2");
        assert_eq!(
            d.property(2, "idDzialki").as_deref(),
            Some("120907_4.0001.1")
        );
        assert!(d.to_xml().contains("gml:id=\"g1_k2\""));
        // Kopia też daje się zmienić i usunąć.
        d.set_geometry_geojson(2, r#"{"type":"Polygon","coordinates":[[[7500020,5500000],[7500030,5500000],[7500030,5500010]]]}"#, Some(2178)).unwrap();
        assert_eq!(d.features[2].geometry.as_ref().unwrap().rings()[0].len(), 4);
        d.delete_feature(2).unwrap();
        assert!(!d.to_xml().contains("d1_k2"));
        let again = GmlDocument::parse(&d.to_xml()).unwrap();
        assert_eq!(again.features.len(), 2);
    }
}
