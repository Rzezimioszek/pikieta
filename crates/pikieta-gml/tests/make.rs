//! Nowe obiekty i pola według standardu z 2021 r.

use pikieta_gml::GmlDocument;
use serde_json::{json, Value};

const GES: &str = "geodezyjnaEwidencjaSieciUzbrojeniaTerenu:1.0";
const GML: &str = "http://www.opengis.net/gml/3.2";

fn standard() -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../app/src/lib/gml2021/standard.json"
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}
fn wrap(body: &str) -> String {
    format!(
        r#"<x xmlns:ges="{GES}" xmlns:gml="{GML}" xmlns:xlink="http://www.w3.org/1999/xlink">{body}</x>"#
    )
}
fn height(n: usize) -> String {
    wrap(&format!(
        r#"<ges:GES_Rzedna gml:id="R{n}"><ges:idIIP><ges:GES_IdentyfikatorIIP><ges:lokalnyId>11111111-2222-3333-4444-55555555555{n}</ges:lokalnyId><ges:przestrzenNazw>PL.PZGiK.1234.GESUT</ges:przestrzenNazw></ges:GES_IdentyfikatorIIP></ges:idIIP><ges:startObiekt>2026-01-01T10:00:00</ges:startObiekt><ges:startWersjaObiekt>2026-01-01T10:00:00</ges:startWersjaObiekt><ges:zrodlo>O</ges:zrodlo><ges:geometria/><ges:rzedna>101.25</ges:rzedna></ges:GES_Rzedna>"#
    ))
}
const POINT: &str = r#"{"type":"Point","coordinates":[7500800.123,5788400.456]}"#;

/// Obiekt w pliku, zapis i ponowny odczyt: zgodny ze standardem i w dobrym miejscu.
fn add_to(file: &str) -> String {
    let mut d = GmlDocument::parse(file).unwrap();
    let had = d.features.len();
    for n in 1..=2 {
        assert_eq!(
            d.insert_object(&height(n), POINT, Some(2178)).unwrap(),
            had + n - 1
        );
    }
    assert!(d.insert_object(&height(1), POINT, Some(2178)).is_err());
    let out = d.to_xml();
    let again = GmlDocument::parse(&out).unwrap();
    assert_eq!(again.features.len(), had + 2, "{out}");
    for i in had..had + 2 {
        let g: Value =
            serde_json::from_str(&again.geometry_geojson(i, Some(2178), false).unwrap()).unwrap();
        assert_eq!(g["coordinates"], json!([7500800.12, 5788400.46]));
        assert_eq!(again.features[i].class, "GES_Rzedna");
    }
    let r = again.conform(&standard()).unwrap();
    assert_eq!(r["found"], json!([]), "{out}");
    // Cofnięcie i ponowienie nie gubi drugiego obiektu.
    d.delete_feature(had).unwrap();
    d.insert_object(&height(3), POINT, Some(2178)).unwrap();
    d.restore_feature(had).unwrap();
    assert_eq!(
        GmlDocument::parse(&d.to_xml()).unwrap().features.len(),
        had + 3
    );
    out
}

#[test]
fn object_fits_each_kind_of_file() {
    let empty = add_to(&format!(
        r#"<gml:FeatureCollection xmlns:gml="{GML}" gml:id="k"/>"#
    ));
    assert!(empty.contains("EPSG::2178"));
    // Cudzy przedrostek i jeden wspólny pojemnik.
    let other = add_to(&format!(
        r#"<g:FeatureCollection xmlns:g="{GML}" xmlns:ges2021="{GES}" xmlns:ges="inna"><g:featureMembers></g:featureMembers></g:FeatureCollection>"#
    ));
    assert!(other.contains("<ges2021:GES_Rzedna g:id=\"R1\">") && !other.contains("<ges:"));
    // Domyślna przestrzeń nazw: elementy bez przedrostka, a `gml:id` z przedrostkiem.
    let plain = add_to(&format!(
        r#"<FeatureCollection xmlns="{GML}" xmlns:q="{GES}"></FeatureCollection>"#
    ));
    assert!(plain.contains("<q:GES_Rzedna gml:id=\"R1\">"));
}

#[test]
fn field_goes_to_its_place_and_back() {
    let mut d = GmlDocument::parse(&format!(
        r#"<gml:FeatureCollection xmlns:gml="{GML}" xmlns:a="{GES}"/>"#
    ))
    .unwrap();
    let i = d.insert_object(&height(1), POINT, Some(2178)).unwrap();
    let start = d.to_xml();
    let before: Vec<String> = ["idIIP", "startObiekt", "startWersjaObiekt", "zrodlo"]
        .map(String::from)
        .into();
    let set = |d: &mut GmlDocument, xml: &str| {
        d.replace_field(i, "dataPrzyjeciaDoZasobu", &before, xml)
            .unwrap()
    };
    let none = set(
        &mut d,
        &wrap("<ges:dataPrzyjeciaDoZasobu>2026-02-03</ges:dataPrzyjeciaDoZasobu>"),
    );
    assert!(d
        .to_xml()
        .contains("</a:zrodlo><a:dataPrzyjeciaDoZasobu>2026-02-03<"));
    assert_eq!(d.conform(&standard()).unwrap()["found"], json!([]));
    let fields = d.object_fields(i).unwrap()["fields"].clone();
    let f = |n: &str| {
        fields
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["n"] == n)
            .cloned()
    };
    assert_eq!(d.object_fields(i).unwrap()["ns"], GES);
    assert_eq!(f("dataPrzyjeciaDoZasobu").unwrap()["t"], "2026-02-03");
    assert_eq!(
        f("idIIP").unwrap()["c"][1],
        json!(["przestrzenNazw", "PL.PZGiK.1234.GESUT"])
    );
    assert!(f("geometria").is_none());
    let was = set(&mut d, &none);
    assert_eq!(d.to_xml(), start);
    set(&mut d, &was);
    assert!(d.to_xml().contains("2026-02-03"));
    assert!(d
        .replace_field(i, "zrodlo", &[], &wrap("<ges:status>i</ges:status>"))
        .is_err());
}
