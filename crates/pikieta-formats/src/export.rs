//! Zapis obiektów do formatów wymiany: GeoJSON, KML, GPX (WGS 84), CSV z WKT i Shapefile w ZIP
//! (układ projektu). GeoPackage zapisuje moduł `gpkg` (tylko natywnie).

use std::collections::BTreeMap;
use std::fmt::Write;

use serde_json::{json, Map, Value};

use crate::csv::to_wkt;
use crate::model::{xml_escape, Feature, Geom, P};
use crate::wkb;

fn round(v: f64, d: i32) -> f64 {
    let k = 10f64.powi(d);
    (v * k).round() / k
}

/// GeoJSON (RFC 7946): obiekty muszą być w WGS 84 (długość, szerokość), 8 miejsc po przecinku.
pub fn geojson(features: &[Feature]) -> String {
    let c = |p: &P| {
        if p[2].is_finite() {
            json!([round(p[0], 8), round(p[1], 8), round(p[2], 3)])
        } else {
            json!([round(p[0], 8), round(p[1], 8)])
        }
    };
    let line = |v: &[P]| Value::Array(v.iter().map(c).collect());
    let ring = |r: &Vec<P>| {
        let mut v = r.clone();
        if v.len() > 1 && (v[0][0] != v[v.len() - 1][0] || v[0][1] != v[v.len() - 1][1]) {
            v.push(v[0]);
        }
        line(&v)
    };
    let poly = |p: &Vec<Vec<P>>| Value::Array(p.iter().map(ring).collect());
    let list: Vec<Value> = features
        .iter()
        .map(|f| {
            let geometry = match &f.geom {
                None => Value::Null,
                Some(Geom::Point(p)) => json!({ "type": "Point", "coordinates": c(p) }),
                Some(Geom::MultiPoint(v)) => json!({ "type": "MultiPoint", "coordinates": line(v) }),
                Some(Geom::Lines(l)) if l.len() == 1 => json!({ "type": "LineString", "coordinates": line(&l[0]) }),
                Some(Geom::Lines(l)) => json!({ "type": "MultiLineString", "coordinates": l.iter().map(|x| line(x)).collect::<Vec<_>>() }),
                Some(Geom::Polygons(p)) if p.len() == 1 => json!({ "type": "Polygon", "coordinates": poly(&p[0]) }),
                Some(Geom::Polygons(p)) => json!({ "type": "MultiPolygon", "coordinates": p.iter().map(poly).collect::<Vec<_>>() }),
            };
            let mut props = Map::new();
            props.insert("klasa".into(), json!(f.class));
            for (k, v) in &f.attrs {
                props.insert(k.clone(), json!(v));
            }
            json!({ "type": "Feature", "properties": props, "geometry": geometry })
        })
        .collect();
    json!({ "type": "FeatureCollection", "features": list }).to_string()
}

/// KML 2.2 (WGS 84): foldery według klas, nazwa z etykiety, atrybuty w ExtendedData.
pub fn kml(features: &[Feature], labels: &[String], name: &str) -> String {
    let c = |v: &[P]| {
        v.iter()
            .map(|p| {
                if p[2].is_finite() {
                    format!("{},{},{}", round(p[0], 8), round(p[1], 8), round(p[2], 3))
                } else {
                    format!("{},{}", round(p[0], 8), round(p[1], 8))
                }
            })
            .collect::<Vec<_>>()
            .join(" ")
    };
    let ring = |r: &Vec<P>| {
        let mut v = r.clone();
        if v.len() > 1 && (v[0][0] != v[v.len() - 1][0] || v[0][1] != v[v.len() - 1][1]) {
            v.push(v[0]);
        }
        format!(
            "<LinearRing><coordinates>{}</coordinates></LinearRing>",
            c(&v)
        )
    };
    let poly = |p: &Vec<Vec<P>>| {
        let inner: String = p[1..]
            .iter()
            .map(|r| format!("<innerBoundaryIs>{}</innerBoundaryIs>", ring(r)))
            .collect();
        format!(
            "<Polygon><outerBoundaryIs>{}</outerBoundaryIs>{inner}</Polygon>",
            ring(&p[0])
        )
    };
    let mut by_class: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (i, f) in features.iter().enumerate() {
        by_class.entry(f.class.as_str()).or_default().push(i);
    }
    let mut out = String::new();
    let _ = write!(out, "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<kml xmlns=\"http://www.opengis.net/kml/2.2\"><Document><name>{}</name>\n", xml_escape(name));
    for (class, idx) in by_class {
        let _ = writeln!(out, "<Folder><name>{}</name>", xml_escape(class));
        for i in idx {
            let f = &features[i];
            let geom = match &f.geom {
                None => String::new(),
                Some(Geom::Point(p)) => {
                    format!("<Point><coordinates>{}</coordinates></Point>", c(&[*p]))
                }
                Some(Geom::MultiPoint(v)) => format!(
                    "<MultiGeometry>{}</MultiGeometry>",
                    v.iter()
                        .map(|p| format!("<Point><coordinates>{}</coordinates></Point>", c(&[*p])))
                        .collect::<String>()
                ),
                Some(Geom::Lines(l)) if l.len() == 1 => format!(
                    "<LineString><coordinates>{}</coordinates></LineString>",
                    c(&l[0])
                ),
                Some(Geom::Lines(l)) => format!(
                    "<MultiGeometry>{}</MultiGeometry>",
                    l.iter()
                        .map(|x| format!(
                            "<LineString><coordinates>{}</coordinates></LineString>",
                            c(x)
                        ))
                        .collect::<String>()
                ),
                Some(Geom::Polygons(p)) if p.len() == 1 => poly(&p[0]),
                Some(Geom::Polygons(p)) => format!(
                    "<MultiGeometry>{}</MultiGeometry>",
                    p.iter().map(poly).collect::<String>()
                ),
            };
            let data: String = f
                .attrs
                .iter()
                .map(|(k, v)| {
                    format!(
                        "<Data name=\"{}\"><value>{}</value></Data>",
                        xml_escape(k),
                        xml_escape(v)
                    )
                })
                .collect();
            let label = labels.get(i).map(String::as_str).unwrap_or("");
            let _ = writeln!(
                out,
                "<Placemark><name>{}</name><ExtendedData>{data}</ExtendedData>{geom}</Placemark>",
                xml_escape(label)
            );
        }
        out.push_str("</Folder>\n");
    }
    out.push_str("</Document></kml>\n");
    out
}

/// GPX 1.1 (WGS 84): punkty jako `wpt`, linie i obrysy wieloboków jako ślady.
pub fn gpx(features: &[Feature], labels: &[String]) -> String {
    let mut out = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gpx version=\"1.1\" creator=\"Pikieta\" xmlns=\"http://www.topografix.com/GPX/1/1\">\n");
    let pt = |tag: &str, p: &P| {
        let ele = if p[2].is_finite() {
            format!("<ele>{}</ele>", round(p[2], 3))
        } else {
            String::new()
        };
        format!(
            "<{tag} lat=\"{}\" lon=\"{}\">{ele}",
            round(p[1], 8),
            round(p[0], 8)
        )
    };
    for (i, f) in features.iter().enumerate() {
        let name = xml_escape(labels.get(i).map(String::as_str).unwrap_or(""));
        match &f.geom {
            Some(Geom::Point(p)) => {
                let _ = writeln!(
                    out,
                    "{}<name>{name}</name><type>{}</type></wpt>",
                    pt("wpt", p),
                    xml_escape(&f.class)
                );
            }
            Some(Geom::MultiPoint(v)) => {
                for p in v {
                    let _ = writeln!(out, "{}<name>{name}</name></wpt>", pt("wpt", p));
                }
            }
            Some(Geom::Lines(parts)) => {
                let segs: String = parts
                    .iter()
                    .map(|l| {
                        format!(
                            "<trkseg>{}</trkseg>",
                            l.iter()
                                .map(|p| format!("{}</trkpt>", pt("trkpt", p)))
                                .collect::<String>()
                        )
                    })
                    .collect();
                let _ = writeln!(
                    out,
                    "<trk><name>{name}</name><type>{}</type>{segs}</trk>",
                    xml_escape(&f.class)
                );
            }
            Some(Geom::Polygons(polys)) => {
                let segs: String = polys
                    .iter()
                    .flatten()
                    .map(|l| {
                        format!(
                            "<trkseg>{}</trkseg>",
                            l.iter()
                                .chain(l.first())
                                .map(|p| format!("{}</trkpt>", pt("trkpt", p)))
                                .collect::<String>()
                        )
                    })
                    .collect();
                let _ = writeln!(
                    out,
                    "<trk><name>{name}</name><type>{}</type>{segs}</trk>",
                    xml_escape(&f.class)
                );
            }
            None => {}
        }
    }
    out.push_str("</gpx>\n");
    out
}

/// Nazwy wszystkich atrybutów w kolejności pierwszego wystąpienia.
fn attr_names(features: &[&Feature]) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for f in features {
        for (k, _) in &f.attrs {
            if !names.contains(k) {
                names.push(k.clone());
            }
        }
    }
    names
}

/// CSV (średnik, UTF-8 z BOM dla Excela): klasa, atrybuty i geometria jako WKT w układzie obiektów.
pub fn csv(features: &[Feature]) -> String {
    let all: Vec<&Feature> = features.iter().collect();
    let names = attr_names(&all);
    let q = |s: &str| {
        if s.contains([';', '"', '\n']) {
            format!("\"{}\"", s.replace('"', "\"\""))
        } else {
            s.to_string()
        }
    };
    let mut out = String::from("\u{feff}");
    out.push_str(
        &["klasa".to_string()]
            .into_iter()
            .chain(names.iter().map(|n| q(n)))
            .chain(["WKT".to_string()])
            .collect::<Vec<_>>()
            .join(";"),
    );
    out.push('\n');
    for f in features {
        let mut row = vec![q(&f.class)];
        for n in &names {
            row.push(q(f
                .attrs
                .iter()
                .find(|(k, _)| k == n)
                .map_or("", |(_, v)| v)));
        }
        row.push(q(&f.geom.as_ref().map(to_wkt).unwrap_or_default()));
        out.push_str(&row.join(";"));
        out.push('\n');
    }
    out
}

// --- Shapefile w ZIP ---

/// Opis układu (PRJ, WKT w stylu ESRI) dla polskich układów i WGS 84.
pub fn prj(epsg: u32) -> Option<String> {
    let geog = r#"GEOGCS["GCS_ETRF2000-PL",DATUM["D_ETRF2000_PL",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]"#;
    let tm = |name: &str, fe: f64, fnorth: f64, cm: f64, k: f64| {
        format!(
            r#"PROJCS["{name}",{geog},PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",{fe:.1}],PARAMETER["False_Northing",{fnorth:.1}],PARAMETER["Central_Meridian",{cm:.1}],PARAMETER["Scale_Factor",{k}],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]"#
        )
    };
    Some(match epsg {
        2176..=2179 => {
            let zone = epsg - 2171;
            tm(&format!("ETRF2000-PL_CS2000_{}", zone * 3), zone as f64 * 1_000_000.0 + 500_000.0, 0.0, zone as f64 * 3.0, 0.999923)
        }
        2180 => tm("ETRF2000-PL_CS92", 500_000.0, -5_300_000.0, 19.0, 0.9993),
        4326 => r#"GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]"#.into(),
        _ => return None,
    })
}

fn crc32(data: &[u8]) -> u32 {
    let mut table = [0u32; 256];
    for (i, t) in table.iter_mut().enumerate() {
        let mut c = i as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 {
                0xEDB8_8320 ^ (c >> 1)
            } else {
                c >> 1
            };
        }
        *t = c;
    }
    !data.iter().fold(!0u32, |c, &b| {
        table[((c ^ b as u32) & 0xFF) as usize] ^ (c >> 8)
    })
}

/// Archiwum ZIP bez kompresji (metoda „stored”): wystarcza dla kilku plików Shapefile.
pub fn zip(files: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut central = Vec::new();
    for (name, data) in files {
        let crc = crc32(data);
        let offset = out.len() as u32;
        let header = |sig: u32, central: bool| {
            let mut h = Vec::new();
            h.extend(sig.to_le_bytes());
            if central {
                h.extend(20u16.to_le_bytes());
            }
            h.extend(20u16.to_le_bytes()); // wersja
            h.extend(0x0800u16.to_le_bytes()); // nazwy w UTF-8
            h.extend(0u16.to_le_bytes()); // bez kompresji
            h.extend([0, 0, 0x21, 0]); // czas 0:00 i data 1980-01-01 (najwcześniejsza poprawna)
            h.extend(crc.to_le_bytes());
            h.extend((data.len() as u32).to_le_bytes());
            h.extend((data.len() as u32).to_le_bytes());
            h.extend((name.len() as u16).to_le_bytes());
            h.extend(0u16.to_le_bytes());
            if central {
                h.extend([0u8; 10]); // komentarz (2), dysk (2), atrybuty wewnętrzne (2) i zewnętrzne (4)
                h.extend(offset.to_le_bytes());
            }
            h.extend(name.as_bytes());
            h
        };
        out.extend(header(0x0403_4b50, false));
        out.extend(data);
        central.extend(header(0x0201_4b50, true));
    }
    let start = out.len() as u32;
    out.extend(&central);
    out.extend(0x0605_4b50u32.to_le_bytes());
    out.extend([0u8; 4]);
    out.extend((files.len() as u16).to_le_bytes());
    out.extend((files.len() as u16).to_le_bytes());
    out.extend((central.len() as u32).to_le_bytes());
    out.extend(start.to_le_bytes());
    out.extend(0u16.to_le_bytes());
    out
}

/// Rodzaj geometrii Shapefile (każdy plik ma jeden).
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum ShpKind {
    Point,
    Line,
    Polygon,
}

impl ShpKind {
    fn of(g: &Geom) -> Self {
        match g {
            Geom::Point(_) | Geom::MultiPoint(_) => ShpKind::Point,
            Geom::Lines(_) => ShpKind::Line,
            Geom::Polygons(_) => ShpKind::Polygon,
        }
    }
    fn suffix(self) -> &'static str {
        match self {
            ShpKind::Point => "punkty",
            ShpKind::Line => "linie",
            ShpKind::Polygon => "wieloboki",
        }
    }
}

/// Pole wieloboku ze znakiem (wschód, północ): dodatnie przeciwnie do zegara.
fn signed_area(r: &[P]) -> f64 {
    let n = r.len();
    (0..n)
        .map(|i| r[i][0] * r[(i + 1) % n][1] - r[(i + 1) % n][0] * r[i][1])
        .sum::<f64>()
        / 2.0
}

/// Jeden Shapefile (SHP, SHX, DBF) dla obiektów jednego rodzaju geometrii.
fn shapefile(features: &[&Feature], kind: ShpKind) -> (Vec<u8>, Vec<u8>, Vec<u8>) {
    let z = features
        .iter()
        .filter_map(|f| f.geom.as_ref())
        .any(|g| g.vertices().iter().any(|p| p[2].is_finite()));
    let shape_type: i32 = match (kind, z) {
        (ShpKind::Point, false) => 8,
        (ShpKind::Point, true) => 18,
        (ShpKind::Line, false) => 3,
        (ShpKind::Line, true) => 13,
        (ShpKind::Polygon, false) => 5,
        (ShpKind::Polygon, true) => 15,
    };
    let mut records: Vec<Vec<u8>> = Vec::new();
    let mut bbox = [
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    ];
    let zval = |p: &P| if p[2].is_finite() { p[2] } else { 0.0 };
    for f in features {
        let Some(g) = &f.geom else { continue };
        // Części: punkty albo linie (pierścienie: zewnętrzny zgodnie z zegarem, otwory przeciwnie).
        let parts: Vec<Vec<P>> = match g {
            Geom::Point(p) => vec![vec![*p]],
            Geom::MultiPoint(v) => vec![v.clone()],
            Geom::Lines(l) => l.clone(),
            Geom::Polygons(ps) => ps
                .iter()
                .flat_map(|p| {
                    p.iter().enumerate().map(|(k, r)| {
                        let mut r = r.clone();
                        if r.len() > 1
                            && (r[0][0] != r[r.len() - 1][0] || r[0][1] != r[r.len() - 1][1])
                        {
                            r.push(r[0]);
                        }
                        let cw = signed_area(&r) < 0.0;
                        if (k == 0) != cw {
                            r.reverse();
                        }
                        r
                    })
                })
                .collect(),
        };
        let pts: Vec<P> = parts.concat();
        let b = pts.iter().fold(
            [
                f64::INFINITY,
                f64::INFINITY,
                f64::NEG_INFINITY,
                f64::NEG_INFINITY,
            ],
            |b, p| {
                [
                    b[0].min(p[0]),
                    b[1].min(p[1]),
                    b[2].max(p[0]),
                    b[3].max(p[1]),
                ]
            },
        );
        bbox = [
            bbox[0].min(b[0]),
            bbox[1].min(b[1]),
            bbox[2].max(b[2]),
            bbox[3].max(b[3]),
        ];
        let mut r = Vec::new();
        r.extend(shape_type.to_le_bytes());
        b.iter().for_each(|v| r.extend(v.to_le_bytes()));
        if kind != ShpKind::Point {
            r.extend((parts.len() as i32).to_le_bytes());
        }
        r.extend((pts.len() as i32).to_le_bytes());
        if kind != ShpKind::Point {
            let mut start = 0i32;
            for p in &parts {
                r.extend(start.to_le_bytes());
                start += p.len() as i32;
            }
        }
        for p in &pts {
            r.extend(p[0].to_le_bytes());
            r.extend(p[1].to_le_bytes());
        }
        if z {
            let (lo, hi) = pts
                .iter()
                .map(zval)
                .fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), v| {
                    (a.min(v), b.max(v))
                });
            r.extend(lo.to_le_bytes());
            r.extend(hi.to_le_bytes());
            pts.iter().for_each(|p| r.extend(zval(p).to_le_bytes()));
            // Miary M (wymagane w typach Z): brak danych.
            r.extend(0f64.to_le_bytes());
            r.extend(0f64.to_le_bytes());
            pts.iter().for_each(|_| r.extend(0f64.to_le_bytes()));
        }
        records.push(r);
    }
    let header = |len_words: i32| {
        let mut h = vec![0u8; 100];
        h[0..4].copy_from_slice(&9994i32.to_be_bytes());
        h[24..28].copy_from_slice(&len_words.to_be_bytes());
        h[28..32].copy_from_slice(&1000i32.to_le_bytes());
        h[32..36].copy_from_slice(&shape_type.to_le_bytes());
        for (k, v) in bbox.iter().enumerate() {
            h[36 + k * 8..44 + k * 8]
                .copy_from_slice(&(if v.is_finite() { *v } else { 0.0 }).to_le_bytes());
        }
        h
    };
    let shp_len = 100 + records.iter().map(|r| 8 + r.len()).sum::<usize>();
    let mut shp = header((shp_len / 2) as i32);
    let mut shx = header(((100 + records.len() * 8) / 2) as i32);
    let mut offset = 100;
    for (i, r) in records.iter().enumerate() {
        shx.extend(((offset / 2) as i32).to_be_bytes());
        shx.extend(((r.len() / 2) as i32).to_be_bytes());
        shp.extend((i as i32 + 1).to_be_bytes());
        shp.extend(((r.len() / 2) as i32).to_be_bytes());
        shp.extend(r);
        offset += 8 + r.len();
    }
    (
        shp,
        shx,
        dbf(features
            .iter()
            .filter(|f| f.geom.is_some())
            .copied()
            .collect::<Vec<_>>()
            .as_slice()),
    )
}

/// DBF (dBASE III, UTF-8 jak w pliku CPG): pola tekstowe do 254 znaków, nazwy do 10 znaków.
fn dbf(features: &[&Feature]) -> Vec<u8> {
    let mut names = vec!["klasa".to_string()];
    names.extend(attr_names(features));
    // Unikalne nazwy pól DBF (10 bajtów ASCII).
    let mut short: Vec<String> = Vec::new();
    for n in &names {
        let base: String = n
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() {
                    c.to_ascii_uppercase()
                } else {
                    '_'
                }
            })
            .take(10)
            .collect();
        let mut s = base.clone();
        let mut k = 1;
        while short.contains(&s) {
            let tail = k.to_string();
            s = format!("{}{}", &base[..base.len().min(10 - tail.len())], tail);
            k += 1;
        }
        short.push(s);
    }
    let value = |f: &Feature, i: usize| -> String {
        if i == 0 {
            f.class.clone()
        } else {
            f.attrs
                .iter()
                .find(|(k, _)| *k == names[i])
                .map(|(_, v)| v.clone())
                .unwrap_or_default()
        }
    };
    // Szerokość pola: najdłuższa wartość w bajtach UTF-8 (1–254).
    let widths: Vec<usize> = (0..names.len())
        .map(|i| {
            features
                .iter()
                .map(|f| value(f, i).len())
                .max()
                .unwrap_or(1)
                .clamp(1, 254)
        })
        .collect();
    let header_len = 32 + 32 * names.len() + 1;
    let rec_len = 1 + widths.iter().sum::<usize>();
    let mut b = vec![0u8; 32];
    b[0] = 3;
    b[1..4].copy_from_slice(&[126, 1, 1]);
    b[4..8].copy_from_slice(&(features.len() as u32).to_le_bytes());
    b[8..10].copy_from_slice(&(header_len as u16).to_le_bytes());
    b[10..12].copy_from_slice(&(rec_len as u16).to_le_bytes());
    for (s, w) in short.iter().zip(&widths) {
        let mut d = vec![0u8; 32];
        d[..s.len()].copy_from_slice(s.as_bytes());
        d[11] = b'C';
        d[16] = *w as u8;
        b.extend(d);
    }
    b.push(0x0D);
    for f in features {
        b.push(b' ');
        for (i, w) in widths.iter().enumerate() {
            let v = value(f, i);
            // Ucięcie na granicy znaku UTF-8.
            let mut end = v.len().min(*w);
            while !v.is_char_boundary(end) {
                end -= 1;
            }
            let mut cell = v.as_bytes()[..end].to_vec();
            cell.resize(*w, b' ');
            b.extend(cell);
        }
    }
    b.push(0x1A);
    b
}

/// Shapefile w ZIP: osobny zestaw plików dla punktów, linii i wieloboków (format ma jeden rodzaj
/// geometrii na plik), PRJ dla układu `epsg`, CPG „UTF-8”. Obiekty bez geometrii są pomijane.
pub fn shapefile_zip(features: &[Feature], epsg: u32, name: &str) -> Vec<u8> {
    let mut groups: BTreeMap<ShpKind, Vec<&Feature>> = BTreeMap::new();
    for f in features {
        if let Some(g) = &f.geom {
            groups.entry(ShpKind::of(g)).or_default().push(f);
        }
    }
    let many = groups.len() > 1;
    let mut files = Vec::new();
    for (kind, list) in groups {
        let stem = if many {
            format!("{name}_{}", kind.suffix())
        } else {
            name.to_string()
        };
        let (shp, shx, dbf) = shapefile(&list, kind);
        files.push((format!("{stem}.shp"), shp));
        files.push((format!("{stem}.shx"), shx));
        files.push((format!("{stem}.dbf"), dbf));
        files.push((format!("{stem}.cpg"), b"UTF-8".to_vec()));
        if let Some(p) = prj(epsg) {
            files.push((format!("{stem}.prj"), p.into_bytes()));
        }
    }
    zip(&files)
}

/// WKB obiektu (dla GeoPackage).
pub fn wkb_of(g: &Geom) -> Vec<u8> {
    wkb::write(g)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::csv::parse_wkt;

    fn sample() -> Vec<Feature> {
        vec![
            Feature {
                class: "działki".into(),
                geom: parse_wkt("POLYGON ((0 0, 0 10, 10 10, 10 0, 0 0))"),
                attrs: vec![
                    ("numer".into(), "1/2".into()),
                    ("opis".into(), "łąka; pastwisko".into()),
                ],
            },
            Feature {
                class: "słupy".into(),
                geom: parse_wkt("POINT Z (5 5 210.5)"),
                attrs: vec![("numer".into(), "S1".into())],
            },
        ]
    }

    /// Długości rekordów według specyfikacji ZIP: 30 i 46 bajtów plus nazwa, na końcu 22 bajty.
    #[test]
    fn zip_record_sizes() {
        let files = [
            ("a.txt".to_string(), vec![1u8; 7]),
            ("bb.txt".to_string(), vec![]),
        ];
        let z = zip(&files);
        let local = (30 + 5 + 7) + (30 + 6);
        let central = (46 + 5) + (46 + 6);
        assert_eq!(z.len(), local + central + 22);
        assert_eq!(&z[local..local + 4], b"PK\x01\x02");
        assert_eq!(&z[local + 51..local + 55], b"PK\x01\x02");
        // Drugi wpis wskazuje swój nagłówek lokalny.
        let at = local + 51 + 42;
        assert_eq!(u32::from_le_bytes(z[at..at + 4].try_into().unwrap()), 42);
        assert_eq!(&z[42..46], b"PK\x03\x04");
    }

    #[test]
    fn shapefile_round_trip_through_reader() {
        let z = shapefile_zip(&sample(), 2180, "warstwa");
        // Dwa rodzaje geometrii: dwa zestawy po 5 plików.
        assert_eq!(
            z.windows(4)
                .filter(|w| *w == [0x50, 0x4b, 0x01, 0x02])
                .count(),
            10
        );
        let groups: BTreeMap<ShpKind, Vec<Feature>> = sample()
            .into_iter()
            .map(|f| (ShpKind::of(f.geom.as_ref().unwrap()), vec![f]))
            .collect();
        for (kind, list) in groups {
            let refs: Vec<&Feature> = list.iter().collect();
            let (shp, _, dbf_bytes) = shapefile(&refs, kind);
            let (gml, rep) = pikieta_io::shp::shp_to_gml(
                "t",
                &shp,
                Some(&dbf_bytes),
                prj(2180).as_deref(),
                Some("UTF-8"),
                2178,
            )
            .unwrap();
            assert_eq!(rep.epsg_from_prj, Some(2180));
            assert_eq!(rep.records, 1);
            assert!(gml.contains(&list[0].attrs[0].1));
            if kind == ShpKind::Polygon {
                assert!(gml.contains("łąka; pastwisko"));
            }
        }
    }

    #[test]
    fn csv_quotes_and_wkt() {
        let c = csv(&sample());
        assert!(c.starts_with("\u{feff}klasa;numer;opis;WKT\n"));
        assert!(
            c.contains("działki;1/2;\"łąka; pastwisko\";POLYGON ((0 0, 0 10, 10 10, 10 0, 0 0))")
        );
        assert!(c.contains("słupy;S1;;POINT Z (5 5 210.5)"));
    }

    #[test]
    fn geojson_and_kml_read_back() {
        let s = sample();
        let gj = geojson(&s);
        let (back, epsg) = crate::geojson::read(&gj, "x").unwrap();
        assert_eq!(epsg, 4326);
        assert_eq!(back.len(), 2);
        assert!(back[0].attrs.contains(&("numer".into(), "1/2".into())));
        let k = kml(&s, &["1/2".into(), "S1".into()], "test");
        let back = crate::kml::read_kml(&k, "x").unwrap();
        assert_eq!(back[0].class, "działki");
        assert!(matches!(back[1].geom, Some(Geom::Point(p)) if p[2] == 210.5));
        let g = gpx(&s, &["1/2".into(), "S1".into()]);
        assert_eq!(crate::kml::read_gpx(&g).unwrap().len(), 2);
    }

    #[test]
    fn crc_matches_reference() {
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
    }
}
