//! Pomocnicze działania na geometrii i warstwach.

use terrio::ops::vector_filter::explode;
use terrio::vector::{Coord, Ring};
use terrio::{Feature, FieldDef, FieldType, FieldValue, Geometry, GeometryType, Layer};

/// Wymiar: 0 punkty, 1 linie, 2 wieloboki; `None` dla pustej.
pub fn dim(g: &Geometry) -> Option<u8> {
    match g {
        Geometry::Point(_) => Some(0),
        Geometry::MultiPoint(v) => (!v.is_empty()).then_some(0),
        Geometry::LineString(v) => (!v.is_empty()).then_some(1),
        Geometry::MultiLineString(v) => (!v.is_empty()).then_some(1),
        Geometry::Polygon { exterior, .. } => (!exterior.0.is_empty()).then_some(2),
        Geometry::MultiPolygon(v) => (!v.is_empty()).then_some(2),
        Geometry::GeometryCollection(v) => v.iter().filter_map(dim).max(),
        Geometry::CircularString(_) | Geometry::CompoundCurve(_) | Geometry::MultiCurve(_) => {
            Some(1)
        }
        Geometry::CurvePolygon { .. } | Geometry::MultiSurface(_) => Some(2),
    }
}

fn ring_area(r: &Ring) -> f64 {
    let c = &r.0;
    let Some(o) = c.first() else { return 0.0 };
    let mut s = 0.0;
    for i in 0..c.len() {
        let (a, b) = (&c[i], &c[(i + 1) % c.len()]);
        s += (a.x - o.x) * (b.y - o.y) - (b.x - o.x) * (a.y - o.y);
    }
    s.abs() / 2.0
}

fn path(c: &[Coord], closed: bool) -> f64 {
    let step = |a: &Coord, b: &Coord| (b.x - a.x).hypot(b.y - a.y);
    let open: f64 = c.windows(2).map(|w| step(&w[0], &w[1])).sum();
    match (closed, c.first(), c.last()) {
        (true, Some(a), Some(b)) => open + step(b, a),
        _ => open,
    }
}

/// Pole wieloboków i długość linii albo obwód (z otworami).
pub fn measure(g: &Geometry) -> (f64, f64) {
    let (mut area, mut length) = (0.0, 0.0);
    for p in explode(g) {
        match &p {
            Geometry::Polygon {
                exterior,
                interiors,
            } => {
                area += ring_area(exterior) - interiors.iter().map(ring_area).sum::<f64>();
                length += path(&exterior.0, true)
                    + interiors.iter().map(|r| path(&r.0, true)).sum::<f64>();
            }
            Geometry::LineString(c) => length += path(c, false),
            _ => {}
        }
    }
    (area, length)
}

/// Części o wymiarze `d` i polu co najmniej `smallest`, razem jako jedna geometria. Drugi wynik: ile skrawków odpadło.
pub fn only(g: &Geometry, d: u8, smallest: f64) -> (Option<Geometry>, usize) {
    let mut dropped = 0;
    let parts: Vec<Geometry> = explode(g)
        .into_iter()
        .filter(|p| dim(p) == Some(d))
        .filter(|p| {
            let ok = d != 2 || {
                let a = measure(p).0;
                a > 0.0 && a >= smallest
            };
            dropped += usize::from(!ok);
            ok
        })
        .collect();
    (gather(parts), dropped)
}

/// Części jednego wymiaru jako geometria pojedyncza albo wieloczęściowa.
pub fn gather(mut parts: Vec<Geometry>) -> Option<Geometry> {
    if parts.len() < 2 {
        return parts.pop();
    }
    let (mut pts, mut lines, mut polys) = (Vec::new(), Vec::new(), Vec::new());
    for p in parts {
        match p {
            Geometry::Point(c) => pts.push(c),
            Geometry::LineString(c) => lines.push(c),
            Geometry::Polygon {
                exterior,
                interiors,
            } => polys.push((exterior, interiors)),
            _ => {}
        }
    }
    if !polys.is_empty() {
        Some(Geometry::MultiPolygon(polys))
    } else if !lines.is_empty() {
        Some(Geometry::MultiLineString(lines))
    } else {
        (!pts.is_empty()).then_some(Geometry::MultiPoint(pts))
    }
}

/// Geometria biblioteki `geo`. Krzywych nasze warstwy nie mają.
pub fn to_geo(g: &Geometry) -> geo::Geometry {
    let c = |c: &Coord| geo::Coord { x: c.x, y: c.y };
    let line = |v: &[Coord]| geo::LineString::new(v.iter().map(c).collect());
    let poly = |e: &Ring, h: &[Ring]| {
        geo::Polygon::new(line(&e.0), h.iter().map(|r| line(&r.0)).collect())
    };
    let (mut pts, mut lines, mut polys) = (Vec::new(), Vec::new(), Vec::new());
    for p in explode(g) {
        match &p {
            Geometry::Point(q) => pts.push(geo::Point::from(c(q))),
            Geometry::LineString(l) => lines.push(line(l)),
            Geometry::Polygon {
                exterior,
                interiors,
            } => polys.push(poly(exterior, interiors)),
            _ => {}
        }
    }
    match (polys.is_empty(), lines.is_empty()) {
        (false, true) if pts.is_empty() => geo::MultiPolygon::new(polys).into(),
        (true, false) if pts.is_empty() => geo::MultiLineString::new(lines).into(),
        (true, true) => geo::MultiPoint::new(pts).into(),
        _ => {
            let mut all: Vec<geo::Geometry> = polys.into_iter().map(Into::into).collect();
            all.extend(lines.into_iter().map(geo::Geometry::from));
            all.extend(pts.into_iter().map(geo::Geometry::from));
            geo::Geometry::GeometryCollection(geo::GeometryCollection::new_from(all))
        }
    }
}

/// Nazwa pola, której warstwa jeszcze nie ma.
pub fn free(l: &Layer, name: &str) -> String {
    let taken = |n: &str| {
        l.schema
            .fields()
            .iter()
            .any(|f| f.name.eq_ignore_ascii_case(n))
    };
    if !taken(name) {
        return name.into();
    }
    (2..)
        .map(|i| format!("{name}_{i}"))
        .find(|n| !taken(n))
        .unwrap_or_default()
}

/// Dodaje pole z wartością dla każdego obiektu.
pub fn append(l: &mut Layer, name: &str, kind: FieldType, values: Vec<FieldValue>) {
    let name = free(l, name);
    let at = l.schema.len();
    l.schema.add_field(FieldDef::new(name, kind));
    for (f, v) in l.features.iter_mut().zip(values) {
        f.attributes.resize(at, FieldValue::Null);
        f.attributes.push(v);
    }
}

/// Zmienia nazwę pola.
pub fn rename(l: &mut Layer, from: &str, to: &str) {
    let mut s = terrio::vector::Schema::new();
    for f in l.schema.fields() {
        let mut f = f.clone();
        if f.name == from {
            f.name = to.into();
        }
        s.add_field(f);
    }
    l.schema = s;
}

/// Pusta warstwa z polami, układem i nazwą drugiej.
pub fn like(l: &Layer) -> Layer {
    let mut out = Layer::new(l.name.clone());
    out.crs = l.crs.clone();
    out.schema = l.schema.clone();
    out
}

/// Atrybuty uzupełnione do liczby pól.
pub fn values(l: &Layer, f: &Feature) -> Vec<FieldValue> {
    let mut v = f.attributes.clone();
    v.resize(l.schema.len(), FieldValue::Null);
    v
}

/// Wspólny rodzaj geometrii obiektów: FlatGeobuf zapisuje go w nagłówku.
pub fn settle(l: &mut Layer) {
    let mut seen: Option<(u8, bool)> = None;
    for g in l.features.iter().filter_map(|f| f.geometry.as_ref()) {
        let Some(d) = dim(g) else { continue };
        let multi = matches!(
            g,
            Geometry::MultiPoint(_) | Geometry::MultiLineString(_) | Geometry::MultiPolygon(_)
        );
        if matches!(g, Geometry::GeometryCollection(_)) || seen.is_some_and(|(k, _)| k != d) {
            l.geom_type = None;
            return;
        }
        seen = Some((d, multi || seen.is_some_and(|s| s.1)));
    }
    l.geom_type = seen.map(|s| match s {
        (0, false) => GeometryType::Point,
        (0, true) => GeometryType::MultiPoint,
        (1, false) => GeometryType::LineString,
        (1, true) => GeometryType::MultiLineString,
        (_, false) => GeometryType::Polygon,
        (_, true) => GeometryType::MultiPolygon,
    });
}

pub fn round(v: f64) -> f64 {
    (v * 1e4).round() / 1e4
}

pub fn at(c: &Coord) -> [f64; 2] {
    [c.x, c.y]
}

pub fn coord(p: [f64; 2]) -> Coord {
    Coord::xy(p[0], p[1])
}

/// Pierścień z powtórzonym pierwszym punktem na końcu.
pub fn ring(p: &[[f64; 2]]) -> Ring {
    let mut v: Vec<Coord> = p.iter().map(|p| coord(*p)).collect();
    if v.first() != v.last() {
        v.extend(v.first().cloned());
    }
    Ring(v)
}

pub fn polygon(shell: &[[f64; 2]]) -> Geometry {
    Geometry::Polygon {
        exterior: ring(shell),
        interiors: Vec::new(),
    }
}

fn closed(r: &Ring) -> Vec<Coord> {
    let mut v = r.0.clone();
    if v.first().map(at) != v.last().map(at) {
        v.extend(v.first().cloned());
    }
    v
}

/// Ciągi wierzchołków: linie i zamknięte granice wieloboków. Punkty nie mają żadnego.
pub fn paths(g: &Geometry) -> Vec<Vec<Coord>> {
    explode(g)
        .iter()
        .flat_map(|p| match p {
            Geometry::LineString(c) => vec![c.clone()],
            Geometry::Polygon {
                exterior,
                interiors,
            } => std::iter::once(exterior)
                .chain(interiors)
                .map(closed)
                .collect(),
            _ => Vec::new(),
        })
        .filter(|c| c.len() > 1)
        .collect()
}

/// Odcinki linii i granic, bez zerowej długości.
pub fn segments(g: &Geometry) -> Vec<([f64; 2], [f64; 2])> {
    paths(g)
        .iter()
        .flat_map(|p| {
            p.windows(2)
                .map(|w| (at(&w[0]), at(&w[1])))
                .collect::<Vec<_>>()
        })
        .filter(|s| s.0 != s.1)
        .collect()
}

/// Zmienia ciągi wierzchołków; `f` dostaje wierzchołki i to, czy ciąg jest zamknięty. Punkty to ciągi
/// z jednym wierzchołkiem.
pub fn remap(g: &Geometry, f: &dyn Fn(Vec<Coord>, bool) -> Vec<Coord>) -> Option<Geometry> {
    let parts = explode(g)
        .into_iter()
        .filter_map(|p| match p {
            Geometry::Point(c) => f(vec![c], false).pop().map(Geometry::Point),
            Geometry::LineString(c) => Some(Geometry::LineString(f(c, false))),
            Geometry::Polygon {
                exterior,
                interiors,
            } => Some(Geometry::Polygon {
                exterior: Ring(f(closed(&exterior), true)),
                interiors: interiors.iter().map(|r| Ring(f(closed(r), true))).collect(),
            }),
            _ => None,
        })
        .collect();
    gather(parts)
}

/// Prostokąt [min x, min y, max x, max y].
pub fn bounds<'a>(all: impl Iterator<Item = &'a Geometry>) -> Option<[f64; 4]> {
    let mut b: Option<[f64; 4]> = None;
    for c in all.flat_map(|g| g.all_coords()) {
        b = Some(match b {
            None => [c.x, c.y, c.x, c.y],
            Some(b) => [b[0].min(c.x), b[1].min(c.y), b[2].max(c.x), b[3].max(c.y)],
        });
    }
    b
}

pub fn from_geo(m: &geo::MultiPolygon) -> Option<Geometry> {
    let r = |l: &geo::LineString| ring(&l.0.iter().map(|c| [c.x, c.y]).collect::<Vec<_>>());
    gather(
        m.0.iter()
            .map(|p| Geometry::Polygon {
                exterior: r(p.exterior()),
                interiors: p.interiors().iter().map(r).collect(),
            })
            .collect(),
    )
}

/// Pusta warstwa bez pól, z układem i nazwą drugiej.
pub fn blank(l: &Layer) -> Layer {
    let mut out = Layer::new(l.name.clone());
    out.crs = l.crs.clone();
    out
}

pub fn push(l: &mut Layer, geometry: Option<Geometry>, attributes: Vec<FieldValue>) {
    l.features.push(Feature {
        fid: l.features.len() as u64 + 1,
        geometry,
        attributes,
    });
}

/// Dodaje pola o wolnych nazwach.
pub fn columns(l: &mut Layer, add: &[(&str, FieldType)]) {
    for (n, t) in add {
        let n = free(l, n);
        l.schema.add_field(FieldDef::new(n, *t));
    }
}

/// Wartość pola jako tekst; `None` dla braku.
pub fn text(v: &FieldValue) -> Option<String> {
    Some(match v {
        FieldValue::Null | FieldValue::Blob(_) => return None,
        FieldValue::Integer(i) => i.to_string(),
        FieldValue::Float(x) => x.to_string(),
        FieldValue::Boolean(b) => b.to_string(),
        FieldValue::Text(s) | FieldValue::Date(s) | FieldValue::DateTime(s) => s.clone(),
    })
}
