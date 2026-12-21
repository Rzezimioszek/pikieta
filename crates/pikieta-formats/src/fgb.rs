//! FlatGeobuf: odczyt (z indeksem przestrzennym albo bez) i zapis (bez indeksu). Format: znacznik
//! `fgb\x03fgb\x00`, nagłówek i obiekty jako bufory FlatBuffers poprzedzone rozmiarem.
//! Specyfikacja: <https://github.com/flatgeobuf/flatgeobuf> (`header.fbs`, `feature.fbs`).

use crate::fb::{u32_at, Builder, Def, Table, Val};
use crate::model::{Feature, Geom, P};
use crate::wkb::densify_arcs;

const MAGIC: [u8; 8] = [0x66, 0x67, 0x62, 0x03, 0x66, 0x67, 0x62, 0x00];

// Rodzaje geometrii.
const UNKNOWN: u8 = 0;
const POINT: u8 = 1;
const LINESTRING: u8 = 2;
const POLYGON: u8 = 3;
const MULTIPOINT: u8 = 4;
const MULTILINESTRING: u8 = 5;
const MULTIPOLYGON: u8 = 6;
const COLLECTION: u8 = 7;
// Krzywe (GDAL zapisuje tak np. działki EGiB z łukami): łuki zagęszczane do łamanych.
const CIRCULARSTRING: u8 = 8;
const COMPOUNDCURVE: u8 = 9;
const CURVEPOLYGON: u8 = 10;
const MULTICURVE: u8 = 11;
const MULTISURFACE: u8 = 12;
const POLYHEDRAL: u8 = 15;
const TIN: u8 = 16;
const TRIANGLE: u8 = 17;

// Typy kolumn.
const LONG: u8 = 7;
const DOUBLE: u8 = 10;
const STRING: u8 = 11;

/// Czy bajty to FlatGeobuf.
pub fn is_fgb(bytes: &[u8]) -> bool {
    bytes.len() >= 8 && bytes[0..3] == MAGIC[0..3] && bytes[4..7] == MAGIC[4..7]
}

/// Rozmiar spakowanego drzewa R (Hilbert) w bajtach: węzły wszystkich poziomów po 40 bajtów.
fn tree_size(items: u64, node_size: u16) -> usize {
    if items == 0 || node_size == 0 {
        return 0;
    }
    let ns = u64::from(node_size.max(2));
    let mut n = items;
    let mut nodes = n;
    loop {
        n = n.div_ceil(ns);
        nodes += n;
        if n == 1 {
            break;
        }
    }
    (nodes * 40) as usize
}

fn points(xy: &[f64], z: &[f64], from: usize, to: usize) -> Vec<P> {
    (from..to)
        .map(|i| {
            [
                xy[2 * i],
                xy[2 * i + 1],
                z.get(i).copied().unwrap_or(f64::NAN),
            ]
        })
        .collect()
}

/// Części według `ends` (indeksy końców w liczbie punktów); bez `ends` jedna część.
fn split(g: &Table) -> Vec<Vec<P>> {
    let xy = g.f64s(1);
    let z = g.f64s(2);
    let n = xy.len() / 2;
    let ends = g.u32s(0);
    if ends.is_empty() {
        return vec![points(&xy, &z, 0, n)];
    }
    let mut out = Vec::new();
    let mut start = 0;
    for e in ends {
        let e = (e as usize).min(n);
        if e > start {
            out.push(points(&xy, &z, start, e));
        }
        start = e;
    }
    out
}

/// Krzywa (łamana, łuk albo krzywa złożona) jako ciąg punktów.
fn curve(g: &Table, kind: u8) -> Vec<P> {
    match kind {
        CIRCULARSTRING => split(g)
            .first()
            .map(|p| densify_arcs(p))
            .unwrap_or_default(),
        COMPOUNDCURVE => {
            let mut out: Vec<P> = Vec::new();
            for part in g.tables(7) {
                let pts = curve(&part, part.u8(6, LINESTRING));
                let skip =
                    usize::from(out.last().is_some_and(|l| {
                        pts.first().is_some_and(|f| f[0] == l[0] && f[1] == l[1])
                    }));
                out.extend(pts.into_iter().skip(skip));
            }
            out
        }
        _ => split(g).into_iter().flatten().collect(),
    }
}

/// Wielobok z krzywymi: pierścienie jako części.
fn curve_polygon(g: &Table) -> Vec<Vec<P>> {
    let parts = g.tables(7);
    if parts.is_empty() {
        return split(g);
    }
    parts
        .iter()
        .map(|r| curve(r, r.u8(6, LINESTRING)))
        .collect()
}

fn geometry(g: &Table, kind: u8) -> Option<Geom> {
    let kind = if kind == UNKNOWN { g.u8(6, 0) } else { kind };
    Some(match kind {
        CIRCULARSTRING | COMPOUNDCURVE => Geom::Lines(vec![curve(g, kind)]),
        CURVEPOLYGON | TRIANGLE => Geom::Polygons(vec![curve_polygon(g)]),
        MULTICURVE => Geom::Lines(
            g.tables(7)
                .iter()
                .map(|c| curve(c, c.u8(6, LINESTRING)))
                .collect(),
        ),
        MULTISURFACE | POLYHEDRAL | TIN => Geom::Polygons(
            g.tables(7)
                .iter()
                .map(|p| match p.u8(6, POLYGON) {
                    CURVEPOLYGON => curve_polygon(p),
                    _ => split(p),
                })
                .collect(),
        ),
        POINT => {
            let xy = g.f64s(1);
            if xy.len() < 2 {
                return None;
            }
            Geom::Point(points(&xy, &g.f64s(2), 0, 1)[0])
        }
        MULTIPOINT => {
            let xy = g.f64s(1);
            Geom::MultiPoint(points(&xy, &g.f64s(2), 0, xy.len() / 2))
        }
        LINESTRING | MULTILINESTRING => Geom::Lines(split(g)),
        POLYGON => Geom::Polygons(vec![split(g)]),
        MULTIPOLYGON => Geom::Polygons(g.tables(7).iter().map(split).collect()),
        COLLECTION => {
            // Zbiór geometrii: części jednego rodzaju (wieloboki przed liniami i punktami).
            let parts: Vec<Geom> = g
                .tables(7)
                .iter()
                .filter_map(|p| geometry(p, UNKNOWN))
                .collect();
            let polys: Vec<_> = parts
                .iter()
                .filter_map(|p| match p {
                    Geom::Polygons(v) => Some(v.clone()),
                    _ => None,
                })
                .flatten()
                .collect();
            if !polys.is_empty() {
                return Some(Geom::Polygons(polys));
            }
            let lines: Vec<_> = parts
                .iter()
                .filter_map(|p| match p {
                    Geom::Lines(v) => Some(v.clone()),
                    _ => None,
                })
                .flatten()
                .collect();
            if !lines.is_empty() {
                return Some(Geom::Lines(lines));
            }
            Geom::MultiPoint(parts.iter().flat_map(Geom::vertices).collect())
        }
        _ => return None,
    })
}

/// Atrybuty z bufora właściwości: numer kolumny (u16) i wartość według typu kolumny.
fn properties(bytes: &[u8], columns: &[(String, u8)]) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut i = 0;
    let fixed = |i: usize, n: usize| bytes.get(i..i + n);
    while i + 2 <= bytes.len() {
        let col = u16::from_le_bytes([bytes[i], bytes[i + 1]]) as usize;
        i += 2;
        let Some((name, kind)) = columns.get(col) else {
            break;
        };
        let (value, size) = match kind {
            0 => (fixed(i, 1).map(|b| (b[0] as i8).to_string()), 1),
            1 => (fixed(i, 1).map(|b| b[0].to_string()), 1),
            2 => (
                fixed(i, 1).map(|b| {
                    if b[0] != 0 {
                        "true".into()
                    } else {
                        "false".into()
                    }
                }),
                1,
            ),
            3 => (
                fixed(i, 2).map(|b| i16::from_le_bytes([b[0], b[1]]).to_string()),
                2,
            ),
            4 => (
                fixed(i, 2).map(|b| u16::from_le_bytes([b[0], b[1]]).to_string()),
                2,
            ),
            5 => (
                fixed(i, 4).map(|b| i32::from_le_bytes(b.try_into().unwrap()).to_string()),
                4,
            ),
            6 => (
                fixed(i, 4).map(|b| u32::from_le_bytes(b.try_into().unwrap()).to_string()),
                4,
            ),
            7 => (
                fixed(i, 8).map(|b| i64::from_le_bytes(b.try_into().unwrap()).to_string()),
                8,
            ),
            8 => (
                fixed(i, 8).map(|b| u64::from_le_bytes(b.try_into().unwrap()).to_string()),
                8,
            ),
            9 => (
                fixed(i, 4).map(|b| f32::from_le_bytes(b.try_into().unwrap()).to_string()),
                4,
            ),
            10 => (
                fixed(i, 8).map(|b| f64::from_le_bytes(b.try_into().unwrap()).to_string()),
                8,
            ),
            _ => {
                // Napis, JSON, data, dane binarne: długość u32 i bajty.
                let Some(n) = u32_at(bytes, i) else { break };
                let n = n as usize;
                let v = bytes.get(i + 4..i + 4 + n).map(|b| {
                    if *kind == 14 {
                        format!("({n} B danych binarnych)")
                    } else {
                        String::from_utf8_lossy(b).into_owned()
                    }
                });
                (v, 4 + n)
            }
        };
        let Some(value) = value else { break };
        out.push((name.clone(), value));
        i += size;
    }
    out
}

/// Obiekty pliku i kod EPSG układu (0, gdy plik go nie podaje).
pub fn read(bytes: &[u8], class: &str) -> Result<(Vec<Feature>, u32), String> {
    if !is_fgb(bytes) {
        return Err("To nie jest plik FlatGeobuf.".into());
    }
    let hs = u32_at(bytes, 8).ok_or("Uszkodzony nagłówek FlatGeobuf.")? as usize;
    let header = bytes
        .get(12..12 + hs)
        .ok_or("Uszkodzony nagłówek FlatGeobuf.")?;
    let h = Table::root(header).ok_or("Uszkodzony nagłówek FlatGeobuf.")?;
    let kind = h.u8(2, UNKNOWN);
    let name = h
        .str(0)
        .filter(|s| !s.is_empty())
        .unwrap_or(class)
        .to_string();
    let columns: Vec<(String, u8)> = h
        .tables(7)
        .iter()
        .map(|c| (c.str(0).unwrap_or("").to_string(), c.u8(1, STRING)))
        .collect();
    let count = h.u64(8, 0);
    let epsg = h
        .table(10)
        .filter(|c| c.str(0).is_none_or(|o| o.eq_ignore_ascii_case("EPSG")))
        .map(|c| c.i32(1, 0))
        .filter(|&c| c > 0)
        .unwrap_or(0) as u32;
    let mut at = 12 + hs + tree_size(count, h.u16(9, 16));
    let mut out = Vec::new();
    while at + 4 <= bytes.len() {
        let size = u32_at(bytes, at).unwrap_or(0) as usize;
        let Some(buf) = bytes.get(at + 4..at + 4 + size) else {
            break;
        };
        at += 4 + size;
        let Some(f) = Table::root(buf) else { continue };
        let own: Vec<(String, u8)> = f
            .tables(2)
            .iter()
            .map(|c| (c.str(0).unwrap_or("").to_string(), c.u8(1, STRING)))
            .collect();
        let cols = if own.is_empty() { &columns } else { &own };
        out.push(Feature {
            class: name.clone(),
            geom: f.table(0).and_then(|g| geometry(&g, kind)),
            attrs: f.bytes(1).map(|b| properties(b, cols)).unwrap_or_default(),
        });
    }
    Ok((out, epsg))
}

/// Typ kolumny z wartości: liczby całkowite, liczby, inaczej napis.
fn column_type(features: &[Feature], key: &str) -> u8 {
    let mut kind = LONG;
    for v in features
        .iter()
        .filter_map(|f| {
            f.attrs
                .iter()
                .find(|(k, _)| k == key)
                .map(|(_, v)| v.as_str())
        })
        .filter(|v| !v.is_empty())
    {
        // Zera wiodące (numery obrębów, kody) to tekst.
        let digits = v.trim_start_matches('-');
        if digits.len() > 1 && digits.starts_with('0') && !digits.starts_with("0.") {
            return STRING;
        }
        if kind == LONG && v.parse::<i64>().is_err() {
            kind = DOUBLE;
        }
        if kind == DOUBLE && v.parse::<f64>().is_err() {
            return STRING;
        }
    }
    kind
}

fn kind_of(g: &Geom) -> u8 {
    match g {
        Geom::Point(_) => POINT,
        Geom::MultiPoint(v) if v.len() == 1 => POINT,
        Geom::MultiPoint(_) => MULTIPOINT,
        Geom::Lines(l) if l.len() == 1 => LINESTRING,
        Geom::Lines(_) => MULTILINESTRING,
        Geom::Polygons(p) if p.len() == 1 => POLYGON,
        Geom::Polygons(_) => MULTIPOLYGON,
    }
}

/// Geometria jako tabela: współrzędne, końce części i części (wielowieloboki).
fn geometry_def(g: &Geom, kind: Option<u8>, z: bool) -> Def {
    let mut xy = Vec::new();
    let mut zs = Vec::new();
    let mut ends = Vec::new();
    let mut push = |pts: &[P], close: bool, ends: &mut Vec<u32>| {
        for p in pts {
            xy.extend_from_slice(&[p[0], p[1]]);
            zs.push(p[2]);
        }
        if close
            && pts.len() > 1
            && (pts[0][0] != pts[pts.len() - 1][0] || pts[0][1] != pts[pts.len() - 1][1])
        {
            xy.extend_from_slice(&[pts[0][0], pts[0][1]]);
            zs.push(pts[0][2]);
        }
        ends.push((xy.len() / 2) as u32);
    };
    let mut parts = Vec::new();
    match g {
        Geom::Point(p) => push(&[*p], false, &mut ends),
        Geom::MultiPoint(v) => push(v, false, &mut ends),
        Geom::Lines(ls) => ls.iter().for_each(|l| push(l, false, &mut ends)),
        Geom::Polygons(ps) if ps.len() == 1 => ps[0].iter().for_each(|r| push(r, true, &mut ends)),
        Geom::Polygons(ps) => {
            parts = ps
                .iter()
                .map(|p| geometry_def(&Geom::Polygons(vec![p.clone()]), Some(POLYGON), z))
                .collect();
        }
    }
    let mut d = Def::default();
    if !parts.is_empty() {
        d = d.with(7, Val::Tables(parts));
    } else {
        if ends.len() > 1 && !matches!(g, Geom::MultiPoint(_)) {
            d = d.with(0, Val::U32s(ends));
        }
        d = d.with(1, Val::F64s(xy));
        if z {
            d = d.with(
                2,
                Val::F64s(
                    zs.into_iter()
                        .map(|v| if v.is_finite() { v } else { 0.0 })
                        .collect(),
                ),
            );
        }
    }
    if let Some(k) = kind {
        d = d.with(6, Val::U8(k));
    }
    d
}

/// Plik FlatGeobuf z obiektami w układzie `epsg` (bez indeksu przestrzennego).
pub fn write(features: &[Feature], epsg: u32, name: &str) -> Vec<u8> {
    let with_geom: Vec<&Feature> = features.iter().filter(|f| f.geom.is_some()).collect();
    let kinds: Vec<u8> = with_geom
        .iter()
        .filter_map(|f| f.geom.as_ref().map(kind_of))
        .collect();
    // Jeden rodzaj w nagłówku; mieszane: rodzaj przy każdym obiekcie. Punkty i wielopunkty razem jako wielopunkty itd.
    let mut kind = kinds.first().copied().unwrap_or(UNKNOWN);
    if kinds.iter().any(|&k| k != kind) {
        let base = |k: u8| match k {
            POINT | MULTIPOINT => MULTIPOINT,
            LINESTRING | MULTILINESTRING => MULTILINESTRING,
            POLYGON | MULTIPOLYGON => MULTIPOLYGON,
            _ => UNKNOWN,
        };
        let b = base(kind);
        kind = if kinds.iter().all(|&k| base(k) == b) {
            b
        } else {
            UNKNOWN
        };
    }
    let z = with_geom.iter().any(|f| {
        f.geom
            .as_ref()
            .is_some_and(|g| g.vertices().iter().any(|p| p[2].is_finite()))
    });
    let mut keys: Vec<String> = Vec::new();
    for f in features {
        for (k, _) in &f.attrs {
            if !keys.contains(k) {
                keys.push(k.clone());
            }
        }
    }
    let types: Vec<u8> = keys.iter().map(|k| column_type(features, k)).collect();
    let mut env = [
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    ];
    for p in with_geom
        .iter()
        .filter_map(|f| f.geom.as_ref())
        .flat_map(Geom::vertices)
    {
        env = [
            env[0].min(p[0]),
            env[1].min(p[1]),
            env[2].max(p[0]),
            env[3].max(p[1]),
        ];
    }
    let columns: Vec<Def> = keys
        .iter()
        .zip(&types)
        .map(|(k, &t)| {
            Def::default()
                .with(0, Val::Str(k.clone()))
                .with(1, Val::U8(t))
        })
        .collect();
    let mut header = Def::default()
        .with(0, Val::Str(name.to_string()))
        .with(2, Val::U8(kind))
        .with(3, Val::U8(u8::from(z)))
        .with(7, Val::Tables(columns))
        .with(8, Val::U64(features.len() as u64))
        .with(9, Val::U16(0))
        .with(
            10,
            Val::Table(
                Def::default()
                    .with(0, Val::Str("EPSG".into()))
                    .with(1, Val::I32(epsg as i32)),
            ),
        );
    if env[0].is_finite() {
        header = header.with(1, Val::F64s(env.to_vec()));
    }
    let mut out = MAGIC.to_vec();
    let hb = Builder::finish(header);
    out.extend_from_slice(&(hb.len() as u32).to_le_bytes());
    out.extend_from_slice(&hb);
    for f in features {
        let mut props = Vec::new();
        for (k, v) in &f.attrs {
            if v.is_empty() {
                continue;
            }
            let c = keys.iter().position(|x| x == k).unwrap_or(0);
            props.extend_from_slice(&(c as u16).to_le_bytes());
            match types[c] {
                LONG => props.extend_from_slice(&v.parse::<i64>().unwrap_or(0).to_le_bytes()),
                DOUBLE => {
                    props.extend_from_slice(&v.parse::<f64>().unwrap_or(f64::NAN).to_le_bytes())
                }
                _ => {
                    props.extend_from_slice(&(v.len() as u32).to_le_bytes());
                    props.extend_from_slice(v.as_bytes());
                }
            }
        }
        let mut d = Def::default();
        if let Some(g) = &f.geom {
            let own = (kind == UNKNOWN).then(|| kind_of(g));
            let gd = match (kind, g) {
                // Nagłówek „wielowieloboki”: także jedna część jako `parts`.
                (MULTIPOLYGON, Geom::Polygons(p)) => Def::default().with(
                    7,
                    Val::Tables(
                        p.iter()
                            .map(|x| {
                                geometry_def(&Geom::Polygons(vec![x.clone()]), Some(POLYGON), z)
                            })
                            .collect(),
                    ),
                ),
                _ => geometry_def(g, own, z),
            };
            d = d.with(0, Val::Table(gd));
        }
        if !props.is_empty() {
            d = d.with(1, Val::Bytes(props));
        }
        let fb = Builder::finish(d);
        out.extend_from_slice(&(fb.len() as u32).to_le_bytes());
        out.extend_from_slice(&fb);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feature(class: &str, geom: Geom, attrs: &[(&str, &str)]) -> Feature {
        Feature {
            class: class.into(),
            geom: Some(geom),
            attrs: attrs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
        }
    }

    #[test]
    fn round_trip_polygons_and_attributes() {
        let ring = vec![
            [0.0, 0.0, f64::NAN],
            [10.0, 0.0, f64::NAN],
            [10.0, 10.0, f64::NAN],
            [0.0, 10.0, f64::NAN],
        ];
        let hole = vec![
            [2.0, 2.0, f64::NAN],
            [4.0, 2.0, f64::NAN],
            [4.0, 4.0, f64::NAN],
        ];
        let fs = vec![
            feature(
                "dz",
                Geom::Polygons(vec![vec![ring.clone(), hole.clone()]]),
                &[("numer", "12/3"), ("pole", "0.0100"), ("lp", "7")],
            ),
            feature(
                "dz",
                Geom::Polygons(vec![vec![ring.clone()], vec![hole.clone()]]),
                &[("numer", "Zażółć")],
            ),
        ];
        let bytes = write(&fs, 2180, "dzialki");
        assert!(is_fgb(&bytes));
        let (back, epsg) = read(&bytes, "x").unwrap();
        assert_eq!(epsg, 2180);
        assert_eq!(back.len(), 2);
        assert_eq!(back[0].class, "dzialki");
        let Some(Geom::Polygons(p)) = &back[0].geom else {
            panic!("{:?}", back[0].geom)
        };
        assert_eq!(p.len(), 1);
        assert_eq!(p[0].len(), 2);
        assert_eq!(p[0][0].len(), 5, "pierścień zamknięty");
        let Some(Geom::Polygons(p)) = &back[1].geom else {
            panic!()
        };
        assert_eq!(p.len(), 2);
        assert_eq!(
            back[0].attrs,
            vec![
                ("numer".into(), "12/3".into()),
                ("pole".into(), "0.01".into()),
                ("lp".into(), "7".into())
            ]
        );
        assert_eq!(
            back[1].attrs,
            vec![("numer".to_string(), "Zażółć".to_string())]
        );
    }

    #[test]
    fn points_with_height_and_mixed_lines() {
        let fs = vec![
            feature("p", Geom::Point([1.0, 2.0, 3.5]), &[]),
            feature("p", Geom::Point([4.0, 5.0, f64::NAN]), &[("kod", "x")]),
        ];
        let (back, _) = read(&write(&fs, 2177, "pkt"), "x").unwrap();
        assert_eq!(back[0].geom, Some(Geom::Point([1.0, 2.0, 3.5])));
        assert_eq!(back[1].geom, Some(Geom::Point([4.0, 5.0, 0.0])));
        let ls = vec![
            feature(
                "l",
                Geom::Lines(vec![vec![[0.0, 0.0, f64::NAN], [1.0, 1.0, f64::NAN]]]),
                &[],
            ),
            feature(
                "l",
                Geom::Lines(vec![
                    vec![[0.0, 0.0, f64::NAN], [1.0, 1.0, f64::NAN]],
                    vec![[5.0, 5.0, f64::NAN], [6.0, 6.0, f64::NAN]],
                ]),
                &[],
            ),
        ];
        let (back, _) = read(&write(&ls, 2180, "l"), "x").unwrap();
        let Some(Geom::Lines(l)) = &back[1].geom else {
            panic!()
        };
        assert_eq!(l.len(), 2);
        let Some(Geom::Lines(l)) = &back[0].geom else {
            panic!()
        };
        assert_eq!(l.len(), 1);
    }

    #[test]
    fn tree_size_matches_reference() {
        // Wartości z implementacji wzorcowej (calcTreeSize).
        assert_eq!(tree_size(1, 16), 80);
        assert_eq!(tree_size(16, 16), 17 * 40);
        assert_eq!(tree_size(17, 16), (17 + 2 + 1) * 40);
        assert_eq!(tree_size(5, 0), 0);
    }
}
