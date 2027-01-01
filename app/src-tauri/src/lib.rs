mod download;
mod engine;
mod lidar;
mod logins;
mod postgis;
mod raster;
mod receiver;
mod secrets;

/// Kolor przewodni wybrany w ustawieniach Windows (`#rrggbb`); w innych systemach brak.
#[tauri::command]
fn system_accent() -> Option<String> {
    #[cfg(windows)]
    {
        // Rejestr trzyma go w kolejności bajtów R, G, B, A.
        let [r, g, b, _] = windows_registry::CURRENT_USER
            .open("Software\\Microsoft\\Windows\\DWM")
            .and_then(|k| k.get_u32("AccentColor"))
            .ok()?
            .to_le_bytes();
        Some(format!("#{r:02x}{g:02x}{b:02x}"))
    }
    #[cfg(not(windows))]
    None
}

#[derive(serde::Serialize)]
struct Startup {
    name: String,
    text: String,
}

/// Projekt z wiersza poleceń: system podaje tak plik otwarty dwuklikiem. Tylko pierwsze pytanie dostaje
/// odpowiedź, żeby przeładowanie okna nie zastąpiło projektu, nad którym trwa praca.
#[tauri::command]
fn startup_project() -> Result<Option<Startup>, String> {
    static ASKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if ASKED.swap(true, std::sync::atomic::Ordering::Relaxed) {
        return Ok(None);
    }
    let Some(path) = std::env::args_os().nth(1).map(std::path::PathBuf::from) else {
        return Ok(None);
    };
    if path
        .extension()
        .is_none_or(|e| !e.eq_ignore_ascii_case("pikieta"))
    {
        return Ok(None);
    }
    let text =
        std::fs::read_to_string(&path).map_err(|e| format!("Nie można odczytać pliku: {e}"))?;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(Some(Startup { name, text }))
}

/// Które ze wskazanych plików są na dysku (dane projektu QGIS).
#[tauri::command(async)]
fn files_exist(paths: Vec<String>) -> Vec<bool> {
    paths
        .iter()
        .map(|p| std::path::Path::new(p).is_file())
        .collect()
}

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
        .manage(postgis::Passwords::default())
        .manage(receiver::Receiver::default())
        .invoke_handler(tauri::generate_handler![
            system_accent,
            engine::engine_open,
            engine::engine_open_bytes,
            engine::engine_list,
            engine::is_citygml,
            engine::engine_call,
            engine::engine_cancel,
            engine::engine_close,
            engine::engine_stamp,
            engine::grid_open,
            engine::grid_call,
            engine::engine_tool,
            engine::correction_set,
            engine::gdal_info,
            engine::gdal_convert,
            postgis::postgis_tables,
            postgis::postgis_copy,
            postgis::postgis_forget,
            postgis::postgis_source,
            postgis::postgis_changes,
            postgis::postgis_create,
            engine::grid_close,
            engine::sparse_new,
            engine::sparse_missing,
            engine::sparse_insert,
            engine::sparse_close,
            download::download_file,
            download::gpkg_part,
            download::gpkg_convert,
            lidar::laz_cut,
            raster::raster_read,
            logins::login_read,
            logins::login_write,
            logins::login_forget,
            receiver::receiver_ports,
            receiver::receiver_open,
            receiver::receiver_close,
            receiver::ntrip_sources,
            receiver::ntrip_start,
            receiver::ntrip_stop,
            receiver::ntrip_forget,
            startup_project,
            files_exist,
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
