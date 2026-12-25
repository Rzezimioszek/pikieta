//! Połączenie z PostGIS: lista tabel, kopia tabeli do GeoPackage, zapis zmian i nowe tabele (`pikieta-gdal`). Hasło zostaje po stronie
//! Rusta: do interfejsu nie wraca, a zapamiętane trafia do systemowego magazynu haseł.

use pikieta_data::origin;
use pikieta_engine::{Job, Reply};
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
            let notes = gdal()?.postgis_copy(
                &connection,
                &password,
                &table,
                &part,
                &out,
                j.progress,
                &|| j.cancelled.load(Ordering::Relaxed),
            )?;
            // Plik wie, skąd jest i jaki był: z tego powstają zmiany do zapisu w bazie.
            let source =
                serde_json::json!({ "connection": connection, "table": table, "part": part });
            origin::remember(&out, &table.name, &source.to_string())?;
            Ok(notes)
        })
        .await
}

/// Skąd jest plik GeoPackage; `None`, gdy nie z bazy.
#[tauri::command]
pub async fn postgis_source(path: String) -> Result<Option<Source>, String> {
    if pikieta_gdal::extension(&path) != "gpkg" {
        return Ok(None);
    }
    blocking(move || source(&path)).await
}

#[derive(serde::Serialize, serde::Deserialize)]
pub struct Source {
    connection: Connection,
    table: Table,
    part: Part,
}

fn source(path: &str) -> Result<Option<Source>, String> {
    origin::source(path)?
        .map(|s| serde_json::from_str(&s).map_err(|e| e.to_string()))
        .transpose()
}

/// Ile obiektów zmieniło się od wczytania z bazy.
#[derive(serde::Serialize)]
pub struct Count {
    changed: usize,
    added: usize,
    removed: usize,
    /// Pola, których tabela w bazie nie ma.
    extra: Vec<String>,
}

/// Zmiany w kopii tabeli; z `save` zapisuje je w bazie, w jednej transakcji.
#[tauri::command]
pub async fn postgis_changes(
    path: String,
    save: bool,
    passwords: State<'_, Passwords>,
) -> Result<Count, String> {
    let from = blocking({
        let path = path.clone();
        move || source(&path)
    })
    .await?
    .ok_or("Ten plik nie jest kopią tabeli z bazy.")?;
    let k = key(&from.connection);
    let known = passwords.get(&k);
    blocking(move || {
        let d = origin::delta(&path, &from.table.name)?;
        if save {
            let password = known.or_else(|| store::read(&k)).unwrap_or_default();
            gdal()?.postgis_save(&from.connection, &password, &from.table, &d)?;
        }
        Ok(Count {
            changed: d.changed.len(),
            added: d.added.len(),
            removed: d.removed.len(),
            extra: d.extra,
        })
    })
    .await
}

/// Nowa tabela w bazie z otwartej warstwy, w układzie `epsg`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn postgis_create(
    connection: Connection,
    id: String,
    epsg: u32,
    schema: String,
    name: String,
    job: u32,
    progress: Progress,
    passwords: State<'_, Passwords>,
    state: State<'_, Layers>,
) -> Result<Vec<String>, String> {
    let k = key(&connection);
    let known = passwords.get(&k);
    state
        .run(job, progress, move |e, j| {
            let password = known.or_else(|| store::read(&k)).unwrap_or_default();
            let g = gdal()?;
            let args = serde_json::json!({ "format": "gpkg", "epsg": epsg, "hidden": [], "name": "warstwa" });
            let Reply::Bytes(b) = e.call(&id, "export", &args, &Job::NONE)? else {
                return Err("Warstwy nie udało się zapisać do pliku tymczasowego.".into());
            };
            // Przed treścią pliku stoi długość i lista uwag.
            let n = b.first_chunk::<4>().map_or(0, |n| u32::from_le_bytes(*n) as usize);
            let data = b.get(4 + n..).unwrap_or_default();
            let file = std::env::temp_dir().join(format!("pikieta-{}-{job}.gpkg", std::process::id()));
            let path = file.to_string_lossy().into_owned();
            let made = std::fs::write(&file, data)
                .map_err(|e| format!("Nie można zapisać pliku: {e}"))
                .and_then(|()| pikieta_data::gpkg::list(&path))
                .and_then(|l| l.first().map(|l| l.name.clone()).ok_or("Warstwa jest pusta.".into()))
                .and_then(|layer| {
                    g.postgis_create(&connection, &password, &path, &layer, &schema, &name, j.progress, &|| {
                        j.cancelled.load(Ordering::Relaxed)
                    })
                });
            let _ = std::fs::remove_file(&file);
            made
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
