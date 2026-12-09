//! Eksport warstwy GML do DXF (R12): `cargo run -p pikieta-gml --example gml_dxf -- plik.gml wynik.dxf [EPSG]`
fn main() {
    let mut a = std::env::args().skip(1);
    let (src, out) = (a.next().expect("plik GML"), a.next().expect("plik DXF"));
    let epsg = a.next().and_then(|e| e.parse().ok());
    let doc =
        pikieta_gml::GmlDocument::parse_bytes(&std::fs::read(&src).expect("odczyt")).expect("GML");
    std::fs::write(&out, doc.to_dxf(epsg, 1.0, &[])).expect("zapis");
    println!("{} obiektów -> {out}", doc.features.len());
}
