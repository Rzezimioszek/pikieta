//! Odczyt geometrii GML 3.2 (oraz `gml:coordinates` z GML 2).
//!
//! [`read`] zachowuje kolejność osi z pliku. W obiektach dokumentu kolejność jest już zawsze ta sama:
//! północ, wschód (geodezyjne X, Y); pliki w układach wschód–północ, np. UTM, są zamieniane po odczycie.

use crate::xml::{local, Element};
use std::collections::HashSet;
use std::f64::consts::{PI, TAU};

/// Punkt w kolejności osi z pliku.
pub type P = [f64; 2];

/// Punkt z wysokością (`NaN`, gdy plik jej nie podaje).
type P3 = [f64; 3];

#[derive(Debug, Clone, PartialEq)]
pub enum Geometry<C = P> {
    Point(C),
    Line(Vec<C>),
    /// Pierścień zewnętrzny i wewnętrzne.
    Polygon(Vec<Vec<C>>),
    Multi(Vec<Geometry<C>>),
}

impl Geometry<P3> {
    /// Rozdziela położenie i wysokości (w kolejności [`Geometry::vertices`]). Same zera to brak wysokości:
    /// tak zapisują je programy, które nie mają innej wartości.
    fn split(self) -> (Geometry, Option<Vec<f64>>) {
        fn flat(g: Geometry<P3>, z: &mut Vec<f64>) -> Geometry {
            let mut p = |q: P3| {
                z.push(q[2]);
                [q[0], q[1]]
            };
            match g {
                Geometry::Point(q) => Geometry::Point(p(q)),
                Geometry::Line(l) => Geometry::Line(l.into_iter().map(p).collect()),
                Geometry::Polygon(r) => Geometry::Polygon(
                    r.into_iter()
                        .map(|r| r.into_iter().map(&mut p).collect())
                        .collect(),
                ),
                Geometry::Multi(m) => Geometry::Multi(m.into_iter().map(|g| flat(g, z)).collect()),
            }
        }
        let mut z = Vec::new();
        let g = flat(self, &mut z);
        let real = z.iter().any(|v| v.is_finite() && *v != 0.0);
        (g, real.then_some(z))
    }
}

impl Geometry {
    /// Wszystkie wierzchołki, np. do obliczenia zasięgu.
    pub fn vertices(&self) -> Vec<P> {
        match self {
            Geometry::Point(p) => vec![*p],
            Geometry::Line(l) => l.clone(),
            Geometry::Polygon(rings) => rings.concat(),
            Geometry::Multi(parts) => parts.iter().flat_map(Geometry::vertices).collect(),
        }
    }

    /// Czy któryś wierzchołek spełnia warunek; bez kopiowania.
    pub fn any_vertex(&self, f: &mut dyn FnMut(P) -> bool) -> bool {
        match self {
            Geometry::Point(p) => f(*p),
            Geometry::Line(l) => l.iter().any(|p| f(*p)),
            Geometry::Polygon(rings) => rings.iter().flatten().any(|p| f(*p)),
            Geometry::Multi(parts) => parts.iter().any(|g| g.any_vertex(f)),
        }
    }

    /// Pierścienie wszystkich wieloboków.
    pub fn rings(&self) -> Vec<&Vec<P>> {
        match self {
            Geometry::Polygon(rings) => rings.iter().collect(),
            Geometry::Multi(parts) => parts.iter().flat_map(Geometry::rings).collect(),
            _ => Vec::new(),
        }
    }

    /// Zamienia kolejność osi każdego wierzchołka.
    pub fn swap_axes(&mut self) {
        match self {
            Geometry::Point(p) => p.swap(0, 1),
            Geometry::Line(l) => l.iter_mut().for_each(|p| p.swap(0, 1)),
            Geometry::Polygon(r) => r.iter_mut().flatten().for_each(|p| p.swap(0, 1)),
            Geometry::Multi(parts) => parts.iter_mut().for_each(Geometry::swap_axes),
        }
    }

    pub fn kind(&self) -> &'static str {
        match self {
            Geometry::Point(_) => "point",
            Geometry::Line(_) => "line",
            Geometry::Polygon(_) => "polygon",
            Geometry::Multi(_) => "multi",
        }
    }
}

/// Elementy geometrii GML rozpoznawane przez odczyt.
const GEOMETRY_NAMES: &[&str] = &[
    "Point",
    "LineString",
    "LinearRing",
    "Curve",
    "CompositeCurve",
    "OrientableCurve",
    "Ring",
    "Polygon",
    "Surface",
    "PolygonPatch",
    "CompositeSurface",
    "OrientableSurface",
    "MultiPoint",
    "MultiCurve",
    "MultiLineString",
    "MultiSurface",
    "MultiPolygon",
    "MultiGeometry",
];

/// Rozpoznawanie elementów GML po przestrzeni nazw (przedrostki z deklaracji `xmlns`).
#[derive(Debug, Clone, Default)]
pub struct GmlNames {
    prefixes: HashSet<String>,
}

impl GmlNames {
    /// Zbiera przedrostki, pod którymi w dokumencie występuje przestrzeń nazw GML.
    pub fn from_root(root: &Element) -> Self {
        let mut prefixes = HashSet::new();
        collect_prefixes(root, &mut prefixes);
        if prefixes.is_empty() {
            prefixes.insert("gml".to_string());
        }
        Self { prefixes }
    }

    pub fn has_prefix(&self, prefix: &str) -> bool {
        self.prefixes.contains(prefix)
    }

    pub fn is_gml(&self, e: &Element) -> bool {
        self.prefixes.contains(e.prefix())
    }

    pub fn is_geometry(&self, e: &Element) -> bool {
        self.is_gml(e) && GEOMETRY_NAMES.contains(&e.local_name())
    }

    /// Pierwszy element geometrii w poddrzewie (wraz z samym elementem).
    pub fn find_geometry<'a>(&self, e: &'a Element) -> Option<&'a Element> {
        if self.is_geometry(e) {
            return Some(e);
        }
        e.elements().find_map(|c| self.find_geometry(c))
    }
}

fn collect_prefixes(e: &Element, out: &mut HashSet<String>) {
    for a in &e.attrs {
        let is_gml = crate::xml::unescape(&a.raw).starts_with("http://www.opengis.net/gml");
        if is_gml && &*a.name == "xmlns" {
            out.insert(String::new());
        } else if let Some(p) = a.name.strip_prefix("xmlns:") {
            if is_gml {
                out.insert(p.to_string());
            }
        }
    }
    for c in e.elements() {
        collect_prefixes(c, out);
    }
}

/// Błąd odczytu geometrii.
pub type GeoResult<T> = Result<T, String>;

fn dimension(e: &Element, inherited: usize) -> usize {
    e.attr_local("srsDimension")
        .and_then(|d| d.trim().parse().ok())
        .filter(|d| (1..=4).contains(d))
        .unwrap_or(inherited)
}

fn numbers(text: &str) -> GeoResult<Vec<f64>> {
    text.split_ascii_whitespace()
        .map(|t| {
            t.parse::<f64>()
                .map_err(|_| format!("„{t}” nie jest liczbą"))
        })
        .collect()
}

fn to_points(values: &[f64], dim: usize, what: &str) -> GeoResult<Vec<P3>> {
    if dim < 2 || !values.len().is_multiple_of(dim) {
        return Err(format!(
            "{what}: {} liczb nie dzieli się na punkty o wymiarze {dim}",
            values.len()
        ));
    }
    Ok(values
        .chunks(dim)
        .map(|c| [c[0], c[1], c.get(2).copied().unwrap_or(f64::NAN)])
        .collect())
}

/// `gml:coordinates` z GML 2: „x,y x,y” z ustawianymi separatorami.
fn coordinates(e: &Element) -> GeoResult<Vec<P3>> {
    let cs = e.attr("cs").unwrap_or_else(|| ",".into());
    let ts = e.attr("ts").unwrap_or_else(|| " ".into());
    let dec = e.attr("decimal").unwrap_or_else(|| ".".into());
    let text = e.text();
    let tuples: Vec<&str> = if ts.trim().is_empty() {
        text.split_whitespace().collect()
    } else {
        text.split(ts.as_str())
            .filter(|t| !t.trim().is_empty())
            .collect()
    };
    tuples
        .iter()
        .map(|t| {
            let v: Vec<f64> = t
                .split(cs.as_str())
                .map(|n| n.trim().replace(dec.as_str(), ".").parse::<f64>())
                .collect::<Result<_, _>>()
                .map_err(|_| format!("błędne współrzędne „{}”", t.trim()))?;
            if v.len() < 2 {
                return Err(format!("za mało współrzędnych w „{}”", t.trim()));
            }
            Ok([v[0], v[1], v.get(2).copied().unwrap_or(f64::NAN)])
        })
        .collect()
}

/// Ciąg punktów elementu liniowego: `posList`, seria `pos`/`pointProperty` albo `coordinates`.
fn point_list(e: &Element, dim: usize) -> GeoResult<Vec<P3>> {
    let dim = dimension(e, dim);
    if let Some(pl) = e.child("posList") {
        let d = dimension(pl, dim);
        return to_points(&numbers(&pl.text())?, d, "posList");
    }
    if let Some(c) = e.child("coordinates") {
        return coordinates(c);
    }
    let mut out = Vec::new();
    for c in e.elements() {
        match c.local_name() {
            "pos" => out.push(pos(c)?),
            "pointProperty" | "pointRep" => {
                if let Some(pt) = c.child("Point") {
                    out.push(point(pt)?);
                }
            }
            _ => {}
        }
    }
    Ok(out)
}

/// Jeden `gml:pos`: pierwsze dwie współrzędne (trzecia to wysokość).
fn pos(e: &Element) -> GeoResult<P3> {
    match numbers(&e.text())?.as_slice() {
        [a, b] => Ok([*a, *b, f64::NAN]),
        [a, b, z, ..] => Ok([*a, *b, *z]),
        _ => Err("gml:pos ma mniej niż dwie współrzędne".into()),
    }
}

fn point(e: &Element) -> GeoResult<P3> {
    if let Some(c) = e.child("coordinates") {
        return coordinates(c)?
            .first()
            .copied()
            .ok_or_else(|| "puste gml:coordinates".to_string());
    }
    pos(e.child("pos").ok_or("Point bez gml:pos")?)
}

/// Łuk przez trzy punkty zamieniony na łamaną; kroki co najwyżej 2°.
fn arc(p1: P3, p2: P3, p3: P3, full_circle: bool) -> Vec<P3> {
    let (ax, ay, bx, by, cx, cy) = (p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
    let d = 2.0 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if d.abs() < 1e-12 {
        return if full_circle {
            vec![p1, p2, p3]
        } else {
            vec![p1, p3]
        };
    }
    let a2 = ax * ax + ay * ay;
    let b2 = bx * bx + by * by;
    let c2 = cx * cx + cy * cy;
    let ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
    let uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
    let r = (ax - ux).hypot(ay - uy);
    let ang = |x: f64, y: f64| (y - uy).atan2(x - ux);
    let (t1, t2, t3) = (ang(ax, ay), ang(bx, by), ang(cx, cy));
    // Kierunek wyznacza punkt środkowy: sprawdzamy, czy leży na drodze przeciwnej do zegara.
    let ccw = |from: f64, to: f64| (to - from).rem_euclid(TAU);
    let sweep = if full_circle {
        if ccw(t1, t2) < PI {
            TAU
        } else {
            -TAU
        }
    } else if ccw(t1, t2) <= ccw(t1, t3) {
        ccw(t1, t3)
    } else {
        ccw(t1, t3) - TAU
    };
    let steps = ((sweep.abs() / 2f64.to_radians()).ceil() as usize).max(2);
    let mut out: Vec<P3> = (0..=steps)
        .map(|i| {
            let k = i as f64 / steps as f64;
            let t = t1 + sweep * k;
            [
                ux + r * t.cos(),
                uy + r * t.sin(),
                p1[2] + (p3[2] - p1[2]) * k,
            ]
        })
        .collect();
    // Dokładne końce zamiast przybliżonych.
    out[0] = p1;
    let last = out.len() - 1;
    out[last] = if full_circle { p1 } else { p3 };
    out
}

/// Pełny okrąg o środku `c` i promieniu `r` jako zamknięta łamana (kroki co najwyżej 2°).
fn circle(c: P3, r: f64) -> Vec<P3> {
    let steps = 180;
    let mut out: Vec<P3> = (0..steps)
        .map(|i| {
            let t = TAU * i as f64 / steps as f64;
            [c[0] + r * t.cos(), c[1] + r * t.sin(), c[2]]
        })
        .collect();
    out.push(out[0]);
    out
}

fn append(line: &mut Vec<P3>, part: Vec<P3>) {
    let skip = usize::from(matches!(
        (line.last(), part.first()),
        (Some(a), Some(b)) if a[..2] == b[..2]
    ));
    line.extend(part.into_iter().skip(skip));
}

/// Odcinki krzywej `gml:segments`.
fn curve_segments(e: &Element, dim: usize) -> GeoResult<Vec<P3>> {
    let segs = e.child("segments").ok_or("Curve bez gml:segments")?;
    let mut out = Vec::new();
    for s in segs.elements() {
        let pts = point_list(s, dim)?;
        match s.local_name() {
            "LineStringSegment" | "GeodesicString" => append(&mut out, pts),
            "Arc" | "ArcString" => {
                if pts.len() < 3 || pts.len().is_multiple_of(2) {
                    return Err(format!(
                        "{}: potrzeba nieparzystej liczby punktów ≥ 3",
                        s.local_name()
                    ));
                }
                for w in pts.windows(3).step_by(2) {
                    append(&mut out, arc(w[0], w[1], w[2], false));
                }
            }
            "Circle" => {
                if pts.len() != 3 {
                    return Err("Circle: potrzeba trzech punktów".into());
                }
                append(&mut out, arc(pts[0], pts[1], pts[2], true));
            }
            // Okrąg ze środka i promienia (np. eksport EWMAPA dla studzienek i komór).
            "CircleByCenterPoint" => {
                let [c] = pts.as_slice() else {
                    return Err("CircleByCenterPoint: potrzeba jednego punktu środka".into());
                };
                let r = s
                    .child("radius")
                    .map(|r| numbers(&r.text()))
                    .transpose()?
                    .and_then(|v| v.first().copied())
                    .filter(|r| *r > 0.0)
                    .ok_or("CircleByCenterPoint: brak dodatniego promienia")?;
                append(&mut out, circle(*c, r));
            }
            other => return Err(format!("nieobsługiwany odcinek krzywej {other}")),
        }
    }
    Ok(out)
}

/// Dowolna geometria liniowa jako łamana.
fn linear(e: &Element, dim: usize) -> GeoResult<Vec<P3>> {
    let dim = dimension(e, dim);
    match e.local_name() {
        "LineString" | "LinearRing" => point_list(e, dim),
        "Curve" => curve_segments(e, dim),
        "OrientableCurve" => {
            let base = e
                .child("baseCurve")
                .and_then(|b| b.elements().next())
                .ok_or("OrientableCurve bez baseCurve")?;
            let mut pts = linear(base, dim)?;
            if e.attr("orientation").as_deref() == Some("-") {
                pts.reverse();
            }
            Ok(pts)
        }
        "CompositeCurve" | "Ring" => {
            let mut out = Vec::new();
            for m in e.elements().filter(|m| m.local_name() == "curveMember") {
                let c = m.elements().next().ok_or("pusty curveMember")?;
                append(&mut out, linear(c, dim)?);
            }
            Ok(out)
        }
        other => Err(format!("{other} nie jest geometrią liniową")),
    }
}

fn ring_of(boundary: &Element, dim: usize) -> GeoResult<Vec<P3>> {
    let r = boundary
        .elements()
        .next()
        .ok_or_else(|| format!("pusty {}", boundary.local_name()))?;
    linear(r, dim)
}

fn polygon(e: &Element, dim: usize) -> GeoResult<Geometry<P3>> {
    let dim = dimension(e, dim);
    let mut rings = Vec::new();
    for b in e.elements() {
        match b.local_name() {
            "exterior" | "outerBoundaryIs" => rings.insert(0, ring_of(b, dim)?),
            "interior" | "innerBoundaryIs" => rings.push(ring_of(b, dim)?),
            _ => {}
        }
    }
    if rings.is_empty() {
        return Err(format!("{} bez pierścienia zewnętrznego", e.local_name()));
    }
    Ok(Geometry::Polygon(rings))
}

fn members(e: &Element, dim: usize, member: &[&str]) -> GeoResult<Vec<Geometry<P3>>> {
    let mut out = Vec::new();
    for m in e.elements() {
        if member.contains(&m.local_name()) {
            for g in m.elements() {
                out.push(read3(g, dim)?);
            }
        }
    }
    Ok(out)
}

fn simplify(mut parts: Vec<Geometry<P3>>) -> Geometry<P3> {
    if parts.len() == 1 {
        parts.pop().unwrap()
    } else {
        Geometry::Multi(parts)
    }
}

/// Odczytuje położenie z elementu GML. `dim` to wymiar współrzędnych przejęty z nadrzędnych elementów.
pub fn read(e: &Element, dim: usize) -> GeoResult<Geometry> {
    read_z(e, dim).map(|g| g.0)
}

/// Położenie i wysokości wierzchołków, gdy plik je podaje.
pub fn read_z(e: &Element, dim: usize) -> GeoResult<(Geometry, Option<Vec<f64>>)> {
    read3(e, dim).map(Geometry::split)
}

fn read3(e: &Element, dim: usize) -> GeoResult<Geometry<P3>> {
    let dim = dimension(e, dim);
    match e.local_name() {
        "Point" => Ok(Geometry::Point(point(e)?)),
        "LineString" | "LinearRing" | "Curve" | "OrientableCurve" | "CompositeCurve" | "Ring" => {
            Ok(Geometry::Line(linear(e, dim)?))
        }
        "Polygon" | "PolygonPatch" => polygon(e, dim),
        "Surface" => {
            let patches = e.child("patches").ok_or("Surface bez gml:patches")?;
            let parts = patches
                .elements()
                .map(|p| polygon(p, dim))
                .collect::<GeoResult<_>>()?;
            Ok(simplify(parts))
        }
        "OrientableSurface" => {
            let base = e
                .child("baseSurface")
                .and_then(|b| b.elements().next())
                .ok_or("OrientableSurface bez baseSurface")?;
            read3(base, dim)
        }
        "MultiPoint" => Ok(Geometry::Multi(members(
            e,
            dim,
            &["pointMember", "pointMembers"],
        )?)),
        "MultiCurve" | "MultiLineString" => Ok(Geometry::Multi(members(
            e,
            dim,
            &["curveMember", "curveMembers", "lineStringMember"],
        )?)),
        "MultiSurface" | "MultiPolygon" | "CompositeSurface" => Ok(simplify(members(
            e,
            dim,
            &["surfaceMember", "surfaceMembers", "polygonMember"],
        )?)),
        "MultiGeometry" => Ok(Geometry::Multi(members(
            e,
            dim,
            &["geometryMember", "geometryMembers"],
        )?)),
        other => Err(format!("nieobsługiwana geometria {}", local(other))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::xml::parse;

    fn geom(xml: &str) -> GeoResult<Geometry> {
        let doc = parse(&format!(
            "<r xmlns:gml=\"http://www.opengis.net/gml/3.2\">{xml}</r>"
        ))
        .unwrap();
        let root = doc.root().unwrap();
        let names = GmlNames::from_root(root);
        read(names.find_geometry(root).unwrap(), 2)
    }

    #[test]
    fn heights_are_kept_apart() {
        let z = |xml: &str| {
            let doc = parse(&format!(
                "<r xmlns:gml=\"http://www.opengis.net/gml/3.2\">{xml}</r>"
            ))
            .unwrap();
            let root = doc.root().unwrap();
            let names = GmlNames::from_root(root);
            read_z(names.find_geometry(root).unwrap(), 2).unwrap().1
        };
        assert_eq!(
            z("<gml:Point><gml:pos>1 2 105.5</gml:pos></gml:Point>"),
            Some(vec![105.5])
        );
        assert_eq!(z("<gml:Point><gml:pos>1 2</gml:pos></gml:Point>"), None);
        assert_eq!(
            z("<gml:LineString srsDimension=\"3\"><gml:posList>1 2 0 3 4 0</gml:posList></gml:LineString>"),
            None
        );
        // Łuk z różnymi wysokościami końców i krzywa złożona: wspólny wierzchołek raz.
        let v = z("<gml:CompositeCurve srsDimension=\"3\"><gml:curveMember><gml:LineString><gml:posList>20 0 1 10 0 1</gml:posList></gml:LineString></gml:curveMember><gml:curveMember><gml:Curve><gml:segments><gml:Arc><gml:posList>10 0 1 0 10 9 -10 0 3</gml:posList></gml:Arc></gml:segments></gml:Curve></gml:curveMember></gml:CompositeCurve>").unwrap();
        assert_eq!((v[0], v[1], v[v.len() - 1]), (1.0, 1.0, 3.0));
        assert!((v[1 + (v.len() - 2) / 2] - 2.0).abs() < 1e-9 && v[2] > 1.0);
    }

    #[test]
    fn point_and_lines() {
        assert_eq!(
            geom("<gml:Point><gml:pos>5788400.1 7500800.2</gml:pos></gml:Point>").unwrap(),
            Geometry::Point([5788400.1, 7500800.2])
        );
        assert_eq!(
            geom("<gml:LineString srsDimension=\"3\"><gml:posList>1 2 9 3 4 9</gml:posList></gml:LineString>")
                .unwrap(),
            Geometry::Line(vec![[1.0, 2.0], [3.0, 4.0]])
        );
        assert_eq!(
            geom("<gml:LineString><gml:pos>1 2</gml:pos><gml:pos>3 4</gml:pos></gml:LineString>")
                .unwrap(),
            Geometry::Line(vec![[1.0, 2.0], [3.0, 4.0]])
        );
        assert_eq!(
            geom("<gml:LineString><gml:coordinates>1,2 3,4</gml:coordinates></gml:LineString>")
                .unwrap(),
            Geometry::Line(vec![[1.0, 2.0], [3.0, 4.0]])
        );
        assert!(geom("<gml:LineString><gml:posList>1 2 3</gml:posList></gml:LineString>").is_err());
        assert!(geom("<gml:LineString><gml:posList>1 x</gml:posList></gml:LineString>").is_err());
    }

    #[test]
    fn polygon_with_hole_and_surface() {
        let p = geom(
            "<gml:Polygon><gml:exterior><gml:LinearRing><gml:posList>0 0 0 10 10 10 10 0 0 0</gml:posList>\
             </gml:LinearRing></gml:exterior><gml:interior><gml:LinearRing><gml:posList>2 2 2 3 3 3 2 2</gml:posList>\
             </gml:LinearRing></gml:interior></gml:Polygon>",
        )
        .unwrap();
        assert_eq!(p.rings().len(), 2);
        assert_eq!(p.rings()[0].len(), 5);
        let s = geom(
            "<gml:Surface><gml:patches><gml:PolygonPatch><gml:exterior><gml:LinearRing>\
             <gml:posList>0 0 0 1 1 1 0 0</gml:posList></gml:LinearRing></gml:exterior></gml:PolygonPatch>\
             </gml:patches></gml:Surface>",
        )
        .unwrap();
        assert_eq!(s.kind(), "polygon");
    }

    #[test]
    fn arc_is_densified_through_middle_point() {
        // Półokrąg o promieniu 10 wokół (0,0): od (10,0) przez (0,10) do (-10,0).
        let g = geom(
            "<gml:Curve><gml:segments><gml:Arc><gml:posList>10 0 0 10 -10 0</gml:posList></gml:Arc>\
             </gml:segments></gml:Curve>",
        )
        .unwrap();
        let Geometry::Line(pts) = g else { panic!() };
        assert_eq!(pts.first(), Some(&[10.0, 0.0]));
        assert_eq!(pts.last(), Some(&[-10.0, 0.0]));
        assert!(pts.len() >= 90);
        for p in &pts {
            assert!((p[0].hypot(p[1]) - 10.0).abs() < 1e-9);
            assert!(p[1] >= -1e-9, "łuk poszedł złą stroną: {p:?}");
        }
        // Ten sam łuk w drugą stronę (przez (0,-10)).
        let g = geom(
            "<gml:Curve><gml:segments><gml:Arc><gml:posList>10 0 0 -10 -10 0</gml:posList></gml:Arc>\
             </gml:segments></gml:Curve>",
        )
        .unwrap();
        assert!(g.vertices().iter().all(|p| p[1] <= 1e-9));
    }

    #[test]
    fn ring_of_curve_members_and_multisurface() {
        let g = geom(
            "<gml:MultiSurface><gml:surfaceMember><gml:Polygon><gml:exterior><gml:Ring>\
             <gml:curveMember><gml:LineString><gml:posList>0 0 0 10 10 10</gml:posList></gml:LineString></gml:curveMember>\
             <gml:curveMember><gml:Curve><gml:segments><gml:LineStringSegment><gml:posList>10 10 0 0</gml:posList>\
             </gml:LineStringSegment></gml:segments></gml:Curve></gml:curveMember>\
             </gml:Ring></gml:exterior></gml:Polygon></gml:surfaceMember></gml:MultiSurface>",
        )
        .unwrap();
        let rings = g.rings();
        assert_eq!(rings.len(), 1);
        assert_eq!(
            rings[0],
            &vec![[0.0, 0.0], [0.0, 10.0], [10.0, 10.0], [0.0, 0.0]]
        );
    }

    #[test]
    fn circle_by_center_point() {
        let g = geom(
            "<gml:Polygon><gml:exterior><gml:Ring><gml:curveMember><gml:Curve><gml:segments>             <gml:CircleByCenterPoint numArc=\"1\"><gml:pos>5.86E+0006 6.55E+0006</gml:pos>             <gml:radius uom=\"m\">1.5E+0000</gml:radius></gml:CircleByCenterPoint>             </gml:segments></gml:Curve></gml:curveMember></gml:Ring></gml:exterior></gml:Polygon>",
        )
        .unwrap();
        let ring = g.rings()[0].clone();
        assert_eq!(ring.first(), ring.last());
        for p in &ring {
            assert!(((p[0] - 5.86e6).hypot(p[1] - 6.55e6) - 1.5).abs() < 1e-9);
        }
    }

    #[test]
    fn non_gml_prefix_is_not_geometry() {
        let doc = parse("<r xmlns:x=\"urn:inne\"><x:Point/></r>").unwrap();
        let root = doc.root().unwrap();
        let names = GmlNames::from_root(root);
        // Brak deklaracji GML: domyślnie rozpoznawany jest przedrostek „gml”.
        assert!(names.find_geometry(root).is_none());
    }
}
