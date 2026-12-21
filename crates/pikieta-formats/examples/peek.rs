//! Podgląd pliku FlatGeobuf albo GeoParquet: `cargo run -p pikieta-formats --example peek -- plik`
fn main() {
    let path = std::env::args().nth(1).expect("plik");
    let bytes = std::fs::read(&path).expect("odczyt");
    let (f, epsg) = if path.ends_with(".fgb") {
        pikieta_formats::fgb::read(&bytes, "x")
    } else {
        pikieta_formats::parquet::read(&bytes, "x")
    }
    .expect("odczyt pliku");
    println!("{} obiektów, EPSG {epsg}", f.len());
    for x in f.iter().take(3) {
        let g = x.geom.as_ref().map(|g| (g.kind(), g.vertices().len()));
        println!("  {g:?} {:?}", x.attrs);
    }
}
