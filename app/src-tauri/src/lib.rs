mod engine;
mod raster;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Okna otwierania i zapisu plików oraz zapis do ścieżek z tych okien.
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // Zapytania do usług sieciowych z Rusta: bez ograniczeń CORS przeglądarki.
        .plugin(tauri_plugin_http::init())
        // Otwieranie adresów portali w przeglądarce systemowej.
        .plugin(tauri_plugin_opener::init())
        .manage(engine::Layers::default())
        .invoke_handler(tauri::generate_handler![
            engine::engine_open,
            engine::engine_open_bytes,
            engine::engine_list,
            engine::engine_call,
            engine::engine_cancel,
            engine::engine_close,
            engine::engine_stamp,
            engine::grid_open,
            engine::grid_call,
            engine::engine_tool,
            engine::gdal_info,
            engine::gdal_convert,
            engine::grid_close,
            engine::sparse_new,
            engine::sparse_missing,
            engine::sparse_insert,
            engine::sparse_close,
            raster::raster_read,
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
