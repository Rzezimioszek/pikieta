use super::*;

const EGIB: &str = include_str!("../tests/data/egib-przyklad.gml");

fn doc() -> GmlDocument {
    GmlDocument::parse(EGIB).unwrap()
}

fn find<'a>(d: &'a GmlDocument, id: &str) -> &'a Feature {
    d.features.iter().find(|f| f.id == id).unwrap()
}

fn prop(d: &GmlDocument, id: &str, key: &str) -> Option<String> {
    let i = d.features.iter().position(|f| f.id == id).unwrap();
    d.property(i, key)
}

#[test]
fn unchanged_export_is_identical() {
    assert_eq!(doc().to_xml(), EGIB);
}

#[test]
fn finds_egib_features() {
    let d = doc();
    let classes: Vec<&str> = d.features.iter().map(|f| f.class.as_str()).collect();
    assert_eq!(classes.len(), 12);
    let count = |c: &str| classes.iter().filter(|x| **x == c).count();
    assert_eq!(count("EGB_DzialkaEwidencyjna"), 2);
    assert_eq!(count("EGB_PunktGraniczny"), 6);
    assert_eq!(count("EGB_Budynek"), 1);
    assert_eq!(count("EGB_ObrebEwidencyjny"), 1);
    assert_eq!(d.srs().as_deref(), Some("urn:ogc:def:crs:EPSG::2178"));
    assert_eq!(
        d.issues,
        vec![Issue {
            severity: Severity::Info,
            feature: None,
            message: "1 odwołań do obiektów spoza pliku (nie sprawdzono).".into(),
        }]
    );
}

#[test]
fn parcel_attributes_and_label() {
    let d = doc();
    let f = find(&d, "TEST.Dz.12_1");
    assert_eq!(f.label, "12/1");
    let p = |k: &str| prop(&d, "TEST.Dz.12_1", k);
    assert_eq!(p("idDzialki").as_deref(), Some("999999_9.0101.12/1"));
    assert_eq!(p("idIIP.lokalnyId").as_deref(), Some("dz-12-1"));
    assert_eq!(p("klasouzytekWGranicachDzialki.OFU").as_deref(), Some("B"));
    assert_eq!(p("lokalizacjaDzialki").as_deref(), Some("#TEST.Obreb.0101"));
    assert_eq!(
        p("punktGranicyDzialki").as_deref(),
        Some("#TEST.PG.1; #TEST.PG.2; #TEST.PG.3; #TEST.PG.4")
    );
    assert_eq!(p("uwagi").as_deref(), Some("Opis z <nawiasami> & znakami"));
    assert_eq!(
        prop(&d, "TEST.Obreb.0101", "nazwaWlasna").as_deref(),
        Some("Obręb Testowy & Przykładowy")
    );
    assert_eq!(prop(&d, "TEST.Dz.12_2", "numerKW").as_deref(), Some(""));
    assert_eq!(find(&d, "TEST.PG.3").label, "103");
}

#[test]
fn geometries() {
    let d = doc();
    let parcel = find(&d, "TEST.Dz.12_1").geometry.as_ref().unwrap();
    assert_eq!(parcel.rings()[0][1], [5788500.0, 7500800.0]);
    let building = find(&d, "TEST.Bud.1").geometry.as_ref().unwrap();
    assert_eq!(building.rings().len(), 2);
    let contour = find(&d, "TEST.KU.1").geometry.as_ref().unwrap();
    let ring = &contour.rings()[0];
    assert!(ring.len() > 20, "łuk powinien być zagęszczony");
    assert_eq!(ring.first(), ring.last());
    let class3d = find(&d, "TEST.KK.1").geometry.as_ref().unwrap();
    assert_eq!(class3d.rings()[0][2], [5788500.0, 7501000.0]);
    assert_eq!(
        find(&d, "TEST.PG.5").geometry,
        Some(Geometry::Point([5788500.0, 7501000.0]))
    );
}

#[test]
fn editing_changes_only_that_element() {
    let mut d = doc();
    let i = d
        .features
        .iter()
        .position(|f| f.id == "TEST.Dz.12_2")
        .unwrap();
    d.set_property(i, "numerKW", "TE1S/00099999/1").unwrap();
    d.set_property(i, "idDzialki", "999999_9.0101.12/3")
        .unwrap();
    assert_eq!(d.features[i].label, "12/3");
    assert!(d.set_property(i, "punktGranicyDzialki", "x").is_err());
    assert!(d.set_property(i, "brak", "x").is_err());

    let xml = d.to_xml();
    assert!(xml.contains("<egb:numerKW>TE1S/00099999/1</egb:numerKW>"));
    let changed: Vec<_> = EGIB
        .lines()
        .zip(xml.lines())
        .filter(|(a, b)| a != b)
        .collect();
    assert_eq!(changed.len(), 2, "{changed:#?}");

    let again = GmlDocument::parse(&xml).unwrap();
    assert_eq!(
        prop(&again, "TEST.Dz.12_2", "idDzialki").as_deref(),
        Some("999999_9.0101.12/3")
    );
}

#[test]
fn validation_finds_problems() {
    let bad = EGIB
        .replace("#TEST.PG.5\"", "#TEST.PG.99\"")
        .replace("<gml:pos>5788500.00 7500800.00</gml:pos>", "<gml:pos>5788500.50 7500800.00</gml:pos>")
        .replace("gml:id=\"TEST.PG.6\"", "gml:id=\"TEST.PG.5\"")
        .replace(
            "5788400.00 7500800.00 5788500.00 7500800.00 5788500.00 7500900.00 5788400.00 7500900.00 5788400.00 7500800.00",
            "5788400.00 7500800.00 5788500.00 7500900.00 5788500.00 7500800.00 5788400.00 7500900.00 5788400.00 7500800.00",
        );
    let d = GmlDocument::parse(&bad).unwrap();
    let msgs: Vec<&str> = d.issues.iter().map(|i| i.message.as_str()).collect();
    assert!(
        msgs.iter()
            .any(|m| m.contains("Powtórzony gml:id „TEST.PG.5”")),
        "{msgs:#?}"
    );
    assert!(
        msgs.iter().any(|m| m.contains("„#TEST.PG.99”")),
        "{msgs:#?}"
    );
    assert!(
        msgs.iter()
            .any(|m| m.contains("12/1: boki pierścienia się przecinają")),
        "{msgs:#?}"
    );
    assert!(
        msgs.iter()
            .any(|m| m.contains("punkt graniczny 102 nie leży")),
        "{msgs:#?}"
    );
}

#[test]
fn broken_xml_and_geometry() {
    assert!(GmlDocument::parse("<a><b></a>").is_err());
    let d = GmlDocument::parse(&EGIB.replace(
        "<gml:pos>5788400.00 7501000.00</gml:pos>",
        "<gml:pos>5788400.00 x</gml:pos>",
    ))
    .unwrap();
    let f = find(&d, "TEST.PG.6");
    assert!(f.geometry.is_none());
    assert!(f.geometry_error.as_deref().unwrap().contains("„x”"));
    assert!(d
        .issues
        .iter()
        .any(|i| i.severity == Severity::Error && i.message.contains("106")));
}

#[test]
fn srs_names() {
    assert_eq!(epsg_from_srs("urn:ogc:def:crs:EPSG::2178"), Some(2178));
    assert_eq!(epsg_from_srs("EPSG:2180"), Some(2180));
    assert_eq!(
        epsg_from_srs("http://www.opengis.net/def/crs/EPSG/0/2177"),
        Some(2177)
    );
    assert_eq!(epsg_from_srs("urn:ogc:def:crs:EPSG:6.9:25834"), Some(25834));
    assert_eq!(epsg_from_srs("CRS:84"), None);
}

#[test]
fn points_writer_round_trip() {
    let pts = [
        PointOut {
            id: "1",
            x: 5788400.125,
            y: 7500800.135,
            h: Some(110.5),
            code: "granica & płot",
        },
        PointOut {
            id: "1",
            x: 1.0,
            y: 2.0,
            h: None,
            code: "",
        },
        PointOut {
            id: "S 1/2",
            x: 3.0,
            y: 4.0,
            h: None,
            code: "",
        },
    ];
    let xml = points_to_gml(&pts, 2178, 2, true);
    let d = GmlDocument::parse(&xml).unwrap();
    assert_eq!(d.issues, vec![]);
    assert_eq!(d.features.len(), 3);
    assert_eq!(
        d.features[0].geometry,
        Some(Geometry::Point([5788400.12, 7500800.14]))
    );
    assert_eq!(d.property(0, "kod").as_deref(), Some("granica & płot"));
    assert_eq!(d.property(0, "h").as_deref(), Some("110.50"));
    assert_eq!(d.features[0].label, "1");
    assert_eq!(d.features[1].id, "p.1.2");
    assert_eq!(d.features[2].id, "p.S_1_2");
    assert_eq!(
        epsg_from_srs(d.features[2].srs.as_deref().unwrap()),
        Some(2178)
    );
}

#[test]
fn labels_and_style_variants_follow_egib_wms_rules() {
    let d = doc();
    assert_eq!(find(&d, "TEST.Bud.1").label, "1103");
    assert_eq!(find(&d, "TEST.KU.1").label, "R");
    assert_eq!(find(&d, "TEST.KK.1").label, "RIIIa");
    // PG.1: SPD = 1, ISD = 1, STB = 1 → dokładny, niestabilizowany.
    assert_eq!(find(&d, "TEST.PG.1").variant, VARIANT_ACCURATE);
    // PG.3: SPD = 2 → czerwony.
    assert_eq!(find(&d, "TEST.PG.3").variant, 0);
    let stab = EGIB.replace(
        "<egb:rodzajStabilizacji>2</egb:rodzajStabilizacji>",
        "<egb:rodzajStabilizacji>4</egb:rodzajStabilizacji>",
    );
    let d2 = GmlDocument::parse(&stab).unwrap();
    assert_eq!(
        find(&d2, "TEST.PG.2").variant,
        VARIANT_ACCURATE | VARIANT_STABILIZED
    );
    // Edycja atrybutu przelicza wariant.
    let mut d3 = doc();
    let i = d3
        .features
        .iter()
        .position(|f| f.id == "TEST.PG.3")
        .unwrap();
    d3.set_property(i, "spelnienieWarunkowDokl", "1").unwrap();
    d3.set_property(i, "sposobPozyskania", "1").unwrap();
    assert_eq!(d3.features[i].variant, VARIANT_ACCURATE);
}

#[test]
fn symbol_codes_follow_base_map_catalogue() {
    let d = doc();
    assert_eq!(find(&d, "TEST.Bud.1").code, "EGBU");
    assert_eq!(find(&d, "TEST.KU.1").code, "EGUG");
    assert_eq!(find(&d, "TEST.PG.1").code, "EGPG");

    let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2"
  xmlns:ges="urn:gugik:specyfikacje:gmlas:bazaDanychObiektowTopograficznych500:1.0"
  xmlns:ot="urn:gugik:specyfikacje:gmlas:bazaDanychObiektowTopograficznych500:1.0" gml:id="k">
  <gml:featureMember>
    <ges:GES_PrzewodWodociagowy gml:id="w1">
      <ges:status>p</ges:status><ges:typPrzewodu>r</ges:typPrzewodu><ges:srednica>150</ges:srednica>
      <ges:geometria><gml:LineString gml:id="g1" srsName="EPSG:2178"><gml:posList>0 0 1 1</gml:posList></gml:LineString></ges:geometria>
    </ges:GES_PrzewodWodociagowy>
  </gml:featureMember>
  <gml:featureMember>
    <ges:GES_PrzewodElektroenergetyczny gml:id="e1">
      <ges:status>i</ges:status><ges:przebieg>n</ges:przebieg>
      <ges:geometria><gml:LineString gml:id="g2" srsName="EPSG:2178"><gml:posList>0 0 1 1</gml:posList></gml:LineString></ges:geometria>
    </ges:GES_PrzewodElektroenergetyczny>
  </gml:featureMember>
  <gml:featureMember>
    <ges:GES_UrzadzeniaSiecKanalizacyjna gml:id="k1">
      <ges:status>i</ges:status><ges:rodzajUrzadzenia>s</ges:rodzajUrzadzenia>
      <ges:geometria><gml:Point gml:id="g3" srsName="EPSG:2178"><gml:pos>0 0</gml:pos></gml:Point></ges:geometria>
    </ges:GES_UrzadzeniaSiecKanalizacyjna>
  </gml:featureMember>
  <gml:featureMember>
    <ot:OT_Komunikacja gml:id="j1">
      <ot:rodzajObiektu>j</ot:rodzajObiektu>
      <ot:geometria><gml:Point gml:id="g4" srsName="EPSG:2178"><gml:pos>0 0</gml:pos></gml:Point></ot:geometria>
    </ot:OT_Komunikacja>
  </gml:featureMember>
  <gml:featureMember>
    <ot:OT_Budowle gml:id="d1">
      <ot:kodObiektu>OTDA</ot:kodObiektu><ot:rodzajBudowli>i</ot:rodzajBudowli>
      <ot:geometria><gml:Point gml:id="g5" srsName="EPSG:2178"><gml:pos>0 0</gml:pos></gml:Point></ot:geometria>
    </ot:OT_Budowle>
  </gml:featureMember>
</gml:FeatureCollection>"#;
    let d = GmlDocument::parse(xml).unwrap();
    let w = find(&d, "w1");
    assert_eq!((w.code.as_str(), w.label.as_str()), ("SUWP", "proj. wr150"));
    assert_eq!(w.variant, VARIANT_PLANNED);
    let e = find(&d, "e1");
    assert_eq!((e.code.as_str(), e.variant), ("SUEP", VARIANT_OVERHEAD));
    // Nadziemne przewody elektroenergetyczne nie mają opisu, więc etykietą jest gml:id.
    assert_eq!(e.label, "e1");
    assert_eq!(find(&d, "k1").code, "SUKS");
    assert_eq!(find(&d, "j1").code, "OTKJ");
    // Kod podany w pliku ma pierwszeństwo.
    assert_eq!(find(&d, "d1").code, "OTDA");
}

#[test]
fn carto_texts_from_graphic_presentation() {
    let xml = r##"<?xml version="1.0" encoding="UTF-8"?>
<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:egb="ewidencjaGruntowIBudynkow:1.0"
  xmlns:xlink="http://www.w3.org/1999/xlink" gml:id="k">
  <gml:featureMember>
    <egb:EGB_DzialkaEwidencyjna gml:id="DZ.1">
      <egb:idDzialki>146501_8.0101.12/1</egb:idDzialki>
      <egb:geometria><gml:Polygon gml:id="g1" srsName="urn:ogc:def:crs:EPSG::2178"><gml:exterior><gml:LinearRing>
        <gml:posList>0 0 0 10 10 10 10 0 0 0</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></egb:geometria>
    </egb:EGB_DzialkaEwidencyjna>
  </gml:featureMember>
  <gml:featureMember>
    <egb:PrezentacjaGraficzna gml:id="PG.1">
      <egb:kodObiektu>EGDE</egb:kodObiektu>
      <egb:etykieta><egb:Etykieta>
        <egb:geometria><gml:Point gml:id="p1" srsName="urn:ogc:def:crs:EPSG::2178"><gml:pos>5 5</gml:pos></gml:Point></egb:geometria>
        <egb:justyfikacja>7</egb:justyfikacja>
        <egb:katObrotu>1.25</egb:katObrotu>
        <egb:tekst>12/1</egb:tekst>
      </egb:Etykieta></egb:etykieta>
      <egb:obiektPrzedstawiany xlink:href="#DZ.1"/>
    </egb:PrezentacjaGraficzna>
  </gml:featureMember>
  <gml:featureMember>
    <egb:PrezentacjaGraficzna gml:id="PG.2">
      <egb:katObrotu>0.5</egb:katObrotu>
      <egb:etykieta><egb:Etykieta>
        <egb:geometria><gml:Point gml:id="p2" srsName="urn:ogc:def:crs:EPSG::2178"><gml:pos>2 2</gml:pos></gml:Point></egb:geometria>
      </egb:Etykieta></egb:etykieta>
      <egb:obiektPrzedstawiany xlink:href="DZ.1"/>
    </egb:PrezentacjaGraficzna>
  </gml:featureMember>
  <gml:featureMember>
    <egb:PrezentacjaGraficzna gml:id="PG.3">
      <egb:obiektPrzedstawiany xlink:href="BRAK"/>
    </egb:PrezentacjaGraficzna>
  </gml:featureMember>
</gml:FeatureCollection>"##;
    let d = GmlDocument::parse(xml).unwrap();
    let t = d.carto_texts();
    assert_eq!(t.len(), 2);
    assert_eq!(
        (t[0].text.as_str(), t[0].justification, t[0].target),
        ("12/1", 7, Some(0))
    );
    assert!((t[0].angle - 1.25).abs() < 1e-12);
    assert_eq!(t[0].at, [5.0, 5.0]);
    // Bez tekstu: etykieta obiektu opisywanego; obrót z poziomu prezentacji.
    assert_eq!((t[1].text.as_str(), t[1].angle), ("12/1", 0.5));
    let json: serde_json::Value = serde_json::from_str(&d.texts_json(None)).unwrap();
    assert_eq!(json[0]["x"], 5.0);
    assert_eq!(json[0]["s"], "12/1");
}

#[test]
fn self_intersection_grid_matches_brute_force() {
    fn brute(ring: &[[f64; 2]]) -> bool {
        let n = ring.len() - 1;
        let cross = |o: [f64; 2], a: [f64; 2], b: [f64; 2]| {
            (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
        };
        (0..n).any(|i| {
            (i + 2..n).filter(|&j| !(i == 0 && j == n - 1)).any(|j| {
                let (p1, p2, q1, q2) = (ring[i], ring[i + 1], ring[j], ring[j + 1]);
                cross(q1, q2, p1) * cross(q1, q2, p2) < 0.0
                    && cross(p1, p2, q1) * cross(p1, p2, q2) < 0.0
            })
        })
    }
    // Generator liczb pseudolosowych (powtarzalny).
    let mut seed = 12345u64;
    let mut rnd = || {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 11) as f64 / (1u64 << 53) as f64
    };
    for case in 0..40 {
        let n = 70 + case * 7;
        let ring: Vec<[f64; 2]> = if case % 2 == 0 {
            // Gwiazda wokół środka: kąty rosnące, promień losowy — bez samoprzecięć.
            (0..n)
                .map(|i| {
                    let t = std::f64::consts::TAU * i as f64 / n as f64;
                    let r = 50.0 + 40.0 * rnd();
                    [5_000_000.0 + r * t.cos(), 7_500_000.0 + r * t.sin()]
                })
                .collect()
        } else {
            (0..n).map(|_| [100.0 * rnd(), 100.0 * rnd()]).collect()
        };
        let mut closed = ring.clone();
        closed.push(ring[0]);
        assert_eq!(self_intersects(&closed), brute(&closed), "przypadek {case}");
    }
}

#[test]
fn spatial_planning_codes_and_labels() {
    let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<wfs:FeatureCollection xmlns:app="https://www.gov.pl/static/zagospodarowanieprzestrzenne/schemas/app/2.0"
  xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:xlink="http://www.w3.org/1999/xlink">
  <wfs:member>
    <app:AktPlanowaniaPrzestrzennego gml:id="A1">
      <app:tytul>Plan ogólny gminy ABC</app:tytul>
      <app:zasiegPrzestrzenny><gml:MultiSurface srsName="http://www.opengis.net/def/crs/EPSG/0/2176"><gml:surfaceMember><gml:Polygon>
        <gml:exterior><gml:LinearRing><gml:posList>0 0 0 10 10 10 0 0</gml:posList></gml:LinearRing></gml:exterior>
      </gml:Polygon></gml:surfaceMember></gml:MultiSurface></app:zasiegPrzestrzenny>
    </app:AktPlanowaniaPrzestrzennego>
  </wfs:member>
  <wfs:member>
    <app:StrefaPlanistyczna gml:id="S1">
      <app:oznaczenie>1SJ</app:oznaczenie>
      <app:symbol>SJ</app:symbol>
      <app:geometria><gml:Polygon srsName="http://www.opengis.net/def/crs/EPSG/0/2176">
        <gml:exterior><gml:LinearRing><gml:posList>0 0 0 5 5 5 0 0</gml:posList></gml:LinearRing></gml:exterior>
      </gml:Polygon></app:geometria>
      <app:plan xlink:href="https://example/AktPlanowaniaPrzestrzennego/A1"/>
    </app:StrefaPlanistyczna>
  </wfs:member>
</wfs:FeatureCollection>"#;
    let d = GmlDocument::parse(xml).unwrap();
    let a = find(&d, "A1");
    assert_eq!(
        (a.code.as_str(), a.label.as_str()),
        ("APP-AKT", "Plan ogólny gminy ABC")
    );
    let s = find(&d, "S1");
    assert_eq!((s.code.as_str(), s.label.as_str()), ("APP-SJ", "1SJ"));
    assert_eq!(d.epsg(), Some(2176));
}

#[test]
fn bytes_utf8_are_read_without_copy_and_round_trip() {
    let text = decode_bytes(EGIB.as_bytes());
    assert!(matches!(text, std::borrow::Cow::Borrowed(_)));
    assert_eq!(
        GmlDocument::parse_bytes(EGIB.as_bytes()).unwrap().to_xml(),
        EGIB
    );
}

#[test]
fn bytes_windows_1250_are_decoded() {
    // „ą” i „ł” w Windows-1250 to 0xB9 i 0xB3; takie bajty nie są poprawnym UTF-8.
    assert_eq!(decode_bytes(b"<a>\xB9\xB3</a>"), "<a>ął</a>");
}

#[test]
fn windows_1250_file_is_saved_in_its_encoding() {
    use pikieta_core::cp1250::{encode, encode_str};
    let xml = |uwagi: &str, enc: &str| {
        format!(
            "<?xml version='1.0' encoding='{enc}'?>\r\n<gml:FeatureCollection xmlns:gml=\"http://www.opengis.net/gml/3.2\" \
             xmlns:t=\"urn:t\"><gml:featureMember><t:Punkt gml:id=\"p1\"><t:uwagi>{uwagi}</t:uwagi></t:Punkt>\
             </gml:featureMember></gml:FeatureCollection>"
        )
    };
    let edit = |bytes: &[u8], value: &str| {
        let mut d = GmlDocument::parse_bytes(bytes).unwrap();
        d.set_property(0, "uwagi", value).unwrap();
        d.to_bytes()
    };
    // Bez zmian: bajt w bajt.
    let source = encode_str(&xml("Łąka", "windows-1250"));
    assert!(std::str::from_utf8(&source).is_err());
    let d = GmlDocument::parse_bytes(&source).unwrap();
    assert_eq!(d.property(0, "uwagi").as_deref(), Some("Łąka"));
    assert_eq!(d.to_bytes(), source);
    // Zmiana zostaje w kodowaniu z deklaracji, także gdy plik miał dotąd same znaki ASCII.
    let changed = encode_str(&xml("Źdźbło", "windows-1250"));
    assert_eq!(edit(&source, "Źdźbło"), changed);
    assert_eq!(
        edit(xml("Laka", "windows-1250").as_bytes(), "Źdźbło"),
        changed
    );
    // Znak spoza strony kodowej: cały plik w UTF-8, razem z deklaracją.
    assert_eq!(encode('→'), None);
    assert_eq!(edit(&source, "ł → ą"), xml("ł → ą", "UTF-8").into_bytes());
    // Plik w UTF-8 zostaje w UTF-8.
    assert_eq!(
        edit(xml("Łąka", "UTF-8").as_bytes(), "ść"),
        xml("ść", "UTF-8").into_bytes()
    );
}

#[test]
fn bytes_with_bom_keep_it_on_export() {
    let with_bom = format!("\u{FEFF}{EGIB}");
    let d = GmlDocument::parse_bytes(with_bom.as_bytes()).unwrap();
    assert_eq!(d.features.len(), doc().features.len());
    assert_eq!(d.to_xml(), with_bom);
}

#[test]
fn windows_1250_table_matches_polish_letters() {
    // Wszystkie polskie litery w Windows-1250 (małe i wielkie).
    let bytes = b"\xB9\xE6\xEA\xB3\xF1\xF3\x9C\x9F\xBF\xA5\xC6\xCA\xA3\xD1\xD3\x8C\x8F\xAF";
    assert_eq!(decode_bytes(bytes), "ąćęłńóśźżĄĆĘŁŃÓŚŹŻ");
}

#[test]
fn gugik_aggregate_wfs_gets_egib_styles() {
    let xml = r#"<?xml version='1.0' encoding="UTF-8" ?>
<wfs:FeatureCollection xmlns:ms="http://mapserver.gis.umn.edu/mapserver" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:wfs="http://www.opengis.net/wfs/2.0" numberMatched="2" numberReturned="2">
    <wfs:member>
      <ms:dzialki gml:id="dzialki.1">
        <ms:geom><gml:Polygon gml:id="p1" srsName="urn:ogc:def:crs:EPSG::2180"><gml:exterior><gml:LinearRing>
          <gml:posList srsDimension="2">0 0 0 10 10 10 10 0 0 0</gml:posList>
        </gml:LinearRing></gml:exterior></gml:Polygon></ms:geom>
        <ms:ID_DZIALKI>120907_4.0001.3740/1</ms:ID_DZIALKI>
        <ms:NUMER_DZIALKI>3740/1</ms:NUMER_DZIALKI>
      </ms:dzialki>
    </wfs:member>
    <wfs:member>
      <ms:budynki gml:id="budynki.1">
        <ms:geom><gml:Polygon gml:id="p2" srsName="urn:ogc:def:crs:EPSG::2180"><gml:exterior><gml:LinearRing>
          <gml:posList srsDimension="2">1 1 1 5 5 5 5 1 1 1</gml:posList>
        </gml:LinearRing></gml:exterior></gml:Polygon></ms:geom>
        <ms:ID_BUDYNKU>120907_4.0001.2449_BUD</ms:ID_BUDYNKU>
        <ms:RODZAJ>m</ms:RODZAJ>
        <ms:KONDYGNACJE_NADZIEMNE>3</ms:KONDYGNACJE_NADZIEMNE>
        <ms:KONDYGNACJE_PODZIEMNE></ms:KONDYGNACJE_PODZIEMNE>
      </ms:budynki>
    </wfs:member>
</wfs:FeatureCollection>"#;
    let d = GmlDocument::parse(xml).unwrap();
    let dz = d.features.iter().find(|f| f.class == "dzialki").unwrap();
    assert_eq!((dz.code.as_str(), dz.label.as_str()), ("EGDE", "3740/1"));
    let bu = d.features.iter().find(|f| f.class == "budynki").unwrap();
    assert_eq!((bu.code.as_str(), bu.label.as_str()), ("EGBU", "m3"));
    assert_eq!(d.to_xml(), xml);
}

#[test]
fn gugik_names_and_index_sheets_are_labelled() {
    let xml = r#"<?xml version='1.0' encoding="UTF-8" ?>
<wfs:FeatureCollection xmlns:ms="http://mapserver.gis.umn.edu/mapserver" xmlns:gugik="http://www.gugik.gov.pl" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:wfs="http://www.opengis.net/wfs/2.0" numberMatched="2" numberReturned="2">
    <wfs:member>
      <ms:M1_UrzedoweNazwyMiejscowosci gml:id="M1.1">
        <ms:msGeometry><gml:Point gml:id="g1" srsName="urn:ogc:def:crs:EPSG::2180"><gml:pos>250817.3 562802.25</gml:pos></gml:Point></ms:msGeometry>
        <ms:NAZWAGLOWNA>Kraków</ms:NAZWAGLOWNA>
      </ms:M1_UrzedoweNazwyMiejscowosci>
    </wfs:member>
    <wfs:member>
      <gugik:SkorowidzNMT2022 gml:id="SkorowidzNMT2022.1">
        <gugik:msGeometry><gml:Polygon gml:id="p1" srsName="urn:ogc:def:crs:EPSG::2180"><gml:exterior><gml:LinearRing>
          <gml:posList srsDimension="2">0 0 0 10 10 10 10 0 0 0</gml:posList>
        </gml:LinearRing></gml:exterior></gml:Polygon></gugik:msGeometry>
        <gugik:godlo>M-34-64-D-a-2-3</gugik:godlo>
      </gugik:SkorowidzNMT2022>
    </wfs:member>
</wfs:FeatureCollection>"#;
    let d = GmlDocument::parse(xml).unwrap();
    assert_eq!(d.features[0].label, "Kraków");
    assert_eq!(d.features[1].label, "M-34-64-D-a-2-3");
}

#[test]
fn egib_exports_to_dxf_with_class_layers() {
    let d = GmlDocument::parse(EGIB).unwrap();
    let bytes = d.to_dxf(None, 1.0, &["EGB_PunktGraniczny".to_string()]);
    let dxf: String = bytes
        .iter()
        .map(|&b| pikieta_core::cp1250::decode(b))
        .collect();
    assert!(dxf.contains("  2\nEGB_DZIALKAEWIDENCYJNA\n"));
    assert!(dxf.contains("  2\nEGB_DZIALKAEWIDENCYJNA_OPIS\n"));
    // Klasa ukryta nie trafia do rysunku.
    assert!(!dxf.contains("EGB_PUNKTGRANICZNY"));
    // Działki jako zamknięte linie, numery na środku (wyrównanie 5: poziomo 1, pionowo 2).
    assert!(dxf.contains("  0\nPOLYLINE\n  8\nEGB_DZIALKAEWIDENCYJNA\n"));
    assert!(dxf.contains(" 72\n1\n"));
    assert!(dxf.contains(" 73\n2\n"));
    assert!(dxf.ends_with("  0\nEOF\n"));
}
