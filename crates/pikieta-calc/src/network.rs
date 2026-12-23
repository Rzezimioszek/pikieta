//! Wyrównanie ścisłe sieci metodą najmniejszych kwadratów: pozioma (kierunki, kąty, długości, wektory
//! i pozycje GNSS) i niwelacyjna.
//!
//! Punkty stałe się nie zmieniają. Sieć bez nawiązania jest wyrównana swobodnie: suma kwadratów przesunięć
//! punktów względem współrzędnych przybliżonych jest najmniejsza. Poprawka `v` to wartość wyrównana minus
//! obserwacja. Błędy średnie wyników liczymy z m₀ po wyrównaniu, a bez obserwacji nadliczbowych z błędów
//! założonych.

use crate::transform::{fit_transform, TransformKind};
use crate::{azimuth_distance, azimuth_intersection, distance_intersection, polar, resection};
use pikieta_core::Point2;
use std::f64::consts::{PI, TAU};

/// Najwięcej niewiadomych: macierz jest pełna i trzymana w pamięci.
const MAX_UNKNOWNS: usize = 2000;
/// Test Baardy na poziomie 0,1%: większa poprawka standaryzowana wskazuje błąd gruby.
pub const SUSPECT: f64 = 3.29;
/// Niezawodność wewnętrzna przy mocy testu 80%.
const DETECTABLE: f64 = 4.13;

fn signed(a: f64) -> f64 {
    let r = a.rem_euclid(TAU);
    if r > PI {
        r - TAU
    } else {
        r
    }
}

// --- Układ równań ---

/// Równanie poprawki: współczynniki, wyraz wolny (obserwacja minus wartość z przybliżeń) i błąd średni.
struct Row {
    a: Vec<(usize, f64)>,
    l: f64,
    sigma: f64,
    /// Kowariancja z następnym równaniem: para przyrostów jednego wektora.
    cov: Option<f64>,
}

/// Macierz wag kolejnych obserwacji: pojedynczych albo par skorelowanych.
fn weights(rows: &[Row]) -> impl Iterator<Item = (usize, usize, [[f64; 2]; 2])> + '_ {
    let mut i = 0;
    std::iter::from_fn(move || {
        let r = rows.get(i)?;
        let at = i;
        let xx = r.sigma * r.sigma;
        let Some((c, next)) = r.cov.zip(rows.get(i + 1)) else {
            i += 1;
            return Some((at, 1, [[1.0 / xx, 0.0], [0.0, 0.0]]));
        };
        i += 2;
        let yy = next.sigma * next.sigma;
        let det = xx * yy - c * c;
        Some((at, 2, [[yy / det, -c / det], [-c / det, xx / det]]))
    })
}

/// Macierz symetryczna, pełna.
struct Matrix {
    n: usize,
    v: Vec<f64>,
}

impl Matrix {
    fn new(n: usize) -> Self {
        Matrix {
            n,
            v: vec![0.0; n * n],
        }
    }
    fn at(&self, i: usize, j: usize) -> f64 {
        self.v[i * self.n + j]
    }
    fn add(&mut self, i: usize, j: usize, x: f64) {
        self.v[i * self.n + j] += x;
    }

    /// Odwrotność macierzy dodatnio określonej (Cholesky); `Err` podaje niewiadomą, której układ nie wyznacza.
    fn inverse(&self) -> Result<Matrix, usize> {
        let n = self.n;
        let mut l = vec![0.0; n * n];
        for i in 0..n {
            for j in 0..=i {
                let s: f64 = (0..j).map(|k| l[i * n + k] * l[j * n + k]).sum();
                let d = self.at(i, j) - s;
                if i == j {
                    // Element, który po odjęciu poprzednich znika, zależy od nich w całości.
                    if d.is_nan() || d <= self.at(i, i) * 1e-10 {
                        return Err(i);
                    }
                    l[i * n + i] = d.sqrt();
                } else {
                    l[i * n + j] = d / l[j * n + j];
                }
            }
        }
        // Odwrotność L (dolna trójkątna), potem L⁻ᵀ·L⁻¹.
        let mut inv = vec![0.0; n * n];
        for j in 0..n {
            inv[j * n + j] = 1.0 / l[j * n + j];
            for i in j + 1..n {
                let s: f64 = (j..i).map(|k| l[i * n + k] * inv[k * n + j]).sum();
                inv[i * n + j] = -s / l[i * n + i];
            }
        }
        let mut out = Matrix::new(n);
        for i in 0..n {
            for j in 0..=i {
                let s: f64 = (i..n).map(|k| inv[k * n + i] * inv[k * n + j]).sum();
                out.v[i * n + j] = s;
                out.v[j * n + i] = s;
            }
        }
        Ok(out)
    }

    fn times(&self, b: &Matrix) -> Matrix {
        let n = self.n;
        let mut out = Matrix::new(n);
        for i in 0..n {
            for k in 0..n {
                let x = self.at(i, k);
                if x != 0.0 {
                    for j in 0..n {
                        out.v[i * n + j] += x * b.v[k * n + j];
                    }
                }
            }
        }
        out
    }
}

/// Rozwiązanie układu: niewiadome i ich macierz kowariancji (dla m₀ = 1). `free` to warunki sieci swobodnej.
fn solve(rows: &[Row], n: usize, free: &[Vec<f64>]) -> Result<(Vec<f64>, Matrix), usize> {
    let mut normal = Matrix::new(n);
    let mut right = vec![0.0; n];
    for (at, k, w) in weights(rows) {
        for (s, r) in rows[at..at + k].iter().enumerate() {
            for (t, c) in rows[at..at + k].iter().enumerate() {
                let p = w[s][t];
                for &(i, a) in &r.a {
                    right[i] += p * a * c.l;
                    for &(j, b) in &c.a {
                        normal.add(i, j, p * a * b);
                    }
                }
            }
        }
    }
    let q = if free.is_empty() {
        normal.inverse()?
    } else {
        let mean = (0..n).map(|i| normal.at(i, i)).sum::<f64>() / n.max(1) as f64;
        let mut full = Matrix {
            n,
            v: normal.v.clone(),
        };
        for c in free {
            let k = mean / c.iter().map(|x| x * x).sum::<f64>().max(1e-300) * n as f64;
            for i in 0..n {
                for j in 0..n {
                    full.add(i, j, k * c[i] * c[j]);
                }
            }
        }
        // Odwrotność uogólniona spełniająca warunki: R⁻¹·N·R⁻¹ dla R = N + CᵀC.
        let r = full.inverse()?;
        r.times(&normal).times(&r)
    };
    let x = (0..n)
        .map(|i| (0..n).map(|j| q.at(i, j) * right[j]).sum())
        .collect();
    Ok((x, q))
}

/// Ocena obserwacji po wyrównaniu.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Checked {
    /// Poprawka [rad albo m].
    pub v: f64,
    /// Założony błąd średni.
    pub sigma: f64,
    /// Część nadliczbowa 0–1: ile z błędu obserwacji widać w jej poprawce.
    pub redundancy: f64,
    /// Poprawka standaryzowana |v| / (σ·√r); `None`, gdy obserwacji nic nie kontroluje.
    pub w: Option<f64>,
    /// Najmniejszy błąd, który test wykryje.
    pub detectable: Option<f64>,
}

/// Ocena całej sieci.
#[derive(Debug, Clone, PartialEq)]
pub struct Quality {
    /// Liczba obserwacji nadliczbowych.
    pub dof: usize,
    /// m₀ po wyrównaniu (przed wyrównaniem 1); `None` bez obserwacji nadliczbowych.
    pub m0: Option<f64>,
    /// Przedział, w którym m₀ mieści się w 95% sieci o dobrze założonych błędach.
    pub expected: Option<(f64, f64)>,
    /// Numer obserwacji z największą poprawką standaryzowaną, gdy przekracza [`SUSPECT`].
    pub suspect: Option<usize>,
}

fn check(rows: &[Row], v: &[f64], q: &Matrix, defect: usize) -> (Vec<Checked>, Quality) {
    let mut list: Vec<Checked> = Vec::with_capacity(rows.len());
    let mut sum = 0.0;
    for (at, k, w) in weights(rows) {
        let part = &rows[at..at + k];
        // Kowariancja poprawek: C − A·Q·Aᵀ.
        let mut qv = [[0.0; 2]; 2];
        for s in 0..k {
            for t in 0..k {
                for &(i, a) in &part[s].a {
                    for &(j, b) in &part[t].a {
                        qv[s][t] -= a * b * q.at(i, j);
                    }
                }
            }
            qv[s][s] += part[s].sigma * part[s].sigma;
        }
        if k == 2 {
            let c = part[0].cov.unwrap_or(0.0);
            qv[0][1] += c;
            qv[1][0] += c;
        }
        let dot = |x: &[f64; 2], y: [f64; 2]| x[0] * y[0] + x[1] * y[1];
        let vv = [v[at], if k == 2 { v[at + 1] } else { 0.0 }];
        for s in 0..k {
            let (row, pv) = (&w[s], dot(&w[s], vv));
            sum += vv[s] * pv;
            // Część nadliczbowa to element przekątnej P·Qv, a w mianowniku testu stoi P·Qv·P.
            let redundancy = dot(row, [qv[0][s], qv[1][s]]).clamp(0.0, 1.0);
            let pqp = dot(row, [dot(&qv[0], *row), dot(&qv[1], *row)]);
            // Obserwacja bez kontroli ma część nadliczbową równą zeru z dokładnością obliczeń.
            let root = (redundancy > 1e-6 && pqp > 1e-6 * row[s]).then(|| pqp.sqrt());
            list.push(Checked {
                v: vv[s],
                sigma: part[s].sigma,
                redundancy,
                w: root.map(|k| pv.abs() / k),
                detectable: root.map(|k| DETECTABLE / k),
            });
        }
    }
    let dof = (rows.len() + defect).saturating_sub(q.n);
    let m0 = (dof > 0).then(|| (sum / dof as f64).sqrt());
    let expected = (dof > 0).then(|| {
        let k = dof as f64;
        (
            (chi2_quantile(0.025, k) / k).sqrt(),
            (chi2_quantile(0.975, k) / k).sqrt(),
        )
    });
    let suspect = list
        .iter()
        .enumerate()
        .filter_map(|(i, c)| Some((i, c.w?)))
        .max_by(|a, b| a.1.total_cmp(&b.1))
        .filter(|(_, w)| *w > SUSPECT)
        .map(|(i, _)| i);
    let q = Quality {
        dof,
        m0,
        expected,
        suspect,
    };
    (list, q)
}

/// Kwantyl rozkładu chi-kwadrat (bisekcja dystrybuanty).
fn chi2_quantile(p: f64, k: f64) -> f64 {
    let (mut lo, mut hi) = (0.0, k + 20.0 * k.sqrt() + 20.0);
    for _ in 0..200 {
        let m = (lo + hi) / 2.0;
        if gamma_p(k / 2.0, m / 2.0) < p {
            lo = m;
        } else {
            hi = m;
        }
    }
    (lo + hi) / 2.0
}

/// Unormowana niepełna funkcja gamma P(a, x): szereg dla małych x, ułamek łańcuchowy dla dużych.
fn gamma_p(a: f64, x: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    let front = (a * x.ln() - x - ln_gamma(a)).exp();
    if x < a + 1.0 {
        let (mut term, mut sum, mut n) = (1.0 / a, 1.0 / a, a);
        while term.abs() > sum.abs() * 1e-15 {
            n += 1.0;
            term *= x / n;
            sum += term;
        }
        return front * sum;
    }
    let mut b = x + 1.0 - a;
    let mut c = 1e300;
    let mut d = 1.0 / b;
    let mut h = d;
    for i in 1..10_000 {
        let i = f64::from(i);
        let an = -i * (i - a);
        b += 2.0;
        d = 1.0 / (an * d + b);
        c = b + an / c;
        let del = d * c;
        h *= del;
        if (del - 1.0).abs() < 1e-15 {
            break;
        }
    }
    1.0 - front * h
}

/// Logarytm funkcji gamma dla połówek i liczb całkowitych: wzór Stirlinga po przesunięciu argumentu.
fn ln_gamma(mut x: f64) -> f64 {
    let mut shift = 0.0;
    while x < 15.0 {
        shift += x.ln();
        x += 1.0;
    }
    let i = 1.0 / x;
    let tail = i / 12.0 - i.powi(3) / 360.0 + i.powi(5) / 1260.0;
    (x - 0.5) * x.ln() - x + 0.5 * TAU.ln() + tail - shift
}

// --- Sieć pozioma ---

/// Punkt sieci; `at` to współrzędne stałe albo przybliżone.
#[derive(Debug, Clone, PartialEq)]
pub struct NetPoint {
    pub name: String,
    pub fixed: bool,
    pub at: Option<Point2>,
}

/// Obserwacja; punkty podane numerami na liście punktów, kąty w radianach.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Observation {
    /// Odczyt kierunku; `set` odróżnia serie na tym samym stanowisku (każda ma własną orientację).
    Direction {
        at: usize,
        to: usize,
        set: usize,
        value: f64,
        sigma: f64,
    },
    /// Kąt w prawo od punktu `back` do `fore`.
    Angle {
        at: usize,
        back: usize,
        fore: usize,
        value: f64,
        sigma: f64,
    },
    Distance {
        a: usize,
        b: usize,
        value: f64,
        sigma: f64,
    },
    /// Wektor GNSS od `a` do `b`: ΔX, ΔY, ΔZ geocentryczne [m]. Dwie obserwacje: przyrosty północny i wschodni.
    Vector {
        a: usize,
        b: usize,
        d: [f64; 3],
        /// Wysokość elipsoidalna początku; błąd 10 m zmienia przyrosty o 1,6 mm na kilometr.
        h: f64,
        error: VectorError,
    },
    /// Współrzędne z pomiaru GNSS (RTK, RTN). Dwie obserwacje: x i y.
    Position { p: usize, at: Point2, sigma: f64 },
}

impl Observation {
    /// Punkty, których dotyczy obserwacja.
    pub fn points(&self) -> Vec<usize> {
        match *self {
            Observation::Direction { at, to, .. } => vec![at, to],
            Observation::Angle { at, back, fore, .. } => vec![at, back, fore],
            Observation::Distance { a, b, .. } | Observation::Vector { a, b, .. } => vec![a, b],
            Observation::Position { p, .. } => vec![p],
        }
    }
}

/// Dokładność wektora GNSS.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum VectorError {
    /// Błąd średni przyrostu płaskiego [m].
    Plane(f64),
    /// Kowariancja ΔX, ΔY, ΔZ [m²]: xx, xy, xz, yy, yz, zz.
    Geocentric([f64; 6]),
}

/// Przyrosty płaskie wektora geocentrycznego i ich pochodne: punkt początkowy, jego wysokość elipsoidalna, wektor.
pub type ToPlane<'a> = &'a dyn Fn(Point2, f64, [f64; 3]) -> ([f64; 2], [[f64; 3]; 2]);

/// Odwzorowanie, w którym wyrównuje się sieć.
#[derive(Clone, Copy)]
pub struct Plane<'a> {
    /// Skala boku: długość w układzie dzielona przez zmierzoną (1 bez redukcji).
    pub scale: &'a dyn Fn(Point2, Point2) -> f64,
    /// Potrzebne tylko wektorom GNSS.
    pub vector: Option<ToPlane<'a>>,
    /// Wyznacza wspólny obrót i skalę wektorów względem punktów nawiązania.
    pub fit: bool,
}

/// Punkt po wyrównaniu.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Adjusted {
    pub p: Point2,
    /// Błędy średnie mx, my [m]; zero dla punktu stałego.
    pub mx: f64,
    pub my: f64,
    /// Półosie elipsy błędu średniego [m] i azymut dłuższej.
    pub a: f64,
    pub b: f64,
    pub azimuth: f64,
}

impl Adjusted {
    pub fn mp(&self) -> f64 {
        self.mx.hypot(self.my)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Network {
    pub points: Vec<Adjusted>,
    pub observations: Vec<Checked>,
    pub quality: Quality,
    /// Ile stopni swobody nawiązania zastąpiły warunki sieci swobodnej (0: sieć nawiązana).
    pub defect: usize,
    pub iterations: usize,
    /// Obrót w prawo [rad] i zmiana skali wektorów GNSS z błędami średnimi, gdy były wyznaczane.
    pub fit: Option<[(f64, f64); 2]>,
}

/// Wyrównuje sieć poziomą bez wektorów GNSS. `scale` to skala odwzorowania boku: długość w układzie dzielona
/// przez długość zmierzoną (1 bez redukcji).
pub fn adjust_network(
    points: &[NetPoint],
    obs: &[Observation],
    scale: &dyn Fn(Point2, Point2) -> f64,
) -> Result<Network, String> {
    let plane = Plane {
        scale,
        vector: None,
        fit: false,
    };
    adjust_network_in(points, obs, &plane)
}

/// Wyrównuje sieć poziomą w podanym odwzorowaniu.
pub fn adjust_network_in(
    points: &[NetPoint],
    obs: &[Observation],
    plane: &Plane,
) -> Result<Network, String> {
    if obs.is_empty() {
        return Err("Sieć nie ma obserwacji.".into());
    }
    for o in obs {
        let list = o.points();
        if list[1..].contains(&list[0]) {
            return Err(format!(
                "Obserwacja z punktu {} na ten sam punkt.",
                points[list[0]].name
            ));
        }
        let ok = match *o {
            Observation::Direction { sigma, .. }
            | Observation::Angle { sigma, .. }
            | Observation::Distance { sigma, .. }
            | Observation::Position { sigma, .. } => sigma > 0.0,
            Observation::Vector { error, .. } => match error {
                VectorError::Plane(s) => s > 0.0,
                VectorError::Geocentric(c) => c[0] > 0.0 && c[3] > 0.0 && c[5] > 0.0,
            },
        };
        if !ok {
            return Err("Błąd średni obserwacji musi być dodatni.".into());
        }
        if matches!(o, Observation::Vector { .. }) && plane.vector.is_none() {
            return Err("Wektory GNSS wymagają układu PL-2000, PL-1992 albo UTM.".into());
        }
    }
    let vectors = obs.iter().any(|o| matches!(o, Observation::Vector { .. }));
    let fit = plane.fit && vectors;
    let mut at = approximate(points, obs, plane)?;
    let free: Vec<usize> = (0..points.len()).filter(|&i| !points[i].fixed).collect();
    if free.is_empty() {
        return Err("Wszystkie punkty są stałe, nie ma czego wyrównywać.".into());
    }
    let mut place = vec![usize::MAX; points.len()];
    free.iter().enumerate().for_each(|(k, &i)| place[i] = 2 * k);
    // Stałe orientacji: po jednej na serię stanowiska.
    let mut sets: Vec<(usize, usize)> = Vec::new();
    for o in obs {
        if let Observation::Direction { at, set, .. } = *o {
            if !sets.contains(&(at, set)) {
                sets.push((at, set));
            }
        }
    }
    let first = 2 * free.len();
    // Obrót i skala wektorów GNSS na końcu.
    let extra = first + sets.len();
    let n = extra + if fit { 2 } else { 0 };
    if n > MAX_UNKNOWNS {
        return Err(format!(
            "Sieć ma {n} niewiadomych, a najwięcej może być {MAX_UNKNOWNS}."
        ));
    }
    let of = |a: usize, s: usize| sets.iter().position(|x| *x == (a, s)).unwrap_or(0);
    let mut turn: Vec<f64> = sets
        .iter()
        .map(|&(a, s)| orientation(obs, &at.iter().map(|p| Some(*p)).collect::<Vec<_>>(), a, s))
        .map(|o| o.unwrap_or(0.0))
        .collect();
    let any_distance = obs
        .iter()
        .any(|o| matches!(o, Observation::Distance { .. }));
    // Nawiązują punkty stałe z obserwacjami i punkty o współrzędnych z GNSS.
    let ties: Vec<usize> = (0..points.len())
        .filter(|&i| {
            obs.iter().any(|o| match *o {
                Observation::Position { p, .. } => p == i,
                _ => points[i].fixed && o.points().contains(&i),
            })
        })
        .collect();
    if fit && ties.len() < 2 {
        return Err(
            "Obrót i skalę wektorów GNSS da się wyznaczyć przy co najmniej dwóch punktach nawiązania.".into(),
        );
    }
    let mut shift = [0.0; 2];

    let mut iterations = 0;
    loop {
        let rows = equations(
            obs,
            &at,
            &turn,
            &place,
            first,
            &of,
            plane,
            fit.then_some((extra, shift)),
        )?;
        let datum = conditions(&ties, &free, &at, n, any_distance, vectors);
        let (x, q) = solve(&rows, n, &datum).map_err(|k| {
            let name = match k {
                k if k < first => &points[free[k / 2]].name,
                k if k < extra => &points[sets[k - first].0].name,
                _ => return "Obserwacje nie wyznaczają obrotu i skali wektorów GNSS.".to_string(),
            };
            format!("Obserwacje nie wyznaczają sieci w okolicy punktu {name}. Dodaj obserwacje albo punkt stały.")
        })?;
        iterations += 1;
        let mut step = 0f64;
        for (k, &i) in free.iter().enumerate() {
            at[i] = Point2::new(at[i].x + x[2 * k], at[i].y + x[2 * k + 1]);
            step = step.max(x[2 * k].abs()).max(x[2 * k + 1].abs());
        }
        for (k, t) in turn.iter_mut().enumerate() {
            *t += x[first + k];
        }
        if fit {
            (shift[0], shift[1]) = (shift[0] + x[extra], shift[1] + x[extra + 1]);
        }
        if step.is_nan() || step > 1e7 {
            return Err("Wyrównanie się rozbiega: sprawdź numery punktów i obserwacje.".into());
        }
        if step > 1e-6 {
            if iterations == 60 {
                return Err(
                    "Wyrównanie nie zbiega się: sprawdź numery punktów, obserwacje i współrzędne przybliżone."
                        .into(),
                );
            }
            continue;
        }
        // Poprawki z ostatecznych współrzędnych.
        let last = equations(
            obs,
            &at,
            &turn,
            &place,
            first,
            &of,
            plane,
            fit.then_some((extra, shift)),
        )?;
        let v: Vec<f64> = last.iter().map(|r| -r.l).collect();
        let (observations, quality) = check(&last, &v, &q, datum.len());
        let m = quality.m0.unwrap_or(1.0);
        let result = (0..points.len())
            .map(|i| {
                let k = place[i];
                if k == usize::MAX {
                    return Adjusted {
                        p: at[i],
                        mx: 0.0,
                        my: 0.0,
                        a: 0.0,
                        b: 0.0,
                        azimuth: 0.0,
                    };
                }
                let (xx, yy, xy) = (q.at(k, k), q.at(k + 1, k + 1), q.at(k, k + 1));
                let d = ((xx - yy) / 2.0).hypot(xy);
                let mid = (xx + yy) / 2.0;
                Adjusted {
                    p: at[i],
                    mx: m * xx.max(0.0).sqrt(),
                    my: m * yy.max(0.0).sqrt(),
                    a: m * (mid + d).max(0.0).sqrt(),
                    b: m * (mid - d).max(0.0).sqrt(),
                    azimuth: ((2.0 * xy).atan2(xx - yy) / 2.0).rem_euclid(PI),
                }
            })
            .collect();
        return Ok(Network {
            points: result,
            observations,
            quality,
            defect: datum.len(),
            iterations,
            fit: fit.then(|| {
                [0, 1].map(|k| (shift[k], m * q.at(extra + k, extra + k).max(0.0).sqrt()))
            }),
        });
    }
}

/// Równania poprawek w punkcie rozwinięcia. `fit`: numer niewiadomej obrotu (za nią skala) i dotychczasowe wartości.
#[allow(clippy::too_many_arguments)]
fn equations(
    obs: &[Observation],
    at: &[Point2],
    turn: &[f64],
    place: &[usize],
    first: usize,
    of: &dyn Fn(usize, usize) -> usize,
    plane: &Plane,
    fit: Option<(usize, [f64; 2])>,
) -> Result<Vec<Row>, String> {
    // Pochodne po współrzędnych końca; po współrzędnych początku są przeciwne.
    let put = |a: &mut Vec<(usize, f64)>, i: usize, j: usize, dx: f64, dy: f64| {
        for (p, s) in [(i, -1.0), (j, 1.0)] {
            if place[p] != usize::MAX {
                a.push((place[p], s * dx));
                a.push((place[p] + 1, s * dy));
            }
        }
    };
    let line = |i: usize, j: usize| {
        azimuth_distance(at[i], at[j]).ok_or("Dwa punkty sieci mają te same współrzędne.")
    };
    let mut out = Vec::with_capacity(obs.len());
    for o in obs {
        let mut a = Vec::with_capacity(6);
        let row = match *o {
            Observation::Direction {
                at: s,
                to,
                set,
                value,
                sigma,
            } => {
                let (z, d) = line(s, to)?;
                put(&mut a, s, to, -z.sin() / d, z.cos() / d);
                let k = of(s, set);
                a.push((first + k, -1.0));
                Row {
                    a,
                    l: signed(value + turn[k] - z),
                    sigma,
                    cov: None,
                }
            }
            Observation::Angle {
                at: s,
                back,
                fore,
                value,
                sigma,
            } => {
                let ((z1, d1), (z2, d2)) = (line(s, back)?, line(s, fore)?);
                put(&mut a, s, fore, -z2.sin() / d2, z2.cos() / d2);
                put(&mut a, s, back, z1.sin() / d1, -z1.cos() / d1);
                Row {
                    a,
                    l: signed(value - (z2 - z1)),
                    sigma,
                    cov: None,
                }
            }
            Observation::Distance {
                a: i,
                b: j,
                value,
                sigma,
            } => {
                let (z, d) = line(i, j)?;
                let k = (plane.scale)(at[i], at[j]);
                put(&mut a, i, j, z.cos() / k, z.sin() / k);
                Row {
                    a,
                    l: value - d / k,
                    sigma,
                    cov: None,
                }
            }
            Observation::Vector {
                a: i,
                b: j,
                d,
                h,
                error,
            } => {
                let to_plane = plane.vector.ok_or("brak odwzorowania")?;
                let ([ox, oy], jac) = to_plane(at[i], h, d);
                let c = match error {
                    VectorError::Plane(s) => [s * s, 0.0, s * s],
                    VectorError::Geocentric([xx, xy, xz, yy, yz, zz]) => {
                        let c = [[xx, xy, xz], [xy, yy, yz], [xz, yz, zz]];
                        let q = |r: usize, s: usize| -> f64 {
                            (0..3)
                                .flat_map(|k| (0..3).map(move |l| (k, l)))
                                .map(|(k, l)| jac[r][k] * c[k][l] * jac[s][l])
                                .sum()
                        };
                        [q(0, 0), q(0, 1), q(1, 1)]
                    }
                };
                if !(c[0] > 0.0 && c[2] > 0.0 && c[0] * c[2] - c[1] * c[1] > 1e-9 * c[0] * c[2]) {
                    return Err("Kowariancja wektora GNSS jest niepoprawna.".into());
                }
                let (mut lx, mut ly) = (ox - (at[j].x - at[i].x), oy - (at[j].y - at[i].y));
                let mut b = Vec::with_capacity(6);
                put(&mut a, i, j, 1.0, 0.0);
                put(&mut b, i, j, 0.0, 1.0);
                if let Some((k, [turn, scale])) = fit {
                    lx += ox * scale - oy * turn;
                    ly += oy * scale + ox * turn;
                    a.extend([(k, oy), (k + 1, -ox)]);
                    b.extend([(k, -ox), (k + 1, -oy)]);
                }
                out.push(Row {
                    a,
                    l: lx,
                    sigma: c[0].sqrt(),
                    cov: Some(c[1]),
                });
                Row {
                    a: b,
                    l: ly,
                    sigma: c[2].sqrt(),
                    cov: None,
                }
            }
            Observation::Position { p, at: q, sigma } => {
                let k = place[p];
                let row = |d: usize, l: f64| Row {
                    a: if k == usize::MAX {
                        Vec::new()
                    } else {
                        vec![(k + d, 1.0)]
                    },
                    l,
                    sigma,
                    cov: None,
                };
                out.push(row(0, q.x - at[p].x));
                row(1, q.y - at[p].y)
            }
        };
        out.push(row);
    }
    // Ta sama niewiadoma może wystąpić w równaniu dwa razy (kąt ma stanowisko w obu ramionach).
    for r in &mut out {
        r.a.sort_by_key(|x| x.0);
        r.a.dedup_by(|b, a| {
            let same = a.0 == b.0;
            if same {
                a.1 += b.1;
            }
            same
        });
    }
    Ok(out)
}

/// Warunki sieci swobodnej: bez punktów nawiązania przesunięcie i obrót, z jednym sam obrót; bez długości także
/// zmiana skali. Przy wektorach GNSS brakuje najwyżej przesunięcia.
fn conditions(
    fixed: &[usize],
    free: &[usize],
    at: &[Point2],
    n: usize,
    any_distance: bool,
    vectors: bool,
) -> Vec<Vec<f64>> {
    if fixed.len() > 1 {
        return Vec::new();
    }
    let c = match fixed.first() {
        Some(&i) => at[i],
        None => {
            let k = free.len() as f64;
            Point2::new(
                free.iter().map(|&i| at[i].x).sum::<f64>() / k,
                free.iter().map(|&i| at[i].y).sum::<f64>() / k,
            )
        }
    };
    let make = |f: &dyn Fn(f64, f64) -> (f64, f64)| {
        let mut row = vec![0.0; n];
        for (k, &i) in free.iter().enumerate() {
            (row[2 * k], row[2 * k + 1]) = f(at[i].x - c.x, at[i].y - c.y);
        }
        row
    };
    let mut out = Vec::new();
    if fixed.is_empty() {
        out.push(make(&|_, _| (1.0, 0.0)));
        out.push(make(&|_, _| (0.0, 1.0)));
    }
    // Wektory GNSS mają kierunek i skalę.
    if vectors {
        return out;
    }
    out.push(make(&|x, y| (-y, x)));
    if !any_distance {
        out.push(make(&|x, y| (x, y)));
    }
    // Sieć z samym punktem nawiązania nie ma czego obracać.
    out.retain(|c| c.iter().any(|x| *x != 0.0));
    out
}

/// Stała orientacji serii ze średniej po punktach o znanych współrzędnych.
fn orientation(
    obs: &[Observation],
    at: &[Option<Point2>],
    station: usize,
    set: usize,
) -> Option<f64> {
    let s = at[station]?;
    let (mut x, mut y, mut n) = (0.0, 0.0, 0);
    for o in obs {
        if let Observation::Direction {
            at: a,
            to,
            set: k,
            value,
            ..
        } = *o
        {
            if (a, k) == (station, set) {
                if let Some((z, _)) = at[to].and_then(|p| azimuth_distance(s, p)) {
                    x += (z - value).cos();
                    y += (z - value).sin();
                    n += 1;
                }
            }
        }
    }
    (n > 0).then(|| y.atan2(x))
}

/// Współrzędne przybliżone: od punktów znanych kolejno biegunowo, wcięciami i ze stanowisk swobodnych.
/// Punkty, do których nie da się dojść, biorą współrzędne podane przez wołającego.
fn approximate(
    points: &[NetPoint],
    obs: &[Observation],
    plane: &Plane,
) -> Result<Vec<Point2>, String> {
    // Kąt to dwa kierunki osobnej serii.
    let mut list: Vec<Observation> = Vec::with_capacity(obs.len());
    let mut next = usize::MAX;
    for o in obs {
        match *o {
            Observation::Angle {
                at,
                back,
                fore,
                value,
                sigma,
            } => {
                for (to, value) in [(back, 0.0), (fore, value)] {
                    list.push(Observation::Direction {
                        at,
                        to,
                        set: next,
                        value,
                        sigma,
                    });
                }
                next -= 1;
            }
            o => list.push(o),
        }
    }
    let mut at: Vec<Option<Point2>> = points
        .iter()
        .map(|p| if p.fixed { p.at } else { None })
        .collect();
    for o in obs {
        if let Observation::Position { p, at: q, .. } = *o {
            at[p] = at[p].or(Some(q));
        }
    }
    if let Some(p) = points.iter().find(|p| p.fixed && p.at.is_none()) {
        return Err(format!("Punkt stały {} nie ma współrzędnych.", p.name));
    }
    // Bez dwóch punktów stałych nie ma od czego zacząć: sieć opiera się na podanych przybliżeniach.
    if at.iter().flatten().count() < 2 {
        at.iter_mut().zip(points).for_each(|(a, p)| *a = a.or(p.at));
    }
    let distance = |a: usize, b: usize| {
        list.iter().find_map(|o| match *o {
            Observation::Distance {
                a: i, b: j, value, ..
            } if (i, j) == (a, b) || (i, j) == (b, a) => Some(value),
            _ => None,
        })
    };
    loop {
        let mut moved = false;
        for p in 0..points.len() {
            if at[p].is_none() {
                if let Some(q) =
                    by_vector(p, &list, &at, plane).or_else(|| locate(p, &list, &at, &distance))
                {
                    at[p] = Some(q);
                    moved = true;
                }
            }
        }
        if moved {
            continue;
        }
        // Utknęliśmy: pomaga jeden punkt z podanymi współrzędnymi.
        match (0..points.len()).find(|&i| at[i].is_none() && points[i].at.is_some()) {
            Some(i) => at[i] = points[i].at,
            None => break,
        }
    }
    let lost: Vec<&str> = points
        .iter()
        .zip(&at)
        .filter(|(_, a)| a.is_none())
        .map(|(p, _)| p.name.as_str())
        .collect();
    if !lost.is_empty() {
        return Err(format!(
            "Nie da się policzyć współrzędnych przybliżonych punktów: {}. Podaj je w projekcie albo dodaj obserwacje.",
            lost.join(", ")
        ));
    }
    Ok(at.into_iter().flatten().collect())
}

/// Punkt z wektora GNSS od albo do punktu znanego.
fn by_vector(
    p: usize,
    obs: &[Observation],
    at: &[Option<Point2>],
    plane: &Plane,
) -> Option<Point2> {
    let to_plane = plane.vector?;
    obs.iter().find_map(|o| match *o {
        Observation::Vector { a, b, d, h, .. } if b == p => {
            let q = at[a]?;
            let [x, y] = to_plane(q, h, d).0;
            Some(Point2::new(q.x + x, q.y + y))
        }
        // Wektor odwrócony zaczyna się na wysokości różniącej się o przewyższenie, co tu nie ma znaczenia.
        Observation::Vector { a, b, d, h, .. } if a == p => {
            let q = at[b]?;
            let [x, y] = to_plane(q, h, d.map(|v| -v)).0;
            Some(Point2::new(q.x + x, q.y + y))
        }
        _ => None,
    })
}

fn locate(
    p: usize,
    obs: &[Observation],
    at: &[Option<Point2>],
    distance: &dyn Fn(usize, usize) -> Option<f64>,
) -> Option<Point2> {
    // Celowe na punkt ze stanowisk, które mają orientację.
    let mut rays: Vec<(Point2, f64)> = Vec::new();
    for o in obs {
        if let Observation::Direction {
            at: s,
            to,
            set,
            value,
            ..
        } = *o
        {
            if to != p {
                continue;
            }
            if let (Some(s0), Some(t)) = (at[s], orientation(obs, at, s, set)) {
                if let Some(d) = distance(s, p) {
                    return Some(polar(s0, value + t, d));
                }
                rays.push((s0, value + t));
            }
        }
    }
    for (i, a) in rays.iter().enumerate() {
        for b in &rays[i + 1..] {
            if (a.1 - b.1).sin().abs() > 0.1 {
                if let Some(q) = azimuth_intersection(a.0, a.1, b.0, b.1) {
                    return Some(q);
                }
            }
        }
    }
    // Stanowisko swobodne: z punktu na znane.
    let mut sets: Vec<usize> = Vec::new();
    for o in obs {
        if let Observation::Direction { at: s, set, .. } = *o {
            if s == p && !sets.contains(&set) {
                sets.push(set);
            }
        }
    }
    for set in sets {
        let sights: Vec<(Point2, f64, Option<f64>)> = obs
            .iter()
            .filter_map(|o| match *o {
                Observation::Direction {
                    at: s,
                    to,
                    set: k,
                    value,
                    ..
                } if s == p && k == set => Some((at[to]?, value, distance(p, to))),
                _ => None,
            })
            .collect();
        let both: Vec<(Point2, Point2)> = sights
            .iter()
            .filter_map(|(q, r, d)| Some((polar(Point2::new(0.0, 0.0), *r, (*d)?), *q)))
            .collect();
        if both.len() > 1 {
            let (from, to): (Vec<_>, Vec<_>) = both.into_iter().unzip();
            if let Ok(fit) = fit_transform(TransformKind::Helmert, &from, &to) {
                return Some(fit.transform.apply(Point2::new(0.0, 0.0)));
            }
        }
        if sights.len() > 2 {
            let list: Vec<(Point2, f64)> = sights.iter().map(|s| (s.0, s.1)).collect();
            if let Ok(r) = resection(&list) {
                return Some(r.point);
            }
        }
    }
    // Same długości: dwa okręgi, a trzecia długość wybiera przecięcie.
    let mut arcs: Vec<(Point2, f64)> = Vec::new();
    for o in obs {
        if let Observation::Distance { a, b, value, .. } = *o {
            let other = if a == p {
                b
            } else if b == p {
                a
            } else {
                continue;
            };
            if let Some(q) = at[other] {
                if !arcs.iter().any(|x| x.0 == q) {
                    arcs.push((q, value));
                }
            }
        }
    }
    if let [a, b, c, ..] = arcs[..] {
        let (q1, q2) = distance_intersection(a.0, a.1, b.0, b.1)?;
        let off = |q: Point2| ((q.x - c.0.x).hypot(q.y - c.0.y) - c.1).abs();
        return Some(if off(q1) <= off(q2) { q1 } else { q2 });
    }
    None
}

// --- Sieć niwelacyjna ---

#[derive(Debug, Clone, PartialEq)]
pub struct Bench {
    pub name: String,
    pub fixed: bool,
    pub h: Option<f64>,
}

/// Różnica wysokości `dh` od punktu `from` do `to` z błędem średnim.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Levelled {
    pub from: usize,
    pub to: usize,
    pub dh: f64,
    pub sigma: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Levelling {
    /// Wysokość i jej błąd średni [m]; zero dla reperu stałego.
    pub heights: Vec<(f64, f64)>,
    pub observations: Vec<Checked>,
    pub quality: Quality,
    /// 1, gdy sieć nie ma reperu stałego.
    pub defect: usize,
}

/// Wyrównuje sieć niwelacyjną.
pub fn adjust_levelling(points: &[Bench], obs: &[Levelled]) -> Result<Levelling, String> {
    if obs.is_empty() {
        return Err("Sieć nie ma obserwacji.".into());
    }
    if let Some(p) = points.iter().find(|p| p.fixed && p.h.is_none()) {
        return Err(format!("Reper stały {} nie ma wysokości.", p.name));
    }
    let free: Vec<usize> = (0..points.len()).filter(|&i| !points[i].fixed).collect();
    if free.is_empty() {
        return Err("Wszystkie punkty są stałe, nie ma czego wyrównywać.".into());
    }
    if free.len() > MAX_UNKNOWNS {
        return Err(format!(
            "Sieć ma {} niewiadomych, a najwięcej może być {MAX_UNKNOWNS}.",
            free.len()
        ));
    }
    let mut place = vec![usize::MAX; points.len()];
    free.iter().enumerate().for_each(|(k, &i)| place[i] = k);
    let mut h: Vec<Option<f64>> = points
        .iter()
        .map(|p| if p.fixed { p.h } else { None })
        .collect();
    let defect = usize::from(free.len() == points.len());
    // Wysokości przybliżone po kolei od znanych; swobodna sieć zaczyna od podanych albo od zera.
    loop {
        let mut moved = false;
        for o in obs {
            match (h[o.from], h[o.to]) {
                (Some(a), None) => (h[o.to], moved) = (Some(a + o.dh), true),
                (None, Some(b)) => (h[o.from], moved) = (Some(b - o.dh), true),
                _ => {}
            }
        }
        if moved {
            continue;
        }
        let Some(i) = h.iter().position(Option::is_none) else {
            break;
        };
        if defect == 1 && h.iter().all(Option::is_none) {
            let start = (0..points.len()).find(|&i| points[i].h.is_some());
            let i = start.unwrap_or(i);
            h[i] = Some(points[i].h.unwrap_or(0.0));
            continue;
        }
        return Err(format!(
            "Punkt {} nie jest połączony z resztą sieci.",
            points[i].name
        ));
    }
    let mut h: Vec<f64> = h.into_iter().flatten().collect();
    if defect == 1 {
        // Średnia wysokość podanych punktów ma zostać bez zmian.
        let given: Vec<(f64, f64)> = points
            .iter()
            .zip(&h)
            .filter_map(|(p, h)| Some((p.h?, *h)))
            .collect();
        if !given.is_empty() {
            let d = given.iter().map(|(g, h)| g - h).sum::<f64>() / given.len() as f64;
            h.iter_mut().for_each(|x| *x += d);
        }
    }
    let rows = |h: &[f64]| -> Result<Vec<Row>, String> {
        obs.iter()
            .map(|o| {
                if o.from == o.to {
                    return Err(format!(
                        "Obserwacja z punktu {} na ten sam punkt.",
                        points[o.from].name
                    ));
                }
                if o.sigma.is_nan() || o.sigma <= 0.0 {
                    return Err("Błąd średni obserwacji musi być dodatni.".into());
                }
                let a = [(o.from, -1.0), (o.to, 1.0)]
                    .into_iter()
                    .filter(|(p, _)| place[*p] != usize::MAX)
                    .map(|(p, s)| (place[p], s))
                    .collect();
                Ok(Row {
                    a,
                    l: o.dh - (h[o.to] - h[o.from]),
                    sigma: o.sigma,
                    cov: None,
                })
            })
            .collect()
    };
    let datum: Vec<Vec<f64>> = if defect == 1 {
        vec![vec![1.0; free.len()]]
    } else {
        Vec::new()
    };
    let (x, q) = solve(&rows(&h)?, free.len(), &datum).map_err(|k| {
        format!(
            "Obserwacje nie wyznaczają sieci w okolicy punktu {}. Dodaj obserwacje albo punkt stały.",
            points[free[k]].name
        )
    })?;
    free.iter().zip(&x).for_each(|(&i, d)| h[i] += d);
    let last = rows(&h)?;
    let v: Vec<f64> = last.iter().map(|r| -r.l).collect();
    let (observations, quality) = check(&last, &v, &q, defect);
    let m = quality.m0.unwrap_or(1.0);
    let heights = h
        .iter()
        .zip(&place)
        .map(|(h, &k)| {
            let mh = if k == usize::MAX {
                0.0
            } else {
                m * q.at(k, k).max(0.0).sqrt()
            };
            (*h, mh)
        })
        .collect();
    Ok(Levelling {
        heights,
        observations,
        quality,
        defect,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chi2_from_tables() {
        for (p, k, want) in [
            (0.975, 1.0, 5.024),
            (0.025, 1.0, 0.000982),
            (0.975, 10.0, 20.483),
            (0.025, 10.0, 3.247),
            (0.95, 100.0, 124.342),
        ] {
            let x = chi2_quantile(p, k);
            assert!((x - want).abs() < 2e-3 * want.max(0.5), "{p} {k}: {x}");
        }
    }

    #[test]
    fn levelling_loop_by_hand() {
        // Trójkąt od reperu 100 m: odchyłka +6 mm rozkłada się po równo.
        let b = |n: &str, h: Option<f64>| Bench {
            name: n.into(),
            fixed: h.is_some(),
            h,
        };
        let o = |from, to, dh| Levelled {
            from,
            to,
            dh,
            sigma: 0.002,
        };
        let p = [b("R", Some(100.0)), b("1", None), b("2", None)];
        let r = adjust_levelling(&p, &[o(0, 1, 1.002), o(1, 2, 2.002), o(2, 0, -2.998)]).unwrap();
        assert!((r.heights[1].0 - 101.0).abs() < 1e-9);
        assert!((r.heights[2].0 - 103.0).abs() < 1e-9);
        assert!(r.observations.iter().all(|c| (c.v + 0.002).abs() < 1e-9));
        assert!(r
            .observations
            .iter()
            .all(|c| (c.redundancy - 1.0 / 3.0).abs() < 1e-9));
        assert_eq!(r.quality.dof, 1);
        assert!((r.quality.m0.unwrap() - 3f64.sqrt()).abs() < 1e-9);
        // Oderwany punkt jest nazwany w komunikacie.
        let p = [
            b("R", Some(100.0)),
            b("1", None),
            b("2", None),
            b("X", None),
        ];
        let e = adjust_levelling(&p, &[o(0, 1, 1.0), o(2, 3, 1.0)]).unwrap_err();
        assert!(e.contains("nie jest połączony"), "{e}");
    }
}
