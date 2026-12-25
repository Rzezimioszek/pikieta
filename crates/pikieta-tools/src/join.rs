//! Złączenia i wybór: po wartości pola, po położeniu, najbliższy obiekt.

use std::collections::HashMap;

use geo::coordinate_position::CoordPos;
use geo::dimensions::Dimensions;
use geo::{Area, BooleanOps, BoundingRect, Distance, Euclidean, Intersects, Length, Relate};
use rstar::primitives::{GeomWithData, Rectangle};
use rstar::{RTree, AABB};
use serde_json::Value;
use terrio::{FieldType, FieldValue, Layer};

use crate::shape::{append, round, to_geo, values};
use crate::{texts, Run};

type Box2 = GeomWithData<Rectangle<[f64; 2]>, usize>;

/// Warstwa przygotowana do pytań o położenie.
pub struct Placed {
    shapes: Vec<Option<geo::Geometry>>,
    boxes: Vec<Option<[f64; 4]>>,
}

impl Placed {
    pub fn new(l: &Layer) -> Self {
        let shapes: Vec<Option<geo::Geometry>> = l
            .features
            .iter()
            .map(|f| f.geometry.as_ref().map(to_geo))
            .collect();
        let boxes = shapes
            .iter()
            .map(|g| {
                let r = g.as_ref()?.bounding_rect()?;
                Some([r.min().x, r.min().y, r.max().x, r.max().y])
            })
            .collect();
        Placed { shapes, boxes }
    }

    fn index(&self) -> RTree<Box2> {
        RTree::bulk_load(
            self.boxes
                .iter()
                .enumerate()
                .filter_map(|(i, b)| {
                    let b = (*b)?;
                    let r = Rectangle::from_corners([b[0], b[1]], [b[2], b[3]]);
                    Some(GeomWithData::new(r, i))
                })
                .collect(),
        )
    }
}

fn near(tree: &RTree<Box2>, b: [f64; 4], d: f64) -> Vec<usize> {
    let e = AABB::from_corners([b[0] - d, b[1] - d], [b[2] + d, b[3] + d]);
    let mut v: Vec<usize> = tree
        .locate_in_envelope_intersecting(e)
        .map(|x| x.data)
        .collect();
    v.sort_unstable();
    v
}

fn holds(a: &geo::Geometry, b: &geo::Geometry, relation: &str, d: f64) -> bool {
    match relation {
        "nachodzi" => {
            let im = a.relate(b);
            im.get(CoordPos::Inside, CoordPos::Inside) != Dimensions::Empty
        }
        "wewnatrz" => a.relate(b).is_within(),
        "zawiera" => a.relate(b).is_contains(),
        "odleglosc" => Euclidean.distance(a, b) <= d,
        _ => a.intersects(b),
    }
}

/// Dla każdego obiektu `a` numery pasujących obiektów `b`.
pub fn pairs(
    a: &Placed,
    b: &Placed,
    relation: &str,
    d: f64,
    stop: &dyn Fn() -> bool,
) -> Result<Vec<Vec<usize>>, String> {
    let tree = b.index();
    let d = if relation == "odleglosc" { d } else { 0.0 };
    let mut out = Vec::with_capacity(a.shapes.len());
    for (i, (g, bx)) in a.shapes.iter().zip(&a.boxes).enumerate() {
        if i % 256 == 0 && stop() {
            return Err(crate::CANCELLED.into());
        }
        let (Some(g), Some(bx)) = (g, bx) else {
            out.push(Vec::new());
            continue;
        };
        out.push(
            near(&tree, *bx, d)
                .into_iter()
                .filter(|&k| {
                    b.shapes[k]
                        .as_ref()
                        .is_some_and(|h| holds(g, h, relation, d))
                })
                .collect(),
        );
    }
    Ok(out)
}

/// Wielkość części wspólnej: pole wieloboków albo długość linii w wieloboku.
fn common(a: &geo::Geometry, b: &geo::Geometry) -> f64 {
    use geo::Geometry::{MultiLineString, MultiPolygon};
    match (a, b) {
        (MultiPolygon(x), MultiPolygon(y)) => x.intersection(y).unsigned_area(),
        (MultiLineString(x), MultiPolygon(y)) | (MultiPolygon(y), MultiLineString(x)) => {
            Euclidean.length(&y.clip(x, false))
        }
        _ => 0.0,
    }
}

/// Numery i nazwy pól `b` do dopisania.
fn taken(b: &Layer, wanted: &[String]) -> Result<Vec<usize>, String> {
    if wanted.is_empty() {
        return Ok((0..b.schema.len()).collect());
    }
    wanted
        .iter()
        .map(|n| {
            b.schema
                .field_index(n)
                .ok_or_else(|| format!("Warstwa {} nie ma pola {n}.", b.name))
        })
        .collect()
}

/// Dopisuje do `a` pola `fields` obiektu `b` wskazanego dla każdego wiersza.
fn attach(a: &mut Layer, b: &Layer, fields: &[usize], pick: &[Option<usize>]) {
    for &k in fields {
        let f = &b.schema.fields()[k];
        let column = pick
            .iter()
            .map(|p| {
                p.and_then(|n| b.features[n].attributes.get(k).cloned())
                    .unwrap_or(FieldValue::Null)
            })
            .collect();
        append(a, &f.name, f.field_type, column);
    }
}

/// Zostawia obiekty, dla których `keep` jest prawdą.
fn retain(l: &mut Layer, keep: &[bool]) {
    let mut i = 0;
    l.features.retain(|_| {
        i += 1;
        keep[i - 1]
    });
}

/// Wartość pola jako klucz: liczba całkowita i ten sam numer zapisany tekstem są równe.
fn key(v: &FieldValue) -> Option<String> {
    let s = match v {
        FieldValue::Null | FieldValue::Blob(_) => return None,
        FieldValue::Integer(i) => i.to_string(),
        FieldValue::Float(x) => x.to_string(),
        FieldValue::Boolean(b) => b.to_string(),
        FieldValue::Text(s) | FieldValue::Date(s) | FieldValue::DateTime(s) => s.trim().into(),
    };
    (!s.is_empty()).then_some(s)
}

pub fn by_field(r: &mut Run) -> Result<Layer, String> {
    let (mut a, b) = (r.layer("warstwa")?, r.layer("druga")?);
    let (ka, kb) = (r.field(&a, "pole")?, r.field(&b, "pole_drugiej")?);
    let fields = taken(&b, &texts(&r.args["pola"]))?;
    let mut lookup: HashMap<String, usize> = HashMap::new();
    let mut repeated = 0;
    for (i, f) in b.features.iter().enumerate() {
        if let Some(k) = f.attributes.get(kb).and_then(key) {
            match lookup.entry(k) {
                std::collections::hash_map::Entry::Occupied(_) => repeated += 1,
                std::collections::hash_map::Entry::Vacant(v) => {
                    v.insert(i);
                }
            }
        }
    }
    let pick: Vec<Option<usize>> = a
        .features
        .iter()
        .map(|f| lookup.get(&f.attributes.get(ka).and_then(key)?).copied())
        .collect();
    let found = pick.iter().flatten().count();
    if repeated > 0 {
        r.note(format!(
            "W drugiej warstwie powtarzają się wartości pola, użyto pierwszych. Pominięte powtórzenia: {repeated}"
        ));
    }
    r.note(format!("Znaleziono parę: {found} z {}", a.features.len()));
    attach(&mut a, &b, &fields, &pick);
    if r.flag("tylko_pasujace") {
        retain(
            &mut a,
            &pick.iter().map(Option::is_some).collect::<Vec<_>>(),
        );
    }
    Ok(a)
}

pub fn by_place(r: &mut Run) -> Result<Layer, String> {
    let (mut a, b) = (r.valid("warstwa")?, r.valid("druga")?);
    let wanted = texts(&r.args["pola"]);
    let (pa, pb) = (Placed::new(&a), Placed::new(&b));
    let found = pairs(&pa, &pb, r.text("relacja"), r.number("odleglosc"), r.stop)?;
    let matched = found.iter().filter(|v| !v.is_empty()).count();
    r.note(format!("Znaleziono parę: {matched} z {}", a.features.len()));
    let keep: Vec<bool> = found.iter().map(|v| !v.is_empty()).collect();
    match r.text("sposob") {
        "kazdy" => {
            let fields = taken(&b, &wanted)?;
            let (mut rows, mut pick) = (Vec::new(), Vec::new());
            for (f, list) in a.features.iter().zip(&found) {
                for &n in list {
                    rows.push(f.clone());
                    pick.push(Some(n));
                }
                if list.is_empty() {
                    rows.push(f.clone());
                    pick.push(None);
                }
            }
            a.features = rows;
            attach(&mut a, &b, &fields, &pick);
            if r.flag("tylko_pasujace") {
                retain(
                    &mut a,
                    &pick.iter().map(Option::is_some).collect::<Vec<_>>(),
                );
            }
            return Ok(a);
        }
        "podsumuj" => {
            let counts = found
                .iter()
                .map(|v| FieldValue::Integer(v.len() as i64))
                .collect();
            append(&mut a, "liczba", FieldType::Integer, counts);
            let fields = if wanted.is_empty() {
                Vec::new()
            } else {
                taken(&b, &wanted)?
            };
            for k in fields {
                let f = &b.schema.fields()[k];
                if !matches!(f.field_type, FieldType::Integer | FieldType::Float) {
                    return Err(format!(
                        "Pole {} nie jest liczbą, więc nie ma sumy.",
                        f.name
                    ));
                }
                let (mut sums, mut means) = (Vec::new(), Vec::new());
                for list in &found {
                    let v: Vec<f64> = list
                        .iter()
                        .filter_map(|&n| b.features[n].attributes.get(k)?.as_f64())
                        .collect();
                    let s: f64 = v.iter().sum();
                    let some = |x: f64| {
                        if v.is_empty() {
                            FieldValue::Null
                        } else {
                            FieldValue::Float(x)
                        }
                    };
                    sums.push(some(s));
                    means.push(some(s / v.len().max(1) as f64));
                }
                append(&mut a, &format!("suma_{}", f.name), FieldType::Float, sums);
                append(
                    &mut a,
                    &format!("srednia_{}", f.name),
                    FieldType::Float,
                    means,
                );
            }
        }
        way => {
            let fields = taken(&b, &wanted)?;
            let mut pick = Vec::with_capacity(found.len());
            for (i, list) in found.iter().enumerate() {
                if i % 256 == 0 && (r.stop)() {
                    return Err(crate::CANCELLED.into());
                }
                let mut best = list.first().copied();
                if way == "najwiekszy" && list.len() > 1 {
                    let mut size = -1.0;
                    for &n in list {
                        if let (Some(g), Some(h)) = (&pa.shapes[i], &pb.shapes[n]) {
                            let s = common(g, h);
                            if s > size {
                                (size, best) = (s, Some(n));
                            }
                        }
                    }
                }
                pick.push(best);
            }
            attach(&mut a, &b, &fields, &pick);
        }
    }
    if r.flag("tylko_pasujace") {
        retain(&mut a, &keep);
    }
    Ok(a)
}

/// Warstwa i dla każdego jej obiektu odpowiedź, czy spełnia warunek położenia.
pub fn chosen(r: &mut Run) -> Result<(Layer, Vec<bool>), String> {
    let (a, b) = (r.valid("warstwa")?, r.valid("druga")?);
    let found = pairs(
        &Placed::new(&a),
        &Placed::new(&b),
        r.text("relacja"),
        r.number("odleglosc"),
        r.stop,
    )?;
    let other = r.flag("odwroc");
    Ok((a, found.iter().map(|v| v.is_empty() == other).collect()))
}

pub fn select(r: &mut Run) -> Result<Layer, String> {
    let (mut a, keep) = chosen(r)?;
    let all = a.features.len();
    retain(&mut a, &keep);
    r.note(format!("Wybrano obiektów: {} z {all}", a.features.len()));
    Ok(a)
}

pub fn nearest(r: &mut Run) -> Result<Layer, String> {
    let (mut a, b) = (r.valid("warstwa")?, r.valid("druga")?);
    let fields = taken(&b, &texts(&r.args["pola"]))?;
    let (pa, pb) = (Placed::new(&a), Placed::new(&b));
    let tree = pb.index();
    let env = tree.root().envelope();
    let (lo, hi) = (env.lower(), env.upper());
    let limit = match &r.args["najdalej"] {
        Value::Null => f64::INFINITY,
        v => v.as_f64().unwrap_or(f64::INFINITY),
    };
    let count = pb.boxes.iter().flatten().count().max(1) as f64;
    // Pierwszy promień: średni odstęp obiektów.
    let step = (((hi[0] - lo[0]) * (hi[1] - lo[1]) / count).sqrt()).max(1.0);
    let (mut pick, mut far) = (Vec::new(), Vec::new());
    for (i, (g, bx)) in pa.shapes.iter().zip(&pa.boxes).enumerate() {
        if i % 256 == 0 && (r.stop)() {
            return Err(crate::CANCELLED.into());
        }
        let mut best: Option<(f64, usize)> = None;
        if let (Some(g), Some(bx), true) = (g, bx, tree.size() > 0) {
            // Dalej niż to nic już nie ma.
            let reach = [
                (bx[0] - lo[0]).abs(),
                (bx[1] - lo[1]).abs(),
                (bx[2] - hi[0]).abs(),
                (bx[3] - hi[1]).abs(),
                bx[2] - bx[0],
                bx[3] - bx[1],
                hi[0] - lo[0],
                hi[1] - lo[1],
            ]
            .iter()
            .sum::<f64>()
            .min(limit);
            let mut radius = step.min(reach);
            loop {
                for n in near(&tree, *bx, radius) {
                    if let Some(h) = &pb.shapes[n] {
                        let d = Euclidean.distance(g, h);
                        if d <= limit && best.is_none_or(|b| d < b.0) {
                            best = Some((d, n));
                        }
                    }
                }
                if best.is_some_and(|b| b.0 <= radius) || radius >= reach {
                    break;
                }
                radius = (radius * 2.0).min(reach);
            }
        }
        pick.push(best.map(|b| b.1));
        far.push(best.map_or(FieldValue::Null, |b| FieldValue::Float(round(b.0))));
    }
    append(&mut a, "odleglosc", FieldType::Float, far);
    attach(&mut a, &b, &fields, &pick);
    Ok(a)
}

/// Punkt wewnątrz wieloboku; dla pozostałych geometrii `None`.
pub fn inner_point(g: &terrio::Geometry) -> Option<terrio::Geometry> {
    use geo::InteriorPoint;
    match to_geo(g) {
        geo::Geometry::MultiPolygon(m) => m
            .interior_point()
            .map(|p| terrio::Geometry::point(p.x(), p.y())),
        _ => None,
    }
}

/// Wartości pola jako liczby.
pub fn numbers(l: &Layer, field: usize) -> Vec<Option<f64>> {
    l.features
        .iter()
        .map(|f| values(l, f)[field].as_f64().filter(|v| v.is_finite()))
        .collect()
}
