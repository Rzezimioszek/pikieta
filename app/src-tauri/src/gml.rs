//! Natywna obsługa GML w aplikacji desktopowej: plik czyta i przetwarza Rust,
//! do interfejsu trafiają tylko widoki (indeks, bufor geometrii, tabele na żądanie).

use pikieta_gml::GmlDocument;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::State;
use tauri::ipc::Response;

/// Dokumenty w silniku. Każdy ma własną blokadę, więc przeliczanie jednej warstwy
/// nie wstrzymuje innych; mapa jest zablokowana tylko na czas wyjęcia dokumentu.
#[derive(Default)]
pub struct Docs {
    next: AtomicU64,
    docs: Mutex<HashMap<String, Arc<Mutex<GmlDocument>>>>,
}

impl Docs {
    fn get(&self, id: &str) -> Result<Arc<Mutex<GmlDocument>>, String> {
        let docs = self.docs.lock().map_err(|_| "blokada dokumentów")?;
        docs.get(id)
            .cloned()
            .ok_or_else(|| "dokument nie jest wczytany".into())
    }

    /// Wykonuje pracę na dokumencie w puli wątków roboczych. Komendy bez `async`
    /// Tauri wykonuje w wątku głównym okna, a przeliczenie dużej warstwy trwa ok. 1 s.
    async fn with<T: Send + 'static>(
        &self,
        id: &str,
        f: impl FnOnce(&mut GmlDocument) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let doc = self.get(id)?;
        tauri::async_runtime::spawn_blocking(move || {
            let mut doc = doc.lock().map_err(|_| "blokada dokumentu")?;
            f(&mut doc)
        })
        .await
        .map_err(|e| e.to_string())?
    }
}

#[derive(serde::Serialize)]
pub struct Opened {
    id: String,
    index: String,
    issues: String,
    /// Rozmiar pliku w bajtach i data zmiany (ms od 1970): odcisk źródła dla zmian atrybutów.
    size: u64,
    mtime: Option<f64>,
}

/// Komendy czytają i zapisują tylko pliki GML/XML wskazane w oknie wyboru.
fn check_ext(path: &str) -> Result<(), String> {
    let ext = std::path::Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase);
    match ext.as_deref() {
        Some("gml" | "xml") => Ok(()),
        _ => Err("Obsługiwane są tylko pliki .gml i .xml.".into()),
    }
}

/// Wczytuje plik GML z dysku w wątku roboczym (nie blokuje okna).
#[tauri::command]
pub async fn gml_open(path: String, state: State<'_, Docs>) -> Result<Opened, String> {
    check_ext(&path)?;
    let (doc, size, mtime) = tauri::async_runtime::spawn_blocking(move || {
        let bytes = std::fs::read(&path).map_err(|e| format!("Nie można odczytać pliku: {e}"))?;
        let size = bytes.len() as u64;
        let mtime = std::fs::metadata(&path)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as f64);
        // UTF-8 albo Windows-1250: ta sama reguła co w przeglądarce (rdzeń GML).
        GmlDocument::parse_bytes(&bytes)
            .map(|doc| (doc, size, mtime))
            .map_err(|e| format!("Błąd XML w {e}"))
    })
    .await
    .map_err(|e| e.to_string())??;
    let id = format!("n{}", state.next.fetch_add(1, Ordering::Relaxed));
    let opened = Opened {
        id: id.clone(),
        index: doc.index_json(),
        issues: doc.issues_json(),
        size,
        mtime,
    };
    state
        .docs
        .lock()
        .map_err(|_| "blokada dokumentów")?
        .insert(id, Arc::new(Mutex::new(doc)));
    Ok(opened)
}

/// Geometria jako bufor binarny (bez JSON).
#[tauri::command]
pub async fn gml_render(id: String, epsg: u32, state: State<'_, Docs>) -> Result<Response, String> {
    state
        .with(&id, move |d| {
            Ok(Response::new(d.render_buffer((epsg != 0).then_some(epsg))))
        })
        .await
}

#[tauri::command]
pub async fn gml_texts(id: String, epsg: u32, state: State<'_, Docs>) -> Result<String, String> {
    state
        .with(&id, move |d| Ok(d.texts_json((epsg != 0).then_some(epsg))))
        .await
}

#[tauri::command]
pub async fn gml_class_table(
    id: String,
    class_name: String,
    state: State<'_, Docs>,
) -> Result<String, String> {
    state
        .with(&id, move |d| Ok(d.class_table_json(&class_name)))
        .await
}

#[tauri::command]
pub async fn gml_properties(
    id: String,
    feature: usize,
    state: State<'_, Docs>,
) -> Result<String, String> {
    state
        .with(&id, move |d| Ok(d.properties_json(feature)))
        .await
}

/// Zmienia atrybut; zwraca nową etykietę obiektu.
#[tauri::command]
pub async fn gml_set(
    id: String,
    feature: usize,
    key: String,
    value: String,
    state: State<'_, Docs>,
) -> Result<String, String> {
    state
        .with(&id, move |d| {
            d.set_property(feature, &key, &value)?;
            Ok(d.features[feature].label.clone())
        })
        .await
}

/// Zapisuje dokument do pliku.
#[tauri::command]
pub async fn gml_save(id: String, path: String, state: State<'_, Docs>) -> Result<(), String> {
    check_ext(&path)?;
    state
        .with(&id, move |d| {
            std::fs::write(&path, d.to_xml()).map_err(|e| format!("Nie można zapisać pliku: {e}"))
        })
        .await
}

/// Tekst dokumentu (do pliku projektu).
#[tauri::command]
pub async fn gml_xml(id: String, state: State<'_, Docs>) -> Result<String, String> {
    state.with(&id, |d| Ok(d.to_xml())).await
}

/// Rysunek DXF warstwy (bajty w Windows-1250).
#[tauri::command]
pub async fn gml_dxf(
    id: String,
    epsg: u32,
    text_height: f64,
    hidden: Vec<String>,
    state: State<'_, Docs>,
) -> Result<Response, String> {
    state
        .with(&id, move |d| {
            Ok(Response::new(d.to_dxf(
                (epsg != 0).then_some(epsg),
                text_height,
                &hidden,
            )))
        })
        .await
}

/// Geometria obiektu jako GeoJSON w układzie `epsg` (0 = układ pliku).
#[tauri::command]
pub async fn gml_geometry(
    id: String,
    feature: usize,
    epsg: u32,
    state: State<'_, Docs>,
) -> Result<String, String> {
    state
        .with(&id, move |d| {
            d.geometry_geojson(feature, (epsg != 0).then_some(epsg))
        })
        .await
}

#[tauri::command]
pub async fn gml_set_geometry(
    id: String,
    feature: usize,
    geojson: String,
    epsg: u32,
    state: State<'_, Docs>,
) -> Result<(), String> {
    state
        .with(&id, move |d| {
            d.set_geometry_geojson(feature, &geojson, (epsg != 0).then_some(epsg))
        })
        .await
}

/// Usunięcie (`restore` = false), przywrócenie albo powielenie obiektu; zwraca numer obiektu.
#[tauri::command]
pub async fn gml_feature_op(
    id: String,
    feature: usize,
    op: String,
    state: State<'_, Docs>,
) -> Result<usize, String> {
    state
        .with(&id, move |d| match op.as_str() {
            "delete" => d.delete_feature(feature).map(|_| feature),
            "restore" => d.restore_feature(feature).map(|_| feature),
            "copy" => d.copy_feature(feature),
            other => Err(format!("nieznana operacja {other}")),
        })
        .await
}

/// Indeks obiektów (po edycji).
#[tauri::command]
pub async fn gml_index(id: String, state: State<'_, Docs>) -> Result<String, String> {
    state.with(&id, |d| Ok(d.index_json())).await
}

/// Warstwa w formacie wymiany (GeoJSON, KML, GPX, CSV, Shapefile w ZIP).
#[tauri::command]
pub async fn gml_export(
    id: String,
    format: String,
    epsg: u32,
    hidden: Vec<String>,
    name: String,
    state: State<'_, Docs>,
) -> Result<Response, String> {
    state
        .with(&id, move |d| {
            pikieta_formats::export_layer(d, &format, epsg, &hidden, &name).map(Response::new)
        })
        .await
}

/// Kontrola jakości wieloboków (działek), JSON.
#[tauri::command]
pub async fn gml_quality(
    id: String,
    epsg: u32,
    hidden: Vec<String>,
    tolerance: f64,
    state: State<'_, Docs>,
) -> Result<String, String> {
    state
        .with(&id, move |d| {
            pikieta_formats::quality_layer(d, epsg, &hidden, tolerance)
        })
        .await
}

/// Obiekty stykające się z zaznaczonymi.
#[tauri::command]
pub async fn gml_neighbours(
    id: String,
    epsg: u32,
    selected: Vec<usize>,
    tolerance: f64,
    state: State<'_, Docs>,
) -> Result<Vec<usize>, String> {
    state
        .with(&id, move |d| {
            pikieta_formats::neighbours_layer(d, epsg, &selected, tolerance)
        })
        .await
}

#[tauri::command]
pub fn gml_close(id: String, state: State<'_, Docs>) {
    let doc = state.docs.lock().ok().and_then(|mut docs| docs.remove(&id));
    // Zwolnienie dużego dokumentu (setki MB) poza wątkiem głównym okna.
    if let Some(doc) = doc {
        tauri::async_runtime::spawn_blocking(move || drop(doc));
    }
}
