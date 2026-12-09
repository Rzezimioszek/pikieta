//! Shapefile → GML i odczyt rdzeniem: `cargo run -p pikieta-gml --example shp_gml -- plik.shp [EPSG]`
fn main() {
    let mut a = std::env::args().skip(1);
    let shp = a.next().expect("plik SHP");
    let epsg = a.next().and_then(|e| e.parse().ok()).unwrap_or(2180);
    let side = |ext: &str| std::fs::read(std::path::Path::new(&shp).with_extension(ext)).ok();
    let prj = side("prj").map(|b| String::from_utf8_lossy(&b).into_owned());
    let cpg = side("cpg").map(|b| String::from_utf8_lossy(&b).into_owned());
    let name = std::path::Path::new(&shp)
        .file_stem()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    let (gml, rep) = pikieta_io::shp::shp_to_gml(
        &name,
        &std::fs::read(&shp).expect("odczyt"),
        side("dbf").as_deref(),
        prj.as_deref(),
        cpg.as_deref(),
        epsg,
    )
    .expect("SHP");
    println!("{rep:?}");
    let doc = pikieta_gml::GmlDocument::parse(&gml).expect("GML");
    let errors = doc
        .features
        .iter()
        .filter(|f| f.geometry_error.is_some())
        .count();
    let f = &doc.features[0];
    println!(
        "{} obiektów, błędy geometrii: {errors}, epsg {:?}, pierwszy: {:?} {:?}",
        doc.features.len(),
        doc.epsg(),
        f.label,
        doc.properties(0)
            .iter()
            .take(4)
            .map(|p| format!("{}={}", p.key, p.value))
            .collect::<Vec<_>>()
    );
}
