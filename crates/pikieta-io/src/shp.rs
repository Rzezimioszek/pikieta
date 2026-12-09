//! Shapefile (SHP z DBF, PRJ i CPG) zamieniany na GML 3.2, który Pikieta wczytuje jak każdą warstwę
//! GML. Geometria: punkty, wielopunkty, linie i wieloboki (także Z i M; wysokość Z do atrybutu `z`
//! dla punktów), atrybuty z DBF (tekst w stronie kodowej z CPG, inaczej UTF-8 albo Windows-1250),
//! układ z PRJ (kod EPSG albo rozpoznanie PL-2000, PL-1992, UTM, WGS 84), inaczej przyjęty.

use std::fmt::Write;

use crate::dxf_read::{element_name, xml_escape};

/// Najwięcej obiektów i wierzchołków (ochrona przed uszkodzonym plikiem).
const MAX_RECORDS: usize = 5_000_000;
const MAX_POINTS: usize = 50_000_000;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ShpReport {
    pub records: usize,
    pub nulls: usize,
    pub shape_type: &'static str,
    pub fields: usize,
    /// Układ rozpoznany z PRJ (`None`: przyjęty domyślny).
    pub epsg_from_prj: Option<u32>,
    /// Układ rozpoznany po współrzędnych, gdy brak PRJ.
    pub epsg_guess: Option<u32>,
    pub encoding: &'static str,
}

#[derive(Debug, Clone)]
enum Shape {
    Null,
    Points(Vec<[f64; 3]>),
    Lines(Vec<Vec<[f64; 2]>>),
    /// Wieloboki: każdy to pierścień zewnętrzny i otwory.
    Polygons(Vec<Vec<Vec<[f64; 2]>>>),
}

fn i32_be(b: &[u8], at: usize) -> Option<i32> {
    Some(i32::from_be_bytes(b.get(at..at + 4)?.try_into().ok()?))
}
fn i32_le(b: &[u8], at: usize) -> Option<i32> {
    Some(i32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}
fn f64_le(b: &[u8], at: usize) -> Option<f64> {
    Some(f64::from_le_bytes(b.get(at..at + 8)?.try_into().ok()?))
}

fn type_name(t: i32) -> &'static str {
    match t {
        1 | 11 | 21 => "punkty",
        8 | 18 | 28 => "wielopunkty",
        3 | 13 | 23 => "linie",
        5 | 15 | 25 => "wieloboki",
        31 => "wielopłaty",
        _ => "puste",
    }
}

/// Pole wieloboku ze znakiem (dodatnie przeciwnie do zegara).
fn signed_area(r: &[[f64; 2]]) -> f64 {
    r.windows(2)
        .map(|w| w[0][0] * w[1][1] - w[1][0] * w[0][1])
        .sum::<f64>()
        / 2.0
}

fn read_shapes(shp: &[u8]) -> Result<(Vec<Shape>, i32), String> {
    if i32_be(shp, 0) != Some(9994) || shp.len() < 100 {
        return Err("To nie jest plik SHP (brak nagłówka Shapefile).".into());
    }
    let file_type = i32_le(shp, 32).unwrap_or(0);
    let mut out = Vec::new();
    let mut at = 100;
    let mut total = 0usize;
    while at + 12 <= shp.len() {
        if out.len() >= MAX_RECORDS {
            return Err(format!("Plik ma ponad {MAX_RECORDS} obiektów."));
        }
        let len = i32_be(shp, at + 4).unwrap_or(0).max(0) as usize * 2;
        let c = at + 8;
        let end = (c + len).min(shp.len());
        let rec = &shp[c..end];
        at = c + len;
        let t = i32_le(rec, 0).unwrap_or(0);
        let shape = match t {
            0 => Shape::Null,
            1 | 11 | 21 => {
                let z = if t == 11 {
                    f64_le(rec, 20).unwrap_or(0.0)
                } else {
                    0.0
                };
                Shape::Points(vec![[
                    f64_le(rec, 4).unwrap_or(0.0),
                    f64_le(rec, 12).unwrap_or(0.0),
                    z,
                ]])
            }
            8 | 18 | 28 => {
                let n = i32_le(rec, 36).unwrap_or(0).max(0) as usize;
                let zs = 40 + n * 16 + 16;
                Shape::Points(
                    (0..n)
                        .map(|i| {
                            let z = if t == 18 {
                                f64_le(rec, zs + i * 8).unwrap_or(0.0)
                            } else {
                                0.0
                            };
                            [
                                f64_le(rec, 40 + i * 16).unwrap_or(0.0),
                                f64_le(rec, 48 + i * 16).unwrap_or(0.0),
                                z,
                            ]
                        })
                        .collect(),
                )
            }
            3 | 13 | 23 | 5 | 15 | 25 => {
                let parts = i32_le(rec, 36).unwrap_or(0).max(0) as usize;
                let n = i32_le(rec, 40).unwrap_or(0).max(0) as usize;
                total += n;
                if total > MAX_POINTS || 44 + parts * 4 + n * 16 > rec.len() {
                    return Err(
                        "Uszkodzony rekord SHP (za dużo wierzchołków albo ucięty plik).".into(),
                    );
                }
                let starts: Vec<usize> = (0..parts)
                    .map(|i| i32_le(rec, 44 + i * 4).unwrap_or(0).max(0) as usize)
                    .collect();
                let pts_at = 44 + parts * 4;
                let pt = |i: usize| {
                    [
                        f64_le(rec, pts_at + i * 16).unwrap_or(0.0),
                        f64_le(rec, pts_at + i * 16 + 8).unwrap_or(0.0),
                    ]
                };
                let rings: Vec<Vec<[f64; 2]>> = starts
                    .iter()
                    .enumerate()
                    .map(|(k, &s)| {
                        let e = starts.get(k + 1).copied().unwrap_or(n).min(n);
                        (s.min(e)..e).map(pt).collect()
                    })
                    .filter(|r: &Vec<[f64; 2]>| !r.is_empty())
                    .collect();
                if matches!(t, 3 | 13 | 23) {
                    Shape::Lines(rings)
                } else {
                    // Pierścień zgodny z zegarem (pole ujemne) zaczyna wielobok, przeciwny to otwór.
                    let mut polys: Vec<Vec<Vec<[f64; 2]>>> = Vec::new();
                    for r in rings {
                        if signed_area(&r) <= 0.0 || polys.is_empty() {
                            polys.push(vec![r]);
                        } else if let Some(last) = polys.last_mut() {
                            last.push(r);
                        }
                    }
                    Shape::Polygons(polys)
                }
            }
            _ => Shape::Null,
        };
        out.push(shape);
    }
    Ok((out, file_type))
}

/// Tekst DBF w stronie kodowej: z pliku CPG, inaczej UTF-8, gdy poprawny, a w przeciwnym razie
/// Windows-1250 (polskie programy).
fn decoder(cpg: Option<&str>, sample: &[u8]) -> (&'static str, fn(&[u8]) -> String) {
    let utf8 = |b: &[u8]| String::from_utf8_lossy(b).into_owned();
    let cp1250 = |b: &[u8]| b.iter().map(|&c| pikieta_core::cp1250::decode(c)).collect();
    match cpg.map(|s| s.trim().to_ascii_uppercase()) {
        Some(c) if c.contains("UTF") => ("UTF-8", utf8),
        Some(c) if c.contains("1250") => ("Windows-1250", cp1250),
        _ if std::str::from_utf8(sample).is_ok() => ("UTF-8", utf8),
        _ => ("Windows-1250", cp1250),
    }
}

struct Dbf {
    names: Vec<String>,
    rows: Vec<Vec<String>>,
    encoding: &'static str,
}

fn read_dbf(dbf: &[u8], cpg: Option<&str>) -> Result<Dbf, String> {
    if dbf.len() < 32 {
        return Err("Plik DBF jest za krótki.".into());
    }
    let count = u32::from_le_bytes([dbf[4], dbf[5], dbf[6], dbf[7]]) as usize;
    let header = u16::from_le_bytes([dbf[8], dbf[9]]) as usize;
    let rec_len = u16::from_le_bytes([dbf[10], dbf[11]]) as usize;
    let mut fields: Vec<(String, u8, usize)> = Vec::new();
    let mut at = 32;
    while at + 32 <= dbf.len().min(header) && dbf[at] != 0x0D {
        let raw = &dbf[at..at + 11];
        let name = String::from_utf8_lossy(&raw[..raw.iter().position(|&b| b == 0).unwrap_or(11)])
            .trim()
            .to_string();
        fields.push((name, dbf[at + 11], dbf[at + 16] as usize));
        at += 32;
    }
    let body = dbf.get(header..).unwrap_or(&[]);
    let (encoding, decode) = decoder(cpg, &body[..body.len().min(200_000)]);
    let mut rows = Vec::with_capacity(count.min(MAX_RECORDS));
    for r in 0..count.min(MAX_RECORDS) {
        let Some(rec) = body.get(r * rec_len..(r + 1) * rec_len) else {
            break;
        };
        let mut pos = 1;
        let mut row = Vec::with_capacity(fields.len());
        for (_, kind, len) in &fields {
            let raw = rec.get(pos..pos + len).unwrap_or(&[]);
            pos += len;
            let v = decode(raw).trim().trim_matches(char::from(0)).to_string();
            // Liczby i daty bez zmian; logiczne jako tak/nie.
            row.push(match kind {
                b'L' => match v.as_str() {
                    "T" | "t" | "Y" | "y" => "tak".into(),
                    "F" | "f" | "N" | "n" => "nie".into(),
                    _ => String::new(),
                },
                _ => v,
            });
        }
        rows.push(row);
    }
    Ok(Dbf {
        names: fields.into_iter().map(|f| f.0).collect(),
        rows,
        encoding,
    })
}

/// Kod EPSG z PRJ (WKT): `AUTHORITY["EPSG", …]` układu, nazwa albo parametry polskich układów.
pub fn epsg_from_prj(wkt: &str) -> Option<u32> {
    let w = wkt.to_ascii_uppercase();
    // Ostatni AUTHORITY dotyczy całego układu (wcześniejsze: elipsoida, datum, jednostki).
    if let Some(i) = w.rfind("AUTHORITY[\"EPSG\"") {
        let code: String = w[i + 16..]
            .chars()
            .skip_while(|c| !c.is_ascii_digit())
            .take_while(|c| c.is_ascii_digit())
            .collect();
        if let Ok(c) = code.parse::<u32>() {
            if w.trim_end().ends_with("]]") && w[i..].matches(']').count() <= 2 {
                return Some(c);
            }
        }
    }
    if w.starts_with("GEOGCS") {
        return Some(4326);
    }
    let param = |name: &str| -> Option<f64> {
        let i = w.find(&format!("PARAMETER[\"{name}\""))?;
        w[i..]
            .split(',')
            .nth(1)?
            .trim_end_matches(']')
            .trim()
            .parse()
            .ok()
    };
    let cm = param("CENTRAL_MERIDIAN")?;
    let fe = param("FALSE_EASTING").unwrap_or(0.0);
    let k = param("SCALE_FACTOR").unwrap_or(1.0);
    if (k - 0.9993).abs() < 1e-6 && (cm - 19.0).abs() < 1e-6 {
        return Some(2180);
    }
    if (k - 0.999923).abs() < 1e-7 {
        return match cm as i64 {
            15 => Some(2176),
            18 => Some(2177),
            21 => Some(2178),
            24 => Some(2179),
            _ => None,
        };
    }
    if (k - 0.9996).abs() < 1e-7 && (fe - 500_000.0).abs() < 1e-3 {
        let zone = ((cm + 183.0) / 6.0).round() as u32;
        return (33..=35).contains(&zone).then_some(25800 + zone);
    }
    None
}

/// Zamienia Shapefile na GML 3.2 (klasa `name`). `default_epsg`, gdy PRJ nie ma albo nie da się go
/// rozpoznać.
pub fn shp_to_gml(
    name: &str,
    shp: &[u8],
    dbf: Option<&[u8]>,
    prj: Option<&str>,
    cpg: Option<&str>,
    default_epsg: u32,
) -> Result<(String, ShpReport), String> {
    let (shapes, file_type) = read_shapes(shp)?;
    let table = match dbf {
        Some(b) => Some(read_dbf(b, cpg)?),
        None => None,
    };
    let from_prj = prj.and_then(epsg_from_prj);
    // Bez PRJ: rozpoznanie po współrzędnych pierwszego obiektu (PL-2000, PL-1992).
    let guess = || {
        shapes
            .iter()
            .find_map(|s| match s {
                Shape::Points(p) => p.first().map(|q| [q[0], q[1]]),
                Shape::Lines(l) => l.first().and_then(|v| v.first()).copied(),
                Shape::Polygons(p) => p
                    .first()
                    .and_then(|r| r.first())
                    .and_then(|v| v.first())
                    .copied(),
                Shape::Null => None,
            })
            .and_then(|p| pikieta_crs::guess_epsg(p[0], p[1]))
            .filter(|c| (2176..=2180).contains(c))
    };
    let guessed = if from_prj.is_none() { guess() } else { None };
    let epsg = from_prj.or(guessed).unwrap_or(default_epsg);
    let srs = format!("urn:ogc:def:crs:EPSG::{epsg}");
    let class = element_name(name);
    let fields: Vec<String> = table
        .as_ref()
        .map(|t| t.names.iter().map(|n| element_name(n)).collect())
        .unwrap_or_default();
    let mut out = String::with_capacity(shp.len() * 2);
    out.push_str(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gml:FeatureCollection xmlns:gml=\"http://www.opengis.net/gml/3.2\" \
         xmlns:shp=\"urn:pikieta:shp\" gml:id=\"shp\">\n",
    );
    // GML w układach EPSG: kolejność osi północ, wschód (szerokość, długość dla WGS 84).
    let pos = |p: &[f64; 2]| format!("{} {}", p[1], p[0]);
    let ring = |r: &Vec<[f64; 2]>| {
        let mut v: Vec<String> = r.iter().map(pos).collect();
        if r.first() != r.last() {
            v.push(pos(&r[0]));
        }
        format!(
            "<gml:LinearRing><gml:posList>{}</gml:posList></gml:LinearRing>",
            v.join(" ")
        )
    };
    let mut nulls = 0;
    for (i, s) in shapes.iter().enumerate() {
        let geom = match s {
            Shape::Null => {
                nulls += 1;
                String::new()
            }
            Shape::Points(p) if p.len() == 1 => {
                format!("<gml:Point gml:id=\"g{i}\" srsName=\"{srs}\"><gml:pos>{}</gml:pos></gml:Point>", pos(&[p[0][0], p[0][1]]))
            }
            Shape::Points(p) => format!(
                "<gml:MultiPoint gml:id=\"g{i}\" srsName=\"{srs}\">{}</gml:MultiPoint>",
                p.iter()
                    .enumerate()
                    .map(|(k, q)| format!("<gml:pointMember><gml:Point gml:id=\"g{i}p{k}\"><gml:pos>{}</gml:pos></gml:Point></gml:pointMember>", pos(&[q[0], q[1]])))
                    .collect::<String>()
            ),
            Shape::Lines(parts) if parts.len() == 1 => format!(
                "<gml:LineString gml:id=\"g{i}\" srsName=\"{srs}\"><gml:posList>{}</gml:posList></gml:LineString>",
                parts[0].iter().map(pos).collect::<Vec<_>>().join(" ")
            ),
            Shape::Lines(parts) => format!(
                "<gml:MultiCurve gml:id=\"g{i}\" srsName=\"{srs}\">{}</gml:MultiCurve>",
                parts
                    .iter()
                    .enumerate()
                    .map(|(k, l)| format!(
                        "<gml:curveMember><gml:LineString gml:id=\"g{i}l{k}\"><gml:posList>{}</gml:posList></gml:LineString></gml:curveMember>",
                        l.iter().map(pos).collect::<Vec<_>>().join(" ")
                    ))
                    .collect::<String>()
            ),
            Shape::Polygons(polys) => {
                let poly = |id: String, p: &Vec<Vec<[f64; 2]>>, srs_attr: &str| {
                    let holes: String = p[1..].iter().map(|r| format!("<gml:interior>{}</gml:interior>", ring(r))).collect();
                    format!("<gml:Polygon gml:id=\"{id}\"{srs_attr}><gml:exterior>{}</gml:exterior>{holes}</gml:Polygon>", ring(&p[0]))
                };
                if polys.len() == 1 {
                    poly(format!("g{i}"), &polys[0], &format!(" srsName=\"{srs}\""))
                } else {
                    format!(
                        "<gml:MultiSurface gml:id=\"g{i}\" srsName=\"{srs}\">{}</gml:MultiSurface>",
                        polys.iter().enumerate().map(|(k, p)| format!("<gml:surfaceMember>{}</gml:surfaceMember>", poly(format!("g{i}s{k}"), p, ""))).collect::<String>()
                    )
                }
            }
        };
        let _ = write!(out, "<gml:featureMember><shp:{class} gml:id=\"f{i}\">");
        if !geom.is_empty() {
            let _ = write!(out, "<shp:geometria>{geom}</shp:geometria>");
        }
        if let Some(row) = table.as_ref().and_then(|t| t.rows.get(i)) {
            for (f, v) in fields.iter().zip(row) {
                if !v.is_empty() {
                    let _ = write!(out, "<shp:{f}>{}</shp:{f}>", xml_escape(v));
                }
            }
        }
        if let Shape::Points(p) = s {
            if p.len() == 1 && p[0][2] != 0.0 {
                let _ = write!(out, "<shp:z>{}</shp:z>", p[0][2]);
            }
        }
        let _ = writeln!(out, "</shp:{class}></gml:featureMember>");
    }
    out.push_str("</gml:FeatureCollection>\n");
    let report = ShpReport {
        records: shapes.len(),
        nulls,
        shape_type: type_name(file_type),
        fields: fields.len(),
        epsg_from_prj: from_prj,
        epsg_guess: guessed,
        encoding: table.as_ref().map_or("—", |t| t.encoding),
    };
    Ok((out, report))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Minimalny SHP z jednym wielobokiem (kwadrat zgodnie z zegarem z otworem) i jednym punktem pustym.
    fn shp_polygon() -> Vec<u8> {
        let outer = [
            [0.0, 0.0],
            [0.0, 10.0],
            [10.0, 10.0],
            [10.0, 0.0],
            [0.0, 0.0],
        ];
        let hole = [[2.0, 2.0], [4.0, 2.0], [4.0, 4.0], [2.0, 4.0], [2.0, 2.0]];
        let mut rec = Vec::new();
        rec.extend(5i32.to_le_bytes());
        rec.extend([0u8; 32]);
        rec.extend(2i32.to_le_bytes());
        rec.extend(10i32.to_le_bytes());
        rec.extend(0i32.to_le_bytes());
        rec.extend(5i32.to_le_bytes());
        for p in outer.iter().chain(hole.iter()) {
            rec.extend(f64::to_le_bytes(p[0]));
            rec.extend(f64::to_le_bytes(p[1]));
        }
        let mut f = vec![0u8; 100];
        f[0..4].copy_from_slice(&9994i32.to_be_bytes());
        f[28..32].copy_from_slice(&1000i32.to_le_bytes());
        f[32..36].copy_from_slice(&5i32.to_le_bytes());
        for (n, r) in [rec, 0i32.to_le_bytes().to_vec()].iter().enumerate() {
            f.extend((n as i32 + 1).to_be_bytes());
            f.extend(((r.len() / 2) as i32).to_be_bytes());
            f.extend(r);
        }
        f
    }

    fn dbf(rows: &[(&str, &str)]) -> Vec<u8> {
        let fields = [("NUMER", 'C', 10usize), ("OPIS", 'C', 12usize)];
        let header = 32 + 32 * fields.len() + 1;
        let rec_len = 1 + fields.iter().map(|f| f.2).sum::<usize>();
        let mut b = vec![0u8; 32];
        b[0] = 3;
        b[4..8].copy_from_slice(&(rows.len() as u32).to_le_bytes());
        b[8..10].copy_from_slice(&(header as u16).to_le_bytes());
        b[10..12].copy_from_slice(&(rec_len as u16).to_le_bytes());
        for (name, kind, len) in fields {
            let mut d = vec![0u8; 32];
            d[..name.len()].copy_from_slice(name.as_bytes());
            d[11] = kind as u8;
            d[16] = len as u8;
            b.extend(d);
        }
        b.push(0x0D);
        for (a, c) in rows {
            b.push(b' ');
            for (v, len) in [(a, 10), (c, 12)] {
                let mut e = pikieta_core::cp1250::encode_str(v);
                e.resize(len, b' ');
                b.extend(e);
            }
        }
        b
    }

    #[test]
    fn polygon_with_hole_and_cp1250_attributes() {
        let d = dbf(&[("1/2", "łąka"), ("", "")]);
        let (gml, rep) = shp_to_gml("działki", &shp_polygon(), Some(&d), None, None, 2178).unwrap();
        assert_eq!(
            (rep.records, rep.nulls, rep.shape_type, rep.fields),
            (2, 1, "wieloboki", 2)
        );
        assert_eq!(rep.encoding, "Windows-1250");
        assert!(gml.contains("<shp:działki gml:id=\"f0\">"));
        assert!(gml.contains("srsName=\"urn:ogc:def:crs:EPSG::2178\""));
        assert!(gml.contains("<gml:interior>"));
        assert!(gml.contains("<shp:NUMER>1/2</shp:NUMER><shp:OPIS>łąka</shp:OPIS>"));
        // Oś północ, wschód: punkt (x=0, y=10) zapisany jako „10 0”.
        assert!(gml.contains("<gml:posList>0 0 10 0 10 10 0 10 0 0</gml:posList>"));
    }

    #[test]
    fn prj_is_recognised() {
        assert_eq!(
            epsg_from_prj(
                r#"PROJCS["ETRS89 / Poland CS92",GEOGCS["ETRS89",DATUM["European_Terrestrial_Reference_System_1989",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",19],PARAMETER["scale_factor",0.9993],PARAMETER["false_easting",500000],PARAMETER["false_northing",-5300000],UNIT["metre",1]]"#
            ),
            Some(2180)
        );
        assert_eq!(
            epsg_from_prj(
                r#"PROJCS["ETRF2000-PL_CS2000_21",GEOGCS["GCS_ETRF2000-PL",DATUM["D_ETRF2000_PL",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",7500000.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",21.0],PARAMETER["Scale_Factor",0.999923],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]"#
            ),
            Some(2178)
        );
        assert_eq!(
            epsg_from_prj(
                r#"GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]"#
            ),
            Some(4326)
        );
    }

    #[test]
    fn not_shp_is_refused() {
        assert!(shp_to_gml("x", b"hello", None, None, None, 2180)
            .unwrap_err()
            .contains("SHP"));
    }
}
