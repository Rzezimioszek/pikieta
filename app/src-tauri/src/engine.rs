//! Silnik warstw w aplikacji na komputer: pliki czyta i zapisuje Rust, do interfejsu trafiają tylko widoki.
//! Polecenia są w `pikieta-engine`; tu jest przekazanie ich do puli wątków, postęp i przerywanie.

use pikieta_engine::{Engine, Job, Reply};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::State;
use tauri::ipc::{Channel, Response};

/// Postęp: wykonane, wszystkie (0: nieznane), nazwa etapu.
pub type Progress = Channel<(u64, u64, String)>;

#[derive(Default)]
pub struct Layers {
    engine: Arc<Engine>,
    /// Trwające zadania, które można przerwać.
    jobs: Arc<Mutex<HashMap<u32, Arc<AtomicBool>>>>,
}

impl Layers {
    /// Wykonuje pracę w puli wątków. Komendy bez `async` Tauri wykonuje w wątku głównym okna.
    pub async fn run<T: Send + 'static>(
        &self,
        job: u32,
        progress: Progress,
        work: impl FnOnce(&Engine, &Job) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let stop = Arc::new(AtomicBool::new(false));
        self.jobs
            .lock()
            .map_err(|_| "blokada zadań")?
            .insert(job, stop.clone());
        let (engine, jobs) = (self.engine.clone(), self.jobs.clone());
        tauri::async_runtime::spawn_blocking(move || {
            let result = work(
                &engine,
                &Job {
                    progress: &|done, total, stage| {
                        // Zamknięte okno nie jest powodem do przerwania zapisu.
                        let _ = progress.send((done, total, stage.to_string()));
                    },
                    cancelled: &stop,
                },
            );
            if let Ok(mut j) = jobs.lock() {
                j.remove(&job);
            }
            result
        })
        .await
        .map_err(|e| e.to_string())?
    }
}

fn response(r: Reply) -> Response {
    match r {
        Reply::Json(s) => Response::new(s),
        Reply::Bytes(b) => Response::new(b),
    }
}

/// Komendy czytają i zapisują tylko pliki warstw wskazane w oknie wyboru.
pub fn check_ext(path: &str, allowed: &[&str]) -> Result<(), String> {
    let ext = std::path::Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    if allowed.contains(&ext.as_str()) {
        Ok(())
    } else {
        Err(format!("Nieobsługiwany rodzaj pliku .{ext}."))
    }
}

fn readable(path: &str) -> Result<(), String> {
    check_ext(path, &["gml", "xml"]).or_else(|_| check_ext(path, pikieta_data::read::EXTENSIONS))
}

#[derive(serde::Serialize)]
pub struct Opened {
    id: String,
    /// Rozmiar pliku w bajtach i data zmiany (ms od 1970): odcisk źródła dla zmian w warstwie.
    size: u64,
    mtime: Option<f64>,
}

fn stamp(path: &str) -> (u64, Option<f64>) {
    let Ok(m) = std::fs::metadata(path) else {
        return (0, None);
    };
    let mtime = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as f64);
    (m.len(), mtime)
}

#[tauri::command]
pub async fn engine_open(
    path: String,
    options: Value,
    job: u32,
    progress: Progress,
    state: State<'_, Layers>,
) -> Result<Opened, String> {
    readable(&path)?;
    state
        .run(job, progress, move |e, j| {
            // Odcisk sprzed odczytu: zmiana w jego trakcie zostanie zauważona przy następnym otwarciu.
            let (size, mtime) = stamp(&path);
            let id = e.open_path(&path, &options, j)?;
            Ok(Opened { id, size, mtime })
        })
        .await
}

/// Otwiera treść spoza dysku (archiwum ZIP, plik projektu, odpowiedź usługi): bajty plików jeden za drugim,
/// a w nagłówku `meta` ich nazwy, rozmiary i opcje (JSON zapisany jak w adresie, bo nagłówek to ASCII).
#[tauri::command]
pub async fn engine_open_bytes(
    request: tauri::ipc::Request<'_>,
    state: State<'_, Layers>,
) -> Result<String, String> {
    let bad = || "Błędne żądanie otwarcia warstwy.".to_string();
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err(bad());
    };
    let meta = request.headers().get("meta").ok_or_else(bad)?;
    let meta = percent_decode(meta.as_bytes()).ok_or_else(bad)?;
    let meta: Value = serde_json::from_str(&meta).map_err(|e| e.to_string())?;
    let mut rest = body.as_slice();
    let mut files = Vec::new();
    for f in meta["files"].as_array().ok_or_else(bad)? {
        let (name, size) = (
            f[0].as_str().ok_or_else(bad)?,
            f[1].as_u64().ok_or_else(bad)?,
        );
        let (head, tail) = rest.split_at_checked(size as usize).ok_or_else(bad)?;
        files.push((name.to_string(), head.to_vec()));
        rest = tail;
    }
    let options = meta["options"].clone();
    let engine = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || engine.open_files(files, &options, &Job::NONE))
        .await
        .map_err(|e| e.to_string())?
}

/// Odwrotność `encodeURIComponent`.
pub fn percent_decode(s: &[u8]) -> Option<String> {
    let mut out = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i] == b'%' {
            let hex = std::str::from_utf8(s.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(s[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Warstwy pliku do wyboru (GeoPackage), JSON.
#[tauri::command]
pub async fn engine_list(path: String) -> Result<Response, String> {
    readable(&path)?;
    tauri::async_runtime::spawn_blocking(move || {
        Engine::list(&pikieta_data::Input::Path(path)).map(Response::new)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Czy plik GML to CityGML (interfejs pokazuje go jak warstwę z tabelą).
#[tauri::command]
pub fn is_citygml(path: String) -> Result<bool, String> {
    use std::io::Read;
    readable(&path)?;
    let mut head = Vec::new();
    std::fs::File::open(&path)
        .and_then(|f| f.take(8192).read_to_end(&mut head))
        .map_err(|e| format!("Nie można odczytać pliku: {e}"))?;
    Ok(pikieta_data::solid::is_citygml(&head))
}

/// Polecenie silnika: odpowiedzią jest JSON albo bajty, zależnie od polecenia.
#[tauri::command]
pub async fn engine_call(
    id: String,
    op: String,
    args: Value,
    job: u32,
    progress: Progress,
    state: State<'_, Layers>,
) -> Result<Response, String> {
    if let Some(path) = args["path"].as_str() {
        check_ext(path, &["gml", "xml"])?;
    }
    state
        .run(job, progress, move |e, j| {
            e.call(&id, &op, &args, j).map(response)
        })
        .await
}

#[tauri::command]
pub fn engine_cancel(job: u32, state: State<'_, Layers>) {
    if let Some(stop) = state.jobs.lock().ok().and_then(|j| j.get(&job).cloned()) {
        stop.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
pub fn engine_close(id: String, state: State<'_, Layers>) {
    // Zwolnienie dużego dokumentu (setki MB) poza wątkiem głównym okna.
    let engine = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || engine.close(&id));
}

// --- Rastry i chmury punktów ---

/// Rozszerzenia czytane przez `pikieta-grid`.
const GRID_EXT: &[&str] = &[
    "tif", "tiff", "asc", "las", "laz", "e57", "ply", "obj", "gltf", "glb", "zip", "evr",
    "mbtiles", "pmtiles",
];

/// Otwiera raster albo chmurę z dysku (`path`) lub plik dostarczany kawałkami (`key` i `name`).
#[tauri::command]
pub async fn grid_open(
    path: Option<String>,
    key: Option<String>,
    name: Option<String>,
    options: Value,
    state: State<'_, Layers>,
) -> Result<String, String> {
    if let Some(p) = &path {
        check_ext(p, GRID_EXT)?;
    }
    blocking(&state, move |e| match (path, key) {
        (Some(p), _) => e.open_grid_path(&p, &options),
        (_, Some(k)) => e.open_grid_sparse(&k, name.as_deref().unwrap_or(""), &options),
        _ => Err("Błędne żądanie otwarcia warstwy.".into()),
    })
    .await
}

/// Polecenie na jednym rastrze (`ids` z jednym elementem) albo na kilku naraz.
#[tauri::command]
pub async fn grid_call(
    ids: Vec<String>,
    op: String,
    args: Value,
    many: bool,
    state: State<'_, Layers>,
) -> Result<Response, String> {
    if let Some(out) = args["out"].as_str() {
        check_ext(out, &["tif", "tiff", "evr", "laz", "mbtiles"])?;
    }
    blocking(&state, move |e| {
        if many {
            e.call_grids(&ids, &op, &args)
        } else {
            e.call_grid(ids.first().map_or("", String::as_str), &op, &args)
        }
        .map(response)
    })
    .await
}

/// Narzędzie analizy: warstwy i rastry wskazane numerami otwartych dokumentów.
#[tauri::command]
pub async fn engine_tool(
    name: String,
    args: Value,
    job: u32,
    progress: Progress,
    state: State<'_, Layers>,
) -> Result<Response, String> {
    if let Some(out) = args["out"].as_str() {
        check_ext(out, &["tif", "tiff"])?;
    }
    state
        .run(job, progress, move |e, j| {
            e.tool(&name, &args, Vec::new(), j).map(response)
        })
        .await
}

#[tauri::command]
pub fn grid_close(id: String, state: State<'_, Layers>) {
    engine_close(id, state);
}

#[tauri::command]
pub fn sparse_new(len: u64, state: State<'_, Layers>) -> Result<String, String> {
    state.engine.sparse_new(len)
}

#[tauri::command]
pub fn sparse_missing(key: String, state: State<'_, Layers>) -> Result<Vec<(u64, u64)>, String> {
    state.engine.sparse_missing(&key)
}

/// Bajty zakresu; `key` i `offset` w nagłówkach.
#[tauri::command]
pub fn sparse_insert(
    request: tauri::ipc::Request<'_>,
    state: State<'_, Layers>,
) -> Result<(), String> {
    let head = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok());
    let (Some(key), Some(offset), tauri::ipc::InvokeBody::Raw(body)) = (
        head("key"),
        head("offset").and_then(|v| v.parse().ok()),
        request.body(),
    ) else {
        return Err("Błędne żądanie otwarcia warstwy.".into());
    };
    state.engine.sparse_insert(key, offset, body)
}

#[tauri::command]
pub fn sparse_close(key: String, state: State<'_, Layers>) {
    state.engine.sparse_close(&key);
}

/// Siatka korekt układu 1965 z pliku użytkownika (bajty `PL_grid_001.bin`); puste żądanie ją wyłącza.
/// Nagłówek `etrf89` równy `1`: PL-2000 i PL-1992 w dawnym układzie odniesienia.
#[tauri::command]
pub async fn correction_set(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err("Błędne żądanie siatki korekt.".into());
    };
    let etrf89 = request
        .headers()
        .get("etrf89")
        .is_some_and(|v| v.as_bytes() == b"1");
    let body = body.clone();
    tauri::async_runtime::spawn_blocking(move || {
        pikieta_engine::set_correction((!body.is_empty()).then_some(body.as_slice()), etrf89)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// GDAL w systemie: wersja, katalog, sterownik PostgreSQL i rozszerzenia, które otwiera; `null`, gdy go nie ma.
#[tauri::command]
pub async fn gdal_info() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        pikieta_gdal::find().map_or(Value::Null, |g| {
            serde_json::json!({
                "version": g.version, "folder": g.folder().to_string_lossy(), "postgres": g.has_postgres(),
                "vector": pikieta_gdal::VECTOR, "raster": pikieta_gdal::RASTER
            })
        })
    })
    .await
    .map_err(|e| e.to_string())
}

/// Zamiana pliku przez GDAL na GeoPackage albo GeoTIFF pod wskazaną ścieżką; zwraca ostrzeżenia.
#[tauri::command]
pub async fn gdal_convert(
    path: String,
    out: String,
    job: u32,
    progress: Progress,
    state: State<'_, Layers>,
) -> Result<Vec<String>, String> {
    check_ext(&out, &["gpkg", "tif"])?;
    state
        .run(job, progress, move |_, j| {
            let g = pikieta_gdal::find().ok_or("Nie znaleziono GDAL w systemie.")?;
            g.convert(&path, &out, j.progress, &|| {
                j.cancelled.load(Ordering::Relaxed)
            })
        })
        .await
}

async fn blocking<T: Send + 'static>(
    state: &State<'_, Layers>,
    f: impl FnOnce(&Engine) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let engine = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || f(&engine))
        .await
        .map_err(|e| e.to_string())?
}

/// Odcisk pliku po zapisie w miejscu.
#[tauri::command]
pub fn engine_stamp(path: String) -> Result<(u64, Option<f64>), String> {
    readable(&path)?;
    Ok(stamp(&path))
}

#[cfg(test)]
mod tests {
    #[test]
    fn header_text_decodes() {
        let d = super::percent_decode(b"%7B%22%C5%82%22%3A1%7D-a_b");
        assert_eq!(d.as_deref(), Some("{\"ł\":1}-a_b"));
        assert_eq!(super::percent_decode(b"%2"), None);
    }
}
