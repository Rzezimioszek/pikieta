//! Nowe obiekty i pola w pliku GML według opisu standardu (moduł „GML 2021”).
//!
//! Treść przychodzi jako wycinek XML w elemencie z deklaracjami `xmlns`. Przedrostki dopasowują się do
//! dokumentu po przestrzeni nazw: jeden program pisze `ges:`, inny `ges2021:`.

use std::cell::Cell;
use std::sync::Arc;

use serde_json::{json, Value};

use crate::edit::Writer;
use crate::geometry::GmlNames;
use crate::view::Reproject;
use crate::xml::{self, Element, Node};
use crate::{build_feature, epsg_from_srs, is_member, GmlDocument};

/// Deklaracje przestrzeni nazw elementu: przedrostek (pusty: domyślna) i adres.
pub(crate) fn spaces(e: &Element) -> Vec<(String, String)> {
    e.attrs
        .iter()
        .filter_map(|a| {
            let p = if &*a.name == "xmlns" {
                ""
            } else {
                a.name.strip_prefix("xmlns:")?
            };
            Some((p.to_string(), xml::unescape(&a.raw)))
        })
        .collect()
}

/// Przedrostki dla elementów i osobno dla atrybutów: domyślna przestrzeń nazw atrybutów nie dotyczy.
struct Rename(Vec<(String, String, String)>);
impl Rename {
    fn apply(&self, e: &mut Element) -> Result<(), String> {
        let find = |p: &str| {
            self.0
                .iter()
                .find(|x| x.0 == p)
                .ok_or_else(|| format!("nieznany przedrostek {p}"))
        };
        let new = {
            let to = &find(e.prefix())?.1;
            if to.is_empty() {
                e.local_name().to_string()
            } else {
                format!("{to}:{}", e.local_name())
            }
        };
        e.rename(&new);
        for a in e.attrs.iter_mut() {
            if let Some((p, l)) = a.name.split_once(':') {
                a.name = Arc::from(format!("{}:{l}", find(p)?.2));
            }
        }
        for c in e.children.iter_mut() {
            if let Node::Element(c) = c {
                self.apply(c)?;
            }
        }
        Ok(())
    }
}

fn is_field(n: &Node, name: &str) -> bool {
    matches!(n, Node::Element(e) if e.local_name() == name)
}

impl GmlDocument {
    /// Elementy wycinka z przedrostkami tego dokumentu; brakujące deklaracje trafiają do korzenia.
    fn adopt(&mut self, fragment: &str) -> Result<Vec<Element>, String> {
        let doc = xml::parse(fragment).map_err(|e| format!("błędny wycinek XML: {}", e.message))?;
        let wrap = doc.root().ok_or("pusty wycinek XML")?;
        let root = self.doc.root_mut().ok_or("pusty dokument")?;
        let mut known = spaces(root);
        let mut map = Vec::new();
        for (p, uri) in spaces(wrap) {
            let mut named = known
                .iter()
                .find(|(q, u)| *u == uri && !q.is_empty())
                .map(|x| x.0.clone());
            let plain = known.iter().any(|(q, u)| *u == uri && q.is_empty());
            if named.is_none() {
                let mut q = p.clone();
                while q.is_empty() || known.iter().any(|(k, _)| *k == q) {
                    q.push('n');
                }
                root.set_attr(&format!("xmlns:{q}"), &uri);
                known.push((q.clone(), uri.clone()));
                named = Some(q);
            }
            let named = named.unwrap_or_default();
            let element = if plain { String::new() } else { named.clone() };
            map.push((p, element, named));
        }
        self.names = GmlNames::from_root(root);
        let map = Rename(map);
        wrap.elements()
            .cloned()
            .map(|mut e| map.apply(&mut e).map(|_| e))
            .collect()
    }

    /// Układ współrzędnych nowych geometrii: taki jak w pliku, a w pustym pliku układ mapy.
    pub(crate) fn new_srs(&self, target: Option<u32>) -> Result<String, String> {
        self.default_srs()
            .filter(|s| epsg_from_srs(s).is_some())
            .or_else(|| {
                self.features
                    .iter()
                    .filter_map(|f| f.srs.clone())
                    .find(|s| epsg_from_srs(s).is_some())
            })
            .or_else(|| target.map(|t| format!("urn:ogc:def:crs:EPSG::{t}")))
            .ok_or_else(|| "nieznany układ współrzędnych pliku".into())
    }

    /// Wstawia obiekt na koniec kolekcji. Pusty element `geometria` dostaje geometrię GeoJSON
    /// (wschód, północ w układzie `target`); pusty napis: obiekt bez geometrii. Zwraca numer obiektu.
    pub fn insert_object(
        &mut self,
        fragment: &str,
        geojson: &str,
        target: Option<u32>,
    ) -> Result<usize, String> {
        let srs = self.new_srs(target)?;
        let Ok([mut object]) = <[Element; 1]>::try_from(self.adopt(fragment)?) else {
            return Err("wycinek XML ma mieć jeden obiekt".into());
        };
        let names = self.names.clone();
        let id = crate::gml_id_of(&names, &object).ok_or("obiekt bez gml:id")?;
        if self
            .features
            .iter()
            .enumerate()
            .any(|(i, f)| f.id == id && !self.is_deleted(i))
        {
            return Err(format!("obiekt {id} już jest w pliku"));
        }
        let gml = spaces(self.doc.root().ok_or("pusty dokument")?)
            .into_iter()
            .filter(|(p, _)| names.has_prefix(p))
            .map(|x| x.0)
            .max_by_key(|p| !p.is_empty())
            .ok_or("plik bez przestrzeni nazw GML")?;
        if let Some(slot) = object
            .children
            .iter_mut()
            .find(|c| is_field(c, "geometria"))
            .filter(|_| !geojson.is_empty())
        {
            let Node::Element(slot) = slot else {
                return Err("geometria nie jest elementem".into());
            };
            let g: Value =
                serde_json::from_str(geojson).map_err(|e| format!("błędny GeoJSON: {e}"))?;
            let re = Reproject::new(target, epsg_from_srs(&srs));
            let swapped = crate::east_first(Some(&srs));
            let bad = Cell::new(false);
            let map = |q: [f64; 3]| {
                let p = [q[1], q[0]];
                let mut p = re.as_ref().map_or(p, |r| r.apply(p));
                if swapped {
                    p.swap(0, 1);
                }
                if !(p[0].is_finite() && p[1].is_finite()) {
                    bad.set(true);
                }
                // Bazy z 2021 r. są płaskie; wysokość niosą rzędne.
                [p[0], p[1], f64::NAN]
            };
            let id_attr = format!("{}:id", if gml.is_empty() { "gml" } else { &gml });
            let mut w = Writer {
                p: &gml,
                id_attr: &id_attr,
                id: format!("{id}_g"),
                n: 0,
                d: 2,
            };
            let mut new = w.geometry(&g, &map)?;
            if bad.get() {
                return Err("geometrii nie da się przeliczyć do układu pliku".into());
            }
            new.set_attr(&id_attr, &format!("{id}_g"));
            new.set_attr("srsName", &srs);
            slot.set_child(new);
        }

        // Kolekcja: ostatni `featureMembers` przyjmuje obiekt do środka, `featureMember` ma po jednym.
        let root = self.doc.root().ok_or("pusty dokument")?;
        let last = root
            .children
            .iter()
            .enumerate()
            .rev()
            .find_map(|(i, n)| match n {
                Node::Element(e) if is_member(e.local_name()) => {
                    Some((i, e.name.to_string(), e.local_name().ends_with("embers")))
                }
                _ => None,
            });
        let (parent, node, inner) = match last {
            Some((i, _, true)) => (vec![i], object, None),
            other => {
                let name = other.map_or_else(
                    || {
                        if gml.is_empty() {
                            "featureMember".to_string()
                        } else {
                            format!("{gml}:featureMember")
                        }
                    },
                    |x| x.1,
                );
                let mut member = Element::new(&name);
                member.set_child(object);
                (Vec::new(), member, Some(0))
            }
        };
        let holder = self
            .doc
            .root_mut()
            .and_then(|r| r.element_at_mut(&parent))
            .ok_or("nie znaleziono kolekcji")?;
        holder.open();
        let at = holder
            .children
            .iter()
            .rposition(|c| matches!(c, Node::Element(_)))
            .map_or(holder.children.len(), |i| i + 1);
        holder.children.splice(
            at..at,
            [Node::Text(Arc::from("\n")), Node::Element(Box::new(node))],
        );
        // Za miejscem wstawienia mogą stać już tylko usunięte obiekty.
        let depth = parent.len();
        let shift = |p: &mut Vec<usize>| {
            if p.len() > depth && p[..depth] == parent[..] && p[depth] >= at {
                p[depth] += 2;
            }
        };
        self.paths.iter_mut().for_each(shift);
        self.deleted.values_mut().for_each(|(p, _, _)| shift(p));
        let mut path = parent;
        path.push(at + 1);
        path.extend(inner);
        let default_srs = self.default_srs();
        let el = self
            .doc
            .root()
            .and_then(|r| r.element_at(&path))
            .ok_or("nie znaleziono nowego obiektu")?;
        let f = build_feature(&self.names, el, default_srs.as_deref());
        self.features.push(f);
        self.paths.push(path);
        Ok(self.features.len() - 1)
    }

    /// Zastępuje wszystkie powtórzenia pola `name` elementami z wycinka (pusty: usuwa pole). Nowe pole staje
    /// za ostatnim z pól `before`. Zwraca poprzednią treść w tej samej postaci, do cofnięcia.
    pub fn replace_field(
        &mut self,
        feature: usize,
        name: &str,
        before: &[String],
        fragment: &str,
    ) -> Result<String, String> {
        self.check(feature)?;
        let new = self.adopt(fragment)?;
        if let Some(e) = new.iter().find(|e| e.local_name() != name) {
            return Err(format!("{} zamiast pola {name}", e.local_name()));
        }
        let mut old = Element::new("pola");
        for a in &self.doc.root().ok_or("pusty dokument")?.attrs {
            if &*a.name == "xmlns" || a.name.starts_with("xmlns:") {
                old.set_attr(&a.name, &xml::unescape(&a.raw));
            }
        }
        self.touch(feature);
        let path = self.paths[feature].clone();
        let e = self
            .doc
            .root_mut()
            .and_then(|r| r.element_at_mut(&path))
            .ok_or("nie znaleziono elementu obiektu")?;
        e.open();
        let first = e.children.iter().position(|c| is_field(c, name));
        let (gone, mut kept): (Vec<Node>, Vec<Node>) = std::mem::take(&mut e.children)
            .into_iter()
            .partition(|c| is_field(c, name));
        let at = first.unwrap_or_else(|| {
            kept.iter()
                .rposition(|c| {
                    matches!(c, Node::Element(x) if before.iter().any(|b| b == x.local_name())
                        || crate::schema::INHERITED.contains(&x.local_name()))
                })
                .map_or(0, |i| i + 1)
        });
        kept.splice(at..at, new.into_iter().map(|x| Node::Element(Box::new(x))));
        e.children = kept;
        old.open();
        old.children = gone;
        self.rebuild(feature);
        Ok(xml::Document {
            nodes: vec![Node::Element(Box::new(old))],
        }
        .to_xml())
    }

    /// Pola obiektu do formularza: `ns` przestrzeń nazw obiektu i `fields` {n: nazwa, t: tekst, h: odwołanie, c: pola w środku [nazwa, tekst]}.
    pub fn object_fields(&self, feature: usize) -> Result<Value, String> {
        self.check(feature)?;
        let e = self
            .element(feature)
            .ok_or("nie znaleziono elementu obiektu")?;
        let own = spaces(e);
        let root = spaces(self.doc.root().ok_or("pusty dokument")?);
        let ns = own.iter().chain(&root).find(|(p, _)| p == e.prefix());
        let fields: Value = e
            .elements()
            .filter(|c| self.names.find_geometry(c).is_none())
            .map(|c| {
                let inner = c.elements().next();
                json!({
                    "n": c.local_name(),
                    "t": if inner.is_none() { c.text().trim().to_string() } else { String::new() },
                    "h": c.attr_local("href"),
                    "u": c.attr_local("uom"),
                    "c": inner.map(|i| i.elements().map(|x| json!([x.local_name(), x.text().trim()])).collect::<Vec<_>>()),
                })
            })
            .collect();
        Ok(json!({ "ns": ns.map(|x| &x.1), "fields": fields }))
    }
}
