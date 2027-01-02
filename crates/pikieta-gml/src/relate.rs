//! Relacje przy zmianach obiektów: kto wskazuje na usuwane, odwołania bez celu i powiązania z położenia.

use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

use crate::control::distance;
use crate::geometry::Geometry;
use crate::links::{iip, Ids, Links};
use crate::xml::Node;
use crate::{GmlDocument, P};

fn middle(g: &Geometry) -> Option<P> {
    let v = g.vertices();
    // Średnia względem pierwszego wierzchołka: suma wielkich współrzędnych gubi cyfry.
    let o = *v.first()?;
    let n = v.len() as f64;
    let sum = v
        .iter()
        .fold([0.0, 0.0], |s, p| [s[0] + p[0] - o[0], s[1] + p[1] - o[1]]);
    Some([o[0] + sum[0] / n, o[1] + sum[1] / n])
}
fn areal(g: &Geometry) -> bool {
    match g {
        Geometry::Polygon(_) => true,
        Geometry::Multi(l) => l.iter().any(areal),
        _ => false,
    }
}

impl GmlDocument {
    /// Obiekty spoza `list`, które wskazują na obiekty z `list`.
    pub fn referrers(&self, links: &Links, list: &[usize]) -> Vec<usize> {
        let own: HashSet<usize> = list.iter().copied().collect();
        let mut out: Vec<usize> = list
            .iter()
            .flat_map(|&i| links.sources(i))
            .filter(|i| !own.contains(i))
            .collect();
        out.sort_unstable();
        out.dedup();
        out
    }

    /// Odwołania do obiektów usuniętych od wczytania: `[obiekt, pole, treść odwołania]`.
    pub fn dangling(&self) -> Vec<(usize, String, String)> {
        let mut gone: HashSet<String> = HashSet::new();
        for (i, (target, node, f)) in &self.deleted {
            gone.insert(f.id.clone());
            let inner = self.paths[*i].get(target.len()..).unwrap_or_default();
            if let Node::Element(e) = node {
                gone.extend(e.element_at(inner).and_then(iip));
            }
        }
        gone.remove("");
        if gone.is_empty() {
            return Vec::new();
        }
        let ids = Ids::new(self);
        let mut out = Vec::new();
        for i in (0..self.features.len()).filter(|i| !self.is_deleted(*i)) {
            self.references(i, &mut |key, href| {
                let h = href.trim();
                let h = h.strip_prefix('#').unwrap_or(h);
                let hit = match h.strip_prefix("urn:pzgik:id:") {
                    Some(r) => {
                        let mut p = r.splitn(3, ':');
                        let (a, b) = (p.next().unwrap_or(""), p.next().unwrap_or(""));
                        gone.contains(&format!("{a}:{b}"))
                    }
                    None => gone.contains(h),
                };
                // Ten sam identyfikator może mieć inny, istniejący obiekt (np. kolejna wersja).
                if hit && ids.find(h).is_none() {
                    out.push((i, key.to_string(), href));
                }
            });
        }
        out
    }

    /// Obiekty klas `classes`, które pasują położeniem do obiektu: punkty na jego wierzchołkach (w ich
    /// kolejności) albo na linii, a dla powierzchni te, które go zawierają albo leżą w nim.
    pub fn by_place(&self, feature: usize, classes: &[String], tol: f64) -> Vec<usize> {
        let Some(own) = self.features.get(feature).and_then(|f| f.geometry.as_ref()) else {
            return Vec::new();
        };
        let mut at: HashMap<(i64, i64), Vec<(usize, P)>> = HashMap::new();
        let mut out = Vec::new();
        let cell = |v: f64| (v / tol).floor() as i64;
        let center = middle(own);
        for (i, f) in self.features.iter().enumerate() {
            if i == feature || !classes.contains(&f.class) || self.is_deleted(i) {
                continue;
            }
            let Some(g) = &f.geometry else { continue };
            if self.element(i).is_none_or(Self::archived) {
                continue;
            }
            match g {
                Geometry::Point(p) if areal(own) => at
                    .entry((cell(p[0]), cell(p[1])))
                    .or_default()
                    .push((i, *p)),
                Geometry::Point(p) => {
                    if distance(*p, own) <= tol {
                        out.push(i);
                    }
                }
                _ => {
                    let holds = |a: &Geometry, p: Option<P>| {
                        areal(a) && p.is_some_and(|p| distance(p, a) == 0.0)
                    };
                    if holds(g, center) || holds(own, middle(g)) {
                        out.push(i);
                    }
                }
            }
        }
        if !at.is_empty() {
            for v in own.vertices() {
                let (x, y) = (cell(v[0]), cell(v[1]));
                let near = (-1..=1)
                    .flat_map(|i| (-1..=1).map(move |j| (x + i, y + j)))
                    .filter_map(|k| at.get(&k))
                    .flatten()
                    .map(|(i, p)| ((p[0] - v[0]).hypot(p[1] - v[1]), *i))
                    .filter(|(d, i)| *d <= tol && !out.contains(i))
                    .min_by(|a, b| a.0.total_cmp(&b.0));
                out.extend(near.map(|(_, i)| i));
            }
        }
        out
    }

    /// Najbliższe obiekty, do których może należeć rzędna GESUT: `[numer, odległość]`.
    pub fn hosts(&self, height: usize) -> Value {
        if height >= self.features.len() || self.is_deleted(height) {
            return json!([]);
        }
        json!(self.near_height(height))
    }
}
