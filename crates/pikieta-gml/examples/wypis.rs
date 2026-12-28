//! Dane wypisu działki o podanym numerze: `cargo run --release --example wypis -- plik.gml 120907_4.0001.12/1`.
fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let d = pikieta_gml::GmlDocument::parse_bytes(&std::fs::read(&a[0]).unwrap()).unwrap();
    let l = pikieta_gml::links::Links::new(&d);
    let i = (0..d.features.len())
        .find(|&i| d.property(i, "idDzialki").is_some_and(|v| v == a[1]))
        .expect("nie ma takiej działki");
    println!("{}", d.parcel_extract(&l, i).unwrap());
}
