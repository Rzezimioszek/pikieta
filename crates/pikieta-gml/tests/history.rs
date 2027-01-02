//! Historia wersji przy zapisie: zmiana, usunięcie i dodanie według standardu z 2021 r.

use pikieta_gml::{history::Work, GmlDocument};
use serde_json::{json, Value};

const AT: &str = "2026-05-06T07:08:09";

fn standard() -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../app/src/lib/gml2021/standard.json"
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}
fn height(n: usize) -> String {
    format!(
        r#"<ges:GES_Rzedna gml:id="R{n}"><ges:idIIP><ges:GES_IdentyfikatorIIP><ges:lokalnyId>11111111-2222-3333-4444-55555555555{n}</ges:lokalnyId><ges:przestrzenNazw>PL.PZGiK.1234.GESUT</ges:przestrzenNazw><ges:wersjaId>2020-01-01T10:00:00</ges:wersjaId></ges:GES_IdentyfikatorIIP></ges:idIIP><ges:startObiekt>2020-01-01T10:00:00</ges:startObiekt><ges:startWersjaObiekt>2020-01-01T10:00:00</ges:startWersjaObiekt><ges:zrodlo>O</ges:zrodlo><ges:dataPrzyjeciaDoZasobu>2020-02-02</ges:dataPrzyjeciaDoZasobu><ges:geometria><gml:Point gml:id="g{n}" srsName="urn:ogc:def:crs:EPSG::2178"><gml:pos>5788400.00 750080{n}.00</gml:pos></gml:Point></ges:geometria><ges:rzedna>10{n}.00</ges:rzedna></ges:GES_Rzedna>"#
    )
}
fn file(one_member: bool) -> String {
    let body: String = (1..=4)
        .map(|n| {
            if one_member {
                height(n)
            } else {
                format!("<gml:featureMember>{}</gml:featureMember>\n", height(n))
            }
        })
        .collect();
    let body = if one_member {
        format!("<gml:featureMembers>{body}</gml:featureMembers>")
    } else {
        body
    };
    format!(
        r#"<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:ges="geodezyjnaEwidencjaSieciUzbrojeniaTerenu:1.0">{body}</gml:FeatureCollection>"#
    )
}
fn work(archive: bool, only: bool) -> Work<'static> {
    Work {
        at: AT,
        survey: "P.1234.2026.1",
        archive,
        only,
    }
}
fn props(d: &GmlDocument, i: usize) -> std::collections::HashMap<String, String> {
    d.properties(i)
        .into_iter()
        .map(|p| (p.key, p.value))
        .collect()
}

#[test]
fn history_follows_the_regulation() {
    for one in [false, true] {
        let source = file(one);
        let mut d = GmlDocument::parse(&source).unwrap();
        assert_eq!(d.changes(), json!([]));
        // Dwie poprawki to jedna wersja; cofnięta poprawka nie zostawia śladu.
        d.set_property(0, "rzedna", "111.11").unwrap();
        d.set_property(0, "rzedna", "112.22").unwrap();
        d.set_property(1, "rzedna", "1").unwrap();
        d.set_property(1, "rzedna", "102.00").unwrap();
        d.delete_feature(2).unwrap();
        let c = d.copy_feature(3).unwrap();
        let list = d.changes();
        let short: Vec<Value> = list
            .as_array()
            .unwrap()
            .iter()
            .map(|x| json!([x["i"], x["k"], x["f"]]))
            .collect();
        assert_eq!(
            json!(short),
            json!([[0, "c", ["rzedna"]], [2, "d", []], [c, "a", []]])
        );
        assert_eq!(list[1]["id"], "R3");

        let now = d.to_xml();
        for only in [false, true] {
            let out = d.with_history(&work(true, only)).unwrap();
            assert_eq!(d.to_xml(), now, "zapis nie zmienia dokumentu");
            let r = GmlDocument::parse_bytes(&out).unwrap();
            let at = |id: &str| {
                let hits: Vec<usize> = (0..r.features.len())
                    .filter(|&i| r.features[i].id == id)
                    .collect();
                assert_eq!(hits.len(), 1, "{id}");
                props(&r, hits[0])
            };
            assert_eq!(r.features.len(), if only { 4 } else { 6 });
            let (new, old, gone) = (at("R1"), at("R1_do_2026-05-06T07-08-09"), at("R3"));
            // Początek nowej wersji to koniec poprzedniej, a obiekt ma dalej ten sam początek.
            assert_eq!(new["startWersjaObiekt"], AT);
            assert_eq!(old["koniecWersjaObiekt"], AT);
            assert_eq!(new["startObiekt"], old["startObiekt"]);
            assert_eq!(new["idIIP.wersjaId"], AT);
            assert_eq!(new["idIIP.lokalnyId"], old["idIIP.lokalnyId"]);
            assert_eq!(
                (new["rzedna"].as_str(), old["rzedna"].as_str()),
                ("112.22", "101.00")
            );
            assert_eq!(new["numerOperatu"], "P.1234.2026.1");
            assert!(
                !new.contains_key("dataPrzyjeciaDoZasobu") && !old.contains_key("koniecObiekt")
            );
            // Usunięty: koniec wersji równy końcowi obiektu.
            assert_eq!(gone["koniecWersjaObiekt"], AT);
            assert_eq!(gone["koniecObiekt"], AT);
            let found = r.conform(&standard()).unwrap();
            assert_eq!(found["found"], json!([]));
            assert_eq!(found["archived"], 2);
        }
        let plain = d.with_history(&work(false, true)).unwrap();
        assert_eq!(GmlDocument::parse_bytes(&plain).unwrap().features.len(), 3);
    }
}

#[test]
fn revert_and_settle() {
    let source = file(false);
    let mut d = GmlDocument::parse(&source).unwrap();
    d.set_geometry_geojson(
        0,
        r#"{"type":"Point","coordinates":[7500900,5788500]}"#,
        Some(2178),
    )
    .unwrap();
    assert_eq!(d.changes()[0]["f"], json!(["geometria"]));
    let moved = d.to_xml();
    d.revert(0).unwrap();
    assert_eq!(d.to_xml(), source);
    assert_eq!(d.changes(), json!([]));
    d.unrevert(0).unwrap();
    assert_eq!(d.to_xml(), moved);
    // Chwila zmiany musi być późniejsza niż początek wersji.
    let early = Work {
        at: "2019-01-01T00:00:00",
        ..work(true, false)
    };
    assert!(d.with_history(&early).unwrap_err().contains("R1"));
    d.delete_feature(1).unwrap();
    d.settle();
    assert_eq!(d.changes(), json!([]));
    d.set_property(2, "rzedna", "5").unwrap();
    assert_eq!(d.changes().as_array().unwrap().len(), 1);
    // Cofnięcie usunięcia po zapisie: w pliku na dysku tego obiektu już nie ma.
    d.restore_feature(1).unwrap();
    assert_eq!(d.changes()[0]["k"], "a");
    assert_eq!(d.changes()[0]["id"], "R2");
}
