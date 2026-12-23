//! Wpasowanie chmury punktów albo modelu 3D na punkty dostosowania: przesunięcie, obrót, skala
//! i na życzenie pochylenie. Kąty mają znaczenie takie jak w `pikieta_grid::place::Place`.

use serde_json::{json, Value};

type P3 = [f64; 3];

/// Co wolno zmienić poza przesunięciem i obrotem wokół osi pionowej.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct PlaceKind {
    pub scale: bool,
    pub tilt: bool,
}

/// Punkt dostosowania: współrzędne pliku (z w górę) i współrzędne w terenie (wschód, północ, wysokość).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pair {
    pub from: P3,
    pub to: [f64; 2],
    pub h: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PlaceFit {
    pub at: [f64; 2],
    /// Przesunięcie w pionie; `None`, gdy żaden punkt nie ma wysokości.
    pub up: Option<f64>,
    /// Obrót w prawo [rad].
    pub turn: f64,
    pub tilt: [f64; 2],
    pub scale: f64,
    /// Odchyłki: teren minus wpasowany punkt (wschód, północ, wysokość).
    pub residuals: Vec<(f64, f64, Option<f64>)>,
    /// Błąd średni na współrzędną; w płaskim wpasowaniu tylko położenia.
    pub m0: Option<f64>,
    /// Błąd średni wysokości w płaskim wpasowaniu.
    pub m0_h: Option<f64>,
}

fn center(it: impl Iterator<Item = P3> + Clone) -> P3 {
    let n = it.clone().count() as f64;
    it.fold([0.0; 3], |s, p| std::array::from_fn(|k| s[k] + p[k] / n))
}
fn sub(a: P3, b: P3) -> P3 {
    std::array::from_fn(|k| a[k] - b[k])
}
fn dot(a: P3, b: P3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn turned(m: &[P3; 3], p: P3) -> P3 {
    std::array::from_fn(|k| dot(m[k], p))
}

/// Wektor własny największej wartości własnej macierzy symetrycznej 4 × 4 (metoda Jacobiego).
fn top_vector(mut a: [[f64; 4]; 4]) -> [f64; 4] {
    let mut v: [[f64; 4]; 4] =
        std::array::from_fn(|i| std::array::from_fn(|j| f64::from(u8::from(i == j))));
    let size: f64 = a.iter().flatten().map(|x| x * x).sum();
    for _ in 0..60 {
        let mut off = 0.0;
        for p in 0..3 {
            for q in p + 1..4 {
                off += a[p][q] * a[p][q];
                if a[p][q] == 0.0 {
                    continue;
                }
                let t = (a[q][q] - a[p][p]) / (2.0 * a[p][q]);
                let t = t.signum() / (t.abs() + t.hypot(1.0));
                let c = 1.0 / t.hypot(1.0);
                let s = t * c;
                for row in &mut a {
                    let (x, y) = (row[p], row[q]);
                    (row[p], row[q]) = (c * x - s * y, s * x + c * y);
                }
                for k in 0..4 {
                    let (x, y) = (a[p][k], a[q][k]);
                    (a[p][k], a[q][k]) = (c * x - s * y, s * x + c * y);
                }
                for row in &mut v {
                    let (x, y) = (row[p], row[q]);
                    (row[p], row[q]) = (c * x - s * y, s * x + c * y);
                }
            }
        }
        if off <= size * 1e-30 {
            break;
        }
    }
    let k = (0..4)
        .max_by(|i, j| a[*i][*i].total_cmp(&a[*j][*j]))
        .unwrap_or(0);
    std::array::from_fn(|i| v[i][k])
}

/// Obrót przestrzenny, który najlepiej przenosi `f` na `t` (kwaternion Horna).
fn rotation(pairs: &[(P3, P3)]) -> [P3; 3] {
    let mut s = [[0.0; 3]; 3];
    for (f, t) in pairs {
        for i in 0..3 {
            for j in 0..3 {
                s[i][j] += f[i] * t[j];
            }
        }
    }
    let [w, x, y, z] = top_vector([
        [
            s[0][0] + s[1][1] + s[2][2],
            s[1][2] - s[2][1],
            s[2][0] - s[0][2],
            s[0][1] - s[1][0],
        ],
        [
            s[1][2] - s[2][1],
            s[0][0] - s[1][1] - s[2][2],
            s[0][1] + s[1][0],
            s[2][0] + s[0][2],
        ],
        [
            s[2][0] - s[0][2],
            s[0][1] + s[1][0],
            s[1][1] - s[0][0] - s[2][2],
            s[1][2] + s[2][1],
        ],
        [
            s[0][1] - s[1][0],
            s[2][0] + s[0][2],
            s[1][2] + s[2][1],
            s[2][2] - s[0][0] - s[1][1],
        ],
    ]);
    [
        [
            w * w + x * x - y * y - z * z,
            2.0 * (x * y - w * z),
            2.0 * (x * z + w * y),
        ],
        [
            2.0 * (x * y + w * z),
            w * w - x * x + y * y - z * z,
            2.0 * (y * z - w * x),
        ],
        [
            2.0 * (x * z - w * y),
            2.0 * (y * z + w * x),
            w * w - x * x - y * y + z * z,
        ],
    ]
}

/// Wpasowanie metodą najmniejszych kwadratów. Bez pochylenia położenie wynika z 2 punktów, a wysokość
/// jest liczona osobno ze średniej; z pochyleniem potrzeba 3 punktów z wysokością, nie na jednej prostej.
pub fn fit_place(pairs: &[Pair], kind: PlaceKind) -> Result<PlaceFit, String> {
    let n = pairs.len();
    let min = if kind.tilt { 3 } else { 2 };
    if n < min {
        return Err(format!("Potrzeba co najmniej {min} punktów dostosowania."));
    }
    if kind.tilt && pairs.iter().any(|p| p.h.is_none()) {
        return Err("Wpasowanie z pochyleniem wymaga wysokości wszystkich punktów.".into());
    }
    // Bez pochylenia wysokość nie wpływa na położenie.
    let flat = |p: P3| if kind.tilt { p } else { [p[0], p[1], 0.0] };
    let from = |p: &Pair| flat(p.from);
    let to = |p: &Pair| flat([p.to[0], p.to[1], p.h.unwrap_or(0.0)]);
    let (cf, ct) = (center(pairs.iter().map(from)), center(pairs.iter().map(to)));
    let d: Vec<(P3, P3)> = pairs
        .iter()
        .map(|p| (sub(from(p), cf), sub(to(p), ct)))
        .collect();
    let spread: f64 = d.iter().map(|(f, _)| dot(*f, *f)).sum();
    let wide: f64 = d.iter().map(|(_, t)| dot(*t, *t)).sum();
    if spread < 1e-6 || wide < 1e-6 {
        return Err("Punkty dostosowania się pokrywają.".into());
    }
    let (turn, tilt, m) = if kind.tilt {
        let line = |v: &dyn Fn(&(P3, P3)) -> P3, size: f64| {
            let mut area = 0.0;
            for a in &d {
                for b in &d {
                    let (a, b) = (v(a), v(b));
                    area += dot(a, a) * dot(b, b) - dot(a, b).powi(2);
                }
            }
            area < 1e-6 * size * size
        };
        if line(&|p| p.0, spread) || line(&|p| p.1, wide) {
            return Err("Punkty dostosowania leżą na jednej prostej.".into());
        }
        let m = rotation(&d);
        (
            -m[1][0].atan2(m[0][0]),
            [m[2][1].atan2(m[2][2]), (-m[2][0]).clamp(-1.0, 1.0).asin()],
            m,
        )
    } else {
        let (re, im) = d.iter().fold((0.0, 0.0), |(re, im), (f, t)| {
            (
                re + t[0] * f[0] + t[1] * f[1],
                im + t[1] * f[0] - t[0] * f[1],
            )
        });
        let a = im.atan2(re);
        let (s, c) = a.sin_cos();
        (-a, [0.0; 2], [[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]])
    };
    let scale = if kind.scale {
        d.iter().map(|(f, t)| dot(*t, turned(&m, *f))).sum::<f64>() / spread
    } else {
        1.0
    };
    if scale <= 0.0 || !scale.is_finite() {
        return Err(
            "Punkty dostosowania nie pasują do siebie. Sprawdź ich numery i kolejność osi.".into(),
        );
    }
    let c = turned(&m, cf);
    let at = [ct[0] - scale * c[0], ct[1] - scale * c[1]];
    let up = if kind.tilt {
        Some(ct[2] - scale * c[2])
    } else {
        let dz: Vec<f64> = pairs
            .iter()
            .filter_map(|p| p.h.map(|h| h - scale * p.from[2]))
            .collect();
        (!dz.is_empty()).then(|| dz.iter().sum::<f64>() / dz.len() as f64)
    };
    let mut fit = PlaceFit {
        at,
        up,
        turn,
        tilt,
        scale,
        residuals: Vec::new(),
        m0: None,
        m0_h: None,
    };
    fit.residuals = pairs
        .iter()
        .map(|p| {
            let q = turned(&m, p.from);
            (
                p.to[0] - at[0] - scale * q[0],
                p.to[1] - at[1] - scale * q[1],
                p.h.zip(up).map(|(h, u)| h - u - scale * q[2]),
            )
        })
        .collect();
    let v = &fit.residuals;
    let flat: f64 = v.iter().map(|v| v.0 * v.0 + v.1 * v.1).sum();
    let high: f64 = v.iter().filter_map(|v| v.2).map(|h| h * h).sum();
    let mean = |sum: f64, count: usize, unknown: usize| {
        (count > unknown).then(|| (sum / (count - unknown) as f64).sqrt())
    };
    let extra = usize::from(kind.scale);
    if kind.tilt {
        fit.m0 = mean(flat + high, 3 * n, 6 + extra);
    } else {
        fit.m0 = mean(flat, 2 * n, 3 + extra);
        fit.m0_h = mean(high, v.iter().filter(|v| v.2.is_some()).count(), 1);
    }
    Ok(fit)
}

/// Odległość każdego punktu od miejsca, na które przenosi go wpasowanie na pozostałe punkty. Gruby błąd
/// nie rozkłada się wtedy na sąsiednie punkty. `None`, gdy pozostałych jest za mało.
pub fn misfits(pairs: &[Pair], kind: PlaceKind) -> Vec<Option<f64>> {
    (0..pairs.len())
        .map(|i| {
            let mut rest = pairs.to_vec();
            let p = rest.remove(i);
            let f = fit_place(&rest, kind).ok()?;
            // Bez obserwacji nadliczbowych odległość byłaby błędem wszystkich punktów naraz.
            f.m0?;
            let [a, b, c] = matrix(f.turn, f.tilt).map(|r| f.scale * dot(r, p.from));
            let dz = p.h.zip(f.up).map_or(0.0, |(h, u)| h - u - c);
            Some(
                (p.to[0] - f.at[0] - a)
                    .hypot(p.to[1] - f.at[1] - b)
                    .hypot(dz),
            )
        })
        .collect()
}

fn matrix(turn: f64, tilt: [f64; 2]) -> [P3; 3] {
    let (st, ct) = turn.sin_cos();
    let (sa, ca) = tilt[0].sin_cos();
    let (sb, cb) = tilt[1].sin_cos();
    [
        [ct * cb, ct * sb * sa + st * ca, ct * sb * ca - st * sa],
        [-st * cb, -st * sb * sa + ct * ca, -st * sb * ca - ct * sa],
        [-sb, cb * sa, cb * ca],
    ]
}

/// Dane i wynik w JSON: `{punkty: [{plik: [x, y, z], e, n, h}], skala, pochylenie, yUp}`.
pub fn place_json(v: &Value) -> Result<Value, String> {
    let kind = PlaceKind {
        scale: v["skala"].as_bool().unwrap_or(false),
        tilt: v["pochylenie"].as_bool().unwrap_or(false),
    };
    let y_up = v["yUp"].as_bool().unwrap_or(false);
    let pairs = v["punkty"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| {
            let num = |v: &Value| v.as_f64().filter(|x| x.is_finite());
            let [x, y, z] = [0, 1, 2].map(|k| num(&p["plik"][k]));
            let (x, y, z) = (x?, y?, z?);
            Some(Pair {
                from: if y_up { [x, -z, y] } else { [x, y, z] },
                to: [num(&p["e"])?, num(&p["n"])?],
                h: num(&p["h"]),
            })
        })
        .collect::<Option<Vec<_>>>()
        .ok_or("Punkt dostosowania nie ma współrzędnych.")?;
    let f = fit_place(&pairs, kind)?;
    let grad = |a: f64| a * 200.0 / std::f64::consts::PI;
    Ok(json!({
        "at": [f.at[0], f.at[1], f.up],
        "turn": grad(f.turn),
        "tilt": f.tilt.map(grad),
        "scale": f.scale,
        "m0": f.m0,
        "m0h": f.m0_h,
        "punkty": f.residuals.iter().zip(misfits(&pairs, kind)).map(|(v, d)| json!({
            "v": [v.0, v.1, v.2],
            "bez": d,
        })).collect::<Vec<_>>(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const KIND: PlaceKind = PlaceKind {
        scale: true,
        tilt: true,
    };

    fn sample(turn: f64, tilt: [f64; 2], scale: f64) -> Vec<Pair> {
        let m = matrix(turn, tilt);
        [
            [0.0, 0.0, 1.0],
            [40.0, 3.0, 0.5],
            [35.0, 28.0, 7.0],
            [-5.0, 31.0, 2.0],
            [17.0, 14.0, -3.0],
        ]
        .map(|p| {
            let q = turned(&m, p);
            Pair {
                from: p,
                to: [637_000.0 + scale * q[0], 486_000.0 + scale * q[1]],
                h: Some(100.0 + scale * q[2]),
            }
        })
        .to_vec()
    }

    #[test]
    fn recovers_the_position() {
        for turn in [-3.0, -0.4, 0.0, 1.2, 3.1] {
            for tilt in [[0.0, 0.0], [0.3, -0.2], [-1.4, 0.9]] {
                let p = sample(turn, tilt, 1.7);
                let f = fit_place(&p, KIND).unwrap();
                let near = |a: f64, b: f64| assert!((a - b).abs() < 1e-7, "{f:?}");
                near((f.turn - turn).sin(), 0.0);
                near(f.tilt[0], tilt[0]);
                near(f.tilt[1], tilt[1]);
                near(f.scale, 1.7);
                near(f.up.unwrap(), 100.0);
                near(f.m0.unwrap(), 0.0);
            }
        }
    }

    #[test]
    fn level_fit_keeps_scale_and_height_apart() {
        let kind = PlaceKind::default();
        let mut p = sample(0.7, [0.0; 2], 1.0);
        p[1].h = None;
        p[2].h = Some(p[2].h.unwrap() + 0.03);
        let f = fit_place(&p, kind).unwrap();
        assert!((f.turn - 0.7).abs() < 1e-9 && f.scale == 1.0 && f.m0.unwrap() < 1e-7);
        // Cztery wysokości, jedna o 3 cm za duża: średnia przesuwa się o ćwierć tego.
        assert!((f.up.unwrap() - 100.0075).abs() < 1e-7 && f.residuals[1].2.is_none());
        assert!((f.m0_h.unwrap() - 0.015).abs() < 1e-7, "{f:?}");
        p.iter_mut().for_each(|p| p.h = None);
        assert_eq!(fit_place(&p, kind).unwrap().up, None);
        assert_eq!(fit_place(&p[..2], kind).unwrap().residuals.len(), 2);
        assert!(fit_place(&p[..1], kind).is_err());
        assert!(fit_place(&p, KIND).is_err(), "bez wysokości");
        let line: Vec<Pair> = sample(0.0, [0.0; 2], 1.0)
            .iter()
            .enumerate()
            .map(|(i, p)| Pair {
                from: [i as f64, 2.0 * i as f64, 0.0],
                ..*p
            })
            .collect();
        assert!(fit_place(&line, KIND).unwrap_err().contains("prostej"));
    }

    #[test]
    fn misfit_points_at_the_gross_error() {
        let mut p = sample(0.7, [0.1, 0.0], 1.0);
        p[3].to[0] += 0.5;
        let m = misfits(
            &p,
            PlaceKind {
                scale: false,
                tilt: true,
            },
        );
        assert!((m[3].unwrap() - 0.5).abs() < 1e-6, "{m:?}");
        assert!(
            m.iter()
                .enumerate()
                .all(|(i, d)| i == 3 || d.unwrap() < 0.5),
            "{m:?}"
        );
    }
}
