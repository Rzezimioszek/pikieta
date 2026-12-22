//! Najprostszy zapis FlatBuffers (tyle, ile wymaga FlatGeobuf): tabele z polami skalarnymi,
//! napisami, wektorami liczb i tabel. Zapis układa dane od przodu: tabela, za nią jej dzieci (przesunięcia
//! `uoffset` są dodatnie), tablica pól (vtable) tuż przed tabelą. Wyrównania liczone od początku bufora.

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

    /// Bufor z tabelą główną `root` poprzedzony rozmiarem. Wyrównania liczą się razem z tymi 4 bajtami
    /// (tak jak w `FinishSizePrefixed`), inaczej ściślejsze czytniki odrzucają liczby 8-bajtowe.
    pub fn finish(root: Def) -> Vec<u8> {
        let mut b = Builder { buf: vec![0; 8] };
        let t = b.table(root);
        b.patch(4, t);
        let size = (b.buf.len() - 4) as u32;
        b.buf[..4].copy_from_slice(&size.to_le_bytes());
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
