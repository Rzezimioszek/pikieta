//! Położenie chmury albo modelu w układzie warstwy: przesunięcie, obrót, pochylenie, skala i oś pionowa.

use serde_json::{json, Value};

/// `X = at + scale · Rz(turn) · Ry(tilt[1]) · Rx(tilt[0]) · X_pliku`; przy osi Y w górę plik jest
/// najpierw stawiany tak, żeby w górę szła oś Z.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Place {
    /// Wschód, północ i wysokość początku układu pliku.
    pub at: [f64; 3],
    /// Obrót w prawo [rad].
    pub turn: f64,
    /// Pochylenie: obrót wokół osi x (y przechodzi w z) i wokół osi y (z przechodzi w x) [rad].
    pub tilt: [f64; 2],
    pub scale: f64,
    pub y_up: bool,
}

impl Default for Place {
    fn default() -> Self {
        Place {
            at: [0.0; 3],
            turn: 0.0,
            tilt: [0.0; 2],
            scale: 1.0,
            y_up: false,
        }
    }
}

const GRAD: f64 = std::f64::consts::PI / 200.0;

impl Place {
    /// Z JSON: `at`, `turn` i `tilt` w gradach, `scale`, `yUp` (bez niego zostaje `y_up`).
    pub fn read(v: &Value, y_up: bool) -> Result<Self, String> {
        let bad = || "Położenie jest niepoprawne.".to_string();
        let mut at = [0.0; 3];
        for (k, a) in at.iter_mut().enumerate() {
            *a = v["at"][k].as_f64().ok_or_else(bad)?;
        }
        let angle = |v: &Value| v.as_f64().unwrap_or(0.0) * GRAD;
        let p = Place {
            at,
            turn: angle(&v["turn"]),
            tilt: [angle(&v["tilt"][0]), angle(&v["tilt"][1])],
            scale: v["scale"].as_f64().unwrap_or(1.0),
            y_up: v["yUp"].as_bool().unwrap_or(y_up),
        };
        let ok = at.iter().chain(&p.tilt).chain([&p.turn, &p.scale]);
        if !(ok.into_iter().all(|x| x.is_finite()) && p.scale > 0.0) {
            return Err(bad());
        }
        Ok(p)
    }

    pub fn json(&self) -> Value {
        json!({
            "at": self.at,
            "turn": self.turn / GRAD,
            "tilt": self.tilt.map(|t| t / GRAD),
            "scale": self.scale,
            "yUp": self.y_up,
        })
    }

    /// Przeliczenie gotowe do użycia na wielu punktach.
    pub fn motion(&self) -> Motion {
        let (st, ct) = self.turn.sin_cos();
        let (sa, ca) = self.tilt[0].sin_cos();
        let (sb, cb) = self.tilt[1].sin_cos();
        // Rz w prawo to zwykły obrót o kąt przeciwny.
        let mut m = [
            [ct * cb, ct * sb * sa + st * ca, ct * sb * ca - st * sa],
            [-st * cb, -st * sb * sa + ct * ca, -st * sb * ca - ct * sa],
            [-sb, cb * sa, cb * ca],
        ];
        if self.y_up {
            // (x, y, z) pliku to (x, −z, y).
            m = m.map(|[a, b, c]| [a, c, -b]);
        }
        Motion {
            m,
            at: self.at,
            scale: self.scale,
            same: *self == Place::default(),
        }
    }
}

/// Macierz obrotu z przesunięciem i skalą.
#[derive(Debug, Clone, Copy)]
pub struct Motion {
    m: [[f64; 3]; 3],
    at: [f64; 3],
    scale: f64,
    /// Plik zostaje na swoim miejscu.
    pub same: bool,
}

impl Motion {
    pub fn apply(&self, p: [f64; 3]) -> [f64; 3] {
        if self.same {
            return p;
        }
        std::array::from_fn(|k| {
            let r = &self.m[k];
            self.at[k] + self.scale * (r[0] * p[0] + r[1] * p[1] + r[2] * p[2])
        })
    }

    pub fn invert(&self, p: [f64; 3]) -> [f64; 3] {
        if self.same {
            return p;
        }
        let d: [f64; 3] = std::array::from_fn(|k| (p[k] - self.at[k]) / self.scale);
        std::array::from_fn(|k| self.m[0][k] * d[0] + self.m[1][k] * d[1] + self.m[2][k] * d[2])
    }
}

/// Prostopadłościan obejmujący `b` po przeliczeniu narożników.
pub fn hull(b: [[f64; 3]; 2], f: impl Fn([f64; 3]) -> [f64; 3]) -> [[f64; 3]; 2] {
    bounds((0..8).map(|i| f(std::array::from_fn(|k| b[(i >> k) & 1][k]))))
}

pub fn bounds(points: impl Iterator<Item = [f64; 3]>) -> [[f64; 3]; 2] {
    let mut e = [[f64::INFINITY; 3], [f64::NEG_INFINITY; 3]];
    for p in points {
        for k in 0..3 {
            e[0][k] = e[0][k].min(p[k]);
            e[1][k] = e[1][k].max(p[k]);
        }
    }
    e
}
