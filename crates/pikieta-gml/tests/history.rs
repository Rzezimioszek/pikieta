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
            // Nowy obiekt zaczyna się wtedy, gdy kończą się zmienione i usunięte.
            let added = at(&format!("R4_k{c}"));
            assert_eq!(added["startObiekt"], AT);
            assert_eq!(added["startWersjaObiekt"], AT);
            assert_eq!(added["idIIP.wersjaId"], AT);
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
    // Geometria wpisana z powrotem innym zapisem liczb nie jest zmianą.
    for (x, left) in [("7500802", 1), ("7500801", 0)] {
        let g = format!(r#"{{"type":"Point","coordinates":[{x},5788400]}}"#);
        d.set_geometry_geojson(1, &g.replace("7500802", "7500803"), Some(2178))
            .unwrap();
        if left == 0 {
            let back = r#"{"type":"Point","coordinates":[7500802,5788400]}"#;
            d.set_geometry_geojson(1, back, Some(2178)).unwrap();
        }
        assert_eq!(d.changes().as_array().unwrap().len(), left);
    }
    d.unrevert(0).unwrap();
    d.revert(0).unwrap();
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

#[test]
fn relations_around_a_parcel() {
    use pikieta_gml::links::Links;
    let point = |n: usize, x: f64, y: f64| {
        format!(
            r#"<e:EGB_PunktGraniczny gml:id="P{n}"><e:geometria><gml:Point><gml:pos>{x} {y}</gml:pos></gml:Point></e:geometria></e:EGB_PunktGraniczny>"#
        )
    };
    let text = format!(
        r##"<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:e="ewidencjaGruntowIBudynkow:1.0"><gml:featureMembers>{}{}{}{}{}<e:EGB_DzialkaEwidencyjna gml:id="D"><e:geometria><gml:Polygon srsName="EPSG:2178"><gml:exterior><gml:LinearRing><gml:posList>5788000 7500000 5788010 7500000 5788010 7500010 5788000 7500010 5788000 7500000</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></e:geometria><e:punktGranicyDzialki xlink:href="#P0"/></e:EGB_DzialkaEwidencyjna><e:EGB_Budynek gml:id="B"><e:geometria><gml:Polygon srsName="EPSG:2178"><gml:exterior><gml:LinearRing><gml:posList>5788002 7500002 5788004 7500002 5788004 7500004 5788002 7500002</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></e:geometria><e:dzialkaZabudowana xlink:href="D"/></e:EGB_Budynek></gml:featureMembers></gml:FeatureCollection>"##,
        point(0, 5788000.0, 7500000.0),
        point(1, 5788010.0, 7500010.0),
        point(2, 5788010.0, 7500000.0),
        point(3, 5788000.0, 7500010.001),
        point(4, 5788005.0, 7500005.0),
    );
    let mut d = GmlDocument::parse(&text).unwrap();
    let of = |c: &str| vec![c.to_string()];
    // Punkty w kolejności wierzchołków; środkowy nie leży na granicy.
    assert_eq!(d.by_place(5, &of("EGB_PunktGraniczny"), 0.01), [0, 2, 1, 3]);
    assert_eq!(d.by_place(6, &of("EGB_DzialkaEwidencyjna"), 0.01), [5]);
    assert_eq!(d.by_place(5, &of("EGB_Budynek"), 0.01), [6]);
    let l = Links::new(&d);
    assert_eq!(d.referrers(&l, &[5]), [6]);
    assert!(d.referrers(&l, &[5, 6]).is_empty());
    assert!(d.dangling().is_empty());
    // Wielobok bez gml:id odsunięty i wpisany z powrotem nie jest zmianą.
    let shape = |x: i64| {
        json!({"type": "Polygon", "coordinates": [[[7500000, 5788000], [7500000, 5788010], [x, 5788010], [x, 5788000], [7500000, 5788000]]]}).to_string()
    };
    for (x, left) in [(7500012, 1), (7500010, 0)] {
        d.set_geometry_geojson(5, &shape(x), Some(2178)).unwrap();
        assert_eq!(d.changes().as_array().unwrap().len(), left, "{x}");
    }
    // Inna zmiana obok: geometria dalej nie figuruje na liście.
    d.set_geometry_geojson(
        0,
        r#"{"type":"Point","coordinates":[7500001,5788000]}"#,
        Some(2178),
    )
    .unwrap();
    assert_eq!(d.changes()[0]["f"], json!(["geometria"]));
    d.delete_feature(5).unwrap();
    assert_eq!(
        d.dangling(),
        [(6, "dzialkaZabudowana".to_string(), "D".to_string())]
    );
}
