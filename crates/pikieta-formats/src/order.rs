//! Kolejność tekstów w tabelach.

use std::cmp::Ordering;

/// Klucz litery w polskim alfabecie: `ą` po `a`, `ł` po `l`; wielkość liter bez znaczenia.
fn letter(c: char) -> (u32, u8) {
    let c = c.to_lowercase().next().unwrap_or(c);
    match c {
        'ą' => ('a' as u32, 1),
        'ć' => ('c' as u32, 1),
        'ę' => ('e' as u32, 1),
        'ł' => ('l' as u32, 1),
        'ń' => ('n' as u32, 1),
        'ó' => ('o' as u32, 1),
        'ś' => ('s' as u32, 1),
        'ź' => ('z' as u32, 1),
        'ż' => ('z' as u32, 2),
        c => (c as u32, 0),
    }
}

/// Porównanie tekstów jak w tabeli: polski alfabet, a ciągi cyfr według wartości (`2` przed `10`).
pub fn compare_text(a: &str, b: &str) -> Ordering {
    let (mut a, mut b) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (a.peek().copied(), b.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, _) => return Ordering::Less,
            (_, None) => return Ordering::Greater,
            (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                let take = |it: &mut std::iter::Peekable<std::str::Chars>| {
                    let mut s = String::new();
                    while let Some(c) = it.next_if(char::is_ascii_digit) {
                        s.push(c);
                    }
                    s
                };
                let (x, y) = (take(&mut a), take(&mut b));
                let (nx, ny) = (x.trim_start_matches('0'), y.trim_start_matches('0'));
                let o = nx
                    .len()
                    .cmp(&ny.len())
                    .then_with(|| nx.cmp(ny))
                    .then_with(|| x.len().cmp(&y.len()));
                if o != Ordering::Equal {
                    return o;
                }
            }
            (Some(x), Some(y)) => {
                let o = letter(x).cmp(&letter(y));
                if o != Ordering::Equal {
                    return o;
                }
                a.next();
                b.next();
            }
        }
    }
}
