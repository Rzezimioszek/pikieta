//! Porównanie dwóch chmur punktów metodą M3C2 (Lague i in. 2013): w punktach porównania odległość między
//! powierzchniami liczona wzdłuż normalnej albo pionowo, razem z dokładnością, z jaką da się ją stwierdzić.

/// Ustawienia porównania [m].
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Compare {
    /// Średnica otoczenia, z którego liczy się normalna; `None`: kierunek pionowy.
    pub normal: Option<f64>,
    /// Średnica walca, w którym uśrednia się punkty.
    pub width: f64,
    /// Największa szukana zmiana.
    pub depth: f64,
    /// Błąd wzajemnego wpasowania chmur.
    pub register: f64,
}

/// Wynik w punkcie: zmiana (dodatnia w górę albo na zewnątrz) i próg, od którego jest istotna (95%).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Change {
    pub distance: f64,
    pub limit: f64,
}

impl Change {
    const NONE: Change = Change {
        distance: f64::NAN,
        limit: f64::NAN,
    };
    pub fn significant(&self) -> bool {
        self.distance.abs() > self.limit
    }
}

type P3 = [f64; 3];

/// Punkty w kolumnach płaskiej siatki, w kolumnie od najniższego.
pub struct Columns {
    points: Vec<P3>,
    start: Vec<u32>,
    origin: [f64; 2],
    cell: f64,
    cols: usize,
    rows: usize,
}

impl Columns {
    pub fn new(points: Vec<P3>, cell: f64) -> Self {
        let (mut a, mut b) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
        for p in &points {
            for k in 0..2 {
                a[k] = a[k].min(p[k]);
                b[k] = b[k].max(p[k]);
            }
        }
        if points.is_empty() {
            (a, b) = ([0.0; 2], [0.0; 2]);
        }
        // Najwyżej 16 mln kolumn: rzadka chmura na dużym obszarze ma większe.
        let area = (b[0] - a[0]).max(cell) * (b[1] - a[1]).max(cell);
        let cell = cell.max((area / 16e6).sqrt());
        let cols = ((b[0] - a[0]) / cell) as usize + 1;
        let rows = ((b[1] - a[1]) / cell) as usize + 1;
        let at = |p: &P3| {
            let c = (((p[0] - a[0]) / cell) as usize).min(cols - 1);
            let r = (((p[1] - a[1]) / cell) as usize).min(rows - 1);
            r * cols + c
        };
        let mut start = vec![0u32; cols * rows + 1];
        points.iter().for_each(|p| start[at(p) + 1] += 1);
        for i in 1..start.len() {
            start[i] += start[i - 1];
        }
        let mut to = start.clone();
        let mut sorted = vec![[0.0; 3]; points.len()];
        for p in &points {
            let c = at(p);
            sorted[to[c] as usize] = *p;
            to[c] += 1;
        }
        for w in start.windows(2) {
            sorted[w[0] as usize..w[1] as usize].sort_unstable_by(|a, b| a[2].total_cmp(&b[2]));
        }
        Columns {
            points: sorted,
            start,
            origin: a,
            cell,
            cols,
            rows,
        }
    }

    /// Wywołuje `f` dla punktów w prostopadłościanie `lo..hi` z kolumn, których środek przepuści `near`.
    fn each(&self, lo: P3, hi: P3, near: impl Fn([f64; 2]) -> bool, mut f: impl FnMut(&P3)) {
        let index = |v: f64, k: usize, n: usize| -> Option<usize> {
            let i = ((v - self.origin[k]) / self.cell).floor();
            (i < n as f64).then_some(i.max(0.0) as usize)
        };
        let top = |v: f64, k: usize, n: usize| -> Option<usize> {
            let i = ((v - self.origin[k]) / self.cell).floor();
            (i >= 0.0).then_some((i as usize).min(n - 1))
        };
        let (Some(c0), Some(r0)) = (index(lo[0], 0, self.cols), index(lo[1], 1, self.rows)) else {
            return;
        };
        let (Some(c1), Some(r1)) = (top(hi[0], 0, self.cols), top(hi[1], 1, self.rows)) else {
            return;
        };
        for r in r0..=r1 {
            for c in c0..=c1 {
                let mid = [
                    self.origin[0] + (c as f64 + 0.5) * self.cell,
                    self.origin[1] + (r as f64 + 0.5) * self.cell,
                ];
                if !near(mid) {
                    continue;
                }
                let k = r * self.cols + c;
                let col = &self.points[self.start[k] as usize..self.start[k + 1] as usize];
                let from = col.partition_point(|p| p[2] < lo[2]);
                for p in &col[from..] {
                    if p[2] > hi[2] {
                        break;
                    }
                    f(p);
                }
            }
        }
    }

    /// Normalna płaszczyzny najlepiej dopasowanej do punktów w kuli, zwrócona w górę; `None`, gdy punktów
    /// jest za mało albo leżą na jednej prostej.
    fn normal(&self, at: P3, radius: f64) -> Option<P3> {
        let (mut n, mut m, mut s) = (0.0, [0.0; 3], [0.0; 6]);
        let box_ = |k: f64| std::array::from_fn(|i| at[i] + k * radius);
        self.each(
            box_(-1.0),
            box_(1.0),
            |_| true,
            |p| {
                let d: P3 = std::array::from_fn(|i| p[i] - at[i]);
                if d[0] * d[0] + d[1] * d[1] + d[2] * d[2] > radius * radius {
                    return;
                }
                n += 1.0;
                (0..3).for_each(|i| m[i] += d[i]);
                for (k, (i, j)) in [(0, 0), (0, 1), (0, 2), (1, 1), (1, 2), (2, 2)]
                    .into_iter()
                    .enumerate()
                {
                    s[k] += d[i] * d[j];
                }
            },
        );
        if n < 4.0 {
            return None;
        }
        let c = |k: usize, i: usize, j: usize| s[k] / n - m[i] / n * m[j] / n;
        let (xx, xy, xz) = (c(0, 0, 0), c(1, 0, 1), c(2, 0, 2));
        let (yy, yz, zz) = (c(3, 1, 1), c(4, 1, 2), c(5, 2, 2));
        let (v, values) = smallest([[xx, xy, xz], [xy, yy, yz], [xz, yz, zz]]);
        // Druga wartość bliska zera: punkty leżą na prostej (np. na przewodzie).
        if values[1] < 1e-6 * values[2].max(1e-12) {
            return None;
        }
        Some(if v[2] < 0.0 { v.map(|x| -x) } else { v })
    }

    /// Liczba, średnia i wariancja położeń wzdłuż osi walca.
    fn along(&self, at: P3, axis: P3, radius: f64, depth: f64) -> (f64, f64, f64) {
        let reach: P3 = std::array::from_fn(|i| {
            axis[i].abs() * depth + radius * (1.0 - axis[i] * axis[i]).max(0.0).sqrt()
        });
        let flat = axis[0].hypot(axis[1]);
        let slack = radius + self.cell * std::f64::consts::FRAC_1_SQRT_2;
        let near = |c: [f64; 2]| {
            // Odległość środka kolumny od rzutu osi.
            flat < 1e-9
                || ((c[0] - at[0]) * axis[1] - (c[1] - at[1]) * axis[0]).abs() / flat <= slack
        };
        let (mut n, mut mean, mut sum) = (0.0, 0.0, 0.0);
        self.each(
            std::array::from_fn(|i| at[i] - reach[i]),
            std::array::from_fn(|i| at[i] + reach[i]),
            near,
            |p| {
                let d: P3 = std::array::from_fn(|i| p[i] - at[i]);
                let t = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2];
                let off = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] - t * t;
                if t.abs() > depth || off > radius * radius {
                    return;
                }
                n += 1.0;
                let e = t - mean;
                mean += e / n;
                sum += e * (t - mean);
            },
        );
        (n, mean, if n > 1.0 { sum / (n - 1.0) } else { 0.0 })
    }
}

/// Wektor własny najmniejszej wartości macierzy symetrycznej (Jacobi) i wartości rosnąco.
fn smallest(mut a: [[f64; 3]; 3]) -> (P3, P3) {
    let mut v = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    for _ in 0..30 {
        let off = a[0][1].abs() + a[0][2].abs() + a[1][2].abs();
        if off < 1e-18 * (a[0][0].abs() + a[1][1].abs() + a[2][2].abs()) || off == 0.0 {
            break;
        }
        for (p, q) in [(0, 1), (0, 2), (1, 2)] {
            if a[p][q] == 0.0 {
                continue;
            }
            let t = (a[q][q] - a[p][p]) / (2.0 * a[p][q]);
            let t = if t < 0.0 { -1.0 } else { 1.0 } / (t.abs() + t.hypot(1.0));
            let c = 1.0 / t.hypot(1.0);
            let s = t * c;
            for row in &mut a {
                (row[p], row[q]) = (c * row[p] - s * row[q], s * row[p] + c * row[q]);
            }
            for k in 0..3 {
                (a[p][k], a[q][k]) = (c * a[p][k] - s * a[q][k], s * a[p][k] + c * a[q][k]);
            }
            for row in &mut v {
                (row[p], row[q]) = (c * row[p] - s * row[q], s * row[p] + c * row[q]);
            }
        }
    }
    let mut order = [0, 1, 2];
    order.sort_by(|i, j| a[*i][*i].total_cmp(&a[*j][*j]));
    (
        std::array::from_fn(|i| v[i][order[0]]),
        order.map(|i| a[i][i]),
    )
}

/// Równolegle dla każdego elementu, z zachowaniem kolejności.
pub(crate) fn each_of<T: Sync, R: Send>(list: &[T], f: impl Fn(&T) -> R + Sync) -> Vec<R> {
    #[cfg(not(target_family = "wasm"))]
    {
        let n = std::thread::available_parallelism().map_or(1, |n| n.get());
        if list.len() > 1000 && n > 1 {
            return std::thread::scope(|s| {
                let f = &f;
                let jobs: Vec<_> = list
                    .chunks(list.len().div_ceil(n))
                    .map(|part| s.spawn(move || part.iter().map(f).collect::<Vec<R>>()))
                    .collect();
                jobs.into_iter()
                    // Błąd w wątku przerywa całość: krótszy wynik przesunąłby liczby do innych punktów.
                    .flat_map(|j| j.join().unwrap_or_else(|e| std::panic::resume_unwind(e)))
                    .collect()
            });
        }
    }
    list.iter().map(f).collect()
}

/// Zmiana od chmury `old` do `new` w punktach `core`. Normalne liczy się z chmury starszej.
pub fn compare(core: &[P3], old: Vec<P3>, new: Vec<P3>, o: &Compare) -> Vec<Change> {
    let radius = o.width / 2.0;
    let old = Columns::new(old, radius);
    let new = Columns::new(new, radius);
    each_of(core, |p| {
        let axis = match o.normal {
            Some(d) => match old.normal(*p, d / 2.0) {
                Some(n) => n,
                None => return Change::NONE,
            },
            None => [0.0, 0.0, 1.0],
        };
        let (n1, m1, v1) = old.along(*p, axis, radius, o.depth);
        let (n2, m2, v2) = new.along(*p, axis, radius, o.depth);
        if n1 == 0.0 || n2 == 0.0 {
            return Change::NONE;
        }
        // Z mniej niż 4 punktów nie da się ocenić dokładności, więc taka zmiana nigdy nie jest istotna.
        let limit = if n1 < 4.0 || n2 < 4.0 {
            f64::INFINITY
        } else {
            1.96 * ((v1 / n1 + v2 / n2).sqrt() + o.register)
        };
        Change {
            distance: m2 - m1,
            limit,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Szum bez losowania: powtarzalny i o znanej wielkości.
    fn noise(i: usize) -> f64 {
        ((i as f64 * 12.9898).sin() * 43758.5453).fract() * 0.01
    }

    /// Płaszczyzna o spadku 45° na wschód, punkty co 10 cm, podniesiona prostopadle o `by`.
    fn slope(by: f64, seed: usize) -> Vec<P3> {
        let k = std::f64::consts::FRAC_1_SQRT_2;
        (0..10_000)
            .map(|i| {
                let (x, y) = ((i % 100) as f64 * 0.1, (i / 100) as f64 * 0.1);
                let d = by + noise(i + seed);
                [x - d * k, y, x + d * k]
            })
            .collect()
    }

    #[test]
    fn each_of_keeps_order_and_does_not_hide_a_failure() {
        let list: Vec<usize> = (0..5000).collect();
        assert_eq!(
            each_of(&list, |i| i * 2),
            (0..5000).map(|i| i * 2).collect::<Vec<_>>()
        );
        let failed = std::panic::catch_unwind(|| {
            each_of(&list, |&i| {
                assert!(i != 4321, "błąd w jednym z wątków");
                i
            })
        });
        assert!(failed.is_err());
    }

    #[test]
    fn distance_is_measured_across_the_slope() {
        let (old, new) = (slope(0.0, 0), slope(0.3, 50_000));
        let core = vec![[5.0, 5.0, 5.0], [3.0, 7.0, 3.0]];
        let o = Compare {
            normal: Some(1.5),
            width: 0.8,
            depth: 1.0,
            register: 0.0,
        };
        for c in compare(&core, old.clone(), new.clone(), &o) {
            assert!((c.distance - 0.3).abs() < 0.004, "{c:?}");
            assert!(c.significant() && c.limit < 0.01, "{c:?}");
        }
        // Pionowo ta sama zmiana jest dłuższa: 0,3·√2.
        let up = Compare { normal: None, ..o };
        for c in compare(&core, old.clone(), new, &up) {
            assert!((c.distance - 0.3 * 2f64.sqrt()).abs() < 0.03, "{c:?}");
        }
        // Dwa pomiary tego samego: zmiana poniżej progu.
        for c in compare(&core, old, slope(0.0, 90_000), &o) {
            assert!(!c.significant() || c.distance.abs() < 0.002, "{c:?}");
        }
    }

    #[test]
    fn registration_error_and_missing_points_hide_change() {
        let (old, new) = (slope(0.0, 0), slope(0.02, 7_000));
        let o = Compare {
            normal: Some(1.5),
            width: 0.8,
            depth: 1.0,
            register: 0.02,
        };
        let c = compare(&[[5.0, 5.0, 5.0], [500.0, 5.0, 5.0]], old.clone(), new, &o);
        assert!(!c[0].significant() && (c[0].distance - 0.02).abs() < 0.004);
        assert!(c[1].distance.is_nan());
        let few = compare(&[[5.0, 5.0, 5.0]], old, vec![[5.0, 5.0, 5.2]], &o);
        assert!(!few[0].significant() && few[0].distance > 0.1, "{few:?}");
    }

    #[test]
    fn normals_of_known_planes() {
        let wall: Vec<P3> = (0..2500)
            .map(|i| [1.0, (i % 50) as f64 * 0.1, (i / 50) as f64 * 0.1])
            .collect();
        let n = Columns::new(wall, 0.3)
            .normal([1.0, 2.5, 2.5], 0.5)
            .unwrap();
        assert!((n[0].abs() - 1.0).abs() < 1e-9, "{n:?}");
        let wire: Vec<P3> = (0..100).map(|i| [i as f64 * 0.1, 0.0, 5.0]).collect();
        assert!(Columns::new(wire, 0.3)
            .normal([5.0, 0.0, 5.0], 0.5)
            .is_none());
    }
}
