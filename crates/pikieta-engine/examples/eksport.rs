//! Czas i rozmiar zapisu dużej warstwy: `cargo run --release --example eksport -- plik.gml gpkg wynik.gpkg`.
use pikieta_engine::{Engine, Job, Reply};
use serde_json::json;
use std::time::Instant;

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let e = Engine::default();
    let t = Instant::now();
    let id = e.open_path(&a[0], &json!({}), &Job::NONE).unwrap();
    println!("wczytanie {:.1?}", t.elapsed());
    let t = Instant::now();
    let args =
        json!({ "format": a[1], "epsg": 2178, "hidden": [], "name": "warstwa", "textHeight": 1.0 });
    let Reply::Bytes(b) = e.call(&id, "export", &args, &Job::NONE).unwrap() else {
        panic!("zapis nie zwrócił pliku");
    };
    let n = u32::from_le_bytes(b[..4].try_into().unwrap()) as usize;
    println!(
        "zapis {:.1?}, {} MB, uwagi: {}",
        t.elapsed(),
        b.len() / 1_000_000,
        String::from_utf8_lossy(&b[4..4 + n])
    );
    std::fs::write(&a[2], &b[4 + n..]).unwrap();
}
