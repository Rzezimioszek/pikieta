//! Formaty wymiany warstw. Odczyt zamienia plik na GML 3.2 w układzie projektu (warstwa Pikiety),
//! zapis robi z warstwy plik w wybranym formacie.
//!
//! Odczyt: GeoJSON, KML (KMZ rozpakowuje wywołujący), GPX, CSV z kolumną WKT.

pub mod csv;
pub mod geojson;
#[cfg(feature = "gpkg")]
pub mod gpkg;
pub mod kml;
pub mod model;
pub mod wkb;

pub use model::{Feature, Geom};

/// Tekst pliku: UTF-8 albo Windows-1250.
fn decode(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(s) => s.trim_start_matches('\u{feff}').to_string(),
        Err(_) => bytes
            .iter()
            .map(|&b| pikieta_core::cp1250::decode(b))
            .collect(),
    }
}

/// Czy rozszerzenie pliku jest obsługiwane przez [`convert`].
pub fn supported(name: &str) -> bool {
    let e = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(e.as_str(), "geojson" | "json" | "kml" | "gpx" | "csv")
}

/// Zamienia plik (po rozszerzeniu nazwy) na GML w układzie `epsg` projektu. Zwraca GML i
/// podsumowanie po polsku. Układ źródła: WGS 84 (GeoJSON, KML, GPX), pole `crs` GeoJSON albo
/// układ projektu (CSV z WKT).
pub fn convert(name: &str, bytes: &[u8], epsg: u32) -> Result<(String, String), String> {
    let text = decode(bytes);
    let stem = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let class = stem.rsplit_once('.').map_or(stem, |(s, _)| s);
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let (mut features, from) = match ext.as_str() {
        "geojson" | "json" => geojson::read(&text, class)?,
        "kml" => (kml::read_kml(&text, class)?, 4326),
        "gpx" => (kml::read_gpx(&text)?, 4326),
        "csv" => {
            // CSV nie zapisuje układu: rozpoznanie po współrzędnych, inaczej układ projektu.
            let f = csv::read(&text, class)?;
            let guess = f
                .iter()
                .find_map(|x| x.geom.as_ref())
                .and_then(|g| g.vertices().first().copied())
                .and_then(|p| pikieta_crs::guess_epsg(p[0], p[1]));
            (f, guess.unwrap_or(epsg))
        }
        _ => return Err(format!("Nieobsługiwany format pliku {name}.")),
    };
    model::reproject(&mut features, from, epsg)?;
    let summary = format!(
        "{}; {}",
        model::summary(&features),
        if from == epsg {
            format!("układ EPSG:{epsg}")
        } else {
            format!("przeliczono z EPSG:{from} do EPSG:{epsg}")
        }
    );
    Ok((model::to_gml(&features, epsg, "w"), summary))
}

/// Warstwa GeoPackage jako GML w układzie `epsg` projektu (najwyżej `limit` obiektów; `bbox` w
/// układzie warstwy). Zwraca GML, podsumowanie i czy przycięto do limitu.
#[cfg(feature = "gpkg")]
pub fn convert_gpkg(
    path: &str,
    table: &str,
    bbox: Option<[f64; 4]>,
    epsg: u32,
    limit: usize,
) -> Result<(String, String, bool), String> {
    let layer = gpkg::layers(path)?
        .into_iter()
        .find(|l| l.table == table)
        .ok_or_else(|| format!("W pliku nie ma warstwy {table}."))?;
    let (mut features, truncated) = gpkg::read(path, &layer, bbox, limit)?;
    let from = if layer.epsg == 0 { epsg } else { layer.epsg };
    model::reproject(&mut features, from, epsg)?;
    let summary = format!(
        "{}{}; {}",
        model::summary(&features),
        if truncated {
            format!(" (pierwsze {limit}, zawęź obszar)")
        } else {
            String::new()
        },
        if from == epsg {
            format!("układ EPSG:{epsg}")
        } else {
            format!("przeliczono z EPSG:{from} do EPSG:{epsg}")
        }
    );
    Ok((model::to_gml(&features, epsg, "w"), summary, truncated))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn geojson_to_gml_reads_back_in_project_crs() {
        let gj = r#"{"type":"FeatureCollection","features":[{"type":"Feature","properties":{"nazwa":"PKiN"},"geometry":{"type":"Point","coordinates":[21.00654,52.23181]}}]}"#;
        let (gml, summary) = convert("obiekty.geojson", gj.as_bytes(), 2180).unwrap();
        assert!(
            summary.contains("przeliczono z EPSG:4326 do EPSG:2180"),
            "{summary}"
        );
        let doc = pikieta_gml::GmlDocument::parse(&gml).unwrap();
        assert_eq!(doc.features.len(), 1);
        assert_eq!(doc.features[0].label, "PKiN");
        // PKiN w PL-1992: ok. X 487 000, Y 637 000.
        let v = doc.features[0].geometry.as_ref().unwrap().vertices()[0];
        assert!(
            (v[0] - 487_000.0).abs() < 500.0 && (v[1] - 637_000.0).abs() < 500.0,
            "{v:?}"
        );
    }
}
