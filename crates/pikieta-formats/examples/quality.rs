//! Kontrola jakości wieloboków pliku GML: `cargo run --example quality -- plik.gml [epsg]`.
fn main() {
    let mut args = std::env::args().skip(1);
    let path = args.next().expect("ścieżka do pliku GML");
    let epsg: u32 = args.next().and_then(|e| e.parse().ok()).unwrap_or(2180);
    let text = std::fs::read_to_string(&path).expect("odczyt pliku");
    let doc = pikieta_gml::GmlDocument::parse(&text).expect("GML");
    let t = std::time::Instant::now();
    let json = pikieta_formats::quality_layer(&doc, epsg, &[], 0.01).expect("kontrola");
    let v: serde_json::Value = serde_json::from_str(&json).unwrap();
    println!(
        "{} ms, sprawdzono {}, pole identyfikatora {}",
        t.elapsed().as_millis(),
        v["checked"],
        v["idField"]
    );
    println!("zgłoszenia: {}", v["counts"]);
    for i in v["issues"].as_array().unwrap().iter().take(25) {
        println!(
            "  {} {} {} {} {}",
            i["kind"], i["feature"], i["other"], i["text"], i["at"]
        );
    }
}
