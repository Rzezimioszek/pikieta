//! Kriging zwyczajny: interpolacja, która wagi punktów bierze ze zmienności samych danych (wariogramu), razem
//! z oceną dokładności w każdym miejscu.

use pikieta_grid::process;
use pikieta_grid::raster::fits;
use rstar::primitives::GeomWithData;
use rstar::RTree;
use terrio::raster::{CrsInfo, DataType, Raster as Pixels, RasterConfig, RasterData};
use terrio::RasterDataset;

use crate::graph::{dist, P};
use crate::{join, shape, Run, CANCELLED};

const NODATA: f64 = -9999.0;
/// Tyle punktów najwyżej bierze udział w liczeniu wariogramu i w kontroli.
const SAMPLE: usize = 1500;
const LAGS: usize = 15;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Model {
    Spherical,
    Exponential,
    Gaussian,
    Linear,
}
impl Model {
    fn name(self) -> &'static str {
        match self {
            Model::Spherical => "sferyczny",
            Model::Exponential => "wykładniczy",
            Model::Gaussian => "gaussowski",
            Model::Linear => "liniowy",
        }
    }
    /// Kształt od 0 do 1; zasięg wykładniczego i gaussowskiego to odległość, przy której mają 95%.
    fn shape(self, h: f64, range: f64) -> f64 {
        let t = h / range;
        match self {
            Model::Spherical if t >= 1.0 => 1.0,
            Model::Spherical => 1.5 * t - 0.5 * t * t * t,
            Model::Exponential => 1.0 - (-3.0 * t).exp(),
            Model::Gaussian => 1.0 - (-3.0 * t * t).exp(),
            Model::Linear => t,
        }
    }
}

/// Wariogram: o ile średnio różnią się wartości w punktach odległych o `h` (połowa kwadratu różnicy).
#[derive(Clone, Copy, Debug)]
pub struct Variogram {
    pub model: Model,
    pub nugget: f64,
    /// Przyrost ponad efekt samorodka.
    pub sill: f64,
    pub range: f64,
}
impl Variogram {
    pub fn at(&self, h: f64) -> f64 {
        if h <= 0.0 {
            0.0
        } else {
            self.nugget + self.sill * self.model.shape(h, self.range)
        }
    }
}

/// Wariogram doświadczalny: średnia odległość, połowa średniego kwadratu różnic i liczba par w przedziale.
fn experimental(p: &[P], z: &[f64]) -> Vec<(f64, f64, f64)> {
    let step = p.len().div_ceil(SAMPLE);
    let list: Vec<usize> = (0..p.len()).step_by(step).collect();
    let b = p
        .iter()
        .fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |b, p| {
            [
                b[0].min(p[0]),
                b[1].min(p[1]),
                b[2].max(p[0]),
                b[3].max(p[1]),
            ]
        });
    // Do połowy przekątnej: dalej par jest mało i pochodzą tylko z brzegów.
    let most = dist([b[0], b[1]], [b[2], b[3]]) / 2.0;
    let mut bins = vec![(0.0, 0.0, 0.0); LAGS];
    for (k, &i) in list.iter().enumerate() {
        for &j in &list[k + 1..] {
            let d = dist(p[i], p[j]);
            if d < most {
                let n = ((d / most * LAGS as f64) as usize).min(LAGS - 1);
                let s = &mut bins[n];
                s.0 += d;
                s.1 += (z[i] - z[j]).powi(2) / 2.0;
                s.2 += 1.0;
            }
        }
    }
    bins.into_iter()
        .filter(|b| b.2 > 0.0)
        .map(|b| (b.0 / b.2, b.1 / b.2, b.2))
        .collect()
}

/// Najlepsze dopasowanie modelu: zasięg z siatki wartości, samorodek i próg metodą najmniejszych kwadratów
/// z wagami liczba par / h² (bliskie pary mówią najwięcej). Drugi wynik: ważona suma kwadratów odchyłek.
fn fit(e: &[(f64, f64, f64)], model: Model) -> Option<(Variogram, f64)> {
    let most = e.iter().map(|b| b.0).fold(0.0, f64::max);
    if most <= 0.0 {
        return None;
    }
    let ranges: Vec<f64> = if model == Model::Linear {
        vec![most]
    } else {
        (0..60)
            .map(|i| most / 20.0 * 40f64.powf(i as f64 / 59.0))
            .collect()
    };
    let mut best: Option<(Variogram, f64)> = None;
    for range in ranges {
        let (mut s, mut sx, mut sy, mut sxx, mut sxy) = (0.0, 0.0, 0.0, 0.0, 0.0);
        for (h, g, n) in e {
            let (w, x) = (n / (h * h), model.shape(*h, range));
            s += w;
            sx += w * x;
            sy += w * g;
            sxx += w * x * x;
            sxy += w * x * g;
        }
        let d = s * sxx - sx * sx;
        let (mut nugget, mut sill) = if d.abs() > 1e-12 * s * sxx {
            ((sxx * sy - sx * sxy) / d, (s * sxy - sx * sy) / d)
        } else {
            (0.0, sxy / sxx)
        };
        // Ujemny samorodek albo próg nie ma sensu: zostaje jednoparametrowe dopasowanie.
        if nugget < 0.0 {
            (nugget, sill) = (0.0, sxy / sxx);
        }
        if sill < 0.0 {
            (nugget, sill) = (sy / s, 0.0);
        }
        let v = Variogram {
            model,
            nugget,
            sill,
            range,
        };
        let miss: f64 = e
            .iter()
            .map(|(h, g, n)| n / (h * h) * (v.at(*h) - g).powi(2))
            .sum();
        if best.is_none_or(|b| miss < b.1) {
            best = Some((v, miss));
        }
    }
    best
}

/// Układ równań krigingu dla jednego zestawu sąsiadów, rozłożony raz i używany dla wielu miejsc.
struct System {
    around: Vec<usize>,
    lu: Vec<f64>,
    order: Vec<usize>,
}
impl System {
    fn new(around: Vec<usize>, p: &[P], v: &Variogram) -> Option<Self> {
        let n = around.len() + 1;
        let mut a = vec![0.0; n * n];
        for i in 0..n - 1 {
            for j in 0..i {
                let g = v.at(dist(p[around[i]], p[around[j]]));
                a[i * n + j] = g;
                a[j * n + i] = g;
            }
            a[i * n + n - 1] = 1.0;
            a[(n - 1) * n + i] = 1.0;
        }
        let mut order: Vec<usize> = (0..n).collect();
        for k in 0..n {
            let best = (k..n).max_by(|i, j| {
                a[order[*i] * n + k]
                    .abs()
                    .total_cmp(&a[order[*j] * n + k].abs())
            })?;
            order.swap(k, best);
            let pivot = a[order[k] * n + k];
            if pivot.abs() < 1e-300 {
                return None;
            }
            for i in k + 1..n {
                let m = a[order[i] * n + k] / pivot;
                a[order[i] * n + k] = m;
                if m != 0.0 {
                    for j in k + 1..n {
                        a[order[i] * n + j] -= m * a[order[k] * n + j];
                    }
                }
            }
        }
        Some(System {
            around,
            lu: a,
            order,
        })
    }

    /// Wartość i wariancja w punkcie.
    fn at(&self, q: P, p: &[P], z: &[f64], v: &Variogram, x: &mut Vec<f64>) -> (f64, f64) {
        let n = self.around.len() + 1;
        let right = |i: usize| {
            if i + 1 == n {
                1.0
            } else {
                v.at(dist(q, p[self.around[i]]))
            }
        };
        x.clear();
        for i in 0..n {
            let row = &self.lu[self.order[i] * n..][..n];
            let s: f64 = row[..i].iter().zip(x.iter()).map(|(a, b)| a * b).sum();
            x.push(right(self.order[i]) - s);
        }
        for i in (0..n).rev() {
            let row = &self.lu[self.order[i] * n..][..n];
            let s: f64 = (i + 1..n).map(|j| row[j] * x[j]).sum();
            x[i] = (x[i] - s) / row[i];
        }
        let value = self
            .around
            .iter()
            .zip(x.iter())
            .map(|(i, w)| z[*i] * w)
            .sum();
        let variance: f64 = (0..n).map(|i| x[i] * right(i)).sum();
        (value, variance.max(0.0))
    }
}

pub struct Kriging {
    p: Vec<P>,
    z: Vec<f64>,
    pub v: Variogram,
    tree: RTree<GeomWithData<P, usize>>,
    most: usize,
    last: Option<System>,
    x: Vec<f64>,
}
impl Kriging {
    pub fn new(p: Vec<P>, z: Vec<f64>, mut v: Variogram, most: usize) -> Self {
        // Gładki model bez samorodka daje układ bliski osobliwemu: najmniejsza domieszka to naprawia.
        if v.model == Model::Gaussian {
            v.nugget = v.nugget.max(v.sill * 1e-4);
        }
        // Wartości wszędzie takie same: dowolny wariogram daje średnią.
        if v.nugget + v.sill <= 0.0 {
            v.sill = 1.0;
        }
        let tree = RTree::bulk_load(
            p.iter()
                .enumerate()
                .map(|(i, p)| GeomWithData::new(*p, i))
                .collect(),
        );
        Kriging {
            p,
            z,
            v,
            tree,
            most,
            last: None,
            x: Vec::new(),
        }
    }

    /// Wartość, odchylenie standardowe i odległość do najbliższego punktu; `without` pomija punkt (kontrola).
    pub fn at(&mut self, q: P, without: Option<usize>) -> Option<(f64, f64, f64)> {
        let (mut around, mut near) = (Vec::with_capacity(self.most), f64::INFINITY);
        for x in self.tree.nearest_neighbor_iter(q) {
            if Some(x.data) == without {
                continue;
            }
            near = near.min(dist(q, *x.geom()));
            around.push(x.data);
            if around.len() == self.most {
                break;
            }
        }
        around.sort_unstable();
        if self.last.as_ref().is_none_or(|s| s.around != around) {
            self.last = Some(System::new(around, &self.p, &self.v)?);
        }
        let s = self.last.as_ref()?;
        let (value, variance) = s.at(q, &self.p, &self.z, &self.v, &mut self.x);
        Some((value, variance.sqrt(), near))
    }
}

/// Punkty z wartościami; powtórzone w tym samym miejscu są uśredniane.
fn points(r: &mut Run) -> Result<(Vec<P>, Vec<f64>), String> {
    let l = r.layer("warstwa")?;
    let by = if r.text("pole").is_empty() {
        Vec::new()
    } else {
        join::numbers(&l, r.field(&l, "pole")?)
    };
    let mut at: std::collections::HashMap<(i64, i64), usize> = Default::default();
    let (mut p, mut z, mut n): (Vec<P>, Vec<f64>, Vec<f64>) = Default::default();
    let mut lost = 0;
    for (i, f) in l.features.iter().enumerate() {
        for c in f.geometry.iter().flat_map(|g| g.all_coords()) {
            let v = if by.is_empty() { c.z } else { by[i] };
            let Some(v) = v.filter(|v| v.is_finite()) else {
                lost += 1;
                continue;
            };
            // Milimetr: bliższe punkty to ten sam pomiar, a układ równań z nimi byłby osobliwy.
            let key = ((c.x * 1000.0).round() as i64, (c.y * 1000.0).round() as i64);
            let k = *at.entry(key).or_insert_with(|| {
                p.push([c.x, c.y]);
                z.push(0.0);
                n.push(0.0);
                p.len() - 1
            });
            z[k] += v;
            n[k] += 1.0;
        }
    }
    let same = n.iter().filter(|n| **n > 1.0).count();
    for (z, n) in z.iter_mut().zip(&n) {
        *z /= n;
    }
    if lost > 0 {
        r.note(format!("Punkty bez wartości, pominięte: {lost}"));
    }
    if same > 0 {
        r.note(format!("Miejsca z kilkoma punktami, uśrednione: {same}"));
    }
    if p.len() < 5 {
        return Err("Kriging potrzebuje co najmniej pięciu punktów z wartością.".into());
    }
    Ok((p, z))
}

fn pl(v: f64) -> String {
    // Cztery cyfry znaczące.
    let d = (3 - v.abs().max(1e-9).log10().floor() as i32).clamp(0, 6) as usize;
    format!("{v:.d$}").replace('.', ",")
}

pub fn kriging(r: &mut Run) -> Result<process::Made, String> {
    let (p, z) = points(r)?;
    let e = experimental(&p, &z);
    let models: Vec<Model> = match r.text("model") {
        "sferyczny" => vec![Model::Spherical],
        "wykladniczy" => vec![Model::Exponential],
        "gaussowski" => vec![Model::Gaussian],
        "liniowy" => vec![Model::Linear],
        _ => vec![Model::Spherical, Model::Exponential, Model::Gaussian],
    };
    let (v, _) = models
        .into_iter()
        .filter_map(|m| fit(&e, m))
        .min_by(|a, b| a.1.total_cmp(&b.1))
        .ok_or("Punkty leżą w jednym miejscu.")?;
    let most = (r.number("sasiadow") as usize).clamp(3, 100).min(p.len());
    r.note(if v.model == Model::Linear {
        format!(
            "Wariogram liniowy: samorodek {}, przyrost {} na 100 m",
            pl(v.nugget),
            pl(v.sill / v.range * 100.0)
        )
    } else {
        format!(
            "Wariogram {}: samorodek {}, próg {}, zasięg {} m",
            v.model.name(),
            pl(v.nugget),
            pl(v.nugget + v.sill),
            pl(v.range)
        )
    });
    let mut k = Kriging::new(p, z, v, most);

    // Kontrola: każdy punkt policzony z pozostałych.
    let step = k.p.len().div_ceil(SAMPLE);
    let (mut sum, mut worst, mut n) = (0.0, 0.0f64, 0.0);
    for i in (0..k.p.len()).step_by(step) {
        if let Some((value, ..)) = k.at(k.p[i], Some(i)) {
            let d = value - k.z[i];
            sum += d * d;
            worst = worst.max(d.abs());
            n += 1.0;
        }
    }
    if n > 0.0 {
        r.note(format!(
            "Kontrola (punkt liczony z pozostałych): błąd średni {}, największy {}",
            pl((sum / n).sqrt()),
            pl(worst)
        ));
    }

    let cell = r.number("komorka");
    if cell <= 0.0 {
        return Err("Komórka musi być większa od zera.".into());
    }
    let area = match r.layers.iter().any(|(n, _)| n == "obszar") {
        true => {
            let l = r.valid("obszar")?;
            Some(
                l.features
                    .iter()
                    .filter_map(|f| f.geometry.as_ref())
                    .map(shape::to_geo)
                    .collect::<Vec<_>>(),
            )
        }
        false => None,
    };
    let b = match &area {
        Some(a) => {
            use geo::BoundingRect;
            a.iter().filter_map(|g| g.bounding_rect()).fold(
                [f64::MAX, f64::MAX, f64::MIN, f64::MIN],
                |b, g| {
                    [
                        b[0].min(g.min().x),
                        b[1].min(g.min().y),
                        b[2].max(g.max().x),
                        b[3].max(g.max().y),
                    ]
                },
            )
        }
        None => {
            k.p.iter()
                .fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |b, p| {
                    [
                        b[0].min(p[0]),
                        b[1].min(p[1]),
                        b[2].max(p[0]),
                        b[3].max(p[1]),
                    ]
                })
        }
    };
    let (x0, y0) = ((b[0] / cell).floor(), (b[1] / cell).floor());
    let (cols, rows) = (
        ((b[2] / cell).ceil() - x0).max(1.0),
        ((b[3] / cell).ceil() - y0).max(1.0),
    );
    // Każda komórka to rozwiązanie układu równań: ponad tyle czekałoby się zbyt długo.
    if cols * rows > 25e6 {
        return Err("Wyszłoby ponad 25 mln komórek. Zwiększ komórkę.".into());
    }
    let (cols, rows) = (cols as usize, rows as usize);
    fits(cols, rows, 1)?;
    let inside = area.map(|a| mask(&a, x0, y0, cell, cols, rows));
    let error = r.text("wynik") == "blad";
    let reach = r.number("zasieg");
    let mut data = vec![NODATA as f32; cols * rows];
    for row in 0..rows {
        if (r.stop)() {
            return Err(CANCELLED.into());
        }
        let y = (y0 + (rows - row) as f64 - 0.5) * cell;
        for col in 0..cols {
            let i = row * cols + col;
            if inside.as_ref().is_some_and(|m| !m[i]) {
                continue;
            }
            let q = [(x0 + col as f64 + 0.5) * cell, y];
            if let Some((value, deviation, near)) = k.at(q, None) {
                if reach <= 0.0 || near <= reach {
                    data[i] = if error { deviation } else { value } as f32;
                }
            }
        }
    }
    let cfg = RasterConfig {
        cols,
        rows,
        bands: 1,
        x_min: x0 * cell,
        y_min: y0 * cell,
        cell_size: cell,
        nodata: NODATA,
        data_type: DataType::F32,
        crs: CrsInfo::from_epsg(r.epsg),
        ..Default::default()
    };
    let px = Pixels::from_data_native(cfg, RasterData::F32(data)).map_err(|e| e.to_string())?;
    process::finish(&RasterDataset::new(px, true), r.out)
}

/// Komórki, których środek leży w obszarze: przecięcia granic z wierszem i zasada parzystości.
fn mask(
    area: &[geo::Geometry],
    x0: f64,
    y0: f64,
    cell: f64,
    cols: usize,
    rows: usize,
) -> Vec<bool> {
    let mut m = vec![false; cols * rows];
    let mut add = |g: &geo::Polygon| {
        for row in 0..rows {
            let y = (y0 + (rows - row) as f64 - 0.5) * cell;
            let mut x: Vec<f64> = std::iter::once(g.exterior())
                .chain(g.interiors())
                .flat_map(geo::LineString::lines)
                .filter(|l| (l.start.y > y) != (l.end.y > y))
                .map(|l| {
                    l.start.x + (y - l.start.y) / (l.end.y - l.start.y) * (l.end.x - l.start.x)
                })
                .collect();
            x.sort_by(f64::total_cmp);
            for s in x.as_chunks::<2>().0 {
                let col = |v: f64| (v / cell - x0 - 0.5).ceil().clamp(0.0, cols as f64) as usize;
                for c in &mut m[row * cols..][col(s[0])..col(s[1])] {
                    *c = true;
                }
            }
        }
    };
    for g in area {
        match g {
            geo::Geometry::Polygon(p) => add(p),
            geo::Geometry::MultiPolygon(p) => p.iter().for_each(&mut add),
            _ => {}
        }
    }
    m
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_at_points_and_mean_far_away() {
        let p = vec![
            [0.0, 0.0],
            [10.0, 0.0],
            [0.0, 10.0],
            [10.0, 10.0],
            [4.0, 7.0],
        ];
        let z = vec![1.0, 2.0, 3.0, 4.0, 7.0];
        for model in [Model::Spherical, Model::Exponential, Model::Linear] {
            let v = Variogram {
                model,
                nugget: 0.0,
                sill: 2.0,
                range: 12.0,
            };
            let mut k = Kriging::new(p.clone(), z.clone(), v, 5);
            for (q, v) in p.iter().zip(&z) {
                let (a, s, _) = k.at(*q, None).unwrap();
                assert!((a - v).abs() < 1e-9 && s < 1e-6, "{model:?} {a} {v} {s}");
            }
        }
        // Daleko poza zasięgiem wszystkie wagi zależą tylko od wzajemnego położenia punktów.
        let v = Variogram {
            model: Model::Spherical,
            nugget: 0.0,
            sill: 2.0,
            range: 5.0,
        };
        let far = vec![[0.0, 0.0], [10.0, 0.0], [0.0, 10.0]];
        let mut k = Kriging::new(far, vec![1.0, 2.0, 6.0], v, 3);
        let (a, s, _) = k.at([1000.0, 1000.0], None).unwrap();
        assert!(
            (a - 3.0).abs() < 1e-9 && (s * s - (2.0 + 2.0 / 3.0)).abs() < 1e-9,
            "{a} {s}"
        );
    }

    /// Wzorzec: `numpy.linalg.solve` na pełnym układzie równań.
    #[test]
    fn agrees_with_direct_solution() {
        let p = vec![
            [0.0, 0.0],
            [10.0, 3.0],
            [4.0, 12.0],
            [17.0, 15.0],
            [25.0, 1.0],
            [8.0, 7.0],
        ];
        let v = Variogram {
            model: Model::Spherical,
            nugget: 0.3,
            sill: 2.0,
            range: 25.0,
        };
        let mut k = Kriging::new(p, vec![1.0, 4.0, 2.0, 8.0, 5.0, 3.0], v, 6);
        for (q, value, deviation) in [
            ([5.0, 5.0], 2.3385748602222067, 0.9639824571294853),
            ([20.0, 8.0], 6.067480486275561, 1.1711439776058448),
            ([-3.0, 20.0], 3.217025043713418, 1.550114070777667),
        ] {
            let (a, s, _) = k.at(q, None).unwrap();
            assert!(
                (a - value).abs() < 1e-10 && (s - deviation).abs() < 1e-10,
                "{a} {s}"
            );
        }
    }

    #[test]
    fn fit_recovers_known_variogram() {
        for model in [Model::Spherical, Model::Exponential, Model::Gaussian] {
            let truth = Variogram {
                model,
                nugget: 0.5,
                sill: 3.0,
                range: 40.0,
            };
            let e: Vec<_> = (1..=15)
                .map(|i| f64::from(i) * 6.0)
                .map(|h| (h, truth.at(h), 100.0))
                .collect();
            let (v, miss) = fit(&e, model).unwrap();
            assert!(
                (v.range - 40.0).abs() < 1.5 && (v.nugget - 0.5).abs() < 0.1 && miss < 0.01,
                "{v:?} {miss}"
            );
        }
    }
}
