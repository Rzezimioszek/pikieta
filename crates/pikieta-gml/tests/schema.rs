//! Kontrola według standardu z 2021 r.: plik poprawny nie ma uwag, a każdy celowy błąd jest wykryty.

use pikieta_gml::GmlDocument;
use serde_json::Value;

fn standard() -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../app/src/lib/gml2021/standard.json"
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

const HEIGHT: &str = r##"<ges:GES_Rzedna gml:id="R1">
  <ges:idIIP><ges:GES_IdentyfikatorIIP><ges:lokalnyId>11111111-2222-3333-4444-555555555555</ges:lokalnyId><ges:przestrzenNazw>PL.PZGiK.1234.GESUT</ges:przestrzenNazw></ges:GES_IdentyfikatorIIP></ges:idIIP>
  <ges:startObiekt>2024-02-29T10:00:00+01:00</ges:startObiekt>
  <ges:startWersjaObiekt>2024-02-29T10:00:00.5Z</ges:startWersjaObiekt>
  <ges:zrodlo>O</ges:zrodlo>
  <ges:geometria><gml:Point gml:id="R1.g" srsName="EPSG:2178"><gml:pos>5788400 7500800</gml:pos></gml:Point></ges:geometria>
  ##</ges:GES_Rzedna>"##;
const PIPE: &str = r##"<ges:GES_PrzewodWodociagowy gml:id="W1">
  <ges:idIIP><ges:GES_IdentyfikatorIIP><ges:lokalnyId>11111111-2222-3333-4444-555555555556</ges:lokalnyId><ges:przestrzenNazw>PL.PZGiK.1234.GESUT</ges:przestrzenNazw></ges:GES_IdentyfikatorIIP></ges:idIIP>
  <ges:startObiekt>2024-02-29T10:00:00</ges:startObiekt>
  <ges:startWersjaObiekt>2024-02-29T10:00:00</ges:startWersjaObiekt>
  <ges:zrodlo>O</ges:zrodlo>
  <ges:status>i</ges:status>
  <ges:rzednaObiektu xlink:href="#R1"/>
  <ges:geometria><gml:LineString gml:id="W1.g" srsName="EPSG:2178"><gml:posList>5788400 7500800 5788500 7500800</gml:posList></gml:LineString></ges:geometria>
  <ges:srednica>110</ges:srednica>
</ges:GES_PrzewodWodociagowy>"##;

fn file(change: &[(&str, &str)]) -> Vec<String> {
    let mut body = format!("{}{}", HEIGHT.replace("##", ""), PIPE);
    for (a, b) in change {
        assert!(body.contains(a), "{a}");
        body = body.replacen(a, b, 1);
    }
    let xml = format!(
        r#"<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:ges="geodezyjnaEwidencjaSieciUzbrojeniaTerenu:1.0"><gml:featureMembers>{body}</gml:featureMembers></gml:FeatureCollection>"#
    );
    let r = GmlDocument::parse(&xml)
        .unwrap()
        .conform(&standard())
        .unwrap();
    r["found"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| {
            format!(
                "{}.{} {} {}",
                f["c"].as_str().unwrap(),
                f["f"].as_str().unwrap(),
                f["k"].as_str().unwrap(),
                f["v"].as_str().unwrap()
            )
            .trim_end()
            .to_string()
        })
        .collect()
}

#[test]
fn every_planted_error_is_found() {
    const W: &str = "GES_PrzewodWodociagowy";
    // Pola wymagane przez opis, a nie przez ten test: gdyby wzór był niepełny, pokaże to pierwsza lista.
    let clean = file(&[]);
    assert_eq!(clean, Vec::<String>::new());
    let one = |a: &str, b: &str| file(&[(a, b)]);
    assert_eq!(
        one("<ges:status>i</ges:status>", ""),
        [format!("{W}.status missing")]
    );
    assert_eq!(
        one("<ges:status>i<", "<ges:status>zly<"),
        [format!("{W}.status list zly")]
    );
    assert_eq!(
        one("<ges:srednica>110<", "<ges:srednica>11,5<"),
        [format!("{W}.srednica type 11,5")]
    );
    assert_eq!(
        one("<ges:srednica>110<", "<ges:srednica><"),
        [format!("{W}.srednica empty")]
    );
    assert_eq!(
        one(
            "<ges:srednica>110</ges:srednica>",
            "<ges:srednica>110</ges:srednica><ges:srednica>90</ges:srednica>"
        ),
        [format!("{W}.srednica many 1")]
    );
    assert_eq!(
        one(
            "<ges:srednica>110</ges:srednica>",
            "<ges:kolor>czarny</ges:kolor>"
        ),
        [format!("{W}.kolor unknown")]
    );
    assert_eq!(
        one("2024-02-29T10:00:00<", "2023-02-29T10:00:00<"),
        [format!("{W}.startObiekt type 2023-02-29T10:00:00")]
    );
    assert_eq!(
        one("555555555556", "55555555555"),
        [format!("{W}.idIIP.lokalnyId type")]
    );
    assert_eq!(one("#R1", "#R2"), [format!("{W}.rzednaObiektu ref")]);
    assert_eq!(one("#R1", "#W1"), [format!("{W}.rzednaObiektu class {W}")]);
    assert_eq!(
        file(&[
            ("gml:Point ", "gml:LineString "),
            ("/gml:Point>", "/gml:LineString>"),
            (
                "<gml:pos>5788400 7500800</gml:pos>",
                "<gml:posList>5788400 7500800 5788401 7500801</gml:posList>"
            )
        ]),
        ["GES_Rzedna.geometria geometry LineString"]
    );
    assert_eq!(
        file(&[
            ("<ges:status>i</ges:status>", ""),
            ("<ges:srednica>", "<ges:status>i</ges:status><ges:srednica>")
        ]),
        [format!("{W}.status order")]
    );
    assert_eq!(
        file(&[
            ("GES_PrzewodWodociagowy ", "GES_Przewod "),
            ("/ges:GES_PrzewodWodociagowy", "/ges:GES_Przewod")
        ]),
        ["GES_Przewod. noclass"]
    );
}

/// Prawdziwe pliki (git ich nie ma):
/// `cargo test --release -p pikieta-gml --test schema real_files -- --ignored --nocapture`
#[test]
#[ignore]
fn real_files() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../test_gml");
    for e in std::fs::read_dir(dir).unwrap().flatten() {
        let Ok(d) = GmlDocument::parse_bytes(&std::fs::read(e.path()).unwrap()) else {
            continue;
        };
        let t = std::time::Instant::now();
        let r = d.conform(&standard()).unwrap();
        println!(
            "\n== {} {} archiwalnych {} ({:?})",
            e.file_name().to_string_lossy(),
            r["bases"],
            r["archived"],
            t.elapsed()
        );
        for f in r["found"].as_array().unwrap().iter().take(45) {
            println!("{:>8} {} {}.{} {}", f["n"], f["k"], f["c"], f["f"], f["v"]);
        }
    }
}
