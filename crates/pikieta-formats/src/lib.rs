//! Wspólne części formatów: model obiektów, zapis warstw GML do formatów wymiany, GeoParquet, WKB i
//! kontrola jakości. Pliki innych formatów czyta `pikieta-data`.

mod codec;
pub mod csv;
pub mod export;
mod fb;
pub mod fgb;
pub mod from_gml;
pub mod geojson;
pub mod model;
mod order;
pub mod parquet;
pub mod quality;
pub mod wkb;

pub use model::{Feature, Geom};
pub use order::compare_text;

/// Rozpakowuje dane „deflate” (ZIP).
pub fn inflate(data: &[u8]) -> Option<Vec<u8>> {
    miniz_oxide::inflate::decompress_to_vec(data).ok()
}

/// GeoJSON z usługi (GUGiK, WFS, OGC API) jako GML w układzie `epsg` projektu, z podsumowaniem po polsku.
/// Pliki czyta `pikieta-data`; wyniki usług staną się zwykłymi warstwami w etapie 3.
pub fn geojson_to_gml(name: &str, text: &str, epsg: u32) -> Result<(String, String), String> {
    let stem = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let class = stem.rsplit_once('.').map_or(stem, |(s, _)| s);
    let (mut features, from) = geojson::read(text, class)?;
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

/// Formaty eksportu warstwy: (kod, opis, rozszerzenie pliku).
pub const EXPORT_FORMATS: &[(&str, &str, &str)] = &[
    ("geojson", "GeoJSON (WGS 84)", "geojson"),
    ("kml", "KML (Google Earth, WGS 84)", "kml"),
    ("gpx", "GPX (odbiorniki GNSS, WGS 84)", "gpx"),
    ("csv", "CSV z geometrią WKT", "csv"),
    ("shp", "Shapefile (ZIP)", "zip"),
    ("fgb", "FlatGeobuf", "fgb"),
    ("parquet", "GeoParquet", "parquet"),
    // Zapisuje `pikieta-data`.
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
        other => return Err(format!("Nieznany format eksportu {other}.")),
    })
}

/// Kontrola jakości wieloboków (patrz [`quality::check`]) w układzie płaskim, jako JSON z numerami z `index`.
pub fn quality_features(features: &[Feature], index: &[usize], tolerance: f64) -> String {
    let opt = quality::Options {
        tolerance: if tolerance > 0.0 { tolerance } else { 0.01 },
        ..Default::default()
    };
    quality::report_json(&quality::check(features, opt), index)
}

/// Kontrola jakości warstwy GML w układzie `epsg`.
pub fn quality_layer(
    doc: &pikieta_gml::GmlDocument,
    epsg: u32,
    hidden: &[String],
    tolerance: f64,
) -> Result<String, String> {
    let (features, _, index) = from_gml::features_indexed(doc, epsg, hidden)?;
    Ok(quality_features(&features, &index, tolerance))
}

/// Numery (z `index`) obiektów stykających się z obiektami `selected`.
pub fn neighbours_features(
    features: &[Feature],
    index: &[usize],
    selected: &[usize],
    tolerance: f64,
) -> Vec<usize> {
    let sel: Vec<usize> = selected
        .iter()
        .filter_map(|s| index.iter().position(|i| i == s))
        .collect();
    quality::neighbours(features, &sel, tolerance.max(1e-6))
        .into_iter()
        .map(|k| index[k])
        .collect()
}

/// Numery obiektów warstwy GML stykających się z obiektami `selected`.
pub fn neighbours_layer(
    doc: &pikieta_gml::GmlDocument,
    epsg: u32,
    selected: &[usize],
    tolerance: f64,
) -> Result<Vec<usize>, String> {
    let (features, _, index) = from_gml::features_indexed(doc, epsg, &[])?;
    Ok(neighbours_features(&features, &index, selected, tolerance))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn geojson_to_gml_reads_back_in_project_crs() {
        let gj = r#"{"type":"FeatureCollection","features":[{"type":"Feature","properties":{"nazwa":"PKiN"},"geometry":{"type":"Point","coordinates":[21.00654,52.23181]}}]}"#;
        let (gml, summary) = geojson_to_gml("obiekty.geojson", gj, 2180).unwrap();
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
