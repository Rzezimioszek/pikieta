//! GeoJSON (RFC 7946, długość i szerokość WGS 84; dawne pole `crs` z kodem EPSG układu płaskiego
//! też jest rozumiane): obiekty z atrybutami z `properties`.

use serde_json::Value;

use crate::model::{Feature, Geom, P};

fn pos(v: &Value) -> Option<P> {
    let a = v.as_array()?;
    Some([
        a.first()?.as_f64()?,
        a.get(1)?.as_f64()?,
        a.get(2).and_then(Value::as_f64).unwrap_or(f64::NAN),
    ])
}

fn line(v: &Value) -> Option<Vec<P>> {
    v.as_array()?.iter().map(pos).collect()
}

fn rings(v: &Value) -> Option<Vec<Vec<P>>> {
    v.as_array()?.iter().map(line).collect()
}

pub(crate) fn geometry(g: &Value) -> Option<Geom> {
    let c = &g["coordinates"];
    Some(match g["type"].as_str()? {
        "Point" => Geom::Point(pos(c)?),
        "MultiPoint" => Geom::MultiPoint(line(c)?),
        "LineString" => Geom::Lines(vec![line(c)?]),
        "MultiLineString" => Geom::Lines(rings(c)?),
        "Polygon" => Geom::Polygons(vec![rings(c)?]),
        "MultiPolygon" => Geom::Polygons(c.as_array()?.iter().map(rings).collect::<Option<_>>()?),
        // Kolekcja geometrii: części tego samego rodzaju łączone, inaczej pierwsza.
        "GeometryCollection" => {
            let parts: Vec<Geom> = g["geometries"]
                .as_array()?
                .iter()
                .filter_map(geometry)
                .collect();
            let mut it = parts.into_iter();
            let first = it.next()?;
            it.fold(first, |acc, x| match (acc, x) {
                (Geom::Polygons(mut a), Geom::Polygons(b)) => {
                    a.extend(b);
                    Geom::Polygons(a)
                }
                (Geom::Lines(mut a), Geom::Lines(b)) => {
                    a.extend(b);
                    Geom::Lines(a)
                }
                (acc, _) => acc,
            })
        }
        _ => return None,
    })
}

fn text(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

/// Kod EPSG z dawnego pola `crs` (`urn:ogc:def:crs:EPSG::2180`, `EPSG:2180`); bez niego WGS 84.
fn crs_of(doc: &Value) -> u32 {
    let name = doc["crs"]["properties"]["name"].as_str().unwrap_or("");
    if name.contains("CRS84") {
        return 4326;
    }
    name.rsplit(':')
        .next()
        .and_then(|c| c.parse().ok())
        .unwrap_or(4326)
}

/// Obiekty i układ (EPSG) dokumentu GeoJSON; `class` to nazwa klasy (np. nazwa pliku).
pub fn read(text_in: &str, class: &str) -> Result<(Vec<Feature>, u32), String> {
    let doc: Value =
        serde_json::from_str(text_in).map_err(|e| format!("To nie jest poprawny GeoJSON: {e}."))?;
    let list: Vec<&Value> = match doc["type"].as_str() {
        Some("FeatureCollection") => doc["features"]
            .as_array()
            .map(|a| a.iter().collect())
            .unwrap_or_default(),
        Some("Feature") => vec![&doc],
        Some(_) => {
            // Sama geometria.
            return Ok((
                vec![Feature {
                    class: class.into(),
                    geom: geometry(&doc),
                    attrs: Vec::new(),
                }],
                crs_of(&doc),
            ));
        }
        None => return Err("To nie jest GeoJSON (brak pola type).".into()),
    };
    let features = list
        .into_iter()
        .map(|f| {
            let mut attrs: Vec<(String, String)> = Vec::new();
            if let Some(id) = f.get("id").filter(|v| !v.is_null()) {
                attrs.push(("id".into(), text(id)));
            }
            if let Some(props) = f["properties"].as_object() {
                attrs.extend(props.iter().map(|(k, v)| (k.clone(), text(v))));
            }
            Feature {
                class: class.into(),
                geom: geometry(&f["geometry"]),
                attrs,
            }
        })
        .collect();
    Ok((features, crs_of(&doc)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collection_with_properties() {
        let gj = r#"{"type":"FeatureCollection","features":[
            {"type":"Feature","id":7,"properties":{"nazwa":"Kraków","ludnosc":800000},"geometry":{"type":"Point","coordinates":[19.94,50.06]}},
            {"type":"Feature","properties":{},"geometry":{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,0]]]}}]}"#;
        let (f, epsg) = read(gj, "miasta").unwrap();
        assert_eq!(epsg, 4326);
        assert_eq!(f.len(), 2);
        assert_eq!(
            f[0].attrs,
            vec![
                ("id".into(), "7".into()),
                ("nazwa".into(), "Kraków".into()),
                ("ludnosc".into(), "800000".into())
            ]
        );
        assert!(matches!(f[1].geom, Some(Geom::Polygons(ref p)) if p[0][0].len() == 4));
    }

    #[test]
    fn legacy_crs_member() {
        let gj = r#"{"type":"FeatureCollection","crs":{"type":"name","properties":{"name":"urn:ogc:def:crs:EPSG::2180"}},"features":[]}"#;
        assert_eq!(read(gj, "x").unwrap().1, 2180);
    }
}
