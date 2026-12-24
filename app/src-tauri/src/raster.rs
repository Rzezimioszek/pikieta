//! Odczyt plików wskazanych przez użytkownika (rastry wysokościowe także po ponownym uruchomieniu,
//! gdy ścieżki z okna wyboru nie ma już w zakresie wtyczki plików, rysunki DXF i DWG, Shapefile z plikami
//! towarzyszącymi i archiwa ZIP). Tylko te
//! rozszerzenia; rdzeń (WASM) dekoduje bajty.

use tauri::ipc::Response;

const EXTENSIONS: [&str; 19] = [
    "tif",
    "tiff",
    "asc",
    "dxf",
    "dwg",
    "shp",
    "dbf",
    "prj",
    "cpg",
    "zip",
    "geojson",
    "json",
    "kml",
    "kmz",
    "gpx",
    "csv",
    "fgb",
    "parquet",
    "geoparquet",
];

#[tauri::command]
pub async fn raster_read(path: String) -> Result<Response, String> {
    let ext = std::path::Path::new(&path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!(
            "Nieobsługiwany rodzaj pliku (tylko {}).",
            EXTENSIONS.join(", ")
        ));
    }
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::read(&path).map_err(|e| format!("{path}: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
    .map(Response::new)
}
