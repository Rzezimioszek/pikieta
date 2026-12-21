//! Kontrola jakości działek (i innych wieloboków) warstwy: wzorzec i powtórzenia identyfikatorów,
//! kompletność atrybutów, poprawność geometrii (OGC Simple Features), duplikaty geometrii,
//! nakładanie się wieloboków i luki między nimi. Współrzędne w układzie płaskim (metry).
//!
//! Nakładanie: krawędzie przecinające się wewnątrz obu (dalej niż tolerancja od końców i prostych)
//! albo wierzchołek jednego wieloboku wewnątrz drugiego. Luki: krawędzie, których nie dzieli żaden
//! sąsiad (po podziale krawędzi w wierzchołkach sąsiadów leżących na nich), składane w pierścienie;
//! pierścień obiegany zgodnie z ruchem wskazówek zegara to otwór w sumie wieloboków, czyli luka.

use std::collections::HashMap;

use crate::model::{Feature, Geom};

type Xy = [f64; 2];
/// Wielobok: pierścienie bez powtórzonego punktu zamykającego (pierwszy zewnętrzny).
type Poly = Vec<Vec<Xy>>;

#[derive(Debug, Clone, Copy)]
pub struct Options {
    /// Tolerancja w metrach (zbieżność punktów, odległość od krawędzi).
    pub tolerance: f64,
    /// Najmniejsza zgłaszana luka w m².
    pub min_gap_area: f64,
    /// Najwięcej zgłoszeń (reszta tylko w liczbach).
    pub max_issues: usize,
}

impl Default for Options {
    fn default() -> Self {
        Options {
            tolerance: 0.01,
            min_gap_area: 0.01,
            max_issues: 5000,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Issue {
    /// Rodzaj: `id`, `id-powtorzony`, `geometria`, `duplikat`, `nakladanie`, `luka`.
    pub kind: &'static str,
    /// `blad` albo `ostrzezenie`.
    pub severity: &'static str,
    /// Numer obiektu na wejściu (oraz drugiego obiektu przy duplikatach i nakładaniu).
    pub feature: Option<usize>,
    pub other: Option<usize>,
    pub text: String,
    /// Miejsce na mapie: wschód, północ.
    pub at: Xy,
    /// Obrys luki (wschód, północ).
    pub ring: Option<Vec<Xy>>,
}

#[derive(Debug, Clone, Default)]
pub struct Report {
    /// Liczba sprawdzonych wieloboków.
    pub checked: usize,
    /// Pole identyfikatora działki, gdy je rozpoznano.
    pub id_field: Option<String>,
    /// Pola i liczba obiektów z wartością.
    pub fields: Vec<(String, usize)>,
    pub issues: Vec<Issue>,
    /// Liczby zgłoszeń według rodzaju (także ponad limit).
    pub counts: Vec<(&'static str, usize)>,
}

/// Wieloboki obiektu (dla obiektów bez wieloboków pusta lista).
fn polys(f: &Feature) -> Vec<Poly> {
    let Some(Geom::Polygons(ps)) = &f.geom else {
        return Vec::new();
    };
    ps.iter()
        .map(|p| {
            p.iter()
                .map(|r| {
                    let mut v: Vec<Xy> = r.iter().map(|q| [q[0], q[1]]).collect();
                    while v.len() > 1 && v[0] == v[v.len() - 1] {
                        v.pop();
                    }
                    v
                })
                .collect()
        })
        .collect()
}

fn signed_area(r: &[Xy]) -> f64 {
    let n = r.len();
    (0..n)
        .map(|i| {
            let (a, b) = (r[i], r[(i + 1) % n]);
            a[0] * b[1] - b[0] * a[1]
        })
        .sum::<f64>()
        / 2.0
}

fn cross(a: Xy, b: Xy, c: Xy) -> f64 {
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

fn dist(a: Xy, b: Xy) -> f64 {
    (a[0] - b[0]).hypot(a[1] - b[1])
}

/// Odległość punktu od odcinka.
fn seg_dist(p: Xy, a: Xy, b: Xy) -> f64 {
    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
    let l2 = dx * dx + dy * dy;
    if l2 == 0.0 {
        return dist(p, a);
    }
    let t = (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2).clamp(0.0, 1.0);
    dist(p, [a[0] + t * dx, a[1] + t * dy])
}

/// Punkt przecięcia odcinków `ab` i `cd`, gdy przecinają się wewnątrz obu (każdy koniec dalej niż
/// `tol` od prostej drugiego odcinka).
fn proper_cross(a: Xy, b: Xy, c: Xy, d: Xy, tol: f64) -> Option<Xy> {
    let lcd = dist(c, d);
    let lab = dist(a, b);
    if lcd == 0.0 || lab == 0.0 {
        return None;
    }
    let (d1, d2) = (cross(c, d, a) / lcd, cross(c, d, b) / lcd);
    let (d3, d4) = (cross(a, b, c) / lab, cross(a, b, d) / lab);
    let strict = |x: f64, y: f64| (x > tol && y < -tol) || (x < -tol && y > tol);
    if !strict(d1, d2) || !strict(d3, d4) {
        return None;
    }
    let t = d1 / (d1 - d2);
    Some([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])])
}

/// Parzystość przecięć ze wszystkimi pierścieniami wieloboku (otwory się odejmują).
fn inside(p: Xy, poly: &Poly) -> bool {
    let mut c = false;
    for r in poly {
        let n = r.len();
        for i in 0..n {
            let (a, b) = (r[i], r[(i + 1) % n]);
            if (a[1] > p[1]) != (b[1] > p[1]) {
                let x = a[0] + (p[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0]);
                if p[0] < x {
                    c = !c;
                }
            }
        }
    }
    c
}

fn boundary_dist(p: Xy, poly: &Poly) -> f64 {
    let mut best = f64::INFINITY;
    for r in poly {
        let n = r.len();
        for i in 0..n {
            best = best.min(seg_dist(p, r[i], r[(i + 1) % n]));
        }
    }
    best
}

fn bbox(ps: &[Poly]) -> [f64; 4] {
    let mut b = [
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    ];
    for p in ps {
        for q in p.iter().flatten() {
            b[0] = b[0].min(q[0]);
            b[1] = b[1].min(q[1]);
            b[2] = b[2].max(q[0]);
            b[3] = b[3].max(q[1]);
        }
    }
    b
}

fn centroid(r: &[Xy]) -> Xy {
    let n = r.len().max(1) as f64;
    let s = r.iter().fold([0.0, 0.0], |a, p| [a[0] + p[0], a[1] + p[1]]);
    [s[0] / n, s[1] / n]
}

/// Czy identyfikator działki ma postać `WWPPGG_R.OOOO.[AR_n.]numer[/numer]`.
pub fn parcel_id_ok(id: &str) -> bool {
    let b = id.as_bytes();
    let digits = |s: &[u8]| !s.is_empty() && s.iter().all(u8::is_ascii_digit);
    if b.len() < 15 || !digits(&b[0..6]) || b[6] != b'_' || !b[7].is_ascii_digit() || b[8] != b'.' {
        return false;
    }
    if !digits(&b[9..13]) || b[13] != b'.' {
        return false;
    }
    let mut rest = &id[14..];
    if let Some(r) = rest.strip_prefix("AR_") {
        let Some((sheet, tail)) = r.split_once('.') else {
            return false;
        };
        if !digits(sheet.as_bytes()) {
            return false;
        }
        rest = tail;
    }
    let mut parts = rest.split('/');
    let first = parts.next().unwrap_or("");
    let second = parts.next();
    // Numer z cyframi, opcjonalnie z literą (np. „12a”) i jednym ukośnikiem.
    let num = |s: &str| {
        let t = s.trim_end_matches(|c: char| c.is_ascii_alphabetic());
        digits(t.as_bytes())
    };
    num(first) && second.is_none_or(num) && parts.next().is_none()
}

/// Pole identyfikatora działki wśród atrybutów.
fn id_field(features: &[&Feature]) -> Option<String> {
    const NAMES: [&str; 6] = [
        "iddzialki",
        "id_dzialki",
        "identyfikatordzialki",
        "identyfikator",
        "teryt",
        "idd",
    ];
    for name in NAMES {
        for f in features.iter().take(50) {
            if let Some((k, _)) = f.attrs.iter().find(|(k, _)| k.to_lowercase() == name) {
                return Some(k.clone());
            }
        }
    }
    None
}

struct Push<'a> {
    out: &'a mut Vec<Issue>,
    counts: &'a mut Vec<(&'static str, usize)>,
    max: usize,
}

impl Push<'_> {
    fn add(&mut self, i: Issue) {
        match self.counts.iter_mut().find(|(k, _)| *k == i.kind) {
            Some((_, n)) => *n += 1,
            None => self.counts.push((i.kind, 1)),
        }
        if self.out.len() < self.max {
            self.out.push(i);
        }
    }
}

/// Poprawność wieloboku (OGC): liczba wierzchołków, powierzchnia, samoprzecięcia, otwory.
fn validity(poly: &Poly, tol: f64) -> Vec<(&'static str, String, Xy)> {
    let mut out = Vec::new();
    for (k, r) in poly.iter().enumerate() {
        let what = if k == 0 {
            "obrys".to_string()
        } else {
            format!("otwór {k}")
        };
        let n = r.len();
        if n < 3 {
            out.push((
                "blad",
                format!("{what}: za mało wierzchołków ({n})"),
                r.first().copied().unwrap_or([0.0, 0.0]),
            ));
            continue;
        }
        if signed_area(r).abs() < tol * tol {
            out.push(("blad", format!("{what}: zerowa powierzchnia"), r[0]));
        }
        for i in 0..n {
            if dist(r[i], r[(i + 1) % n]) < 1e-9 {
                out.push((
                    "ostrzezenie",
                    format!("{what}: powtórzony wierzchołek"),
                    r[i],
                ));
            }
        }
        // Samoprzecięcia: odcinki niesąsiednie.
        'ring: for i in 0..n {
            for j in i + 2..n {
                if i == 0 && j == n - 1 {
                    continue;
                }
                let (a, b, c, d) = (r[i], r[(i + 1) % n], r[j], r[(j + 1) % n]);
                if let Some(x) = proper_cross(a, b, c, d, 0.0) {
                    out.push(("blad", format!("{what}: samoprzecięcie"), x));
                    break 'ring;
                }
            }
        }
    }
    // Otwory: wewnątrz obrysu i bez przecięć z nim.
    if let Some(outer) = poly.first() {
        let shell = vec![outer.clone()];
        for (k, h) in poly.iter().enumerate().skip(1) {
            if h.iter()
                .any(|p| !inside(*p, &shell) && boundary_dist(*p, &shell) > tol)
            {
                out.push(("blad", format!("otwór {k} poza obrysem"), h[0]));
            }
        }
    }
    out
}

/// Kontrola wieloboków `features`. Gdy warstwa ma klasy działek (`…Dzialka…`), sprawdzane są tylko one.
pub fn check(features: &[Feature], opt: Options) -> Report {
    let parcels = features.iter().any(|f| f.class.contains("Dzialka"));
    let picked: Vec<usize> = (0..features.len())
        .filter(|&i| {
            let f = &features[i];
            matches!(f.geom, Some(Geom::Polygons(_))) && (!parcels || f.class.contains("Dzialka"))
        })
        .collect();
    let refs: Vec<&Feature> = picked.iter().map(|&i| &features[i]).collect();
    let shapes: Vec<Vec<Poly>> = refs.iter().map(|f| polys(f)).collect();
    let boxes: Vec<[f64; 4]> = shapes.iter().map(|s| bbox(s)).collect();
    let mut issues = Vec::new();
    let mut counts = Vec::new();
    let mut push = Push {
        out: &mut issues,
        counts: &mut counts,
        max: opt.max_issues,
    };
    let at = |k: usize| -> Xy {
        shapes[k]
            .first()
            .and_then(|p| p.first())
            .map(|r| centroid(r))
            .unwrap_or([0.0, 0.0])
    };
    let tol = opt.tolerance;

    // Atrybuty: kompletność pól.
    let mut fields: Vec<(String, usize)> = Vec::new();
    for f in &refs {
        for (k, v) in &f.attrs {
            let filled = usize::from(!v.trim().is_empty());
            match fields.iter_mut().find(|(n, _)| n == k) {
                Some((_, c)) => *c += filled,
                None => fields.push((k.clone(), filled)),
            }
        }
    }

    // Identyfikatory: wzorzec i powtórzenia.
    let idf = id_field(&refs);
    if let Some(field) = &idf {
        let mut seen: HashMap<&str, usize> = HashMap::new();
        for (k, f) in refs.iter().enumerate() {
            let id = f
                .attrs
                .iter()
                .find(|(n, _)| n == field)
                .map(|(_, v)| v.trim())
                .unwrap_or("");
            if id.is_empty() {
                push.add(Issue {
                    kind: "id",
                    severity: "blad",
                    feature: Some(picked[k]),
                    other: None,
                    text: format!("brak identyfikatora ({field})"),
                    at: at(k),
                    ring: None,
                });
                continue;
            }
            if !parcel_id_ok(id) {
                push.add(Issue {
                    kind: "id",
                    severity: "ostrzezenie",
                    feature: Some(picked[k]),
                    other: None,
                    text: format!("identyfikator {id} nie ma postaci WWPPGG_R.OOOO.numer"),
                    at: at(k),
                    ring: None,
                });
            }
            if let Some(&first) = seen.get(id) {
                push.add(Issue {
                    kind: "id-powtorzony",
                    severity: "blad",
                    feature: Some(picked[k]),
                    other: Some(picked[first]),
                    text: format!("powtórzony identyfikator {id}"),
                    at: at(k),
                    ring: None,
                });
            } else {
                seen.insert(id, k);
            }
        }
    }

    // Poprawność geometrii.
    for (k, s) in shapes.iter().enumerate() {
        for p in s {
            for (severity, text, x) in validity(p, tol) {
                push.add(Issue {
                    kind: "geometria",
                    severity,
                    feature: Some(picked[k]),
                    other: None,
                    text,
                    at: x,
                    ring: None,
                });
            }
        }
    }

    // Duplikaty geometrii: te same wierzchołki (do tolerancji) w dowolnej kolejności.
    let snap = |p: Xy| ((p[0] / tol).round() as i64, (p[1] / tol).round() as i64);
    let mut geo_seen: HashMap<Vec<(i64, i64)>, usize> = HashMap::new();
    let mut dup = vec![false; shapes.len()];
    for (k, s) in shapes.iter().enumerate() {
        let mut key: Vec<(i64, i64)> = s.iter().flatten().flatten().map(|p| snap(*p)).collect();
        if key.is_empty() {
            continue;
        }
        key.sort_unstable();
        key.dedup();
        if let Some(&first) = geo_seen.get(&key) {
            dup[k] = true;
            push.add(Issue {
                kind: "duplikat",
                severity: "blad",
                feature: Some(picked[k]),
                other: Some(picked[first]),
                text: "ta sama geometria co inny obiekt".into(),
                at: at(k),
                ring: None,
            });
        } else {
            geo_seen.insert(key, k);
        }
    }

    // Nakładanie: pary z przecinającymi się prostokątami (przegląd po osi wschodniej).
    let mut order: Vec<usize> = (0..shapes.len()).collect();
    order.sort_by(|&a, &b| boxes[a][0].total_cmp(&boxes[b][0]));
    for (oi, &a) in order.iter().enumerate() {
        for &b in &order[oi + 1..] {
            if boxes[b][0] > boxes[a][2] - tol {
                break;
            }
            if boxes[b][1] > boxes[a][3] - tol || boxes[b][3] < boxes[a][1] + tol {
                continue;
            }
            if dup[a] || dup[b] {
                continue;
            }
            if let Some(x) = overlap(&shapes[a], &shapes[b], tol) {
                let (i, j) = (a.min(b), a.max(b));
                push.add(Issue {
                    kind: "nakladanie",
                    severity: "blad",
                    feature: Some(picked[i]),
                    other: Some(picked[j]),
                    text: "wieloboki nakładają się".into(),
                    at: x,
                    ring: None,
                });
            }
        }
    }

    // Luki między wielobokami.
    for (ring, area) in gaps(&shapes, tol) {
        if area < opt.min_gap_area {
            continue;
        }
        push.add(Issue {
            kind: "luka",
            severity: "ostrzezenie",
            feature: None,
            other: None,
            text: format!("luka {area:.2} m²"),
            at: centroid(&ring),
            ring: Some(ring),
        });
    }

    Report {
        checked: shapes.len(),
        id_field: idf,
        fields,
        issues,
        counts,
    }
}

/// Miejsce nakładania się dwóch obiektów (wieloboków), gdy się nakładają.
fn overlap(a: &[Poly], b: &[Poly], tol: f64) -> Option<Xy> {
    for pa in a {
        for pb in b {
            let (ba, bb) = (
                bbox(std::slice::from_ref(pa)),
                bbox(std::slice::from_ref(pb)),
            );
            if ba[0] > bb[2] || bb[0] > ba[2] || ba[1] > bb[3] || bb[1] > ba[3] {
                continue;
            }
            for ra in pa {
                for i in 0..ra.len() {
                    let (p, q) = (ra[i], ra[(i + 1) % ra.len()]);
                    if p[0].max(q[0]) < bb[0]
                        || p[0].min(q[0]) > bb[2]
                        || p[1].max(q[1]) < bb[1]
                        || p[1].min(q[1]) > bb[3]
                    {
                        continue;
                    }
                    for rb in pb {
                        for j in 0..rb.len() {
                            if let Some(x) = proper_cross(p, q, rb[j], rb[(j + 1) % rb.len()], tol)
                            {
                                return Some(x);
                            }
                        }
                    }
                }
            }
            if let Some(p) = deep_point(pa, pb, tol).or_else(|| deep_point(pb, pa, tol)) {
                return Some(p);
            }
        }
    }
    None
}

/// Punkt brzegu `a` (wierzchołek albo środek odcinka między punktami styku z brzegiem `b`) leżący
/// wewnątrz `b` dalej niż `tol` od jego brzegu.
fn deep_point(a: &Poly, b: &Poly, tol: f64) -> Option<Xy> {
    let deep = |p: Xy| inside(p, b) && boundary_dist(p, b) > tol;
    let bb = bbox(std::slice::from_ref(b));
    for r in a {
        for i in 0..r.len() {
            let (p, q) = (r[i], r[(i + 1) % r.len()]);
            if deep(p) {
                return Some(p);
            }
            if p[0].max(q[0]) < bb[0]
                || p[0].min(q[0]) > bb[2]
                || p[1].max(q[1]) < bb[1]
                || p[1].min(q[1]) > bb[3]
            {
                continue;
            }
            // Parametry punktów styku z brzegiem `b` na odcinku `pq`.
            let (dx, dy) = (q[0] - p[0], q[1] - p[1]);
            let l2 = dx * dx + dy * dy;
            if l2 == 0.0 {
                continue;
            }
            let mut ts = vec![0.0, 1.0];
            for rb in b {
                for j in 0..rb.len() {
                    let (c, d) = (rb[j], rb[(j + 1) % rb.len()]);
                    if seg_dist(c, p, q) < tol {
                        ts.push(((c[0] - p[0]) * dx + (c[1] - p[1]) * dy) / l2);
                    }
                    let den = dx * (d[1] - c[1]) - dy * (d[0] - c[0]);
                    if den != 0.0 {
                        let t =
                            ((c[0] - p[0]) * (d[1] - c[1]) - (c[1] - p[1]) * (d[0] - c[0])) / den;
                        let u = ((c[0] - p[0]) * dy - (c[1] - p[1]) * dx) / den;
                        if (0.0..=1.0).contains(&t) && (0.0..=1.0).contains(&u) {
                            ts.push(t);
                        }
                    }
                }
            }
            ts.retain(|t| (0.0..=1.0).contains(t));
            ts.sort_by(f64::total_cmp);
            for w in ts.windows(2) {
                if (w[1] - w[0]) * l2.sqrt() < 2.0 * tol {
                    continue;
                }
                let t = (w[0] + w[1]) / 2.0;
                let m = [p[0] + t * dx, p[1] + t * dy];
                if deep(m) {
                    return Some(m);
                }
            }
        }
    }
    None
}

/// Luki: pierścienie z krawędzi niedzielonych przez sąsiadów, obiegane zgodnie z ruchem wskazówek
/// zegara (z powierzchnią w m²).
fn gaps(shapes: &[Vec<Poly>], tol: f64) -> Vec<(Vec<Xy>, f64)> {
    // Pierścienie zorientowane: obrys przeciwnie do ruchu wskazówek zegara, otwory zgodnie.
    let mut rings: Vec<Vec<Xy>> = Vec::new();
    for s in shapes {
        for p in s {
            for (k, r) in p.iter().enumerate() {
                if r.len() < 3 {
                    continue;
                }
                let ccw = signed_area(r) > 0.0;
                let mut r = r.clone();
                if ccw == (k > 0) {
                    r.reverse();
                }
                rings.push(r);
            }
        }
    }
    // Siatka wierzchołków do dzielenia krawędzi w punktach sąsiadów leżących na nich.
    let n_edges: usize = rings.iter().map(Vec::len).sum();
    if n_edges == 0 {
        return Vec::new();
    }
    let total_len: f64 = rings
        .iter()
        .map(|r| {
            (0..r.len())
                .map(|i| dist(r[i], r[(i + 1) % r.len()]))
                .sum::<f64>()
        })
        .sum();
    let cell = (total_len / n_edges as f64).max(1.0);
    let ci = |v: f64| (v / cell).floor() as i64;
    let mut grid: HashMap<(i64, i64), Vec<Xy>> = HashMap::new();
    for p in rings.iter().flatten() {
        grid.entry((ci(p[0]), ci(p[1]))).or_default().push(*p);
    }
    let snap = |p: Xy| ((p[0] / tol).round() as i64, (p[1] / tol).round() as i64);
    type Key = (i64, i64);
    let mut net: HashMap<(Key, Key), i64> = HashMap::new();
    let mut pos: HashMap<Key, Xy> = HashMap::new();
    for r in &rings {
        for i in 0..r.len() {
            let (a, b) = (r[i], r[(i + 1) % r.len()]);
            // Wierzchołki leżące na krawędzi (poza jej końcami), w kolejności od `a`.
            let mut cuts: Vec<(f64, Xy)> = Vec::new();
            let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
            let l2 = dx * dx + dy * dy;
            if l2 > 0.0 {
                for gx in ci(a[0].min(b[0]) - tol)..=ci(a[0].max(b[0]) + tol) {
                    for gy in ci(a[1].min(b[1]) - tol)..=ci(a[1].max(b[1]) + tol) {
                        for p in grid.get(&(gx, gy)).into_iter().flatten() {
                            let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
                            if t <= 0.0 || t >= 1.0 || dist(*p, a) < tol || dist(*p, b) < tol {
                                continue;
                            }
                            if seg_dist(*p, a, b) < tol {
                                cuts.push((t, *p));
                            }
                        }
                    }
                }
            }
            cuts.sort_by(|x, y| x.0.total_cmp(&y.0));
            let mut prev = a;
            for p in cuts.into_iter().map(|c| c.1).chain(std::iter::once(b)) {
                let (u, v) = (snap(prev), snap(p));
                if u != v {
                    pos.entry(u).or_insert(prev);
                    pos.entry(v).or_insert(p);
                    // Krawędź w przeciwnym kierunku znosi się z tą (wspólna granica sąsiadów).
                    if let Some(c) = net.get_mut(&(v, u)) {
                        *c -= 1;
                        if *c == 0 {
                            net.remove(&(v, u));
                        }
                    } else {
                        *net.entry((u, v)).or_default() += 1;
                    }
                }
                prev = p;
            }
        }
    }
    // Krawędzie brzegu sumy wieloboków: z każdego wierzchołka lista następnych.
    let mut out_edges: HashMap<Key, Vec<Key>> = HashMap::new();
    for (&(u, v), &c) in &net {
        for _ in 0..c.max(0) {
            out_edges.entry(u).or_default().push(v);
        }
    }
    let angle = |from: Key, to: Key| {
        let (a, b) = (pos[&from], pos[&to]);
        (b[1] - a[1]).atan2(b[0] - a[0])
    };
    let mut result = Vec::new();
    let mut starts: Vec<Key> = out_edges.keys().copied().collect();
    starts.sort_unstable();
    for s in starts {
        while let Some(first) = out_edges.get_mut(&s).and_then(Vec::pop) {
            let mut ring = vec![s];
            let (mut prev, mut cur) = (s, first);
            let mut guard = 0;
            while cur != s && guard < 1_000_000 {
                guard += 1;
                ring.push(cur);
                let Some(nexts) = out_edges.get_mut(&cur) else {
                    break;
                };
                if nexts.is_empty() {
                    break;
                }
                // Najostrzejszy skręt w prawo: rozdziela pierścienie stykające się w wierzchołku.
                let back = angle(cur, prev);
                let k = (0..nexts.len())
                    .min_by(|&x, &y| {
                        let turn = |n: Key| {
                            let mut d = angle(cur, n) - back;
                            while d <= 0.0 {
                                d += std::f64::consts::TAU;
                            }
                            d
                        };
                        turn(nexts[x]).total_cmp(&turn(nexts[y]))
                    })
                    .unwrap_or(0);
                let n = nexts.swap_remove(k);
                prev = cur;
                cur = n;
            }
            if cur != s || ring.len() < 3 {
                continue;
            }
            let pts: Vec<Xy> = ring.iter().map(|k| pos[k]).collect();
            let a = signed_area(&pts);
            if a < 0.0 {
                result.push((pts, -a));
            }
        }
    }
    result.sort_by(|a, b| a.1.total_cmp(&b.1));
    result
}

/// Obiekty stykające się z obiektami `selected` (wspólny wierzchołek albo wierzchołek na krawędzi,
/// do tolerancji) albo nakładające się na nie; bez samych zaznaczonych.
pub fn neighbours(features: &[Feature], selected: &[usize], tol: f64) -> Vec<usize> {
    let shapes: Vec<Vec<Poly>> = features.iter().map(polys).collect();
    let boxes: Vec<[f64; 4]> = shapes.iter().map(|s| bbox(s)).collect();
    let touch = |a: &[Poly], b: &[Poly]| {
        let near = |p: &Xy, s: &[Poly]| {
            s.iter()
                .any(|poly| boundary_dist(*p, poly) < tol || inside(*p, poly))
        };
        a.iter().flatten().flatten().any(|p| near(p, b))
            || b.iter().flatten().flatten().any(|p| near(p, a))
    };
    let mut out = Vec::new();
    for (i, s) in shapes.iter().enumerate() {
        if s.is_empty() || selected.contains(&i) {
            continue;
        }
        let bi = boxes[i];
        let hit = selected.iter().any(|&k| {
            let bk = match boxes.get(k) {
                Some(b) => *b,
                None => return false,
            };
            bi[0] <= bk[2] + tol
                && bk[0] <= bi[2] + tol
                && bi[1] <= bk[3] + tol
                && bk[1] <= bi[3] + tol
                && touch(s, &shapes[k])
        });
        if hit {
            out.push(i);
        }
    }
    out
}

/// Raport jako JSON (pola po polsku, numery obiektów przeliczone przez `index`).
pub fn report_json(r: &Report, index: &[usize]) -> String {
    let map = |i: Option<usize>| i.map(|k| index.get(k).copied().unwrap_or(k));
    let issues: Vec<serde_json::Value> = r
        .issues
        .iter()
        .map(|i| {
            serde_json::json!({
                "kind": i.kind,
                "severity": i.severity,
                "feature": map(i.feature),
                "other": map(i.other),
                "text": i.text,
                "at": i.at,
                "ring": i.ring,
            })
        })
        .collect();
    serde_json::json!({
        "checked": r.checked,
        "idField": r.id_field,
        "fields": r.fields.iter().map(|(k, n)| serde_json::json!([k, n])).collect::<Vec<_>>(),
        "counts": r.counts.iter().map(|(k, n)| serde_json::json!([k, n])).collect::<Vec<_>>(),
        "issues": issues,
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn square(x: f64, y: f64, s: f64, id: &str) -> Feature {
        Feature {
            class: "EGB_DzialkaEwidencyjna".into(),
            geom: Some(Geom::Polygons(vec![vec![vec![
                [x, y, f64::NAN],
                [x + s, y, f64::NAN],
                [x + s, y + s, f64::NAN],
                [x, y + s, f64::NAN],
            ]]])),
            attrs: vec![("idDzialki".into(), id.into())],
        }
    }

    fn kinds(r: &Report) -> Vec<&str> {
        r.issues.iter().map(|i| i.kind).collect()
    }

    #[test]
    fn identifier_pattern() {
        assert!(parcel_id_ok("120907_4.0001.374/3"));
        assert!(parcel_id_ok("146501_8.0101.AR_12.45"));
        assert!(parcel_id_ok("120907_4.0001.12a"));
        assert!(!parcel_id_ok("120907_4.1.374"));
        assert!(!parcel_id_ok("374/3"));
        assert!(!parcel_id_ok("120907_4.0001.374/3/1"));
    }

    #[test]
    fn clean_partition_has_no_issues() {
        // Dwie działki obok siebie i trzecia na dwie szerokości nad nimi (styk w punktach podziału).
        let f = vec![
            square(0.0, 0.0, 10.0, "120907_4.0001.1"),
            square(10.0, 0.0, 10.0, "120907_4.0001.2"),
            Feature {
                geom: Some(Geom::Polygons(vec![vec![vec![
                    [0.0, 10.0, f64::NAN],
                    [20.0, 10.0, f64::NAN],
                    [20.0, 20.0, f64::NAN],
                    [0.0, 20.0, f64::NAN],
                ]]])),
                ..square(0.0, 0.0, 1.0, "120907_4.0001.3")
            },
        ];
        let r = check(&f, Options::default());
        assert_eq!(r.checked, 3);
        assert!(r.issues.is_empty(), "{:?}", r.issues);
    }

    #[test]
    fn finds_overlap_duplicate_id_and_gap() {
        let f = vec![
            square(0.0, 0.0, 10.0, "120907_4.0001.1"),
            // Nachodzi o 0,5 m na pierwszą.
            square(9.5, 0.0, 10.0, "120907_4.0001.2"),
            // Ten sam identyfikator; między nią a drugą luka 1 m × 10 m.
            square(20.5, 0.0, 10.0, "120907_4.0001.2"),
            // Nad wszystkimi: zamyka lukę od góry, żeby była otworem w sumie.
            Feature {
                geom: Some(Geom::Polygons(vec![vec![vec![
                    [0.0, 10.0, f64::NAN],
                    [30.5, 10.0, f64::NAN],
                    [30.5, 20.0, f64::NAN],
                    [0.0, 20.0, f64::NAN],
                ]]])),
                ..square(0.0, 0.0, 1.0, "120907_4.0001.4")
            },
            // Ten sam wielobok co pierwszy.
            square(0.0, 0.0, 10.0, "120907_4.0001.5"),
        ];
        // Luka od dołu otwarta: dodaj działkę pod spodem, żeby luka była zamknięta.
        let mut f = f;
        f.push(Feature {
            geom: Some(Geom::Polygons(vec![vec![vec![
                [0.0, -10.0, f64::NAN],
                [30.5, -10.0, f64::NAN],
                [30.5, 0.0, f64::NAN],
                [0.0, 0.0, f64::NAN],
            ]]])),
            ..square(0.0, 0.0, 1.0, "120907_4.0001.6")
        });
        let r = check(&f, Options::default());
        let k = kinds(&r);
        assert!(k.contains(&"nakladanie"), "{k:?}");
        assert!(k.contains(&"id-powtorzony"), "{k:?}");
        assert!(k.contains(&"duplikat"), "{k:?}");
        let gap = r.issues.iter().find(|i| i.kind == "luka").expect("luka");
        assert!(gap.text.contains("10.00"), "{}", gap.text);
    }

    #[test]
    fn bow_tie_is_invalid() {
        let f = vec![Feature {
            class: "W".into(),
            geom: Some(Geom::Polygons(vec![vec![vec![
                [0.0, 0.0, 0.0],
                [10.0, 10.0, 0.0],
                [10.0, 0.0, 0.0],
                [0.0, 10.0, 0.0],
            ]]])),
            attrs: vec![],
        }];
        let r = check(&f, Options::default());
        assert!(
            r.issues.iter().any(|i| i.text.contains("samoprzecięcie")),
            "{:?}",
            r.issues
        );
    }

    #[test]
    fn neighbours_by_shared_edge() {
        let f = vec![
            square(0.0, 0.0, 10.0, "a"),
            square(10.0, 0.0, 10.0, "b"),
            square(30.0, 0.0, 10.0, "c"),
            // Styka się tylko narożnikiem.
            square(10.0, 10.0, 5.0, "d"),
        ];
        assert_eq!(neighbours(&f, &[0], 0.01), vec![1, 3]);
    }
}
