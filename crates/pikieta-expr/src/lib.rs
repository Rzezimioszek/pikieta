//! Wyrażenia na obiektach warstwy. Składnia jest podzbiorem składni QGIS, więc wyrażenia ze stylów QML
//! działają bez zmian: `"pole"`, `'tekst'`, liczby, `+ - * / % ^ ||`, porównania, `AND OR NOT`, `IN`,
//! `BETWEEN`, `LIKE`, `ILIKE`, `IS NULL`, `CASE WHEN`, funkcje i `$area`, `$length`, `$id`.
//!
//! Brak wartości (`NULL`) przechodzi przez działania i porównania jak w SQL. Wyrażenie najpierw się
//! kompiluje ([`Expr::parse`]), a potem liczy dla każdego obiektu bez ponownego czytania tekstu.

pub mod azimuth;
mod parse;

use std::borrow::Cow;
use std::cmp::Ordering;

#[derive(Debug, Clone, PartialEq, Default)]
pub enum Val {
    #[default]
    Null,
    Num(f64),
    Text(String),
    Bool(bool),
}

impl Val {
    /// Tekst do etykiety i do porównań; brak wartości to pusty tekst.
    pub fn show(&self) -> String {
        match self {
            Val::Null => String::new(),
            Val::Num(v) => v.to_string(),
            Val::Text(s) => s.clone(),
            Val::Bool(b) => if *b { "true" } else { "false" }.into(),
        }
    }

    /// Liczba, także zapisana jako tekst (atrybuty GML są tekstami).
    pub fn num(&self) -> Option<f64> {
        match self {
            Val::Num(v) => Some(*v),
            Val::Bool(b) => Some(f64::from(u8::from(*b))),
            Val::Text(s) => number(s),
            Val::Null => None,
        }
    }

    /// Prawda w sensie SQL: `None`, gdy nie wiadomo.
    pub fn truth(&self) -> Option<bool> {
        match self {
            Val::Null => None,
            Val::Bool(b) => Some(*b),
            Val::Num(v) => Some(*v != 0.0),
            Val::Text(s) => match number(s) {
                Some(v) => Some(v != 0.0),
                None => Some(s.eq_ignore_ascii_case("true") || s.eq_ignore_ascii_case("tak")),
            },
        }
    }
}

/// Liczba z tekstu, z kropką albo przecinkiem. Nie przyjmuje `inf` i `nan`.
fn number(s: &str) -> Option<f64> {
    let t = s.trim();
    if !t.starts_with(|c: char| c.is_ascii_digit() || matches!(c, '-' | '+' | '.' | ',')) {
        return None;
    }
    let v: f64 = if t.contains(',') {
        t.replacen(',', ".", 1).parse().ok()?
    } else {
        t.parse().ok()?
    };
    v.is_finite().then_some(v)
}

/// Porównanie: liczbowe, gdy obie strony są liczbami, inaczej tekstowe. `None` przy braku wartości.
pub fn compare(a: &Val, b: &Val) -> Option<Ordering> {
    if matches!(a, Val::Null) || matches!(b, Val::Null) {
        return None;
    }
    // Dwa teksty porównuje się jako liczby tylko wtedy, gdy zapis jest wartością: „007” i „7” to różne kody.
    if let (Val::Text(x), Val::Text(y)) = (a, b) {
        let code = |s: &str| {
            s.len() > 1 && s.starts_with('0') && !s.starts_with("0.") && !s.starts_with("0,")
        };
        if x == y {
            return Some(Ordering::Equal);
        }
        if code(x) || code(y) {
            return Some(x.cmp(y));
        }
    }
    match (a.num(), b.num()) {
        (Some(x), Some(y)) => x.partial_cmp(&y),
        _ => Some(a.show().cmp(&b.show())),
    }
}

/// Obiekt, dla którego liczy się wyrażenie.
pub trait Item {
    /// Wartość pola o numerze nadanym przy [`Expr::bind`].
    fn field(&self, k: usize) -> Val;
    /// Zmienna geometrii albo numer obiektu.
    fn special(&self, s: Special) -> Val;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Special {
    Id,
    Area,
    Length,
    Perimeter,
    Azimuth,
    X,
    Y,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Op {
    Add,
    Sub,
    Mul,
    Div,
    Rem,
    Pow,
    Join,
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
    Like,
    ILike,
    And,
    Or,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Node {
    Const(Val),
    /// Pole: numer na liście [`Expr::fields`].
    Field(usize),
    Special(Special),
    Not(Box<Node>),
    Neg(Box<Node>),
    Bin(Op, Box<Node>, Box<Node>),
    IsNull(Box<Node>, bool),
    In(Box<Node>, Vec<Node>, bool),
    Case(Vec<(Node, Node)>, Option<Box<Node>>),
    Call(Fun, Vec<Node>),
}

macro_rules! functions {
    ($($name:ident $text:literal $min:literal $max:literal $about:literal;)*) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq)]
        pub(crate) enum Fun { $($name),* }
        impl Fun {
            fn find(name: &str) -> Option<(Fun, usize, usize)> {
                $(if name.eq_ignore_ascii_case($text) { return Some((Fun::$name, $min, $max)); })*
                None
            }
        }
        /// Funkcje: nazwa i opis (do podpowiedzi w oknie wyrażenia).
        pub const FUNCTIONS: &[(&str, &str)] = &[$(($text, $about)),*];
    };
}

functions! {
    Abs "abs" 1 1 "wartość bezwzględna";
    Round "round" 1 2 "zaokrąglenie: round(liczba, miejsca)";
    Floor "floor" 1 1 "zaokrąglenie w dół";
    Ceil "ceil" 1 1 "zaokrąglenie w górę";
    Sqrt "sqrt" 1 1 "pierwiastek";
    Ln "ln" 1 1 "logarytm naturalny";
    Log10 "log10" 1 1 "logarytm dziesiętny";
    Exp "exp" 1 1 "funkcja wykładnicza";
    Sin "sin" 1 1 "sinus kąta w radianach";
    Cos "cos" 1 1 "cosinus kąta w radianach";
    Tan "tan" 1 1 "tangens kąta w radianach";
    Asin "asin" 1 1 "arcus sinus, w radianach";
    Acos "acos" 1 1 "arcus cosinus, w radianach";
    Atan "atan" 1 1 "arcus tangens, w radianach";
    Atan2 "atan2" 2 2 "kąt w radianach: atan2(dy, dx)";
    Radians "radians" 1 1 "stopnie na radiany";
    Degrees "degrees" 1 1 "radiany na stopnie";
    Pi "pi" 0 0 "liczba pi";
    Min "min" 1 99 "najmniejsza z wartości";
    Max "max" 1 99 "największa z wartości";
    Upper "upper" 1 1 "wielkie litery";
    Lower "lower" 1 1 "małe litery";
    Trim "trim" 1 1 "bez spacji na końcach";
    Length "length" 1 1 "liczba znaków";
    Left "left" 2 2 "pierwsze znaki: left(tekst, ile)";
    Right "right" 2 2 "ostatnie znaki: right(tekst, ile)";
    Substr "substr" 2 3 "wycinek: substr(tekst, od, ile), pierwszy znak ma numer 1";
    Replace "replace" 3 3 "zamiana: replace(tekst, co, na co)";
    Strpos "strpos" 2 2 "miejsce tekstu w tekście, 0 gdy go nie ma";
    Lpad "lpad" 3 3 "dopełnienie z lewej: lpad(tekst, szerokość, znak)";
    Rpad "rpad" 3 3 "dopełnienie z prawej: rpad(tekst, szerokość, znak)";
    Concat "concat" 1 99 "złączenie tekstów (brak wartości to pusty tekst)";
    Coalesce "coalesce" 1 99 "pierwsza istniejąca wartość";
    If "if" 3 3 "if(warunek, gdy tak, gdy nie)";
    NullIf "nullif" 2 2 "brak wartości, gdy obie są równe";
    ToInt "to_int" 1 1 "liczba całkowita";
    ToReal "to_real" 1 1 "liczba";
    ToString "to_string" 1 1 "tekst";
    FormatNumber "format_number" 1 2 "liczba z odstępami co trzy cyfry: format_number(liczba, miejsca)";
}

/// Skompilowane wyrażenie.
#[derive(Debug, Clone, PartialEq)]
pub struct Expr {
    root: Node,
    /// Nazwy pól w kolejności numerów używanych w [`Item::field`].
    pub fields: Vec<String>,
}

impl Expr {
    pub fn parse(text: &str) -> Result<Self, String> {
        parse::parse(text)
    }

    /// Wyrażenie będące samym polem.
    pub fn just_field(name: &str) -> Self {
        Expr {
            root: Node::Field(0),
            fields: vec![name.into()],
        }
    }

    /// Czy wyrażenie potrzebuje geometrii obiektu.
    pub fn uses_geometry(&self) -> bool {
        fn walk(n: &Node) -> bool {
            match n {
                Node::Special(s) => *s != Special::Id,
                Node::Const(_) | Node::Field(_) => false,
                Node::Not(a) | Node::Neg(a) | Node::IsNull(a, _) => walk(a),
                Node::Bin(_, a, b) => walk(a) || walk(b),
                Node::In(a, l, _) => walk(a) || l.iter().any(walk),
                Node::Case(w, e) => {
                    w.iter().any(|(a, b)| walk(a) || walk(b)) || e.as_deref().is_some_and(walk)
                }
                Node::Call(_, l) => l.iter().any(walk),
            }
        }
        walk(&self.root)
    }

    pub fn eval(&self, item: &dyn Item) -> Val {
        eval(&self.root, item)
    }

    /// Filtr: obiekt przechodzi, gdy warunek jest na pewno prawdziwy.
    pub fn passes(&self, item: &dyn Item) -> bool {
        self.eval(item).truth() == Some(true)
    }
}

fn like(text: &str, pattern: &str, fold: bool) -> bool {
    let norm = |s: &str| -> Vec<char> {
        if fold {
            s.to_lowercase().chars().collect()
        } else {
            s.chars().collect()
        }
    };
    let (t, p) = (norm(text), norm(pattern));
    // Dopasowanie z jednym punktem powrotu: czas liniowy także dla wzorców z wieloma `%`.
    let (mut i, mut j) = (0, 0);
    let mut back: Option<(usize, usize)> = None;
    while i < t.len() {
        if j < p.len() && p[j] == '%' {
            back = Some((j + 1, i));
            j += 1;
        } else if j + 1 < p.len() && p[j] == '\\' && p[j + 1] == t[i] {
            (i, j) = (i + 1, j + 2);
        } else if j < p.len() && p[j] != '\\' && (p[j] == '_' || p[j] == t[i]) {
            (i, j) = (i + 1, j + 1);
        } else if let Some((bj, bi)) = back {
            back = Some((bj, bi + 1));
            (i, j) = (bi + 1, bj);
        } else {
            return false;
        }
    }
    p[j..].iter().all(|c| *c == '%')
}

fn finite(v: f64) -> Val {
    if v.is_finite() {
        Val::Num(v)
    } else {
        Val::Null
    }
}

fn tri(v: Option<bool>) -> Val {
    v.map_or(Val::Null, Val::Bool)
}

fn eval(n: &Node, it: &dyn Item) -> Val {
    match n {
        Node::Const(v) => v.clone(),
        Node::Field(k) => it.field(*k),
        Node::Special(s) => it.special(*s),
        Node::Not(a) => tri(eval(a, it).truth().map(|b| !b)),
        Node::Neg(a) => eval(a, it).num().map_or(Val::Null, |v| finite(-v)),
        Node::IsNull(a, want) => Val::Bool(matches!(eval(a, it), Val::Null) == *want),
        Node::Bin(op, a, b) => binary(*op, a, b, it),
        Node::In(a, list, want) => {
            let v = eval(a, it);
            let mut unknown = matches!(v, Val::Null);
            for x in list {
                match compare(&v, &eval(x, it)) {
                    Some(Ordering::Equal) => return Val::Bool(*want),
                    Some(_) => {}
                    None => unknown = true,
                }
            }
            if unknown {
                Val::Null
            } else {
                Val::Bool(!*want)
            }
        }
        Node::Case(whens, other) => {
            for (c, v) in whens {
                if eval(c, it).truth() == Some(true) {
                    return eval(v, it);
                }
            }
            other.as_ref().map_or(Val::Null, |o| eval(o, it))
        }
        Node::Call(f, args) => call(*f, args, it),
    }
}

fn binary(op: Op, a: &Node, b: &Node, it: &dyn Item) -> Val {
    use Op::*;
    if matches!(op, And | Or) {
        let stop = op == Or;
        let x = eval(a, it).truth();
        if x == Some(stop) {
            return Val::Bool(stop);
        }
        let y = eval(b, it).truth();
        return match (x, y) {
            (_, Some(v)) if v == stop => Val::Bool(stop),
            (Some(_), Some(_)) => Val::Bool(!stop),
            _ => Val::Null,
        };
    }
    let (x, y) = (eval(a, it), eval(b, it));
    if matches!(x, Val::Null) || matches!(y, Val::Null) {
        return Val::Null;
    }
    match op {
        Join => Val::Text(x.show() + &y.show()),
        Like => Val::Bool(like(&x.show(), &y.show(), false)),
        ILike => Val::Bool(like(&x.show(), &y.show(), true)),
        Eq | Ne | Lt | Le | Gt | Ge => tri(compare(&x, &y).map(|o| match op {
            Eq => o.is_eq(),
            Ne => o.is_ne(),
            Lt => o.is_lt(),
            Le => o.is_le(),
            Gt => o.is_gt(),
            _ => o.is_ge(),
        })),
        _ => {
            let (Some(p), Some(q)) = (x.num(), y.num()) else {
                // `+` na tekstach skleja, jak w QGIS.
                return if op == Add {
                    Val::Text(x.show() + &y.show())
                } else {
                    Val::Null
                };
            };
            finite(match op {
                Add => p + q,
                Sub => p - q,
                Mul => p * q,
                Div => p / q,
                Rem => p % q,
                _ => p.powf(q),
            })
        }
    }
}

/// Zaokrąglenie połówek od zera, jak w QGIS. Poprawka na zapis dwójkowy: 2,675 to w pamięci nieco mniej.
fn round(v: f64, places: i32) -> f64 {
    let k = 10f64.powi(places.clamp(-15, 15));
    let x = v * k;
    (x + x.signum() * x.abs().max(1.0) * 1e-12).round() / k
}

/// Liczba z wąską spacją nierozdzielającą co trzy cyfry.
fn grouped(v: f64, places: usize) -> String {
    let s = format!("{v:.places$}");
    let (sign, s) = s.strip_prefix('-').map_or(("", s.as_str()), |r| ("-", r));
    let (int, frac) = s.split_once('.').map_or((s, None), |(a, b)| (a, Some(b)));
    let mut out = String::from(sign);
    for (i, c) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            out.push('\u{202f}');
        }
        out.push(c);
    }
    if let Some(f) = frac {
        out.push('.');
        out.push_str(f);
    }
    out
}

fn call(f: Fun, args: &[Node], it: &dyn Item) -> Val {
    let arg = |i: usize| args.get(i).map_or(Val::Null, |a| eval(a, it));
    match f {
        Fun::Coalesce => {
            return args
                .iter()
                .map(|a| eval(a, it))
                .find(|v| !matches!(v, Val::Null))
                .unwrap_or_default()
        }
        Fun::Concat => return Val::Text(args.iter().map(|a| eval(a, it).show()).collect()),
        Fun::If => {
            let yes = arg(0).truth() == Some(true);
            return arg(if yes { 1 } else { 2 });
        }
        Fun::NullIf => {
            let v = arg(0);
            return if compare(&v, &arg(1)) == Some(Ordering::Equal) {
                Val::Null
            } else {
                v
            };
        }
        Fun::Min | Fun::Max => {
            let want = if f == Fun::Min {
                Ordering::Less
            } else {
                Ordering::Greater
            };
            let mut best = Val::Null;
            for v in args.iter().map(|a| eval(a, it)) {
                if matches!(best, Val::Null) || compare(&v, &best) == Some(want) {
                    best = v;
                }
            }
            return best;
        }
        _ => {}
    }
    if f == Fun::Pi {
        return Val::Num(std::f64::consts::PI);
    }
    let a = arg(0);
    if matches!(a, Val::Null) {
        return Val::Null;
    }
    let math = |g: fn(f64) -> f64| a.num().map_or(Val::Null, |v| finite(g(v)));
    let int = |i: usize| arg(i).num().map(|v| v as i64);
    let chars = || a.show().chars().collect::<Vec<char>>();
    let text = |c: &[char]| Val::Text(c.iter().collect());
    match f {
        Fun::Abs => math(f64::abs),
        Fun::Floor => math(f64::floor),
        Fun::Ceil => math(f64::ceil),
        Fun::Sqrt => math(f64::sqrt),
        Fun::Ln => math(f64::ln),
        Fun::Log10 => math(f64::log10),
        Fun::Exp => math(f64::exp),
        Fun::Sin => math(f64::sin),
        Fun::Cos => math(f64::cos),
        Fun::Tan => math(f64::tan),
        Fun::Asin => math(f64::asin),
        Fun::Acos => math(f64::acos),
        Fun::Atan => math(f64::atan),
        Fun::Atan2 => match (a.num(), arg(1).num()) {
            (Some(y), Some(x)) => finite(y.atan2(x)),
            _ => Val::Null,
        },
        Fun::Radians => math(f64::to_radians),
        Fun::Degrees => math(f64::to_degrees),
        Fun::Round => match a.num() {
            Some(v) => finite(round(v, int(1).unwrap_or(0) as i32)),
            None => Val::Null,
        },
        Fun::Upper => Val::Text(a.show().to_uppercase()),
        Fun::Lower => Val::Text(a.show().to_lowercase()),
        Fun::Trim => Val::Text(a.show().trim().into()),
        Fun::Length => Val::Num(chars().len() as f64),
        Fun::Left | Fun::Right => {
            let (c, Some(n)) = (chars(), int(1)) else {
                return Val::Null;
            };
            let n = (n.max(0) as usize).min(c.len());
            if f == Fun::Left {
                text(&c[..n])
            } else {
                text(&c[c.len() - n..])
            }
        }
        Fun::Substr => {
            let (c, Some(from)) = (chars(), int(1)) else {
                return Val::Null;
            };
            // Ujemny początek liczy się od końca, jak w QGIS.
            let from = if from < 0 {
                c.len() as i64 + from
            } else {
                from - 1
            };
            let from = from.clamp(0, c.len() as i64) as usize;
            let n = int(2).map_or(usize::MAX, |n| n.max(0) as usize);
            text(&c[from..from.saturating_add(n).min(c.len())])
        }
        Fun::Replace => {
            let from = arg(1).show();
            if from.is_empty() {
                a
            } else {
                Val::Text(a.show().replace(&from, &arg(2).show()))
            }
        }
        Fun::Strpos => {
            let (s, p) = (a.show(), arg(1).show());
            Val::Num(
                s.find(&p)
                    .map_or(0.0, |i| s[..i].chars().count() as f64 + 1.0),
            )
        }
        Fun::Lpad | Fun::Rpad => {
            let (mut c, Some(w)) = (chars(), int(1)) else {
                return Val::Null;
            };
            let w = w.clamp(0, 1000) as usize;
            let fill: Cow<'static, str> = match arg(2).show() {
                s if s.is_empty() => " ".into(),
                s => s.into(),
            };
            let pad: Vec<char> = fill
                .chars()
                .cycle()
                .take(w.saturating_sub(c.len()))
                .collect();
            c.truncate(w);
            text(&if f == Fun::Lpad {
                [pad, c].concat()
            } else {
                [c, pad].concat()
            })
        }
        Fun::ToInt => a.num().map_or(Val::Null, |v| finite(v.round())),
        Fun::ToReal => a.num().map_or(Val::Null, Val::Num),
        Fun::ToString => Val::Text(a.show()),
        Fun::FormatNumber => match a.num() {
            Some(v) => Val::Text(grouped(v, int(1).unwrap_or(0).clamp(0, 15) as usize)),
            None => Val::Null,
        },
        _ => Val::Null,
    }
}

#[cfg(test)]
mod tests;
