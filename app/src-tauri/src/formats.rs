//! Formaty czytane tylko natywnie (GeoPackage przez SQLite): lista warstw i zamiana warstwy na
//! plik GML w katalogu podręcznym aplikacji, który dalej otwiera się jak każda warstwa GML.

use serde::Serialize;
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
pub struct Layer {
    table: String,
    geom_type: String,
    epsg: u32,
    count: i64,
    extent: Option<[f64; 4]>,
}

#[tauri::command]
pub async fn gpkg_layers(path: String) -> Result<Vec<Layer>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        pikieta_formats::gpkg::layers(&path).map(|v| {
            v.into_iter()
                .map(|l| Layer {
                    table: l.table,
                    geom_type: l.geom_type,
                    epsg: l.epsg,
                    count: l.count,
                    extent: l.extent,
                })
                .collect()
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct Converted {
    path: String,
    summary: String,
}

/// Najwięcej obiektów jednej warstwy (GML do ok. 1 GB).
const LIMIT: usize = 1_000_000;

/// Warstwa GeoPackage jako GML w układzie `epsg`; `bbox` w układzie warstwy.
#[tauri::command]
pub async fn gpkg_convert(
    app: AppHandle,
    path: String,
    table: String,
    bbox: Option<[f64; 4]>,
    epsg: u32,
) -> Result<Converted, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("warstwy");
    tauri::async_runtime::spawn_blocking(move || {
        let (gml, summary, _) = pikieta_formats::convert_gpkg(&path, &table, bbox, epsg, LIMIT)?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let stem = std::path::Path::new(&path)
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let out = dir.join(format!("{stem}_{table}_{stamp}.gml"));
        std::fs::write(&out, gml).map_err(|e| e.to_string())?;
        Ok(Converted {
            path: out.to_string_lossy().into_owned(),
            summary,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
