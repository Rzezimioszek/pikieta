//! Kontrola pliku przed oddaniem: łuki w geometrii, rzędne GESUT bez obiektu i pole powierzchni zabudowy.
//!
//! Rozporządzenia z 2021 r. nie zabraniają łuków (geometria to ogólne `GM_Curve`), a `rzednaObiektu` jest
//! w schemacie nieobowiązkowa, więc wszystko tutaj to ostrzeżenia, a nie błędy. Rzędnych terenu BDOT500
//! (`OT_Rzedna`) ta kontrola nie dotyczy: mogą istnieć samodzielnie.

use std::f64::consts::{PI, TAU};
use std::sync::Arc;

use serde_json::{json, Value};

use crate::geometry::{Geometry, GmlNames, P};
use crate::links::Links;
use crate::xml::{self, Element, Node};
use crate::{build_feature, child_text, GmlDocument};

const HEIGHT: &str = "GES_Rzedna";
const LINK: &str = "rzednaObiektu";
/// Obiekty do powiązania z rzędną: tylu najbliższych, w tej odległości [m].
const CANDIDATES: usize = 5;
const REACH: f64 = 10.0;
/// Elementy typów nadrzędnych obiektu GESUT: `rzednaObiektu` stoi w schemacie za nimi, a przed polami klasy.
const BEFORE_LINK: &[&str] = &[
    "metaDataProperty",
    "description",
    "descriptionReference",
    "identifier",
    "name",
    "boundedBy",
    "location",
    "idIIP",
    "startObiekt",
    "startWersjaObiekt",
    "koniecWersjaObiekt",
    "koniecObiekt",
    "zrodlo",
    "dataPrzyjeciaDoZasobu",
    "numerOperatu",
    "status",
    "eksploatacja",
    "wladajacy",
    "idBranzowy",
    "informacjaDodatkowa",
    LINK,
];

fn is_arc(e: &Element) -> bool {
    e.local_name().starts_with("Arc") || e.local_name().starts_with("Circle")
}

/// Liczba łuków i okręgów w elemencie.
pub(crate) fn count(e: &Element) -> (usize, usize) {
    if is_arc(e) {
        let circle = e.local_name().starts_with("Circle");
        return (usize::from(!circle), usize::from(circle));
    }
    e.elements()
        .map(count)
        .fold((0, 0), |a, b| (a.0 + b.0, a.1 + b.1))
}

/// Wywołuje `f` dla każdej geometrii obiektu (bez zagnieżdżonych); zwraca, czy któraś wywołała błąd.
fn geometries(
    names: &GmlNames,
    e: &mut Element,
    f: &mut dyn FnMut(&mut Node) -> Result<(), String>,
) -> Result<(), String> {
    for c in e.children.iter_mut() {
        let Node::Element(x) = c else { continue };
        if names.is_geometry(x) {
            f(c)?;
        } else {
            geometries(names, x, f)?;
        }
    }
    Ok(())
}

/// Punkt odcinka: liczby i ich zapis w pliku.
struct Pt {
    v: Vec<f64>,
    text: String,
}

fn parse(text: &str) -> Result<Pt, String> {
    let v = text
        .split_ascii_whitespace()
        .map(|t| {
            t.parse::<f64>()
                .map_err(|_| format!("„{t}” nie jest liczbą"))
        })
        .collect::<Result<Vec<_>, _>>()?;
    if v.len() < 2 {
        return Err("punkt ma mniej niż dwie współrzędne".into());
    }
    let text = text.split_ascii_whitespace().collect::<Vec<_>>().join(" ");
    Ok(Pt { v, text })
}

/// Punkty odcinka krzywej; `dim` to wymiar przejęty z elementów nadrzędnych.
fn points(e: &Element, dim: usize) -> Result<Vec<Pt>, String> {
    let of = |e: &Element, d: usize| {
        e.attr_local("srsDimension")
            .and_then(|v| v.trim().parse().ok())
            .filter(|d| (2..=4).contains(d))
            .unwrap_or(d)
    };
    let dim = of(e, dim);
    if let Some(l) = e.child("posList") {
        let (d, text) = (of(l, dim), l.text());
        let all: Vec<&str> = text.split_ascii_whitespace().collect();
        if !all.len().is_multiple_of(d) {
            return Err("lista współrzędnych nie dzieli się na punkty".into());
        }
        return all.chunks(d).map(|c| parse(&c.join(" "))).collect();
    }
    let mut out = Vec::new();
    for c in e.elements() {
        match c.local_name() {
            "pos" => out.push(parse(&c.text())?),
            "pointProperty" | "pointRep" => {
                if let Some(p) = c.child("Point").and_then(|p| p.child("pos")) {
                    out.push(parse(&p.text())?);
                }
            }
            "coordinates" => return Err("łuk zapisany elementem gml:coordinates".into()),
            _ => {}
        }
    }
    Ok(out)
}

/// Wynik zamiany jednego odcinka: zapis punktów i wymiar.
struct Chords {
    step: f64,
    decimals: usize,
    out: Vec<String>,
}

impl Chords {
    fn push(&mut self, x: f64, y: f64, z: Option<f64>) {
        let d = self.decimals;
        self.out.push(match z {
            Some(z) => format!("{x:.d$} {y:.d$} {z:.d$}"),
            None => format!("{x:.d$} {y:.d$}"),
        });
    }

    /// Ile cięciw na kąt `sweep`, żeby strzałka łuku o promieniu `r` nie przekroczyła tolerancji.
    fn steps(&self, r: f64, sweep: f64) -> usize {
        let angle = 2.0 * (1.0 - (self.step / r).min(1.0)).acos();
        (sweep.abs() / angle.min(PI / 4.0)).ceil().max(1.0) as usize
    }

    /// Punkty między `a` i `b` na okręgu o środku `c`, bez końców.
    fn between(&mut self, c: [f64; 2], a: &Pt, b: &Pt, sweep: f64) {
        let r = (a.v[0] - c[0]).hypot(a.v[1] - c[1]);
        let from = (a.v[1] - c[1]).atan2(a.v[0] - c[0]);
        let n = self.steps(r, sweep);
        for i in 1..n {
            let k = i as f64 / n as f64;
            let t = from + sweep * k;
            let z = a.v.get(2).zip(b.v.get(2)).map(|(p, q)| p + (q - p) * k);
            self.push(c[0] + r * t.cos(), c[1] + r * t.sin(), z);
        }
    }

    /// Łuk przez trzy punkty (`full`: cały okrąg). Punkt środkowy, czyli pomierzony, zostaje wierzchołkiem.
    fn arc(&mut self, p: [&Pt; 3], full: bool) {
        let [a, b, c] = p.map(|p| [p.v[0], p.v[1]]);
        // Względem pierwszego punktu: pełne współrzędne gubiłyby cyfry.
        let (bx, by, cx, cy) = (b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1]);
        let d = 2.0 * (bx * cy - by * cx);
        let (b2, c2) = (bx * bx + by * by, cx * cx + cy * cy);
        // Prawie prosta: strzałka poniżej 0,1 mm.
        let straight = d.abs() <= 1e-9 || (d / 2.0).abs() / c2.max(b2).sqrt() < 1e-4;
        if straight {
            self.out.push(p[1].text.clone());
            self.out.push(p[2].text.clone());
            return;
        }
        let m = [
            a[0] + (b2 * cy - c2 * by) / d,
            a[1] + (c2 * bx - b2 * cx) / d,
        ];
        let angle = |q: [f64; 2]| (q[1] - m[1]).atan2(q[0] - m[0]);
        // Obieg przeciwny do zegara, gdy trójkąt jest tak zorientowany.
        let turn = |from: f64, to: f64| {
            let s = (to - from).rem_euclid(TAU);
            if d > 0.0 {
                s
            } else {
                s - TAU
            }
        };
        let (ta, tb, tc) = (angle(a), angle(b), angle(c));
        self.between(m, p[0], p[1], turn(ta, tb));
        self.out.push(p[1].text.clone());
        self.between(m, p[1], p[2], turn(tb, tc));
        self.out.push(p[2].text.clone());
        if full {
            self.between(m, p[2], p[0], turn(tc, ta));
            self.out.push(p[0].text.clone());
        }
    }
}

/// Punkty łamanej zastępującej odcinek łukowy; `tol` to największa odchyłka [jednostki pliku].
fn chords(e: &Element, dim: usize, tol: f64) -> Result<Vec<String>, String> {
    let pts = points(e, dim)?;
    // Zaokrąglenie nowych punktów też odsuwa je od łuku.
    let decimals = if tol < 0.005 { 4 } else { 3 };
    let round = 10f64.powi(-(decimals as i32));
    let mut c = Chords {
        step: (tol - round).max(tol / 2.0),
        decimals,
        out: Vec::new(),
    };
    match e.local_name() {
        "Arc" | "ArcString" if pts.len() >= 3 && pts.len() % 2 == 1 => {
            c.out.push(pts[0].text.clone());
            for w in pts.windows(3).step_by(2) {
                c.arc([&w[0], &w[1], &w[2]], false);
            }
        }
        "Circle" if pts.len() == 3 => {
            c.out.push(pts[0].text.clone());
            c.arc([&pts[0], &pts[1], &pts[2]], true);
        }
        "CircleByCenterPoint" if pts.len() == 1 => {
            let r = e
                .child("radius")
                .and_then(|r| r.text().trim().parse::<f64>().ok())
                .filter(|r| r.is_finite() && *r > 0.0)
                .ok_or("okrąg bez dodatniego promienia")?;
            let (p, n) = (&pts[0].v, c.steps(r, TAU).max(8));
            for i in 0..n {
                let t = TAU * i as f64 / n as f64;
                c.push(p[0] + r * t.cos(), p[1] + r * t.sin(), p.get(2).copied());
            }
            c.out.push(c.out[0].clone());
        }
        other => return Err(format!("nieobsługiwany odcinek krzywej {other}")),
    }
    Ok(c.out)
}

/// Zamienia odcinki łukowe w elemencie na `LineStringSegment`; reszta zostaje znak w znak.
fn straighten(e: &mut Element, dim: usize, tol: f64) -> Result<(), String> {
    let dim = e
        .attr_local("srsDimension")
        .and_then(|d| d.trim().parse().ok())
        .filter(|d| (2..=4).contains(d))
        .unwrap_or(dim);
    for c in e.children.iter_mut() {
        let Node::Element(x) = c else { continue };
        if !is_arc(x) {
            straighten(x, dim, tol)?;
            continue;
        }
        let pts = chords(x, dim, tol)?;
        let named = |n: &str| match x.prefix() {
            "" => n.to_string(),
            p => format!("{p}:{n}"),
        };
        let mut list = Element::new(&named("posList"));
        let n = pts[0].split(' ').count();
        if n != 2 {
            list.set_attr("srsDimension", &n.to_string());
        }
        list.children.push(Node::Text(Arc::from(pts.join(" "))));
        let mut line = Element::new(&named("LineStringSegment"));
        line.children.push(Node::Element(Box::new(list)));
        *c = Node::Element(Box::new(line));
    }
    Ok(())
}

fn to_segment(p: P, a: P, b: P) -> f64 {
    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
    let l = dx * dx + dy * dy;
    let t = if l > 0.0 {
        (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l).clamp(0.0, 1.0)
    } else {
        0.0
    };
    (p[0] - a[0] - t * dx).hypot(p[1] - a[1] - t * dy)
}

/// Odległość punktu od geometrii; wewnątrz wieloboku 0.
pub(crate) fn distance(p: P, g: &Geometry) -> f64 {
    let line = |l: &[P]| {
        l.windows(2)
            .map(|w| to_segment(p, w[0], w[1]))
            .fold(f64::INFINITY, f64::min)
    };
    match g {
        Geometry::Point(q) => (p[0] - q[0]).hypot(p[1] - q[1]),
        Geometry::Line(l) => line(l),
        Geometry::Polygon(rings) => {
            let inside = rings.iter().fold(false, |s, r| s ^ contains(r, p));
            if inside {
                return 0.0;
            }
            rings.iter().map(|r| line(r)).fold(f64::INFINITY, f64::min)
        }
        Geometry::Multi(parts) => parts
            .iter()
            .map(|g| distance(p, g))
            .fold(f64::INFINITY, f64::min),
    }
}

fn contains(r: &[P], p: P) -> bool {
    r.windows(2).fold(false, |s, w| {
        let (a, b) = (w[0], w[1]);
        s ^ ((a[1] > p[1]) != (b[1] > p[1])
            && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0])
    })
}

/// Pole wieloboków geometrii (bez otworów), w jednostkach układu pliku.
fn area(g: &Geometry) -> f64 {
    let ring = |r: &[P]| {
        let o = r.first().copied().unwrap_or_default();
        r.windows(2)
            .map(|w| (w[0][0] - o[0]) * (w[1][1] - o[1]) - (w[1][0] - o[0]) * (w[0][1] - o[1]))
            .sum::<f64>()
            .abs()
            / 2.0
    };
    match g {
        Geometry::Polygon(r) => r
            .iter()
            .enumerate()
            .map(|(i, r)| if i == 0 { ring(r) } else { -ring(r) })
            .sum(),
        Geometry::Multi(parts) => parts.iter().map(area).sum(),
        _ => 0.0,
    }
}

impl GmlDocument {
    /// Wersja archiwalna obiektu: zostaje w pliku jako historia, więc się jej nie sprawdza.
    pub(crate) fn archived(e: &Element) -> bool {
        !child_text(e, "koniecWersjaObiekt").is_empty() || !child_text(e, "koniecObiekt").is_empty()
    }

    /// Wynik kontroli: `arcs` [numer, łuki, okręgi], `heights` {i, near: [[numer, odległość]]},
    /// `areas` [numer, wartość z pliku, pole konturu] i liczby sprawdzonych obiektów.
    pub fn control(&self, links: &Links) -> Value {
        let (mut arcs, mut heights, mut areas) = (Vec::new(), Vec::new(), Vec::new());
        let (mut all_heights, mut all_buildings) = (0, 0);
        for (i, f) in self.features.iter().enumerate() {
            let Some(e) = self.element(i).filter(|_| !self.is_deleted(i)) else {
                continue;
            };
            let (a, c) = count(e);
            if a + c > 0 {
                arcs.push(json!([i, a, c]));
            }
            if Self::archived(e) {
                continue;
            }
            if f.class == HEIGHT {
                all_heights += 1;
                if !links.named(i, LINK) {
                    heights.push(json!({ "i": i, "near": self.near_height(i) }));
                }
            }
            if f.class == "EGB_Budynek" {
                all_buildings += 1;
                let value = child_text(e, "powZabudowy");
                let own = f.geometry.as_ref().map_or(0.0, area);
                let known = value.replace(',', ".").parse::<f64>().ok();
                let differs = known.is_none_or(|v| {
                    let d = (v - own).abs();
                    d > 1.0 && d > 0.02 * own
                });
                if own > 0.0 && differs {
                    let d = value
                        .split_once(['.', ','])
                        .map_or(0, |(_, f)| f.len().min(2));
                    areas.push(json!([i, value, format!("{own:.d$}")]));
                }
            }
        }
        json!({
            "arcs": arcs, "heights": heights, "areas": areas,
            "checked": { "objects": self.features.len() - self.deleted().len(), "heights": all_heights, "buildings": all_buildings },
        })
    }

    /// Obiekty GESUT najbliższe rzędnej.
    pub(crate) fn near_height(&self, height: usize) -> Vec<(usize, f64)> {
        let Some(Geometry::Point(p)) = &self.features[height].geometry else {
            return Vec::new();
        };
        let mut out: Vec<(usize, f64)> = self
            .features
            .iter()
            .enumerate()
            .filter(|(i, f)| {
                f.class.starts_with("GES_") && f.class != HEIGHT && !self.is_deleted(*i)
            })
            .filter_map(|(i, f)| Some((i, distance(*p, f.geometry.as_ref()?))))
            .filter(|(_, d)| *d <= REACH)
            .filter(|(i, _)| self.element(*i).is_some_and(|e| !Self::archived(e)))
            .collect();
        out.sort_by(|a, b| a.1.total_cmp(&b.1).then(a.0.cmp(&b.0)));
        out.truncate(CANDIDATES);
        out.iter_mut()
            .for_each(|x| x.1 = (x.1 * 1000.0).round() / 1000.0);
        out
    }

    /// Przelicza opis obiektu po zmianie jego elementu poza edycją geometrii.
    pub(crate) fn rebuild(&mut self, feature: usize) {
        let srs = self.default_srs();
        if let Some(e) = self.element(feature) {
            let f = build_feature(&self.names, e, srs.as_deref());
            self.features[feature] = f;
        }
    }

    /// Zamienia łuki obiektu na łamane o odchyłce najwyżej `tol`. Zwraca liczbę zamienionych.
    pub fn straighten(&mut self, feature: usize, tol: f64) -> Result<usize, String> {
        self.check(feature)?;
        if !(0.001..=1.0).contains(&tol) {
            return Err("odchyłka musi być między 0,001 a 1 m".into());
        }
        let path = self.paths[feature].clone();
        let e = self
            .element(feature)
            .ok_or("nie znaleziono elementu obiektu")?;
        let (a, c) = count(e);
        if a + c == 0 {
            return Ok(0);
        }
        // Na kopii: błąd w jednym łuku nie może zostawić obiektu zmienionego w połowie.
        let mut new = e.clone();
        let mut kept = Vec::new();
        let mut k = 0;
        geometries(&self.names, &mut new, &mut |n| {
            let Node::Element(g) = n else { return Ok(()) };
            if count(g) != (0, 0) {
                kept.push((k, Node::Element(g.clone())));
                straighten(g, 2, tol)?;
            }
            k += 1;
            Ok(())
        })?;
        self.touch(feature);
        *self
            .doc
            .root_mut()
            .and_then(|r| r.element_at_mut(&path))
            .ok_or("nie znaleziono elementu obiektu")? = new;
        self.bent.insert(feature, kept);
        self.rebuild(feature);
        Ok(a + c)
    }

    /// Przywraca łuki zamienione przez [`Self::straighten`], znak w znak.
    pub fn unstraighten(&mut self, feature: usize) -> Result<(), String> {
        self.check(feature)?;
        let kept = self
            .bent
            .remove(&feature)
            .ok_or("obiekt nie miał zamienionych łuków")?;
        let path = self.paths[feature].clone();
        let names = &self.names;
        let e = self
            .doc
            .root_mut()
            .and_then(|r| r.element_at_mut(&path))
            .ok_or("nie znaleziono elementu obiektu")?;
        let mut k = 0;
        geometries(names, e, &mut |n| {
            if let Some((_, old)) = kept.iter().find(|(i, _)| *i == k) {
                *n = old.clone();
            }
            k += 1;
            Ok(())
        })?;
        self.rebuild(feature);
        Ok(())
    }

    /// Zapis odwołania jak w reszcie pliku: `#id` albo samo `id`, i nazwa atrybutu.
    fn link_style(&self) -> (String, bool) {
        for i in 0..self.features.len() {
            let Some(e) = self.element(i).filter(|_| !self.is_deleted(i)) else {
                continue;
            };
            for c in e.elements().filter(|c| c.local_name() == LINK) {
                let Some(a) = c.attrs.iter().find(|a| xml::local(&a.name) == "href") else {
                    continue;
                };
                // Odwołanie po numerze z rejestru (`urn:`) też da się zastąpić identyfikatorem z pliku.
                let plain = !a.raw.starts_with('#') && !a.raw.starts_with("urn:");
                return (a.name.to_string(), plain);
            }
        }
        ("xlink:href".into(), false)
    }

    /// Dopisuje obiektowi GESUT odwołanie do rzędnej (`rzednaObiektu`), w miejscu ze schematu.
    pub fn link_height(&mut self, height: usize, object: usize) -> Result<(), String> {
        self.check(height)?;
        self.check(object)?;
        let (h, o) = (&self.features[height], &self.features[object]);
        if h.class != HEIGHT || !o.class.starts_with("GES_") || o.class == HEIGHT {
            return Err("rzędną można powiązać tylko z obiektem GESUT".into());
        }
        if h.id.is_empty() {
            return Err("rzędna nie ma identyfikatora gml:id".into());
        }
        let (name, plain) = self.link_style();
        let href = format!("{}{}", if plain { "" } else { "#" }, h.id);
        let declared = name
            .split_once(':')
            .is_none_or(|(p, _)| self.declares(object, p));
        self.touch(object);
        let path = self.paths[object].clone();
        let e = self
            .doc
            .root_mut()
            .and_then(|r| r.element_at_mut(&path))
            .ok_or("nie znaleziono elementu obiektu")?;
        let mut link = Element::new(&match e.prefix() {
            "" => LINK.to_string(),
            p => format!("{p}:{LINK}"),
        });
        if let (false, Some((p, _))) = (declared, name.split_once(':')) {
            link.set_attr(&format!("xmlns:{p}"), "http://www.w3.org/1999/xlink");
        }
        link.set_attr(&name, &href);
        let at = e
            .children
            .iter()
            .rposition(|c| matches!(c, Node::Element(c) if BEFORE_LINK.contains(&c.local_name())))
            .map_or(0, |i| i + 1);
        // Odstęp jak przed poprzednim elementem, żeby plik został czytelny.
        let space = match e.children.get(at.saturating_sub(2)) {
            Some(Node::Text(t)) if at >= 2 && t.trim().is_empty() => Some(t.clone()),
            _ => None,
        };
        e.children.insert(at, Node::Element(Box::new(link)));
        if let Some(t) = space {
            e.children.insert(at, Node::Text(t));
        }
        Ok(())
    }

    /// Usuwa odwołanie dopisane przez [`Self::link_height`].
    pub fn unlink_height(&mut self, height: usize, object: usize) -> Result<(), String> {
        self.check(object)?;
        let id = self
            .features
            .get(height)
            .ok_or("nie ma takiego obiektu")?
            .id
            .clone();
        self.touch(object);
        let path = self.paths[object].clone();
        let e = self
            .doc
            .root_mut()
            .and_then(|r| r.element_at_mut(&path))
            .ok_or("nie znaleziono elementu obiektu")?;
        let at = e
            .children
            .iter()
            .rposition(|c| {
                matches!(c, Node::Element(c) if c.local_name() == LINK
                    && c.attr_local("href").is_some_and(|h| h.trim_start_matches('#') == id))
            })
            .ok_or("obiekt nie ma odwołania do tej rzędnej")?;
        e.children.remove(at);
        if at > 0 && matches!(&e.children[at - 1], Node::Text(t) if t.trim().is_empty()) {
            e.children.remove(at - 1);
        }
        Ok(())
    }

    /// Czy przedrostek przestrzeni nazw jest zadeklarowany w obiekcie albo nad nim.
    fn declares(&self, feature: usize, prefix: &str) -> bool {
        let name = format!("xmlns:{prefix}");
        let has = |e: &Element| e.attrs.iter().any(|a| *a.name == *name);
        let path = &self.paths[feature];
        self.doc
            .root()
            .is_some_and(|r| (0..=path.len()).any(|n| r.element_at(&path[..n]).is_some_and(has)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DOC: &str = r##"<?xml version="1.0" encoding="UTF-8"?>
<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:ges="urn:ges" xmlns:egb="urn:egb" gml:id="c">
  <gml:featureMember>
    <ges:GES_UrzadzeniaSiecKanalizacyjna gml:id="u1">
      <ges:status>i</ges:status>
      <ges:geometria><gml:Polygon gml:id="g1" srsName="urn:ogc:def:crs:EPSG::2177"><gml:exterior><gml:Ring><gml:curveMember><gml:Curve gml:id="g1c"><gml:segments><gml:CircleByCenterPoint numArc="1"><gml:pos>5860000.00 6550000.00</gml:pos><gml:radius uom="m">1.5</gml:radius></gml:CircleByCenterPoint></gml:segments></gml:Curve></gml:curveMember></gml:Ring></gml:exterior></gml:Polygon></ges:geometria>
      <ges:typUrzadzenia>s</ges:typUrzadzenia>
    </ges:GES_UrzadzeniaSiecKanalizacyjna>
  </gml:featureMember>
  <gml:featureMember>
    <ges:GES_PrzewodKanalizacyjny gml:id="p1">
      <ges:status>i</ges:status>
      <ges:rzednaObiektu xlink:href="r1"/>
      <ges:geometria><gml:Curve gml:id="g2" srsName="urn:ogc:def:crs:EPSG::2177"><gml:segments><gml:LineStringSegment><gml:posList>5860010.00 6550000.00 5860020.00 6550000.00</gml:posList></gml:LineStringSegment><gml:ArcString><gml:pos>5860020.00 6550000.00</gml:pos><gml:pos>5860030.00 6550010.00</gml:pos><gml:pos>5860020.00 6550020.00</gml:pos></gml:ArcString></gml:segments></gml:Curve></ges:geometria>
    </ges:GES_PrzewodKanalizacyjny>
  </gml:featureMember>
  <gml:featureMember><ges:GES_Rzedna gml:id="r1"><ges:geometria><gml:Point gml:id="g3" srsName="urn:ogc:def:crs:EPSG::2177"><gml:pos>5860010.00 6550000.00</gml:pos></gml:Point></ges:geometria><ges:rzedna>100.1</ges:rzedna></ges:GES_Rzedna></gml:featureMember>
  <gml:featureMember><ges:GES_Rzedna gml:id="r2"><ges:geometria><gml:Point gml:id="g4" srsName="urn:ogc:def:crs:EPSG::2177"><gml:pos>5860001.00 6550003.00</gml:pos></gml:Point></ges:geometria><ges:rzednaGory>101.2</ges:rzednaGory></ges:GES_Rzedna></gml:featureMember>
  <gml:featureMember><ot:OT_Rzedna xmlns:ot="urn:ot" gml:id="t1"><ot:geometria><gml:Point gml:id="g5" srsName="urn:ogc:def:crs:EPSG::2177"><gml:pos>5860001.00 6550003.00</gml:pos></gml:Point></ot:geometria><ot:rzedna>99.5</ot:rzedna></ot:OT_Rzedna></gml:featureMember>
  <gml:featureMember><egb:EGB_Budynek gml:id="b1"><egb:geometria><gml:Polygon gml:id="g6" srsName="urn:ogc:def:crs:EPSG::2177"><gml:exterior><gml:LinearRing><gml:posList>5860000 6550100 5860010 6550100 5860010 6550110 5860000 6550110 5860000 6550100</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></egb:geometria><egb:powZabudowy uom="m2">90</egb:powZabudowy></egb:EGB_Budynek></gml:featureMember>
  <gml:featureMember><egb:EGB_Budynek gml:id="b2"><egb:geometria><gml:Polygon gml:id="g7" srsName="urn:ogc:def:crs:EPSG::2177"><gml:exterior><gml:LinearRing><gml:posList>5860000 6550100 5860010 6550100 5860010 6550110 5860000 6550110 5860000 6550100</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></egb:geometria><egb:powZabudowy uom="m2">99</egb:powZabudowy></egb:EGB_Budynek></gml:featureMember>
</gml:FeatureCollection>
"##;

    fn doc() -> GmlDocument {
        GmlDocument::parse(DOC).unwrap()
    }

    #[test]
    fn finds_arcs_lonely_heights_and_wrong_areas() {
        let d = doc();
        let r = d.control(&Links::new(&d));
        assert_eq!(r["arcs"], json!([[0, 0, 1], [1, 1, 0]]));
        // Rzędna terenu BDOT500 nie jest zgłaszana; studzienka jest 1,66 m od rzędnej, przewód dalej.
        assert_eq!(
            r["heights"],
            json!([{ "i": 3, "near": [[0, 1.662], [1, 9.487]] }])
        );
        assert_eq!(r["areas"], json!([[5, "90", "100"]]));
        assert_eq!(
            r["checked"],
            json!({ "objects": 7, "heights": 2, "buildings": 2 })
        );
    }

    /// Największa odległość okręgu od łamanej, sprawdzana co 0,5°.
    fn sag(l: &[P], c: P, r: f64, from: f64, sweep: f64) -> f64 {
        (0..=720)
            .map(|k| {
                let t = from + sweep * k as f64 / 720.0;
                let p = [c[0] + r * t.cos(), c[1] + r * t.sin()];
                l.windows(2)
                    .map(|w| to_segment(p, w[0], w[1]))
                    .fold(f64::INFINITY, f64::min)
            })
            .fold(0.0, f64::max)
    }

    #[test]
    fn straightened_arcs_keep_points_and_tolerance_and_come_back() {
        for tol in [0.001, 0.01, 0.1] {
            let mut d = doc();
            assert_eq!(d.straighten(0, tol).unwrap(), 1);
            assert_eq!(d.straighten(1, tol).unwrap(), 1);
            let xml = d.to_xml();
            assert!(!xml.contains("Arc") && !xml.contains("Circle"), "{xml}");
            // Nietknięte obiekty i pozostałe odcinki bez zmian.
            let rest = DOC.find("gml:id=\"r1\"").unwrap();
            assert!(xml.ends_with(&DOC[rest..]));
            assert!(xml.contains(
                "<gml:posList>5860010.00 6550000.00 5860020.00 6550000.00</gml:posList>"
            ));
            // Punkt środkowy łuku, czyli pomierzony, zostaje w zapisie z pliku.
            assert!(xml.contains(" 5860030.00 6550010.00 "));
            let again = GmlDocument::parse(&xml).unwrap();
            let ring = again.features[0].geometry.as_ref().unwrap().rings()[0].clone();
            assert!(
                sag(&ring, [5860000.0, 6550000.0], 1.5, 0.0, TAU) <= tol,
                "{tol}"
            );
            let Some(Geometry::Line(l)) = &again.features[1].geometry else {
                panic!("linia")
            };
            assert!(
                sag(l, [5860020.0, 6550010.0], 10.0, -PI / 2.0, PI) <= tol,
                "{tol}"
            );
            assert_eq!(again.features[1].geometry, d.features[1].geometry);
            assert_eq!(again.control(&Links::new(&again))["arcs"], json!([]));
            // Zmiana geometrii po drodze nie przeszkadza w powrocie do oryginału.
            d.set_geometry_geojson(
                0,
                r#"{"type":"Point","coordinates":[6550001,5860000]}"#,
                Some(2177),
            )
            .unwrap();
            d.unstraighten(0).unwrap();
            d.unstraighten(1).unwrap();
            assert_eq!(d.to_xml(), DOC);
            assert!(d.unstraighten(1).is_err());
        }
        assert!(doc().straighten(0, 0.0).is_err());
        assert_eq!(doc().straighten(2, 0.01).unwrap(), 0);
    }

    #[test]
    fn circle_through_three_points_and_heights_along_arc() {
        let seg = |name: &str, pts: &str| {
            let d = xml::parse(&format!("<{name}>{pts}</{name}>")).unwrap();
            chords(d.root().unwrap(), 2, 0.01).unwrap()
        };
        let l = seg(
            "Circle",
            "<posList srsDimension=\"2\">100 200 110 210 120 200</posList>",
        );
        assert_eq!(l.first(), l.last());
        assert!(l.contains(&"110 210".to_string()) && l.contains(&"120 200".to_string()));
        assert!(
            l.iter()
                .any(|p| p.ends_with("190.000") || p.starts_with("110.")),
            "{l:?}"
        );
        let l = seg("Arc", "<pos>0 0 5</pos><pos>10 10 6</pos><pos>20 0 7</pos>");
        assert!(l.iter().all(|p| p.split(' ').count() == 3));
        let z: Vec<f64> = l
            .iter()
            .map(|p| p.rsplit(' ').next().unwrap().parse().unwrap())
            .collect();
        assert!(z.windows(2).all(|w| w[1] > w[0]), "{z:?}");
        // Trzy punkty na prostej: bez dodatkowych wierzchołków.
        assert_eq!(
            seg("Arc", "<pos>0 0</pos><pos>5 0</pos><pos>10 0</pos>").len(),
            3
        );
    }

    #[test]
    fn height_linked_in_schema_order_and_unlinked() {
        let mut d = doc();
        d.link_height(3, 0).unwrap();
        let xml = d.to_xml();
        // Za statusem, przed geometrią, w zapisie jak w reszcie pliku (bez „#”).
        assert!(
            xml.contains("<ges:status>i</ges:status>\n      <ges:rzednaObiektu xlink:href=\"r2\"></ges:rzednaObiektu>\n      <ges:geometria>"),
            "{xml}"
        );
        assert_eq!(d.control(&Links::new(&d))["heights"], json!([]));
        d.unlink_height(3, 0).unwrap();
        assert_eq!(d.to_xml(), DOC);
        assert!(d.link_height(4, 0).is_err());
        assert!(d.link_height(3, 5).is_err());
        assert!(d.unlink_height(3, 1).is_err());
    }
}
