//! GeoParquet: odczyt i zapis plików Parquet z geometrią WKB i metadanymi `geo`.
//!
//! Odczyt: płaskie kolumny (bez zagnieżdżeń), strony danych v1 i v2, kodowania PLAIN, słownikowe,
//! RLE, DELTA_BINARY_PACKED, DELTA_LENGTH_BYTE_ARRAY, DELTA_BYTE_ARRAY i BYTE_STREAM_SPLIT, kompresja
//! Snappy, GZIP, ZSTD i LZ4_RAW. Zapis: jedna strona na kolumnę w grupie wierszy, PLAIN, Snappy,
//! kolumny opcjonalne (poziomy definicji RLE).
//! Specyfikacje: Apache Parquet (`parquet.thrift`), GeoParquet 1.1.

use crate::codec;
use crate::model::{Feature, Geom};
use crate::wkb;

// --- Thrift, protokół kompaktowy ---

#[derive(Debug, Clone)]
enum V {
    Bool(bool),
    I(i64),
    Dbl,
    Bin(Vec<u8>),
    List(Vec<V>),
    Struct(Vec<(i16, V)>),
}

impl V {
    fn get(&self, id: i16) -> Option<&V> {
        match self {
            V::Struct(f) => f.iter().find(|(k, _)| *k == id).map(|(_, v)| v),
            _ => None,
        }
    }
    fn int(&self, id: i16) -> Option<i64> {
        match self.get(id)? {
            V::I(v) => Some(*v),
            _ => None,
        }
    }
    fn boolean(&self, id: i16) -> Option<bool> {
        match self.get(id)? {
            V::Bool(v) => Some(*v),
            _ => None,
        }
    }
    fn string(&self, id: i16) -> Option<String> {
        match self.get(id)? {
            V::Bin(b) => Some(String::from_utf8_lossy(b).into_owned()),
            _ => None,
        }
    }
    fn list(&self, id: i16) -> &[V] {
        match self.get(id) {
            Some(V::List(v)) => v,
            _ => &[],
        }
    }
}

struct Thrift<'a> {
    b: &'a [u8],
    p: usize,
}

impl Thrift<'_> {
    fn byte(&mut self) -> Option<u8> {
        let v = *self.b.get(self.p)?;
        self.p += 1;
        Some(v)
    }
    fn varint(&mut self) -> Option<u64> {
        let mut v = 0u64;
        for shift in (0..70).step_by(7) {
            let x = self.byte()?;
            v |= u64::from(x & 0x7f) << shift.min(63);
            if x & 0x80 == 0 {
                return Some(v);
            }
        }
        None
    }
    fn zigzag(&mut self) -> Option<i64> {
        let v = self.varint()?;
        Some((v >> 1) as i64 ^ -((v & 1) as i64))
    }
    fn value(&mut self, t: u8) -> Option<V> {
        Some(match t {
            1 | 2 => V::Bool(self.byte()? == 1),
            3 => V::I(self.byte()? as i8 as i64),
            4..=6 => V::I(self.zigzag()?),
            7 => {
                let b = self.b.get(self.p..self.p + 8)?;
                self.p += 8;
                let _ = b;
                V::Dbl
            }
            8 => {
                let n = self.varint()? as usize;
                let b = self.b.get(self.p..self.p + n)?.to_vec();
                self.p += n;
                V::Bin(b)
            }
            9 | 10 => {
                let h = self.byte()?;
                let mut n = (h >> 4) as usize;
                if n == 15 {
                    n = self.varint()? as usize;
                }
                let et = h & 0x0f;
                let mut out = Vec::with_capacity(n.min(1 << 16));
                for _ in 0..n {
                    out.push(self.value(et)?);
                }
                V::List(out)
            }
            11 => {
                let n = self.varint()? as usize;
                if n > 0 {
                    let kt = self.byte()?;
                    for _ in 0..n {
                        self.value(kt >> 4)?;
                        self.value(kt & 0x0f)?;
                    }
                }
                V::List(Vec::new())
            }
            12 => self.structure()?,
            _ => return None,
        })
    }
    fn structure(&mut self) -> Option<V> {
        let mut out = Vec::new();
        let mut last = 0i16;
        loop {
            let h = self.byte()?;
            if h == 0 {
                return Some(V::Struct(out));
            }
            let t = h & 0x0f;
            let d = (h >> 4) as i16;
            let id = if d == 0 {
                self.zigzag()? as i16
            } else {
                last + d
            };
            last = id;
            let v = if t == 1 || t == 2 {
                V::Bool(t == 1)
            } else {
                self.value(t)?
            };
            out.push((id, v));
        }
    }
}

/// Wartość pola przy zapisie.
enum W {
    I32(i32),
    I64(i64),
    Bin(Vec<u8>),
    Struct(Vec<(i16, W)>),
    /// Lista: typ elementu (5 i32, 8 napis, 12 struktura) i elementy.
    List(u8, Vec<W>),
}

fn put_varint(out: &mut Vec<u8>, mut v: u64) {
    loop {
        let b = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 {
            out.push(b);
            return;
        }
        out.push(b | 0x80);
    }
}

fn put_zigzag(out: &mut Vec<u8>, v: i64) {
    put_varint(out, ((v << 1) ^ (v >> 63)) as u64);
}

fn put_value(out: &mut Vec<u8>, w: &W) {
    match w {
        W::I32(v) => put_zigzag(out, *v as i64),
        W::I64(v) => put_zigzag(out, *v),
        W::Bin(b) => {
            put_varint(out, b.len() as u64);
            out.extend_from_slice(b);
        }
        W::Struct(f) => put_struct(out, f),
        W::List(et, items) => {
            if items.len() < 15 {
                out.push(((items.len() as u8) << 4) | et);
            } else {
                out.push(0xf0 | et);
                put_varint(out, items.len() as u64);
            }
            items.iter().for_each(|i| put_value(out, i));
        }
    }
}

fn put_struct(out: &mut Vec<u8>, fields: &[(i16, W)]) {
    let mut last = 0i16;
    for (id, w) in fields {
        let t = match w {
            W::I32(_) => 5,
            W::I64(_) => 6,
            W::Bin(_) => 8,
            W::List(..) => 9,
            W::Struct(_) => 12,
        };
        let d = id - last;
        if (1..=15).contains(&d) {
            out.push(((d as u8) << 4) | t);
        } else {
            out.push(t);
            put_zigzag(out, *id as i64);
        }
        last = *id;
        put_value(out, w);
    }
    out.push(0);
}

// --- Schemat i kolumny ---

const BOOLEAN: i64 = 0;
const INT32: i64 = 1;
const INT64: i64 = 2;
const INT96: i64 = 3;
const FLOAT: i64 = 4;
const DOUBLE: i64 = 5;
const BYTE_ARRAY: i64 = 6;
const FIXED: i64 = 7;

/// Liść schematu (kolumna danych).
#[derive(Debug, Clone)]
struct Leaf {
    name: String,
    /// Pełna ścieżka (dla zagnieżdżonych kolumn kilka nazw).
    path: Vec<String>,
    kind: i64,
    type_length: usize,
    max_def: u32,
    max_rep: u32,
    converted: Option<i64>,
    /// Typ logiczny: numer wariantu unii (np. 6 DATE, 8 TIMESTAMP, 5 DECIMAL) i jego opis.
    logical: Option<(i16, V)>,
    scale: i64,
}

fn leaves(schema: &[V]) -> Vec<Leaf> {
    fn walk(
        schema: &[V],
        at: &mut usize,
        path: &mut Vec<String>,
        def: u32,
        rep: u32,
        out: &mut Vec<Leaf>,
    ) {
        let Some(e) = schema.get(*at) else { return };
        *at += 1;
        let name = e.string(4).unwrap_or_default();
        let r = e.int(3).unwrap_or(0);
        let (def, rep) = (def + u32::from(r != 0), rep + u32::from(r == 2));
        let children = e.int(5).unwrap_or(0);
        path.push(name.clone());
        if children > 0 {
            for _ in 0..children {
                walk(schema, at, path, def, rep, out);
            }
        } else {
            let logical = match e.get(10) {
                Some(V::Struct(f)) => f.first().cloned(),
                _ => None,
            };
            out.push(Leaf {
                name,
                path: path.clone(),
                kind: e.int(1).unwrap_or(BYTE_ARRAY),
                type_length: e.int(2).unwrap_or(0) as usize,
                max_def: def,
                max_rep: rep,
                converted: e.int(6),
                logical,
                scale: e.int(7).unwrap_or(0),
            });
        }
        path.pop();
    }
    let mut out = Vec::new();
    let Some(root) = schema.first() else {
        return out;
    };
    let mut at = 1;
    for _ in 0..root.int(5).unwrap_or(0) {
        walk(schema, &mut at, &mut Vec::new(), 0, 0, &mut out);
    }
    out
}

/// Wartość komórki przed zamianą na tekst.
#[derive(Debug, Clone)]
enum Cell {
    Bool(bool),
    I32(i32),
    I64(i64),
    F32(f32),
    F64(f64),
    Bytes(Vec<u8>),
}

/// Liczba bitów potrzebna dla wartości `max`.
fn bit_width(max: u32) -> u32 {
    32 - max.leading_zeros()
}

/// Kodowanie hybrydowe RLE / pakowanie bitów: `n` wartości o szerokości `bw` bitów.
fn rle_hybrid(b: &[u8], bw: u32, n: usize) -> Option<Vec<u32>> {
    let mut out = Vec::with_capacity(n);
    let mut t = Thrift { b, p: 0 };
    let bytes = bw.div_ceil(8) as usize;
    while out.len() < n {
        let h = t.varint()?;
        if h & 1 == 0 {
            let count = (h >> 1) as usize;
            let v = b.get(t.p..t.p + bytes)?;
            t.p += bytes;
            let v = v.iter().rev().fold(0u32, |a, &x| (a << 8) | x as u32);
            out.extend(std::iter::repeat_n(v, count.min(n - out.len())));
        } else {
            let groups = (h >> 1) as usize;
            let len = groups * bw as usize;
            let data = b.get(t.p..t.p + len)?;
            t.p += len;
            let mask = if bw == 32 { u32::MAX } else { (1u32 << bw) - 1 };
            for i in 0..groups * 8 {
                if out.len() >= n {
                    break;
                }
                let bit = i * bw as usize;
                let mut v = 0u64;
                for k in 0..((bw as usize + 7 + bit % 8) / 8).min(5) {
                    v |= u64::from(*data.get(bit / 8 + k).unwrap_or(&0)) << (8 * k);
                }
                out.push(((v >> (bit % 8)) as u32) & mask);
            }
        }
        if bw == 0 && out.len() < n {
            out.resize(n, 0);
        }
    }
    Some(out)
}

/// DELTA_BINARY_PACKED: liczby całkowite; zwraca wartości i liczbę przeczytanych bajtów.
fn delta_binary(b: &[u8], max: usize) -> Option<(Vec<i64>, usize)> {
    let mut t = Thrift { b, p: 0 };
    let block = t.varint()? as usize;
    let minis = t.varint()? as usize;
    let total = t.varint()? as usize;
    let mut last = t.zigzag()?;
    let mut out = Vec::with_capacity(total.min(max));
    if total > 0 {
        out.push(last);
    }
    let per_mini = block / minis.max(1);
    while out.len() < total {
        let min_delta = t.zigzag()?;
        let widths = b.get(t.p..t.p + minis)?.to_vec();
        t.p += minis;
        for &w in &widths {
            if out.len() >= total {
                break;
            }
            let len = per_mini * w as usize / 8;
            let data = b.get(t.p..t.p + len)?;
            t.p += len;
            for i in 0..per_mini {
                if out.len() >= total {
                    break;
                }
                let bit = i * w as usize;
                let mut v: u128 = 0;
                for k in 0..((w as usize + 7 + bit % 8) / 8) {
                    v |= u128::from(*data.get(bit / 8 + k).unwrap_or(&0)) << (8 * k);
                }
                let mask: u128 = if w >= 64 {
                    u64::MAX as u128
                } else {
                    (1u128 << w) - 1
                };
                let d = ((v >> (bit % 8)) & mask) as u64 as i64;
                last = last.wrapping_add(min_delta).wrapping_add(d);
                out.push(last);
            }
        }
    }
    Some((out, t.p))
}

/// Wartości PLAIN typu `leaf.kind`.
fn plain(b: &[u8], leaf: &Leaf, n: usize) -> Option<Vec<Cell>> {
    let mut out = Vec::with_capacity(n);
    let mut p = 0;
    let fixed = |p: &mut usize, k: usize| -> Option<&[u8]> {
        let s = b.get(*p..*p + k)?;
        *p += k;
        Some(s)
    };
    for i in 0..n {
        out.push(match leaf.kind {
            BOOLEAN => Cell::Bool(b.get(i / 8)? >> (i % 8) & 1 == 1),
            INT32 => Cell::I32(i32::from_le_bytes(fixed(&mut p, 4)?.try_into().ok()?)),
            INT64 => Cell::I64(i64::from_le_bytes(fixed(&mut p, 8)?.try_into().ok()?)),
            FLOAT => Cell::F32(f32::from_le_bytes(fixed(&mut p, 4)?.try_into().ok()?)),
            DOUBLE => Cell::F64(f64::from_le_bytes(fixed(&mut p, 8)?.try_into().ok()?)),
            INT96 => Cell::Bytes(fixed(&mut p, 12)?.to_vec()),
            FIXED => Cell::Bytes(fixed(&mut p, leaf.type_length)?.to_vec()),
            _ => {
                let len = u32::from_le_bytes(fixed(&mut p, 4)?.try_into().ok()?) as usize;
                Cell::Bytes(fixed(&mut p, len)?.to_vec())
            }
        });
    }
    Some(out)
}

/// Wartości strony danych w kodowaniu `enc` (bez wartości pustych).
fn decode_values(b: &[u8], enc: i64, leaf: &Leaf, n: usize, dict: &[Cell]) -> Option<Vec<Cell>> {
    match enc {
        0 => plain(b, leaf, n),
        // Słownik: szerokość bitów w pierwszym bajcie, potem indeksy RLE.
        2 | 8 => {
            let bw = *b.first()? as u32;
            let idx = rle_hybrid(b.get(1..)?, bw, n)?;
            idx.into_iter()
                .map(|i| dict.get(i as usize).cloned())
                .collect()
        }
        // Wartości logiczne RLE: długość i dane.
        3 => {
            let len = u32::from_le_bytes(b.get(0..4)?.try_into().ok()?) as usize;
            Some(
                rle_hybrid(b.get(4..4 + len)?, 1, n)?
                    .into_iter()
                    .map(|v| Cell::Bool(v == 1))
                    .collect(),
            )
        }
        5 => {
            let (v, _) = delta_binary(b, n)?;
            Some(
                v.into_iter()
                    .map(|x| {
                        if leaf.kind == INT32 {
                            Cell::I32(x as i32)
                        } else {
                            Cell::I64(x)
                        }
                    })
                    .collect(),
            )
        }
        6 => {
            let (lens, used) = delta_binary(b, n)?;
            let mut p = used;
            lens.into_iter()
                .map(|l| {
                    let s = b.get(p..p + l as usize)?.to_vec();
                    p += l as usize;
                    Some(Cell::Bytes(s))
                })
                .collect()
        }
        7 => {
            let (prefix, used) = delta_binary(b, n)?;
            let (suffix, used2) = delta_binary(b.get(used..)?, n)?;
            let mut p = used + used2;
            let mut prev: Vec<u8> = Vec::new();
            let mut out = Vec::with_capacity(n);
            for (pre, suf) in prefix.into_iter().zip(suffix) {
                let mut v = prev.get(..pre as usize)?.to_vec();
                v.extend_from_slice(b.get(p..p + suf as usize)?);
                p += suf as usize;
                prev = v.clone();
                out.push(Cell::Bytes(v));
            }
            Some(out)
        }
        9 => {
            // BYTE_STREAM_SPLIT: k-ty bajt każdej wartości w k-tym strumieniu.
            let w = match leaf.kind {
                FLOAT | INT32 => 4,
                DOUBLE | INT64 => 8,
                _ => leaf.type_length,
            };
            let mut out = Vec::with_capacity(n);
            for i in 0..n {
                let v: Vec<u8> = (0..w)
                    .map(|k| b.get(k * n + i).copied())
                    .collect::<Option<_>>()?;
                out.push(match leaf.kind {
                    FLOAT => Cell::F32(f32::from_le_bytes(v.try_into().ok()?)),
                    DOUBLE => Cell::F64(f64::from_le_bytes(v.try_into().ok()?)),
                    INT32 => Cell::I32(i32::from_le_bytes(v.try_into().ok()?)),
                    INT64 => Cell::I64(i64::from_le_bytes(v.try_into().ok()?)),
                    _ => Cell::Bytes(v),
                });
            }
            Some(out)
        }
        _ => None,
    }
}

fn decompress(codec: i64, b: &[u8], size: usize) -> Result<Vec<u8>, String> {
    let out = match codec {
        0 => Some(b.to_vec()),
        1 => codec::snappy_decompress(b),
        2 => codec::gzip_decompress(b),
        6 => codec::zstd_decompress(b),
        7 => codec::lz4_decompress(b, size),
        4 => return Err("Kompresja Brotli w pliku Parquet nie jest obsługiwana.".into()),
        _ => return Err(format!("Nieobsługiwana kompresja Parquet (kod {codec}).")),
    };
    out.ok_or_else(|| "Uszkodzona strona Parquet (rozpakowanie).".into())
}

/// Kolumna z grupy wierszy: wartości dla każdego wiersza (`None` dla pustych).
fn read_column(file: &[u8], meta: &V, leaf: &Leaf) -> Result<Vec<Option<Cell>>, String> {
    let codec = meta.int(4).unwrap_or(0);
    let total = meta.int(5).unwrap_or(0) as usize;
    let data_off = meta.int(9).unwrap_or(0) as usize;
    let start = meta
        .int(11)
        .filter(|&d| d > 0)
        .map_or(data_off, |d| (d as usize).min(data_off));
    let mut p = start;
    let mut dict: Vec<Cell> = Vec::new();
    let mut out: Vec<Option<Cell>> = Vec::with_capacity(total);
    let bad = || "Uszkodzona strona Parquet.".to_string();
    while out.len() < total {
        let mut t = Thrift { b: file, p };
        let h = t.structure().ok_or_else(bad)?;
        let body = t.p;
        let csize = h.int(3).unwrap_or(0) as usize;
        let usize_ = h.int(2).unwrap_or(0) as usize;
        let raw = file.get(body..body + csize).ok_or_else(bad)?;
        p = body + csize;
        match h.int(1).unwrap_or(-1) {
            2 => {
                let d = h.get(7).ok_or_else(bad)?;
                let n = d.int(1).unwrap_or(0) as usize;
                let data = decompress(codec, raw, usize_)?;
                dict = plain(&data, leaf, n).ok_or_else(bad)?;
            }
            0 => {
                let d = h.get(5).ok_or_else(bad)?;
                let n = d.int(1).unwrap_or(0) as usize;
                let enc = d.int(2).unwrap_or(0);
                let data = decompress(codec, raw, usize_)?;
                let mut q = 0;
                // Poziomy powtórzeń (zagnieżdżenia) pomijane: kolumny płaskie.
                if leaf.max_rep > 0 {
                    let len =
                        u32::from_le_bytes(data.get(0..4).ok_or_else(bad)?.try_into().unwrap())
                            as usize;
                    q += 4 + len;
                }
                let defs = if leaf.max_def > 0 {
                    let len =
                        u32::from_le_bytes(data.get(q..q + 4).ok_or_else(bad)?.try_into().unwrap())
                            as usize;
                    let lv = rle_hybrid(
                        data.get(q + 4..q + 4 + len).ok_or_else(bad)?,
                        bit_width(leaf.max_def),
                        n,
                    )
                    .ok_or_else(bad)?;
                    q += 4 + len;
                    lv
                } else {
                    vec![0; n]
                };
                let present = defs.iter().filter(|&&d| d == leaf.max_def).count();
                let vals =
                    decode_values(&data[q..], enc, leaf, present, &dict).ok_or_else(|| {
                        format!("Kolumna {}: nieobsługiwane kodowanie {enc}.", leaf.name)
                    })?;
                let mut it = vals.into_iter();
                out.extend(
                    defs.into_iter()
                        .map(|d| if d == leaf.max_def { it.next() } else { None }),
                );
            }
            3 => {
                let d = h.get(8).ok_or_else(bad)?;
                let n = d.int(1).unwrap_or(0) as usize;
                let enc = d.int(4).unwrap_or(0);
                let dlen = d.int(5).unwrap_or(0) as usize;
                let rlen = d.int(6).unwrap_or(0) as usize;
                let compressed = d.boolean(7).unwrap_or(true);
                let levels = raw.get(..rlen + dlen).ok_or_else(bad)?;
                let defs = if leaf.max_def > 0 {
                    rle_hybrid(&levels[rlen..], bit_width(leaf.max_def), n).ok_or_else(bad)?
                } else {
                    vec![0; n]
                };
                let rest = &raw[rlen + dlen..];
                let data = if compressed && codec != 0 {
                    decompress(codec, rest, usize_.saturating_sub(rlen + dlen))?
                } else {
                    rest.to_vec()
                };
                let present = defs.iter().filter(|&&d| d == leaf.max_def).count();
                let vals = decode_values(&data, enc, leaf, present, &dict).ok_or_else(|| {
                    format!("Kolumna {}: nieobsługiwane kodowanie {enc}.", leaf.name)
                })?;
                let mut it = vals.into_iter();
                out.extend(
                    defs.into_iter()
                        .map(|d| if d == leaf.max_def { it.next() } else { None }),
                );
            }
            _ => {}
        }
        if p >= file.len() {
            break;
        }
    }
    Ok(out)
}

/// Data z liczby dni od 1970-01-01 (kalendarz gregoriański).
fn date(days: i64) -> String {
    // Algorytm „days from civil” odwrotnie (H. Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{:04}-{:02}-{:02}", if m <= 2 { y + 1 } else { y }, m, d)
}

/// Komórka jako tekst według typu logicznego kolumny.
fn text(c: &Cell, leaf: &Leaf) -> String {
    let logical = leaf.logical.as_ref().map(|(k, _)| *k);
    let decimal_scale = match &leaf.logical {
        Some((5, v)) => v.int(1),
        _ => (leaf.converted == Some(5)).then_some(leaf.scale),
    };
    let scaled = |v: i128| match decimal_scale {
        Some(s) if s > 0 => {
            let p = 10i128.pow(s as u32);
            format!(
                "{}{}.{:0w$}",
                if v < 0 { "-" } else { "" },
                (v / p).abs(),
                (v % p).abs(),
                w = s as usize
            )
        }
        _ => v.to_string(),
    };
    match c {
        Cell::Bool(b) => b.to_string(),
        Cell::I32(v) if logical == Some(6) || leaf.converted == Some(6) => date(*v as i64),
        Cell::I32(v) => scaled(*v as i128),
        Cell::I64(v) => {
            // Znacznik czasu: jednostka z typu logicznego (milisekundy, mikrosekundy, nanosekundy).
            let unit = match &leaf.logical {
                Some((8, t)) => match t.get(2) {
                    Some(V::Struct(u)) => u.first().map(|(k, _)| *k),
                    _ => None,
                },
                _ => match leaf.converted {
                    Some(9) => Some(1),
                    Some(10) => Some(2),
                    _ => None,
                },
            };
            match unit {
                Some(u) => {
                    let per = match u {
                        1 => 1_000,
                        2 => 1_000_000,
                        _ => 1_000_000_000,
                    };
                    let secs = v.div_euclid(per);
                    let rem = secs.rem_euclid(86_400);
                    format!(
                        "{}T{:02}:{:02}:{:02}",
                        date(secs.div_euclid(86_400)),
                        rem / 3600,
                        rem % 3600 / 60,
                        rem % 60
                    )
                }
                None => scaled(*v as i128),
            }
        }
        Cell::F32(v) => v.to_string(),
        Cell::F64(v) => v.to_string(),
        Cell::Bytes(b) => match leaf.kind {
            BYTE_ARRAY if decimal_scale.is_none() => String::from_utf8(b.clone())
                .unwrap_or_else(|_| format!("({} B danych binarnych)", b.len())),
            _ if decimal_scale.is_some() => scaled(b.iter().fold(
                if b.first().is_some_and(|x| x & 0x80 != 0) {
                    -1i128
                } else {
                    0
                },
                |a, &x| (a << 8) | x as i128,
            )),
            _ => format!("({} B danych binarnych)", b.len()),
        },
    }
}

/// Układ z opisu PROJJSON GeoParquet: brak pola to CRS84 (4326), `null` nieznany (0).
fn crs_of(col: Option<&serde_json::Value>) -> u32 {
    let Some(col) = col else { return 4326 };
    match col.get("crs") {
        None => 4326,
        Some(serde_json::Value::Null) => 0,
        Some(c) => {
            let id = c.get("id");
            let auth = id
                .and_then(|i| i.get("authority"))
                .and_then(|a| a.as_str())
                .unwrap_or("");
            let code = id.and_then(|i| i.get("code"));
            let code_str = code
                .map(|c| {
                    c.as_str()
                        .map(str::to_string)
                        .unwrap_or_else(|| c.to_string())
                })
                .unwrap_or_default();
            if auth.eq_ignore_ascii_case("EPSG") {
                code_str.parse().unwrap_or(0)
            } else if auth.eq_ignore_ascii_case("OGC") && code_str.contains("84") {
                4326
            } else if let Some(s) = c.as_str() {
                // Niektóre zapisy dają napis „EPSG:2180”.
                s.rsplit(':')
                    .next()
                    .and_then(|x| x.parse().ok())
                    .unwrap_or(0)
            } else {
                0
            }
        }
    }
}

/// Czy bajty to plik Parquet.
pub fn is_parquet(bytes: &[u8]) -> bool {
    bytes.len() >= 12 && &bytes[..4] == b"PAR1" && &bytes[bytes.len() - 4..] == b"PAR1"
}

/// Obiekty pliku GeoParquet i kod EPSG (0, gdy nieznany). Kolumna geometrii z metadanych `geo`,
/// a bez nich kolumna `geometry`/`geom`/`wkb_geometry` z WKB.
pub fn read(bytes: &[u8], class: &str) -> Result<(Vec<Feature>, u32), String> {
    if !is_parquet(bytes) {
        return Err("To nie jest plik Parquet.".into());
    }
    let n = bytes.len();
    let flen = u32::from_le_bytes(bytes[n - 8..n - 4].try_into().unwrap()) as usize;
    let start = n
        .checked_sub(8 + flen)
        .ok_or("Uszkodzona stopka Parquet.")?;
    let meta = Thrift {
        b: &bytes[start..n - 8],
        p: 0,
    }
    .structure()
    .ok_or("Uszkodzone metadane Parquet.")?;
    let all = leaves(meta.list(2));
    let geo: Option<serde_json::Value> = meta
        .list(5)
        .iter()
        .find(|kv| kv.string(1).as_deref() == Some("geo"))
        .and_then(|kv| kv.string(2))
        .and_then(|s| serde_json::from_str(&s).ok());
    let primary = geo
        .as_ref()
        .and_then(|g| g.get("primary_column"))
        .and_then(|p| p.as_str())
        .map(str::to_string)
        .or_else(|| {
            all.iter()
                .find(|l| {
                    l.kind == BYTE_ARRAY
                        && ["geometry", "geom", "wkb_geometry", "the_geom"]
                            .contains(&l.name.to_lowercase().as_str())
                })
                .map(|l| l.name.clone())
        })
        .ok_or("W pliku Parquet nie ma kolumny geometrii (metadanych GeoParquet).")?;
    let col = geo
        .as_ref()
        .and_then(|g| g.get("columns"))
        .and_then(|c| c.get(&primary));
    let encoding = col
        .and_then(|c| c.get("encoding"))
        .and_then(|e| e.as_str())
        .unwrap_or("WKB");
    if !encoding.eq_ignore_ascii_case("WKB") {
        return Err(format!("Geometria GeoParquet w kodowaniu {encoding} (GeoArrow) nie jest obsługiwana; zapisz plik z geometrią WKB."));
    }
    let epsg = if geo.is_some() { crs_of(col) } else { 0 };
    // Kolumny płaskie: geometria i atrybuty.
    let flat: Vec<&Leaf> = all
        .iter()
        .filter(|l| l.path.len() == 1 && l.max_rep == 0)
        .collect();
    let gi = flat
        .iter()
        .position(|l| l.name == primary)
        .ok_or("Kolumna geometrii GeoParquet jest zagnieżdżona (nieobsługiwane).")?;
    let mut out = Vec::new();
    for rg in meta.list(4) {
        let rows = rg.int(3).unwrap_or(0) as usize;
        let chunks = rg.list(1);
        let mut cols: Vec<Vec<Option<Cell>>> = Vec::with_capacity(flat.len());
        for leaf in &flat {
            let chunk = chunks.iter().find(|c| {
                c.get(3).is_some_and(|m| {
                    m.list(3)
                        .iter()
                        .map(|p| match p {
                            V::Bin(b) => String::from_utf8_lossy(b).into_owned(),
                            _ => String::new(),
                        })
                        .collect::<Vec<_>>()
                        == leaf.path
                })
            });
            cols.push(match chunk.and_then(|c| c.get(3)) {
                Some(m) => read_column(bytes, m, leaf)?,
                None => vec![None; rows],
            });
        }
        for r in 0..rows {
            let geom = match cols[gi].get(r) {
                Some(Some(Cell::Bytes(b))) => wkb::read(b),
                _ => None,
            };
            let attrs = flat
                .iter()
                .enumerate()
                .filter(|(i, _)| *i != gi)
                .filter_map(|(i, leaf)| {
                    cols[i]
                        .get(r)
                        .cloned()
                        .flatten()
                        .map(|c| (leaf.name.clone(), text(&c, leaf)))
                })
                .collect();
            out.push(Feature {
                class: class.to_string(),
                geom,
                attrs,
            });
        }
    }
    Ok((out, epsg))
}

// --- Zapis ---

/// PROJJSON układów PL-2000 i PL-1992; inne opisuje wołający (patrz [`write`]).
fn projjson(epsg: u32) -> Option<serde_json::Value> {
    use serde_json::json;
    let ellipsoid = json!({"name": "GRS 1980", "semi_major_axis": 6378137, "inverse_flattening": 298.257222101});
    let base = json!({
        "name": "ETRF2000-PL",
        "datum": {"type": "GeodeticReferenceFrame", "name": "ETRF2000 Poland", "ellipsoid": ellipsoid},
        "coordinate_system": {"subtype": "ellipsoidal", "axis": [
            {"name": "Geodetic latitude", "abbreviation": "Lat", "direction": "north", "unit": "degree"},
            {"name": "Geodetic longitude", "abbreviation": "Lon", "direction": "east", "unit": "degree"}
        ]},
        "id": {"authority": "EPSG", "code": 9702}
    });
    let tm = |name: String, lon0: f64, k: f64, fe: f64, fnorth: f64| {
        json!({
            "$schema": "https://proj.org/schemas/v0.7/projjson.schema.json",
            "type": "ProjectedCRS",
            "name": name,
            "base_crs": base,
            "conversion": {
                "name": "Transverse Mercator",
                "method": {"name": "Transverse Mercator", "id": {"authority": "EPSG", "code": 9807}},
                "parameters": [
                    {"name": "Latitude of natural origin", "value": 0, "unit": "degree", "id": {"authority": "EPSG", "code": 8801}},
                    {"name": "Longitude of natural origin", "value": lon0, "unit": "degree", "id": {"authority": "EPSG", "code": 8802}},
                    {"name": "Scale factor at natural origin", "value": k, "unit": "unity", "id": {"authority": "EPSG", "code": 8805}},
                    {"name": "False easting", "value": fe, "unit": "metre", "id": {"authority": "EPSG", "code": 8806}},
                    {"name": "False northing", "value": fnorth, "unit": "metre", "id": {"authority": "EPSG", "code": 8807}}
                ]
            },
            "coordinate_system": {"subtype": "Cartesian", "axis": [
                {"name": "Northing", "abbreviation": "x", "direction": "north", "unit": "metre"},
                {"name": "Easting", "abbreviation": "y", "direction": "east", "unit": "metre"}
            ]},
            "id": {"authority": "EPSG", "code": epsg}
        })
    };
    Some(match epsg {
        2176..=2179 => {
            let zone = epsg - 2171;
            tm(
                format!("ETRF2000-PL / CS2000/{}", zone * 3),
                zone as f64 * 3.0,
                0.999923,
                zone as f64 * 1_000_000.0 + 500_000.0,
                0.0,
            )
        }
        2180 => tm(
            "ETRF2000-PL / CS92".into(),
            19.0,
            0.9993,
            500_000.0,
            -5_300_000.0,
        ),
        _ => return None,
    })
}

/// Typ kolumny atrybutu: INT64, DOUBLE albo napis (zera wiodące to napis).
fn column_kind(features: &[Feature], key: &str) -> i64 {
    let mut kind = INT64;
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
        let digits = v.trim_start_matches('-');
        if digits.len() > 1 && digits.starts_with('0') && !digits.starts_with("0.") {
            return BYTE_ARRAY;
        }
        if kind == INT64 && v.parse::<i64>().is_err() {
            kind = DOUBLE;
        }
        if kind == DOUBLE && v.parse::<f64>().map_or(true, |x| !x.is_finite()) {
            return BYTE_ARRAY;
        }
    }
    kind
}

/// Poziomy definicji (0 puste, 1 jest) w RLE: pary (liczba, wartość).
fn def_levels(present: &[bool]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < present.len() {
        let v = present[i];
        let mut j = i;
        while j < present.len() && present[j] == v {
            j += 1;
        }
        put_varint(&mut out, ((j - i) as u64) << 1);
        out.push(u8::from(v));
        i = j;
    }
    out
}

/// Plik GeoParquet z obiektami w układzie `epsg` (WKB, Snappy, grupy po 100 000 wierszy). `crs` to pełny
/// opis układu w PROJJSON; bez niego opisane są tylko PL-2000, PL-1992 i WGS 84, a inny układ jest nieznany.
pub fn write(features: &[Feature], epsg: u32, crs: Option<serde_json::Value>) -> Vec<u8> {
    const GROUP: usize = 100_000;
    let mut keys: Vec<String> = Vec::new();
    for f in features {
        for (k, _) in &f.attrs {
            if !keys.contains(k) && k != "geometry" {
                keys.push(k.clone());
            }
        }
    }
    let kinds: Vec<i64> = keys.iter().map(|k| column_kind(features, k)).collect();
    // Schemat: geometria (WKB) i atrybuty, wszystkie opcjonalne.
    let mut schema = vec![W::Struct(vec![
        (4, W::Bin(b"schema".to_vec())),
        (5, W::I32(keys.len() as i32 + 1)),
    ])];
    schema.push(W::Struct(vec![
        (1, W::I32(BYTE_ARRAY as i32)),
        (3, W::I32(1)),
        (4, W::Bin(b"geometry".to_vec())),
    ]));
    for (k, &t) in keys.iter().zip(&kinds) {
        let mut f = vec![
            (1, W::I32(t as i32)),
            (3, W::I32(1)),
            (4, W::Bin(k.as_bytes().to_vec())),
        ];
        if t == BYTE_ARRAY {
            // UTF8 (typ przestarzały) i typ logiczny STRING dla starszych i nowszych czytników.
            f.push((6, W::I32(0)));
            f.push((10, W::Struct(vec![(1, W::Struct(Vec::new()))])));
        }
        schema.push(W::Struct(f));
    }
    let mut out = b"PAR1".to_vec();
    let mut groups = Vec::new();
    let mut env = [
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    ];
    let mut types: Vec<String> = Vec::new();
    for chunk in features.chunks(GROUP.max(1)) {
        let mut columns = Vec::new();
        let mut total = 0i64;
        let names: Vec<&str> = std::iter::once("geometry")
            .chain(keys.iter().map(String::as_str))
            .collect();
        for (ci, name) in names.iter().enumerate() {
            let kind = if ci == 0 { BYTE_ARRAY } else { kinds[ci - 1] };
            let mut present = Vec::with_capacity(chunk.len());
            let mut values = Vec::new();
            for f in chunk {
                let v: Option<Vec<u8>> = if ci == 0 {
                    f.geom.as_ref().map(|g| {
                        for p in g.vertices() {
                            env = [
                                env[0].min(p[0]),
                                env[1].min(p[1]),
                                env[2].max(p[0]),
                                env[3].max(p[1]),
                            ];
                        }
                        let t = geometry_type(g);
                        if !types.contains(&t) {
                            types.push(t);
                        }
                        wkb::write(g)
                    })
                } else {
                    f.attrs
                        .iter()
                        .find(|(k, _)| k == name)
                        .map(|(_, v)| v.as_str())
                        .filter(|v| !v.is_empty())
                        .map(|v| match kind {
                            INT64 => v.parse::<i64>().unwrap_or(0).to_le_bytes().to_vec(),
                            DOUBLE => v.parse::<f64>().unwrap_or(f64::NAN).to_le_bytes().to_vec(),
                            _ => v.as_bytes().to_vec(),
                        })
                };
                present.push(v.is_some());
                if let Some(v) = v {
                    if kind == BYTE_ARRAY {
                        values.extend_from_slice(&(v.len() as u32).to_le_bytes());
                    }
                    values.extend_from_slice(&v);
                }
            }
            let levels = def_levels(&present);
            let mut page = (levels.len() as u32).to_le_bytes().to_vec();
            page.extend_from_slice(&levels);
            page.extend_from_slice(&values);
            let compressed = codec::snappy_compress(&page);
            let mut header = Vec::new();
            put_struct(
                &mut header,
                &[
                    (1, W::I32(0)),
                    (2, W::I32(page.len() as i32)),
                    (3, W::I32(compressed.len() as i32)),
                    (
                        5,
                        W::Struct(vec![
                            (1, W::I32(chunk.len() as i32)),
                            (2, W::I32(0)),
                            (3, W::I32(3)),
                            (4, W::I32(3)),
                        ]),
                    ),
                ],
            );
            let offset = out.len() as i64;
            out.extend_from_slice(&header);
            out.extend_from_slice(&compressed);
            let unc = (header.len() + page.len()) as i64;
            let comp = (header.len() + compressed.len()) as i64;
            total += unc;
            columns.push(W::Struct(vec![
                (2, W::I64(offset)),
                (
                    3,
                    W::Struct(vec![
                        (1, W::I32(kind as i32)),
                        (2, W::List(5, vec![W::I32(0), W::I32(3)])),
                        (3, W::List(8, vec![W::Bin(name.as_bytes().to_vec())])),
                        (4, W::I32(1)),
                        (5, W::I64(chunk.len() as i64)),
                        (6, W::I64(unc)),
                        (7, W::I64(comp)),
                        (9, W::I64(offset)),
                    ]),
                ),
            ]));
        }
        groups.push(W::Struct(vec![
            (1, W::List(12, columns)),
            (2, W::I64(total)),
            (3, W::I64(chunk.len() as i64)),
        ]));
    }
    let mut col = serde_json::json!({
        "encoding": "WKB",
        "geometry_types": types,
    });
    // Brak pola oznacza w GeoParquet WGS 84 (długość, szerokość), a `null` układ nieznany.
    match crs.or_else(|| projjson(epsg)) {
        Some(c) => col["crs"] = c,
        None if epsg == 4326 => {}
        None => col["crs"] = serde_json::Value::Null,
    }
    if env[0].is_finite() {
        col["bbox"] = serde_json::json!(env);
    }
    let geo = serde_json::json!({"version": "1.1.0", "primary_column": "geometry", "columns": {"geometry": col}});
    let mut meta = Vec::new();
    put_struct(
        &mut meta,
        &[
            (1, W::I32(1)),
            (2, W::List(12, schema)),
            (3, W::I64(features.len() as i64)),
            (4, W::List(12, groups)),
            (
                5,
                W::List(
                    12,
                    vec![W::Struct(vec![
                        (1, W::Bin(b"geo".to_vec())),
                        (2, W::Bin(geo.to_string().into_bytes())),
                    ])],
                ),
            ),
            (6, W::Bin(b"Pikieta".to_vec())),
        ],
    );
    out.extend_from_slice(&meta);
    out.extend_from_slice(&(meta.len() as u32).to_le_bytes());
    out.extend_from_slice(b"PAR1");
    out
}

/// Nazwa rodzaju geometrii GeoParquet (z „ Z” dla wysokości).
fn geometry_type(g: &Geom) -> String {
    let base = match g {
        Geom::Point(_) => "Point",
        Geom::MultiPoint(_) => "MultiPoint",
        Geom::Lines(l) if l.len() == 1 => "LineString",
        Geom::Lines(_) => "MultiLineString",
        Geom::Polygons(p) if p.len() == 1 => "Polygon",
        Geom::Polygons(_) => "MultiPolygon",
    };
    if g.vertices().iter().any(|p| p[2].is_finite()) {
        format!("{base} Z")
    } else {
        base.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip() {
        let ring = vec![
            [500_000.0, 250_000.0, f64::NAN],
            [500_010.0, 250_000.0, f64::NAN],
            [500_010.0, 250_010.0, f64::NAN],
        ];
        let mut fs = Vec::new();
        for i in 0..2500 {
            fs.push(Feature {
                class: "dz".into(),
                geom: if i == 7 {
                    None
                } else {
                    Some(Geom::Polygons(vec![vec![ring.clone()]]))
                },
                attrs: vec![
                    ("numer".into(), format!("{}/{}", i, i % 7)),
                    ("obreb".into(), "0010".into()),
                    (
                        "pole".into(),
                        if i % 3 == 0 {
                            String::new()
                        } else {
                            format!("{}.25", i)
                        },
                    ),
                    ("lp".into(), i.to_string()),
                ],
            });
        }
        let bytes = write(&fs, 2180, None);
        assert!(is_parquet(&bytes));
        let (back, epsg) = read(&bytes, "x").unwrap();
        assert_eq!(epsg, 2180);
        assert_eq!(back.len(), 2500);
        assert!(back[7].geom.is_none());
        let Some(Geom::Polygons(p)) = &back[8].geom else {
            panic!()
        };
        assert_eq!(p[0][0].len(), 4);
        assert_eq!(
            back[4].attrs,
            vec![
                ("numer".into(), "4/4".into()),
                ("obreb".into(), "0010".into()),
                ("pole".into(), "4.25".into()),
                ("lp".into(), "4".into())
            ]
        );
        assert_eq!(back[3].attrs.iter().find(|(k, _)| k == "pole"), None);
    }

    #[test]
    fn rle_and_bit_packing() {
        // RLE: 5 razy 3 (szerokość 2), potem pakowanie bitów: 8 wartości 0..7 (szerokość 3).
        let mut b = vec![5 << 1, 3];
        assert_eq!(rle_hybrid(&b, 2, 5).unwrap(), vec![3; 5]);
        b = vec![(1 << 1) | 1, 0b1000_1000, 0b1100_0110, 0b1111_1010];
        assert_eq!(rle_hybrid(&b, 3, 8).unwrap(), (0..8).collect::<Vec<_>>());
    }

    #[test]
    fn delta_binary_packed() {
        // Przykład ze specyfikacji: 1, 2, 3, 4, 5 → blok 128, 4 minibloki, 5 wartości, pierwsza 1,
        // najmniejsza różnica 1, szerokości 0.
        let b = [0x80, 0x01, 0x04, 0x05, 0x02, 0x02, 0, 0, 0, 0];
        let (v, used) = delta_binary(&b, 5).unwrap();
        assert_eq!(v, vec![1, 2, 3, 4, 5]);
        assert_eq!(used, 10);
    }

    #[test]
    fn dates() {
        assert_eq!(date(0), "1970-01-01");
        assert_eq!(date(20_808), "2026-12-21");
        assert_eq!(date(-1), "1969-12-31");
    }
}
