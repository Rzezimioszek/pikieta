//! GeoPackage: lista warstw i odczyt: `cargo run -p pikieta-formats --features gpkg --example gpkg -- plik.gpkg [warstwa] [EPSG] [minx miny maxx maxy]`
fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let path = &a[0];
    for l in pikieta_formats::gpkg::layers(path).expect("GPKG") {
        println!(
            "{} ({}, EPSG {}, {} obiektów, zasięg {:?})",
            l.table, l.geom_type, l.epsg, l.count, l.extent
        );
    }
    if let Some(table) = a.get(1) {
        let epsg = a.get(2).and_then(|e| e.parse().ok()).unwrap_or(2180);
        let bbox = (a.len() >= 7).then(|| {
            [
                a[3].parse().unwrap(),
                a[4].parse().unwrap(),
                a[5].parse().unwrap(),
                a[6].parse().unwrap(),
            ]
        });
        let t = std::time::Instant::now();
        let (gml, summary, _) =
            pikieta_formats::convert_gpkg(path, table, bbox, epsg, 200_000).expect("odczyt");
        println!(
            "{summary} w {:.2} s, GML {:.1} MB",
            t.elapsed().as_secs_f64(),
            gml.len() as f64 / 1e6
        );
        let doc = pikieta_gml::GmlDocument::parse(&gml).expect("GML");
        let errors = doc
            .features
            .iter()
            .filter(|f| f.geometry_error.is_some())
            .count();
        println!(
            "odczyt rdzeniem: {} obiektów, błędy geometrii {errors}, etykieta {:?}",
            doc.features.len(),
            doc.features.first().map(|f| &f.label)
        );
    }
}
