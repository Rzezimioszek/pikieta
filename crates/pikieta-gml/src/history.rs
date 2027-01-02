//! Zmiany wobec wczytanego pliku i zapis z historią wersji (moduł „GML 2021”).
//!
//! Silnik pamięta obiekt sprzed pierwszej zmiany, a wersje powstają dopiero przy zapisie: wiele poprawek
//! tego samego obiektu to jedna nowa wersja, a cofnięcie poprawki nie zostawia śladu. Zależności między
//! datami są w ograniczeniach klasy `EGB_ObiektOgolny` (Dz.U. 2024 poz. 219).

use std::sync::Arc;

use serde_json::{json, Value};

use crate::control::count;
use crate::edit::geometry_path;
use crate::geometry::GmlNames;
use crate::make::spaces;
use crate::xml::{self, local, Element, Node};
use crate::{build_feature, is_member, GmlDocument};

/// Ustawienia zapisu z historią.
pub struct Work<'a> {
    /// Chwila zmiany wspólna dla całej pracy, `2026-01-31T12:00:00`.
    pub at: &'a str,
    /// Numer operatu (BDOT500 i GESUT); pusty: bez zmiany.
    pub survey: &'a str,
    /// Dopisuje poprzednie wersje zmienionych obiektów.
    pub archive: bool,
    /// Tylko obiekty dodane, zmienione i usunięte.
    pub only: bool,
}

/// Ta sama treść, niezależnie od odstępów i zapisu znaczników.
fn same(a: &Element, b: &Element) -> bool {
    let attrs = |e: &Element| {
        let mut v: Vec<(String, String)> = e
            .attrs
            .iter()
            .map(|a| (a.name.to_string(), xml::unescape(&a.raw)))
            .collect();
        v.sort();
        v
    };
    let (x, y): (Vec<_>, Vec<_>) = (a.elements().collect(), b.elements().collect());
    a.name == b.name
        && attrs(a) == attrs(b)
        && x.len() == y.len()
        && x.iter().zip(&y).all(|(p, q)| same(p, q))
        && (!x.is_empty() || a.text().trim() == b.text().trim())
}

/// Nazwy pól, które się różnią.
fn differing(a: &Element, b: &Element) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for c in a.elements().chain(b.elements()) {
        let n = c.local_name();
        if out.iter().any(|x| x == n) {
            continue;
        }
        let (p, q): (Vec<_>, Vec<_>) = (
            a.elements().filter(|e| e.local_name() == n).collect(),
            b.elements().filter(|e| e.local_name() == n).collect(),
        );
        if p.len() != q.len() || p.iter().zip(&q).any(|(x, y)| !same(x, y)) {
            out.push(n.to_string());
        }
    }
    out
}

fn drop_field(e: &mut Element, name: &str) {
    e.children
        .retain(|c| !matches!(c, Node::Element(c) if c.local_name() == name));
}

/// Wpisuje pole na dawne miejsce, a nowe za ostatnim z pól `before`.
fn put(e: &mut Element, name: &str, before: &[&str], text: &str) {
    let full = match e.prefix() {
        "" => name.to_string(),
        p => format!("{p}:{name}"),
    };
    let mut new = Element::new(&full);
    new.set_text(text);
    let new = Node::Element(Box::new(new));
    let at = |names: &[&str]| {
        e.children
            .iter()
            .rposition(|c| matches!(c, Node::Element(c) if names.contains(&c.local_name())))
    };
    match at(&[name]) {
        Some(i) => e.children[i] = new,
        None => {
            let i = at(before).map_or(0, |i| i + 1);
            e.children.insert(i, new);
        }
    }
}

fn field(e: &Element, name: &str) -> String {
    e.child(name)
        .map(|c| c.text().trim().to_string())
        .unwrap_or_default()
}

const START: &[&str] = &["idIIP", "startObiekt", "startWersjaObiekt"];

/// Zamyka wersję; `object`: razem z obiektem.
fn close(e: &mut Element, at: &str, object: bool) {
    put(e, "koniecWersjaObiekt", START, at);
    if object {
        let before = [START, &["koniecWersjaObiekt"]].concat();
        put(e, "koniecObiekt", &before, at);
    }
}

/// `wersjaId` w identyfikatorze obiektu.
fn set_version(e: &mut Element, at: &str) {
    let inner = |e: &mut Element, name: Option<&str>| {
        e.children
            .iter()
            .position(|c| matches!(c, Node::Element(c) if name.is_none_or(|n| c.local_name() == n)))
    };
    let Some(i) = inner(e, Some("idIIP")) else {
        return;
    };
    if let Node::Element(id) = &mut e.children[i] {
        if let Some(Node::Element(id)) = inner(id, None).map(|k| &mut id.children[k]) {
            put(id, "wersjaId", &["lokalnyId", "przestrzenNazw"], at);
        }
    }
}

/// Identyfikatory `gml:id` w poprzedniej wersji nie mogą powtarzać się z obecną.
fn rename_ids(e: &mut Element, names: &GmlNames, suffix: &str) {
    for a in e.attrs.iter_mut() {
        if local(&a.name) == "id" && names.is_gml_attr(&a.name) {
            a.raw = format!("{}{suffix}", a.raw);
        }
    }
    e.clear_raw();
    for c in e.children.iter_mut() {
        if let Node::Element(c) = c {
            rename_ids(c, names, suffix);
        }
    }
}

enum Kind<'a> {
    Added,
    Changed(&'a Element),
    Deleted(&'a Element),
}

impl GmlDocument {
    /// Zapamiętuje obiekt przed pierwszą zmianą.
    pub(crate) fn touch(&mut self, feature: usize) {
        if feature >= self.born || self.before.contains_key(&feature) {
            return;
        }
        if let Some(e) = self.element(feature) {
            let e = e.clone();
            self.before.insert(feature, e);
        }
    }

    /// Zmiany są już w pliku źródłowym: następne liczą się od tego stanu.
    pub fn settle(&mut self) {
        self.before.clear();
        self.born = self.features.len();
        self.gone = self.deleted.keys().copied().collect();
    }

    /// Obecny obiekt do porównania z dawnym. Zapis tego samego kształtu bywa inny (liczba miejsc, `gml:id`,
    /// rodzaj elementu), więc geometria, która wróciła na miejsce, jest tu brana z dawnego.
    fn now(&self, i: usize, old: &Element) -> Option<Element> {
        let mut e = self.element(i)?.clone();
        let was = build_feature(&self.names, old, self.default_srs().as_deref());
        let is = &self.features[i];
        if was.geometry.is_some()
            && was.geometry == is.geometry
            && was.z == is.z
            && was.srs == is.srs
            && count(old) == count(&e)
        {
            let (a, b) = (
                geometry_path(&self.names, old),
                geometry_path(&self.names, &e),
            );
            if let (Some(a), Some(b)) = (a, b) {
                if let (Some(g), Some(slot)) = (old.element_at(&a), e.element_at_mut(&b)) {
                    *slot = g.clone();
                }
            }
        }
        Some(e)
    }

    fn kind(&self, i: usize) -> Option<Kind<'_>> {
        if let Some((target, node, _)) = self.deleted.get(&i) {
            if i >= self.born || self.gone.contains(&i) {
                return None;
            }
            let inner = self.paths[i].get(target.len()..)?;
            let e = match node {
                Node::Element(e) => e.element_at(inner)?,
                _ => return None,
            };
            return Some(Kind::Deleted(self.before.get(&i).unwrap_or(e)));
        }
        // Przywrócony po zapisie, w którym go zabrakło, jest dla pliku nowy.
        if i >= self.born || self.gone.contains(&i) {
            return Some(Kind::Added);
        }
        let old = self.before.get(&i)?;
        (!same(old, &self.now(i, old)?)).then_some(Kind::Changed(old))
    }

    fn touched(&self) -> Vec<usize> {
        let mut v: Vec<usize> = self
            .before
            .keys()
            .chain(self.deleted.keys())
            .chain(&self.gone)
            .copied()
            .filter(|i| *i < self.born)
            .chain(self.born..self.features.len())
            .collect();
        v.sort_unstable();
        v.dedup();
        v
    }

    /// Obiekty dodane, zmienione i usunięte: {i, k: a|c|d, c: klasa, id, l: etykieta, f: zmienione pola}.
    pub fn changes(&self) -> Value {
        self.touched()
            .into_iter()
            .filter_map(|i| {
                let (k, fields) = match self.kind(i)? {
                    Kind::Added => ("a", Vec::new()),
                    Kind::Changed(old) => ("c", differing(old, &self.now(i, old)?)),
                    Kind::Deleted(_) => ("d", Vec::new()),
                };
                let f = self.deleted.get(&i).map_or(&self.features[i], |d| &d.2);
                Some(json!({"i": i, "k": k, "c": f.class, "id": f.id, "l": f.label, "f": fields}))
            })
            .collect()
    }

    /// Przywraca obiekt z wczytanego pliku; [`Self::unrevert`] cofa.
    pub fn revert(&mut self, feature: usize) -> Result<(), String> {
        self.check(feature)?;
        let old = self
            .before
            .get(&feature)
            .cloned()
            .ok_or("obiekt nie był zmieniony")?;
        let now = self.swap(feature, old)?;
        self.reverted.entry(feature).or_default().push(now);
        Ok(())
    }

    pub fn unrevert(&mut self, feature: usize) -> Result<(), String> {
        self.check(feature)?;
        let old = self
            .reverted
            .get_mut(&feature)
            .and_then(Vec::pop)
            .ok_or("obiekt nie był przywrócony")?;
        self.swap(feature, old).map(|_| ())
    }

    fn swap(&mut self, feature: usize, e: Element) -> Result<Element, String> {
        let path = self.paths[feature].clone();
        let slot = self
            .doc
            .root_mut()
            .and_then(|r| r.element_at_mut(&path))
            .ok_or("nie znaleziono elementu obiektu")?;
        let now = std::mem::replace(slot, e);
        self.rebuild(feature);
        Ok(now)
    }

    /// Czy element jest w schemacie z 2021 r. (starsze przestrzenie nazw zaczynają się od `urn:gugik`).
    fn modern(&self, e: &Element) -> bool {
        let root = self.doc.root().map(spaces).unwrap_or_default();
        spaces(e)
            .iter()
            .chain(&root)
            .find(|(p, _)| p == e.prefix())
            .is_some_and(|(_, u)| !u.starts_with("urn:"))
    }

    /// Obiekt w pliku wynikowym: obecna wersja, a przed nią poprzednia.
    fn versions(&self, i: usize, w: &Work) -> Result<Option<Vec<Element>>, String> {
        let Some(kind) = self.kind(i) else {
            return Ok(None);
        };
        let survey = |e: &mut Element, force: bool| {
            let class = e.local_name();
            let before: &[&str] = if class.starts_with("GES_") {
                &["zrodlo", "dataPrzyjeciaDoZasobu"]
            } else if class.starts_with("OT_") {
                &["zrodlo", "dataPrzyjeciaDoZasobu", "informacjaDodatkowa"]
            } else {
                return;
            };
            if !w.survey.is_empty()
                && self.modern(e)
                && (force || field(e, "numerOperatu").is_empty())
            {
                let before = [START, &["koniecWersjaObiekt", "koniecObiekt"], before].concat();
                put(e, "numerOperatu", &before, w.survey);
            }
        };
        let dated = |e: &Element| -> Result<bool, String> {
            let start = field(e, "startWersjaObiekt");
            if start.is_empty() {
                return Ok(false);
            }
            if start.get(..19).unwrap_or(&start) >= w.at {
                return Err(format!(
                    "{}: wersja zaczyna się {start}, później niż chwila zmiany",
                    self.features[i].id
                ));
            }
            Ok(true)
        };
        Ok(Some(match kind {
            Kind::Added => {
                let mut e = self.element(i).ok_or("brak obiektu")?.clone();
                // Nowy obiekt zaczyna się w chwili zmiany, także część podzielonego: wtedy kończy się pierwotny.
                if self.modern(&e) && !field(&e, "startWersjaObiekt").is_empty() {
                    put(&mut e, "startObiekt", START, w.at);
                    put(&mut e, "startWersjaObiekt", START, w.at);
                    set_version(&mut e, w.at);
                }
                survey(&mut e, false);
                vec![e]
            }
            Kind::Deleted(old) => {
                // Obiekt bez dat wersji nie ma gdzie zapisać końca, więc znika.
                if !dated(old)? {
                    return Ok(Some(Vec::new()));
                }
                let mut e = old.clone();
                close(&mut e, w.at, true);
                vec![e]
            }
            Kind::Changed(old) => {
                let mut e = self.element(i).ok_or("brak obiektu")?.clone();
                if !dated(old)? {
                    return Ok(Some(vec![e]));
                }
                put(&mut e, "startWersjaObiekt", START, w.at);
                // Przyjęcie do zasobu dotyczyło poprzedniej wersji.
                if field(&e, "dataPrzyjeciaDoZasobu") == field(old, "dataPrzyjeciaDoZasobu") {
                    drop_field(&mut e, "dataPrzyjeciaDoZasobu");
                }
                set_version(&mut e, w.at);
                survey(&mut e, true);
                let mut out = Vec::new();
                if w.archive {
                    let mut was = old.clone();
                    close(&mut was, w.at, false);
                    rename_ids(
                        &mut was,
                        &self.names,
                        &format!("_do_{}", w.at.replace(':', "-")),
                    );
                    out.push(was);
                }
                out.push(e);
                out
            }
        }))
    }

    /// Plik z historią: zmienione obiekty mają nową wersję i zamkniętą poprzednią, a usunięte datę końca.
    /// Dokument zostaje bez zmian.
    pub fn with_history(&mut self, w: &Work) -> Result<Vec<u8>, String> {
        let gml = self
            .doc
            .root()
            .ok_or("pusty dokument")?
            .elements()
            .find(|e| is_member(e.local_name()))
            .map(|e| e.prefix().to_string())
            .unwrap_or_else(|| "gml".into());
        let member = if gml.is_empty() {
            "featureMember".to_string()
        } else {
            format!("{gml}:featureMember")
        };
        // (miejsce w drzewie, obiekt stoi w osobnym elemencie `member`, tekst)
        let mut made: Vec<(Vec<usize>, String)> = Vec::new();
        for i in self.touched() {
            let Some(list) = self.versions(i, w)? else {
                continue;
            };
            let slot = self
                .deleted
                .get(&i)
                .map_or_else(|| self.removable(i), |d| d.0.clone());
            let alone = self.paths[i].len() > slot.len();
            let text: Vec<String> = list
                .into_iter()
                .map(|e| {
                    if !alone && !w.only {
                        return e.to_xml();
                    }
                    let mut m = Element::new(&member);
                    m.set_child(e);
                    m.to_xml()
                })
                .collect();
            made.push((slot, text.join("\n")));
        }
        if w.only {
            let root = self.doc.root().ok_or("pusty dokument")?;
            let mut out = Element::new(&root.name);
            out.attrs = root.attrs.clone();
            out.open();
            for (_, t) in made.iter().filter(|x| !x.1.is_empty()) {
                out.children
                    .push(Node::Other(Arc::from(format!("\n{t}").as_str())));
            }
            out.children.push(Node::Text(Arc::from("\n")));
            return Ok(format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n{}\n",
                out.to_xml()
            )
            .into_bytes());
        }
        // Na czas zapisu gotowy tekst stoi w miejscu obiektu: kopia dużego dokumentu nie zmieściłaby się w pamięci.
        let mut kept = Vec::new();
        for (path, text) in made {
            if let Some(n) = self.node_at_mut(&path) {
                let old = std::mem::replace(n, Node::Other(Arc::from(text.as_str())));
                kept.push((path, old));
            }
        }
        let bytes = self.to_bytes();
        for (path, old) in kept {
            if let Some(n) = self.node_at_mut(&path) {
                *n = old;
            }
        }
        Ok(bytes)
    }
}
