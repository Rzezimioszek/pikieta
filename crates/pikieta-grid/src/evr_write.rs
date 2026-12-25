//! Zamiana EVR ↔ GeoTIFF. Do TIF kafle JPEG przechodzą bez ponownej kompresji, razem z piramidą, a miejsca
//! przezroczyste trafiają do maski. Do EVR obraz jest rysowany (tak jak na mapie) i kompresowany od nowa.

use std::io::{Cursor, Seek, SeekFrom, Write};

use jpeg_encoder::{ColorType, Encoder, SamplingFactor};

use crate::evr::{Evr, Side, BLACK, OPAQUE, SIDE};
use crate::paint::Paint;
use crate::process::Made;
use crate::{Raster, Tile};

/// Jakość i próbkowanie barw jak w plikach EWMAPY.
const QUALITY: u8 = 80;
const TOO_BIG: &str =
    "Plik EVR może mieć najwyżej 4 GB, a ten raster zająłby więcej. Podziel go najpierw na części.";

trait Sink: Write + Seek {}
impl<T: Write + Seek> Sink for T {}

/// Pisze do pliku pod ścieżką albo do pamięci. Niedokończony plik jest usuwany.
fn save(
    out: Option<&str>,
    ext: &'static str,
    work: impl FnOnce(&mut dyn Sink) -> Result<(), String>,
) -> Result<Made, String> {
    #[cfg(not(target_family = "wasm"))]
    if let Some(path) = out {
        let f = std::fs::File::create(path).map_err(|e| format!("Nie można zapisać pliku: {e}"))?;
        let mut w = std::io::BufWriter::with_capacity(1 << 20, f);
        let done = work(&mut w).and_then(|()| w.flush().map_err(io));
        if let Err(e) = done {
            drop(w);
            let _ = std::fs::remove_file(path);
            return Err(e);
        }
        return Ok(Made {
            ext,
            bytes: Vec::new(),
        });
    }
    let _ = out;
    let mut w = Cursor::new(Vec::new());
    work(&mut w)?;
    Ok(Made {
        ext,
        bytes: w.into_inner(),
    })
}

fn io(e: std::io::Error) -> String {
    format!("Nie można zapisać pliku: {e}")
}

// --- EVR → GeoTIFF ---

/// Wartość znacznika TIFF.
enum Field {
    Short(Vec<u16>),
    Long(Vec<u32>),
    /// Przesunięcia i długości: 8 bajtów w BigTIFF, 4 w zwykłym.
    Off(Vec<u64>),
    Double(Vec<f64>),
}

struct Image {
    width: usize,
    height: usize,
    offsets: Vec<u64>,
    counts: Vec<u64>,
    mask: bool,
    overview: bool,
}

fn deflate(b: &[u8]) -> Result<Vec<u8>, String> {
    let mut e = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    e.write_all(b).map_err(io)?;
    e.finish().map_err(io)
}

/// Składowe i próbkowanie barwy z nagłówka JPEG.
fn sampling(jpeg: &[u8]) -> Option<(u8, u8)> {
    let mut at = 2;
    while at + 9 < jpeg.len() && jpeg[at] == 0xff {
        let kind = jpeg[at + 1];
        let n = usize::from(u16::from_be_bytes([jpeg[at + 2], jpeg[at + 3]]));
        if matches!(kind, 0xc0..=0xc2) {
            let s = *jpeg.get(at + 11)?;
            return (jpeg[at + 9] == 3).then_some((s >> 4, s & 15));
        }
        at += 2 + n;
    }
    None
}

impl Evr {
    /// Zapisuje cały obraz jako GeoTIFF: te same kafle JPEG i poziomy piramidy, układ i maska przezroczystości.
    pub fn save_tif(&mut self, out: Option<&str>) -> Result<Made, String> {
        self.src.whole()?;
        if self.levels.iter().any(|l| l.table.len() < 2) {
            return Err("Plik EVR nie ma żadnego poziomu obrazu.".into());
        }
        let first = self.raw(0, 0)?;
        let sub = sampling(&first).ok_or(
            "Ten plik EVR ma kafle w odcieniach szarości: nie da się go zapisać bez zmian.",
        )?;
        // Zapas na maski i tabele; zwykły TIFF mieści 4 GB.
        let big = self.src.len() > 3_600_000_000;
        save(out, "tif", |w| self.write_tif(w, big, sub))
    }

    fn write_tif(&mut self, w: &mut dyn Sink, big: bool, sub: (u8, u8)) -> Result<(), String> {
        let mut at: u64 = if big { 16 } else { 8 };
        w.write_all(&vec![0; at as usize]).map_err(io)?;
        let mut images = Vec::new();
        for k in 0..self.levels.len() {
            let l = &self.levels[k];
            let (width, height, start) = (l.width, l.height, l.start);
            let table: Vec<u64> = l.table.iter().map(|v| u64::from(*v)).collect();
            let total = table[table.len() - 1];
            let mut done = 0;
            while done < total {
                let n = (4u64 << 20).min(total - done);
                w.write_all(&self.src.read(start + done, n as usize)?)
                    .map_err(io)?;
                done += n;
            }
            images.push(Image {
                width,
                height,
                offsets: table[..table.len() - 1].iter().map(|v| at + v).collect(),
                counts: table.windows(2).map(|v| v[1] - v[0]).collect(),
                mask: false,
                overview: k > 0,
            });
            at += total;
            if let Some(m) = self.write_mask(w, k, &mut at)? {
                images.push(m);
            }
        }
        if at % 2 == 1 {
            w.write_all(&[0]).map_err(io)?;
            at += 1;
        }
        let first_ifd = at;
        let n = images.len();
        for (i, m) in images.iter().enumerate() {
            let b = self.ifd(m, i == 0, sub, at, big, i + 1 == n)?;
            at += b.len() as u64;
            w.write_all(&b).map_err(io)?;
        }
        if !big && at > u64::from(u32::MAX) {
            return Err("Wynik ma ponad 4 GB.".into());
        }
        w.seek(SeekFrom::Start(0)).map_err(io)?;
        let mut head = b"II".to_vec();
        if big {
            head.extend([43, 0, 8, 0, 0, 0]);
            head.extend(first_ifd.to_le_bytes());
        } else {
            head.extend([42, 0]);
            head.extend((first_ifd as u32).to_le_bytes());
        }
        w.write_all(&head).map_err(io)?;
        w.seek(SeekFrom::End(0)).map_err(io)?;
        Ok(())
    }

    /// Maska poziomu (bit 1: widać); `None`, gdy plik nie ma miejsc przezroczystych.
    fn write_mask(
        &mut self,
        w: &mut dyn Sink,
        level: usize,
        at: &mut u64,
    ) -> Result<Option<Image>, String> {
        if self.clip.is_empty() && !self.has_blank() && !self.dark {
            return Ok(None);
        }
        let l = &self.levels[level];
        let (width, height, cols, n) = (l.width, l.height, l.cols, l.table.len() - 1);
        let e = self.extent;
        let (dx, dy) = ((e[2] - e[0]) / width as f64, (e[3] - e[1]) / height as f64);
        let mut same: std::collections::HashMap<Vec<u8>, (u64, u64)> = Default::default();
        let (mut offsets, mut counts) = (Vec::with_capacity(n), Vec::with_capacity(n));
        for i in 0..n {
            let (c0, r0) = ((i % cols) * SIDE, (i / cols) * SIDE);
            let (x0, y1) = (e[0] + c0 as f64 * dx, e[3] - r0 as f64 * dy);
            let side = self
                .clip
                .side([x0, y1 - SIDE as f64 * dy, x0 + SIDE as f64 * dx, y1]);
            let blank = side == Side::Out || self.is_blank(level, i)?;
            let mut bits = vec![if blank { 0u8 } else { 255 }; SIDE * SIDE / 8];
            if !blank && (side == Side::Cross || self.dark) {
                let px = if self.dark {
                    self.pixels(level, i)?
                } else {
                    None
                };
                for r in 0..SIDE {
                    for c in 0..SIDE {
                        let dark = px.as_ref().is_some_and(|p| {
                            let k = (r * SIDE + c) * 3;
                            p[k..k + 3].iter().map(|v| u16::from(*v)).sum::<u16>() <= BLACK
                        });
                        let hidden = dark
                            || side == Side::Cross
                                && !self.clip.contains(
                                    x0 + (c as f64 + 0.5) * dx,
                                    y1 - (r as f64 + 0.5) * dy,
                                );
                        if hidden {
                            bits[(r * SIDE + c) / 8] &= !(128 >> (c % 8));
                        }
                    }
                }
            }
            let (o, s) = match same.get(&bits) {
                Some(v) => *v,
                None => {
                    let z = deflate(&bits)?;
                    w.write_all(&z).map_err(io)?;
                    let v = (*at, z.len() as u64);
                    *at += v.1;
                    // Pamiętane są tylko kafle całe puste i całe pełne.
                    if bits.iter().all(|b| *b == bits[0]) {
                        same.insert(bits, v);
                    }
                    v
                }
            };
            offsets.push(o);
            counts.push(s);
        }
        Ok(Some(Image {
            width,
            height,
            offsets,
            counts,
            mask: true,
            overview: level > 0,
        }))
    }

    /// Katalog obrazu z wartościami, od miejsca `at` w pliku.
    fn ifd(
        &self,
        m: &Image,
        main: bool,
        sub: (u8, u8),
        at: u64,
        big: bool,
        last: bool,
    ) -> Result<Vec<u8>, String> {
        use Field::{Double, Long, Off, Short};
        let kind = u32::from(m.overview) + if m.mask { 4 } else { 0 };
        let mut tags: Vec<(u16, Field)> = vec![
            (254, Long(vec![kind])),
            (256, Long(vec![m.width as u32])),
            (257, Long(vec![m.height as u32])),
            (258, Short(if m.mask { vec![1] } else { vec![8; 3] })),
            (259, Short(vec![if m.mask { 8 } else { 7 }])),
            (262, Short(vec![if m.mask { 4 } else { 6 }])),
            (277, Short(vec![if m.mask { 1 } else { 3 }])),
            (284, Short(vec![1])),
            (322, Long(vec![SIDE as u32])),
            (323, Long(vec![SIDE as u32])),
            (324, Off(m.offsets.clone())),
            (325, Off(m.counts.clone())),
        ];
        if !m.mask {
            tags.push((530, Short(vec![sub.0.into(), sub.1.into()])));
        }
        if main {
            let e = self.extent;
            let (sx, sy) = (
                (e[2] - e[0]) / m.width as f64,
                (e[3] - e[1]) / m.height as f64,
            );
            tags.push((33550, Double(vec![sx, sy, 0.0])));
            tags.push((33922, Double(vec![0.0, 0.0, 0.0, e[0], e[3], 0.0])));
            let mut keys: Vec<u16> = vec![1, 1, 0, 2, 1024, 0, 1, 1, 1025, 0, 1, 1];
            if let Some(code) = crate::epsg_of(&self.crs).and_then(|c| u16::try_from(c).ok()) {
                let geographic = self.crs.is_geographic();
                keys[3] = 3;
                keys[7] = if geographic { 2 } else { 1 };
                keys.extend([if geographic { 2048 } else { 3072 }, 0, 1, code]);
            }
            tags.push((34735, Short(keys)));
        }
        let word = if big { 8 } else { 4 };
        let put = |v: &mut Vec<u8>, x: u64| v.extend(&x.to_le_bytes()[..word]);
        let size = if big {
            8 + 20 * tags.len() + 8
        } else {
            2 + 12 * tags.len() + 4
        };
        let mut dir = Vec::with_capacity(size);
        dir.extend(&(tags.len() as u64).to_le_bytes()[..if big { 8 } else { 2 }]);
        let mut data: Vec<u8> = Vec::new();
        for (tag, f) in tags {
            let (kind, n, bytes): (u16, usize, Vec<u8>) = match f {
                Short(v) => (3, v.len(), v.iter().flat_map(|x| x.to_le_bytes()).collect()),
                Long(v) => (4, v.len(), v.iter().flat_map(|x| x.to_le_bytes()).collect()),
                Double(v) => (
                    12,
                    v.len(),
                    v.iter().flat_map(|x| x.to_le_bytes()).collect(),
                ),
                Off(v) => {
                    let mut b = Vec::with_capacity(v.len() * word);
                    v.iter().for_each(|x| put(&mut b, *x));
                    (if big { 16 } else { 4 }, v.len(), b)
                }
            };
            dir.extend(tag.to_le_bytes());
            dir.extend(kind.to_le_bytes());
            put(&mut dir, n as u64);
            if bytes.len() <= word {
                dir.extend(&bytes);
                dir.resize(dir.len() + word - bytes.len(), 0);
            } else {
                put(&mut dir, at + (size + data.len()) as u64);
                data.extend(bytes);
                data.resize(data.len().next_multiple_of(8), 0);
            }
        }
        let next = if last {
            0
        } else {
            at + (size + data.len()) as u64
        };
        put(&mut dir, next);
        // Katalog musi zaczynać się pod parzystym adresem; `size` i dane są parzyste.
        dir.extend(data);
        Ok(dir)
    }
}

// --- Raster → EVR ---

/// Kafel 128 × 128 z RGBA: `None`, gdy cały przezroczysty.
fn encode(rgba: &[u8], stride: usize, col: usize) -> Result<Option<Vec<u8>>, String> {
    let mut rgb = vec![0u8; SIDE * SIDE * 3];
    let mut any = false;
    for r in 0..SIDE {
        for c in 0..SIDE {
            let x = col * SIDE + c;
            if x >= stride {
                break;
            }
            let k = (r * stride + x) * 4;
            let Some(p) = rgba.get(k..k + 4) else {
                break;
            };
            if p[3] >= 128 {
                any = true;
                rgb[(r * SIDE + c) * 3..][..3].copy_from_slice(&p[..3]);
            }
        }
    }
    any.then(|| jpeg(&rgb)).transpose()
}

fn jpeg(rgb: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut e = Encoder::new(&mut out, QUALITY);
    e.set_sampling_factor(SamplingFactor::F_2_2);
    e.encode(rgb, SIDE as u16, SIDE as u16, ColorType::Rgb)
        .map_err(|e| e.to_string())?;
    Ok(out)
}

/// Wiersz kafli; na komputerze na wszystkich rdzeniach.
fn encode_row(rgba: &[u8], width: usize) -> Result<Vec<Option<Vec<u8>>>, String> {
    let cols: Vec<usize> = (0..width.div_ceil(SIDE)).collect();
    #[cfg(not(target_family = "wasm"))]
    {
        let n = std::thread::available_parallelism().map_or(1, |n| n.get());
        if cols.len() > 8 && n > 1 {
            return std::thread::scope(|s| {
                let jobs: Vec<_> = cols
                    .chunks(cols.len().div_ceil(n))
                    .map(|part| {
                        s.spawn(move || {
                            part.iter()
                                .map(|&c| encode(rgba, width, c))
                                .collect::<Result<Vec<_>, _>>()
                        })
                    })
                    .collect();
                let mut out = Vec::with_capacity(cols.len());
                for j in jobs {
                    out.extend(j.join().map_err(|_| "Błąd kompresji obrazu.")??);
                }
                Ok(out)
            });
        }
    }
    cols.iter().map(|&c| encode(rgba, width, c)).collect()
}

/// Poziom piramidy w budowie: zbiera wiersze, oddaje kafle i pomniejszony obraz dla następnego.
struct Building {
    width: usize,
    height: usize,
    /// Wiersze RGBA czekające na pełny rząd kafli.
    rows: Vec<u8>,
    table: Vec<u32>,
    /// Kafle poziomów od drugiego; pierwszy trafia od razu do pliku.
    data: Vec<u8>,
}

/// Pomniejszenie dwukrotne: średnia z widocznych pikseli każdej czwórki.
fn half(rows: &[u8], width: usize) -> Vec<u8> {
    let height = rows.len() / (width * 4);
    let (w, h) = (width.div_ceil(2), height.div_ceil(2));
    let mut out = vec![0u8; w * h * 4];
    for r in 0..h {
        for c in 0..w {
            let (mut sum, mut n, mut all) = ([0u32; 3], 0u32, 0u32);
            for y in 2 * r..(2 * r + 2).min(height) {
                for x in 2 * c..(2 * c + 2).min(width) {
                    let p = &rows[(y * width + x) * 4..][..4];
                    all += 1;
                    if p[3] >= 128 {
                        n += 1;
                        for (s, v) in sum.iter_mut().zip(p) {
                            *s += u32::from(*v);
                        }
                    }
                }
            }
            if n * 2 >= all {
                let k = (r * w + c) * 4;
                for (o, s) in out[k..k + 3].iter_mut().zip(sum) {
                    *o = ((s + n / 2) / n) as u8;
                }
                out[k + 3] = 255;
            }
        }
    }
    out
}

/// Wymiary kolejnych poziomów, jak w plikach EWMAPY: do obrazu z bokiem krótszym niż 32 px.
fn sizes(w: usize, h: usize) -> Vec<(usize, usize)> {
    let mut out = vec![(w, h)];
    let (mut w, mut h) = (w, h);
    while w.min(h) >= 32 {
        (w, h) = (w.div_ceil(2), h.div_ceil(2));
        out.push((w, h));
    }
    out
}

/// Zapisuje raster jako EVR, w barwach stylu `p`. `time` to czas utworzenia (sekundy od 1970).
pub fn save_evr(
    r: &mut Raster,
    p: &Paint,
    name: &str,
    time: u32,
    out: Option<&str>,
) -> Result<Made, String> {
    if let Some(f) = &r.sparse {
        crate::fetch_all(f)?;
    }
    let g = r.src.geo_transform();
    if g[2] != 0.0 || g[4] != 0.0 || g[1] <= 0.0 || g[5] >= 0.0 {
        return Err(
            "Raster jest obrócony. Przelicz go najpierw operacją „Przeliczenie układu”.".into(),
        );
    }
    let epsg = r
        .epsg()
        .ok_or("Raster nie ma układu z kodem EPSG. Przelicz go najpierw do układu z listy.")?;
    let (w, h, e) = (r.src.width(), r.src.height(), r.extent());
    let mut read = |x: usize, y: usize, w1: usize, h1: usize| {
        r.tile(
            Tile {
                epsg,
                bbox: [
                    g[0] + x as f64 * g[1],
                    g[3] + (y + h1) as f64 * g[5],
                    g[0] + (x + w1) as f64 * g[1],
                    g[3] + y as f64 * g[5],
                ],
                width: w1,
                height: h1,
            },
            p,
        )
    };
    save(out, "evr", |sink| {
        write_evr(sink, name, time, (w, h), e, &mut read)
    })
}

type Read<'a> = dyn FnMut(usize, usize, usize, usize) -> Result<Option<Vec<u8>>, String> + 'a;

fn write_evr(
    w: &mut dyn Sink,
    name: &str,
    time: u32,
    (width, height): (usize, usize),
    extent: [f64; 4],
    read: &mut Read,
) -> Result<(), String> {
    const HEAD: usize = 0x3f8;
    const ROWS: usize = 4 * SIDE;
    const COLS: usize = 4096;
    let blank = jpeg(&vec![255; SIDE * SIDE * 3])?;
    let mut levels: Vec<Building> = sizes(width, height)
        .into_iter()
        .map(|(width, height)| Building {
            width,
            height,
            rows: Vec::new(),
            table: vec![0],
            data: Vec::new(),
        })
        .collect();
    let tiles = |l: &Building| l.width.div_ceil(SIDE) * l.height.div_ceil(SIDE);
    let start = HEAD + 22 + 4 * (tiles(&levels[0]) + 1);
    w.write_all(&vec![0; start]).map_err(io)?;
    let mut holes = false;
    for y in (0..height).step_by(ROWS) {
        let h = ROWS.min(height - y);
        let mut band = vec![0u8; width * h * 4];
        for x in (0..width).step_by(COLS) {
            let n = COLS.min(width - x);
            if let Some(px) = read(x, y, n, h)? {
                for r in 0..h {
                    band[(r * width + x) * 4..][..n * 4].copy_from_slice(&px[r * n * 4..][..n * 4]);
                }
            }
        }
        holes |= band.as_chunks::<4>().0.iter().any(|p| p[3] < 128);
        push(&mut levels, 0, band, y + h == height, &blank, w)?;
    }
    // Pozostałe poziomy były w pamięci.
    let mut at = start as u64 + u64::from(levels[0].table.last().copied().unwrap_or(0));
    let mut heads = Vec::new();
    let n = levels.len();
    for (k, l) in levels.iter().enumerate() {
        let here = if k == 0 { HEAD as u64 } else { at };
        let table = here + 22;
        let data = table + 4 * l.table.len() as u64;
        let end = data + u64::from(l.table.last().copied().unwrap_or(0));
        if end > u64::from(u32::MAX) {
            return Err(TOO_BIG.into());
        }
        let mut b = 22u16.to_le_bytes().to_vec();
        for v in [
            l.width as u32,
            l.height as u32,
            table as u32,
            data as u32,
            if k + 1 == n { 0 } else { end as u32 },
        ] {
            b.extend(v.to_le_bytes());
        }
        b.extend(l.table.iter().flat_map(|v| v.to_le_bytes()));
        if k == 0 {
            heads = b;
        } else {
            w.write_all(&b).map_err(io)?;
            w.write_all(&l.data).map_err(io)?;
        }
        at = end;
    }
    let mut head = vec![0u8; HEAD];
    head[..7].copy_from_slice(&[b'E', b'W', b'C', b'2', 0xf5, 0, 3]);
    if !holes {
        head[6] |= OPAQUE;
    }
    let label: Vec<u8> = name
        .bytes()
        .filter(u8::is_ascii_graphic)
        .take(100)
        .collect();
    head[7..7 + label.len()].copy_from_slice(&label);
    let mut put = |at: usize, b: &[u8]| head[at..at + b.len()].copy_from_slice(b);
    put(0x80, &(width as u32).to_le_bytes());
    put(0x84, &(height as u32).to_le_bytes());
    put(0x88, &536u16.to_le_bytes());
    put(0x8a, &(SIDE as u16).to_le_bytes());
    for (k, v) in extent.iter().chain(&extent).enumerate() {
        put(0x8c + 8 * k, &v.to_le_bytes());
    }
    put(0xcc, &[0, 0, 1, 0]);
    put(0xd0, &time.to_le_bytes());
    put(0xd4, &(-1.0f64).to_le_bytes());
    put(0xe4, &(HEAD as u32).to_le_bytes());
    put(0xe8, &245u32.to_le_bytes());
    put(0xf4, &[1, 3, 3, 0]);
    w.seek(SeekFrom::Start(0)).map_err(io)?;
    w.write_all(&head).map_err(io)?;
    w.write_all(&heads).map_err(io)?;
    w.seek(SeekFrom::End(0)).map_err(io)?;
    Ok(())
}

/// Dokłada wiersze do poziomu `k`; `last`: to już koniec obrazu. Pasy mają parzystą liczbę wierszy.
fn push(
    levels: &mut [Building],
    k: usize,
    rows: Vec<u8>,
    last: bool,
    blank: &[u8],
    w: &mut dyn Sink,
) -> Result<(), String> {
    let more = levels.len() > k + 1;
    let l = &mut levels[k];
    let row = l.width * SIDE * 4;
    if l.rows.is_empty() {
        l.rows = rows;
    } else {
        l.rows.extend(rows);
    }
    let ready = if last {
        l.rows.len()
    } else {
        l.rows.len() / row * row
    };
    if ready == 0 {
        return Ok(());
    }
    let rest = l.rows.split_off(ready);
    let now = std::mem::replace(&mut l.rows, rest);
    for part in now.chunks(row) {
        for t in encode_row(part, l.width)? {
            let t = t.as_deref().unwrap_or(blank);
            let at = l.table.last().copied().unwrap_or(0);
            let next = at.checked_add(t.len() as u32).ok_or(TOO_BIG)?;
            l.table.push(next);
            if k == 0 {
                w.write_all(t).map_err(io)?;
            } else {
                l.data.extend(t);
            }
        }
    }
    if more {
        let small = half(&now, l.width);
        push(levels, k + 1, small, last, blank, w)?;
    }
    Ok(())
}
