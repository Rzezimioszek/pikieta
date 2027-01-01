//! Hasła do usług sieciowych w systemowym magazynie haseł. Klucz to `użytkownik@serwer`.

use crate::secrets;

const STORE: &str = "Pikieta uslugi";

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn login_read(key: String) -> Result<Option<String>, String> {
    blocking(move || secrets::read(STORE, &key)).await
}

#[tauri::command]
pub async fn login_write(key: String, password: String) -> Result<(), String> {
    blocking(move || secrets::write(STORE, &key, &password)).await?
}

#[tauri::command]
pub async fn login_forget(key: String) -> Result<(), String> {
    blocking(move || secrets::remove(STORE, &key)).await?
}
