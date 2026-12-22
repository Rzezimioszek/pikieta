//! Pomiar otwarcia, wycinków i tabeli: `cargo run --release -p pikieta-data --features gpkg --example pomiar -- plik [warstwa]`.

use pikieta_data::{open, Ctl, Input, Window};
use std::time::Instant;

fn memory() -> String {
    std::fs::read_to_string("/proc/self/status")
        .unwrap_or_default()
        .lines()
        .filter(|l| l.starts_with("VmRSS") || l.starts_with("VmHWM"))
        .collect::<Vec<_>>()
        .join(" ")
}

fn main() {
    let mut args = std::env::args().skip(1);
    let path = args.next().expect("plik");
    let only: Vec<String> = args.collect();
    let t = Instant::now();
    let mut table = open(Input::Path(path), &only, Some(2180), &Ctl::NONE).expect("otwarcie");
    println!(
        "otwarcie: {:?}, obiekty: {}, {}",
        t.elapsed(),
        table.len(),
        memory()
    );
    let epsg = 2178;
    let t = Instant::now();
    let e = table.extent(epsg, &Ctl::NONE).unwrap().expect("zasięg");
    println!("zasięg: {:?}", t.elapsed());
    let (w, h) = (e[2] - e[0], e[3] - e[1]);
    for k in [1.0, 0.3, 0.1, 0.03, 0.01] {
        let (cx, cy) = ((e[0] + e[2]) / 2.0, (e[1] + e[3]) / 2.0);
        let bbox = [
            cx - w * k / 2.0,
            cy - h * k / 2.0,
            cx + w * k / 2.0,
            cy + h * k / 2.0,
        ];
        let t = Instant::now();
        let b = table
            .window(
                epsg,
                Window {
                    bbox,
                    res: w * k / 1500.0,
                },
                &Ctl::NONE,
            )
            .unwrap();
        let n = u32::from_le_bytes(b[..4].try_into().unwrap());
        println!(
            "wycinek {k}: {:?}, obiekty {n}, {} kB",
            t.elapsed(),
            b.len() / 1024
        );
    }
    let class = table.classes()[0].name.clone();
    let field = table.classes()[0].fields[0].name.clone();
    for (q, s) in [("", None), ("77/7", None), ("", Some(field.as_str()))] {
        let t = Instant::now();
        let r = table.rows(&class, q, s, false, &Ctl::NONE).unwrap();
        println!(
            "tabela szukaj „{q}” sortuj {s:?}: {:?}, {}",
            t.elapsed(),
            r.len()
        );
    }
    println!("{}", memory());
}
