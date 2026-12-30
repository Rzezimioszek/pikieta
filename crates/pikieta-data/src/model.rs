//! Wspólny model warstwy: typy pól, wartości, geometria i wiersz.
//!
//! Współrzędne są zawsze w kolejności wschód (długość), północ (szerokość), wysokość.

use std::cmp::Ordering;

pub use pikieta_formats::compare_text;
use pikieta_formats::model as flat;

/// Wierzchołek: wschód, północ, wysokość (`NaN`, gdy jej nie ma).
pub type P = [f64; 3];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Int,
    Real,
    Text,
    Bool,
    Date,
    DateTime,
    /// Tekst JSON (listy, obiekty zagnieżdżone).
    Json,
    /// Dane binarne: przechowywane i zapisywane, ale nie do edycji w tabeli.
    Blob,
}

impl Kind {
    pub fn code(self) -> &'static str {
        match self {
            Kind::Int => "int",
            Kind::Real => "real",
            Kind::Text => "text",
            Kind::Bool => "bool",
            Kind::Date => "date",
            Kind::DateTime => "datetime",
            Kind::Json => "json",
            Kind::Blob => "blob",
        }
    }

    pub fn from_code(code: &str) -> Option<Self> {
        use Kind::*;
        [Int, Real, Text, Bool, Date, DateTime, Json, Blob]
            .into_iter()
            .find(|k| k.code() == code)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Field {
    pub name: String,
    pub kind: Kind,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub enum Value {
    #[default]
    Null,
    Int(i64),
    Real(f64),
    /// Tekst, data, czas i JSON: rodzaj podaje pole.
    Text(String),
    Bool(bool),
    Blob(Vec<u8>),
}

impl Value {
    /// Zapis do tabeli; brak wartości to pusty tekst.
    pub fn show(&self) -> String {
        match self {
            Value::Null => String::new(),
            Value::Int(v) => v.to_string(),
            Value::Real(v) => v.to_string(),
            Value::Text(s) => s.clone(),
            Value::Bool(b) => if *b { "tak" } else { "nie" }.into(),
            Value::Blob(b) => format!("dane binarne ({} B)", b.len()),
        }
    }

    pub fn is_empty(&self) -> bool {
        matches!(self, Value::Null) || matches!(self, Value::Text(s) if s.is_empty())
    }
}

fn date_ok(s: &str) -> bool {
    let b = s.as_bytes();
    let n = |r: std::ops::Range<usize>| s.get(r).and_then(|x| x.parse::<u32>().ok());
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    let (Some(y), Some(m), Some(d)) = (n(0..4), n(5..7), n(8..10)) else {
        return false;
    };
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let days = match m {
        2 => 28 + u32::from(leap),
        4 | 6 | 9 | 11 => 30,
        1..=12 => 31,
        _ => return false,
    };
    (1..=days).contains(&d)
}

/// Wartość pola z tekstu wpisanego w tabeli. Pusty tekst to brak wartości. Tekst niezgodny z typem
/// pola jest błędem, żeby zapis do pliku nie zmienił typu po cichu.
pub fn parse_value(text: &str, field: &Field) -> Result<Value, String> {
    let t = text.trim();
    let bad = |what: &str| Err(format!("Pole {} przyjmuje {what}.", field.name));
    if text.is_empty() || (t.is_empty() && field.kind != Kind::Text) {
        return Ok(Value::Null);
    }
    match field.kind {
        Kind::Int => match t.parse() {
            Ok(v) => Ok(Value::Int(v)),
            Err(_) => bad("liczby całkowite"),
        },
        Kind::Real => match t.replace(',', ".").parse::<f64>() {
            Ok(v) if v.is_finite() => Ok(Value::Real(v)),
            _ => bad("liczby"),
        },
        Kind::Bool => match t.to_lowercase().as_str() {
            "tak" | "true" | "1" | "t" => Ok(Value::Bool(true)),
            "nie" | "false" | "0" | "n" => Ok(Value::Bool(false)),
            _ => bad("wartości „tak” albo „nie”"),
        },
        Kind::Date if !date_ok(t) => bad("daty w postaci RRRR-MM-DD"),
        Kind::DateTime
            if !t.get(..10).is_some_and(date_ok)
                || !matches!(t.as_bytes().get(10), Some(b'T' | b' ')) =>
        {
            bad("czas w postaci RRRR-MM-DDTGG:MM:SS")
        }
        Kind::Date | Kind::DateTime => Ok(Value::Text(t.into())),
        Kind::Json if serde_json::from_str::<serde_json::Value>(t).is_err() => {
            bad("poprawny zapis JSON")
        }
        Kind::Json | Kind::Text => Ok(Value::Text(text.into())),
        Kind::Blob => Err(format!(
            "Pole {} zawiera dane binarne i nie da się go zmienić w tabeli.",
            field.name
        )),
    }
}

/// Kolejność wartości: brak wartości na końcu, liczby według wielkości, reszta jak tekst.
pub fn compare(a: &Value, b: &Value) -> Ordering {
    use Value::*;
    match (a, b) {
        (Null, Null) => Ordering::Equal,
        (Null, _) => Ordering::Greater,
        (_, Null) => Ordering::Less,
        (Int(x), Int(y)) => x.cmp(y),
        (Int(x), Real(y)) => (*x as f64).total_cmp(y),
        (Real(x), Int(y)) => x.total_cmp(&(*y as f64)),
        (Real(x), Real(y)) => x.total_cmp(y),
        (Int(_) | Real(_), _) => Ordering::Less,
        (_, Int(_) | Real(_)) => Ordering::Greater,
        _ => compare_text(&a.show(), &b.show()),
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Part {
    Point(P),
    Line(Vec<P>),
    /// Pierścienie domknięte (ostatni wierzchołek powtarza pierwszy): zewnętrzny i otwory.
    Polygon(Vec<Vec<P>>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Geom {
    pub parts: Vec<Part>,
    /// Zapisana w źródle jako wieloczęściowa, nawet gdy ma jedną część.
    pub multi: bool,
}

/// Ten sam wierzchołek. Sama zgodność położenia nie wystarcza: ściana pionowa zaczyna się i kończy nad tym
/// samym punktem.
pub fn same(a: &P, b: &P) -> bool {
    a[..2] == b[..2] && (a[2] == b[2] || a[2].is_nan() || b[2].is_nan())
}

/// Domyka pierścień.
pub fn close(mut ring: Vec<P>) -> Vec<P> {
    if ring.len() > 1 && !same(&ring[0], &ring[ring.len() - 1]) {
        ring.push(ring[0]);
    }
    ring
}

/// Mniej wierzchołków: nie bliżej siebie niż `tol` i bez leżących prawie na prostej; końce zostają.
/// Położenie zachowanych się nie zmienia.
fn thin(l: &[P], tol: f64) -> Vec<P> {
    let far = |a: &P, b: &P| (a[0] - b[0]).hypot(a[1] - b[1]) >= tol;
    let Some((last, rest)) = l.split_last() else {
        return Vec::new();
    };
    let mut out: Vec<P> = Vec::new();
    for p in rest {
        if out.last().is_none_or(|q| far(p, q)) {
            out.push(*p);
        }
    }
    out.push(*last);
    straighten(&out, tol * 0.6)
}

/// Uproszczenie Douglasa-Peuckera.
fn straighten(l: &[P], tol: f64) -> Vec<P> {
    if l.len() < 3 {
        return l.to_vec();
    }
    let mut keep = vec![false; l.len()];
    (keep[0], keep[l.len() - 1]) = (true, true);
    let mut todo = vec![(0, l.len() - 1)];
    while let Some((i, j)) = todo.pop() {
        let (a, d) = (l[i], [l[j][0] - l[i][0], l[j][1] - l[i][1]]);
        let len2 = d[0] * d[0] + d[1] * d[1];
        let (mut at, mut max) = (i, tol * tol);
        for (k, p) in l.iter().enumerate().take(j).skip(i + 1) {
            let (x, y) = (p[0] - a[0], p[1] - a[1]);
            let t = if len2 > 0.0 {
                ((x * d[0] + y * d[1]) / len2).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let far = (x - t * d[0]).powi(2) + (y - t * d[1]).powi(2);
            if far > max {
                (at, max) = (k, far);
            }
        }
        if at > i {
            keep[at] = true;
            todo.extend([(i, at), (at, j)]);
        }
    }
    l.iter()
        .zip(keep)
        .filter_map(|(p, k)| k.then_some(*p))
        .collect()
}

/// Pierścień do rysowania; mniejszy niż `tol` znika (`None`), a zbyt ubogi zastępuje jego prostokąt.
fn thin_ring(r: &[P], tol: f64) -> Option<Vec<P>> {
    if r.len() <= 5 {
        return Some(r.to_vec());
    }
    let mut b = EMPTY;
    for p in r {
        grow(&mut b, [p[0], p[1], p[0], p[1]]);
    }
    if (b[2] - b[0]).max(b[3] - b[1]) < tol {
        return None;
    }
    let out = thin(r, tol);
    if out.len() >= 4 {
        return Some(out);
    }
    let at = |x: f64, y: f64| [x, y, r[0][2]];
    Some(vec![
        at(b[0], b[1]),
        at(b[2], b[1]),
        at(b[2], b[3]),
        at(b[0], b[3]),
        at(b[0], b[1]),
    ])
}

impl Geom {
    /// Kopia do rysowania z dokładnością `tol`: bez zbyt gęstych wierzchołków oraz bez otworów i wysp mniejszych
    /// niż `tol`. Największa część zostaje zawsze.
    pub fn thinned(&self, tol: f64) -> Geom {
        let mut parts = Vec::with_capacity(self.parts.len());
        for p in &self.parts {
            match p {
                Part::Point(q) => parts.push(Part::Point(*q)),
                Part::Line(l) => parts.push(Part::Line(thin(l, tol))),
                Part::Polygon(r) => {
                    let Some(outer) = r.first().and_then(|o| thin_ring(o, tol)) else {
                        continue;
                    };
                    let holes = r[1..].iter().filter_map(|h| thin_ring(h, tol));
                    parts.push(Part::Polygon(std::iter::once(outer).chain(holes).collect()));
                }
            }
        }
        if parts.is_empty() {
            return self.clone();
        }
        Geom {
            parts,
            multi: self.multi,
        }
    }

    /// Liczba wierzchołków.
    pub fn vertices(&self) -> usize {
        self.parts
            .iter()
            .map(|p| match p {
                Part::Point(_) => 1,
                Part::Line(l) => l.len(),
                Part::Polygon(r) => r.iter().map(Vec::len).sum(),
            })
            .sum()
    }

    pub fn single(part: Part) -> Self {
        Geom {
            parts: vec![part],
            multi: false,
        }
    }

    /// Kod rodzaju w indeksie: 1 punkt, 2 linia, 3 wielobok, 4 wieloczęściowa.
    pub fn code(&self) -> u8 {
        match self.parts.as_slice() {
            [Part::Point(_)] => 1,
            [Part::Line(_)] => 2,
            [Part::Polygon(_)] => 3,
            _ => 4,
        }
    }

    pub fn each(&self, f: &mut dyn FnMut(&P)) {
        for p in &self.parts {
            match p {
                Part::Point(q) => f(q),
                Part::Line(l) => l.iter().for_each(&mut *f),
                Part::Polygon(r) => r.iter().flatten().for_each(&mut *f),
            }
        }
    }

    pub fn each_mut(&mut self, f: &mut dyn FnMut(&mut P)) {
        for p in &mut self.parts {
            match p {
                Part::Point(q) => f(q),
                Part::Line(l) => l.iter_mut().for_each(&mut *f),
                Part::Polygon(r) => r.iter_mut().flatten().for_each(&mut *f),
            }
        }
    }

    pub fn first(&self) -> Option<P> {
        let mut out = None;
        self.each(&mut |p| {
            out.get_or_insert(*p);
        });
        out
    }

    pub fn has_z(&self) -> bool {
        let mut z = false;
        self.each(&mut |p| z |= p[2].is_finite());
        z
    }

    /// Prostokąt otaczający; `None` dla geometrii bez wierzchołków.
    pub fn bbox(&self) -> Option<[f64; 4]> {
        let mut b = EMPTY;
        self.each(&mut |p| grow(&mut b, [p[0], p[1], p[0], p[1]]));
        (b[0] <= b[2]).then_some(b)
    }

    /// Model formatów tekstowych (jeden rodzaj części). Drugi wynik: ile części innego rodzaju odpadło.
    pub fn flat(&self) -> (Option<flat::Geom>, usize) {
        let (mut pts, mut lines, mut polys) = (Vec::new(), Vec::new(), Vec::new());
        for p in &self.parts {
            match p {
                Part::Point(q) => pts.push(*q),
                Part::Line(l) => lines.push(l.clone()),
                Part::Polygon(r) => polys.push(r.clone()),
            }
        }
        let n = self.parts.len();
        if !polys.is_empty() {
            let k = polys.len();
            (Some(flat::Geom::Polygons(polys)), n - k)
        } else if !lines.is_empty() {
            let k = lines.len();
            (Some(flat::Geom::Lines(lines)), n - k)
        } else if pts.len() == 1 {
            (Some(flat::Geom::Point(pts[0])), 0)
        } else if !pts.is_empty() {
            (Some(flat::Geom::MultiPoint(pts)), 0)
        } else {
            (None, 0)
        }
    }

    pub fn from_flat(g: &flat::Geom) -> Self {
        let parts: Vec<Part> = match g {
            flat::Geom::Point(p) => vec![Part::Point(*p)],
            flat::Geom::MultiPoint(v) => v.iter().map(|p| Part::Point(*p)).collect(),
            flat::Geom::Lines(l) => l.iter().map(|x| Part::Line(x.clone())).collect(),
            flat::Geom::Polygons(p) => p
                .iter()
                .map(|r| Part::Polygon(r.iter().map(|x| close(x.clone())).collect()))
                .collect(),
        };
        Geom {
            multi: parts.len() > 1,
            parts,
        }
    }
}

/// Pusty prostokąt do rozszerzania przez [`grow`].
pub const EMPTY: [f64; 4] = [
    f64::INFINITY,
    f64::INFINITY,
    f64::NEG_INFINITY,
    f64::NEG_INFINITY,
];

pub fn grow(b: &mut [f64; 4], o: [f64; 4]) {
    b[0] = b[0].min(o[0]);
    b[1] = b[1].min(o[1]);
    b[2] = b[2].max(o[2]);
    b[3] = b[3].max(o[3]);
}

pub fn overlaps(a: &[f64; 4], b: &[f64; 4]) -> bool {
    a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Row {
    pub geom: Option<Geom>,
    /// Wartości w kolejności pól klasy.
    pub values: Vec<Value>,
}

/// Postęp i przerwanie długiej operacji.
pub struct Ctl<'a> {
    /// Wykonane, wszystkie (0, gdy nieznane) i nazwa etapu.
    pub progress: &'a dyn Fn(u64, u64, &str),
    pub cancelled: &'a dyn Fn() -> bool,
}

/// Komunikat przerwanej operacji.
pub const CANCELLED: &str = "Przerwano.";

impl Ctl<'_> {
    /// Bez postępu i bez przerywania.
    pub const NONE: Ctl<'static> = Ctl {
        progress: &|_, _, _| {},
        cancelled: &|| false,
    };

    /// Wołane przy każdym obiekcie; co 4096 zgłasza postęp i sprawdza przerwanie.
    pub fn tick(&self, done: usize, total: usize, stage: &str) -> Result<(), String> {
        if done.is_multiple_of(4096) {
            if (self.cancelled)() {
                return Err(CANCELLED.into());
            }
            (self.progress)(done as u64, total as u64, stage);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thinned_keeps_shape() {
        let circle = |r: f64, n: usize| -> Vec<P> {
            let mut v: Vec<P> = (0..n)
                .map(|k| {
                    let a = k as f64 / n as f64 * std::f64::consts::TAU;
                    [r * a.cos(), r * a.sin(), f64::NAN]
                })
                .collect();
            v.push(v[0]);
            v
        };
        let g = Geom {
            parts: vec![
                Part::Polygon(vec![
                    circle(100.0, 1000),
                    circle(1.0, 50),
                    circle(30.0, 300),
                ]),
                Part::Polygon(vec![circle(0.5, 40)]),
                Part::Line(vec![[0.0, 0.0, 1.0], [1.0, 0.0, 2.0], [2.0, 0.0, 3.0]]),
            ],
            multi: true,
        };
        let t = g.thinned(5.0);
        // Mały otwór i mała wyspa znikają, linia zachowuje oba końce.
        let Part::Polygon(r) = &t.parts[0] else {
            panic!()
        };
        assert_eq!((t.parts.len(), r.len()), (2, 2));
        assert_eq!(
            t.parts[1],
            Part::Line(vec![[0.0, 0.0, 1.0], [2.0, 0.0, 3.0]])
        );
        assert!((10..40).contains(&r[0].len()), "{}", r[0].len());
        assert!(same(&r[0][0], &r[0][r[0].len() - 1]));
        // Zostają tylko prawdziwe wierzchołki, bo do nich przyciąga się rysowanie.
        let Part::Polygon(full) = &g.parts[0] else {
            panic!()
        };
        assert!(r[0]
            .iter()
            .all(|p| full[0].iter().any(|q| p[..2] == q[..2])));
        // Obiekt mniejszy niż dokładność nie znika, a wąski nie traci powierzchni.
        assert_eq!(g.thinned(1e4).parts.len(), 1);
        let small = Geom::single(Part::Polygon(vec![circle(1.0, 50)]));
        assert_eq!(small.thinned(5.0).vertices(), 51);
        assert!(small.thinned(1.9).vertices() >= 4);
        assert_eq!(g.vertices(), 1001 + 51 + 301 + 41 + 3);
    }

    fn field(kind: Kind) -> Field {
        Field {
            name: "pole".into(),
            kind,
        }
    }

    #[test]
    fn values_keep_field_type() {
        let p = |t: &str, k| parse_value(t, &field(k));
        assert_eq!(p("12", Kind::Int), Ok(Value::Int(12)));
        assert!(p("12,5", Kind::Int).unwrap_err().contains("całkowite"));
        assert_eq!(p("12,5", Kind::Real), Ok(Value::Real(12.5)));
        assert_eq!(p("Tak", Kind::Bool), Ok(Value::Bool(true)));
        assert_eq!(p("", Kind::Int), Ok(Value::Null));
        assert_eq!(
            p("2024-02-29", Kind::Date),
            Ok(Value::Text("2024-02-29".into()))
        );
        assert!(p("2023-02-29", Kind::Date).is_err());
        assert!(p("29.02.2024", Kind::Date).is_err());
        assert!(p("ąąąąąąąą", Kind::DateTime).is_err());
        assert!(p("2024-02-29 12:00", Kind::DateTime).is_ok());
    }

    #[test]
    fn polish_and_numeric_order() {
        let mut v = vec![
            "10", "2", "Łąka", "Lipa", "Mak", "żaba", "zebra", "12/10", "12/9",
        ];
        v.sort_by(|a, b| compare_text(a, b));
        assert_eq!(
            v,
            ["2", "10", "12/9", "12/10", "Lipa", "Łąka", "Mak", "zebra", "żaba"]
        );
        assert_eq!(compare(&Value::Null, &Value::Int(1)), Ordering::Greater);
        assert_eq!(
            compare(&Value::Int(2), &Value::Real(1.5)),
            Ordering::Greater
        );
    }
}
