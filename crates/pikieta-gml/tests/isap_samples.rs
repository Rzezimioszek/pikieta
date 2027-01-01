//! Przykładowe pliki GML z folderu `isap` (planowanie przestrzenne APP 1.0 i 2.0):
//! odczyt bez błędów geometrii, zapis bajt w bajt i kody znaków wydzieleń.

use pikieta_gml::GmlDocument;
use std::path::Path;

#[test]
fn isap_sample_files_round_trip() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../isap");
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return;
    };
    let mut checked = 0;
    for e in entries.flatten() {
        let path = e.path();
        let ext = path
            .extension()
            .and_then(|x| x.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if ext != "gml" {
            continue;
        }
        let text = std::fs::read_to_string(&path).unwrap();
        let doc = GmlDocument::parse(&text).unwrap_or_else(|e| panic!("{}: {e:?}", path.display()));
        assert_eq!(
            doc.to_xml(),
            text,
            "{}: zapis różni się od odczytu",
            path.display()
        );
        for f in &doc.features {
            assert!(
                f.geometry_error.is_none(),
                "{}: {} {:?}",
                path.display(),
                f.id,
                f.geometry_error
            );
        }
        // Każdy plik APP ma akt planowania z zasięgiem.
        assert!(
            doc.features
                .iter()
                .any(|f| f.code == "APP-AKT" && f.geometry.is_some()),
            "{}: brak zasięgu aktu planowania",
            path.display()
        );
        checked += 1;
    }
    assert!(
        checked == 0 || checked >= 10,
        "sprawdzono tylko {checked} plików"
    );
}

/// Kontrola na prawdziwych plikach (git ich nie ma): liczby, odchyłka i niezmienność reszty pliku.
/// `cargo test --release -p pikieta-gml --test isap_samples real_control -- --ignored --nocapture`
#[test]
#[ignore]
fn real_control() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../test_gml");
    for e in std::fs::read_dir(dir).unwrap().flatten() {
        let path = e.path();
        if !path
            .extension()
            .is_some_and(|x| x.eq_ignore_ascii_case("gml"))
        {
            continue;
        }
        let bytes = std::fs::read(&path).unwrap();
        let Ok(mut d) = pikieta_gml::GmlDocument::parse_bytes(&bytes) else {
            continue;
        };
        let before = d.to_xml();
        let t = std::time::Instant::now();
        let r = d.control(&pikieta_gml::links::Links::new(&d));
        let sum = |k: usize| -> u64 {
            let l = r["arcs"].as_array().unwrap();
            l.iter().map(|a| a[k].as_u64().unwrap()).sum()
        };
        let n = |k: &str| r[k].as_array().unwrap().len();
        println!(
            "{}: łuki {} i okręgi {} w {} obiektach; rzędne {}; pola {}; {} ({:?})",
            path.file_name().unwrap().to_string_lossy(),
            sum(1),
            sum(2),
            n("arcs"),
            n("heights"),
            n("areas"),
            r["checked"],
            t.elapsed()
        );
        let arcs: Vec<usize> = r["arcs"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| a[0].as_u64().unwrap() as usize)
            .collect();
        let t = std::time::Instant::now();
        for &i in &arcs {
            if let Err(why) = d.straighten(i, 0.01) {
                println!("  {i}: {why}");
            }
        }
        println!("  same zamiany: {:?}", t.elapsed());
        if !arcs.is_empty() {
            let after = d.to_xml();
            let (a, b): (Vec<&str>, Vec<&str>) =
                (before.lines().collect(), after.lines().collect());
            println!(
                "  zamiana {:?}, bajtów {} → {}, wierszy {} → {}",
                t.elapsed(),
                before.len(),
                after.len(),
                a.len(),
                b.len()
            );
            for name in ["Arc", "Circle"] {
                assert!(!after.contains(&format!("<gml:{name}")));
            }
            for &i in &arcs {
                d.unstraighten(i).unwrap();
            }
            assert!(d.to_xml() == before);
        }
    }
}
