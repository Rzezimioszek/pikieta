//! FlatGeobuf: zapis bez indeksu przestrzennego (czyta go `pikieta-data`). Format: znacznik
//! `fgb\x03fgb\x00`, nagłówek i obiekty jako bufory FlatBuffers poprzedzone rozmiarem.
//! Specyfikacja: <https://github.com/flatgeobuf/flatgeobuf> (`header.fbs`, `feature.fbs`).

use crate::fb::{Builder, Def, Val};
use crate::model::{Feature, Geom, P};

const MAGIC: [u8; 8] = [0x66, 0x67, 0x62, 0x03, 0x66, 0x67, 0x62, 0x00];

// Rodzaje geometrii.
const UNKNOWN: u8 = 0;
const POINT: u8 = 1;
const LINESTRING: u8 = 2;
const POLYGON: u8 = 3;
const MULTIPOINT: u8 = 4;
const MULTILINESTRING: u8 = 5;
const MULTIPOLYGON: u8 = 6;

// Typy kolumn.
const LONG: u8 = 7;
const DOUBLE: u8 = 10;
const STRING: u8 = 11;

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
        out.extend_from_slice(&fb);
    }
    out
}
