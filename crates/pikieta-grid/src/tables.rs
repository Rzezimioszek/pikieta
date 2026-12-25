//! Sklejone tablice JPEG w GeoTIFF. Część ortofotomap z Geoportalu ma w znaczniku 347 kilka kompletów tablic
//! jeden za drugim, każdy z własnym końcem obrazu. libjpeg czyta tylko pierwszy, a terrio przechodzi do kafla dopiero
//! po ostatnim i trafia na koniec obrazu przed nagłówkiem. Tu długość znacznika jest skracana do pierwszego kompletu.

use terrio::sparse::SparseFile;

/// Znacznik JPEGTables.
const TABLES: u64 = 347;

/// Długość pierwszego kompletu tablic, gdy po nim jest coś jeszcze.
fn first_set(t: &[u8]) -> Option<usize> {
    if !t.starts_with(&[0xff, 0xd8]) {
        return None;
    }
    let mut at = 2;
    loop {
        let [0xff, kind] = *t.get(at..at + 2)? else {
            return None;
        };
        match kind {
            // Bajt wypełnienia przed znacznikiem.
            0xff => at += 1,
            0xd9 => return (at + 2 < t.len()).then_some(at + 2),
            _ => {
                let n = t.get(at + 2..at + 4)?;
                at += 2 + usize::from(u16::from_be_bytes([n[0], n[1]])).max(2);
            }
        }
    }
}

/// Poprawki pliku: miejsce i nowe bajty. Pusto, gdy plik ich nie potrzebuje albo nie jest plikiem TIFF.
fn fixes(
    mut read: impl FnMut(u64, usize) -> Result<Vec<u8>, String>,
) -> Result<Vec<(u64, Vec<u8>)>, String> {
    /// Najwięcej obrazów i wpisów w jednym z nich: chroni przed uszkodzonym plikiem.
    const IMAGES: usize = 64;
    const ENTRIES: u64 = 4096;
    let mut out = Vec::new();
    let head = read(0, 8)?;
    let little = match &head[..2] {
        b"II" => true,
        b"MM" => false,
        _ => return Ok(out),
    };
    let num = |b: &[u8]| {
        let add = |v: u64, x: &u8| v << 8 | u64::from(*x);
        if little {
            b.iter().rev().fold(0, add)
        } else {
            b.iter().fold(0, add)
        }
    };
    // Szerokość liczby wpisów i przesunięcia: BigTIFF ma po 8 bajtów.
    let (count, word) = match num(&head[2..4]) {
        42 => (2, 4),
        43 => (8, 8),
        _ => return Ok(out),
    };
    let entry = 4 + 2 * word;
    let mut at = if word == 8 {
        num(&read(8, 8)?)
    } else {
        num(&head[4..8])
    };
    for _ in 0..IMAGES {
        if at == 0 {
            break;
        }
        let n = num(&read(at, count)?);
        if n > ENTRIES {
            break;
        }
        let first = at + count as u64;
        let list = read(first, n as usize * entry + word)?;
        let (entries, next) = list.split_at(n as usize * entry);
        for (i, e) in entries.chunks_exact(entry).enumerate() {
            let (len, place) = (num(&e[4..4 + word]), num(&e[4 + word..]));
            // Tablice mają najwyżej kilka kilobajtów.
            if num(&e[..2]) != TABLES || len <= word as u64 || len > 1 << 16 {
                continue;
            }
            if let Some(short) = first_set(&read(place, len as usize)?) {
                let b = (short as u64).to_le_bytes();
                let mut b = b[..word].to_vec();
                if !little {
                    b.reverse();
                }
                out.push((first + (i * entry) as u64 + 4, b));
            }
        }
        at = num(next);
    }
    Ok(out)
}

fn part(b: &[u8], at: u64, n: usize) -> Result<Vec<u8>, String> {
    let from = usize::try_from(at).map_err(|e| e.to_string())?;
    from.checked_add(n)
        .and_then(|to| b.get(from..to))
        .map(<[u8]>::to_vec)
        .ok_or_else(|| "Plik jest ucięty.".into())
}

/// Poprawia plik w pamięci. Uszkodzony zostaje bez zmian: błąd nazwie biblioteka przy otwieraniu.
pub(crate) fn fix_bytes(b: &mut [u8]) {
    for (at, new) in fixes(|at, n| part(b, at, n)).unwrap_or_default() {
        b[at as usize..][..new.len()].copy_from_slice(&new);
    }
}

/// Poprawia plik czytany kawałkami; błąd, gdy brakuje bajtów, żeby go sprawdzić.
pub fn fix_sparse(f: &SparseFile) -> Result<(), String> {
    let read = |at, n| f.read_exact_at(at, n).map_err(|e| e.to_string());
    for (at, new) in fixes(read)? {
        // Plik przyjmuje tylko całe bloki.
        let size = f.block_size();
        let from = at / size * size;
        let to = (at + new.len() as u64).div_ceil(size) * size;
        let mut b = read(from, (to.min(f.len()) - from) as usize)?;
        b[(at - from) as usize..][..new.len()].copy_from_slice(&new);
        f.insert(from, &b);
    }
    Ok(())
}

/// Poprawiona treść pliku z dysku; `None`, gdy plik można czytać wprost.
#[cfg(not(target_family = "wasm"))]
pub(crate) fn fixed_file(path: &str) -> Option<Vec<u8>> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = std::fs::File::open(path).ok()?;
    let size = f.metadata().ok()?.len();
    let list = fixes(|at, n| {
        if at.saturating_add(n as u64) > size {
            return Err("Plik jest ucięty.".into());
        }
        let mut b = vec![0; n];
        f.seek(SeekFrom::Start(at))
            .and_then(|_| f.read_exact(&mut b))
            .map_err(|e| e.to_string())?;
        Ok(b)
    })
    .ok()?;
    if list.is_empty() {
        return None;
    }
    let mut b = std::fs::read(path).ok()?;
    fix_bytes(&mut b);
    Some(b)
}
