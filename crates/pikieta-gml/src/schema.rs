//! Kontrola według opisu standardu baz danych z 2021 r. (EGiB, GESUT, BDOT500).
//!
//! Opis przychodzi z zewnątrz jako JSON (`app/src/lib/gml2021/standard.json`, powstaje ze schematów GUGiK),
//! więc program nie nosi go, gdy moduł jest wyłączony. Wynik jest pogrupowany: plik z ośrodka potrafi mieć
//! ten sam błąd w stu tysiącach obiektów.

use std::collections::{BTreeMap, HashMap};

use serde_json::{json, Value};

use crate::links::Ids;
use crate::xml::{local, Element};
use crate::GmlDocument;

/// Numerów obiektów w jednej grupie; liczba wszystkich jest podana osobno.
const LISTED: usize = 1000;
/// Elementy dziedziczone z GML, dozwolone przed polami standardu.
pub(crate) const INHERITED: [&str; 7] = [
    "metaDataProperty",
    "description",
    "descriptionReference",
    "identifier",
    "name",
    "boundedBy",
    "location",
];

struct Field<'a> {
    name: &'a str,
    kind: &'a str,
    least: usize,
    /// Zero: bez ograniczeń.
    most: usize,
}
struct Base<'a> {
    namespace: &'a str,
    classes: HashMap<&'a str, Vec<Field<'a>>>,
    /// Klasa i klasa nadrzędna.
    parents: HashMap<&'a str, &'a str>,
    hidden: Vec<&'a str>,
    lists: &'a Value,
}

impl<'a> Base<'a> {
    fn new(v: &'a Value) -> Option<Self> {
        let all = v["classes"].as_object()?;
        let parent = |n: &str| all.get(n).and_then(|c| c["base"].as_str());
        let mut classes = HashMap::new();
        for name in all.keys() {
            // Pola klas nadrzędnych stoją w pliku przed własnymi.
            let mut line = vec![name.as_str()];
            while let Some(p) = parent(line[line.len() - 1]).filter(|_| line.len() < 10) {
                line.push(p);
            }
            let mut fields = Vec::new();
            for n in line.iter().rev() {
                for f in all.get(*n)?["fields"].as_array()? {
                    fields.push(Field {
                        name: f[0].as_str()?,
                        kind: f[1].as_str()?,
                        least: f[2].as_u64()? as usize,
                        most: f[3].as_u64()? as usize,
                    });
                }
            }
            classes.insert(name.as_str(), fields);
        }
        Some(Self {
            namespace: v["namespace"].as_str()?,
            classes,
            parents: all
                .keys()
                .filter_map(|n| Some((n.as_str(), parent(n)?)))
                .collect(),
            hidden: all
                .iter()
                .filter(|(_, c)| c["abstract"] == true)
                .map(|(n, _)| n.as_str())
                .collect(),
            lists: &v["lists"],
        })
    }

    fn is_a(&self, class: &str, wanted: &str) -> bool {
        let mut c = class;
        loop {
            if c == wanted {
                return true;
            }
            match self.parents.get(c) {
                Some(p) => c = p,
                None => return false,
            }
        }
    }
}

/// Grupa: klasa, pole, rodzaj błędu i wartość.
type Key = (String, String, &'static str, String);
#[derive(Default)]
struct Found(BTreeMap<Key, (usize, Vec<usize>)>);
impl Found {
    fn add(&mut self, i: usize, class: &str, field: &str, kind: &'static str, value: &str) {
        let short: String = value.chars().take(60).collect();
        let g = self
            .0
            .entry((class.into(), field.into(), kind, short))
            .or_default();
        // Ten sam błąd w kilku powtórzeniach pola to nadal jeden obiekt.
        if g.1.last() == Some(&i) {
            return;
        }
        g.0 += 1;
        if g.1.len() < LISTED {
            g.1.push(i);
        }
    }
}

fn digits(s: &str, n: usize) -> bool {
    s.len() == n && s.bytes().all(|b| b.is_ascii_digit())
}
fn within(s: &str, max: u32) -> bool {
    s.parse::<u32>().is_ok_and(|v| v <= max)
}
fn zone(s: &str) -> bool {
    if s.is_empty() || s == "Z" {
        return true;
    }
    s.strip_prefix(['+', '-'])
        .and_then(|t| t.split_once(':'))
        .is_some_and(|(h, m)| digits(h, 2) && digits(m, 2) && within(h, 14) && within(m, 59))
}
/// Data `RRRR-MM-DD`; reszta to strefa.
fn date(s: &str) -> bool {
    let Some((day, rest)) = s.split_at_checked(10) else {
        return false;
    };
    let p: Vec<&str> = day.split('-').collect();
    let [y, m, d] = p[..] else { return false };
    if !(digits(y, 4) && digits(m, 2) && digits(d, 2) && zone(rest)) {
        return false;
    }
    let (y, m, d): (u32, u32, u32) = match (y.parse(), m.parse(), d.parse()) {
        (Ok(y), Ok(m), Ok(d)) => (y, m, d),
        _ => return false,
    };
    let last = match m {
        4 | 6 | 9 | 11 => 30,
        2 if y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) => 29,
        2 => 28,
        1..=12 => 31,
        _ => return false,
    };
    (1..=last).contains(&d)
}
fn date_time(s: &str) -> bool {
    let Some((day, time)) = s.split_once('T') else {
        return false;
    };
    let Some((clock, rest)) = time.split_at_checked(8) else {
        return false;
    };
    let p: Vec<&str> = clock.split(':').collect();
    let [h, m, sec] = p[..] else { return false };
    let rest = rest
        .strip_prefix('.')
        .map_or(rest, |f| f.trim_start_matches(|c: char| c.is_ascii_digit()));
    day.len() == 10
        && date(day)
        && [h, m, sec].iter().all(|x| digits(x, 2))
        && within(h, 24)
        && within(m, 59)
        && within(sec, 59)
        && zone(rest)
}
fn uuid(s: &str) -> bool {
    let p: Vec<&str> = s.split('-').collect();
    p.iter().map(|x| x.len()).eq([8, 4, 4, 4, 12])
        && p.iter()
            .all(|x| x.bytes().all(|b| b.is_ascii_alphanumeric()))
}
/// Przestrzeń nazw: `PL.PZGiK.1234.EGIB`.
fn namespace(s: &str) -> bool {
    let p: Vec<&str> = s.split('.').collect();
    let [pl, set, number, kind] = p[..] else {
        return false;
    };
    pl == "PL"
        && (1..=6).contains(&set.len())
        && set.bytes().all(|b| b.is_ascii_alphabetic())
        && (1..=6).contains(&number.len())
        && number.bytes().all(|b| b.is_ascii_digit())
        && (1..=8).contains(&kind.len())
        && kind.bytes().all(|b| b.is_ascii_alphanumeric())
}
fn number(s: &str) -> bool {
    // Rust przyjmuje też zapisy, których XML Schema nie zna (`inf`).
    s.parse::<f64>().is_ok() && !s.contains(['n', 'N'])
}

fn geometry(kind: &str, element: &str) -> bool {
    match kind {
        "P" => element == "Point",
        "L" => matches!(
            element,
            "Curve" | "LineString" | "CompositeCurve" | "OrientableCurve"
        ),
        "A" => matches!(
            element,
            "Surface" | "Polygon" | "CompositeSurface" | "OrientableSurface" | "PolyhedralSurface"
        ),
        "MA" => element == "MultiSurface",
        "ML" => element == "MultiCurve",
        _ => true,
    }
}

struct Check<'a> {
    base: &'a Base<'a>,
    doc: &'a GmlDocument,
    ids: &'a Ids<'a>,
}

impl Check<'_> {
    /// Sprawdza element klasy `class`; `at`: ścieżka pola nadrzędnego (obiekt w środku obiektu).
    fn object(&self, i: usize, top: &str, class: &str, at: &str, e: &Element, out: &mut Found) {
        let Some(fields) = self.base.classes.get(class) else {
            return;
        };
        let mut seen = vec![0usize; fields.len()];
        let mut last = 0;
        let mut mixed = false;
        for c in e.elements() {
            let name = c.local_name();
            let path = if at.is_empty() {
                name.to_string()
            } else {
                format!("{at}.{name}")
            };
            let Some(k) = fields.iter().position(|f| f.name == name) else {
                if !INHERITED.contains(&name) {
                    out.add(i, top, &path, "unknown", "");
                }
                continue;
            };
            seen[k] += 1;
            if k < last && !mixed {
                mixed = true;
                out.add(i, top, &path, "order", "");
            }
            last = last.max(k);
            self.value(i, top, &path, &fields[k], c, out);
        }
        for (f, n) in fields.iter().zip(&seen) {
            let path = if at.is_empty() {
                f.name.to_string()
            } else {
                format!("{at}.{}", f.name)
            };
            if *n == 0 && f.least > 0 {
                out.add(i, top, &path, "missing", "");
            } else if *n < f.least {
                out.add(i, top, &path, "few", &f.least.to_string());
            } else if f.most > 0 && *n > f.most {
                out.add(i, top, &path, "many", &f.most.to_string());
            }
        }
    }

    fn value(&self, i: usize, top: &str, path: &str, f: &Field, e: &Element, out: &mut Found) {
        let (kind, of) = f.kind.split_once(':').unwrap_or((f.kind, ""));
        match kind {
            "x" => {}
            "g" => match e.elements().next() {
                Some(g) if geometry(of, g.local_name()) => {}
                Some(g) => out.add(i, top, path, "geometry", g.local_name()),
                None => out.add(i, top, path, "empty", ""),
            },
            "o" | "r" => {
                if let Some(inner) = e.elements().next() {
                    if self.base.hidden.contains(&inner.local_name()) {
                        // Starsza wersja standardu: odwołanie do podmiotu w elemencie klasy nadrzędnej.
                        out.add(i, top, path, "old", inner.local_name());
                    } else if self.base.is_a(inner.local_name(), of) {
                        self.object(i, top, inner.local_name(), path, inner, out);
                    } else {
                        out.add(i, top, path, "class", inner.local_name());
                    }
                } else if kind == "o" {
                    out.add(i, top, path, "empty", "");
                } else {
                    match e.attr_local("href") {
                        None => out.add(i, top, path, "empty", ""),
                        Some(h) => match self.ids.find(&h) {
                            // Obiekt spoza pliku: bez wartości, bo każde odwołanie jest inne.
                            None => out.add(i, top, path, "ref", ""),
                            Some(t) => {
                                let class = &self.doc.features[t].class;
                                if !self.base.is_a(class, of) {
                                    out.add(i, top, path, "class", class);
                                }
                            }
                        },
                    }
                }
            }
            _ => {
                let text = e.text();
                let t = text.trim();
                if t.is_empty() {
                    return out.add(i, top, path, "empty", "");
                }
                let good = match kind {
                    "l" => self.base.lists[of].get(t).is_some(),
                    "i" => t
                        .strip_prefix(['+', '-'])
                        .unwrap_or(t)
                        .bytes()
                        .all(|b| b.is_ascii_digit()),
                    "d" | "m" => number(t),
                    "b" => matches!(t, "true" | "false" | "0" | "1"),
                    "t" => date_time(t),
                    "D" => date(t),
                    "uuid" => uuid(t),
                    "ns" => namespace(t),
                    _ => true,
                };
                if !good {
                    let kind = if kind == "l" { "list" } else { "type" };
                    // Identyfikatory są różne w każdym obiekcie, więc grupuje je samo pole.
                    out.add(i, top, path, kind, if f.kind == "uuid" { "" } else { t });
                }
            }
        }
    }
}

impl GmlDocument {
    /// Zgodność z opisem standardu: `bases` (sprawdzonych obiektów w każdej bazie), `found`
    /// {c: klasa, f: pole, k: rodzaj, v: wartość, n: liczba obiektów, list: numery} i `archived`.
    pub fn conform(&self, standard: &Value) -> Result<Value, String> {
        let all = standard.as_object().ok_or("Brak opisu standardu.")?;
        let bases: Vec<(&String, Base)> = all
            .iter()
            .map(|(n, v)| Some((n, Base::new(v)?)))
            .collect::<Option<_>>()
            .ok_or("Nieczytelny opis standardu.")?;
        // Przedrostki z korzenia: ta sama nazwa klasy (`PrezentacjaGraficzna`) jest w każdej bazie.
        let mut prefixes: HashMap<&str, usize> = HashMap::new();
        if let Some(root) = self.doc.root() {
            for a in &root.attrs {
                let uri = crate::xml::unescape(&a.raw);
                if let Some(k) = bases.iter().position(|(_, b)| b.namespace == uri) {
                    if &*a.name == "xmlns" {
                        prefixes.insert("", k);
                    } else if a.name.starts_with("xmlns:") {
                        prefixes.insert(local(&a.name), k);
                    }
                }
            }
        }
        let ids = Ids::new(self);
        let mut found = Found::default();
        let mut counts = vec![0usize; bases.len()];
        let mut archived = 0;
        for (i, f) in self.features.iter().enumerate() {
            let Some(e) = self.element(i).filter(|_| !self.is_deleted(i)) else {
                continue;
            };
            let Some(k) = prefixes.get(e.prefix()).copied().or_else(|| {
                // Przestrzeń nazw zapisana przy samym obiekcie.
                let own = e.attrs.iter().find(|a| {
                    (e.prefix().is_empty() && &*a.name == "xmlns")
                        || (a.name.starts_with("xmlns:") && local(&a.name) == e.prefix())
                })?;
                bases.iter().position(|(_, b)| b.namespace == own.raw)
            }) else {
                continue;
            };
            if Self::archived(e) {
                archived += 1;
                continue;
            }
            counts[k] += 1;
            let base = &bases[k].1;
            if !base.classes.contains_key(f.class.as_str())
                || base.hidden.contains(&f.class.as_str())
            {
                found.add(i, &f.class, "", "noclass", "");
                continue;
            }
            let check = Check {
                base,
                doc: self,
                ids: &ids,
            };
            check.object(i, &f.class, &f.class, "", e, &mut found);
        }
        let mut rows: Vec<_> = found.0.into_iter().collect();
        rows.sort_by_key(|r| std::cmp::Reverse(r.1 .0));
        Ok(json!({
            "bases": bases.iter().zip(&counts).map(|((n, _), c)| json!([n, c])).collect::<Vec<_>>(),
            "archived": archived,
            "found": rows.into_iter().map(|((c, f, k, v), (n, list))| json!({ "c": c, "f": f, "k": k, "v": v, "n": n, "list": list })).collect::<Vec<_>>(),
        }))
    }
}
