//! Kompresja stron Parquet: Snappy (zapis i odczyt), GZIP, ZSTD i LZ4 (surowe bloki) do odczytu.
//! Kod czysto w Ruście, więc działa też w WebAssembly.

fn varint(b: &[u8], p: &mut usize) -> Option<u64> {
    let mut v = 0u64;
    for shift in (0..64).step_by(7) {
        let x = *b.get(*p)?;
        *p += 1;
        v |= u64::from(x & 0x7f) << shift;
        if x & 0x80 == 0 {
            return Some(v);
        }
    }
    None
}

/// Rozpakowanie Snappy (surowy format bloku, bez ramek).
pub fn snappy_decompress(src: &[u8]) -> Option<Vec<u8>> {
    let mut p = 0;
    let len = varint(src, &mut p)? as usize;
    let mut out: Vec<u8> = Vec::with_capacity(len);
    while p < src.len() {
        let tag = src[p];
        p += 1;
        match tag & 3 {
            0 => {
                let mut n = (tag >> 2) as usize;
                if n >= 60 {
                    let k = n - 59;
                    let b = src.get(p..p + k)?;
                    n = b.iter().rev().fold(0usize, |a, &x| (a << 8) | x as usize);
                    p += k;
                }
                n += 1;
                out.extend_from_slice(src.get(p..p + n)?);
                p += n;
            }
            kind => {
                let (n, off) = match kind {
                    1 => {
                        let n = 4 + ((tag >> 2) & 7) as usize;
                        let off = (((tag >> 5) as usize) << 8) | *src.get(p)? as usize;
                        p += 1;
                        (n, off)
                    }
                    2 => {
                        let b = src.get(p..p + 2)?;
                        p += 2;
                        (
                            1 + (tag >> 2) as usize,
                            u16::from_le_bytes([b[0], b[1]]) as usize,
                        )
                    }
                    _ => {
                        let b = src.get(p..p + 4)?;
                        p += 4;
                        (
                            1 + (tag >> 2) as usize,
                            u32::from_le_bytes(b.try_into().ok()?) as usize,
                        )
                    }
                };
                if off == 0 || off > out.len() {
                    return None;
                }
                let start = out.len() - off;
                // Kopia może nachodzić na siebie (powtórzenia krótszego ciągu).
                for i in 0..n {
                    let b = out[start + i];
                    out.push(b);
                }
            }
        }
    }
    (out.len() == len).then_some(out)
}

/// Kompresja Snappy: chciwe dopasowania 4-bajtowe w blokach po 64 KiB (kopie z 2-bajtowym przesunięciem).
pub fn snappy_compress(src: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(src.len() / 2 + 16);
    let mut n = src.len() as u64;
    loop {
        let b = (n & 0x7f) as u8;
        n >>= 7;
        if n == 0 {
            out.push(b);
            break;
        }
        out.push(b | 0x80);
    }
    let literal = |out: &mut Vec<u8>, lit: &[u8]| {
        let mut rest = lit;
        while !rest.is_empty() {
            let take = rest.len().min(65_536);
            let n = take - 1;
            if n < 60 {
                out.push((n as u8) << 2);
            } else if n < 256 {
                out.extend_from_slice(&[60 << 2, n as u8]);
            } else {
                out.extend_from_slice(&[61 << 2, n as u8, (n >> 8) as u8]);
            }
            out.extend_from_slice(&rest[..take]);
            rest = &rest[take..];
        }
    };
    for block in src.chunks(65_536) {
        let mut table = vec![0u32; 1 << 14];
        let hash = |i: usize| {
            let v = u32::from_le_bytes(block[i..i + 4].try_into().unwrap());
            (v.wrapping_mul(0x1e35_a7bd) >> 18) as usize
        };
        let mut lit_start = 0;
        let mut i = 0;
        while i + 4 <= block.len() {
            let h = hash(i);
            let cand = table[h] as usize;
            table[h] = i as u32;
            if cand < i && block[cand..cand + 4] == block[i..i + 4] {
                literal(&mut out, &block[lit_start..i]);
                let mut len = 4;
                while i + len < block.len() && block[cand + len] == block[i + len] {
                    len += 1;
                }
                let off = (i - cand) as u16;
                let mut rest = len;
                while rest > 0 {
                    // Kopia 1–64 bajtów; reszta krótsza niż 4 też jest poprawna dla kopii 2-bajtowej.
                    let take = rest.min(64);
                    out.push((((take - 1) as u8) << 2) | 2);
                    out.extend_from_slice(&off.to_le_bytes());
                    rest -= take;
                }
                i += len;
                lit_start = i;
            } else {
                i += 1;
            }
        }
        literal(&mut out, &block[lit_start..]);
    }
    out
}

/// GZIP (RFC 1952): nagłówek z opcjonalnymi polami, potem deflate.
pub fn gzip_decompress(src: &[u8]) -> Option<Vec<u8>> {
    if src.len() < 18 || src[0] != 0x1f || src[1] != 0x8b || src[2] != 8 {
        // Część zapisów używa strumienia zlib zamiast gzip.
        return miniz_oxide::inflate::decompress_to_vec_zlib(src).ok();
    }
    let flags = src[3];
    let mut p = 10;
    if flags & 4 != 0 {
        let n = u16::from_le_bytes([*src.get(p)?, *src.get(p + 1)?]) as usize;
        p += 2 + n;
    }
    for bit in [8u8, 16] {
        if flags & bit != 0 {
            while *src.get(p)? != 0 {
                p += 1;
            }
            p += 1;
        }
    }
    if flags & 2 != 0 {
        p += 2;
    }
    let mut out = miniz_oxide::inflate::decompress_to_vec(src.get(p..)?).ok()?;
    // Kilka członów gzip jeden po drugim (rzadkie): tylko pierwszy.
    out.shrink_to_fit();
    Some(out)
}

pub fn zstd_decompress(src: &[u8]) -> Option<Vec<u8>> {
    use std::io::Read;
    let mut input = src;
    let mut out = Vec::new();
    let mut dec = ruzstd::decoding::StreamingDecoder::new(&mut input).ok()?;
    dec.read_to_end(&mut out).ok()?;
    Some(out)
}

/// LZ4, surowy blok (kodek `LZ4_RAW`).
pub fn lz4_decompress(src: &[u8], size: usize) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(size);
    let mut p = 0;
    while p < src.len() {
        let token = src[p];
        p += 1;
        let mut lit = (token >> 4) as usize;
        if lit == 15 {
            loop {
                let b = *src.get(p)?;
                p += 1;
                lit += b as usize;
                if b != 255 {
                    break;
                }
            }
        }
        out.extend_from_slice(src.get(p..p + lit)?);
        p += lit;
        if p >= src.len() {
            break;
        }
        let off = u16::from_le_bytes([*src.get(p)?, *src.get(p + 1)?]) as usize;
        p += 2;
        let mut n = (token & 15) as usize;
        if n == 15 {
            loop {
                let b = *src.get(p)?;
                p += 1;
                n += b as usize;
                if b != 255 {
                    break;
                }
            }
        }
        n += 4;
        if off == 0 || off > out.len() {
            return None;
        }
        let start = out.len() - off;
        for i in 0..n {
            let b = out[start + i];
            out.push(b);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snappy_round_trip() {
        let mut data = Vec::new();
        for i in 0..20_000u32 {
            data.extend_from_slice(format!("wiersz {} {}\n", i % 97, i % 13).as_bytes());
        }
        data.extend((0..70_000u32).map(|i| (i.wrapping_mul(2_654_435_761) >> 13) as u8));
        let c = snappy_compress(&data);
        assert!(c.len() < data.len());
        assert_eq!(snappy_decompress(&c).unwrap(), data);
        assert_eq!(snappy_decompress(&snappy_compress(b"")).unwrap(), b"");
        assert_eq!(snappy_decompress(&snappy_compress(b"abc")).unwrap(), b"abc");
    }

    #[test]
    fn snappy_reference_stream() {
        // Literał i kopia nachodząca na siebie.
        let c = [0x0a, 0x08, b'a', b'b', b'c', 0x1a, 0x03, 0x00];
        // 3 bajty literału, potem kopia 7 bajtów z przesunięciem 3: „abcabcabca”.
        assert_eq!(snappy_decompress(&c).unwrap(), b"abcabcabca");
    }

    #[test]
    fn gzip_and_zlib() {
        let data = b"Pikieta Pikieta Pikieta".repeat(50);
        let raw = miniz_oxide::deflate::compress_to_vec(&data, 6);
        let mut gz = vec![0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3];
        gz.extend_from_slice(&raw);
        gz.extend_from_slice(&[0; 8]);
        assert_eq!(gzip_decompress(&gz).unwrap(), data);
        let z = miniz_oxide::deflate::compress_to_vec_zlib(&data, 6);
        assert_eq!(gzip_decompress(&z).unwrap(), data);
    }

    #[test]
    fn lz4_block() {
        // Literał „abcd”, kopia 8 bajtów z przesunięciem 4, końcowy literał „e”.
        let src = [0x44, b'a', b'b', b'c', b'd', 4, 0, 0x10, b'e'];
        assert_eq!(lz4_decompress(&src, 13).unwrap(), b"abcdabcdabcde");
    }
}
