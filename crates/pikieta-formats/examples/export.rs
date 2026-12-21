//! GML → plik w formacie wymiany: `cargo run -p pikieta-formats --example export -- plik.gml format wynik [EPSG]`
fn main() {
    let mut a = std::env::args().skip(1);
    let path = a.next().expect("plik GML");
    let format = a.next().expect("format");
    let out = a.next().expect("plik wynikowy");
    let epsg = a.next().and_then(|e| e.parse().ok()).unwrap_or(2180);
    let doc = pikieta_gml::GmlDocument::parse(&std::fs::read_to_string(&path).expect("odczyt"))
        .expect("GML");
    let bytes =
        pikieta_formats::export_layer(&doc, &format, epsg, &[], "warstwa").expect("eksport");
    std::fs::write(&out, &bytes).expect("zapis");
    println!("{} B", bytes.len());
}
