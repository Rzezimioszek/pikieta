//! Czas ustawienia stylu dużej warstwy: `cargo run --release --example styl -- plik.gpkg warstwa pole`.

use std::time::Instant;

use pikieta_engine::{Engine, Job, Reply};
use serde_json::json;

fn main() -> Result<(), String> {
    let a: Vec<String> = std::env::args().collect();
    let [_, path, layer, field] = a.as_slice() else {
        return Err("Podaj plik GeoPackage, warstwę i pole liczbowe.".into());
    };
    let e = Engine::default();
    let time = |what: &str, f: &dyn Fn() -> Result<Reply, String>| -> Result<(), String> {
        let t = Instant::now();
        let r = f()?;
        let size = match &r {
            Reply::Json(s) => s.len(),
            Reply::Bytes(b) => b.len(),
        };
        println!(
            "{what}: {:.2} s ({} kB)",
            t.elapsed().as_secs_f64(),
            size / 1024
        );
        Ok(())
    };
    let t = Instant::now();
    let d = e.open_path(path, &json!({ "only": [layer] }), &Job::NONE)?;
    println!("otwarcie: {:.2} s", t.elapsed().as_secs_f64());
    let call = |op: &str, a: serde_json::Value| e.call(&d, op, &a, &Job::NONE);
    let Reply::Json(ext) = call("extent", json!({ "epsg": 2180 }))? else {
        return Err("zasięg".into());
    };
    let b: Vec<f64> = serde_json::from_str(&ext).map_err(|e| e.to_string())?;
    time("przedziały (jenks)", &|| {
        call(
            "breaks",
            json!({ "class": layer, "expr": field, "epsg": 2180, "method": "jenks", "n": 5 }),
        )
    })?;
    let by = json!({ "kind": "ranges", "expr": field, "breaks": [0, 100, 200, 300, 1e9] });
    time("styl z pola", &|| {
        call(
            "look",
            json!({ "epsg": 2180, "looks": { layer: { "by": by } } }),
        )
    })?;
    time("cała warstwa na mapie", &|| {
        call(
            "window",
            json!({ "epsg": 2180, "bbox": b, "res": (b[2] - b[0]) / 1000.0 }),
        )
    })?;
    time("filtr i etykieta z powierzchni", &|| {
        let look =
            json!({ "by": by, "filter": format!("\"{field}\" > 100"), "label": "round($area)" });
        call("look", json!({ "epsg": 2180, "looks": { layer: look } }))
    })?;
    let (x, y) = ((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0);
    time("wycinek 2 km", &|| {
        call(
            "window",
            json!({ "epsg": 2180, "bbox": [x - 1000.0, y - 1000.0, x + 1000.0, y + 1000.0], "res": 2 }),
        )
    })
}
