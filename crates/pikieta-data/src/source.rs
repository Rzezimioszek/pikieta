//! Źródło obiektów jednej klasy: wspólne pytania bez względu na format.

use std::cmp::Ordering;
use std::collections::HashMap;
use std::sync::OnceLock;

use crate::model::{compare, Ctl, Field, Part, Row, Value};
use crate::table::Changes;

/// Obiekty jednej klasy w układzie pliku. Numery `0..len` są stałe, dopóki źródło jest otwarte;
/// identyfikator (`id`) jest stały także między otwarciami.
pub trait Source: Send {
    fn len(&self) -> usize;
    fn is_empty(&self) -> bool {
        self.len() == 0
    }
    fn id(&self, i: usize) -> String;
    fn find(&self, id: &str) -> Option<usize>;
    fn row(&self, i: usize) -> Result<Row, String>;
    /// Wiersz do rysowania: geometria z dokładnością `tol` (jednostki pliku).
    fn sketch(&self, i: usize, tol: f64) -> Result<Row, String> {
        let mut r = self.row(i)?;
        r.geom = r.geom.map(|g| g.thinned(tol));
        Ok(r)
    }
    /// Liczba wierzchołków wszystkich obiektów, choćby przybliżona.
    fn vertices(&self) -> usize {
        0
    }
    /// Prostokąt obiektu; `None`, gdy nie ma geometrii.
    fn bbox(&self, i: usize) -> Option<[f64; 4]>;
    /// Wszystkie wiersze po kolei. Bez `geom` geometria może być pusta.
    fn each(
        &self,
        geom: bool,
        f: &mut dyn FnMut(usize, &Row) -> Result<(), String>,
    ) -> Result<(), String>;
    /// Numery wierszy pasujących do szukanego tekstu, posortowane według pola.
    fn query(&self, q: &Query, ctl: &Ctl) -> Result<Vec<u32>, String> {
        let mut out: Vec<(u32, Value)> = Vec::new();
        let n = self.len();
        self.each(false, &mut |i, r| {
            ctl.tick(i, n, "Szukanie")?;
            if matches(&r.values, &q.search) {
                let key = q.sort.map_or(Value::Null, |k| r.values[k].clone());
                out.push((i as u32, key));
            }
            Ok(())
        })?;
        if q.sort.is_some() {
            out.sort_by(|a, b| order(&a.1, &b.1, q.desc).then(a.0.cmp(&b.0)));
        }
        Ok(out.into_iter().map(|(i, _)| i).collect())
    }
    /// Dodaje na końcu pole bez wartości; w pliku powstaje dopiero przy zapisie.
    fn add_field(&mut self, field: &Field);
    /// Czy nazwę zajmuje kolumna, która nie jest polem (klucz, geometria).
    fn taken(&self, _name: &str) -> bool {
        false
    }
    /// Usuwa ostatnie pole, którego jeszcze nie ma w pliku; `false`, gdy już tam jest.
    fn drop_field(&mut self) -> bool;
    /// Czy zmiany da się zapisać w pliku źródłowym.
    fn can_save(&self) -> bool {
        false
    }
    fn save(&mut self, _changes: &Changes, _ctl: &Ctl) -> Result<(), String> {
        Err("Tego formatu nie da się zmienić w miejscu.".into())
    }
}

#[derive(Debug, Clone, Default)]
pub struct Query {
    /// Szukany tekst małymi literami; pusty: wszystkie wiersze.
    pub search: String,
    /// Numer pola do sortowania.
    pub sort: Option<usize>,
    pub desc: bool,
}

/// Czy któraś wartość zawiera szukany tekst (małe litery).
pub fn matches(values: &[Value], search: &str) -> bool {
    search.is_empty()
        || values
            .iter()
            .any(|v| !matches!(v, Value::Null) && v.show().to_lowercase().contains(search))
}

/// Kolejność sortowania; brak wartości jest na końcu także przy odwrotnej.
pub fn order(a: &Value, b: &Value, desc: bool) -> Ordering {
    let o = compare(a, b);
    if desc && !matches!(a, Value::Null) && !matches!(b, Value::Null) {
        o.reverse()
    } else {
        o
    }
}

/// Skrót FNV-1a: ten sam na każdym komputerze i w każdej wersji programu.
struct Fnv(u64);
impl Fnv {
    fn write(&mut self, bytes: &[u8]) {
        for b in bytes {
            self.0 = (self.0 ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3);
        }
    }
}

/// Skrót treści wiersza: identyfikator dla formatów, które go nie mają.
pub fn fingerprint(row: &Row) -> u64 {
    let mut h = Fnv(0xcbf2_9ce4_8422_2325);
    for v in &row.values {
        match v {
            Value::Null => h.write(&[0]),
            Value::Int(x) => h.write(&x.to_le_bytes()),
            Value::Real(x) => h.write(&x.to_bits().to_le_bytes()),
            Value::Text(s) => h.write(s.as_bytes()),
            Value::Bool(b) => h.write(&[1, u8::from(*b)]),
            Value::Blob(b) => h.write(b),
        }
        h.write(&[0xff]);
    }
    if let Some(g) = &row.geom {
        for p in &g.parts {
            h.write(&[match p {
                Part::Point(_) => 1,
                Part::Line(_) => 2,
                Part::Polygon(_) => 3,
            }]);
        }
        g.each(&mut |p| {
            for c in p {
                // Każdy brak wysokości ma ten sam zapis.
                let bits = if c.is_nan() { u64::MAX } else { c.to_bits() };
                h.write(&bits.to_le_bytes());
            }
        });
    }
    h.0
}

/// Wiersze w pamięci (formaty czytane w całości).
pub struct Memory {
    rows: Vec<Row>,
    /// Skrót treści i numer kolejny wśród wierszy o tej samej treści.
    ids: OnceLock<Vec<(u64, u32)>>,
    lookup: OnceLock<HashMap<(u64, u32), usize>>,
    /// Pola dodane po otwarciu.
    extra: usize,
}

impl Memory {
    pub fn new(rows: Vec<Row>) -> Self {
        Memory {
            rows,
            ids: OnceLock::new(),
            lookup: OnceLock::new(),
            extra: 0,
        }
    }

    fn ids(&self) -> &[(u64, u32)] {
        self.ids.get_or_init(|| {
            let mut seen: HashMap<u64, u32> = HashMap::new();
            self.rows
                .iter()
                .map(|r| {
                    let h = fingerprint(r);
                    let n = seen.entry(h).or_insert(0);
                    *n += 1;
                    (h, *n - 1)
                })
                .collect()
        })
    }
}

impl Source for Memory {
    fn len(&self) -> usize {
        self.rows.len()
    }
    fn id(&self, i: usize) -> String {
        let (h, n) = self.ids()[i];
        if n == 0 {
            format!("t{h:016x}")
        } else {
            format!("t{h:016x}.{n}")
        }
    }
    fn find(&self, id: &str) -> Option<usize> {
        let id = id.strip_prefix('t')?;
        let (h, n) = id.split_once('.').unwrap_or((id, "0"));
        let key = (u64::from_str_radix(h, 16).ok()?, n.parse().ok()?);
        self.lookup
            .get_or_init(|| {
                self.ids()
                    .iter()
                    .enumerate()
                    .map(|(i, k)| (*k, i))
                    .collect()
            })
            .get(&key)
            .copied()
    }
    fn row(&self, i: usize) -> Result<Row, String> {
        self.rows
            .get(i)
            .cloned()
            .ok_or_else(|| "nie ma takiego obiektu".into())
    }
    fn sketch(&self, i: usize, tol: f64) -> Result<Row, String> {
        // Bez kopiowania pełnej geometrii, która bywa sto razy większa od rysowanej.
        let r = self.rows.get(i).ok_or("nie ma takiego obiektu")?;
        Ok(Row {
            geom: r.geom.as_ref().map(|g| g.thinned(tol)),
            values: r.values.clone(),
        })
    }
    fn vertices(&self) -> usize {
        self.rows
            .iter()
            .filter_map(|r| r.geom.as_ref())
            .map(crate::model::Geom::vertices)
            .sum()
    }
    fn add_field(&mut self, _field: &Field) {
        // Identyfikator jest skrótem treści z pliku, więc musi powstać przed zmianą wierszy.
        self.ids();
        self.rows
            .iter_mut()
            .for_each(|r| r.values.push(Value::Null));
        self.extra += 1;
    }
    fn drop_field(&mut self) -> bool {
        let own = self.extra > 0;
        if own {
            self.extra -= 1;
            self.rows.iter_mut().for_each(|r| drop(r.values.pop()));
        }
        own
    }
    fn bbox(&self, i: usize) -> Option<[f64; 4]> {
        self.rows.get(i)?.geom.as_ref()?.bbox()
    }
    fn each(
        &self,
        _geom: bool,
        f: &mut dyn FnMut(usize, &Row) -> Result<(), String>,
    ) -> Result<(), String> {
        self.rows.iter().enumerate().try_for_each(|(i, r)| f(i, r))
    }
}

/// Klasa obiektów: warstwa pliku, tabela, folder KML albo warstwa rysunku.
pub struct Class {
    pub name: String,
    pub fields: Vec<Field>,
    pub source: Box<dyn Source>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Geom;

    #[test]
    fn content_ids_are_stable_and_unique() {
        let row = |n: i64| Row {
            geom: Some(Geom::single(Part::Point([1.0, 2.0, f64::NAN]))),
            values: vec![Value::Int(n), Value::Text("ą".into())],
        };
        let mut m = Memory::new(vec![row(1), row(2), row(1)]);
        // Identyfikatory trafiają do zapisanych projektów, więc skrót nie może się zmienić.
        assert_eq!(m.id(0), "tc276b4a6475287af");
        assert_eq!(m.id(2), format!("{}.1", m.id(0)));
        for i in 0..3 {
            assert_eq!(m.find(&m.id(i)), Some(i));
        }
        let before = m.id(1);
        m.add_field(&Field {
            name: "nowe".into(),
            kind: crate::model::Kind::Text,
        });
        assert_eq!((m.id(1), m.row(1).unwrap().values.len()), (before, 3));
        assert!(m.drop_field() && !m.drop_field());
        // Ten sam obiekt w innym miejscu pliku ma ten sam identyfikator.
        assert_eq!(Memory::new(vec![row(2), row(1)]).find(&m.id(0)), Some(1));
        assert_eq!(m.find("t0"), None);
    }
}
