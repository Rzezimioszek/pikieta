//! Diagnostyka rastra: wymiary, zasięg, układ, zakres wysokości i wysokość w środku.
//!
//! `cargo run -p pikieta-raster --example raster_check -- plik.tif [plik.asc ...]`

fn main() {
    for path in std::env::args().skip(1) {
        println!("=== {path}");
        let bytes = match std::fs::read(&path) {
            Ok(b) => b,
            Err(e) => {
                println!("  błąd odczytu: {e}");
                continue;
            }
        };
        match pikieta_raster::read(&bytes, None) {
            Ok(g) => {
                let [w, s, e, n] = g.extent();
                println!(
                    "  {} × {} komórek, komórka {} × {}, EPSG {:?}",
                    g.width, g.height, g.dx, g.dy, g.epsg
                );
                println!("  zasięg E {w}–{e}, N {s}–{n}");
                println!("  wysokości {:?}", g.min_max());
                println!("  w środku {:.3}", g.sample((w + e) / 2.0, (s + n) / 2.0));
            }
            Err(e) => println!("  błąd: {e}"),
        }
    }
}
