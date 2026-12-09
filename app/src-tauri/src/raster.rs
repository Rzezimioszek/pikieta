//! Odczyt plików rastrów wysokościowych wskazanych wcześniej przez użytkownika (także po ponownym
//! uruchomieniu, gdy ścieżki z okna wyboru nie ma już w zakresie wtyczki plików). Tylko rozszerzenia
//! rastrów; rdzeń (WASM) dekoduje bajty.

use tauri::ipc::Response;

const EXTENSIONS: [&str; 3] = ["tif", "tiff", "asc"];

#[tauri::command]
pub async fn raster_read(path: String) -> Result<Response, String> {
    let ext = std::path::Path::new(&path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!(
            "To nie jest plik rastra ({}).",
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
