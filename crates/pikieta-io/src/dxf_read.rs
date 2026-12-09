//! Odczyt DXF (ASCII, każda wersja) i zamiana na GML 3.2, który Pikieta wczytuje jak każdą warstwę
//! GML (mapa, tabela atrybutów, identyfikacja, eksport).
//!
//! Czytane obiekty sekcji ENTITIES: POINT, LINE, LWPOLYLINE i POLYLINE (łuki z `bulge` przybliżone
//! odcinkami, zamknięte jako wieloboki), CIRCLE (wielobok), ARC, TEXT i MTEXT (punkt z tekstem),
//! INSERT (punkt wstawienia bloku z jego nazwą; zawartość bloków nie jest rysowana). Pozostałe
//! (HATCH, DIMENSION, SPLINE…) są pomijane i liczone w raporcie.
//!
//! Klasa obiektu w GML to nazwa warstwy DXF; atrybuty: `warstwa`, `typ`, `tekst`, `z` (wysokość),
//! `kat` (obrót w stopniach). Rysunek nie zapisuje układu: przyjmowany jest układ wskazany przez
//! wywołującego, a X rysunku to wschód, Y północ.

use std::collections::BTreeMap;
use std::f64::consts::PI;
use std::fmt::Write;

/// Najwięcej obiektów z jednego rysunku.
const MAX_ENTITIES: usize = 2_000_000;
/// Najwięcej wierzchołków jednej linii.
const MAX_VERTICES: usize = 1_000_000;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct DxfReport {
    /// Obiekty zapisane do GML według typu DXF.
    pub read: BTreeMap<String, usize>,
    /// Pominięte typy obiektów i ich liczba.
    pub skipped: BTreeMap<String, usize>,
    /// Liczba warstw z obiektami.
    pub layers: usize,
    /// Strona kodowa tekstu (`UTF-8` albo `Windows-1250`).
    pub encoding: &'static str,
    /// Układ rozpoznany po współrzędnych (PL-2000, PL-1992); `None`: przyjęty układ wywołującego.
    pub epsg_guess: Option<u32>,
}

#[derive(Debug, Clone)]
enum Geom {
    Point([f64; 3]),
    Line(Vec<[f64; 3]>),
    Polygon(Vec<[f64; 3]>),
    /// Wielobok z otworami (obrys HATCH): pierwszy pierścień zewnętrzny.
    Rings(Vec<Vec<[f64; 3]>>),
}

#[derive(Debug, Clone)]
struct Entity {
    kind: &'static str,
    layer: String,
    geom: Geom,
    text: String,
    angle: f64,
}

/// Tekst pliku: UTF-8 (DXF 2007 i nowsze) albo Windows-1250 (starsze, polskie programy).
fn decode(bytes: &[u8]) -> (String, &'static str) {
    match std::str::from_utf8(bytes) {
        Ok(s) => (s.to_string(), "UTF-8"),
        Err(_) => (
            bytes
                .iter()
                .map(|&b| pikieta_core::cp1250::decode(b))
                .collect(),
            "Windows-1250",
        ),
    }
}

/// Tekst DXF: `\U+XXXX`, kody formatowania MTEXT (`\P` nowy wiersz, `\f…;`, `{}`), `%%c`, `%%d`, `%%p`.
fn clean_text(s: &str) -> String {
    let mut out = String::new();
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '\\' => match it.next() {
                Some('U') if it.peek() == Some(&'+') => {
                    it.next();
                    let hex: String = (0..4).filter_map(|_| it.next()).collect();
                    if let Some(ch) = u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32) {
                        out.push(ch);
                    }
                }
                Some('P') | Some('X') => out.push(' '),
                Some('~') => out.push(' '),
                Some('\\') => out.push('\\'),
                Some('{') => out.push('{'),
                Some('}') => out.push('}'),
                // Formatowanie z parametrem do średnika (\f, \H, \C, \A, \Q, \W, \T, \S…).
                Some(_) => {
                    for c in it.by_ref() {
                        if c == ';' {
                            break;
                        }
                    }
                }
                None => {}
            },
            '{' | '}' => {}
            '%' if it.peek() == Some(&'%') => {
                it.next();
                match it.next().map(|c| c.to_ascii_lowercase()) {
                    Some('c') => out.push('Ø'),
                    Some('d') => out.push('°'),
                    Some('p') => out.push('±'),
                    Some('%') => out.push('%'),
                    _ => {}
                }
            }
            c => out.push(c),
        }
    }
    out.trim().to_string()
}

/// Łuk z `bulge` (tangens ćwiartki kąta środkowego) między dwoma punktami jako punkty pośrednie.
fn bulge_points(a: [f64; 3], b: [f64; 3], bulge: f64) -> Vec<[f64; 3]> {
    if bulge.abs() < 1e-9 {
        return Vec::new();
    }
    let theta = 4.0 * bulge.atan();
    let chord = ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt();
    if chord < 1e-9 {
        return Vec::new();
    }
    let r = chord / (2.0 * (theta / 2.0).sin());
    // Środek po lewej stronie cięciwy dla wybrzuszenia dodatniego (łuk przeciwnie do zegara).
    let mid = [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0];
    let d = r * (theta / 2.0).cos();
    let (ux, uy) = ((b[0] - a[0]) / chord, (b[1] - a[1]) / chord);
    let c = [mid[0] - uy * d, mid[1] + ux * d];
    let a0 = (a[1] - c[1]).atan2(a[0] - c[0]);
    let n = ((theta.abs() / (PI / 36.0)).ceil() as usize).clamp(2, 180);
    (1..n)
        .map(|i| {
            let t = a0 + theta * i as f64 / n as f64;
            [
                c[0] + r.abs() * t.cos(),
                c[1] + r.abs() * t.sin(),
                a[2] + (b[2] - a[2]) * i as f64 / n as f64,
            ]
        })
        .collect()
}

fn arc_points(c: [f64; 3], r: f64, start: f64, end: f64) -> Vec<[f64; 3]> {
    let mut sweep = end - start;
    while sweep <= 0.0 {
        sweep += 2.0 * PI;
    }
    let n = ((sweep / (PI / 36.0)).ceil() as usize).clamp(4, 360);
    (0..=n)
        .map(|i| {
            let t = start + sweep * i as f64 / n as f64;
            [c[0] + r * t.cos(), c[1] + r * t.sin(), c[2]]
        })
        .collect()
}

/// Para (kod, wartość).
type Pair<'a> = (i32, &'a str);

fn pairs(text: &str) -> Vec<Pair<'_>> {
    let mut out = Vec::new();
    let mut lines = text.lines();
    while let (Some(code), Some(value)) = (lines.next(), lines.next()) {
        let Ok(code) = code.trim().parse::<i32>() else {
            break;
        };
        out.push((code, value.trim_end_matches('\r')));
    }
    out
}

fn f(v: &str) -> f64 {
    v.trim().parse().unwrap_or(0.0)
}

/// Zamienia rysunek DXF na GML 3.2 w układzie `epsg`. Błąd, gdy to nie jest DXF tekstowy.
pub fn dxf_to_gml(bytes: &[u8], epsg: u32) -> Result<(String, DxfReport), String> {
    if bytes.starts_with(b"AutoCAD Binary DXF") {
        return Err(
            "Binarny DXF nie jest obsługiwany; zapisz rysunek jako DXF tekstowy (ASCII).".into(),
        );
    }
    let (text, encoding) = decode(bytes);
    let p = pairs(&text);
    if !p.iter().any(|&(c, v)| c == 2 && v.trim() == "ENTITIES") {
        return Err("To nie jest rysunek DXF (brak sekcji ENTITIES).".into());
    }
    let mut report = DxfReport {
        encoding,
        ..Default::default()
    };
    let entities = read_entities(&p, &mut report)?;
    // Rysunek nie zapisuje układu: rozpoznanie po współrzędnych (tylko układy płaskie PL).
    let first = entities.iter().find_map(|e| match &e.geom {
        Geom::Point(p) => Some(*p),
        Geom::Line(v) | Geom::Polygon(v) => v.first().copied(),
        Geom::Rings(r) => r.first().and_then(|v| v.first()).copied(),
    });
    report.epsg_guess = first
        .and_then(|p| pikieta_crs::guess_epsg(p[0], p[1]))
        .filter(|c| (2176..=2180).contains(c));
    let gml = to_gml(&entities, report.epsg_guess.unwrap_or(epsg));
    report.layers = entities
        .iter()
        .map(|e| e.layer.as_str())
        .collect::<std::collections::HashSet<_>>()
        .len();
    Ok((gml, report))
}

fn read_entities(p: &[Pair<'_>], report: &mut DxfReport) -> Result<Vec<Entity>, String> {
    // Początek i koniec sekcji ENTITIES.
    let start = p
        .windows(2)
        .position(|w| w[0] == (0, "SECTION") && w[1].0 == 2 && w[1].1.trim() == "ENTITIES")
        .ok_or("Brak sekcji ENTITIES.")?
        + 2;
    let end = p[start..]
        .iter()
        .position(|&(c, v)| c == 0 && v.trim() == "ENDSEC")
        .map_or(p.len(), |i| start + i);
    let body = &p[start..end];
    // Obiekty zaczynają się od kodu 0.
    let mut heads: Vec<usize> = body
        .iter()
        .enumerate()
        .filter(|(_, (c, _))| *c == 0)
        .map(|(i, _)| i)
        .collect();
    heads.push(body.len());
    let mut out = Vec::new();
    let mut i = 0;
    while i + 1 < heads.len() {
        if out.len() >= MAX_ENTITIES {
            return Err(format!("Rysunek ma ponad {MAX_ENTITIES} obiektów."));
        }
        let kind = body[heads[i]].1.trim().to_string();
        let g = &body[heads[i] + 1..heads[i + 1]];
        let layer = g
            .iter()
            .find(|(c, _)| *c == 8)
            .map_or("0", |(_, v)| v.trim())
            .to_string();
        let get = |code: i32| g.iter().find(|(c, _)| *c == code).map(|(_, v)| *v);
        let num = |code: i32| get(code).map(f).unwrap_or(0.0);
        let at = |base: i32| [num(base), num(base + 10), num(base + 20)];
        let mut push = |kind: &'static str, geom: Geom, text: String, angle: f64| {
            *report.read.entry(kind.to_string()).or_default() += 1;
            out.push(Entity {
                kind,
                layer: layer.clone(),
                geom,
                text,
                angle,
            });
        };
        match kind.as_str() {
            "POINT" => push("POINT", Geom::Point(at(10)), String::new(), 0.0),
            "LINE" => push("LINE", Geom::Line(vec![at(10), at(11)]), String::new(), 0.0),
            "CIRCLE" => {
                let mut pts = arc_points(at(10), num(40), 0.0, 2.0 * PI);
                pts.pop();
                push("CIRCLE", Geom::Polygon(pts), String::new(), 0.0)
            }
            "ARC" => push(
                "ARC",
                Geom::Line(arc_points(
                    at(10),
                    num(40),
                    num(50).to_radians(),
                    num(51).to_radians(),
                )),
                String::new(),
                0.0,
            ),
            "TEXT" | "MTEXT" | "ATTRIB" => {
                let mut t = get(3).map(str::to_string).unwrap_or_default();
                // MTEXT: dłuższy tekst w kolejnych grupach 3, zakończony grupą 1.
                if kind == "MTEXT" {
                    t = g
                        .iter()
                        .filter(|(c, _)| *c == 3)
                        .map(|(_, v)| *v)
                        .collect::<String>();
                }
                t.push_str(get(1).unwrap_or(""));
                let angle = if kind == "MTEXT" && get(50).is_none() {
                    num(21).atan2(num(11)).to_degrees()
                } else {
                    num(50)
                };
                let k = if kind == "MTEXT" { "MTEXT" } else { "TEXT" };
                push(k, Geom::Point(at(10)), clean_text(&t), angle)
            }
            "INSERT" => push(
                "INSERT",
                Geom::Point(at(10)),
                get(2).unwrap_or("").to_string(),
                num(50),
            ),
            "LWPOLYLINE" => {
                let z = num(38);
                let closed = (get(70).map(f).unwrap_or(0.0) as i64) & 1 == 1;
                let mut verts: Vec<([f64; 3], f64)> = Vec::new();
                for (c, v) in g {
                    match c {
                        10 => verts.push(([f(v), 0.0, z], 0.0)),
                        20 => {
                            if let Some(last) = verts.last_mut() {
                                last.0[1] = f(v)
                            }
                        }
                        42 => {
                            if let Some(last) = verts.last_mut() {
                                last.1 = f(v)
                            }
                        }
                        _ => {}
                    }
                    if verts.len() > MAX_VERTICES {
                        return Err("Linia ma za dużo wierzchołków.".into());
                    }
                }
                push("LWPOLYLINE", poly(&verts, closed), String::new(), 0.0)
            }
            "POLYLINE" => {
                let closed = (get(70).map(f).unwrap_or(0.0) as i64) & 1 == 1;
                let mut verts: Vec<([f64; 3], f64)> = Vec::new();
                let mut j = i + 1;
                while j + 1 < heads.len() {
                    let k = body[heads[j]].1.trim();
                    if k != "VERTEX" {
                        break;
                    }
                    let vg = &body[heads[j] + 1..heads[j + 1]];
                    let vn = |code: i32| {
                        vg.iter()
                            .find(|(c, _)| *c == code)
                            .map(|(_, v)| f(v))
                            .unwrap_or(0.0)
                    };
                    verts.push(([vn(10), vn(20), vn(30)], vn(42)));
                    j += 1;
                }
                // Pominięcie SEQEND.
                if j + 1 < heads.len() && body[heads[j]].1.trim() == "SEQEND" {
                    j += 1;
                }
                i = j;
                push("POLYLINE", poly(&verts, closed), String::new(), 0.0);
                continue;
            }
            "HATCH" => {
                let rings = hatch_rings(g);
                if !rings.is_empty() {
                    push("HATCH", Geom::Rings(rings), String::new(), 0.0)
                } else {
                    *report
                        .skipped
                        .entry("HATCH (bez obrysu)".into())
                        .or_default() += 1
                }
            }
            "SEQEND" | "VERTEX" | "ATTDEF" => {}
            other => *report.skipped.entry(other.to_string()).or_default() += 1,
        }
        i += 1;
    }
    Ok(out)
}

/// Obrysy HATCH: ścieżki z linii łamanej (z wybrzuszeniami) albo z krawędzi (odcinki i łuki).
/// Elipsy i krzywe sklejane w obrysie są pomijane (ścieżka bez nich może być niedomknięta).
fn hatch_rings(g: &[Pair<'_>]) -> Vec<Vec<[f64; 3]>> {
    let Some(start) = g.iter().position(|(c, _)| *c == 91) else {
        return Vec::new();
    };
    let paths = f(g[start].1) as usize;
    let z = g
        .iter()
        .take(start)
        .find(|(c, _)| *c == 30)
        .map_or(0.0, |(_, v)| f(v));
    let mut k = start + 1;
    let mut rings = Vec::new();
    let next = |k: &mut usize, code: i32| -> Option<f64> {
        let v = (*k < g.len() && g[*k].0 == code).then(|| f(g[*k].1));
        if v.is_some() {
            *k += 1;
        }
        v
    };
    for _ in 0..paths.min(10_000) {
        // Typ ścieżki (92): bit 2 to linia łamana.
        while k < g.len() && g[k].0 != 92 {
            k += 1;
        }
        let Some(flags) = next(&mut k, 92) else { break };
        let mut pts: Vec<[f64; 3]> = Vec::new();
        if (flags as i64) & 2 != 0 {
            let has_bulge = next(&mut k, 72).unwrap_or(0.0) != 0.0;
            let _closed = next(&mut k, 73);
            let n = next(&mut k, 93).unwrap_or(0.0) as usize;
            let mut verts: Vec<([f64; 3], f64)> = Vec::with_capacity(n.min(MAX_VERTICES));
            for _ in 0..n.min(MAX_VERTICES) {
                let (Some(x), Some(y)) = (next(&mut k, 10), next(&mut k, 20)) else {
                    break;
                };
                let b = if has_bulge {
                    next(&mut k, 42).unwrap_or(0.0)
                } else {
                    0.0
                };
                verts.push(([x, y, z], b));
            }
            if let Geom::Polygon(p) | Geom::Line(p) = poly(&verts, true) {
                pts = p;
            }
        } else {
            let edges = next(&mut k, 93).unwrap_or(0.0) as usize;
            for _ in 0..edges.min(MAX_VERTICES) {
                match next(&mut k, 72).map(|t| t as i64) {
                    Some(1) => {
                        let a = [
                            next(&mut k, 10).unwrap_or(0.0),
                            next(&mut k, 20).unwrap_or(0.0),
                            z,
                        ];
                        let _ = (next(&mut k, 11), next(&mut k, 21));
                        pts.push(a);
                    }
                    Some(2) => {
                        let c = [
                            next(&mut k, 10).unwrap_or(0.0),
                            next(&mut k, 20).unwrap_or(0.0),
                            z,
                        ];
                        let r = next(&mut k, 40).unwrap_or(0.0);
                        let (a0, a1) = (
                            next(&mut k, 50).unwrap_or(0.0),
                            next(&mut k, 51).unwrap_or(0.0),
                        );
                        let ccw = next(&mut k, 73).unwrap_or(1.0) != 0.0;
                        let mut arc = if ccw {
                            arc_points(c, r, a0.to_radians(), a1.to_radians())
                        } else {
                            // Kąty łuku zgodnego z zegarem są zapisane w odwróconym układzie.
                            let mut v = arc_points(c, r, (-a1).to_radians(), (-a0).to_radians());
                            v.reverse();
                            v
                        };
                        arc.pop();
                        pts.extend(arc);
                    }
                    // Elipsa (3) i krzywa sklejana (4): pomijane do następnej krawędzi.
                    Some(_) => {
                        while k < g.len() && g[k].0 != 72 && g[k].0 != 97 && g[k].0 != 92 {
                            k += 1;
                        }
                    }
                    None => break,
                }
            }
        }
        if pts.len() >= 3 {
            rings.push(pts);
        }
    }
    rings
}

/// Linia z wierzchołków z wybrzuszeniami; zamknięta i co najmniej 3 wierzchołki: wielobok.
fn poly(verts: &[([f64; 3], f64)], closed: bool) -> Geom {
    let mut pts = Vec::with_capacity(verts.len());
    for (k, (p, bulge)) in verts.iter().enumerate() {
        pts.push(*p);
        let next = if k + 1 < verts.len() {
            Some(verts[k + 1].0)
        } else if closed {
            Some(verts[0].0)
        } else {
            None
        };
        if let Some(n) = next {
            pts.extend(bulge_points(*p, n, *bulge));
        }
    }
    if closed && pts.len() >= 3 {
        Geom::Polygon(pts)
    } else {
        Geom::Line(pts)
    }
}

pub(crate) fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Nazwa warstwy jako nazwa elementu XML (litery, cyfry, `_`, `-`, `.`; nie od cyfry).
pub(crate) fn element_name(layer: &str) -> String {
    let mut s: String = layer
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '_' || c == '-' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if s.is_empty() || !s.starts_with(|c: char| c.is_alphabetic() || c == '_') {
        s.insert_str(0, "W_");
    }
    s
}

fn to_gml(entities: &[Entity], epsg: u32) -> String {
    let srs = format!("urn:ogc:def:crs:EPSG::{epsg}");
    let mut out = String::with_capacity(entities.len() * 400);
    out.push_str(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gml:FeatureCollection xmlns:gml=\"http://www.opengis.net/gml/3.2\" \
         xmlns:dxf=\"urn:pikieta:dxf\" gml:id=\"dxf\">\n",
    );
    // GML w układach 2176–2180: kolejność osi północ, wschód.
    let pos = |p: &[f64; 3]| format!("{} {}", p[1], p[0]);
    for (i, e) in entities.iter().enumerate() {
        let name = element_name(&e.layer);
        let geom = match &e.geom {
            Geom::Point(p) => format!("<gml:Point gml:id=\"g{i}\" srsName=\"{srs}\"><gml:pos>{}</gml:pos></gml:Point>", pos(p)),
            Geom::Line(pts) if pts.len() >= 2 => format!(
                "<gml:LineString gml:id=\"g{i}\" srsName=\"{srs}\"><gml:posList>{}</gml:posList></gml:LineString>",
                pts.iter().map(pos).collect::<Vec<_>>().join(" ")
            ),
            Geom::Polygon(pts) => {
                let mut ring: Vec<String> = pts.iter().map(pos).collect();
                ring.push(pos(&pts[0]));
                format!(
                    "<gml:Polygon gml:id=\"g{i}\" srsName=\"{srs}\"><gml:exterior><gml:LinearRing><gml:posList>{}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon>",
                    ring.join(" ")
                )
            }
            Geom::Rings(rings) => {
                let ring = |pts: &Vec<[f64; 3]>| {
                    let mut r: Vec<String> = pts.iter().map(pos).collect();
                    r.push(pos(&pts[0]));
                    format!("<gml:LinearRing><gml:posList>{}</gml:posList></gml:LinearRing>", r.join(" "))
                };
                let holes: String = rings[1..].iter().map(|r| format!("<gml:interior>{}</gml:interior>", ring(r))).collect();
                format!(
                    "<gml:Polygon gml:id=\"g{i}\" srsName=\"{srs}\"><gml:exterior>{}</gml:exterior>{holes}</gml:Polygon>",
                    ring(&rings[0])
                )
            }
            Geom::Line(_) => continue,
        };
        let z = match &e.geom {
            Geom::Point(p) => p[2],
            Geom::Line(v) | Geom::Polygon(v) => v.first().map_or(0.0, |p| p[2]),
            Geom::Rings(r) => r.first().and_then(|v| v.first()).map_or(0.0, |p| p[2]),
        };
        let _ = write!(
            out,
            "<gml:featureMember><dxf:{name} gml:id=\"e{i}\"><dxf:geometria>{geom}</dxf:geometria>\
             <dxf:warstwa>{}</dxf:warstwa><dxf:typ>{}</dxf:typ>",
            xml_escape(&e.layer),
            e.kind
        );
        if !e.text.is_empty() {
            let _ = write!(out, "<dxf:tekst>{}</dxf:tekst>", xml_escape(&e.text));
        }
        if z != 0.0 {
            let _ = write!(out, "<dxf:z>{z}</dxf:z>");
        }
        if e.angle != 0.0 {
            let _ = write!(out, "<dxf:kat>{}</dxf:kat>", (e.angle * 1e4).round() / 1e4);
        }
        let _ = writeln!(out, "</dxf:{name}></gml:featureMember>");
    }
    out.push_str("</gml:FeatureCollection>\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dxf::DxfWriter;

    #[test]
    fn round_trip_from_own_writer() {
        let mut w = DxfWriter::new();
        let l = w.layer("Działki", 2);
        w.polyline(
            &l,
            &[
                [7500000.0, 5500000.0, 0.0],
                [7500010.0, 5500000.0, 0.0],
                [7500010.0, 5500010.0, 0.0],
            ],
            true,
        );
        let t = w.layer("Opisy", 7);
        w.text(&t, [7500005.0, 5500005.0, 0.0], 1.0, 30.0, "Łąka 12/3");
        w.point("0", 7500001.0, 5500002.0, 201.5);
        let (gml, rep) = dxf_to_gml(&w.finish(), 2178).unwrap();
        assert_eq!(rep.encoding, "Windows-1250");
        assert_eq!(rep.read.get("POLYLINE"), Some(&1));
        assert_eq!(rep.read.get("TEXT"), Some(&1));
        assert_eq!(rep.layers, 3);
        // Kolejność osi w GML: północ, wschód; pierścień zamknięty.
        assert!(gml.contains("<gml:posList>5500000 7500000 5500000 7500010 5500010 7500010 5500000 7500000</gml:posList>"));
        assert!(gml.contains("<dxf:DZIALKI gml:id=\"e0\">"));
        assert!(gml.contains("<dxf:tekst>Łąka 12/3</dxf:tekst><dxf:kat>30</dxf:kat>"));
        assert!(gml.contains("<gml:pos>5500002 7500001</gml:pos>"));
        assert!(gml.contains("<dxf:z>201.5</dxf:z>"));
    }

    #[test]
    fn lwpolyline_with_bulge_and_skipped_types() {
        let dxf = "0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\nGranica\n90\n2\n70\n0\n10\n0\n20\n0\n42\n1\n10\n10\n20\n0\n0\nHATCH\n8\nX\n0\nMTEXT\n8\nT\n10\n1\n20\n2\n1\n{\\fArial;Ulica\\PGłówna}\n0\nENDSEC\n0\nEOF\n";
        let (gml, rep) = dxf_to_gml(dxf.as_bytes(), 2180).unwrap();
        assert_eq!(rep.encoding, "UTF-8");
        assert_eq!(rep.skipped.get("HATCH (bez obrysu)"), Some(&1));
        // Półokrąg (bulge 1) z 0,0 do 10,0: punkt pośredni ma |y| = 5 w środku.
        let list = gml
            .split("<gml:posList>")
            .nth(1)
            .unwrap()
            .split('<')
            .next()
            .unwrap();
        let ys: Vec<f64> = list
            .split(' ')
            .step_by(2)
            .map(|v| v.parse().unwrap())
            .collect();
        assert!(ys.iter().any(|y| (y.abs() - 5.0).abs() < 1e-9), "{list}");
        assert!(gml.contains("<dxf:tekst>Ulica Główna</dxf:tekst>"));
    }

    #[test]
    fn not_dxf_is_refused() {
        assert!(dxf_to_gml(b"hello", 2180).unwrap_err().contains("DXF"));
        assert!(clean_text("\\U+0141%%c12").starts_with("ŁØ12"));
    }
}
