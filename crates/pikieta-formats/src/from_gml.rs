//! Warstwa GML Pikiety jako model obiektów (do eksportu): geometria w układzie docelowym
//! (wschód, północ albo długość, szerokość dla WGS 84), atrybuty z dokumentu.

use pikieta_gml::geometry::Geometry;
use pikieta_gml::{epsg_from_srs, GmlDocument};

use crate::model::{reproject, Feature, Geom, P};

/// Geometria GML (kolejność osi pliku: północ, wschód) jako geometria modelu; `z` daje kolejne wysokości.
fn geom(g: &Geometry, z: &mut dyn Iterator<Item = f64>) -> Option<Geom> {
    if let Geometry::Multi(parts) = g {
        return multi(parts, z);
    }
    let mut p = |q: &[f64; 2]| -> P { [q[1], q[0], z.next().unwrap_or(f64::NAN)] };
    Some(match g {
        Geometry::Point(q) => Geom::Point(p(q)),
        Geometry::Line(l) => Geom::Lines(vec![l.iter().map(&mut p).collect()]),
        Geometry::Polygon(rings) => Geom::Polygons(vec![rings
            .iter()
            .map(|r| r.iter().map(&mut p).collect())
            .collect()]),
        Geometry::Multi(_) => return None,
    })
}

fn multi(parts: &[Geometry], z: &mut dyn Iterator<Item = f64>) -> Option<Geom> {
    let (mut pts, mut lines, mut polys) = (Vec::new(), Vec::new(), Vec::new());
    for g in parts.iter().filter_map(|g| geom(g, z)) {
        match g {
            Geom::Point(q) => pts.push(q),
            Geom::MultiPoint(v) => pts.extend(v),
            Geom::Lines(l) => lines.extend(l),
            Geom::Polygons(x) => polys.extend(x),
        }
    }
    if !polys.is_empty() {
        Some(Geom::Polygons(polys))
    } else if !lines.is_empty() {
        Some(Geom::Lines(lines))
    } else {
        (!pts.is_empty()).then_some(Geom::MultiPoint(pts))
    }
}

/// Obiekty dokumentu bez klas `hidden` i bez obiektów prezentacji, w układzie `to` (EPSG; 4326 to
/// WGS 84). Atrybut `z` punktu (wczytany z innego formatu) wraca do wysokości.
pub fn features(
    doc: &GmlDocument,
    to: u32,
    hidden: &[String],
) -> Result<(Vec<Feature>, Vec<String>), String> {
    features_indexed(doc, to, hidden).map(|(f, l, _)| (f, l))
}

/// Obiekty, ich etykiety i numery w dokumencie.
pub type Indexed = (Vec<Feature>, Vec<String>, Vec<usize>);

/// Jak [`features`], z numerem każdego obiektu w dokumencie (do odnośników na mapie).
pub fn features_indexed(doc: &GmlDocument, to: u32, hidden: &[String]) -> Result<Indexed, String> {
    let fallback = doc.epsg();
    // Grupy po układzie źródłowym, bo przeliczenie robi się dla całej grupy.
    let mut out: Vec<Feature> = Vec::with_capacity(doc.features.len());
    let mut labels: Vec<String> = Vec::with_capacity(doc.features.len());
    let mut index: Vec<usize> = Vec::with_capacity(doc.features.len());
    let mut groups: Vec<(u32, Vec<usize>)> = Vec::new();
    for (i, f) in doc.features.iter().enumerate() {
        if f.class == "PrezentacjaGraficzna" || hidden.contains(&f.class) {
            continue;
        }
        let attrs: Vec<(String, String)> = doc
            .properties(i)
            .into_iter()
            .map(|p| (p.key, p.value))
            .collect();
        let mut g = {
            let mut z = f.z.iter().flatten().copied();
            f.geometry.as_ref().and_then(|g| geom(g, &mut z))
        };
        if let (Some(Geom::Point(p)), Some((_, z))) = (&mut g, attrs.iter().find(|(k, _)| k == "z"))
        {
            p[2] = z.parse().unwrap_or(f64::NAN);
        }
        let src = f
            .srs
            .as_deref()
            .and_then(epsg_from_srs)
            .or(fallback)
            .unwrap_or(to);
        match groups.iter_mut().find(|(e, _)| *e == src) {
            Some((_, v)) => v.push(out.len()),
            None => groups.push((src, vec![out.len()])),
        }
        out.push(Feature {
            class: f.class.clone(),
            geom: g,
            attrs,
        });
        labels.push(f.label.clone());
        index.push(i);
    }
    for (src, idx) in groups {
        let mut part: Vec<Feature> = idx.iter().map(|&i| out[i].clone()).collect();
        reproject(&mut part, src, to)?;
        for (k, i) in idx.into_iter().enumerate() {
            out[i] = part[k].clone();
        }
    }
    Ok((out, labels, index))
}
