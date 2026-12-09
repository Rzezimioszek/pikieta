//! DXF → GML i odczyt rdzeniem: `cargo run -p pikieta-gml --example dxf_gml -- rysunek.dxf [EPSG] [wynik.gml]`
fn main() {
    let mut a = std::env::args().skip(1);
    let src = a.next().expect("plik DXF");
    let epsg = a.next().and_then(|e| e.parse().ok()).unwrap_or(2180);
    let (gml, rep) =
        pikieta_io::dxf_read::dxf_to_gml(&std::fs::read(&src).expect("odczyt"), epsg).expect("DXF");
    println!("{rep:?}");
    if let Some(out) = a.next() {
        std::fs::write(out, &gml).expect("zapis");
    }
    let doc = pikieta_gml::GmlDocument::parse(&gml).expect("GML");
    let errors = doc
        .features
        .iter()
        .filter(|f| f.geometry_error.is_some())
        .count();
    println!(
        "{} obiektów, błędy geometrii: {errors}, np. {:?}",
        doc.features.len(),
        doc.features.first().map(|f| (&f.class, &f.label))
    );
}
