//! Czytanie wyrażenia: podział na znaki i drzewo z pierwszeństwem działań jak w QGIS.

use crate::{Expr, Fun, Node, Op, Special, Val};

/// Najgłębsze zagnieżdżenie; głębsze wyrażenie (np. z uszkodzonego pliku stylu) przepełniłoby stos.
const MAX_DEPTH: usize = 100;

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Num(f64),
    Text(String),
    /// Nazwa w cudzysłowie: zawsze pole.
    Field(String),
    /// Słowo: pole, funkcja, zmienna `$…` albo słowo kluczowe.
    Word(String),
    Sign(&'static str),
}

const SIGNS: &[&str] = &[
    "||", "<>", "!=", "<=", ">=", "=", "<", ">", "+", "-", "*", "/", "%", "^", "(", ")", ",",
];

fn quoted(rest: &str, q: char) -> Option<(String, usize)> {
    let mut out = String::new();
    let mut it = rest.char_indices().skip(1).peekable();
    while let Some((i, c)) = it.next() {
        if c == q {
            // Podwojony znak to sam znak.
            if it.peek().is_some_and(|(_, n)| *n == q) {
                out.push(q);
                it.next();
                continue;
            }
            return Some((out, i + q.len_utf8()));
        }
        if c == '\\' && q == '\'' {
            match it.next() {
                Some((_, 'n')) => out.push('\n'),
                Some((_, 't')) => out.push('\t'),
                Some((_, n)) if n == '\'' || n == '\\' => out.push(n),
                Some((_, n)) => out.extend(['\\', n]),
                None => return None,
            }
            continue;
        }
        out.push(c);
    }
    None
}

fn tokens(text: &str) -> Result<Vec<(Tok, usize)>, String> {
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(c) = text[at..].chars().next() {
        let rest = &text[at..];
        if c.is_whitespace() {
            at += c.len_utf8();
            continue;
        }
        if rest.starts_with("--") {
            at += rest.find('\n').unwrap_or(rest.len());
            continue;
        }
        let (tok, n) = if c == '\'' || c == '"' {
            let (s, n) = quoted(rest, c).ok_or("Brak zamykającego cudzysłowu.")?;
            (
                if c == '\'' {
                    Tok::Text(s)
                } else {
                    Tok::Field(s)
                },
                n,
            )
        } else if c.is_ascii_digit()
            || (c == '.' && rest[1..].starts_with(|d: char| d.is_ascii_digit()))
        {
            let b = rest.as_bytes();
            let digits = |mut i: usize| {
                while b.get(i).is_some_and(u8::is_ascii_digit) {
                    i += 1;
                }
                i
            };
            let mut n = digits(0);
            if b.get(n) == Some(&b'.') {
                n = digits(n + 1);
            }
            if matches!(b.get(n), Some(b'e' | b'E')) {
                let sign = usize::from(matches!(b.get(n + 1), Some(b'+' | b'-')));
                let end = digits(n + 1 + sign);
                if end > n + 1 + sign {
                    n = end;
                }
            }
            let v = rest[..n].parse().map_err(|_| "Niepoprawna liczba.")?;
            (Tok::Num(v), n)
        } else if c.is_alphabetic() || c == '_' || c == '$' || c == '@' {
            let n = rest
                .char_indices()
                .skip(1)
                .find(|(_, c)| !(c.is_alphanumeric() || *c == '_'))
                .map_or(rest.len(), |(i, _)| i);
            (Tok::Word(rest[..n].into()), n)
        } else if let Some(s) = SIGNS.iter().find(|s| rest.starts_with(**s)) {
            (Tok::Sign(s), s.len())
        } else {
            return Err(format!("Nieoczekiwany znak „{c}”."));
        };
        out.push((tok, at));
        at += n;
    }
    Ok(out)
}

struct Parser {
    toks: Vec<(Tok, usize)>,
    at: usize,
    fields: Vec<String>,
    depth: usize,
}

type Res = Result<Node, String>;

pub(crate) fn parse(text: &str) -> Result<Expr, String> {
    let mut p = Parser {
        toks: tokens(text)?,
        at: 0,
        fields: Vec::new(),
        depth: 0,
    };
    if p.toks.is_empty() {
        return Err("Puste wyrażenie.".into());
    }
    let root = p.or()?;
    match p.toks.get(p.at) {
        Some((t, _)) => Err(format!("Nieoczekiwane „{}”.", show(t))),
        None => Ok(Expr {
            root,
            fields: p.fields,
        }),
    }
}

fn show(t: &Tok) -> String {
    match t {
        Tok::Num(v) => v.to_string(),
        Tok::Text(s) => format!("'{s}'"),
        Tok::Field(s) | Tok::Word(s) => s.clone(),
        Tok::Sign(s) => (*s).into(),
    }
}

fn bin(op: Op, a: Node, b: Node) -> Node {
    Node::Bin(op, Box::new(a), Box::new(b))
}

impl Parser {
    fn sign(&mut self, s: &str) -> bool {
        let hit = matches!(self.toks.get(self.at), Some((Tok::Sign(x), _)) if *x == s);
        self.at += usize::from(hit);
        hit
    }

    fn peek_word(&self, k: usize, w: &str) -> bool {
        matches!(self.toks.get(self.at + k), Some((Tok::Word(x), _)) if x.eq_ignore_ascii_case(w))
    }

    fn word(&mut self, w: &str) -> bool {
        let hit = self.peek_word(0, w);
        self.at += usize::from(hit);
        hit
    }

    fn need(&mut self, s: &str) -> Result<(), String> {
        if self.sign(s) {
            Ok(())
        } else {
            Err(format!("Brakuje „{s}”."))
        }
    }

    fn or(&mut self) -> Res {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return Err("Wyrażenie jest zbyt zagnieżdżone.".into());
        }
        let mut a = self.and()?;
        while self.word("or") {
            a = bin(Op::Or, a, self.and()?);
        }
        self.depth -= 1;
        Ok(a)
    }

    fn and(&mut self) -> Res {
        let mut a = self.not()?;
        while self.word("and") {
            a = bin(Op::And, a, self.not()?);
        }
        Ok(a)
    }

    fn not(&mut self) -> Res {
        let mut n = 0;
        while self.word("not") {
            n += 1;
        }
        let a = self.comparison()?;
        Ok(if n % 2 == 1 {
            Node::Not(Box::new(a))
        } else {
            a
        })
    }

    fn comparison(&mut self) -> Res {
        let mut a = self.sum()?;
        loop {
            const OPS: [(&str, Op); 7] = [
                ("=", Op::Eq),
                ("<>", Op::Ne),
                ("!=", Op::Ne),
                ("<=", Op::Le),
                (">=", Op::Ge),
                ("<", Op::Lt),
                (">", Op::Gt),
            ];
            if let Some((_, op)) = OPS.iter().find(|(s, _)| self.sign(s)) {
                a = bin(*op, a, self.sum()?);
                continue;
            }
            if self.word("is") {
                let not = self.word("not");
                if self.word("null") {
                    a = Node::IsNull(Box::new(a), !not);
                } else {
                    let b = self.sum()?;
                    a = bin(if not { Op::Ne } else { Op::Eq }, a, b);
                }
                continue;
            }
            // NOT po lewej stronie należy do IN, LIKE i BETWEEN.
            let not = self.peek_word(0, "not")
                && ["in", "like", "ilike", "between"]
                    .iter()
                    .any(|w| self.peek_word(1, w));
            self.at += usize::from(not);
            let wrap = |n: Node| if not { Node::Not(Box::new(n)) } else { n };
            if self.word("in") {
                self.need("(")?;
                let list = self.list()?;
                a = Node::In(Box::new(a), list, !not);
            } else if self.word("like") {
                a = wrap(bin(Op::Like, a, self.sum()?));
            } else if self.word("ilike") {
                a = wrap(bin(Op::ILike, a, self.sum()?));
            } else if self.word("between") {
                let lo = self.sum()?;
                if !self.word("and") {
                    return Err("Po BETWEEN brakuje AND.".into());
                }
                let hi = self.sum()?;
                a = wrap(bin(Op::And, bin(Op::Ge, a.clone(), lo), bin(Op::Le, a, hi)));
            } else {
                return Ok(a);
            }
        }
    }

    fn sum(&mut self) -> Res {
        let mut a = self.product()?;
        loop {
            let op = if self.sign("+") {
                Op::Add
            } else if self.sign("-") {
                Op::Sub
            } else if self.sign("||") {
                Op::Join
            } else {
                return Ok(a);
            };
            a = bin(op, a, self.product()?);
        }
    }

    fn product(&mut self) -> Res {
        let mut a = self.unary()?;
        loop {
            let op = if self.sign("*") {
                Op::Mul
            } else if self.sign("/") {
                Op::Div
            } else if self.sign("%") {
                Op::Rem
            } else {
                return Ok(a);
            };
            a = bin(op, a, self.unary()?);
        }
    }

    fn unary(&mut self) -> Res {
        let mut n = 0;
        loop {
            if self.sign("-") {
                n += 1;
            } else if !self.sign("+") {
                break;
            }
        }
        let a = self.power()?;
        Ok(if n % 2 == 1 {
            Node::Neg(Box::new(a))
        } else {
            a
        })
    }

    fn power(&mut self) -> Res {
        let mut a = self.atom()?;
        while self.sign("^") {
            let neg = self.sign("-");
            let b = self.atom()?;
            a = bin(Op::Pow, a, if neg { Node::Neg(Box::new(b)) } else { b });
        }
        Ok(a)
    }

    /// Lista po nawiasie otwierającym, razem z zamykającym.
    fn list(&mut self) -> Result<Vec<Node>, String> {
        let mut out = Vec::new();
        if self.sign(")") {
            return Ok(out);
        }
        loop {
            out.push(self.or()?);
            if self.sign(")") {
                return Ok(out);
            }
            self.need(",")?;
        }
    }

    fn field(&mut self, name: &str) -> Node {
        let k = self
            .fields
            .iter()
            .position(|f| f == name)
            .unwrap_or_else(|| {
                self.fields.push(name.into());
                self.fields.len() - 1
            });
        Node::Field(k)
    }

    fn case(&mut self) -> Res {
        let mut whens = Vec::new();
        while self.word("when") {
            let c = self.or()?;
            if !self.word("then") {
                return Err("Po WHEN brakuje THEN.".into());
            }
            whens.push((c, self.or()?));
        }
        if whens.is_empty() {
            return Err("Po CASE brakuje WHEN.".into());
        }
        let other = if self.word("else") {
            Some(Box::new(self.or()?))
        } else {
            None
        };
        if !self.word("end") {
            return Err("Na końcu CASE brakuje END.".into());
        }
        Ok(Node::Case(whens, other))
    }

    fn atom(&mut self) -> Res {
        let Some((tok, _)) = self.toks.get(self.at).cloned() else {
            return Err("Wyrażenie urywa się na końcu.".into());
        };
        self.at += 1;
        match tok {
            Tok::Num(v) => Ok(Node::Const(Val::Num(v))),
            Tok::Text(s) => Ok(Node::Const(Val::Text(s))),
            Tok::Field(s) => Ok(self.field(&s)),
            Tok::Sign("(") => {
                let a = self.or()?;
                self.need(")")?;
                Ok(a)
            }
            Tok::Sign(s) => Err(format!("Nieoczekiwane „{s}”.")),
            Tok::Word(w) => {
                let low = w.to_lowercase();
                if self.sign("(") {
                    let Some((f, min, max)) = Fun::find(&low) else {
                        return Err(format!("Nieznana funkcja {w}."));
                    };
                    let args = self.list()?;
                    if args.len() < min || args.len() > max {
                        return Err(format!(
                            "Zła liczba argumentów funkcji {w}: {}.",
                            args.len()
                        ));
                    }
                    return Ok(Node::Call(f, args));
                }
                match low.as_str() {
                    "null" => Ok(Node::Const(Val::Null)),
                    "true" => Ok(Node::Const(Val::Bool(true))),
                    "false" => Ok(Node::Const(Val::Bool(false))),
                    "case" => self.case(),
                    "$id" | "@id" => Ok(Node::Special(Special::Id)),
                    "$area" => Ok(Node::Special(Special::Area)),
                    "$length" => Ok(Node::Special(Special::Length)),
                    "$perimeter" => Ok(Node::Special(Special::Perimeter)),
                    "$azimuth" => Ok(Node::Special(Special::Azimuth)),
                    "$x" => Ok(Node::Special(Special::X)),
                    "$y" => Ok(Node::Special(Special::Y)),
                    "and" | "or" | "in" | "is" | "like" | "ilike" | "when" | "then" | "else"
                    | "end" | "between" | "not" => Err(format!("Nieoczekiwane „{w}”.")),
                    _ if low.starts_with(['$', '@']) => Err(format!("Nieznana zmienna {w}.")),
                    _ => Ok(self.field(&w)),
                }
            }
        }
    }
}
