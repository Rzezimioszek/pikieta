//! Kalibracja skanu: przejście od położenia na obrazie do układu mapy na podstawie punktów dostosowania.
//!
//! Obraz ma współrzędne `[kolumna, wiersz]` w pikselach od lewego górnego rogu (środek pierwszego piksela
//! to 0,5), a mapa `[wschód, północ]`. Rachunek idzie na współrzędnych sprowadzonych do środka ciężkości.

use serde_json::{json, Value};

type P2 = [f64; 2];

/// Rodzaj przekształcenia.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GeoKind {
    /// Przesunięcie, obrót i jedna skala.
    Helmert,
    /// Osobne skale osi i skośność (skurcz papieru).
    Affine,
    /// Zdjęcie płaskiej kartki pod kątem.
    Projective,
    Poly2,
    Poly3,
    /// Cienka płytka: przechodzi dokładnie przez punkty.
    Spline,
}

impl GeoKind {
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "helmert" => Self::Helmert,
            "affine" => Self::Affine,
            "projective" => Self::Projective,
            "poly2" => Self::Poly2,
            "poly3" => Self::Poly3,
            "spline" => Self::Spline,
            _ => return None,
        })
    }

    /// Najmniejsza liczba punktów.
    pub fn least(self) -> usize {
        match self {
            Self::Helmert => 2,
            Self::Affine => 3,
            Self::Projective => 4,
            Self::Poly2 => 6,
            Self::Poly3 => 10,
            Self::Spline => 4,
        }
    }

    fn unknowns(self) -> Option<usize> {
        (self != Self::Spline).then(|| 2 * self.least())
    }
}

/// Środek i skala, które sprowadzają współrzędne do okolic jedności.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Norm {
    at: P2,
    size: f64,
}

impl Norm {
    fn of(p: &[P2]) -> Result<Self, String> {
        let n = p.len() as f64;
        let at = p
            .iter()
            .fold([0.0; 2], |s, q| [s[0] + q[0] / n, s[1] + q[1] / n]);
        let d = p
            .iter()
            .map(|q| (q[0] - at[0]).powi(2) + (q[1] - at[1]).powi(2))
            .sum::<f64>();
        let size = (d / n).sqrt();
        if !size.is_finite() {
            return Err("Niepoprawne współrzędne punktów dostosowania.".into());
        }
        if size < 1e-9 {
            return Err("Punkty dostosowania leżą w jednym miejscu.".into());
        }
        Ok(Norm { at, size })
    }
    fn go(&self, p: P2) -> P2 {
        [
            (p[0] - self.at[0]) / self.size,
            (p[1] - self.at[1]) / self.size,
        ]
    }
    fn back(&self, p: P2) -> P2 {
        [p[0] * self.size + self.at[0], p[1] * self.size + self.at[1]]
    }
}

#[derive(Debug, Clone, PartialEq)]
enum Model {
    /// Wielomian stopnia `degree`: współczynniki przy `monomials`.
    Poly {
        degree: usize,
        e: Vec<f64>,
        n: Vec<f64>,
    },
    Projective([f64; 8]),
    /// Węzły, wagi i część liniowa (stała, u, v).
    Spline {
        at: Vec<P2>,
        e: Vec<f64>,
        n: Vec<f64>,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub struct Georef {
    from: Norm,
    to: Norm,
    model: Model,
}

/// 1, u, v, u², uv, v², u³, u²v, uv², v³.
fn monomials(p: P2, degree: usize) -> Vec<f64> {
    let [u, v] = p;
    let mut out = vec![1.0, u, v];
    if degree >= 2 {
        out.extend([u * u, u * v, v * v]);
    }
    if degree >= 3 {
        out.extend([u * u * u, u * u * v, u * v * v, v * v * v]);
    }
    out
}

/// Funkcja promienista r² ln r (z kwadratu odległości).
fn radial(d2: f64) -> f64 {
    if d2 > 0.0 {
        0.5 * d2 * d2.ln()
    } else {
        0.0
    }
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

const FLAT: &str = "Punkty dostosowania leżą na jednej prostej albo zbyt blisko siebie dla tego rodzaju przekształcenia. Dodaj punkty w innych częściach skanu.";

/// Najmniejsze kwadraty odbiciami Householdera; `a` to wiersze.
fn least_squares(mut a: Vec<Vec<f64>>, mut b: Vec<f64>) -> Result<Vec<f64>, String> {
    let (m, n) = (a.len(), a.first().map_or(0, Vec::len));
    if m < n || n == 0 {
        return Err("Za mało punktów dostosowania.".into());
    }
    let size = a.iter().flatten().fold(0.0f64, |s, v| s.max(v.abs()));
    for k in 0..n {
        let norm = a[k..].iter().map(|r| r[k] * r[k]).sum::<f64>().sqrt();
        if norm <= 1e-7 * size {
            return Err(FLAT.into());
        }
        let alpha = if a[k][k] > 0.0 { -norm } else { norm };
        let mut v: Vec<f64> = a[k..].iter().map(|r| r[k]).collect();
        v[0] -= alpha;
        let vv = dot(&v, &v);
        for c in k..n {
            let s = 2.0 * v.iter().zip(&a[k..]).map(|(x, r)| x * r[c]).sum::<f64>() / vv;
            for (x, r) in v.iter().zip(&mut a[k..]) {
                r[c] -= s * x;
            }
        }
        let s = 2.0 * dot(&v, &b[k..]) / vv;
        for (x, y) in v.iter().zip(&mut b[k..]) {
            *y -= s * x;
        }
    }
    let mut x = vec![0.0; n];
    for k in (0..n).rev() {
        x[k] = (b[k] - dot(&a[k][k + 1..], &x[k + 1..])) / a[k][k];
    }
    Ok(x)
}

/// Dopasowanie rzutowe w układach sprowadzonych: start liniowy i kilka kroków Gaussa-Newtona.
fn projective(f: &[P2], t: &[P2]) -> Result<[f64; 8], String> {
    let (mut a, mut b) = (Vec::new(), Vec::new());
    for (&[u, v], &[x, y]) in f.iter().zip(t) {
        a.push(vec![u, v, 1.0, 0.0, 0.0, 0.0, -u * x, -v * x]);
        a.push(vec![0.0, 0.0, 0.0, u, v, 1.0, -u * y, -v * y]);
        b.extend([x, y]);
    }
    let mut h: [f64; 8] = least_squares(a, b)?.try_into().map_err(|_| FLAT)?;
    for _ in 0..20 {
        let (mut a, mut b) = (Vec::new(), Vec::new());
        for (&[u, v], &[x, y]) in f.iter().zip(t) {
            let w = h[6] * u + h[7] * v + 1.0;
            let px = (h[0] * u + h[1] * v + h[2]) / w;
            let py = (h[3] * u + h[4] * v + h[5]) / w;
            let (u, v, o) = (u / w, v / w, 1.0 / w);
            a.push(vec![u, v, o, 0.0, 0.0, 0.0, -u * px, -v * px]);
            a.push(vec![0.0, 0.0, 0.0, u, v, o, -u * py, -v * py]);
            b.extend([x - px, y - py]);
        }
        let d = least_squares(a, b)?;
        h.iter_mut().zip(&d).for_each(|(h, d)| *h += d);
        if d.iter().all(|v| v.abs() < 1e-13) {
            break;
        }
    }
    // Wszystkie punkty po tej samej stronie horyzontu.
    if f.iter().any(|p| h[6] * p[0] + h[7] * p[1] + 1.0 <= 1e-6) {
        return Err(FLAT.into());
    }
    Ok(h)
}

fn spline(f: &[P2], t: &[P2]) -> Result<Model, String> {
    let n = f.len();
    let row = |p: P2| -> Vec<f64> {
        let mut r: Vec<f64> = f
            .iter()
            .map(|q| radial((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2)))
            .collect();
        r.extend([1.0, p[0], p[1]]);
        r
    };
    let mut a: Vec<Vec<f64>> = f.iter().map(|p| row(*p)).collect();
    for k in 0..3 {
        let mut r: Vec<f64> = f.iter().map(|p| [1.0, p[0], p[1]][k]).collect();
        r.extend([0.0; 3]);
        a.push(r);
    }
    let side = |k: usize| -> Vec<f64> {
        let mut b: Vec<f64> = t.iter().map(|p| p[k]).collect();
        b.resize(n + 3, 0.0);
        b
    };
    Ok(Model::Spline {
        at: f.to_vec(),
        e: least_squares(a.clone(), side(0))?,
        n: least_squares(a, side(1))?,
    })
}

impl Georef {
    pub fn fit(kind: GeoKind, from: &[P2], to: &[P2]) -> Result<Self, String> {
        if from.len() != to.len() || from.len() < kind.least() {
            return Err(format!(
                "Za mało punktów dostosowania: potrzeba co najmniej {}.",
                kind.least()
            ));
        }
        // Wiersze rosną w dół, a północ w górę.
        let from: Vec<P2> = from.iter().map(|p| [p[0], -p[1]]).collect();
        let (nf, nt) = (Norm::of(&from)?, Norm::of(to)?);
        let f: Vec<P2> = from.iter().map(|p| nf.go(*p)).collect();
        let t: Vec<P2> = to.iter().map(|p| nt.go(*p)).collect();
        let poly = |degree: usize| -> Result<Model, String> {
            let a: Vec<Vec<f64>> = f.iter().map(|p| monomials(*p, degree)).collect();
            Ok(Model::Poly {
                degree,
                e: least_squares(a.clone(), t.iter().map(|p| p[0]).collect())?,
                n: least_squares(a, t.iter().map(|p| p[1]).collect())?,
            })
        };
        let model = match kind {
            GeoKind::Helmert => {
                let (mut a, mut b) = (Vec::new(), Vec::new());
                for (&[u, v], p) in f.iter().zip(&t) {
                    a.push(vec![u, -v, 1.0, 0.0]);
                    a.push(vec![v, u, 0.0, 1.0]);
                    b.extend(p);
                }
                let x = least_squares(a, b)?;
                Model::Poly {
                    degree: 1,
                    e: vec![x[2], x[0], -x[1]],
                    n: vec![x[3], x[1], x[0]],
                }
            }
            GeoKind::Affine => poly(1)?,
            GeoKind::Projective => Model::Projective(projective(&f, &t)?),
            GeoKind::Poly2 => poly(2)?,
            GeoKind::Poly3 => poly(3)?,
            GeoKind::Spline => spline(&f, &t)?,
        };
        Ok(Georef {
            from: nf,
            to: nt,
            model,
        })
    }

    fn inner(&self, p: P2) -> P2 {
        match &self.model {
            Model::Poly { degree, e, n } => {
                let m = monomials(p, *degree);
                [dot(&m, e), dot(&m, n)]
            }
            Model::Projective(h) => {
                let w = h[6] * p[0] + h[7] * p[1] + 1.0;
                if w <= 1e-6 {
                    return [f64::NAN; 2];
                }
                [
                    (h[0] * p[0] + h[1] * p[1] + h[2]) / w,
                    (h[3] * p[0] + h[4] * p[1] + h[5]) / w,
                ]
            }
            Model::Spline { at, e, n } => {
                let k = at.len();
                let mut out = [
                    e[k] + e[k + 1] * p[0] + e[k + 2] * p[1],
                    n[k] + n[k + 1] * p[0] + n[k + 2] * p[1],
                ];
                for (i, q) in at.iter().enumerate() {
                    let r = radial((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2));
                    out[0] += e[i] * r;
                    out[1] += n[i] * r;
                }
                out
            }
        }
    }

    /// Piksel `[kolumna, wiersz]` → `[wschód, północ]`; `NaN`, gdy to miejsce leży za horyzontem zdjęcia.
    pub fn apply(&self, p: P2) -> P2 {
        self.to.back(self.inner(self.from.go([p[0], -p[1]])))
    }

    /// Pochodne położenia na mapie po kolumnie i po wierszu.
    pub fn slopes(&self, p: P2) -> [P2; 2] {
        let h = self.from.size * 1e-4;
        let d = |a: P2, b: P2| [(a[0] - b[0]) / (2.0 * h), (a[1] - b[1]) / (2.0 * h)];
        [
            d(self.apply([p[0] + h, p[1]]), self.apply([p[0] - h, p[1]])),
            d(self.apply([p[0], p[1] + h]), self.apply([p[0], p[1] - h])),
        ]
    }

    /// `[wschód, północ]` → piksel, metodą Newtona od miejsca `guess`; `None`, gdy się nie zbiega.
    pub fn pixel(&self, at: P2, guess: P2) -> Option<P2> {
        let mut p = guess;
        for _ in 0..25 {
            let q = self.apply(p);
            let [c, r] = self.slopes(p);
            let det = c[0] * r[1] - c[1] * r[0];
            let (x, y) = (at[0] - q[0], at[1] - q[1]);
            let step = [(x * r[1] - y * r[0]) / det, (y * c[0] - x * c[1]) / det];
            if !step.iter().all(|v| v.is_finite()) {
                return None;
            }
            p = [p[0] + step[0], p[1] + step[1]];
            if step[0].abs().max(step[1].abs()) < 1e-3 {
                return Some(p);
            }
        }
        None
    }

    /// Wielkość piksela w środku obrazu [jednostki mapy].
    pub fn cell(&self, size: P2) -> f64 {
        let [c, r] = self.slopes([size[0] / 2.0, size[1] / 2.0]);
        (c[0] * r[1] - c[1] * r[0]).abs().sqrt()
    }

    /// Przekształcenie liniowe `[E0, dE/kol, dE/wiersz, N0, dN/kol, dN/wiersz]` od rogu obrazu.
    pub fn linear(&self) -> Option<[f64; 6]> {
        if !matches!(self.model, Model::Poly { degree: 1, .. }) {
            return None;
        }
        let o = self.apply([0.0, 0.0]);
        // Na długiej bazie, żeby nie tracić cyfr.
        let k = self.from.size.max(1.0);
        let (c, r) = (self.apply([k, 0.0]), self.apply([0.0, k]));
        Some([
            o[0],
            (c[0] - o[0]) / k,
            (r[0] - o[0]) / k,
            o[1],
            (c[1] - o[1]) / k,
            (r[1] - o[1]) / k,
        ])
    }
}

/// Punkty `[kolumna, wiersz, wschód, północ]` z JSON.
pub fn read_points(v: &Value) -> Result<(Vec<P2>, Vec<P2>), String> {
    let (mut from, mut to) = (Vec::new(), Vec::new());
    for p in v.as_array().ok_or("brak punktów")? {
        let x: Vec<f64> = p
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_f64)
            .collect();
        let [c, r, e, n] = x[..] else {
            return Err("Punkt dostosowania ma mieć cztery liczby.".into());
        };
        from.push([c, r]);
        to.push([e, n]);
    }
    Ok((from, to))
}

/// Kalibracja do podglądu: `{rodzaj, punkty, rozmiar}` → odchyłki, błąd średni, wielkość piksela i ramka skanu.
pub fn georef_json(v: &Value) -> Result<Value, String> {
    let kind = v["rodzaj"]
        .as_str()
        .and_then(GeoKind::parse)
        .ok_or("nieznany rodzaj")?;
    let (from, to) = read_points(&v["punkty"])?;
    let size = [
        v["rozmiar"][0].as_f64().unwrap_or(1.0),
        v["rozmiar"][1].as_f64().unwrap_or(1.0),
    ];
    let g = Georef::fit(kind, &from, &to)?;
    let left: Vec<P2> = from
        .iter()
        .zip(&to)
        .map(|(f, t)| {
            let q = g.apply(*f);
            [t[0] - q[0], t[1] - q[1]]
        })
        .collect();
    let n = from.len();
    let spare = kind.unknowns().map_or(0, |u| 2 * n - u);
    let m0 = (spare > 0).then(|| {
        let vv: f64 = left.iter().map(|v| v[0] * v[0] + v[1] * v[1]).sum();
        (vv / spare as f64).sqrt()
    });
    // Odległość od kalibracji na pozostałe punkty: pokazuje pomyłkę także tam, gdzie odchyłki są zerowe.
    let without = |i: usize| -> Option<f64> {
        if n <= kind.least() || n > 60 {
            return None;
        }
        let rest = |p: &[P2]| -> Vec<P2> {
            p.iter()
                .enumerate()
                .filter(|(k, _)| *k != i)
                .map(|(_, p)| *p)
                .collect()
        };
        let q = Georef::fit(kind, &rest(&from), &rest(&to))
            .ok()?
            .apply(from[i]);
        Some((to[i][0] - q[0]).hypot(to[i][1] - q[1])).filter(|d| d.is_finite())
    };
    let [c, r] = g.slopes([size[0] / 2.0, size[1] / 2.0]);
    let mut frame = Vec::new();
    for (a, b) in [
        ([0, 0], [1, 0]),
        ([1, 0], [0, 1]),
        ([1, 1], [-1, 0]),
        ([0, 1], [0, -1]),
    ] {
        for k in 0..16 {
            let s = f64::from(k) / 16.0;
            let p = g.apply([
                size[0] * (f64::from(a[0]) + s * f64::from(b[0])),
                size[1] * (f64::from(a[1]) + s * f64::from(b[1])),
            ]);
            if p.iter().all(|v| v.is_finite()) {
                frame.push(p);
            }
        }
    }
    Ok(json!({
        "m0": m0,
        "piksel": g.cell(size),
        // Obrót kolumn od wschodu, w prawo [g].
        "obrot": -c[1].atan2(c[0]).to_degrees() / 0.9,
        "odbicie": c[0] * r[1] - c[1] * r[0] > 0.0,
        "punkty": left.iter().enumerate().map(|(i, v)| json!({ "v": v, "bez": without(i) })).collect::<Vec<_>>(),
        "ramka": frame,
        "liniowe": g.linear(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{fit_transform, TransformKind};
    use pikieta_core::Point2;

    const SPOTS: [P2; 12] = [
        [120.0, 80.0],
        [3800.0, 95.0],
        [3790.0, 2900.0],
        [140.0, 2880.0],
        [2000.0, 1500.0],
        [1000.0, 700.0],
        [3000.0, 2200.0],
        [900.0, 2300.0],
        [2900.0, 650.0],
        [2050.0, 2850.0],
        [300.0, 1450.0],
        [3600.0, 1600.0],
    ];

    fn near(a: P2, b: P2, tol: f64) {
        assert!((a[0] - b[0]).hypot(a[1] - b[1]) < tol, "{a:?} {b:?}");
    }

    #[test]
    fn plane_kinds_agree_with_the_control_point_transform() {
        // Zaburzone punkty: porównanie z niezależnym rachunkiem transformacji płaskiej.
        let to: Vec<P2> = SPOTS
            .iter()
            .enumerate()
            .map(|(i, p)| {
                let d = (i as f64 * 1.7).sin() * 0.3;
                [
                    7_500_000.0 + 0.1 * p[0] + 0.004 * p[1] + d,
                    5_790_000.0 + 0.004 * p[0] - 0.1 * p[1] - d * 0.5,
                ]
            })
            .collect();
        let f: Vec<Point2> = SPOTS.iter().map(|p| Point2::new(-p[1], p[0])).collect();
        let t: Vec<Point2> = to.iter().map(|p| Point2::new(p[1], p[0])).collect();
        for (a, b) in [
            (GeoKind::Helmert, TransformKind::Helmert),
            (GeoKind::Affine, TransformKind::Affine),
        ] {
            let g = Georef::fit(a, &SPOTS, &to).unwrap();
            let w = fit_transform(b, &f, &t).unwrap();
            for p in [[0.0, 0.0], [4000.0, 3000.0]] {
                let q = w.transform.apply(Point2::new(-p[1], p[0]));
                near(g.apply(p), [q.y, q.x], 1e-6);
            }
            let r = georef_json(&json!({
                "rodzaj": if a == GeoKind::Helmert { "helmert" } else { "affine" },
                "punkty": SPOTS.iter().zip(&to).map(|(p, t)| [p[0], p[1], t[0], t[1]]).collect::<Vec<_>>(),
                "rozmiar": [4000, 3000],
            }))
            .unwrap();
            assert!((r["m0"].as_f64().unwrap() - w.m0.unwrap()).abs() < 1e-7);
            assert_eq!(r["odbicie"], json!(false));
        }
    }

    #[test]
    fn every_kind_recovers_its_own_deformation_and_inverts_it() {
        let plane = |p: P2| [6_540_000.0 + 0.25 * p[0], 5_480_000.0 - 0.25 * p[1]];
        let tilted = |p: P2| {
            let w = 1.0 + 2e-5 * p[0] - 3e-5 * p[1];
            [6_540_000.0 + 0.25 * p[0] / w, 5_480_000.0 - 0.25 * p[1] / w]
        };
        let bent = |p: P2| {
            let q = plane(p);
            [q[0] + 1e-6 * p[0] * p[1], q[1] + 8e-7 * p[0] * p[0]]
        };
        let twisted = |p: P2| {
            let q = bent(p);
            [q[0] + 2e-10 * p[1].powi(3), q[1] - 1e-10 * p[0].powi(3)]
        };
        type Map<'a> = &'a dyn Fn(P2) -> P2;
        let cases: [(GeoKind, Map); 5] = [
            (GeoKind::Helmert, &plane),
            (GeoKind::Affine, &plane),
            (GeoKind::Projective, &tilted),
            (GeoKind::Poly2, &bent),
            (GeoKind::Poly3, &twisted),
        ];
        for (kind, f) in cases {
            let to: Vec<P2> = SPOTS.iter().map(|p| f(*p)).collect();
            let g = Georef::fit(kind, &SPOTS, &to).unwrap();
            for p in [[1700.0, 1100.0], [3500.0, 2500.0], [10.0, 20.0]] {
                near(g.apply(p), f(p), 2e-5);
                near(g.pixel(f(p), [2000.0, 1500.0]).unwrap(), p, 1e-3);
            }
            assert!((g.cell([4000.0, 3000.0]) - 0.25).abs() < 0.02, "{kind:?}");
        }
    }

    #[test]
    fn spline_passes_through_points_and_shows_a_mistake() {
        let to: Vec<P2> = SPOTS
            .iter()
            .map(|p| {
                [
                    500_000.0 + 0.2 * p[0] + (p[1] / 900.0).sin(),
                    300_000.0 - 0.2 * p[1] + (p[0] / 1100.0).cos(),
                ]
            })
            .collect();
        let g = Georef::fit(GeoKind::Spline, &SPOTS, &to).unwrap();
        for (p, t) in SPOTS.iter().zip(&to) {
            near(g.apply(*p), *t, 1e-6);
        }
        let mut wrong = to;
        wrong[4][0] += 50.0;
        let r = georef_json(&json!({
            "rodzaj": "spline",
            "punkty": SPOTS.iter().zip(&wrong).map(|(p, t)| [p[0], p[1], t[0], t[1]]).collect::<Vec<_>>(),
            "rozmiar": [4000, 3000],
        }))
        .unwrap();
        let bez: Vec<f64> = (0..12)
            .map(|i| r["punkty"][i]["bez"].as_f64().unwrap_or(0.0))
            .collect();
        assert!(r["m0"].is_null());
        assert!((bez[4] - 50.0).abs() < 2.0, "{bez:?}");
    }

    #[test]
    fn swapped_axes_and_bad_points_are_reported() {
        let swapped: Vec<Vec<f64>> = SPOTS
            .iter()
            .map(|p| {
                vec![
                    p[0],
                    p[1],
                    5_480_000.0 - 0.25 * p[1],
                    6_540_000.0 + 0.25 * p[0],
                ]
            })
            .collect();
        let r =
            georef_json(&json!({ "rodzaj": "affine", "punkty": swapped, "rozmiar": [4000, 3000] }))
                .unwrap();
        assert_eq!(r["odbicie"], json!(true));
        let line: Vec<P2> = (0..12)
            .map(|i| [f64::from(i) * 10.0, f64::from(i) * 5.0])
            .collect();
        for k in [
            GeoKind::Affine,
            GeoKind::Projective,
            GeoKind::Poly2,
            GeoKind::Poly3,
            GeoKind::Spline,
        ] {
            assert!(Georef::fit(k, &line, &line).is_err(), "{k:?}");
        }
        assert!(Georef::fit(GeoKind::Affine, &SPOTS[..2], &SPOTS[..2]).is_err());
        assert!(Georef::fit(GeoKind::Helmert, &[[1.0, 1.0]; 3], &SPOTS[..3]).is_err());
    }
}
