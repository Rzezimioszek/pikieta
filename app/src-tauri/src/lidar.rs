//! Wycinek arkusza LAZ z opendata GUGiK: serwer oddaje dowolny przedział pliku, więc zamiast setek megabajtów
//! pobierane są tylko kawałki z wybranego miejsca (`pikieta_grid::lazcut`).

use pikieta_engine::Job;
use pikieta_engine::lazcut::{self, Range};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::State;
use tauri_plugin_http::reqwest::{Client, StatusCode, Url, header};

use crate::engine::{Layers, Progress};

const HOST: &str = "opendata.geoportal.gov.pl";
/// Równoległe zapytania: tyle, ile zwykle otwiera przeglądarka do jednego serwera.
const AT_ONCE: usize = 6;
const TRIES: u32 = 3;

async fn part(client: &Client, url: &Url, (from, len): Range) -> Result<(Vec<u8>, u64), String> {
    let mut problem = String::new();
    for k in 0..TRIES {
        if k > 0 {
            tokio_sleep(Duration::from_millis(500 << k)).await;
        }
        let range = format!("bytes={from}-{}", from + len - 1);
        match client
            .get(url.clone())
            .header(header::RANGE, range)
            .send()
            .await
        {
            Ok(r) if r.status() == StatusCode::PARTIAL_CONTENT => {
                let total = r
                    .headers()
                    .get(header::CONTENT_RANGE)
                    .and_then(|v| v.to_str().ok()?.rsplit('/').next()?.parse().ok())
                    .unwrap_or(0);
                match r.bytes().await {
                    Ok(b) if b.len() as u64 == len || total == from + b.len() as u64 => {
                        return Ok((b.to_vec(), total));
                    }
                    Ok(_) => problem = "niepełna odpowiedź".into(),
                    Err(e) => problem = e.to_string(),
                }
            }
            Ok(r) if r.status() == StatusCode::OK => {
                return Err("Serwer nie oddaje części pliku. Pobierz cały arkusz.".into());
            }
            Ok(r) if r.status().is_client_error() => {
                return Err(format!(
                    "Serwer odpowiedział błędem HTTP {}.",
                    r.status().as_u16()
                ));
            }
            Ok(r) => problem = format!("HTTP {}", r.status().as_u16()),
            Err(e) => problem = e.to_string(),
        }
    }
    Err(format!("Nie udało się pobrać części pliku: {problem}"))
}

async fn tokio_sleep(d: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(d)).await;
}

#[derive(serde::Serialize)]
pub struct Cut {
    points: u64,
    /// Bajty pobrane i wielkość całego arkusza.
    bytes: (u64, u64),
}

/// Zapisuje w `out` punkty arkusza z prostokąta `[zachód, południe, wschód, północ]` w układzie pliku.
#[tauri::command]
pub async fn laz_cut(
    url: String,
    area: [f64; 4],
    out: String,
    job: u32,
    progress: Progress,
    state: State<'_, Layers>,
) -> Result<Cut, String> {
    let url = Url::parse(&url).map_err(|e| e.to_string())?;
    if url.scheme() != "https" || url.host_str() != Some(HOST) {
        return Err("Wycinek można pobrać tylko z serwera opendata GUGiK.".into());
    }
    if !out.to_ascii_lowercase().ends_with(".laz") {
        return Err("Wynik musi być plikiem .laz.".into());
    }
    state
        .run(job, progress, move |_, j| run(&url, area, &out, j))
        .await
}

fn run(url: &Url, area: [f64; 4], out: &str, j: &Job) -> Result<Cut, String> {
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())?;
    let len = tauri::async_runtime::block_on(part(&client, url, (0, 4)))?.1;
    if len == 0 {
        return Err("Serwer nie podał wielkości pliku.".into());
    }
    let (data, info) = lazcut::cut(len, area, &mut |ranges, stage| {
        let mut got = Vec::with_capacity(ranges.len());
        for group in ranges.chunks(AT_ONCE) {
            stopped(j.cancelled)?;
            let tasks: Vec<_> = group
                .iter()
                .map(|&r| {
                    let (client, url) = (client.clone(), url.clone());
                    tauri::async_runtime::spawn(async move { part(&client, &url, r).await })
                })
                .collect();
            for t in tasks {
                got.push(
                    tauri::async_runtime::block_on(t)
                        .map_err(|e| e.to_string())??
                        .0,
                );
            }
            (j.progress)(got.len() as u64, ranges.len() as u64, stage);
        }
        Ok(got)
    })?;
    stopped(j.cancelled)?;
    std::fs::write(out, data).map_err(|e| format!("{out}: {e}"))?;
    Ok(Cut {
        points: info.points,
        bytes: info.bytes,
    })
}

fn stopped(flag: &AtomicBool) -> Result<(), String> {
    if flag.load(Ordering::Relaxed) {
        Err("Przerwano.".into())
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};

    #[test]
    fn range_is_read_with_the_file_size_and_errors_are_explained() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for (i, s) in listener.incoming().enumerate() {
                let mut s = s.unwrap();
                let mut lines = BufReader::new(s.try_clone().unwrap()).lines();
                let mut range = String::new();
                while let Some(Ok(l)) = lines.next() {
                    if l.is_empty() {
                        break;
                    }
                    if l.to_ascii_lowercase().starts_with("range:") {
                        range = l;
                    }
                }
                let answer = match i {
                    // Pierwsza próba się nie udaje; następna oddaje przedział.
                    0 => "HTTP/1.1 503 X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    1 => {
                        assert!(range.ends_with("bytes=2-4"), "{range}");
                        "HTTP/1.1 206 X\r\nContent-Range: bytes 2-4/10\r\nContent-Length: 3\r\nConnection: close\r\n\r\ncde"
                    }
                    2 => "HTTP/1.1 200 OK\r\nContent-Length: 1\r\nConnection: close\r\n\r\na",
                    _ => "HTTP/1.1 404 X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                };
                s.write_all(answer.as_bytes()).unwrap();
            }
        });
        let url = Url::parse(&format!("http://127.0.0.1:{port}/a.laz")).unwrap();
        let get = || tauri::async_runtime::block_on(part(&Client::new(), &url, (2, 3)));
        assert_eq!(get().unwrap(), (b"cde".to_vec(), 10));
        assert!(get().unwrap_err().contains("nie oddaje części"));
        assert!(get().unwrap_err().contains("404"));
    }

    /// Prawdziwy serwer GUGiK: `cargo test -- --ignored gugik`.
    #[test]
    #[ignore = "wymaga sieci"]
    fn gugik_sheet() {
        let url = Url::parse("https://opendata.geoportal.gov.pl/NumDaneWys/DanePomiaroweLAZ/77909/77909_1385184_7.123.11.13.laz").unwrap();
        let out = std::env::temp_dir().join("pikieta-wycinek.laz");
        let area = [7_423_980.0, 5_537_480.0, 7_424_020.0, 5_537_520.0];
        let r = run(&url, area, out.to_str().unwrap(), &Job::NONE).unwrap();
        assert!(
            r.points > 50_000 && r.bytes.0 * 5 < r.bytes.1,
            "{:?}",
            r.bytes
        );
        std::fs::remove_file(out).unwrap();
    }
}
