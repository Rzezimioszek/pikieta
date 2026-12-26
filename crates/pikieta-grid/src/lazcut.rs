//! Wycinek arkusza LAZ bez czytania całego pliku.
//!
//! LAZ to kawałki po zwykle 50 000 punktów, które rozpakowuje się osobno, a na końcu pliku jest spis ich
//! wielkości. Położenia kawałków w spisie nie ma, więc najpierw czytany jest początek każdego z nich
//! (kilkaset do kilku tysięcy punktów) i z tego wynika, które mogą leżeć w szukanym prostokącie. Do nich
//! dochodzą sąsiedzi każdego trafionego kawałka, aż przestaną dokładać punkty.
//!
//! Wybór kawałków jest oszacowaniem. Na arkuszach GUGiK powyżej [`WHOLE`] (dwa po 100 MB, po 200 losowych
//! prostokątów 50–200 m, 26.12.2026) ubyło średnio do 0,04% punktów, w najgorszym prostokącie 3,5%.
//! Mniejsze pliki czytane są w całości, więc mają wszystkie punkty.

use laz::laszip::{ChunkTable, LasZipCompressor, LasZipDecompressor, LazVlr};
use std::io::Cursor;

/// Przedział pliku: początek i liczba bajtów.
pub type Range = (u64, u64);
/// Pobiera przedziały pliku, w tej samej kolejności.
pub type Fetch<'a> = dyn FnMut(&[Range], &str) -> Result<Vec<Vec<u8>>, String> + 'a;

/// Mniejsze pliki szybciej i pewniej przeczytać w całości.
pub const WHOLE: u64 = 40 << 20;
const HEAD: u64 = 64 << 10;
/// Zapas wokół oszacowanego położenia kawałka, w krokach między kolejnymi kawałkami.
const MARGIN: f64 = 2.0;

type Box4 = [f64; 4];

#[derive(Debug, PartialEq)]
pub struct CutInfo {
    pub points: u64,
    /// Kawałki przeczytane i wszystkie.
    pub chunks: (usize, usize),
    /// Bajty pobrane i wielkość całego pliku.
    pub bytes: (u64, u64),
}

struct Head {
    /// Nagłówek z rekordami opisu, do początku punktów.
    raw: Vec<u8>,
    vlr: Vec<u8>,
    chunk: usize,
    /// Długość rekordu punktu.
    size: usize,
    count: usize,
    scale: [f64; 3],
    offset: [f64; 3],
}

fn arr<const N: usize>(b: &[u8], at: usize) -> Result<[u8; N], String> {
    b.get(at..at + N)
        .and_then(|s| s.try_into().ok())
        .ok_or_else(|| "Plik LAZ jest ucięty.".into())
}
fn u16_at(b: &[u8], at: usize) -> Result<u16, String> {
    arr(b, at).map(u16::from_le_bytes)
}
fn u32_at(b: &[u8], at: usize) -> Result<u32, String> {
    arr(b, at).map(u32::from_le_bytes)
}
fn f64_at(b: &[u8], at: usize) -> Result<f64, String> {
    arr(b, at).map(f64::from_le_bytes)
}

impl Head {
    fn read(b: &[u8]) -> Result<Self, String> {
        if b.get(..4) != Some(b"LASF") {
            return Err("To nie jest plik LAS ani LAZ.".into());
        }
        let start = u32_at(b, 96)? as usize;
        let format = *b.get(104).ok_or("Plik LAZ jest ucięty.")?;
        // Nowsze rodzaje punktów (6–10) pakowane są warstwami: początku kawałka nie da się rozpakować osobno.
        if format & 0x80 == 0 || format & 0x3f > 5 {
            return Err("Z tego pliku nie da się wyciąć fragmentu (to nie jest LAZ z punktami rodzaju 0–5). Pobierz cały arkusz.".into());
        }
        let raw = b
            .get(..start)
            .ok_or("Nagłówek LAZ jest za długi.")?
            .to_vec();
        let (mut at, mut vlr) = (u16_at(b, 94)? as usize, None);
        for _ in 0..u32_at(b, 100)? {
            let len = u16_at(b, at + 20)? as usize;
            if raw.get(at + 2..at + 16) == Some(b"laszip encoded") {
                vlr = raw.get(at + 54..at + 54 + len).map(<[u8]>::to_vec);
            }
            at += 54 + len;
        }
        let vlr = vlr.ok_or("W pliku LAZ brakuje opisu kompresji.")?;
        let item = LazVlr::from_buffer(&vlr).map_err(|e| e.to_string())?;
        if item.uses_variable_size_chunks() || item.chunk_size() == 0 {
            return Err("Plik LAZ ma kawałki zmiennej wielkości. Pobierz cały arkusz.".into());
        }
        let three =
            |at: usize| Ok::<_, String>([f64_at(b, at)?, f64_at(b, at + 8)?, f64_at(b, at + 16)?]);
        Ok(Self {
            chunk: item.chunk_size() as usize,
            size: u16_at(b, 105)? as usize,
            count: u32_at(b, 107)? as usize,
            scale: three(131)?,
            offset: three(155)?,
            raw,
            vlr,
        })
    }

    fn laz(&self) -> Result<LazVlr, String> {
        LazVlr::from_buffer(&self.vlr).map_err(|e| e.to_string())
    }

    /// Rozpakowuje do `n` punktów kawałka; z początku kawałka tyle, ile się da.
    fn unpack(&self, data: &[u8], n: usize) -> Result<Vec<u8>, String> {
        // Rozpakowywanie oczekuje całego pliku: kawałek dostaje własny, pusty spis na końcu.
        let mut b = ((data.len() + 8) as i64).to_le_bytes().to_vec();
        b.extend_from_slice(data);
        b.extend_from_slice(&[0; 8]);
        let mut d =
            LasZipDecompressor::new(Cursor::new(b), self.laz()?).map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        let mut one = vec![0; self.size];
        for _ in 0..n {
            if d.decompress_one(&mut one).is_err() {
                break;
            }
            out.extend_from_slice(&one);
        }
        Ok(out)
    }

    fn at(&self, p: &[u8], axis: usize) -> f64 {
        let v = i32::from_le_bytes([
            p[axis * 4],
            p[axis * 4 + 1],
            p[axis * 4 + 2],
            p[axis * 4 + 3],
        ]);
        f64::from(v) * self.scale[axis] + self.offset[axis]
    }

    fn bounds(&self, points: &[u8]) -> Box4 {
        points.chunks_exact(self.size).fold(
            [
                f64::INFINITY,
                f64::INFINITY,
                f64::NEG_INFINITY,
                f64::NEG_INFINITY,
            ],
            |b, p| {
                let (x, y) = (self.at(p, 0), self.at(p, 1));
                [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)]
            },
        )
    }

    /// Plik LAZ z podanych rekordów, z nagłówkiem i opisami jak w źródle.
    fn write(&self, points: &[u8]) -> Result<Vec<u8>, String> {
        let mut out = self.raw.clone();
        let count = (points.len() / self.size) as u32;
        let mut returns = [0u32; 5];
        let mut b = [f64::INFINITY; 6];
        for p in points.chunks_exact(self.size) {
            if let r @ 1..=5 = p[14] & 7 {
                returns[r as usize - 1] += 1;
            }
            for a in 0..3 {
                let v = self.at(p, a);
                b[a * 2] = b[a * 2].min(-v);
                b[a * 2 + 1] = b[a * 2 + 1].min(v);
            }
        }
        out[107..111].copy_from_slice(&count.to_le_bytes());
        for (i, r) in returns.iter().enumerate() {
            out[111 + i * 4..115 + i * 4].copy_from_slice(&r.to_le_bytes());
        }
        for (i, v) in b.iter().enumerate() {
            let v = if i % 2 == 0 { -v } else { *v };
            out[179 + i * 8..187 + i * 8].copy_from_slice(&v.to_le_bytes());
        }
        // LAS 1.4 powtarza liczniki w dłuższych polach; rekordów za punktami wycinek nie ma.
        let header = u16_at(&out, 94)? as usize;
        if header >= 375 {
            out[235..247].fill(0);
            out[247..255].copy_from_slice(&u64::from(count).to_le_bytes());
            out[255..375].fill(0);
            for (i, r) in returns.iter().enumerate() {
                out[255 + i * 8..263 + i * 8].copy_from_slice(&u64::from(*r).to_le_bytes());
            }
        }
        let mut dst = Cursor::new(out);
        dst.set_position(self.raw.len() as u64);
        let mut c = LasZipCompressor::new(&mut dst, self.laz()?).map_err(|e| e.to_string())?;
        c.compress_many(points).map_err(|e| e.to_string())?;
        c.done().map_err(|e| e.to_string())?;
        drop(c);
        Ok(dst.into_inner())
    }
}

/// Punkty arkusza `[zachód, południe, wschód, północ]` w układzie pliku jako osobny LAZ.
/// `len` to wielkość pliku, a `fetch` czyta jego kawałki (z nazwą etapu).
pub fn cut(len: u64, area: Box4, fetch: &mut Fetch) -> Result<(Vec<u8>, CutInfo), String> {
    let mut read = 0;
    let mut get = |r: &[Range], stage: &str| {
        read += r.iter().map(|r| r.1).sum::<u64>();
        fetch(r, stage)
    };
    let first = |v: Vec<Vec<u8>>| {
        v.into_iter()
            .next()
            .ok_or_else(|| String::from("Brak odpowiedzi."))
    };
    let head = Head::read(&first(get(&[(0, HEAD.min(len))], "opis")?)?)?;
    let start = head.raw.len() as u64;
    let table_at = u64::from_le_bytes(arr(&first(get(&[(start, 8)], "opis")?)?, 0)?);
    if table_at <= start || table_at >= len {
        return Err("Plik LAZ nie ma spisu kawałków. Pobierz cały arkusz.".into());
    }
    let sizes: Vec<u64> = {
        let tail = first(get(&[(table_at, len - table_at)], "opis")?)?;
        // Spis zaczyna się od ośmiu bajtów z jego położeniem, więc dostaje je przed sobą.
        let mut b = 8i64.to_le_bytes().to_vec();
        b.extend_from_slice(&tail);
        let t = ChunkTable::read_from(Cursor::new(b), &head.laz()?).map_err(|e| e.to_string())?;
        (0..t.len()).map(|i| t[i].byte_count).collect()
    };
    if sizes.len() != head.count.div_ceil(head.chunk)
        || start + 8 + sizes.iter().sum::<u64>() != table_at
    {
        return Err("Spis kawałków pliku LAZ jest uszkodzony.".into());
    }
    let ranges: Vec<Range> = sizes
        .iter()
        .scan(start + 8, |at, &n| {
            let r = (*at, n);
            *at += n;
            Some(r)
        })
        .collect();
    let points = |i: usize| head.chunk.min(head.count - i * head.chunk);

    let mut wanted: Vec<usize> = if len <= WHOLE {
        (0..sizes.len()).collect()
    } else {
        let piece = ((8 << 20) / sizes.len() as u64).clamp(4096, 16384);
        let r: Vec<Range> = ranges.iter().map(|r| (r.0, r.1.min(piece))).collect();
        let boxes = get(&r, "spis")?
            .iter()
            .enumerate()
            .map(|(i, d)| {
                let mut p = head.unpack(d, points(i))?;
                // Ostatnie punkty z uciętych danych mogą być przekłamane; pierwszy jest zapisany wprost.
                let n = (p.len() / head.size).saturating_sub(3).max(1);
                p.truncate(n * head.size);
                Ok(head.bounds(&p))
            })
            .collect::<Result<Vec<_>, String>>()?;
        choose(&boxes, area)
    };

    let mut out = Vec::new();
    let mut seen = vec![false; sizes.len()];
    let mut taken = 0;
    while !wanted.is_empty() {
        let mut next = Vec::new();
        for part in wanted.chunks(64) {
            let r: Vec<Range> = part.iter().map(|&i| ranges[i]).collect();
            for (&i, d) in part.iter().zip(get(&r, "punkty")?) {
                seen[i] = true;
                taken += 1;
                let p = head.unpack(&d, points(i))?;
                if p.len() != points(i) * head.size {
                    return Err("Kawałek pliku LAZ jest uszkodzony.".into());
                }
                let before = out.len();
                for q in p.chunks_exact(head.size) {
                    let (x, y) = (head.at(q, 0), head.at(q, 1));
                    if x >= area[0] && x <= area[2] && y >= area[1] && y <= area[3] {
                        out.extend_from_slice(q);
                    }
                }
                if out.len() > before {
                    next.extend([i.wrapping_sub(1), i + 1]);
                }
            }
        }
        next.sort_unstable();
        next.dedup();
        next.retain(|&i| i < sizes.len() && !seen[i]);
        wanted = next;
    }
    if out.is_empty() {
        return Err("W tym miejscu arkusz nie ma punktów.".into());
    }
    let info = CutInfo {
        points: (out.len() / head.size) as u64,
        chunks: (taken, sizes.len()),
        bytes: (read, len),
    };
    Ok((head.write(&out)?, info))
}

/// Kawałki, które mogą mieć punkty w prostokącie: od początku kawałka do początku następnego, z zapasem.
fn choose(boxes: &[Box4], area: Box4) -> Vec<usize> {
    let mid = |b: &Box4| ((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0);
    let mut steps: Vec<f64> = boxes
        .windows(2)
        .map(|w| {
            let (a, b) = (mid(&w[0]), mid(&w[1]));
            (a.0 - b.0).hypot(a.1 - b.1)
        })
        .collect();
    steps.sort_by(f64::total_cmp);
    let m = steps.get(steps.len() / 2).copied().unwrap_or(0.0) * MARGIN;
    (0..boxes.len())
        .filter(|&i| {
            let (a, b) = (boxes[i], boxes[(i + 1).min(boxes.len() - 1)]);
            a[0].min(b[0]) - m <= area[2]
                && a[2].max(b[2]) + m >= area[0]
                && a[1].min(b[1]) - m <= area[3]
                && a[3].max(b[3]) + m >= area[1]
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Arkusz jak z lotów: 1 km × 1 km pasami o szerokości 50 m, punkty rodzaju 1.
    fn sheet() -> (Vec<u8>, usize) {
        let mut raw = vec![0u8; 227 + 54 + 46];
        raw[..4].copy_from_slice(b"LASF");
        raw[24] = 1;
        raw[25] = 2;
        raw[94..96].copy_from_slice(&227u16.to_le_bytes());
        let start = raw.len() as u32;
        raw[96..100].copy_from_slice(&start.to_le_bytes());
        raw[100] = 1;
        raw[104] = 0x81;
        raw[105] = 28;
        for a in 0..3 {
            raw[131 + a * 8..139 + a * 8].copy_from_slice(&0.01f64.to_le_bytes());
        }
        raw[155..163].copy_from_slice(&500_000f64.to_le_bytes());
        raw[163..171].copy_from_slice(&600_000f64.to_le_bytes());
        let items = laz::LazItemRecordBuilder::new()
            .add_item(laz::LazItemType::Point10)
            .add_item(laz::LazItemType::GpsTime)
            .build();
        let vlr = laz::LazVlrBuilder::new(items)
            .with_fixed_chunk_size(500)
            .build();
        let mut v = Vec::new();
        vlr.write_to(&mut v).unwrap();
        raw[229..243].copy_from_slice(b"laszip encoded");
        raw[245..247].copy_from_slice(&22204u16.to_le_bytes());
        raw[247..249].copy_from_slice(&(v.len() as u16).to_le_bytes());
        raw.truncate(227 + 54);
        raw.extend_from_slice(&v);
        let start = raw.len() as u32;
        raw[96..100].copy_from_slice(&start.to_le_bytes());

        let (mut pts, mut k) = (Vec::new(), 0u32);
        for strip in 0..20 {
            for row in 0..1000i32 {
                for col in 0..25i32 {
                    let y = if strip % 2 == 0 { row } else { 999 - row };
                    k = k.wrapping_mul(1_103_515_245).wrapping_add(12_345);
                    let mut p = [0u8; 28];
                    p[..4].copy_from_slice(
                        &((strip * 50 + col * 2) * 100 + (k >> 24) as i32 % 90).to_le_bytes(),
                    );
                    p[4..8].copy_from_slice(&(y * 100 + (k >> 16) as i32 % 90).to_le_bytes());
                    p[8..12].copy_from_slice(&(12_000 + col * 7).to_le_bytes());
                    p[14] = 0b0000_1001;
                    p[15] = 2;
                    p[20..28].copy_from_slice(&f64::from(row).to_le_bytes());
                    pts.extend_from_slice(&p);
                }
            }
        }
        let n = pts.len() / 28;
        raw[107..111].copy_from_slice(&(n as u32).to_le_bytes());
        let head = Head::read(&raw).unwrap();
        (head.write(&pts).unwrap(), n)
    }

    fn inside(file: &[u8], a: Box4) -> usize {
        let h = Head::read(file).unwrap();
        let start = h.raw.len();
        let mut d = LasZipDecompressor::new(
            {
                let mut c = Cursor::new(file);
                c.set_position(start as u64);
                c
            },
            h.laz().unwrap(),
        )
        .unwrap();
        let mut p = vec![0; h.count * h.size];
        d.decompress_many(&mut p).unwrap();
        p.chunks_exact(h.size)
            .filter(|q| {
                let (x, y) = (h.at(q, 0), h.at(q, 1));
                x >= a[0] && x <= a[2] && y >= a[1] && y <= a[3]
            })
            .count()
    }

    #[test]
    fn cut_has_all_points_and_opens_as_a_cloud() {
        let (file, n) = sheet();
        let whole = [500_000.0, 600_000.0, 501_000.0, 601_000.0];
        assert_eq!(inside(&file, whole), n);
        let area = [500_440.0, 600_300.0, 500_560.0, 600_420.0];
        let mut fetch = |r: &[Range], _: &str| {
            Ok(r.iter()
                .map(|r| file[r.0 as usize..(r.0 + r.1) as usize].to_vec())
                .collect())
        };
        let (out, info) = cut(file.len() as u64, area, &mut fetch).unwrap();
        assert_eq!(info.points as usize, inside(&file, area));
        assert_eq!(info.chunks, (1000, 1000));
        assert_eq!(inside(&out, area) as u64, info.points);
        let c = crate::Cloud::open_bytes(out, "wycinek.laz", Some(2180)).unwrap();
        assert_eq!(c.info()["count"], info.points);
        let e = c.extent();
        assert!(e[0] >= area[0] && e[3] <= area[3], "{e:?}");
        let far = cut(file.len() as u64, [0.0, 0.0, 1.0, 1.0], &mut fetch);
        assert!(far.unwrap_err().contains("nie ma punktów"));
    }

    #[test]
    fn choice_from_samples_reads_part_of_the_file() {
        let (file, _) = sheet();
        let head = Head::read(&file).unwrap();
        let mut at = head.raw.len();
        let table = u64::from_le_bytes(arr(&file, at).unwrap()) as usize;
        let mut b = 8i64.to_le_bytes().to_vec();
        b.extend_from_slice(&file[table..]);
        let t = ChunkTable::read_from(Cursor::new(b), &head.laz().unwrap()).unwrap();
        at += 8;
        let (mut boxes, mut real) = (Vec::new(), Vec::new());
        for i in 0..t.len() {
            let n = t[i].byte_count as usize;
            let p = head.unpack(&file[at..at + n.min(1000)], 500).unwrap();
            boxes.push(head.bounds(&p[..p.len() - 3 * head.size]));
            real.push(head.bounds(&head.unpack(&file[at..at + n], 500).unwrap()));
            at += n;
        }
        let a = [500_440.0, 600_300.0, 500_560.0, 600_420.0];
        let picked = choose(&boxes, a);
        assert!(picked.len() * 4 < t.len(), "{}", picked.len());
        for (i, b) in real.iter().enumerate() {
            let hit = b[0] <= a[2] && b[2] >= a[0] && b[1] <= a[3] && b[3] >= a[1];
            assert!(!hit || picked.contains(&i), "kawałek {i}");
        }
    }
}
