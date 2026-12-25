//! Spływ wody po modelu terenu: cieki, zlewnie i rastry pomocnicze. Do tego widoczność z punktów.
//!
//! Woda płynie z komórki do jednego sąsiada (D8), tego z największym spadkiem. Zagłębienia bez odpływu są
//! wypełniane do poziomu przelania (Priority-Flood, Barnes i in. 2014), a na płaskim woda idzie tą drogą, którą
//! zalewanie przyszło, więc każda komórka ma odpływ do brzegu rastra i nie ma pętli.

use std::cmp::Reverse;
use std::collections::{BinaryHeap, VecDeque};

use pikieta_grid::process;
use pikieta_grid::raster::fits;
use pikieta_grid::Raster;
use terrio::ops::{polygonize, viewshed};
use terrio::raster::{DataType, Raster as Pixels, RasterConfig, RasterData};
use terrio::vector::Coord;
use terrio::{FieldType, FieldValue, Geometry, Layer, RasterDataset};

use crate::shape::{columns, push, round, values};
use crate::{err, Run, CANCELLED};

/// Najwięcej komórek: spływ potrzebuje całego rastra w pamięci.
#[cfg(target_family = "wasm")]
const MOST: usize = 30_000_000;
#[cfg(not(target_family = "wasm"))]
const MOST: usize = 150_000_000;

/// Sąsiedzi od wschodu zgodnie z zegarem; numer to też kierunek spływu.
const AROUND: [(isize, isize); 8] = [
    (1, 0),
    (1, 1),
    (0, 1),
    (-1, 1),
    (-1, 0),
    (-1, -1),
    (0, -1),
    (1, -1),
];
/// Komórka bez odpływu: brzeg rastra.
const OUT: u8 = 8;
/// Komórka bez danych.
const VOID: u8 = 9;
const NODATA: f64 = -9999.0;

struct Terrain {
    cols: usize,
    rows: usize,
    /// Zachodni i północny brzeg, bok komórki na wschód i na południe.
    at: [f64; 4],
    /// Wysokości z pliku i po wypełnieniu zagłębień.
    raw: Vec<f32>,
    full: Vec<f32>,
    down: Vec<u8>,
    /// Kolejność od ujścia w górę: odpływ komórki zawsze stoi wcześniej.
    order: Vec<u32>,
}

/// Liczba porównywalna w kolejce.
#[derive(PartialEq, Clone, Copy)]
struct Level(f32);
impl Eq for Level {}
impl PartialOrd for Level {
    fn partial_cmp(&self, o: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for Level {
    fn cmp(&self, o: &Self) -> std::cmp::Ordering {
        self.0.total_cmp(&o.0)
    }
}

impl Terrain {
    fn new(r: &mut Raster, band: usize, stop: &dyn Fn() -> bool) -> Result<Self, String> {
        let ds = r.whole()?;
        let (cols, rows) = (ds.raster.cols, ds.raster.rows);
        if cols * rows > MOST {
            return Err(format!(
                "Spływ wody trzyma cały raster w pamięci: {} mln komórek to za dużo (najwyżej {} mln). Przytnij go do zlewni albo zwiększ komórkę.",
                cols * rows / 1_000_000,
                MOST / 1_000_000
            ));
        }
        let g = ds.geo_transform();
        if g[2] != 0.0 || g[4] != 0.0 || g[1] <= 0.0 || g[5] >= 0.0 {
            return Err(
                "Raster jest obrócony. Przelicz go najpierw narzędziem „Zmiana układu rastra”."
                    .into(),
            );
        }
        if r.crs().is_geographic() {
            return Err(
                "Raster jest w stopniach. Przelicz go najpierw do układu w metrach (Zmiana układu rastra)."
                    .into(),
            );
        }
        let no = ds.band_nodata(band);
        let raw: Vec<f32> = ds
            .raster
            .band_to_vec_f64(band - 1)
            .iter()
            .map(|v| {
                if Some(*v) == no || !v.is_finite() {
                    f32::NAN
                } else {
                    *v as f32
                }
            })
            .collect();
        drop(ds);
        let mut t = Terrain {
            cols,
            rows,
            at: [g[0], g[3], g[1], -g[5]],
            full: raw.clone(),
            down: vec![VOID; raw.len()],
            order: Vec::with_capacity(raw.len()),
            raw,
        };
        t.flood(stop)?;
        Ok(t)
    }

    fn near(&self, i: usize, d: usize) -> Option<usize> {
        let (dc, dr) = AROUND[d];
        let c = (i % self.cols).checked_add_signed(dc)?;
        let r = (i / self.cols).checked_add_signed(dr)?;
        (c < self.cols && r < self.rows).then(|| r * self.cols + c)
    }

    fn step(&self, d: usize) -> f64 {
        let (dc, dr) = AROUND[d];
        (dc as f64 * self.at[2]).hypot(dr as f64 * self.at[3])
    }

    fn flood(&mut self, stop: &dyn Fn() -> bool) -> Result<(), String> {
        let mut heap: BinaryHeap<Reverse<(Level, u32)>> = BinaryHeap::new();
        // Zagłębienie zalewa się bez kolejki priorytetowej: jego komórki mają ten sam poziom.
        let mut pit: VecDeque<u32> = VecDeque::new();
        for i in 0..self.raw.len() {
            if self.raw[i].is_nan() {
                continue;
            }
            let edge = (0..8).any(|d| self.near(i, d).is_none_or(|n| self.raw[n].is_nan()));
            if edge {
                self.down[i] = OUT;
                heap.push(Reverse((Level(self.raw[i]), i as u32)));
            }
        }
        if heap.is_empty() {
            return Err("Raster nie ma danych.".into());
        }
        while let Some(i) = pit.pop_front().or_else(|| heap.pop().map(|v| v.0 .1)) {
            if self.order.len().is_multiple_of(1 << 20) && stop() {
                return Err(CANCELLED.into());
            }
            self.order.push(i);
            let i = i as usize;
            let z = self.full[i];
            for d in 0..8 {
                let Some(n) = self.near(i, d) else { continue };
                if self.down[n] != VOID || self.raw[n].is_nan() {
                    continue;
                }
                self.down[n] = ((d + 4) % 8) as u8;
                if self.raw[n] <= z {
                    self.full[n] = z;
                    pit.push_back(n as u32);
                } else {
                    heap.push(Reverse((Level(self.raw[n]), n as u32)));
                }
            }
        }
        // Tam, gdzie jest spadek, woda płynie najstromiej; niższa komórka stoi w kolejności wcześniej.
        for i in 0..self.raw.len() {
            if self.down[i] == VOID {
                continue;
            }
            let mut best = (0.0, self.down[i]);
            for d in 0..8 {
                if let Some(n) = self.near(i, d).filter(|n| self.down[*n] != VOID) {
                    let drop = f64::from(self.full[i] - self.full[n]) / self.step(d);
                    if drop > best.0 {
                        best = (drop, d as u8);
                    }
                }
            }
            self.down[i] = best.1;
        }
        Ok(())
    }

    fn next(&self, i: usize) -> Option<usize> {
        let d = self.down[i];
        (d < OUT).then(|| self.near(i, usize::from(d))).flatten()
    }

    /// Liczba komórek, z których woda płynie przez daną (razem z nią).
    fn gather(&self) -> Vec<u32> {
        let mut n = vec![1u32; self.raw.len()];
        for &i in self.order.iter().rev() {
            if let Some(d) = self.next(i as usize) {
                n[d] += n[i as usize];
            }
        }
        n
    }

    fn cell(&self) -> f64 {
        self.at[2] * self.at[3]
    }

    fn place(&self, i: usize) -> [f64; 2] {
        [
            self.at[0] + ((i % self.cols) as f64 + 0.5) * self.at[2],
            self.at[1] - ((i / self.cols) as f64 + 0.5) * self.at[3],
        ]
    }

    /// Raster na tej samej siatce; `cut`: wycinek `[kolumna, wiersz, kolumny, wiersze]`.
    fn raster(
        &self,
        data: RasterData,
        kind: DataType,
        no: f64,
        cut: [usize; 4],
    ) -> Result<RasterDataset, String> {
        let [c, r, cols, rows] = cut;
        let cfg = RasterConfig {
            cols,
            rows,
            bands: 1,
            cell_size: self.at[2],
            nodata: no,
            data_type: kind,
            ..Default::default()
        };
        let px = Pixels::from_data_native(cfg, data).map_err(|e| e.to_string())?;
        let mut ds = RasterDataset::new(px, true);
        ds.set_geo_transform([
            self.at[0] + c as f64 * self.at[2],
            self.at[2],
            0.0,
            self.at[1] - r as f64 * self.at[3],
            0.0,
            -self.at[3],
        ]);
        Ok(ds)
    }
    fn whole(&self) -> [usize; 4] {
        [0, 0, self.cols, self.rows]
    }
}

fn threshold(r: &Run, t: &Terrain) -> Result<u32, String> {
    let ha = r.number("prog");
    if ha <= 0.0 {
        return Err("Najmniejsza zlewnia: podaj wartość większą od zera.".into());
    }
    Ok((ha * 10_000.0 / t.cell()).ceil().clamp(1.0, 4e9) as u32)
}

fn terrain(r: &mut Run) -> Result<Terrain, String> {
    let (band, stop) = (r.band()?, r.stop);
    Terrain::new(r.raster("raster")?, band, stop)
}

/// Odcinki cieków: komórka, w której się zaczyna, i liczba cieków, które do niej wpadają.
struct Net {
    /// Liczba dopływów komórki cieku; `u8::MAX` poza ciekiem.
    joins: Vec<u8>,
    rank: Vec<u8>,
}

fn net(t: &Terrain, count: &[u32], least: u32) -> Net {
    let on = |i: usize| t.down[i] != VOID && count[i] >= least;
    let mut joins: Vec<u8> = (0..count.len())
        .map(|i| if on(i) { 0 } else { u8::MAX })
        .collect();
    let mut rank = vec![0u8; count.len()];
    // Rząd według Strahlera: dwa cieki tego samego rzędu dają następny.
    let mut same = vec![0u8; count.len()];
    for &i in t.order.iter().rev() {
        let i = i as usize;
        if joins[i] == u8::MAX {
            continue;
        }
        rank[i] = match (joins[i], same[i]) {
            (0, _) => 1,
            (_, n) if n > 1 => rank[i] + 1,
            _ => rank[i],
        };
        if let Some(d) = t.next(i) {
            joins[d] += 1;
            match rank[i].cmp(&rank[d]) {
                std::cmp::Ordering::Greater => (rank[d], same[d]) = (rank[i], 1),
                std::cmp::Ordering::Equal => same[d] += 1,
                std::cmp::Ordering::Less => {}
            }
        }
    }
    Net { joins, rank }
}

pub fn streams(r: &mut Run) -> Result<Layer, String> {
    let t = terrain(r)?;
    let least = threshold(r, &t)?;
    let count = t.gather();
    let n = net(&t, &count, least);
    let mut out = Layer::new("cieki");
    columns(
        &mut out,
        &[
            ("rzad", FieldType::Integer),
            ("dlugosc_m", FieldType::Float),
            ("h_gora", FieldType::Float),
            ("h_dol", FieldType::Float),
            ("spadek_proc", FieldType::Float),
            ("zlewnia_ha", FieldType::Float),
        ],
    );
    for start in 0..count.len() {
        // Odcinek zaczyna się u źródła albo w ujściu dopływu.
        if n.joins[start] == u8::MAX || n.joins[start] == 1 {
            continue;
        }
        let (mut path, mut i, mut last, mut long) = (vec![start], start, start, 0.0);
        while let Some(d) = t.next(i) {
            long += t.step(usize::from(t.down[i]));
            path.push(d);
            i = d;
            if n.joins[d] > 1 {
                break;
            }
            last = d;
        }
        if path.len() < 2 {
            continue;
        }
        let (top, low) = (f64::from(t.full[start]), f64::from(t.full[i]));
        let line = path
            .iter()
            .map(|i| {
                let [x, y] = t.place(*i);
                Coord::xyz(x, y, round(f64::from(t.full[*i])))
            })
            .collect();
        push(
            &mut out,
            Some(Geometry::LineString(line)),
            vec![
                FieldValue::Integer(n.rank[start].into()),
                FieldValue::Float(round(long)),
                FieldValue::Float(round(top)),
                FieldValue::Float(round(low)),
                FieldValue::Float(round((top - low) / long * 100.0)),
                FieldValue::Float(round(f64::from(count[last]) * t.cell() / 10_000.0)),
            ],
        );
    }
    if out.features.is_empty() {
        r.note("Żadna zlewnia nie ma tylu hektarów. Zmniejsz próg".into());
    }
    r.raster("raster")?.crs().apply_to_layer(&mut out);
    Ok(out)
}

/// Wieloboki komórek o tej samej liczbie; zero pominięte.
fn outlines(ds: &RasterDataset) -> Result<Vec<(usize, Geometry)>, String> {
    let o = polygonize::PolygonizeOptions {
        field_name: "nr".into(),
        connectedness8: true,
        ..Default::default()
    };
    let l = polygonize::polygonize(ds, &o).map_err(err)?;
    Ok(l.features
        .into_iter()
        .filter_map(|f| {
            let n = match f.attributes.first()? {
                FieldValue::Integer(n) => *n as usize,
                FieldValue::Float(n) => *n as usize,
                _ => return None,
            };
            Some((n, f.geometry?))
        })
        .collect())
}

pub fn basins(r: &mut Run) -> Result<Layer, String> {
    let t = terrain(r)?;
    if !r.layers.iter().any(|(p, _)| p == "punkty") {
        return parts(r, &t);
    }
    let l = terrio::ops::geometry::singleparts(&r.layer("punkty")?);
    let count = t.gather();
    let epsg = r.epsg;
    let xy: Vec<[f64; 2]> = l
        .features
        .iter()
        .map(|f| match &f.geometry {
            Some(Geometry::Point(c)) => [c.x, c.y],
            _ => [f64::NAN; 2],
        })
        .collect();
    let at = r.raster("raster")?.cells_of(&xy, epsg)?;
    let reach = r.number("promien");
    let mut out = crate::shape::like(&l);
    columns(
        &mut out,
        &[
            ("pow_ha", FieldType::Float),
            ("h_min", FieldType::Float),
            ("h_max", FieldType::Float),
            ("h_sr", FieldType::Float),
            ("droga_m", FieldType::Float),
            ("spadek_proc", FieldType::Float),
        ],
    );
    let (mut lost, mut cut) = (0, 0);
    let mut far = vec![0f32; count.len()];
    for (f, at) in l.features.iter().zip(at) {
        if (r.stop)() {
            return Err(CANCELLED.into());
        }
        let start = at.and_then(|[c, w]| mouth(&t, &count, c, w, reach));
        let Some(start) = start else {
            lost += 1;
            continue;
        };
        // Od ujścia w górę: komórki, z których woda tu spływa, z długością drogi.
        let mut found = vec![start as u32];
        far[start] = 0.0;
        let (mut k, mut edge) = (0, false);
        let mut top = start;
        while k < found.len() {
            let i = found[k] as usize;
            k += 1;
            if far[i] > far[top] {
                top = i;
            }
            for d in 0..8 {
                match t.near(i, d).filter(|n| t.down[*n] != VOID) {
                    Some(n) if usize::from(t.down[n]) == (d + 4) % 8 => {
                        far[n] = far[i] + t.step(d) as f32;
                        found.push(n as u32);
                    }
                    Some(_) => {}
                    None => edge = true,
                }
            }
        }
        cut += usize::from(edge);
        let (mut b, mut h) = ([usize::MAX, usize::MAX, 0, 0], [f64::MAX, f64::MIN, 0.0]);
        for &i in &found {
            let (c, w) = (i as usize % t.cols, i as usize / t.cols);
            b = [b[0].min(c), b[1].min(w), b[2].max(c), b[3].max(w)];
            let z = f64::from(t.raw[i as usize]);
            h = [h[0].min(z), h[1].max(z), h[2] + z];
        }
        let size = [b[0], b[1], b[2] - b[0] + 1, b[3] - b[1] + 1];
        let mut px = vec![0u8; size[2] * size[3]];
        for &i in &found {
            let (c, w) = (i as usize % t.cols - b[0], i as usize / t.cols - b[1]);
            px[w * size[2] + c] = 1;
        }
        let shape = outlines(&t.raster(RasterData::U8(px), DataType::U8, 0.0, size)?)?;
        let area = found.len() as f64 * t.cell() / 10_000.0;
        let way = f64::from(far[top]);
        let fall = f64::from(t.full[top] - t.full[start]) / way.max(1e-9) * 100.0;
        for (_, g) in shape {
            let mut v = values(&l, f);
            v.extend(
                [
                    area,
                    h[0],
                    h[1],
                    h[2] / found.len() as f64,
                    way,
                    if way > 0.0 { fall } else { 0.0 },
                ]
                .map(|v| FieldValue::Float(round(v))),
            );
            push(&mut out, Some(g), v);
        }
    }
    if lost > 0 {
        r.note(format!("Punkty poza rastrem albo bez danych: {lost}"));
    }
    if cut > 0 {
        r.note(format!(
            "Zlewnie, które dochodzą do brzegu rastra i mogą być niepełne: {cut}"
        ));
    }
    r.raster("raster")?.crs().apply_to_layer(&mut out);
    Ok(out)
}

/// Komórka ujścia: w promieniu `reach` ta, przez którą płynie najwięcej wody.
fn mouth(t: &Terrain, count: &[u32], c: f64, r: f64, reach: f64) -> Option<usize> {
    let span = |cell: f64| (reach / cell).floor() as isize;
    let (sc, sr) = (span(t.at[2]), span(t.at[3]));
    let (c, r) = (
        (c as usize).min(t.cols - 1) as isize,
        (r as usize).min(t.rows - 1) as isize,
    );
    let mut best = None;
    for dr in -sr..=sr {
        for dc in -sc..=sc {
            if (dc as f64 * t.at[2]).hypot(dr as f64 * t.at[3]) > reach.max(0.0) {
                continue;
            }
            let (x, y) = (c + dc, r + dr);
            if x < 0 || y < 0 || x >= t.cols as isize || y >= t.rows as isize {
                continue;
            }
            let i = y as usize * t.cols + x as usize;
            if t.down[i] != VOID && best.is_none_or(|b: usize| count[i] > count[b]) {
                best = Some(i);
            }
        }
    }
    best
}

/// Zlewnie cząstkowe: każda komórka należy do odcinka cieku, do którego spływa.
fn parts(r: &mut Run, t: &Terrain) -> Result<Layer, String> {
    let least = threshold(r, t)?;
    let count = t.gather();
    let n = net(t, &count, least);
    let mut label = vec![0u32; count.len()];
    let mut ranks = vec![0u8];
    let mut sizes = vec![0u32];
    for &i in &t.order {
        let i = i as usize;
        let d = t.next(i);
        // Nowy odcinek zaczyna się (od dołu) u ujścia do rastra albo tuż nad połączeniem cieków.
        let fresh = n.joins[i] != u8::MAX && d.is_none_or(|d| n.joins[d] > 1);
        label[i] = if fresh {
            ranks.push(n.rank[i]);
            sizes.push(0);
            ranks.len() as u32 - 1
        } else {
            d.map_or(0, |d| label[d])
        };
        sizes[label[i] as usize] += 1;
    }
    if ranks.len() < 2 {
        return Err("Żadna zlewnia nie ma tylu hektarów. Zmniejsz próg.".into());
    }
    let mut out = Layer::new("zlewnie");
    columns(
        &mut out,
        &[
            ("nr", FieldType::Integer),
            ("rzad", FieldType::Integer),
            ("pow_ha", FieldType::Float),
        ],
    );
    let ds = t.raster(RasterData::U32(label), DataType::U32, 0.0, t.whole())?;
    for (k, g) in outlines(&ds)? {
        if k == 0 {
            continue;
        }
        push(
            &mut out,
            Some(g),
            vec![
                FieldValue::Integer(k as i64),
                FieldValue::Integer(ranks[k].into()),
                FieldValue::Float(round(f64::from(sizes[k]) * t.cell() / 10_000.0)),
            ],
        );
    }
    r.raster("raster")?.crs().apply_to_layer(&mut out);
    Ok(out)
}

pub fn flow(r: &mut Run) -> Result<process::Made, String> {
    let t = terrain(r)?;
    let n = t.raw.len();
    let none = |i: usize| t.down[i] == VOID;
    let v: Vec<f32> = match r.text("wynik") {
        "wypelniony" => t.full.clone(),
        "zaglebienia" => (0..n).map(|i| t.full[i] - t.raw[i]).collect(),
        "kierunek" => (0..n)
            .map(|i| {
                // Azymut spływu w stopniach: 0 na północ, w prawo; −1 u ujścia.
                match t.down[i] {
                    d @ 0..=7 => (90.0 + f32::from(d) * 45.0) % 360.0,
                    _ => -1.0,
                }
            })
            .collect(),
        _ => {
            let c = t.gather();
            (0..n)
                .map(|i| (f64::from(c[i]) * t.cell()) as f32)
                .collect()
        }
    };
    let v = v
        .into_iter()
        .enumerate()
        .map(|(i, v)| if none(i) { NODATA as f32 } else { v })
        .collect();
    let mut ds = t.raster(RasterData::F32(v), DataType::F32, NODATA, t.whole())?;
    let out = r.out;
    ds.raster.crs = r.raster("raster")?.crs().to_crs_info();
    process::finish(&ds, out)
}

/// Z ilu punktów widać komórkę.
pub fn visible(r: &mut Run) -> Result<process::Made, String> {
    let l = r.layer("punkty")?;
    let band = r.band()?;
    let epsg = r.epsg;
    let xy: Vec<[f64; 2]> = l
        .features
        .iter()
        .flat_map(|f| f.geometry.iter().flat_map(|g| g.all_coords()))
        .map(|c| [c.x, c.y])
        .collect();
    if xy.len() > 255 {
        return Err("Punktów obserwacji może być najwyżej 255.".into());
    }
    let (eye, target, reach) = (r.number("oko"), r.number("cel"), r.number("zasieg"));
    let raster = r.raster("raster")?;
    let at = raster.cells_of(&xy, epsg)?;
    let mut ds = raster.whole()?;
    let (cols, rows) = (ds.raster.cols, ds.raster.rows);
    fits(cols, rows, 4)?;
    let no = ds.band_nodata(band);
    let z = ds.raster.band_to_vec_f64(band - 1);
    let gone: Vec<bool> = z.iter().map(|v| Some(*v) == no || !v.is_finite()).collect();
    let low = z
        .iter()
        .zip(&gone)
        .filter(|(_, g)| !**g)
        .fold(f64::INFINITY, |a, (v, _)| a.min(*v));
    if low.is_infinite() {
        return Err("Raster nie ma danych.".into());
    }
    let g = ds.geo_transform();
    // Miejsca bez danych niczego nie zasłaniają.
    let filled = z
        .iter()
        .zip(&gone)
        .map(|(v, g)| if *g { low } else { *v })
        .collect();
    let cfg = RasterConfig {
        cols,
        rows,
        bands: 1,
        cell_size: g[1],
        nodata: f64::NAN,
        data_type: DataType::F64,
        ..Default::default()
    };
    let mut dem = RasterDataset::new(
        Pixels::from_data_native(cfg, RasterData::F64(filled)).map_err(|e| e.to_string())?,
        false,
    );
    dem.set_geo_transform(g);
    dem.raster.crs = raster.crs().to_crs_info();
    let mut seen = vec![0u8; cols * rows];
    let (mut lost, mut used) = (0, 0);
    for p in at {
        if (r.stop)() {
            return Err(CANCELLED.into());
        }
        let Some([c, w]) = p.filter(|[c, w]| {
            let i = (*w as usize).min(rows - 1) * cols + (*c as usize).min(cols - 1);
            !gone[i]
        }) else {
            lost += 1;
            continue;
        };
        used += 1;
        let o = viewshed::ViewshedOptions {
            observer_x: g[0] + c * g[1],
            observer_y: g[3] + w * g[5],
            observer_height: eye,
            target_height: target,
            max_distance: reach,
            ..Default::default()
        };
        let v = viewshed::viewshed(&dem, &o).map_err(err)?;
        let vg = v.geo_transform();
        let (c0, r0) = (
            ((vg[0] - g[0]) / g[1]).round() as usize,
            ((vg[3] - g[3]) / g[5]).round() as usize,
        );
        for (k, x) in v.raster.band_to_vec_f64(0).iter().enumerate() {
            if *x > 0.0 {
                let (c, w) = (c0 + k % v.raster.cols, r0 + k / v.raster.cols);
                if c < cols && w < rows {
                    seen[w * cols + c] += 1;
                }
            }
        }
    }
    if used == 0 {
        return Err("Żaden punkt nie leży na rastrze.".into());
    }
    if lost > 0 {
        r.note(format!("Punkty poza rastrem albo bez danych: {lost}"));
    }
    let n = seen
        .iter()
        .zip(&gone)
        .filter(|(s, g)| **s > 0 && !**g)
        .count();
    r.note(format!(
        "Widać {} ha",
        format!("{:.2}", n as f64 * (g[1] * g[5]).abs() / 10_000.0).replace('.', ",")
    ));
    let v = seen
        .iter()
        .zip(&gone)
        .map(|(s, g)| if *g { NODATA as f32 } else { f32::from(*s) })
        .collect();
    let cfg = RasterConfig {
        cols,
        rows,
        bands: 1,
        cell_size: g[1],
        nodata: NODATA,
        data_type: DataType::F32,
        ..Default::default()
    };
    ds = RasterDataset::new(
        Pixels::from_data_native(cfg, RasterData::F32(v)).map_err(|e| e.to_string())?,
        true,
    );
    ds.set_geo_transform(g);
    ds.raster.crs = r.raster("raster")?.crs().to_crs_info();
    process::finish(&ds, r.out)
}
