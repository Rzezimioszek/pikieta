//! Plik → GML Pikiety i odczyt rdzeniem: `cargo run -p pikieta-formats --example convert -- plik [EPSG]`
fn main() {
    let mut a = std::env::args().skip(1);
    let path = a.next().expect("plik");
    let epsg = a.next().and_then(|e| e.parse().ok()).unwrap_or(2180);
    let (gml, summary) =
        pikieta_formats::convert(&path, &std::fs::read(&path).expect("odczyt"), epsg)
            .expect("konwersja");
    let doc = pikieta_gml::GmlDocument::parse(&gml).expect("GML");
    let errors = doc
        .features
        .iter()
        .filter(|f| f.geometry_error.is_some())
        .count();
    let first = doc
        .features
        .first()
        .and_then(|f| f.geometry.as_ref())
        .map(|g| g.vertices()[0]);
    println!("{summary}\n  {} obiektów, błędy geometrii: {errors}, etykieta {:?}, pierwszy wierzchołek {first:?}", doc.features.len(), doc.features.first().map(|f| &f.label));
}
