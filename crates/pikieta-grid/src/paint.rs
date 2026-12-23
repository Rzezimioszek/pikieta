//! Zamiana wartości na kolory: kanały RGB, rozciągnięcie, palety, cieniowanie i kolory klas chmury punktów.

use serde_json::Value;

/// Rodzaj obrazu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Mode {
    /// Trzy kanały jako czerwony, zielony i niebieski.
    Rgb,
    /// Jeden kanał przez paletę ciągłą.
    #[default]
    Ramp,
    /// Paleta zapisana w pliku.
    Palette,
    /// Samo cieniowanie rzeźby.
    Shade,
    /// Kolory palety z cieniowaniem.
    Relief,
}

/// Styl rastra.
#[derive(Debug, Clone, PartialEq)]
pub struct Paint {
    pub mode: Mode,
    /// Numery kanałów od 1: trzy dla RGB, inaczej pierwszy.
    pub bands: Vec<usize>,
    /// Zakres wartości każdego kanału rozciągany na pełną skalę.
    pub range: Vec<[f64; 2]>,
    /// Kolory palety od najmniejszej wartości, równomiernie.
    pub colors: Vec<[u8; 3]>,
    /// Przewyższenie rzeźby.
    pub exaggeration: f64,
    pub azimuth: f64,
    pub altitude: f64,
    /// Wartość przezroczysta poza tą, którą podaje plik.
    pub nodata: Option<f64>,
}

/// Barwy hipsometryczne: zieleń nizin, żółć, brąz, biel szczytów.
const TERRAIN: [[u8; 3]; 6] = [
    [70, 140, 90],
    [130, 173, 102],
    [195, 201, 126],
    [212, 183, 122],
    [186, 141, 98],
    [250, 250, 250],
];

impl Default for Paint {
    fn default() -> Self {
        Paint {
            mode: Mode::default(),
            bands: vec![1],
            range: vec![[0.0, 255.0]],
            colors: TERRAIN.to_vec(),
            exaggeration: 3.0,
            azimuth: 315.0,
            altitude: 45.0,
            nodata: None,
        }
    }
}

fn hex(s: &str) -> Option<[u8; 3]> {
    let v = u32::from_str_radix(s.strip_prefix('#')?, 16).ok()?;
    (s.len() == 7).then_some([(v >> 16) as u8, (v >> 8) as u8, v as u8])
}

impl Paint {
    /// Styl z JSON; brakujące pola mają wartości domyślne.
    pub fn read(v: &Value) -> Self {
        let mode = match v["mode"].as_str() {
            Some("rgb") => Mode::Rgb,
            Some("palette") => Mode::Palette,
            Some("shade") => Mode::Shade,
            Some("relief") => Mode::Relief,
            _ => Mode::Ramp,
        };
        let mut p = Paint {
            mode,
            ..Default::default()
        };
        let list = |k: &str| v[k].as_array().into_iter().flatten();
        let bands: Vec<usize> = list("bands")
            .filter_map(|x| x.as_u64().map(|n| (n as usize).max(1)))
            .collect();
        if !bands.is_empty() {
            p.bands = bands;
        }
        let range: Vec<[f64; 2]> = list("range")
            .filter_map(|x| Some([x[0].as_f64()?, x[1].as_f64()?]))
            .collect();
        if !range.is_empty() {
            p.range = range;
        }
        let colors: Vec<[u8; 3]> = list("colors").filter_map(|x| hex(x.as_str()?)).collect();
        if colors.len() > 1 {
            p.colors = colors;
        }
        let num = |k: &str, alt: f64| v[k].as_f64().filter(|x| x.is_finite()).unwrap_or(alt);
        p.exaggeration = num("exaggeration", p.exaggeration).clamp(0.01, 1000.0);
        p.azimuth = num("azimuth", p.azimuth);
        p.altitude = num("altitude", p.altitude).clamp(0.0, 90.0);
        p.nodata = v["nodata"].as_f64();
        p
    }

    pub fn shaded(&self) -> bool {
        matches!(self.mode, Mode::Shade | Mode::Relief)
    }

    /// Kolor palety dla położenia od 0 do 1.
    pub fn color(&self, t: f64) -> [u8; 3] {
        ramp(&self.colors, t)
    }

    fn unit(&self, k: usize, v: f64) -> f64 {
        let [lo, hi] = self
            .range
            .get(k)
            .or(self.range.last())
            .copied()
            .unwrap_or([0.0, 1.0]);
        if hi > lo {
            ((v - lo) / (hi - lo)).clamp(0.0, 1.0)
        } else {
            0.5
        }
    }
}

pub fn ramp(colors: &[[u8; 3]], t: f64) -> [u8; 3] {
    let n = colors.len();
    if n < 2 {
        return colors.first().copied().unwrap_or([128; 3]);
    }
    let x = t.clamp(0.0, 1.0) * (n - 1) as f64;
    let i = (x as usize).min(n - 2);
    let u = x - i as f64;
    [0, 1, 2].map(|k| {
        let (a, b) = (f64::from(colors[i][k]), f64::from(colors[i + 1][k]));
        (a + (b - a) * u).round() as u8
    })
}

/// Wartości kafla z marginesem jednego piksela na brzegach (do cieniowania); `NaN` to brak danych.
pub struct Pixels {
    pub width: usize,
    pub height: usize,
    /// Kanały po kolei, wiersze od północy, z marginesem.
    pub bands: Vec<Vec<f32>>,
    /// Rozmiar piksela w metrach.
    pub cell: [f64; 2],
}

impl Pixels {
    fn at(&self, band: usize, c: usize, r: usize) -> f64 {
        f64::from(self.bands[band][r * (self.width + 2) + c])
    }
}

/// Obraz RGBA kafla bez marginesu.
pub fn paint(px: &Pixels, p: &Paint, palette: &[[u8; 4]]) -> Vec<u8> {
    let (w, h) = (px.width, px.height);
    let mut out = vec![0u8; w * h * 4];
    // Kanał spoza pliku (np. styl skopiowany z innego rastra) zastępuje pierwszy.
    let band = |k: usize| {
        let b = p.bands.get(k).or(p.bands.first()).copied().unwrap_or(1) - 1;
        if b < px.bands.len() {
            b
        } else {
            0
        }
    };
    let bands = [band(0), band(1), band(2)];
    let light = Light::new(p, px.cell);
    for r in 0..h {
        for c in 0..w {
            let v = px.at(bands[0], c + 1, r + 1);
            let missing = |v: f64| v.is_nan() || p.nodata == Some(v);
            if missing(v) {
                continue;
            }
            let color = match p.mode {
                Mode::Rgb => {
                    let g = px.at(bands[1], c + 1, r + 1);
                    let b = px.at(bands[2], c + 1, r + 1);
                    if g.is_nan() || b.is_nan() {
                        continue;
                    }
                    [(0, v), (1, g), (2, b)].map(|(k, v)| (p.unit(k, v) * 255.0).round() as u8)
                }
                Mode::Palette => match palette.get(v as usize) {
                    Some([r, g, b, a]) if *a > 0 => [*r, *g, *b],
                    _ => continue,
                },
                Mode::Ramp => p.color(p.unit(0, v)),
                Mode::Shade => [(light.shade(px, bands[0], c + 1, r + 1) * 255.0) as u8; 3],
                Mode::Relief => {
                    let k = 0.2 + 0.8 * light.shade(px, bands[0], c + 1, r + 1);
                    p.color(p.unit(0, v)).map(|x| (f64::from(x) * k) as u8)
                }
            };
            let i = (r * w + c) * 4;
            out[i..i + 3].copy_from_slice(&color);
            out[i + 3] = 255;
        }
    }
    out
}

/// Oświetlenie z danego kierunku (wzór Horna).
struct Light {
    sx: f64,
    sy: f64,
    az: f64,
    alt: f64,
}

impl Light {
    fn new(p: &Paint, cell: [f64; 2]) -> Self {
        Light {
            sx: cell[0] / p.exaggeration,
            sy: cell[1] / p.exaggeration,
            az: p.azimuth.to_radians(),
            alt: p.altitude.to_radians(),
        }
    }

    fn shade(&self, px: &Pixels, band: usize, c: usize, r: usize) -> f64 {
        let z = px.at(band, c, r);
        let at = |dc: isize, dr: isize| {
            let v = px.at(band, c.wrapping_add_signed(dc), r.wrapping_add_signed(dr));
            if v.is_nan() {
                z
            } else {
                v
            }
        };
        let dzdx = ((at(1, -1) + 2.0 * at(1, 0) + at(1, 1))
            - (at(-1, -1) + 2.0 * at(-1, 0) + at(-1, 1)))
            / (8.0 * self.sx);
        let dzdy = ((at(-1, 1) + 2.0 * at(0, 1) + at(1, 1))
            - (at(-1, -1) + 2.0 * at(0, -1) + at(1, -1)))
            / (8.0 * self.sy);
        let slope = dzdx.hypot(dzdy).atan();
        let aspect = dzdy.atan2(-dzdx);
        (self.alt.sin() * slope.cos()
            + self.alt.cos() * slope.sin() * (std::f64::consts::FRAC_PI_2 - self.az - aspect).cos())
        .clamp(0.0, 1.0)
    }
}

/// Kolory klas ASPRS chmury punktów (numer klasy to miejsce na liście); pozostałe szare.
pub const CLASS_COLORS: [[u8; 3]; 19] = [
    [160, 160, 160], // 0 nieklasyfikowane
    [190, 190, 190], // 1 niesklasyfikowane
    [166, 118, 73],  // 2 grunt
    [170, 220, 120], // 3 niska roślinność
    [90, 180, 80],   // 4 średnia roślinność
    [30, 120, 50],   // 5 wysoka roślinność
    [220, 80, 60],   // 6 budynki
    [255, 0, 255],   // 7 szum
    [120, 120, 120], // 8 punkty charakterystyczne
    [60, 130, 220],  // 9 woda
    [110, 90, 70],   // 10 tory
    [80, 80, 90],    // 11 drogi
    [200, 200, 160], // 12 zakładki
    [250, 200, 40],  // 13 przewód odgromowy
    [255, 160, 0],   // 14 przewód
    [180, 60, 160],  // 15 słup
    [120, 200, 220], // 16 osprzęt
    [150, 150, 210], // 17 most
    [255, 0, 180],   // 18 szum wysoki
];

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn plane(f: impl Fn(f64, f64) -> f32) -> Pixels {
        let (w, h) = (4, 4);
        let mut v = Vec::new();
        for r in 0..h + 2 {
            for c in 0..w + 2 {
                v.push(f(c as f64, r as f64));
            }
        }
        Pixels {
            width: w,
            height: h,
            bands: vec![v],
            cell: [1.0, 1.0],
        }
    }

    #[test]
    fn stretch_and_nodata() {
        let p = Paint::read(
            &json!({ "range": [[0, 10]], "colors": ["#000000", "#ffffff"], "nodata": 5 }),
        );
        let px = plane(|c, r| if r == 1.0 { f32::NAN } else { c as f32 });
        let out = paint(&px, &p, &[]);
        assert_eq!(&out[..4], [0, 0, 0, 0]);
        // Drugi wiersz: kolumna 0 ma wartość 1 z 10.
        assert_eq!(&out[16..20], [26, 26, 26, 255]);
        let five = plane(|_, _| 5.0);
        assert!(paint(&five, &p, &[]).iter().all(|v| *v == 0));
    }

    #[test]
    fn light_comes_from_north_west() {
        let mut p = Paint::read(&json!({ "mode": "shade", "exaggeration": 1 }));
        // Stok opadający na północny zachód jest jaśniejszy niż na południowy wschód.
        let nw = paint(&plane(|c, r| (c + r) as f32), &p, &[])[0];
        let se = paint(&plane(|c, r| -(c + r) as f32), &p, &[])[0];
        let flat = paint(&plane(|_, _| 1.0), &p, &[])[0];
        assert!(nw > flat && flat > se, "{nw} {flat} {se}");
        assert_eq!(flat, (45f64.to_radians().sin() * 255.0) as u8);
        p.azimuth = 135.0;
        assert!(paint(&plane(|c, r| (c + r) as f32), &p, &[])[0] < flat);
    }

    #[test]
    fn palette_and_missing_bands() {
        let p = Paint::read(&json!({ "mode": "palette" }));
        let out = paint(&plane(|_, _| 1.0), &p, &[[0; 4], [1, 2, 3, 255]]);
        assert_eq!(&out[..4], [1, 2, 3, 255]);
        let p = Paint::read(&json!({ "mode": "rgb", "bands": [4, 5, 6], "range": [[0, 1]] }));
        assert_eq!(&paint(&plane(|_, _| 1.0), &p, &[])[..4], [255; 4]);
    }
}
