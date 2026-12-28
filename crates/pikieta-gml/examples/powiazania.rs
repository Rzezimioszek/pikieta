//! Czas i liczba powiązań w dużym pliku: `cargo run --release --example powiazania plik.gml`.
use std::time::Instant;

fn main() {
    let path = std::env::args().nth(1).expect("podaj plik GML");
    let t = Instant::now();
    let d = pikieta_gml::GmlDocument::parse_bytes(&std::fs::read(path).unwrap()).unwrap();
    println!(
        "wczytanie {:.2?}, obiektów {}",
        t.elapsed(),
        d.features.len()
    );
    let t = Instant::now();
    let l = pikieta_gml::links::Links::new(&d);
    println!("powiązania {:.2?}", t.elapsed());
    let (mut n, mut owned, mut missing) = (0, 0, 0);
    let t = Instant::now();
    for (i, f) in d.features.iter().enumerate() {
        if f.class == "EGB_DzialkaEwidencyjna" && n < 300 {
            let v = d.parcel_extract(&l, i).unwrap();
            n += 1;
            owned += usize::from(!v["jednostka"]["udzialy"][0]["podmioty"][0].is_null());
            missing += usize::from(v["brak"] != serde_json::json!([]));
        }
    }
    println!(
        "{n} wypisów w {:.2?}: z podmiotem {owned}, z brakującymi odwołaniami {missing}",
        t.elapsed()
    );
}
