//! Ortofotomapa EWMAPY (`.evr`, nagłówek `EWC2`): piramida poziomów, każdy z kaflami JPEG 128 × 128 px
//! zapisanymi wierszami od góry. Format nie ma opisu; ten odczyt wynika z budowy plików:
//!
//! - `0x80`: szerokość i wysokość pełnej rozdzielczości (u32), `0x8c`: zasięg (wschód, północ) min i max (f64),
//!   `0xe4`: położenie nagłówka pierwszego poziomu (u32);
//! - nagłówek poziomu: znacznik (u16), szerokość, wysokość, położenie tabeli, początek i koniec danych (u32);
//!   koniec danych to położenie nagłówka następnego poziomu, 0 w ostatnim;
//! - tabela: przesunięcia kafli od początku danych (u32), o jedno więcej niż kafli.
//!
//! - `0xf0`: położenie wieloboku wycinającego (0: brak), liczba punktów (u32) i pary wschód, północ (f64);
//!   poza nim obrazu nie widać.
//!
//! Pełny opis formatu: `docs/format-evr.md`.
//!
//! Plik nie zapisuje układu współrzędnych: program rozpoznaje go po współrzędnych. Puste kafle to biały JPEG;
//! w pliku bez wieloboku piksele prawie czarne (brak zdjęcia wokół mozaiki) też są przezroczyste.

use std::collections::{HashMap, VecDeque};

use serde_json::{json, Value};
use terrio::crs::SpatialRef;
use terrio::sparse::SparseFile;

use crate::{epsg_of, err, exact, overlap, rebox, srs, Tile};

pub(crate) const SIDE: usize = 128;
/// Najwięcej rozpakowanych kafli w pamięci (ok. 50 kB każdy), o ile jedno polecenie nie potrzebuje więcej.
const CACHE: usize = 600;
/// Suma składowych, poniżej której piksel jest tłem mozaiki.
pub(crate) const BLACK: u16 = 6;

/// Wielobok wycinający obraz (współrzędne pliku).
#[derive(Default)]
pub(crate) struct Clip(Vec<Vec<[f64; 2]>>);

/// Położenie prostokąta względem wieloboku.
#[derive(Debug, PartialEq, Clone, Copy)]
pub(crate) enum Side {
    In,
    Out,
    Cross,
}

impl Clip {
    pub(crate) fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    fn edges(&self) -> impl Iterator<Item = ([f64; 2], [f64; 2])> + '_ {
        self.0
            .iter()
            .flat_map(|r| (0..r.len()).map(|i| (r[i], r[(i + 1) % r.len()])))
    }

    pub(crate) fn contains(&self, x: f64, y: f64) -> bool {
        self.edges().fold(false, |inside, (a, b)| {
            inside
                ^ ((a[1] > y) != (b[1] > y)
                    && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0])
        })
    }

    /// Prostokąt, którego nie dotyka prostokąt opisany na żadnym boku, leży cały po jednej stronie.
    pub(crate) fn side(&self, r: [f64; 4]) -> Side {
        if self.is_empty() {
            return Side::In;
        }
        let near = self.edges().any(|(a, b)| {
            a[0].min(b[0]) <= r[2]
                && a[0].max(b[0]) >= r[0]
                && a[1].min(b[1]) <= r[3]
                && a[1].max(b[1]) >= r[1]
        });
        match near {
            true => Side::Cross,
            false if self.contains(r[0], r[1]) => Side::In,
            false => Side::Out,
        }
    }
}

pub(crate) enum Source {
    #[cfg(not(target_family = "wasm"))]
    File(std::fs::File),
    Bytes(Vec<u8>),
    Sparse(SparseFile),
}

impl Source {
    pub(crate) fn len(&self) -> u64 {
        match self {
            #[cfg(not(target_family = "wasm"))]
            Source::File(f) => f.metadata().map(|m| m.len()).unwrap_or(0),
            Source::Bytes(b) => b.len() as u64,
            Source::Sparse(f) => f.len(),
        }
    }

    /// Zgłasza od razu wszystkie brakujące kawałki pliku z przeglądarki, żeby dociągnąć je za jednym razem.
    pub(crate) fn whole(&mut self) -> Result<(), String> {
        match self {
            Source::Sparse(f) => crate::fetch_all(f),
            _ => Ok(()),
        }
    }

    pub(crate) fn read(&mut self, at: u64, n: usize) -> Result<Vec<u8>, String> {
        let short = || "Plik EVR jest uszkodzony albo niepełny.".to_string();
        match self {
            #[cfg(not(target_family = "wasm"))]
            Source::File(f) => {
                use std::io::{Read, Seek, SeekFrom};
                let mut out = vec![0; n];
                f.seek(SeekFrom::Start(at)).map_err(|e| e.to_string())?;
                f.read_exact(&mut out).map_err(|_| short())?;
                Ok(out)
            }
            Source::Bytes(b) => {
                let a = usize::try_from(at).map_err(|_| short())?;
                b.get(a..a.checked_add(n).ok_or_else(short)?)
                    .map(<[u8]>::to_vec)
                    .ok_or_else(short)
            }
            // Brak kawałka w pamięci przeglądarki: wołający dociąga go i powtarza polecenie.
            Source::Sparse(f) => f.read_exact_at(at, n).map_err(|e| e.to_string()),
        }
    }
}

pub(crate) struct Level {
    pub(crate) width: usize,
    pub(crate) height: usize,
    pub(crate) cols: usize,
    pub(crate) start: u64,
    /// Przesunięcia kafli od `start`; o jedno dłuższa niż liczba kafli.
    pub(crate) table: Vec<u32>,
}

/// Kafel po rozpakowaniu: RGB albo pusty.
type Pixels = Option<std::sync::Arc<Vec<u8>>>;

pub struct Evr {
    pub(crate) src: Source,
    pub(crate) levels: Vec<Level>,
    /// Wschód, północ: min i max.
    pub(crate) extent: [f64; 4],
    pub(crate) crs: SpatialRef,
    assumed: bool,
    pub(crate) clip: Clip,
    /// Prawie czarne piksele to tło mozaiki.
    pub(crate) dark: bool,
    blank: Option<Vec<u8>>,
    limit: usize,
    cache: HashMap<(usize, usize), Pixels>,
    order: VecDeque<(usize, usize)>,
}

fn u32_at(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(b[at..at + 4].try_into().unwrap_or_default())
}

/// Układ po współrzędnych: PL-2000 (pierwsza cyfra wschodniej to numer strefy) albo PL-1992.
pub fn guess_epsg(e: [f64; 4]) -> Option<u32> {
    let (x, y) = ((e[0] + e[2]) / 2.0, (e[1] + e[3]) / 2.0);
    if (4_900_000.0..6_100_000.0).contains(&y) && (5_300_000.0..8_800_000.0).contains(&x) {
        let zone = (x / 1_000_000.0).floor() as u32;
        return (5..=8).contains(&zone).then_some(2171 + zone);
    }
    ((100_000.0..1_000_000.0).contains(&x) && (100_000.0..900_000.0).contains(&y)).then_some(2180)
}

impl Evr {
    #[cfg(not(target_family = "wasm"))]
    pub fn open_path(path: &str, fallback: Option<u32>) -> Result<Self, String> {
        let f = std::fs::File::open(path).map_err(|e| format!("Nie można otworzyć pliku: {e}"))?;
        Self::new(Source::File(f), fallback)
    }

    pub fn open_bytes(bytes: Vec<u8>, fallback: Option<u32>) -> Result<Self, String> {
        Self::new(Source::Bytes(bytes), fallback)
    }

    pub fn open_sparse(file: SparseFile, fallback: Option<u32>) -> Result<Self, String> {
        Self::new(Source::Sparse(file), fallback)
    }

    fn new(mut src: Source, fallback: Option<u32>) -> Result<Self, String> {
        let size = src.len();
        let head = src.read(0, 0x100)?;
        if &head[..4] != b"EWC2" {
            return Err("To nie jest ortofotomapa EWMAPY (brak nagłówka EWC2).".into());
        }
        let num = |k: usize| {
            f64::from_le_bytes(
                head[0x8c + 8 * k..0x94 + 8 * k]
                    .try_into()
                    .unwrap_or_default(),
            )
        };
        let extent = [num(0), num(1), num(2), num(3)];
        if !(extent.iter().all(|v| v.is_finite()) && extent[0] < extent[2] && extent[1] < extent[3])
        {
            return Err("Plik EVR nie ma poprawnego zasięgu.".into());
        }
        let clip = read_clip(&mut src, &head, extent)?;
        let mut levels = Vec::new();
        let mut at = u64::from(u32_at(&head, 0xe4));
        while at != 0 && at + 22 <= size && levels.len() < 32 {
            let h = src.read(at, 22)?;
            let (width, height) = (u32_at(&h, 2) as usize, u32_at(&h, 6) as usize);
            let (table, start, end) = (u32_at(&h, 10), u32_at(&h, 14), u32_at(&h, 18));
            if width == 0 || height == 0 || u64::from(table) < at {
                return Err("Plik EVR ma niezrozumiały nagłówek poziomu.".into());
            }
            let (cols, rows) = (width.div_ceil(SIDE), height.div_ceil(SIDE));
            let n = cols * rows + 1;
            let raw = src.read(u64::from(table), 4 * n)?;
            let table: Vec<u32> = raw
                .as_chunks::<4>()
                .0
                .iter()
                .map(|c| u32::from_le_bytes(*c))
                .collect();
            if table.windows(2).any(|w| w[1] < w[0])
                || u64::from(start) + u64::from(table[n - 1]) > size
            {
                return Err("Plik EVR ma uszkodzoną tabelę kafli.".into());
            }
            levels.push(Level {
                width,
                height,
                cols,
                start: u64::from(start),
                table,
            });
            at = u64::from(end);
        }
        if levels.is_empty() {
            return Err("Plik EVR nie ma żadnego poziomu obrazu.".into());
        }
        let guessed = guess_epsg(extent).or(fallback);
        let crs = guessed.map(srs).transpose()?.unwrap_or_default();
        let mut evr = Evr {
            src,
            levels,
            extent,
            crs,
            assumed: true,
            dark: clip.is_empty() && head[6] & OPAQUE == 0,
            clip,
            blank: None,
            limit: CACHE,
            cache: HashMap::new(),
            order: VecDeque::new(),
        };
        evr.blank = evr.find_blank();
        Ok(evr)
    }

    /// Pusty kafel: najczęstszy kafel pełnej rozdzielczości, gdy jest cały biały.
    fn find_blank(&mut self) -> Option<Vec<u8>> {
        let l = &self.levels[0];
        let mut count: HashMap<u32, (usize, usize)> = HashMap::new();
        for (i, w) in l.table.windows(2).enumerate() {
            count.entry(w[1] - w[0]).or_insert((0, i)).0 += 1;
        }
        let (_, &(n, i)) = count.iter().max_by_key(|(_, (n, _))| *n)?;
        if n < 2 {
            return None;
        }
        let bytes = self.raw(0, i).ok()?;
        let rgb = decode(&bytes)?;
        rgb.iter().all(|v| *v >= 250).then_some(bytes)
    }

    pub(crate) fn has_blank(&self) -> bool {
        self.blank.is_some()
    }

    /// Kafel jest pusty (poza zdjęciem).
    pub(crate) fn is_blank(&mut self, level: usize, i: usize) -> Result<bool, String> {
        let t = &self.levels[level].table;
        let Some(n) = self.blank.as_ref().map(Vec::len) else {
            return Ok(false);
        };
        if (t[i + 1] - t[i]) as usize != n {
            return Ok(false);
        }
        let b = self.raw(level, i)?;
        Ok(self.blank.as_ref() == Some(&b))
    }

    pub(crate) fn raw(&mut self, level: usize, i: usize) -> Result<Vec<u8>, String> {
        let l = &self.levels[level];
        let (a, b) = (l.table[i], l.table[i + 1]);
        let at = l.start + u64::from(a);
        self.src.read(at, (b - a) as usize)
    }

    /// Wczytuje kafle prostokąta pikseli (kolumny i wiersze od–do). Brakujące kawałki pliku z przeglądarki
    /// zgłasza wszystkie naraz: inaczej każdy kafel wymagałby powtórzenia polecenia.
    fn load(&mut self, level: usize, c: [usize; 2], r: [usize; 2]) -> Result<(), String> {
        let l = &self.levels[level];
        let (cols, rows) = (l.cols, l.height.div_ceil(SIDE));
        let (c1, r1) = ((c[1] / SIDE).min(cols - 1), (r[1] / SIDE).min(rows - 1));
        let (c0, r0) = (c[0] / SIDE, r[0] / SIDE);
        if c0 > c1 || r0 > r1 {
            return Ok(());
        }
        self.limit = CACHE.max((c1 - c0 + 1) * (r1 - r0 + 1) + 1);
        let mut result = Ok(());
        for row in r0..=r1 {
            for col in c0..=c1 {
                if let Err(e) = self.pixels(level, row * cols + col) {
                    result = Err(e);
                }
            }
        }
        result
    }

    pub(crate) fn pixels(&mut self, level: usize, i: usize) -> Result<Pixels, String> {
        if let Some(p) = self.cache.get(&(level, i)) {
            return Ok(p.clone());
        }
        let bytes = self.raw(level, i)?;
        let p = if self.blank.as_ref().is_some_and(|b| *b == bytes) {
            None
        } else {
            decode(&bytes).map(std::sync::Arc::new)
        };
        while self.order.len() >= self.limit {
            let Some(k) = self.order.pop_front() else {
                break;
            };
            self.cache.remove(&k);
        }
        self.order.push_back((level, i));
        self.cache.insert((level, i), p.clone());
        Ok(p)
    }

    /// Barwa piksela poziomu; `None` poza obrazem, w pustym kaflu i na tle mozaiki.
    fn color(&mut self, level: usize, col: usize, row: usize) -> Result<Option<[u8; 3]>, String> {
        let l = &self.levels[level];
        if col >= l.width || row >= l.height {
            return Ok(None);
        }
        let i = (row / SIDE) * l.cols + col / SIDE;
        let Some(p) = self.pixels(level, i)? else {
            return Ok(None);
        };
        let k = ((row % SIDE) * SIDE + col % SIDE) * 3;
        let c = [p[k], p[k + 1], p[k + 2]];
        let dark = self.dark && c.iter().map(|v| u16::from(*v)).sum::<u16>() <= BLACK;
        Ok((!dark).then_some(c))
    }

    /// Barwa w miejscu poziomu (w pikselach od lewego górnego rogu): średnia ważona czterech sąsiednich
    /// pikseli, bez przezroczystych. O tym, czy miejsce jest puste, decyduje piksel, w którym leży.
    fn smooth(&mut self, level: usize, c: f64, r: f64) -> Result<Option<[u8; 3]>, String> {
        if self.color(level, c as usize, r as usize)?.is_none() {
            return Ok(None);
        }
        let (x, y) = ((c - 0.5).max(0.0), (r - 0.5).max(0.0));
        let (tx, ty) = (x.fract(), y.fract());
        let (x, y) = (x as usize, y as usize);
        let (mut sum, mut all) = ([0.0; 3], 0.0);
        for (dx, dy, w) in [
            (0, 0, (1.0 - tx) * (1.0 - ty)),
            (1, 0, tx * (1.0 - ty)),
            (0, 1, (1.0 - tx) * ty),
            (1, 1, tx * ty),
        ] {
            if w < 1e-6 {
                continue;
            }
            if let Some(p) = self.color(level, x + dx, y + dy)? {
                all += w;
                for (s, v) in sum.iter_mut().zip(p) {
                    *s += w * f64::from(v);
                }
            }
        }
        Ok(Some(sum.map(|s| (s / all).round() as u8)))
    }

    pub fn set_epsg(&mut self, epsg: u32) -> Result<(), String> {
        self.crs = srs(epsg)?;
        Ok(())
    }

    pub fn extent(&self) -> [f64; 4] {
        self.extent
    }

    pub fn crs(&self) -> &SpatialRef {
        &self.crs
    }

    /// Bok piksela najdokładniejszego poziomu.
    pub fn pixel(&self) -> f64 {
        let l = &self.levels[0];
        let e = self.extent;
        ((e[2] - e[0]) / l.width as f64).min((e[3] - e[1]) / l.height as f64)
    }

    pub fn info(&self) -> Value {
        let l = &self.levels[0];
        let e = self.extent;
        let band = json!({ "type": "uint8", "nodata": null, "name": null });
        json!({
            "kind": "raster",
            "width": l.width,
            "height": l.height,
            "bands": [band, band, band],
            "epsg": epsg_of(&self.crs),
            "crs": self.crs.name(),
            "assumed": self.assumed,
            "extent": e,
            "cell": [(e[2] - e[0]) / l.width as f64, (e[3] - e[1]) / l.height as f64],
            "overviews": self.levels.len() - 1,
            "palette": false,
            "alpha": null,
            "format": "EVR",
        })
    }

    /// Poziom, którego piksel jest nie większy niż `res` (w jednostkach pliku); najdokładniejszy, gdy żaden.
    fn level_for(&self, res: f64) -> usize {
        let w = self.extent[2] - self.extent[0];
        (0..self.levels.len())
            .rev()
            .find(|&k| w / self.levels[k].width as f64 <= res)
            .unwrap_or(0)
    }

    /// Miejsce na poziomie: kolumna i wiersz piksela pod punktem pliku.
    fn cell(&self, level: usize, x: f64, y: f64) -> Option<(f64, f64)> {
        let (l, e) = (&self.levels[level], self.extent);
        let c = (x - e[0]) / (e[2] - e[0]) * l.width as f64;
        let r = (e[3] - y) / (e[3] - e[1]) * l.height as f64;
        (c >= 0.0 && r >= 0.0 && c < l.width as f64 && r < l.height as f64).then_some((c, r))
    }

    /// Kafel RGBA mapy; `None`, gdy obraz na niego nie zachodzi.
    pub fn tile(&mut self, t: Tile) -> Result<Option<Vec<u8>>, String> {
        t.check()?;
        let to = srs(t.epsg)?;
        let Some(area) = rebox(t.bbox, &to, &self.crs).filter(|a| overlap(a, &self.extent)) else {
            return Ok(None);
        };
        let level = self.level_for((area[2] - area[0]) / t.width as f64);
        let (dx, dy) = (
            (t.bbox[2] - t.bbox[0]) / t.width as f64,
            (t.bbox[3] - t.bbox[1]) / t.height as f64,
        );
        let mut xy: Vec<(f64, f64)> = Vec::with_capacity(t.width * t.height);
        for r in 0..t.height {
            for c in 0..t.width {
                xy.push((
                    t.bbox[0] + (c as f64 + 0.5) * dx,
                    t.bbox[3] - (r as f64 + 0.5) * dy,
                ));
            }
        }
        if !to.same_as(&self.crs) && !self.crs.is_unknown() {
            terrio::crs::Transformer::new(&exact(&to), &exact(&self.crs))
                .and_then(|tr| tr.transform_slice(&mut xy))
                .map_err(err)?;
        }
        let side = self.clip.side(area);
        if side == Side::Out {
            return Ok(None);
        }
        let at: Vec<Option<(f64, f64)>> = xy
            .into_iter()
            .map(|(x, y)| {
                self.cell(level, x, y)
                    .filter(|_| side == Side::In || self.clip.contains(x, y))
            })
            .collect();
        let mut b = [usize::MAX, 0, usize::MAX, 0];
        for (c, r) in at.iter().flatten() {
            let (c, r) = (*c as usize, *r as usize);
            b = [b[0].min(c), b[1].max(c), b[2].min(r), b[3].max(r)];
        }
        if b[0] > b[1] {
            return Ok(None);
        }
        self.load(
            level,
            [b[0].saturating_sub(1), b[1] + 1],
            [b[2].saturating_sub(1), b[3] + 1],
        )?;
        let mut out = vec![0u8; t.width * t.height * 4];
        let mut any = false;
        for (k, at) in at.into_iter().enumerate() {
            if let Some((c, r)) = at {
                if let Some(rgb) = self.smooth(level, c, r)? {
                    out[4 * k..4 * k + 3].copy_from_slice(&rgb);
                    out[4 * k + 3] = 255;
                    any = true;
                }
            }
        }
        Ok(any.then_some(out))
    }

    /// Składowa `band` (1–3) w punktach układu `epsg`; `NaN` poza obrazem.
    pub fn values(
        &mut self,
        band: usize,
        points: &[[f64; 2]],
        epsg: u32,
    ) -> Result<Vec<f64>, String> {
        if !(1..=3).contains(&band) {
            return Err("Ortofotomapa ma trzy kanały: 1, 2 i 3.".into());
        }
        let mut out = Vec::with_capacity(points.len());
        for p in points {
            let [x, y] = crate::convert(*p, epsg, &self.crs)?;
            let at = self
                .cell(0, x, y)
                .filter(|_| self.clip.is_empty() || self.clip.contains(x, y));
            let v = match at {
                Some((c, r)) => self
                    .color(0, c as usize, r as usize)?
                    .map_or(f64::NAN, |rgb| f64::from(rgb[band - 1])),
                None => f64::NAN,
            };
            out.push(v);
        }
        Ok(out)
    }
}

/// Bit bajtu `0x06`: obraz bez miejsc przezroczystych (pełne arkusze z Geoportalu).
pub(crate) const OPAQUE: u8 = 8;

/// Wielobok wycinający spod adresu z `0xf0`. Nieczytelny jest pomijany: obraz widać wtedy cały.
fn read_clip(src: &mut Source, head: &[u8], extent: [f64; 4]) -> Result<Clip, String> {
    let (at, end) = (u64::from(u32_at(head, 0xf0)), u64::from(u32_at(head, 0xe4)));
    if at < 0x100 || at + 4 > end || end > src.len() || end - at > 16_000_000 {
        return Ok(Clip::default());
    }
    let b = src.read(at, (end - at) as usize)?;
    let n = u32_at(&b, 0) as usize;
    let points: Vec<[f64; 2]> = b[4..]
        .as_chunks::<16>()
        .0
        .iter()
        .take(n)
        .map(|c| {
            let v = |k: usize| f64::from_le_bytes(c[k..k + 8].try_into().unwrap_or_default());
            [v(0), v(8)]
        })
        .collect();
    let (w, h) = (extent[2] - extent[0], extent[3] - extent[1]);
    let near = |p: &[f64; 2]| {
        p[0] >= extent[0] - w
            && p[0] <= extent[2] + w
            && p[1] >= extent[1] - h
            && p[1] <= extent[3] + h
    };
    if n < 3 || points.len() != n || !points.iter().all(near) {
        return Ok(Clip::default());
    }
    Ok(Clip(vec![points]))
}

pub(crate) fn decode(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut d = jpeg_decoder::Decoder::new(bytes);
    let px = d.decode().ok()?;
    let info = d.info()?;
    if usize::from(info.width) != SIDE || usize::from(info.height) != SIDE {
        return None;
    }
    match info.pixel_format {
        jpeg_decoder::PixelFormat::RGB24 => Some(px),
        jpeg_decoder::PixelFormat::L8 => Some(px.iter().flat_map(|v| [*v; 3]).collect()),
        _ => None,
    }
}
