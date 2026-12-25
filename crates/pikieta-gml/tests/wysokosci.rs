//! Czas dopasowania rzędnych na prawdziwym pliku GESUT (poza repozytorium):
//! `cargo test --release -p pikieta-gml --test wysokosci -- --ignored --nocapture`.

#[test]
#[ignore]
fn real_gesut_heights_are_fast() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../test_gml/040102_1_gesut_.gml"
    );
    let bytes = std::fs::read(path).unwrap();
    let t0 = std::time::Instant::now();
    let doc = pikieta_gml::GmlDocument::parse_bytes(&bytes).unwrap();
    eprintln!("parse {:?}, {} obiektów", t0.elapsed(), doc.features.len());
    let t0 = std::time::Instant::now();
    let h = doc.heights();
    eprintln!("heights {:?}: {}", t0.elapsed(), h.len());
    let t0 = std::time::Instant::now();
    let b = doc.solid_buffer(None, None, &|_| false);
    eprintln!("solid {:?}: {} B", t0.elapsed(), b.len());
    assert!(t0.elapsed().as_secs() < 20);
}
