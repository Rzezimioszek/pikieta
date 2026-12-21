//! Najprostszy odczyt i zapis FlatBuffers (tyle, ile wymaga FlatGeobuf): tabele z polami skalarnymi,
//! napisami, wektorami liczb i tabel. Zapis układa dane od przodu: tabela, za nią jej dzieci (przesunięcia
//! `uoffset` są dodatnie), tablica pól (vtable) tuż przed tabelą. Wyrównania liczone od początku bufora.

/// Tabela w buforze: pozycja i bufor.
#[derive(Clone, Copy)]
pub struct Table<'a> {
    buf: &'a [u8],
    pos: usize,
}

fn rd<const N: usize>(buf: &[u8], at: usize) -> Option<[u8; N]> {
    buf.get(at..at + N)?.try_into().ok()
}

pub fn u32_at(buf: &[u8], at: usize) -> Option<u32> {
    rd::<4>(buf, at).map(u32::from_le_bytes)
}

impl<'a> Table<'a> {
    /// Tabela główna bufora (pierwsze 4 bajty to przesunięcie do niej).
    pub fn root(buf: &'a [u8]) -> Option<Table<'a>> {
        let pos = u32_at(buf, 0)? as usize;
        (pos < buf.len()).then_some(Table { buf, pos })
    }

    /// Przesunięcie pola `i` w tabeli (0, gdy pola nie ma).
    fn field(&self, i: usize) -> Option<usize> {
        let soff = i32::from_le_bytes(rd::<4>(self.buf, self.pos)?);
        let vt = (self.pos as i64 - soff as i64) as usize;
        let vt_size = u16::from_le_bytes(rd::<2>(self.buf, vt)?) as usize;
        let at = 4 + 2 * i;
        if at + 2 > vt_size {
            return None;
        }
        let off = u16::from_le_bytes(rd::<2>(self.buf, vt + at)?) as usize;
        (off != 0).then_some(self.pos + off)
    }

    pub fn u8(&self, i: usize, default: u8) -> u8 {
        self.field(i)
            .and_then(|p| self.buf.get(p).copied())
            .unwrap_or(default)
    }

    pub fn u16(&self, i: usize, default: u16) -> u16 {
        self.field(i)
            .and_then(|p| rd::<2>(self.buf, p))
            .map_or(default, u16::from_le_bytes)
    }

    pub fn i32(&self, i: usize, default: i32) -> i32 {
        self.field(i)
            .and_then(|p| rd::<4>(self.buf, p))
            .map_or(default, i32::from_le_bytes)
    }

    pub fn u64(&self, i: usize, default: u64) -> u64 {
        self.field(i)
            .and_then(|p| rd::<8>(self.buf, p))
            .map_or(default, u64::from_le_bytes)
    }

    /// Cel pola przesunięcia (napis, wektor, tabela).
    fn target(&self, i: usize) -> Option<usize> {
        let p = self.field(i)?;
        Some(p + u32_at(self.buf, p)? as usize)
    }

    pub fn str(&self, i: usize) -> Option<&'a str> {
        let p = self.target(i)?;
        let n = u32_at(self.buf, p)? as usize;
        std::str::from_utf8(self.buf.get(p + 4..p + 4 + n)?).ok()
    }

    pub fn table(&self, i: usize) -> Option<Table<'a>> {
        Some(Table {
            buf: self.buf,
            pos: self.target(i)?,
        })
    }

    /// Wektor: pozycja pierwszego elementu i liczba elementów.
    fn vector(&self, i: usize) -> Option<(usize, usize)> {
        let p = self.target(i)?;
        Some((p + 4, u32_at(self.buf, p)? as usize))
    }

    pub fn bytes(&self, i: usize) -> Option<&'a [u8]> {
        let (p, n) = self.vector(i)?;
        self.buf.get(p..p + n)
    }

    pub fn f64s(&self, i: usize) -> Vec<f64> {
        let Some((p, n)) = self.vector(i) else {
            return Vec::new();
        };
        (0..n)
            .map_while(|k| rd::<8>(self.buf, p + 8 * k).map(f64::from_le_bytes))
            .collect()
    }

    pub fn u32s(&self, i: usize) -> Vec<u32> {
        let Some((p, n)) = self.vector(i) else {
            return Vec::new();
        };
        (0..n).map_while(|k| u32_at(self.buf, p + 4 * k)).collect()
    }

    pub fn tables(&self, i: usize) -> Vec<Table<'a>> {
        let Some((p, n)) = self.vector(i) else {
            return Vec::new();
        };
        (0..n)
            .map_while(|k| {
                let at = p + 4 * k;
                Some(Table {
                    buf: self.buf,
                    pos: at + u32_at(self.buf, at)? as usize,
                })
            })
            .collect()
    }
}

/// Wartość pola przy zapisie.
pub enum Val {
    U8(u8),
    U16(u16),
    I32(i32),
    U64(u64),
    Str(String),
    F64s(Vec<f64>),
    U32s(Vec<u32>),
    Bytes(Vec<u8>),
    Table(Def),
    Tables(Vec<Def>),
}

impl Val {
    /// Rozmiar w tabeli (przesunięcia mają 4 bajty).
    fn size(&self) -> usize {
        match self {
            Val::U8(_) => 1,
            Val::U16(_) => 2,
            Val::U64(_) => 8,
            _ => 4,
        }
    }
}

/// Tabela do zapisu: numery pól i wartości.
#[derive(Default)]
pub struct Def(pub Vec<(usize, Val)>);

impl Def {
    pub fn with(mut self, i: usize, v: Val) -> Self {
        self.0.push((i, v));
        self
    }
}

#[derive(Default)]
pub struct Builder {
    pub buf: Vec<u8>,
}

impl Builder {
    /// Dopełnia zerami, aż `(len + extra) % align == 0`.
    fn pad(&mut self, align: usize, extra: usize) {
        while !(self.buf.len() + extra).is_multiple_of(align) {
            self.buf.push(0);
        }
    }

    fn patch(&mut self, at: usize, target: usize) {
        let off = (target - at) as u32;
        self.buf[at..at + 4].copy_from_slice(&off.to_le_bytes());
    }

    /// Bufor z tabelą główną `root`.
    pub fn finish(root: Def) -> Vec<u8> {
        let mut b = Builder { buf: vec![0; 4] };
        let t = b.table(root);
        b.patch(0, t);
        b.buf
    }

    fn table(&mut self, def: Def) -> usize {
        let mut fields = def.0;
        // Pola od największych: 8-bajtowe zaraz po przesunięciu do vtable, wyrównane do 8.
        fields.sort_by_key(|(_, v)| std::cmp::Reverse(v.size()));
        let n = fields.iter().map(|(i, _)| i + 1).max().unwrap_or(0);
        let vt_size = 4 + 2 * n;
        self.pad(8, vt_size + 4);
        let vt = self.buf.len();
        self.buf.resize(vt + vt_size, 0);
        let table = self.buf.len();
        self.buf
            .extend_from_slice(&((table - vt) as i32).to_le_bytes());
        let mut later: Vec<(usize, Val)> = Vec::new();
        for (i, v) in fields {
            let at = self.buf.len();
            let off = (at - table) as u16;
            self.buf[vt + 4 + 2 * i..vt + 6 + 2 * i].copy_from_slice(&off.to_le_bytes());
            match v {
                Val::U8(x) => self.buf.push(x),
                Val::U16(x) => self.buf.extend_from_slice(&x.to_le_bytes()),
                Val::I32(x) => self.buf.extend_from_slice(&x.to_le_bytes()),
                Val::U64(x) => self.buf.extend_from_slice(&x.to_le_bytes()),
                other => {
                    self.buf.extend_from_slice(&[0; 4]);
                    later.push((at, other));
                }
            }
        }
        let size = (self.buf.len() - table) as u16;
        self.buf[vt..vt + 2].copy_from_slice(&(vt_size as u16).to_le_bytes());
        self.buf[vt + 2..vt + 4].copy_from_slice(&size.to_le_bytes());
        for (at, v) in later {
            let t = self.child(v);
            self.patch(at, t);
        }
        table
    }

    fn child(&mut self, v: Val) -> usize {
        match v {
            Val::Str(s) => {
                self.pad(4, 0);
                let p = self.buf.len();
                self.buf.extend_from_slice(&(s.len() as u32).to_le_bytes());
                self.buf.extend_from_slice(s.as_bytes());
                self.buf.push(0);
                p
            }
            Val::Bytes(b) => {
                self.pad(4, 0);
                let p = self.buf.len();
                self.buf.extend_from_slice(&(b.len() as u32).to_le_bytes());
                self.buf.extend_from_slice(&b);
                p
            }
            Val::F64s(v) => {
                self.pad(8, 4);
                let p = self.buf.len();
                self.buf.extend_from_slice(&(v.len() as u32).to_le_bytes());
                for x in v {
                    self.buf.extend_from_slice(&x.to_le_bytes());
                }
                p
            }
            Val::U32s(v) => {
                self.pad(4, 0);
                let p = self.buf.len();
                self.buf.extend_from_slice(&(v.len() as u32).to_le_bytes());
                for x in v {
                    self.buf.extend_from_slice(&x.to_le_bytes());
                }
                p
            }
            Val::Table(d) => self.table(d),
            Val::Tables(ds) => {
                self.pad(4, 0);
                let p = self.buf.len();
                self.buf.extend_from_slice(&(ds.len() as u32).to_le_bytes());
                let slots = self.buf.len();
                self.buf.resize(slots + 4 * ds.len(), 0);
                for (k, d) in ds.into_iter().enumerate() {
                    let t = self.table(d);
                    self.patch(slots + 4 * k, t);
                }
                p
            }
            Val::U8(_) | Val::U16(_) | Val::I32(_) | Val::U64(_) => {
                unreachable!("skalar w polu przesunięcia")
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip() {
        let def = Def::default()
            .with(0, Val::Str("nazwa".into()))
            .with(1, Val::F64s(vec![1.5, -2.0]))
            .with(2, Val::U8(3))
            .with(8, Val::U64(42))
            .with(
                7,
                Val::Tables(vec![
                    Def::default()
                        .with(0, Val::Str("a".into()))
                        .with(1, Val::U8(11)),
                    Def::default().with(0, Val::Str("b".into())),
                ]),
            )
            .with(10, Val::Table(Def::default().with(1, Val::I32(2180))));
        let buf = Builder::finish(def);
        let t = Table::root(&buf).unwrap();
        assert_eq!(t.str(0), Some("nazwa"));
        assert_eq!(t.f64s(1), vec![1.5, -2.0]);
        assert_eq!(t.u8(2, 0), 3);
        assert_eq!(t.u8(3, 9), 9);
        assert_eq!(t.u64(8, 0), 42);
        let cols = t.tables(7);
        assert_eq!(cols.len(), 2);
        assert_eq!(cols[0].str(0), Some("a"));
        assert_eq!(cols[0].u8(1, 0), 11);
        assert_eq!(cols[1].u8(1, 0), 0);
        assert_eq!(t.table(10).unwrap().i32(1, 0), 2180);
    }
}
