//! Formaty wymiany warstw. Odczyt zamienia plik na GML 3.2 w układzie projektu (warstwa Pikiety),
//! zapis robi z warstwy plik w wybranym formacie.
//!
//! Odczyt: GeoJSON, KML (KMZ rozpakowuje wywołujący), GPX, CSV z kolumną WKT.

mod codec;
pub mod csv;
pub mod export;
mod fb;
pub mod fgb;
pub mod from_gml;
pub mod geojson;
#[cfg(feature = "gpkg")]
pub mod gpkg;
pub mod kml;
pub mod model;
pub mod parquet;
pub mod quality;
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
    matches!(
        e.as_str(),
        "geojson" | "json" | "kml" | "gpx" | "csv" | "fgb" | "parquet" | "geoparquet"
    )
}

/// Zamienia plik (po rozszerzeniu nazwy) na GML w układzie `epsg` projektu. Zwraca GML i
/// podsumowanie po polsku. Układ źródła: WGS 84 (GeoJSON, KML, GPX), pole `crs` GeoJSON albo
/// układ projektu (CSV z WKT).
pub fn convert(name: &str, bytes: &[u8], epsg: u32) -> Result<(String, String), String> {
    let stem = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let class = stem.rsplit_once('.').map_or(stem, |(s, _)| s);
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    // Formaty binarne: bez dekodowania tekstu.
    let binary = match ext.as_str() {
        "fgb" => Some(fgb::read(bytes, class)?),
        "parquet" | "geoparquet" => Some(parquet::read(bytes, class)?),
        _ => None,
    };
    let text = if binary.is_some() {
        String::new()
    } else {
        decode(bytes)
    };
    let (mut features, from) = match ext.as_str() {
        _ if binary.is_some() => {
            let (f, from) = binary.unwrap_or_default();
            // Bez układu w pliku: rozpoznanie po współrzędnych, inaczej układ projektu.
            let from = if from != 0 {
                from
            } else {
                f.iter()
                    .find_map(|x| x.geom.as_ref())
                    .and_then(|g| g.vertices().first().copied())
                    .and_then(|p| pikieta_crs::guess_epsg(p[0], p[1]))
                    .unwrap_or(epsg)
            };
            (f, from)
        }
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

/// Formaty eksportu warstwy: (kod, opis, rozszerzenie pliku).
pub const EXPORT_FORMATS: &[(&str, &str, &str)] = &[
    ("geojson", "GeoJSON (WGS 84)", "geojson"),
    ("kml", "KML (Google Earth, WGS 84)", "kml"),
    ("gpx", "GPX (odbiorniki GNSS, WGS 84)", "gpx"),
    ("csv", "CSV z geometrią WKT", "csv"),
    ("shp", "Shapefile (ZIP)", "zip"),
    ("fgb", "FlatGeobuf", "fgb"),
    ("parquet", "GeoParquet", "parquet"),
    // Tylko z SQLite (aplikacja desktopowa i wiersz poleceń).
    ("gpkg", "GeoPackage", "gpkg"),
];

/// Warstwa GML jako plik w formacie `format` (patrz [`EXPORT_FORMATS`]); `epsg` to układ projektu
/// dla CSV i Shapefile, GeoJSON, KML i GPX są zawsze w WGS 84. Klasy z `hidden` są pomijane.
pub fn export_layer(
    doc: &pikieta_gml::GmlDocument,
    format: &str,
    epsg: u32,
    hidden: &[String],
    name: &str,
) -> Result<Vec<u8>, String> {
    let wgs = matches!(format, "geojson" | "kml" | "gpx");
    let (features, labels) = from_gml::features(doc, if wgs { 4326 } else { epsg }, hidden)?;
    if features.is_empty() {
        return Err("Warstwa nie ma obiektów do zapisu (sprawdź ukryte klasy).".into());
    }
    Ok(match format {
        "geojson" => export::geojson(&features).into_bytes(),
        "kml" => export::kml(&features, &labels, name).into_bytes(),
        "gpx" => export::gpx(&features, &labels).into_bytes(),
        "csv" => export::csv(&features).into_bytes(),
        "shp" => export::shapefile_zip(&features, epsg, &model::element_name(name)),
        "fgb" => fgb::write(&features, epsg, name),
        "parquet" => parquet::write(&features, epsg, name),
        #[cfg(feature = "gpkg")]
        "gpkg" => gpkg::write(&features, epsg, &model::element_name(name))?,
        other => return Err(format!("Nieznany format eksportu {other}.")),
    })
}

/// Kontrola jakości wieloboków warstwy (patrz [`quality::check`]) w układzie płaskim `epsg`, jako JSON
/// z numerami obiektów dokumentu.
pub fn quality_layer(
    doc: &pikieta_gml::GmlDocument,
    epsg: u32,
    hidden: &[String],
    tolerance: f64,
) -> Result<String, String> {
    let (features, _, index) = from_gml::features_indexed(doc, epsg, hidden)?;
    let opt = quality::Options {
        tolerance: if tolerance > 0.0 { tolerance } else { 0.01 },
        ..Default::default()
    };
    Ok(quality::report_json(
        &quality::check(&features, opt),
        &index,
    ))
}

/// Numery obiektów dokumentu stykających się z obiektami `selected` (numery dokumentu).
pub fn neighbours_layer(
    doc: &pikieta_gml::GmlDocument,
    epsg: u32,
    selected: &[usize],
    tolerance: f64,
) -> Result<Vec<usize>, String> {
    let (features, _, index) = from_gml::features_indexed(doc, epsg, &[])?;
    let sel: Vec<usize> = selected
        .iter()
        .filter_map(|s| index.iter().position(|i| i == s))
        .collect();
    Ok(quality::neighbours(&features, &sel, tolerance.max(1e-6))
        .into_iter()
        .map(|k| index[k])
        .collect())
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
