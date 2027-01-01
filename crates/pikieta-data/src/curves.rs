//! Krzywe i powierzchnie złożone w FlatGeobuf. GDAL zapisuje tak warstwy z GML (MultiSurface,
//! CurvePolygon), a czytnik terrio zostawia takie obiekty bez geometrii.

use std::io::Read;

use flatgeobuf::{FallibleStreamingIterator, FgbReader, Geometry as Fgb, GeometryType as Kind};
use terrio::vector::{Coord, Curve, CurveSegment, Ring};
use terrio::{Geometry, VectorDataset};

/// Typy, które terrio czyta samo.
fn simple(kind: Kind) -> bool {
    matches!(
        kind,
        Kind::Point
            | Kind::LineString
            | Kind::Polygon
            | Kind::MultiPoint
            | Kind::MultiLineString
            | Kind::MultiPolygon
    )
}

/// Czy plik może mieć krzywe: mówi o tym sam nagłówek.
pub(crate) fn possible(bytes: &[u8]) -> bool {
    FgbReader::open(bytes).is_ok_and(|r| !simple(r.header().geometry_type()))
}

/// Uzupełnia brakujące geometrie; `open` otwiera plik drugi raz tylko wtedy, gdy trzeba.
pub(crate) fn fill<R: Read>(
    ds: &mut VectorDataset,
    open: impl FnOnce() -> Result<R, String>,
) -> Result<(), String> {
    let Some(layer) = ds.layers.first_mut() else {
        return Ok(());
    };
    if layer.features.iter().all(|f| f.geometry.is_some()) {
        return Ok(());
    }
    let fail = |e: flatgeobuf::Error| format!("Nie udało się odczytać geometrii FlatGeobuf: {e}");
    let reader = FgbReader::open(open()?).map_err(fail)?;
    let kind = reader.header().geometry_type();
    if simple(kind) {
        return Ok(());
    }
    let mut rows = reader.select_all_seq().map_err(fail)?;
    for f in &mut layer.features {
        let Some(row) = rows.next().map_err(fail)? else {
            break;
        };
        if f.geometry.is_none() {
            f.geometry = row.fbs_feature().geometry().and_then(|g| {
                let own = g.type_();
                // Typ z nagłówka obowiązuje, gdy obiekt nie ma własnego.
                geometry(&g, if own == Kind::Unknown { kind } else { own }, 0)
            });
        }
    }
    Ok(())
}

fn coords(g: &Fgb<'_>) -> Vec<Coord> {
    let Some(xy) = g.xy() else {
        return Vec::new();
    };
    let z = g.z().filter(|z| z.len() * 2 == xy.len());
    (0..xy.len() / 2)
        .map(|i| {
            let mut c = Coord::xy(xy.get(2 * i), xy.get(2 * i + 1));
            c.z = z.map(|z| z.get(i));
            c
        })
        .collect()
}

/// Współrzędne podzielone na pierścienie albo linie.
fn split(g: &Fgb<'_>) -> Vec<Vec<Coord>> {
    let all = coords(g);
    let Some(ends) = g.ends().filter(|e| !e.is_empty()) else {
        return vec![all];
    };
    let mut from = 0;
    ends.iter()
        .filter_map(|e| {
            let part = all.get(from..e as usize)?.to_vec();
            from = e as usize;
            Some(part)
        })
        .collect()
}

fn polygon(rings: Vec<Vec<Coord>>) -> Option<Geometry> {
    let mut rings = rings.into_iter().map(Ring::new);
    Some(Geometry::Polygon {
        exterior: rings.next().filter(|r| !r.0.is_empty())?,
        interiors: rings.collect(),
    })
}

fn curve(g: &Fgb<'_>) -> Option<Curve> {
    Some(match g.type_() {
        Kind::CircularString => Curve::CircularString(coords(g)),
        Kind::CompoundCurve => Curve::CompoundCurve(segments(g)),
        Kind::LineString | Kind::Unknown => Curve::LineString(coords(g)),
        _ => return None,
    })
}

fn segments(g: &Fgb<'_>) -> Vec<CurveSegment> {
    g.parts().map_or_else(Vec::new, |p| {
        p.iter()
            .map(|s| match s.type_() {
                Kind::CircularString => CurveSegment::CircularString(coords(&s)),
                _ => CurveSegment::LineString(coords(&s)),
            })
            .collect()
    })
}

fn geometry(g: &Fgb<'_>, kind: Kind, depth: usize) -> Option<Geometry> {
    if depth > 8 {
        return None;
    }
    let parts = |default: Kind| -> Vec<Geometry> {
        g.parts().map_or_else(Vec::new, |p| {
            p.iter()
                .filter_map(|x| {
                    let own = x.type_();
                    geometry(
                        &x,
                        if own == Kind::Unknown { default } else { own },
                        depth + 1,
                    )
                })
                .collect()
        })
    };
    Some(match kind {
        Kind::Point => Geometry::Point(coords(g).into_iter().next()?),
        Kind::MultiPoint => Geometry::MultiPoint(coords(g)),
        Kind::LineString => Geometry::LineString(coords(g)),
        Kind::MultiLineString => Geometry::MultiLineString(split(g)),
        Kind::Polygon | Kind::Triangle => polygon(split(g))?,
        Kind::CircularString => Geometry::CircularString(coords(g)),
        Kind::CompoundCurve => Geometry::CompoundCurve(segments(g)),
        Kind::CurvePolygon => match g.parts() {
            Some(p) => {
                let mut rings = p.iter().filter_map(|r| curve(&r));
                Geometry::CurvePolygon {
                    exterior: rings.next()?,
                    interiors: rings.collect(),
                }
            }
            None => polygon(split(g))?,
        },
        // Trójkąty TIN leżą obok siebie jako pierścienie.
        Kind::TIN if g.parts().is_none() => Geometry::GeometryCollection(
            split(g)
                .into_iter()
                .filter_map(|r| polygon(vec![r]))
                .collect(),
        ),
        Kind::MultiCurve => Geometry::GeometryCollection(parts(Kind::LineString)),
        Kind::MultiPolygon | Kind::MultiSurface | Kind::PolyhedralSurface | Kind::TIN => {
            Geometry::GeometryCollection(parts(Kind::Polygon))
        }
        Kind::GeometryCollection => Geometry::GeometryCollection(parts(Kind::Unknown)),
        _ => return None,
    })
}
