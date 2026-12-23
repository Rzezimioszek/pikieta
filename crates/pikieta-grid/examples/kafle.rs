//! Czas kafli dużego rastra albo chmury: `cargo run --release --example kafle -- plik`.

use std::time::Instant;

use pikieta_grid::paint::Paint;
use pikieta_grid::{Cloud, Raster, Tile};
use serde_json::json;

fn main() -> Result<(), String> {
    let path = std::env::args().nth(1).ok_or("Podaj plik.")?;
    let t = Instant::now();
    let cloud = path.ends_with("las") || path.ends_with("laz");
    let (mut r, mut c) = (None, None);
    let e = if cloud {
        c.insert(Cloud::open_path(&path, Some(2180))?).extent()
    } else {
        r.insert(Raster::open_path(&path, Some(2180))?).extent()
    };
    println!("otwarcie: {:.2} s", t.elapsed().as_secs_f64());
    let paint = match &mut r {
        Some(r) => {
            let t = Instant::now();
            let p = r.default_paint()?;
            println!("styl domyślny: {:.2} s, {p}", t.elapsed().as_secs_f64());
            Paint::read(&p)
        }
        None => Paint::default(),
    };
    let side = (e[2] - e[0]).max(e[3] - e[1]);
    for zoom in [1.0, 4.0, 16.0, 64.0, 256.0] {
        // Ekran 1400 × 850 to ok. 24 kafli 256 × 256 w środku rastra.
        let s = side / zoom / 4.0;
        let t = Instant::now();
        let mut worst: f64 = 0.0;
        for i in 0..6 {
            for j in 0..4 {
                let one = Instant::now();
                let (x, y) = (
                    (e[0] + e[2]) / 2.0 + f64::from(i - 3) * s,
                    (e[1] + e[3]) / 2.0 + f64::from(j - 2) * s,
                );
                let tile = Tile {
                    epsg: 2180,
                    bbox: [x, y, x + s, y + s],
                    width: 256,
                    height: 256,
                };
                match (&mut r, &mut c) {
                    (Some(r), _) => drop(r.tile(tile, &paint)?),
                    (_, Some(c)) => drop(c.tile(tile, &json!({ "by": "class" }))?),
                    _ => {}
                }
                worst = worst.max(one.elapsed().as_secs_f64());
            }
        }
        println!(
            "przybliżenie {zoom}: cały ekran {:.0} ms, najwolniejszy kafel {:.0} ms",
            t.elapsed().as_secs_f64() * 1e3,
            worst * 1e3
        );
    }
    let rss = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
    if let Some(l) = rss.lines().find(|l| l.starts_with("VmHWM")) {
        println!("pamięć: {l}");
    }
    Ok(())
}
