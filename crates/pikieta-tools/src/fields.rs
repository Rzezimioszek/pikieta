//! Wyrażenia na polach i geometrii: wybór obiektów i kalkulator pól.

use pikieta_expr::azimuth::{direction, main_direction};
use pikieta_expr::{Expr, Item, Special, Val};
use terrio::{FieldDef, FieldType, FieldValue, Geometry, Layer};

use crate::shape::{bounds, dim, measure, values};
use crate::Run;

/// Azymut wieloboku albo linii w stopniach.
fn azimuth(g: &Geometry) -> Option<f64> {
    let c: Vec<[f64; 2]> = g.all_coords().iter().map(|c| [c.x, c.y]).collect();
    match dim(g)? {
        2 => main_direction(&c),
        1 => direction(*c.first()?, *c.last()?),
        _ => None,
    }
}

struct Row<'a> {
    n: usize,
    cols: &'a [usize],
    values: Vec<FieldValue>,
    geometry: Option<&'a Geometry>,
    center: Option<[f64; 2]>,
}

impl Item for Row<'_> {
    fn field(&self, k: usize) -> Val {
        match &self.values[self.cols[k]] {
            FieldValue::Null | FieldValue::Blob(_) => Val::Null,
            FieldValue::Integer(v) => Val::Num(*v as f64),
            FieldValue::Float(v) => Val::Num(*v),
            FieldValue::Boolean(b) => Val::Bool(*b),
            FieldValue::Text(s) | FieldValue::Date(s) | FieldValue::DateTime(s) => {
                Val::Text(s.clone())
            }
        }
    }
    fn special(&self, s: Special) -> Val {
        let d = self.geometry.and_then(dim);
        let size = |want: u8, get: fn((f64, f64)) -> f64| {
            self.geometry
                .filter(|_| d == Some(want))
                .map(|g| get(measure(g)))
        };
        let v = match s {
            Special::Id => Some(self.n as f64 + 1.0),
            Special::Area => size(2, |m| m.0),
            Special::Length => size(1, |m| m.1),
            Special::Perimeter => size(2, |m| m.1),
            Special::Azimuth => self.geometry.and_then(azimuth),
            Special::X => self.center.map(|c| c[0]),
            Special::Y => self.center.map(|c| c[1]),
        };
        v.filter(|v| v.is_finite()).map_or(Val::Null, Val::Num)
    }
}

/// Wartość wyrażenia dla każdego obiektu.
fn results(l: &Layer, text: &str) -> Result<Vec<Val>, String> {
    let e = Expr::parse(text).map_err(|e| format!("Wyrażenie: {e}"))?;
    let cols = e
        .fields
        .iter()
        .map(|f| {
            l.schema
                .field_index(f)
                .or_else(|| {
                    l.schema
                        .fields()
                        .iter()
                        .position(|x| x.name.eq_ignore_ascii_case(f))
                })
                .ok_or_else(|| format!("Warstwa {} nie ma pola {f}.", l.name))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let centers = if e.uses_geometry() {
        terrio::ops::geometry::centroids(l)
            .map_err(crate::err)?
            .features
            .iter()
            .map(|f| {
                let b = bounds(f.geometry.iter())?;
                Some([b[0], b[1]])
            })
            .collect()
    } else {
        vec![None; l.features.len()]
    };
    Ok(l.features
        .iter()
        .enumerate()
        .map(|(n, f)| {
            e.eval(&Row {
                n,
                cols: &cols,
                values: values(l, f),
                geometry: f.geometry.as_ref(),
                center: centers[n],
            })
        })
        .collect())
}

pub fn filter(r: &mut Run) -> Result<Layer, String> {
    let mut l = r.layer("warstwa")?;
    let v = results(&l, r.text("warunek"))?;
    let all = l.features.len();
    let mut i = 0;
    l.features.retain(|_| {
        i += 1;
        v[i - 1].truth() == Some(true)
    });
    r.note(format!("Wybrano obiektów: {} z {all}", l.features.len()));
    Ok(l)
}

pub fn calculate(r: &mut Run) -> Result<Layer, String> {
    let mut l = r.layer("warstwa")?;
    let v = results(&l, r.text("wyrazenie"))?;
    let some = || v.iter().filter(|v| !matches!(v, Val::Null));
    let kind = match r.text("rodzaj") {
        "calkowita" => FieldType::Integer,
        "liczba" => FieldType::Float,
        "tekst" => FieldType::Text,
        _ if some().next().is_some() && some().all(|v| matches!(v, Val::Bool(_))) => {
            FieldType::Boolean
        }
        _ if some().all(|v| matches!(v, Val::Num(_))) => FieldType::Float,
        _ => FieldType::Text,
    };
    let mut lost = 0;
    let made: Vec<FieldValue> = v
        .iter()
        .map(|v| {
            let out = match (kind, v) {
                (_, Val::Null) => return FieldValue::Null,
                (FieldType::Boolean, v) => v.truth().map(FieldValue::Boolean),
                (FieldType::Text, v) => Some(FieldValue::Text(v.show())),
                (FieldType::Integer, v) => v
                    .num()
                    .filter(|x| x.abs() < 9e18)
                    .map(|x| FieldValue::Integer(x.round() as i64)),
                (_, v) => v.num().map(FieldValue::Float),
            };
            out.unwrap_or_else(|| {
                lost += 1;
                FieldValue::Null
            })
        })
        .collect();
    if lost > 0 {
        r.note(format!(
            "Wyniki, które nie są liczbą, zostają puste: {lost}"
        ));
    }
    let name = r.text("pole").trim().to_string();
    let old = l
        .schema
        .fields()
        .iter()
        .position(|f| f.name.eq_ignore_ascii_case(&name));
    let mut s = terrio::vector::Schema::new();
    for (i, f) in l.schema.fields().iter().enumerate() {
        s.add_field(if Some(i) == old {
            FieldDef::new(f.name.clone(), kind)
        } else {
            f.clone()
        });
    }
    let at = old.unwrap_or(l.schema.len());
    if old.is_none() {
        s.add_field(FieldDef::new(name, kind));
    }
    for (f, v) in l.features.iter_mut().zip(made) {
        f.attributes.resize(s.len(), FieldValue::Null);
        f.attributes[at] = v;
    }
    l.schema = s;
    Ok(l)
}
