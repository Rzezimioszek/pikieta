//! Dziennik pomiarów kątów i odległości: odczyt plików z instrumentów i średnie z położeń lunety i serii.
//!
//! Kąty w gradach, odległości w metrach. Kąt pionowy jest zenitalny: w pierwszym położeniu 0–200, w drugim 200–400.

use serde_json::{json, Map, Value};
use std::collections::HashMap;

const CC: f64 = 1e4;

/// Różnica kątów sprowadzona do (−200, 200].
fn signed(a: f64) -> f64 {
    let r = a.rem_euclid(400.0);
    if r > 200.0 {
        r - 400.0
    } else {
        r
    }
}

#[derive(Clone, Debug, Default)]
struct Obs {
    st: String,
    set: String,
    to: String,
    /// Wysokość instrumentu i celu.
    hi: Option<f64>,
    ht: Option<f64>,
    hz: Option<f64>,
    v: Option<f64>,
    /// Odległość skośna.
    s: Option<f64>,
    code: String,
}

fn text(v: &Value) -> String {
    match v {
        Value::String(s) => s.trim().to_string(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}

fn mean(v: impl Iterator<Item = f64>) -> Option<f64> {
    let (n, s) = v.fold((0u32, 0.0), |(n, s), x| (n + 1, s + x));
    (n > 0).then(|| s / f64::from(n))
}
/// Średnia kątów bliskich sobie, także przez 0/400.
fn mean_angle(v: &[f64]) -> Option<f64> {
    let a = *v.first()?;
    mean(v.iter().map(|x| signed(x - a))).map(|d| (a + d).rem_euclid(400.0))
}
fn spread(v: &[f64]) -> f64 {
    let (lo, hi) = v
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), x| {
            (a.min(*x), b.max(*x))
        });
    if hi >= lo {
        hi - lo
    } else {
        0.0
    }
}

/// Cel w jednej serii: średnia z położeń.
struct Aim {
    hz: Option<f64>,
    z: Option<f64>,
    s: Option<f64>,
    /// Podwójna kolimacja i błąd indeksu, gdy są oba położenia [g].
    c2: Option<f64>,
    index: Option<f64>,
    faces: &'static str,
}

/// Średnia z odczytów jednego celu w jednej serii. Położenie poznaje się po kącie zenitalnym, a bez niego po odczycie
/// koła poziomego przeciwnym do pierwszego.
fn aim(obs: &[&Obs]) -> Aim {
    let first = obs.iter().find_map(|o| o.hz);
    let second = |o: &Obs| match (o.v, o.hz, first) {
        (Some(v), ..) => v > 200.0,
        (None, Some(h), Some(f)) => signed(h - f).abs() > 100.0,
        _ => false,
    };
    let pick = |two: bool, f: fn(&Obs) -> Option<f64>| -> Vec<f64> {
        obs.iter()
            .filter(|o| second(o) == two)
            .filter_map(|o| f(o))
            .collect()
    };
    let (h1, h2) = (
        mean_angle(&pick(false, |o| o.hz)),
        mean_angle(&pick(true, |o| o.hz)),
    );
    let (v1, v2) = (
        mean(pick(false, |o| o.v).into_iter()),
        mean(pick(true, |o| o.v).into_iter()),
    );
    let c2 = h1.zip(h2).map(|(a, b)| signed(b - a - 200.0));
    let hz = match (h1, h2, c2) {
        (Some(a), _, Some(c)) => Some((a + c / 2.0).rem_euclid(400.0)),
        (Some(a), ..) => Some(a),
        (None, Some(b), _) => Some((b - 200.0).rem_euclid(400.0)),
        _ => None,
    };
    let z = match (v1, v2) {
        (Some(a), Some(b)) => Some((a + 400.0 - b) / 2.0),
        (a, None) => a,
        (None, Some(b)) => Some(400.0 - b),
    };
    let two = obs.iter().any(|o| second(o));
    Aim {
        hz,
        z,
        s: mean(obs.iter().filter_map(|o| o.s)),
        c2,
        index: v1.zip(v2).map(|(a, b)| (a + b - 400.0) / 2.0),
        faces: match (obs.iter().any(|o| !second(o)), two) {
            (true, true) => "I+II",
            (false, true) => "II",
            _ => "I",
        },
    }
}

/// Kolejność pojawienia się, bez powtórzeń.
fn unique<'a, K: Eq + std::hash::Hash + Clone + 'a>(it: impl Iterator<Item = K>) -> Vec<K> {
    let mut seen = std::collections::HashSet::new();
    it.filter(|k| seen.insert(k.clone())).collect()
}

/// Średnie z dziennika. Wejście: `odczyty` `[{st, seria, cel, hi, hc, hz, v, s, kod}]`; puste stanowisko, seria,
/// wysokość instrumentu i celu jak w wierszu wyżej.
///
/// Wynik dla każdego stanowiska: cele ze średnim kierunkiem `hz` (serie sprowadzone do pierwszej), kątem
/// zenitalnym `z`, odległością skośną `s` i poziomą `d`, przewyższeniem `dh`, liczbą serii `n`, położeniami, podwójną
/// kolimacją `c2` i błędem indeksu `i` [cc] oraz rozrzutem między seriami `dhz` [cc] i `ds` [mm], a do tego błąd
/// średni kierunku z jednej serii `m_kier` [cc], gdy serii jest więcej.
pub fn reduce_json(v: &Value) -> Result<Value, String> {
    let mut list: Vec<Obs> = Vec::new();
    let mut last = Obs::default();
    for (i, r) in v["odczyty"]
        .as_array()
        .ok_or("brak listy odczytów")?
        .iter()
        .enumerate()
    {
        let num = |k: &str| -> Result<Option<f64>, String> {
            match &r[k] {
                Value::Null => Ok(None),
                x => x
                    .as_f64()
                    .filter(|x| x.is_finite())
                    .map(Some)
                    .ok_or(format!("wiersz {}: „{k}” to nie liczba", i + 1)),
            }
        };
        let st = text(&r["st"]);
        if !st.is_empty() && st != last.st {
            // Nowe stanowisko: seria i wysokości nie przechodzą z poprzedniego.
            last = Obs {
                st,
                ..Obs::default()
            };
        }
        let set = text(&r["seria"]);
        if !set.is_empty() {
            last.set = set;
        }
        last.hi = num("hi")?.or(last.hi);
        last.ht = num("hc")?.or(last.ht);
        let to = text(&r["cel"]);
        if to.is_empty() {
            continue;
        }
        if last.st.is_empty() {
            return Err(format!("wiersz {}: brak stanowiska", i + 1));
        }
        list.push(Obs {
            to,
            hz: num("hz")?.map(|a| a.rem_euclid(400.0)),
            v: num("v")?.map(|a| a.rem_euclid(400.0)),
            s: num("s")?.filter(|s| *s > 0.0),
            code: text(&r["kod"]),
            ..last.clone()
        });
    }
    let stations: Vec<Value> = unique(list.iter().map(|o| o.st.clone()))
        .into_iter()
        .map(|st| station(&st, &list.iter().filter(|o| o.st == st).collect::<Vec<_>>()))
        .collect();
    Ok(json!({ "stanowiska": stations }))
}

fn station(st: &str, obs: &[&Obs]) -> Value {
    let sets = unique(obs.iter().map(|o| o.set.clone()));
    // Ten sam punkt z inną wysokością lustra to osobny cel: kątów pionowych nie można uśredniać.
    type Key = (String, Option<u64>);
    let key = |o: &Obs| -> Key { (o.to.clone(), o.ht.map(f64::to_bits)) };
    let keys = unique(obs.iter().map(|o| key(o)));
    let mut aims: HashMap<(usize, usize), Aim> = HashMap::new();
    for (i, s) in sets.iter().enumerate() {
        for (j, k) in keys.iter().enumerate() {
            let list: Vec<&Obs> = obs
                .iter()
                .copied()
                .filter(|o| o.set == *s && key(o) == *k)
                .collect();
            if !list.is_empty() {
                aims.insert((i, j), aim(&list));
            }
        }
    }
    // Zero koła każdej serii względem pierwszej, z celów wspólnych z seriami już sprowadzonymi.
    let mut shift: Vec<Option<f64>> = vec![None; sets.len()];
    if !sets.is_empty() {
        shift[0] = Some(0.0);
    }
    let direction = |i: usize, j: usize| aims.get(&(i, j)).and_then(|a| a.hz);
    for i in 1..sets.len() {
        let d: Vec<f64> = (0..keys.len())
            .filter_map(|j| {
                let done: Vec<f64> = (0..i)
                    .filter_map(|k| Some(direction(k, j)? + shift[k]?))
                    .collect();
                Some(signed(mean_angle(&done)? - direction(i, j)?))
            })
            .collect();
        shift[i] = mean_angle(&d).map(signed);
    }
    let (mut vv, mut count, mut used) = (0.0, 0usize, 0usize);
    let mut out = Vec::new();
    for (j, k) in keys.iter().enumerate() {
        let mine: Vec<(usize, &Aim)> = (0..sets.len())
            .filter_map(|i| Some((i, aims.get(&(i, j))?)))
            .collect();
        let dirs: Vec<f64> = mine
            .iter()
            .filter_map(|(i, a)| Some(a.hz? + shift[*i]?))
            .collect();
        let hz = mean_angle(&dirs);
        let off: Vec<f64> = hz
            .map(|m| dirs.iter().map(|d| signed(d - m)).collect())
            .unwrap_or_default();
        if off.len() > 1 {
            vv += off.iter().map(|d| (d * CC).powi(2)).sum::<f64>();
            count += off.len();
            used += 1;
        }
        let z = mean(mine.iter().filter_map(|(_, a)| a.z));
        let lens: Vec<f64> = mine.iter().filter_map(|(_, a)| a.s).collect();
        let s = mean(lens.iter().copied());
        let d = s.map(|s| z.map_or(s, |z| s * (z * std::f64::consts::PI / 200.0).sin()));
        let first = obs.iter().find(|o| key(o) == *k);
        let ht = first.and_then(|o| o.ht);
        let hi = obs.iter().find_map(|o| o.hi);
        let dh = s.zip(z).map(|(s, z)| {
            s * (z * std::f64::consts::PI / 200.0).cos() + hi.unwrap_or(0.0) - ht.unwrap_or(0.0)
        });
        let faces = if mine.iter().all(|(_, a)| a.faces == "I+II") {
            "I+II"
        } else {
            mine.first().map_or("I", |(_, a)| a.faces)
        };
        out.push(json!({
            "cel": k.0, "n": mine.len(), "polozenia": faces, "hz": hz, "z": z, "s": s, "d": d, "dh": dh, "hc": ht,
            "c2": mean(mine.iter().filter_map(|(_, a)| a.c2)).map(|c| c * CC),
            "i": mean(mine.iter().filter_map(|(_, a)| a.index)).map(|c| c * CC),
            "dhz": (off.len() > 1).then(|| spread(&off) * CC), "ds": (lens.len() > 1).then(|| spread(&lens) * 1000.0),
            "kod": obs.iter().filter(|o| key(o) == *k).map(|o| o.code.as_str()).find(|c| !c.is_empty()).unwrap_or(""),
        }));
    }
    // Obserwacje nadliczbowe stacji: odczyty minus kierunki minus orientacje serii (pierwsza ustalona).
    let free = count as i64 - used as i64 - (sets.len() as i64 - 1);
    json!({
        "st": st, "hi": obs.iter().find_map(|o| o.hi), "serie": sets.len(), "cele": out,
        "m_kier": (free > 0).then(|| (vv / free as f64).sqrt()),
        "bez_orientacji": shift.iter().filter(|s| s.is_none()).count(),
    })
}

// --- Pliki z instrumentów ---

/// Odczyt dziennika: Leica GSI (8 i 16 znaków), Sokkia SDR albo tabela z nagłówkiem. Wynik: `format`, `odczyty`
/// w postaci dla [`reduce_json`], `punkty` ze współrzędnymi z pliku i `pominiete`: wiersze, których nie rozumie.
pub fn read_json(s: &str) -> Result<Value, String> {
    let s = s.trim_start_matches('\u{feff}');
    let first = s
        .lines()
        .find(|l| !l.trim().is_empty())
        .ok_or("Plik jest pusty.")?;
    let head = first.trim_start();
    let mut b = Book::default();
    let format = if head.starts_with("00NM") {
        b.sdr(s);
        "Sokkia SDR"
    } else if is_gsi(head) {
        b.gsi(s);
        "Leica GSI"
    } else {
        b.table(s)?;
        "tabela"
    };
    if b.rows.is_empty() && b.points.is_empty() {
        return Err("W pliku nie ma odczytów, które program rozumie.".into());
    }
    Ok(json!({ "format": format, "odczyty": b.rows, "punkty": b.points, "pominiete": b.skipped }))
}

#[derive(Default)]
struct Book {
    rows: Vec<Value>,
    points: Vec<Value>,
    skipped: usize,
    st: String,
    hi: Option<f64>,
    ht: Option<f64>,
    /// Numer serii i pierwszy cel bieżącego stanowiska; `turned`: był już w drugim położeniu.
    set: usize,
    start: String,
    turned: bool,
}

impl Book {
    fn station(&mut self, st: &str, hi: Option<f64>) {
        self.st = st.to_string();
        self.hi = hi;
        self.set = 1;
        self.start.clear();
        self.turned = false;
    }

    fn observation(
        &mut self,
        to: &str,
        hz: Option<f64>,
        v: Option<f64>,
        s: Option<f64>,
        code: &str,
    ) {
        let second = v.is_some_and(|v| v > 200.0);
        if self.start.is_empty() {
            self.start = to.to_string();
            self.set = self.set.max(1);
        } else if to == self.start {
            // Pierwszy cel znów w pierwszym położeniu, po drugim: zaczyna się następna seria.
            if second {
                self.turned = true;
            } else if self.turned {
                self.set += 1;
                self.turned = false;
            }
        }
        let mut m = Map::new();
        m.insert("st".into(), json!(self.st));
        m.insert("seria".into(), json!(self.set.to_string()));
        m.insert("cel".into(), json!(to));
        for (k, v) in [
            ("hi", self.hi),
            ("hc", self.ht),
            ("hz", hz),
            ("v", v),
            ("s", s.filter(|s| *s > 0.0)),
        ] {
            m.insert(k.into(), json!(v));
        }
        m.insert("kod".into(), json!(code));
        self.rows.push(Value::Object(m));
    }

    fn point(&mut self, id: &str, c: [Option<f64>; 3], code: &str) {
        // `c`: północ, wschód, wysokość. Zera to w instrumentach brak współrzędnych.
        if let (Some(x), Some(y)) = (c[0], c[1]) {
            if x != 0.0 || y != 0.0 {
                self.points
                    .push(json!({ "id": id, "x": x, "y": y, "h": c[2], "kod": code }));
            }
        }
    }

    /// GSI: słowa `WWiiii±dane`, gdzie `WW` to rodzaj, a szósty znak jednostka.
    fn gsi(&mut self, s: &str) {
        for line in s.lines().filter(|l| !l.trim().is_empty()) {
            let mut w: HashMap<u32, (&str, char, bool)> = HashMap::new();
            for t in line.trim().trim_start_matches('*').split_whitespace() {
                let Some((head, sign, data)) = word(t) else {
                    continue;
                };
                let Ok(kind) = head[..2].parse::<u32>() else {
                    continue;
                };
                w.insert(
                    kind,
                    (data, head.chars().nth(5).unwrap_or('.'), sign == '-'),
                );
            }
            let name = |k: u32| {
                w.get(&k).map(|(d, ..)| {
                    let t = d.trim_start_matches('0');
                    if t.is_empty() {
                        "0"
                    } else {
                        t
                    }
                })
            };
            let value = |k: u32| {
                w.get(&k).and_then(|&(d, unit, minus)| {
                    gsi_value(d, unit, k).map(|v| if minus { -v } else { v })
                })
            };
            let code = name(71)
                .filter(|c| *c != "0")
                .or(name(41))
                .filter(|c| *c != "0")
                .unwrap_or("");
            if let Some(h) = value(87) {
                self.ht = Some(h);
            }
            let Some(id) = name(11) else {
                // Sam blok z kodem albo ustawieniami.
                if !(w.contains_key(&41) || w.contains_key(&87)) {
                    self.skipped += 1;
                }
                continue;
            };
            let (hz, v) = (value(21), value(22));
            if hz.is_some() || v.is_some() {
                self.observation(id, hz, v, value(31), code);
            } else if w.contains_key(&84) || w.contains_key(&88) {
                self.station(id, value(88));
                self.point(id, [value(85), value(84), value(86)], code);
            }
            if hz.is_none() && w.contains_key(&81) {
                self.point(id, [value(82), value(81), value(83)], code);
            }
        }
    }

    /// SDR33 (pola po 16 znaków) i SDR2x (numery po 4, liczby po 10). Kąty w stopniach dziesiętnych.
    fn sdr(&mut self, s: &str) {
        let wide = !s.contains("00NMSDR2");
        let (id_w, num_w) = if wide { (16, 16) } else { (4, 10) };
        for line in s.lines().filter(|l| !l.trim().is_empty()) {
            // Pola mają stałą szerokość w znakach, a opisy mogą mieć polskie litery.
            let c: Vec<char> = line.trim_end_matches(['\r', '\n']).chars().collect();
            if c.len() < 4 {
                self.skipped += 1;
                continue;
            }
            let kind: String = c[..2].iter().collect();
            let cut = |at: &mut usize, n: usize| -> String {
                let from = (*at).min(c.len());
                *at = (*at + n).min(c.len());
                c[from..*at].iter().collect::<String>().trim().to_string()
            };
            let mut at = 4;
            match kind.as_str() {
                "02" => {
                    let id = cut(&mut at, id_w);
                    let v: Vec<Option<f64>> =
                        (0..4).map(|_| cut(&mut at, num_w).parse().ok()).collect();
                    self.station(&id, v[3]);
                    self.point(&id, [v[0], v[1], v[2]], &cut(&mut at, 16));
                }
                "03" => self.ht = cut(&mut at, num_w).parse().ok(),
                "08" => {
                    let id = cut(&mut at, id_w);
                    let v: Vec<Option<f64>> =
                        (0..3).map(|_| cut(&mut at, num_w).parse().ok()).collect();
                    self.point(&id, [v[0], v[1], v[2]], &cut(&mut at, 16));
                }
                "09" if matches!(c[2..4], ['F', '1' | '2']) => {
                    let st = cut(&mut at, id_w);
                    if st != self.st {
                        self.station(&st, None);
                    }
                    let to = cut(&mut at, id_w);
                    let v: Vec<Option<f64>> =
                        (0..3).map(|_| cut(&mut at, num_w).parse().ok()).collect();
                    let grad = |a: Option<f64>| a.map(|a| (a / 0.9).rem_euclid(400.0));
                    let code = cut(&mut at, 16);
                    self.observation(&to, grad(v[2]), grad(v[1]), v[0], &code);
                }
                "00" | "01" | "04" | "05" | "06" | "07" | "10" | "13" => {}
                _ => self.skipped += 1,
            }
        }
    }

    /// Tabela z nagłówkiem: kolumny rozpoznawane po nazwach, rozdzielone średnikiem, tabulatorem, przecinkiem albo odstępem.
    fn table(&mut self, s: &str) -> Result<(), String> {
        let mut lines = s.lines().filter(|l| !l.trim().is_empty());
        let head = lines.next().unwrap_or("");
        let sep = [';', '\t', ','].into_iter().find(|c| head.contains(*c));
        let split = |l: &str| -> Vec<String> {
            match sep {
                Some(c) => l
                    .split(c)
                    .map(|f| f.trim().trim_matches('"').to_string())
                    .collect(),
                None => l.split_whitespace().map(str::to_string).collect(),
            }
        };
        const COLUMNS: [(&str, &[&str]); 9] = [
            ("st", &["st", "stanowisko", "station"]),
            ("seria", &["seria", "set"]),
            ("cel", &["cel", "punkt", "nr", "target", "to"]),
            ("hi", &["hi", "i", "hinstr"]),
            ("hc", &["hc", "hcelu", "hr", "ht", "lustro"]),
            ("hz", &["hz", "kierunek"]),
            ("v", &["v", "z", "zenit", "kątv"]),
            ("s", &["s", "d", "odl", "odległość", "dist"]),
            ("kod", &["kod", "code", "opis"]),
        ];
        // „Hz [g]” i „hz” to ta sama nazwa: jednostka i odstępy się nie liczą.
        let plain = |f: &str| {
            f.split(['[', '('])
                .next()
                .unwrap_or("")
                .to_lowercase()
                .replace([' ', '.', '_'], "")
        };
        let at: Vec<Option<&str>> = split(head)
            .iter()
            .map(|f| {
                COLUMNS
                    .iter()
                    .find(|(_, n)| n.contains(&plain(f).as_str()))
                    .map(|c| c.0)
            })
            .collect();
        if !at.contains(&Some("cel")) || !at.contains(&Some("hz")) {
            return Err("Nie rozpoznano pliku: to nie jest GSI, SDR ani tabela z nagłówkiem (kolumny: st, seria, cel, hz, v, s, hi, hc, kod).".into());
        }
        for l in lines {
            let mut m = Map::new();
            let mut ok = true;
            for (k, f) in at.iter().zip(split(l)) {
                let Some(k) = k else { continue };
                if f.is_empty() {
                    continue;
                }
                let v = if matches!(*k, "st" | "seria" | "cel" | "kod") {
                    json!(f)
                } else if let Ok(n) = f.replace(',', ".").parse::<f64>() {
                    json!(n)
                } else {
                    ok = false;
                    continue;
                };
                m.insert((*k).into(), v);
            }
            if ok && m.contains_key("cel") {
                self.rows.push(Value::Object(m));
            } else {
                self.skipped += 1;
            }
        }
        Ok(())
    }
}

/// Słowo GSI: sześć znaków opisu, znak i 8 albo 16 znaków danych.
fn word(t: &str) -> Option<(&str, char, &str)> {
    let (head, rest) = (t.get(..6)?, t.get(6..)?);
    let sign = rest.chars().next().filter(|c| matches!(c, '+' | '-'))?;
    let data = &rest[1..];
    (matches!(data.len(), 8 | 16) && head.as_bytes()[..2].iter().all(u8::is_ascii_digit))
        .then_some((head, sign, data))
}
fn is_gsi(line: &str) -> bool {
    line.trim_start_matches('*')
        .split_whitespace()
        .next()
        .is_some_and(|t| word(t).is_some())
}

/// Liczba ze słowa GSI w metrach albo gradach; `None` przy jednostce, której program nie zna (stopy, tysięczne).
fn gsi_value(d: &str, unit: char, kind: u32) -> Option<f64> {
    let n: f64 = d.parse().ok()?;
    let angle = matches!(kind, 21 | 22);
    Some(match (angle, unit) {
        (true, '2') => n / 1e5,
        (true, '3') => n / 1e5 / 0.9,
        (true, '4') => {
            // DDDMMSSs: stopnie, minuty, sekundy i ich dziesiąte.
            let (deg, min, sec) = (
                (n / 1e5).floor(),
                (n / 1e3).floor() % 100.0,
                (n % 1e3) / 10.0,
            );
            (deg + min / 60.0 + sec / 3600.0) / 0.9
        }
        (false, '0') => n / 1e3,
        (false, '6') => n / 1e4,
        (false, '8') => n / 1e5,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn near(v: &Value, want: f64, eps: f64) {
        assert!(
            (v.as_f64().unwrap_or(f64::NAN) - want).abs() < eps,
            "{v} zamiast {want}"
        );
    }

    #[test]
    fn faces_give_mean_direction_zenith_collimation_and_index() {
        // Kolimacja 2c = 20 cc, błąd indeksu 15 cc.
        let r = reduce_json(&json!({ "odczyty": [
            { "st": "S1", "seria": 1, "hi": 1.5, "cel": "A", "hc": 1.6, "hz": 399.9995, "v": 95.0015, "s": 100.002 },
            { "cel": "A", "hz": 200.0015, "v": 305.0015, "s": 100.004 },
            { "cel": "B", "hc": 1.7, "hz": 250.0000, "v": 304.0000 },
        ]})).unwrap();
        let a = &r["stanowiska"][0]["cele"][0];
        near(&a["hz"], 0.0005, 1e-9);
        near(&a["z"], 95.0, 1e-9);
        near(&a["c2"], 20.0, 1e-6);
        near(&a["i"], 15.0, 1e-6);
        near(&a["s"], 100.003, 1e-9);
        near(&a["d"], 100.003 * (95.0f64 * 0.9).to_radians().sin(), 1e-9);
        near(
            &a["dh"],
            100.003 * (95.0f64 * 0.9).to_radians().cos() + 1.5 - 1.6,
            1e-9,
        );
        assert_eq!(a["polozenia"], "I+II");
        // Samo drugie położenie: odczyty sprowadzone do pierwszego.
        let b = &r["stanowiska"][0]["cele"][1];
        near(&b["hz"], 50.0, 1e-9);
        near(&b["z"], 96.0, 1e-9);
        assert_eq!(
            (b["polozenia"].as_str(), &b["c2"]),
            (Some("II"), &Value::Null)
        );
    }

    #[test]
    fn sets_with_a_turned_circle_are_joined() {
        // Druga seria z kołem przestawionym o 100 g; błędy +10 i −10 cc na dwóch celach.
        let r = reduce_json(&json!({ "odczyty": [
            { "st": "S", "seria": "1", "cel": "A", "hz": 10.0 }, { "cel": "B", "hz": 60.0 }, { "cel": "C", "hz": 390.0 },
            { "seria": "2", "cel": "A", "hz": 110.0010 }, { "cel": "B", "hz": 159.9990 }, { "cel": "C", "hz": 90.0 }, { "cel": "D", "hz": 200.0 },
        ]})).unwrap();
        let s = &r["stanowiska"][0];
        near(&s["cele"][0]["hz"], 10.0005, 1e-9);
        near(&s["cele"][1]["hz"], 59.9995, 1e-9);
        near(&s["cele"][2]["hz"], 390.0, 1e-9);
        near(&s["cele"][3]["hz"], 100.0, 1e-9);
        near(&s["cele"][0]["dhz"], 10.0, 1e-6);
        // Σvv = 4 · 5² = 100 cc², stopni swobody 6 − 3 − 1 = 2.
        near(&s["m_kier"], 50f64.sqrt(), 1e-6);
        let r = reduce_json(&json!({ "odczyty": [{ "st": "S", "seria": 1, "cel": "A", "hz": 1.0 }, { "seria": 2, "cel": "B", "hz": 1.0 }] })).unwrap();
        assert_eq!(r["stanowiska"][0]["bez_orientacji"], 1);
        assert_eq!(r["stanowiska"][0]["cele"][1]["hz"], Value::Null);
        assert!(
            reduce_json(&json!({ "odczyty": [{ "cel": "A", "hz": 1.0 }] }))
                .unwrap_err()
                .contains("stanowiska")
        );
    }

    #[test]
    fn gsi_8_and_16() {
        let g = "110001+000000S1 84..10+07500100 85..10+57884000 86..10+00102345 88..10+00001523\n\
                 110002+000000A1 21.322+17920860 22.322+09523450 31..00+00123456 87..10+00001600\n\
                 110003+000000A1 21.322+37920900 22.322+30476570 31..00+00123458 87..10+00001600\n";
        let r = read_json(g).unwrap();
        assert_eq!(r["format"], "Leica GSI");
        let o = &r["odczyty"][0];
        assert_eq!(
            (o["st"].as_str(), o["cel"].as_str()),
            (Some("S1"), Some("A1"))
        );
        near(&o["hz"], 179.2086, 1e-9);
        near(&o["v"], 95.2345, 1e-9);
        near(&o["s"], 123.456, 1e-9);
        near(&o["hi"], 1.523, 1e-9);
        near(&o["hc"], 1.6, 1e-9);
        near(&r["punkty"][0]["y"], 7500.1, 1e-9);
        let m = reduce_json(&r).unwrap();
        near(&m["stanowiska"][0]["cele"][0]["c2"], 4.0, 1e-6);
        // GSI-16, stopnie z minutami i 0,1 mm.
        let g = "*110001+0000000000000012 21.324+0000000008253200 22.323+0000000009000000 31..06+0000000001234567 71....+000000000000slup\n";
        let r = read_json(g).unwrap();
        near(
            &r["odczyty"][0]["hz"],
            (82.0 + 53.0 / 60.0 + 20.0 / 3600.0) / 0.9,
            1e-9,
        );
        near(&r["odczyty"][0]["v"], 100.0, 1e-9);
        near(&r["odczyty"][0]["s"], 123.4567, 1e-9);
        assert_eq!(r["odczyty"][0]["kod"], "slup");
    }

    #[test]
    fn sdr33_records() {
        let f = |v: &str| format!("{v:<16}");
        let s = [
            "00NMSDR33 V04-04.02     26-Dec-26 10:00 113111".to_string(),
            "10NMROBOTA          121111".to_string(),
            format!(
                "02TP{}{}{}{}{}",
                f("S1"),
                f("5788400.000"),
                f("7500100.000"),
                f("102.345"),
                f("1.500")
            ),
            format!("03NM{}", f("1.600")),
            format!(
                "09F1{}{}{}{}{}{}",
                f("S1"),
                f("A"),
                f("100.000"),
                f("90.0000"),
                f("45.0000"),
                f("oś")
            ),
            format!(
                "09F2{}{}{}{}{}",
                f("S1"),
                f("A"),
                f("100.002"),
                f("270.0000"),
                f("225.0018")
            ),
            format!(
                "09F1{}{}{}{}{}",
                f("S1"),
                f("A"),
                f("100.000"),
                f("90.0000"),
                f("135.0000")
            ),
            "99XX".to_string(),
        ]
        .join("\r\n");
        let r = read_json(&s).unwrap();
        assert_eq!(
            (r["format"].as_str(), r["pominiete"].as_u64()),
            (Some("Sokkia SDR"), Some(1))
        );
        near(&r["odczyty"][0]["hz"], 50.0, 1e-9);
        assert_eq!(r["odczyty"][0]["kod"], "oś");
        near(&r["odczyty"][1]["v"], 300.0, 1e-9);
        // Powrót na pierwszy cel w pierwszym położeniu zaczyna drugą serię.
        assert_eq!(r["odczyty"][2]["seria"], "2");
        let m = reduce_json(&r).unwrap();
        near(&m["stanowiska"][0]["cele"][0]["c2"], 20.0, 1e-6);
        near(&m["stanowiska"][0]["cele"][0]["hz"], 50.001, 1e-9);
    }

    #[test]
    fn table_with_header_and_unknown_text() {
        let r = read_json(
            "Stanowisko;Seria;Cel;Hz [g];V [g];Odl. [m];hc\nS1;1;A;10,5;100;25,003;1,6\n;;B;x;;\n",
        )
        .unwrap();
        assert_eq!(r["pominiete"], 1);
        near(&r["odczyty"][0]["s"], 25.003, 1e-9);
        assert!(read_json("ala ma kota\n1 2 3")
            .unwrap_err()
            .contains("nagłówkiem"));
        assert!(read_json("  \n").is_err());
    }
}
