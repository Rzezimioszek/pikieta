//! KML (Google Earth, mapy w telefonie) i GPX (odbiorniki GNSS, aplikacje terenowe): współrzędne
//! WGS 84. KMZ (archiwum) rozpakowuje wywołujący. Klasa obiektu w KML to nazwa folderu.

use pikieta_gml::xml::{parse, Element};

use crate::model::{Feature, Geom, P};

/// `lon,lat[,alt]` oddzielone białymi znakami.
fn coords(s: &str) -> Vec<P> {
    s.split_whitespace()
        .filter_map(|t| {
            let mut it = t.split(',').map(|v| v.trim().parse::<f64>());
            let (Some(Ok(lon)), Some(Ok(lat))) = (it.next(), it.next()) else {
                return None;
            };
            let alt = it.next().and_then(Result::ok).unwrap_or(f64::NAN);
            Some([lon, lat, alt])
        })
        .collect()
}

fn kml_geom(e: &Element) -> Option<Geom> {
    let c = |x: &Element| {
        x.child("coordinates")
            .map(|c| coords(&c.text()))
            .unwrap_or_default()
    };
    match e.local_name() {
        "Point" => c(e).first().map(|p| Geom::Point(*p)),
        "LineString" | "LinearRing" => Some(Geom::Lines(vec![c(e)])),
        "Polygon" => {
            let ring = |b: &Element| b.child("LinearRing").map(c).unwrap_or_default();
            let outer = e.child("outerBoundaryIs").map(ring)?;
            let mut rings = vec![outer];
            rings.extend(
                e.elements()
                    .filter(|x| x.local_name() == "innerBoundaryIs")
                    .map(ring),
            );
            Some(Geom::Polygons(vec![rings]))
        }
        "MultiGeometry" => {
            let parts: Vec<Geom> = e.elements().filter_map(kml_geom).collect();
            let mut points = Vec::new();
            let mut lines = Vec::new();
            let mut polys = Vec::new();
            for g in parts {
                match g {
                    Geom::Point(p) => points.push(p),
                    Geom::MultiPoint(v) => points.extend(v),
                    Geom::Lines(l) => lines.extend(l),
                    Geom::Polygons(p) => polys.extend(p),
                }
            }
            // Najważniejszy rodzaj części: wieloboki, potem linie, potem punkty.
            if !polys.is_empty() {
                Some(Geom::Polygons(polys))
            } else if !lines.is_empty() {
                Some(Geom::Lines(lines))
            } else if !points.is_empty() {
                Some(Geom::MultiPoint(points))
            } else {
                None
            }
        }
        _ => None,
    }
}

fn placemark(e: &Element, class: &str) -> Feature {
    let mut attrs = Vec::new();
    for key in ["name", "description"] {
        if let Some(v) = e.child(key) {
            attrs.push((
                if key == "name" { "nazwa" } else { "opis" }.to_string(),
                v.text().trim().to_string(),
            ));
        }
    }
    if let Some(ext) = e.child("ExtendedData") {
        for d in ext.elements() {
            match d.local_name() {
                "Data" => attrs.push((
                    d.attr("name").unwrap_or_default(),
                    d.child("value").map(|v| v.text()).unwrap_or_default(),
                )),
                "SchemaData" => {
                    for s in d.elements().filter(|s| s.local_name() == "SimpleData") {
                        attrs.push((s.attr("name").unwrap_or_default(), s.text()))
                    }
                }
                _ => {}
            }
        }
    }
    let geom = e.elements().find_map(kml_geom);
    Feature {
        class: class.to_string(),
        geom,
        attrs,
    }
}

fn walk(e: &Element, class: &str, out: &mut Vec<Feature>) {
    for c in e.elements() {
        match c.local_name() {
            "Placemark" => out.push(placemark(c, class)),
            "Folder" | "Document" => {
                let name = c
                    .child("name")
                    .map(|n| n.text().trim().to_string())
                    .filter(|n| !n.is_empty());
                walk(c, name.as_deref().unwrap_or(class), out)
            }
            _ => walk(c, class, out),
        }
    }
}

/// Obiekty KML (WGS 84); `class` to klasa obiektów poza folderami (np. nazwa pliku).
pub fn read_kml(text: &str, class: &str) -> Result<Vec<Feature>, String> {
    let doc = parse(text).map_err(|e| format!("To nie jest poprawny KML: {}.", e.message))?;
    let root = doc.root().ok_or("Pusty dokument KML.")?;
    if root.local_name() != "kml" {
        return Err("To nie jest dokument KML.".into());
    }
    let mut out = Vec::new();
    walk(root, class, &mut out);
    Ok(out)
}

/// Obiekty GPX (WGS 84): punkty (`wpt`), trasy (`rte`) i ślady (`trk`, segmenty jako części linii).
pub fn read_gpx(text: &str) -> Result<Vec<Feature>, String> {
    let doc = parse(text).map_err(|e| format!("To nie jest poprawny GPX: {}.", e.message))?;
    let root = doc.root().ok_or("Pusty dokument GPX.")?;
    if root.local_name() != "gpx" {
        return Err("To nie jest dokument GPX.".into());
    }
    let pt = |e: &Element| -> Option<P> {
        let lat = e.attr("lat")?.trim().parse().ok()?;
        let lon = e.attr("lon")?.trim().parse().ok()?;
        let ele = e
            .child("ele")
            .and_then(|x| x.text().trim().parse().ok())
            .unwrap_or(f64::NAN);
        Some([lon, lat, ele])
    };
    let attrs = |e: &Element| {
        ["name", "desc", "cmt", "time", "sym", "type"]
            .iter()
            .filter_map(|k| {
                e.child(k)
                    .map(|v| (k.to_string(), v.text().trim().to_string()))
            })
            .collect::<Vec<_>>()
    };
    let mut out = Vec::new();
    for e in root.elements() {
        match e.local_name() {
            "wpt" => out.push(Feature {
                class: "punkty".into(),
                geom: pt(e).map(Geom::Point),
                attrs: attrs(e),
            }),
            "rte" => {
                let line: Vec<P> = e
                    .elements()
                    .filter(|x| x.local_name() == "rtept")
                    .filter_map(pt)
                    .collect();
                out.push(Feature {
                    class: "trasy".into(),
                    geom: Some(Geom::Lines(vec![line])),
                    attrs: attrs(e),
                })
            }
            "trk" => {
                let segs: Vec<Vec<P>> = e
                    .elements()
                    .filter(|x| x.local_name() == "trkseg")
                    .map(|s| {
                        s.elements()
                            .filter(|x| x.local_name() == "trkpt")
                            .filter_map(pt)
                            .collect()
                    })
                    .filter(|v: &Vec<P>| v.len() >= 2)
                    .collect();
                out.push(Feature {
                    class: "slady".into(),
                    geom: (!segs.is_empty()).then_some(Geom::Lines(segs)),
                    attrs: attrs(e),
                })
            }
            _ => {}
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kml_folders_and_extended_data() {
        let kml = r#"<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Doc</name>
          <Folder><name>Słupy</name><Placemark><name>S1</name><ExtendedData><Data name="typ"><value>żelbet</value></Data></ExtendedData>
          <Point><coordinates>19.9,50.06,210</coordinates></Point></Placemark></Folder>
          <Placemark><name>Działka</name><Polygon><outerBoundaryIs><LinearRing><coordinates>19.9,50 19.91,50 19.91,50.01 19.9,50</coordinates></LinearRing></outerBoundaryIs>
          <innerBoundaryIs><LinearRing><coordinates>19.902,50.002 19.903,50.002 19.903,50.003 19.902,50.002</coordinates></LinearRing></innerBoundaryIs></Polygon></Placemark>
          </Document></kml>"#;
        let f = read_kml(kml, "plik").unwrap();
        assert_eq!(f.len(), 2);
        assert_eq!(f[0].class, "Słupy");
        assert_eq!(
            f[0].attrs,
            vec![
                ("nazwa".into(), "S1".into()),
                ("typ".into(), "żelbet".into())
            ]
        );
        assert!(matches!(f[0].geom, Some(Geom::Point(p)) if p[2] == 210.0));
        assert_eq!(f[1].class, "Doc");
        assert!(matches!(&f[1].geom, Some(Geom::Polygons(p)) if p[0].len() == 2));
    }

    #[test]
    fn gpx_points_and_tracks() {
        let gpx = r#"<gpx version="1.1" creator="t"><wpt lat="50.06" lon="19.94"><ele>205.3</ele><name>P1</name></wpt>
          <trk><name>Obchód</name><trkseg><trkpt lat="50" lon="19"/><trkpt lat="50.001" lon="19.001"/></trkseg></trk></gpx>"#;
        let f = read_gpx(gpx).unwrap();
        assert_eq!(f.len(), 2);
        assert!(matches!(f[0].geom, Some(Geom::Point(p)) if p[2] == 205.3));
        assert_eq!(f[1].class, "slady");
    }
}
