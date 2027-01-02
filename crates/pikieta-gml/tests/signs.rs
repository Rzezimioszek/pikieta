//! Dane do znaków umownych: pola, polilinie kierunkowe, opisy, obroty i sieć rzędnej.
use pikieta_gml::{links::Links, GmlDocument};
use serde_json::json;

const XML: &str = r##"<?xml version="1.0" encoding="UTF-8"?>
<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:ges="geodezyjnaEwidencjaSieciUzbrojeniaTerenu:1.0"
  xmlns:ot="bazaDanychObiektowTopograficznych500:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" gml:id="k">
  <gml:featureMember><ges:GES_PrzewodWodociagowy gml:id="W1">
    <ges:geometria><gml:LineString gml:id="a" srsName="urn:ogc:def:crs:EPSG::2178"><gml:posList>10 20 10 40</gml:posList></gml:LineString></ges:geometria>
    <ges:rzednaObiektu xlink:href="#R1"/><ges:typPrzewodu>o</ges:typPrzewodu><ges:srednica>100</ges:srednica>
  </ges:GES_PrzewodWodociagowy></gml:featureMember>
  <gml:featureMember><ges:GES_Rzedna gml:id="R1">
    <ges:geometria><gml:Point gml:id="b" srsName="urn:ogc:def:crs:EPSG::2178"><gml:pos>10 30</gml:pos></gml:Point></ges:geometria><ges:rzedna>99.10</ges:rzedna>
  </ges:GES_Rzedna></gml:featureMember>
  <gml:featureMember><ot:OT_Komunikacja gml:id="S1">
    <ot:geometria><gml:Point gml:id="c" srsName="urn:ogc:def:crs:EPSG::2178"><gml:pos>0 0</gml:pos></gml:Point></ot:geometria>
    <ot:rodzajObiektu>s</ot:rodzajObiektu>
    <ot:poliliniaKierunkowa><gml:LineString gml:id="d" srsName="urn:ogc:def:crs:EPSG::2178"><gml:posList>1 2 3 4</gml:posList></gml:LineString></ot:poliliniaKierunkowa>
  </ot:OT_Komunikacja></gml:featureMember>
  <gml:featureMember><ges:PrezentacjaGraficzna gml:id="P1"><ges:kodObiektu>SUWP</ges:kodObiektu><ges:katObrotu>0.5</ges:katObrotu>
    <ges:etykieta><ges:Etykieta>
      <ges:geometria><gml:Point gml:id="e" srsName="urn:ogc:def:crs:EPSG::2178"><gml:pos>11 31</gml:pos></gml:Point></ges:geometria>
      <ges:justyfikacja>1</ges:justyfikacja>
      <ges:odnosnik><gml:Point gml:id="f" srsName="urn:ogc:def:crs:EPSG::2178"><gml:pos>10 30</gml:pos></gml:Point></ges:odnosnik>
    </ges:Etykieta></ges:etykieta><ges:obiektPrzedstawiany xlink:href="#R1"/>
  </ges:PrezentacjaGraficzna></gml:featureMember>
</gml:FeatureCollection>"##;

#[test]
fn sign_data_has_fields_shapes_and_texts() {
    let mut d = GmlDocument::parse(XML).unwrap();
    let names = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let r = d.sign_data(
        &[0, 2, 99],
        &names(&["srednica", "rodzajObiektu"]),
        &names(&["poliliniaKierunkowa"]),
        None,
    );
    assert_eq!(r[0]["p"], json!({"srednica": "100"}));
    assert_eq!(
        r[1],
        json!({"p": {"rodzajObiektu": "s"}, "g": {"poliliniaKierunkowa": [[[2.0, 1.0], [4.0, 3.0]]]}})
    );
    assert!(r[2].is_null());
    // Opis nie jest znakiem obiektu, który opisuje.
    assert_eq!(d.features[3].code, "");
    let links = Links::new(&d);
    let i = d.sign_index(&links, None);
    assert_eq!(i["nets"], json!([[1, "W"]]));
    assert_eq!(i["turns"], json!([[1, 0.5]]));
    assert_eq!(
        i["texts"],
        json!([{"f": 3, "n": 0, "t": 1, "x": 31.0, "y": 11.0, "s": "", "j": 1, "a": 0.5, "o": [30.0, 10.0]}])
    );
    // Przesunięty i obrócony opis: zmienia się tylko miejsce i kąt.
    let before = names(&["katObrotu"]);
    let xml = d.moved_label(3, 0, Some([40.0, 20.0]), 0.25, None).unwrap();
    d.replace_field(3, "etykieta", &before, &xml).unwrap();
    assert_eq!(
        d.sign_index(&links, None)["texts"],
        json!([{"f": 3, "n": 0, "t": 1, "x": 40.0, "y": 20.0, "s": "", "j": 1, "a": 0.25, "o": [30.0, 10.0]}])
    );
    let none = d.moved_label(3, 0, None, 0.0, None).unwrap();
    d.replace_field(3, "etykieta", &before, &none).unwrap();
    assert_eq!(d.sign_index(&links, None)["texts"], json!([]));
    d.replace_field(3, "etykieta", &before, &xml).unwrap();
    // Opis usuniętego obiektu nie ma już celu ani treści, więc program go nie rysuje.
    d.delete_feature(1).unwrap();
    assert!(d.sign_index(&Links::new(&d), None)["texts"][0]["t"].is_null());
}
