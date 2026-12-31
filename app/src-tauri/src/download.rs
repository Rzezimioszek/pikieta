//! Duże pliki (paczki GUGiK po kilka gigabajtów) prosto na dysk, bez przechodzenia przez pamięć okna, i porcje
//! pobieranych obiektów dopisywane do GeoPackage.

use pikieta_engine::Job;
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::State;
use tauri_plugin_http::reqwest::{Client, StatusCode, Url, header};

use crate::engine::{Layers, Progress, check_ext, percent_decode};

const HOSTS: &[&str] = &["opendata.geoportal.gov.pl", "integracja.gugik.gov.pl"];
/// Kolejne próby bez żadnych nowych danych, po których pobieranie się poddaje.
const TRIES: u32 = 5;
const STOPPED: &str = "Przerwano.";

/// Pobiera plik do `out`. Z `unpack` plik jest archiwum ZIP, a w `out` ląduje jego pierwszy plik o tym
/// rozszerzeniu. Do końca pobierania dane są w pliku `.part` obok; po przerwaniu znika. Zwraca rozmiar wyniku.
#[tauri::command]
pub async fn download_file(
    url: String,
    out: String,
    unpack: Option<String>,
    job: u32,
    progress: Progress,
    state: State<'_, Layers>,
) -> Result<u64, String> {
    let url = Url::parse(&url).map_err(|e| e.to_string())?;
    if url.scheme() != "https" || !url.host_str().is_some_and(|h| HOSTS.contains(&h)) {
        return Err("Paczki można pobierać tylko z serwerów GUGiK.".into());
    }
    check_ext(&out, &["zip", "gpkg", "parquet"])?;
    state
        .run(job, progress, move |_, j| {
            run(&url, Path::new(&out), unpack.as_deref(), j)
        })
        .await
}

fn beside(out: &Path, suffix: &str) -> PathBuf {
    let mut p = out.as_os_str().to_os_string();
    p.push(suffix);
    p.into()
}

fn run(url: &Url, out: &Path, unpack: Option<&str>, j: &Job) -> Result<u64, String> {
    let part = beside(out, ".part");
    let result = fetch(url, &part, j).and_then(|()| match unpack {
        Some(ext) => {
            let tmp = beside(out, ".tmp");
            let r = extract(&part, &tmp, ext, j).and_then(|()| replace(&tmp, out));
            if r.is_err() {
                let _ = std::fs::remove_file(&tmp);
            }
            r
        }
        None => replace(&part, out),
    });
    let _ = std::fs::remove_file(&part);
    result?;
    std::fs::metadata(out)
        .map(|m| m.len())
        .map_err(|e| e.to_string())
}

fn replace(from: &Path, to: &Path) -> Result<(), String> {
    std::fs::rename(from, to).map_err(|e| format!("Nie można zapisać pliku: {e}"))
}

fn stopped(flag: &AtomicBool) -> Result<(), String> {
    if flag.load(Ordering::Relaxed) {
        Err(STOPPED.into())
    } else {
        Ok(())
    }
}

/// Czeka, sprawdzając co chwilę, czy użytkownik nie przerwał.
fn pause(d: Duration, j: &Job) -> Result<(), String> {
    let step = Duration::from_millis(100);
    for _ in 0..d.as_millis() / step.as_millis() {
        stopped(j.cancelled)?;
        std::thread::sleep(step);
    }
    Ok(())
}

/// Treść adresu do pliku. Zerwane połączenie wznawia od miejsca, w którym stanęło.
fn fetch(url: &Url, part: &Path, j: &Job) -> Result<(), String> {
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let disk = |e: std::io::Error| format!("Nie można zapisać pliku: {e}");
    let mut file = File::create(part).map_err(disk)?;
    let (mut got, mut total, mut failed) = (0u64, 0u64, 0u32);
    let mut version: Option<header::HeaderValue> = None;
    loop {
        stopped(j.cancelled)?;
        let mut ask = client.get(url.clone());
        if got > 0 {
            ask = ask.header(header::RANGE, format!("bytes={got}-"));
            // Paczki powstają codziennie od nowa: reszta innej wersji zepsułaby plik.
            if let Some(v) = &version {
                ask = ask.header(header::IF_RANGE, v.clone());
            }
        }
        let before = got;
        let problem = match tauri::async_runtime::block_on(async { ask.send().await }) {
            Ok(mut r) if r.status().is_success() => {
                if got > 0 && r.status() != StatusCode::PARTIAL_CONTENT {
                    file = File::create(part).map_err(disk)?;
                    got = 0;
                }
                if got == 0 {
                    total = r.content_length().unwrap_or(0);
                    version = r
                        .headers()
                        .get(header::ETAG)
                        .filter(|v| !v.as_bytes().starts_with(b"W/"))
                        .or(r.headers().get(header::LAST_MODIFIED))
                        .cloned();
                }
                (j.progress)(got, total, "");
                let mut told = std::time::Instant::now();
                loop {
                    stopped(j.cancelled)?;
                    match tauri::async_runtime::block_on(async { r.chunk().await }) {
                        Ok(Some(b)) => {
                            file.write_all(&b).map_err(disk)?;
                            got += b.len() as u64;
                            if told.elapsed() > Duration::from_millis(200) {
                                told = std::time::Instant::now();
                                (j.progress)(got, total, "");
                            }
                        }
                        Ok(None) if total == 0 || got >= total => {
                            file.sync_all().map_err(disk)?;
                            (j.progress)(got, total, "");
                            return Ok(());
                        }
                        Ok(None) => break "niepełna odpowiedź".to_string(),
                        Err(e) => break e.to_string(),
                    }
                }
            }
            Ok(r) if r.status() == StatusCode::NOT_FOUND => {
                return Err("Nie ma takiej paczki dla tej jednostki.".into());
            }
            Ok(r) if r.status().is_client_error() => {
                return Err(format!(
                    "Serwer odpowiedział błędem HTTP {}.",
                    r.status().as_u16()
                ));
            }
            Ok(r) => format!("HTTP {}", r.status().as_u16()),
            Err(e) => e.to_string(),
        };
        failed = if got > before { 1 } else { failed + 1 };
        if failed >= TRIES {
            return Err(format!("Nie udało się pobrać pliku: {problem}"));
        }
        pause(Duration::from_secs(1 << failed), j)?;
        file = OpenOptions::new().append(true).open(part).map_err(disk)?;
    }
}

/// Pierwszy plik archiwum o rozszerzeniu `ext` do `to`.
fn extract(zip: &Path, to: &Path, ext: &str, j: &Job) -> Result<(), String> {
    let bad = |e: &dyn std::fmt::Display| format!("Nie można rozpakować archiwum: {e}");
    let mut z = zip::ZipArchive::new(File::open(zip).map_err(|e| bad(&e))?).map_err(|e| bad(&e))?;
    let suffix = format!(".{ext}");
    let at = (0..z.len())
        .find(|&i| {
            z.by_index_raw(i).is_ok_and(|f| {
                String::from_utf8_lossy(f.name_raw())
                    .to_ascii_lowercase()
                    .ends_with(&suffix)
            })
        })
        .ok_or_else(|| format!("W archiwum nie ma pliku {suffix}."))?;
    let mut from = z.by_index(at).map_err(|e| bad(&e))?;
    let total = from.size();
    let mut out = File::create(to).map_err(|e| bad(&e))?;
    let mut buf = vec![0; 1 << 20];
    let mut done = 0;
    loop {
        stopped(j.cancelled)?;
        let n = from.read(&mut buf).map_err(|e| bad(&e))?;
        if n == 0 {
            return out.sync_all().map_err(|e| bad(&e));
        }
        out.write_all(&buf[..n]).map_err(|e| bad(&e))?;
        done += n as u64;
        (j.progress)(done, total, "Rozpakowywanie");
    }
}

/// Porcja pobranych obiektów (GML w treści żądania) do GeoPackage; w nagłówku `meta` ścieżka, tabela, układ
/// i czy to pierwsza porcja.
#[tauri::command]
pub async fn gpkg_part(request: tauri::ipc::Request<'_>) -> Result<usize, String> {
    let bad = || "Błędne żądanie zapisu porcji.".to_string();
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err(bad());
    };
    let meta = request.headers().get("meta").ok_or_else(bad)?;
    let meta = percent_decode(meta.as_bytes()).ok_or_else(bad)?;
    let meta: serde_json::Value = serde_json::from_str(&meta).map_err(|e| e.to_string())?;
    let path = meta["path"].as_str().ok_or_else(bad)?.to_owned();
    let table = meta["table"].as_str().ok_or_else(bad)?.to_owned();
    let epsg = meta["epsg"]
        .as_u64()
        .and_then(|v| u32::try_from(v).ok())
        .ok_or_else(bad)?;
    let first = meta["first"].as_bool().unwrap_or(false);
    check_ext(&path, &["gpkg"])?;
    let body = body.clone();
    tauri::async_runtime::spawn_blocking(move || {
        pikieta_engine::gpkg_part(&path, &table, &body, epsg, first, &Job::NONE)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Końcówka pliku roboczego, z którego powstaje FlatGeobuf albo GeoParquet.
const DRAFT: &str = ".czesc.gpkg";

/// Zamienia pobrany plik roboczy na `out` (FlatGeobuf albo GeoParquet) i usuwa go po udanym zapisie.
#[tauri::command]
pub async fn gpkg_convert(path: String, out: String, epsg: u32) -> Result<usize, String> {
    check_ext(&out, &["fgb", "parquet"])?;
    if path != format!("{out}{DRAFT}") {
        return Err("Błędne żądanie zamiany pliku.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let format = if out.to_ascii_lowercase().ends_with(".fgb") {
            "fgb"
        } else {
            "parquet"
        };
        let n = pikieta_engine::gpkg_convert(&path, &out, format, epsg, &Job::NONE)?;
        let _ = std::fs::remove_file(&path);
        Ok(n)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};

    /// Serwer, który zrywa połączenie w połowie, a resztę oddaje na prośbę o dalszy ciąg.
    #[test]
    fn broken_download_resumes_and_archive_is_unpacked() {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        zip.start_file("a.txt", zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"opis").unwrap();
        zip.start_file("12.GPKG", zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(&[7u8; 5000]).unwrap();
        let body = zip.finish().unwrap().into_inner();
        let half = body.len() / 2;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let sent = body.clone();
        std::thread::spawn(move || {
            for (i, s) in listener.incoming().enumerate() {
                let mut s = s.unwrap();
                let head: Vec<String> = BufReader::new(s.try_clone().unwrap())
                    .lines()
                    .map(Result::unwrap)
                    .take_while(|l| !l.is_empty())
                    .map(|l| l.to_ascii_lowercase())
                    .collect();
                if i == 0 {
                    write!(s, "HTTP/1.1 200 OK\r\nETag: \"a\"\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", sent.len()).unwrap();
                    s.write_all(&sent[..half]).unwrap();
                } else {
                    assert!(head.contains(&format!("range: bytes={half}-")), "{head:?}");
                    assert!(head.contains(&"if-range: \"a\"".to_string()), "{head:?}");
                    write!(
                        s,
                        "HTTP/1.1 206 X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        sent.len() - half
                    )
                    .unwrap();
                    s.write_all(&sent[half..]).unwrap();
                }
            }
        });
        let url = Url::parse(&format!("http://127.0.0.1:{port}/12.gpkg.zip")).unwrap();
        let out = std::env::temp_dir().join(format!("pikieta-paczka-{}.gpkg", std::process::id()));
        assert_eq!(run(&url, &out, Some("gpkg"), &Job::NONE).unwrap(), 5000);
        assert_eq!(std::fs::read(&out).unwrap(), vec![7u8; 5000]);
        assert!(!beside(&out, ".part").exists() && !beside(&out, ".tmp").exists());
        std::fs::remove_file(out).unwrap();
    }
}
