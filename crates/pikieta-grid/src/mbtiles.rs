//! Zapis mapy do MBTiles: kafle 256 px w Web Mercatorze z piramidą, w pliku SQLite. Baza powstaje od razu
//! w ostatecznej postaci (sama treść, bez silnika SQL), więc działa też w przeglądarce, a w pamięci są tylko
//! skompresowane kafle. Odczyt MBTiles i PMTiles zapewnia terrio.

use jpeg_encoder::{ColorType, Encoder};

use crate::evr_write::{io, save, Sink};
use crate::process::Made;
use crate::{rebox, Tile};
use terrio::crs::SpatialRef;

const SIDE: usize = 256;
/// Połowa boku świata w Web Mercatorze [m].
const HALF: f64 = 6378137.0 * std::f64::consts::PI;
/// Najwięcej kafli najdokładniejszego poziomu.
#[cfg(target_family = "wasm")]
const MAX_TILES: f64 = 40_000.0;
#[cfg(not(target_family = "wasm"))]
const MAX_TILES: f64 = 1_000_000.0;

pub struct Options {
    pub name: String,
    /// Najdokładniejszy poziom; `None`: najbliższy rozdzielczości mapy.
    pub zoom: Option<u8>,
    /// JPEG (mniejszy, białe tło) zamiast PNG (przezroczystość).
    pub jpeg: bool,
    pub quality: u8,
}

/// Mapa do zapisania: zasięg w jej układzie, bok piksela i rysowanie kafla RGBA.
pub struct Source<'a> {
    pub extent: [f64; 4],
    pub crs: SpatialRef,
    pub cell: f64,
    #[allow(clippy::type_complexity)]
    pub draw: &'a mut dyn FnMut(Tile) -> Result<Option<Vec<u8>>, String>,
}

struct Piece {
    z: u8,
    x: u32,
    y: u32,
    data: Vec<u8>,
}

/// Prostokąt kafla `[zachód, południe, wschód, północ]`; wiersze od północy.
fn tile_box(z: u8, x: u32, y: u32) -> [f64; 4] {
    let s = 2.0 * HALF / f64::from(1u32 << z);
    let (w, n) = (-HALF + f64::from(x) * s, HALF - f64::from(y) * s);
    [w, n - s, w + s, n]
}

/// Poziom o pikselu najwyżej o 1/5 większym niż `cell` (m w Web Mercatorze), więc obraz nie traci szczegółów.
fn zoom_for(cell: f64) -> u8 {
    ((2.0 * HALF / SIDE as f64 / cell).log2() - 0.25)
        .ceil()
        .clamp(0.0, 22.0) as u8
}

struct Writer<'a> {
    draw: &'a mut dyn FnMut(Tile) -> Result<Option<Vec<u8>>, String>,
    area: [f64; 4],
    max: u8,
    min: u8,
    o: &'a Options,
    out: Vec<Piece>,
}

impl Writer<'_> {
    /// Kafel z ćwiartek niższego poziomu; `None`, gdy jest pusty.
    fn build(&mut self, z: u8, x: u32, y: u32) -> Result<Option<Vec<u8>>, String> {
        let b = tile_box(z, x, y);
        if !crate::overlap(&b, &self.area) {
            return Ok(None);
        }
        let image = if z == self.max {
            (self.draw)(Tile {
                epsg: 3857,
                bbox: b,
                width: SIDE,
                height: SIDE,
            })?
            .filter(|p| p.as_chunks::<4>().0.iter().any(|c| c[3] > 0))
        } else {
            let mut whole: Option<Vec<u8>> = None;
            for (i, j) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                if let Some(q) = self.build(z + 1, 2 * x + i, 2 * y + j)? {
                    let to = whole.get_or_insert_with(|| vec![0; SIDE * SIDE * 4]);
                    quarter(&q, to, i as usize, j as usize);
                }
            }
            whole
        };
        if let Some(p) = image.as_ref().filter(|_| z >= self.min) {
            let data = encode(p, self.o)?;
            self.out.push(Piece { z, x, y, data });
        }
        Ok(image)
    }
}

/// Zmniejszony dwukrotnie kafel `from` w ćwiartce (`i`, `j`) kafla `to`; barwy ważone kryciem.
fn quarter(from: &[u8], to: &mut [u8], i: usize, j: usize) {
    let half = SIDE / 2;
    for r in 0..half {
        for c in 0..half {
            let (mut sum, mut alpha) = ([0u32; 3], 0u32);
            for (dr, dc) in [(0, 0), (0, 1), (1, 0), (1, 1)] {
                let at = ((2 * r + dr) * SIDE + 2 * c + dc) * 4;
                let a = u32::from(from[at + 3]);
                for k in 0..3 {
                    sum[k] += u32::from(from[at + k]) * a;
                }
                alpha += a;
            }
            let at = ((j * half + r) * SIDE + i * half + c) * 4;
            for k in 0..3 {
                // Bez krycia nie ma barwy.
                if let Some(v) = (sum[k] + alpha / 2).checked_div(alpha) {
                    to[at + k] = v as u8;
                }
            }
            to[at + 3] = ((alpha + 2) / 4) as u8;
        }
    }
}

fn encode(p: &[u8], o: &Options) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    if o.jpeg {
        let rgb: Vec<u8> = p
            .as_chunks::<4>()
            .0
            .iter()
            .flat_map(|c| {
                let a = u32::from(c[3]);
                [c[0], c[1], c[2]].map(|v| ((u32::from(v) * a + 255 * (255 - a) + 127) / 255) as u8)
            })
            .collect();
        Encoder::new(&mut out, o.quality)
            .encode(&rgb, SIDE as u16, SIDE as u16, ColorType::Rgb)
            .map_err(|e| format!("Zapis JPEG nie powiódł się: {e}"))?;
    } else {
        let fail = |e: png::EncodingError| format!("Zapis PNG nie powiódł się: {e}");
        let mut e = png::Encoder::new(&mut out, SIDE as u32, SIDE as u32);
        e.set_color(png::ColorType::Rgba);
        e.set_depth(png::BitDepth::Eight);
        let mut w = e.write_header().map_err(fail)?;
        w.write_image_data(p).map_err(fail)?;
        w.finish().map_err(fail)?;
    }
    Ok(out)
}

/// Zapisuje mapę jako MBTiles pod ścieżką albo w pamięci.
pub fn save_mbtiles(s: Source, o: &Options, out: Option<&str>) -> Result<Made, String> {
    let to = crate::srs(3857)?;
    let far = "Mapy nie da się przeliczyć do Web Mercatora.";
    let area = rebox(s.extent, &s.crs, &to).ok_or(far)?;
    // Świat Mercatora kończy się na 85° szerokości.
    let area = [
        area[0].max(-HALF),
        area[1].max(-HALF),
        area[2].min(HALF),
        area[3].min(HALF),
    ];
    if area[0] >= area[2] || area[1] >= area[3] {
        return Err(far.into());
    }
    // Bok piksela po przeliczeniu: metry Mercatora są dłuższe niż w terenie.
    let k = ((area[2] - area[0]) / (s.extent[2] - s.extent[0])
        * ((area[3] - area[1]) / (s.extent[3] - s.extent[1])))
        .sqrt();
    let max = o.zoom.unwrap_or_else(|| zoom_for(s.cell * k)).min(22);
    let size = 2.0 * HALF / f64::from(1u32 << max);
    let count = ((area[2] - area[0]) / size).max(1.0) * ((area[3] - area[1]) / size).max(1.0);
    if count > MAX_TILES {
        return Err(format!(
            "Poziom {max} to ok. {count:.0} kafli, a najwięcej może ich być {MAX_TILES:.0}. Wybierz niższy poziom."
        ));
    }
    // Najniższy poziom: cała mapa w jednym kaflu.
    let span = (area[2] - area[0]).max(area[3] - area[1]);
    let min = ((2.0 * HALF / span).log2().floor().max(0.0) as u8).min(max);
    let mut w = Writer {
        draw: s.draw,
        area,
        max,
        min,
        o,
        out: Vec::new(),
    };
    w.build(0, 0, 0)?;
    let mut tiles = w.out;
    if tiles.is_empty() {
        return Err("Mapa jest pusta: nie ma czego zapisać.".into());
    }
    // Kolejność klucza bazy; wiersze MBTiles (TMS) liczą się od południa.
    for t in &mut tiles {
        t.y = (1u32 << t.z) - 1 - t.y;
    }
    tiles.sort_by_key(|t| (t.z, t.x, t.y));
    let deg = |x: f64, y: f64| {
        (
            (x / HALF * 180.0),
            (2.0 * (y / 6378137.0).exp().atan() - std::f64::consts::FRAC_PI_2).to_degrees(),
        )
    };
    let (sw, ne) = (deg(area[0], area[1]), deg(area[2], area[3]));
    let bounds = format!("{:.7},{:.7},{:.7},{:.7}", sw.0, sw.1, ne.0, ne.1);
    let center = format!(
        "{:.7},{:.7},{max}",
        (sw.0 + ne.0) / 2.0,
        (sw.1 + ne.1) / 2.0
    );
    let meta = [
        ("name", o.name.clone()),
        ("format", if o.jpeg { "jpg" } else { "png" }.into()),
        ("type", "overlay".into()),
        ("version", "1.1".into()),
        ("description", o.name.clone()),
        ("bounds", bounds),
        ("center", center),
        ("minzoom", min.to_string()),
        ("maxzoom", max.to_string()),
    ];
    let n = tiles.len();
    let mut made = save(out, "mbtiles", |f| write_db(f, &meta, &tiles))?;
    made.notes.push(format!("Kafli: {n}, poziomy {min}–{max}"));
    Ok(made)
}

// --- Plik SQLite ---

const PAGE: usize = 4096;

fn varint(mut v: u64, out: &mut Vec<u8>) {
    // Wszystkie wartości w tym pliku są krótsze niż 2^56.
    let mut b = [0u8; 9];
    let mut i = 9;
    loop {
        i -= 1;
        b[i] = (v & 0x7f) as u8 | if i == 8 { 0 } else { 0x80 };
        v >>= 7;
        if v == 0 {
            break;
        }
    }
    out.extend(&b[i..]);
}

enum Cell<'a> {
    Int(u64),
    Text(&'a str),
    Blob(&'a [u8]),
}

/// Rekord: nagłówek z typami i wartości.
fn record(cells: &[Cell]) -> Vec<u8> {
    let (mut head, mut body) = (Vec::new(), Vec::<u8>::new());
    for c in cells {
        match c {
            Cell::Int(v) => {
                let (kind, n) = match v {
                    0..=0x7f => (1, 1),
                    0x80..=0x7fff => (2, 2),
                    0x8000..=0x7f_ffff => (3, 3),
                    0x80_0000..=0x7fff_ffff => (4, 4),
                    _ => (6, 8),
                };
                varint(kind, &mut head);
                body.extend(&v.to_be_bytes()[8 - n..]);
            }
            Cell::Text(s) => {
                varint(13 + 2 * s.len() as u64, &mut head);
                body.extend(s.as_bytes());
            }
            Cell::Blob(b) => {
                varint(12 + 2 * b.len() as u64, &mut head);
                body.extend(*b);
            }
        }
    }
    // Nagłówki tych rekordów są krótsze niż 127 bajtów, więc ich długość zajmuje jeden bajt.
    let mut out = vec![head.len() as u8 + 1];
    out.extend(head);
    out.extend(body);
    out
}

/// Strona B-drzewa z gotowych komórek; `right` to skrajna prawa strona potomna (węzeł pośredni).
fn page(kind: u8, cells: &[Vec<u8>], right: Option<u32>, reserved: usize) -> Vec<u8> {
    let mut p = vec![0u8; PAGE];
    let head = reserved;
    let first = head + if right.is_some() { 12 } else { 8 };
    let mut end = PAGE;
    for (i, c) in cells.iter().enumerate() {
        end -= c.len();
        p[end..end + c.len()].copy_from_slice(c);
        p[first + 2 * i..first + 2 * i + 2].copy_from_slice(&(end as u16).to_be_bytes());
    }
    p[head] = kind;
    p[head + 3..head + 5].copy_from_slice(&(cells.len() as u16).to_be_bytes());
    p[head + 5..head + 7].copy_from_slice(&(end as u16).to_be_bytes());
    if let Some(r) = right {
        p[head + 8..head + 12].copy_from_slice(&r.to_be_bytes());
    }
    p
}

/// Kolejne strony pliku; strona 1 (nagłówek i schemat) powstaje na końcu.
struct Pages<'a> {
    to: &'a mut dyn Sink,
    /// Numer ostatniej zapisanej strony.
    last: u32,
}
impl Pages<'_> {
    fn put(&mut self, p: &[u8]) -> Result<u32, String> {
        self.to.write_all(p).map_err(io)?;
        self.last += 1;
        Ok(self.last)
    }

    /// Komórka liścia tabeli; długa treść przechodzi na strony nadmiarowe.
    fn leaf_cell(&mut self, rowid: u64, payload: &[u8]) -> Result<Vec<u8>, String> {
        const MOST: usize = PAGE - 35;
        const LEAST: usize = (PAGE - 12) * 32 / 255 - 23;
        const ROOM: usize = PAGE - 4;
        let mut c = Vec::new();
        varint(payload.len() as u64, &mut c);
        varint(rowid, &mut c);
        if payload.len() <= MOST {
            c.extend(payload);
            return Ok(c);
        }
        let k = LEAST + (payload.len() - LEAST) % ROOM;
        let local = if k <= MOST { k } else { LEAST };
        c.extend(&payload[..local]);
        c.extend((self.last + 1).to_be_bytes());
        let mut rest = payload[local..].chunks(ROOM).peekable();
        while let Some(part) = rest.next() {
            let mut p = vec![0u8; PAGE];
            if rest.peek().is_some() {
                p[..4].copy_from_slice(&(self.last + 2).to_be_bytes());
            }
            p[4..4 + part.len()].copy_from_slice(part);
            self.put(&p)?;
        }
        Ok(c)
    }

    /// Tabela z wierszy o numerach 1, 2, 3…; zwraca stronę korzenia.
    fn table(&mut self, rows: &mut dyn Iterator<Item = Vec<u8>>) -> Result<u32, String> {
        let mut nodes: Vec<(u32, u64)> = Vec::new();
        let (mut cells, mut size, mut id) = (Vec::new(), 0, 0u64);
        for r in rows {
            let c = self.leaf_cell(id + 1, &r)?;
            if size + c.len() + 2 > PAGE - 8 {
                nodes.push((self.put(&page(13, &cells, None, 0))?, id));
                cells.clear();
                size = 0;
            }
            size += c.len() + 2;
            cells.push(c);
            id += 1;
        }
        nodes.push((self.put(&page(13, &cells, None, 0))?, id));
        while nodes.len() > 1 {
            let mut up = Vec::new();
            // Komórka węzła pośredniego: 4 bajty strony, do 9 bajtów klucza i 2 wskaźnika.
            for group in groups(&nodes, (PAGE - 12) / 15) {
                let Some(((right, key), left)) = group.split_last() else {
                    continue;
                };
                let cells: Vec<Vec<u8>> = left
                    .iter()
                    .map(|(p, k)| {
                        let mut c = p.to_be_bytes().to_vec();
                        varint(*k, &mut c);
                        c
                    })
                    .collect();
                up.push((self.put(&page(5, &cells, Some(*right), 0))?, *key));
            }
            nodes = up;
        }
        Ok(nodes[0].0)
    }

    /// Indeks z posortowanych, krótkich kluczy; zwraca stronę korzenia.
    fn index(&mut self, keys: &mut dyn Iterator<Item = Vec<u8>>) -> Result<u32, String> {
        let with_size = |k: Vec<u8>| {
            let mut c = Vec::new();
            varint(k.len() as u64, &mut c);
            c.extend(k);
            c
        };
        let mut keys = keys.map(with_size).peekable();
        // Liście i klucze, które je rozdzielają: te drugie są tylko w węzłach wyżej.
        let mut nodes: Vec<(u32, Option<Vec<u8>>)> = Vec::new();
        let (mut cells, mut size): (Vec<Vec<u8>>, usize) = (Vec::new(), 0);
        while let Some(k) = keys.next() {
            // Ostatni klucz musi trafić do liścia, bo po rozdzielającym zawsze stoi następny liść.
            if size + k.len() + 2 > PAGE - 8 && keys.peek().is_some() {
                nodes.push((self.put(&page(10, &cells, None, 0))?, Some(k)));
                cells.clear();
                size = 0;
                continue;
            }
            if size + k.len() + 2 > PAGE - 8 {
                // Zabrakło miejsca na ostatni: rozdziela poprzedni klucz.
                let split = cells.pop();
                nodes.push((self.put(&page(10, &cells, None, 0))?, split));
                cells.clear();
                size = 0;
            }
            size += k.len() + 2;
            cells.push(k);
        }
        nodes.push((self.put(&page(10, &cells, None, 0))?, None));
        while nodes.len() > 1 {
            let mut up = Vec::new();
            let longest = nodes
                .iter()
                .map(|n| n.1.as_ref().map_or(0, Vec::len))
                .max()
                .unwrap_or(0);
            for group in groups(&nodes, (PAGE - 12) / (longest + 6)) {
                let Some(((right, key), left)) = group.split_last() else {
                    continue;
                };
                let cells: Vec<Vec<u8>> = left
                    .iter()
                    .map(|(p, k)| {
                        let mut c = p.to_be_bytes().to_vec();
                        c.extend(k.iter().flatten());
                        c
                    })
                    .collect();
                up.push((self.put(&page(2, &cells, Some(*right), 0))?, key.clone()));
            }
            nodes = up;
        }
        Ok(nodes[0].0)
    }
}

/// Grupy po najwyżej `n + 1` węzłów, każda z co najmniej dwoma (węzeł pośredni musi mieć komórkę).
fn groups<T>(v: &[T], n: usize) -> Vec<&[T]> {
    let size = n.max(3) + 1;
    let mut out = Vec::new();
    let mut at = 0;
    while at < v.len() {
        let left = v.len() - at;
        let take = if left == size + 1 {
            size - 1
        } else {
            size.min(left)
        };
        out.push(&v[at..at + take]);
        at += take;
    }
    out
}

fn write_db(to: &mut dyn Sink, meta: &[(&str, String)], tiles: &[Piece]) -> Result<(), String> {
    to.write_all(&[0; PAGE]).map_err(io)?;
    let mut p = Pages { to, last: 1 };
    let info = p.table(
        &mut meta
            .iter()
            .map(|(k, v)| record(&[Cell::Text(k), Cell::Text(v)])),
    )?;
    let key = |t: &Piece| [t.z.into(), t.x.into(), t.y.into()].map(Cell::Int);
    let data = p.table(&mut tiles.iter().map(|t| {
        let [z, x, y] = key(t);
        record(&[z, x, y, Cell::Blob(&t.data)])
    }))?;
    let index = p.index(&mut tiles.iter().enumerate().map(|(i, t)| {
        let [z, x, y] = key(t);
        record(&[z, x, y, Cell::Int(i as u64 + 1)])
    }))?;
    let schema = [
        ("table", "metadata", "metadata", info, "CREATE TABLE metadata (name text, value text)"),
        ("table", "tiles", "tiles", data, "CREATE TABLE tiles (zoom_level integer, tile_column integer, tile_row integer, tile_data blob)"),
        ("index", "tile_index", "tiles", index, "CREATE UNIQUE INDEX tile_index ON tiles (zoom_level, tile_column, tile_row)"),
    ];
    let mut cells = Vec::new();
    for (i, (kind, name, table, root, sql)) in schema.iter().enumerate() {
        let r = record(&[
            Cell::Text(kind),
            Cell::Text(name),
            Cell::Text(table),
            Cell::Int((*root).into()),
            Cell::Text(sql),
        ]);
        cells.push(p.leaf_cell(i as u64 + 1, &r)?);
    }
    let mut first = page(13, &cells, None, 100);
    first[..16].copy_from_slice(b"SQLite format 3\0");
    first[16..18].copy_from_slice(&(PAGE as u16).to_be_bytes());
    first[18..24].copy_from_slice(&[1, 1, 0, 64, 32, 32]);
    for (at, v) in [
        (24, 1),
        (28, p.last),
        (40, 1),
        (44, 4),
        (56, 1),
        // Identyfikator formatu: „MPBX”.
        (68, 0x4d50_4258),
        (92, 1),
        (96, 3_045_000),
    ] {
        first[at..at + 4].copy_from_slice(&u32::to_be_bytes(v));
    }
    p.to.seek(std::io::SeekFrom::Start(0)).map_err(io)?;
    p.to.write_all(&first).map_err(io)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn varints_match_the_format() {
        let of = |v| {
            let mut o = vec![];
            varint(v, &mut o);
            o
        };
        assert_eq!(of(0), [0]);
        assert_eq!(of(127), [127]);
        assert_eq!(of(128), [0x81, 0]);
        assert_eq!(of(300), [0x82, 0x2c]);
        assert_eq!(of(1 << 21), [0x81, 0x80, 0x80, 0]);
    }

    /// Dużo kafli różnej wielkości: drzewa mają kilka poziomów, a treść strony nadmiarowe.
    #[test]
    fn database_with_many_tiles_is_sound() {
        for n in [1usize, 2, 180, 181, 5000, 60_000] {
            let side = (n as f64).sqrt().ceil() as u32;
            let tiles: Vec<Piece> = (0..n as u32)
                .map(|i| Piece {
                    z: 10,
                    x: i / side,
                    y: i % side,
                    data: vec![
                        (i % 251) as u8;
                        (i as usize * 37) % 9000 / if n > 5000 { 30 } else { 1 }
                    ],
                })
                .collect();
            let mut f = std::io::Cursor::new(Vec::new());
            write_db(
                &mut f,
                &[("name", "x".into()), ("format", "png".into())],
                &tiles,
            )
            .unwrap();
            let b = f.into_inner();
            assert_eq!(b.len() % PAGE, 0);
            // Niezależna kontrola: SQLite z biblioteki C.
            let path =
                std::env::temp_dir().join(format!("pikieta-mb-{}-{n}.mbtiles", std::process::id()));
            std::fs::write(&path, &b).unwrap();
            let db = rusqlite::Connection::open(&path).unwrap();
            let ok: String = db
                .query_row("PRAGMA integrity_check", [], |r| r.get(0))
                .unwrap();
            assert_eq!(ok, "ok", "{n} kafli");
            let count: i64 = db
                .query_row("SELECT count(*) FROM tiles", [], |r| r.get(0))
                .unwrap();
            assert_eq!(count, n as i64);
            let last = &tiles[n - 1];
            let data: Vec<u8> = db
                .query_row(
                    "SELECT tile_data FROM tiles WHERE zoom_level = 10 AND tile_column = ?1 AND tile_row = ?2",
                    [last.x, last.y],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(data, last.data);
            drop(db);
            std::fs::remove_file(path).unwrap();
        }
    }
}
