//! Połączenie z PostGIS: lista tabel i kopia tabeli do GeoPackage (`pikieta-gdal`). Hasło zostaje po stronie
//! Rusta: do interfejsu nie wraca, a zapamiętane trafia do systemowego magazynu haseł.

use pikieta_gdal::Gdal;
use pikieta_gdal::postgis::{Connection, Part, Table};
use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::Ordering;
use tauri::State;

use crate::engine::{Layers, Progress};

/// Hasła podane w tym uruchomieniu programu.
#[derive(Default)]
pub struct Passwords(Mutex<HashMap<String, String>>);

fn key(c: &Connection) -> String {
    format!("{}@{}:{}/{}", c.user, c.host, c.port, c.database)
}

/// Systemowy magazyn haseł: Menedżer poświadczeń (Windows), Secret Service (Linux), pęk kluczy (macOS).
#[cfg(not(target_os = "android"))]
mod store {
    use keyring::{Entry, Error};

    fn entry(key: &str) -> Result<Entry, String> {
        Entry::new("Pikieta PostGIS", key).map_err(|e| e.to_string())
    }
    pub fn read(key: &str) -> Option<String> {
        entry(key).ok()?.get_password().ok()
    }
    pub fn write(key: &str, password: &str) -> Result<(), String> {
        entry(key)?
            .set_password(password)
            .map_err(|e| e.to_string())
    }
    pub fn remove(key: &str) -> Result<(), String> {
        match entry(key)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}
#[cfg(target_os = "android")]
mod store {
    pub fn read(_: &str) -> Option<String> {
        None
    }
    pub fn write(_: &str, _: &str) -> Result<(), String> {
        Err("brak magazynu haseł".into())
    }
    pub fn remove(_: &str) -> Result<(), String> {
        Ok(())
    }
}

impl Passwords {
    fn get(&self, key: &str) -> Option<String> {
        self.0.lock().ok()?.get(key).cloned()
    }
    fn set(&self, key: &str, password: Option<String>) {
        if let Ok(mut m) = self.0.lock() {
            match password {
                Some(p) => m.insert(key.into(), p),
                None => m.remove(key),
            };
        }
    }
}

fn gdal() -> Result<Gdal, String> {
    let g = pikieta_gdal::find().ok_or("Nie znaleziono GDAL w systemie.")?;
    if g.has_postgres() {
        Ok(g)
    } else {
        Err("GDAL w systemie nie obsługuje PostgreSQL. Zainstaluj QGIS albo GDAL ze sterownikiem PostgreSQL.".into())
    }
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

#[derive(serde::Serialize)]
pub struct Found {
    tables: Vec<Table>,
    /// Hasło jest w systemowym magazynie.
    saved: bool,
    /// Dlaczego nie udało się go tam zapisać.
    problem: Option<String>,
}

/// Tabele z geometrią. `password` puste: hasło z tego uruchomienia albo z magazynu. Po udanym połączeniu
/// `remember` zapisuje hasło w magazynie, a jego brak przy podanym haśle usuwa poprzednie.
#[tauri::command]
pub async fn postgis_tables(
    connection: Connection,
    password: String,
    remember: bool,
    passwords: State<'_, Passwords>,
) -> Result<Found, String> {
    let k = key(&connection);
    let known = passwords.get(&k);
    let id = k.clone();
    let (found, used) = blocking(move || {
        let typed = !password.is_empty();
        let used = if typed {
            password
        } else {
            known.or_else(|| store::read(&id)).unwrap_or_default()
        };
        let tables = gdal()?.postgis_tables(&connection, &used)?;
        let mut problem = None;
        if remember && !used.is_empty() {
            problem = store::write(&id, &used).err();
        } else if typed {
            let _ = store::remove(&id);
        }
        let saved = store::read(&id).is_some();
        Ok((
            Found {
                tables,
                saved,
                problem,
            },
            used,
        ))
    })
    .await?;
    passwords.set(&k, Some(used));
    Ok(found)
}

/// Kopia tabeli w pliku GeoPackage pod wskazaną ścieżką; zwraca ostrzeżenia.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn postgis_copy(
    connection: Connection,
    table: Table,
    part: Part,
    out: String,
    job: u32,
    progress: Progress,
    passwords: State<'_, Passwords>,
    state: State<'_, Layers>,
) -> Result<Vec<String>, String> {
    let k = key(&connection);
    let known = passwords.get(&k);
    state
        .run(job, progress, move |_, j| {
            let password = known.or_else(|| store::read(&k)).unwrap_or_default();
            gdal()?.postgis_copy(
                &connection,
                &password,
                &table,
                &part,
                &out,
                j.progress,
                &|| j.cancelled.load(Ordering::Relaxed),
            )
        })
        .await
}

/// Zapomina hasło połączenia.
#[tauri::command]
pub async fn postgis_forget(
    connection: Connection,
    passwords: State<'_, Passwords>,
) -> Result<(), String> {
    let k = key(&connection);
    passwords.set(&k, None);
    blocking(move || store::remove(&k)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passwords_are_kept_per_connection() {
        let c = |database: &str| {
            key(&Connection {
                host: "h".into(),
                port: 5432,
                database: database.into(),
                user: "u".into(),
                ssl: "prefer".into(),
            })
        };
        let p = Passwords::default();
        p.set(&c("a"), Some("x".into()));
        assert_eq!(p.get(&c("a")).as_deref(), Some("x"));
        assert_eq!(p.get(&c("b")), None);
        p.set(&c("a"), None);
        assert_eq!(p.get(&c("a")), None);
    }
}
