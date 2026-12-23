//! Model 3D z teksturami (OBJ, glTF, GLB, PLY): kafle mapy z widokiem z góry, wysokości, bufor sceny 3D
//! oraz model wysokościowy i ortofotomapa jako rastry.
//!
//! Model bywa w układzie lokalnym, więc ma położenie: przesunięcie, obrót, skalę i oś pionową.

use serde_json::{json, Value};
use terrio::crs::SpatialRef;
use terrio::raster::{CrsInfo, DataType, Raster as Pixels, RasterConfig, RasterData};
use terrio::RasterDataset;

use crate::model_read::{self as read, Mesh};
use crate::raster::fits;
use crate::{epsg_of, err, exact, srs, Tile};

/// Łączna wielkość tekstur rozpakowanych do rysowania z góry [B].
#[cfg(target_family = "wasm")]
const TEXTURES: usize = 192 << 20;
#[cfg(not(target_family = "wasm"))]
const TEXTURES: usize = 768 << 20;
const NODATA: f64 = -9999.0;

/// Położenie modelu w układzie warstwy.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Place {
    /// Wschód, północ i wysokość początku układu modelu.
    pub at: [f64; 3],
    /// Obrót w prawo [rad].
    pub turn: f64,
    pub scale: f64,
    pub y_up: bool,
}

/// Obraz z kolejnymi pomniejszeniami o połowę (RGB).
struct Picture {
    levels: Vec<(usize, usize, Vec<u8>)>,
}

impl Picture {
    fn new(w: usize, h: usize, rgb: Vec<u8>, side: usize) -> Self {
        let mut levels = vec![(w, h, rgb)];
        while let Some((w, h, from)) = levels.last().filter(|l| l.0 > 1 && l.1 > 1) {
            let (nw, nh) = (w / 2, h / 2);
            let mut out = Vec::with_capacity(nw * nh * 3);
            for y in 0..nh {
                for x in 0..nw {
                    for c in 0..3 {
                        let at = |dx, dy| u32::from(from[((2 * y + dy) * w + 2 * x + dx) * 3 + c]);
                        out.push(((at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1) + 2) / 4) as u8);
                    }
                }
            }
            levels.push((nw, nh, out));
        }
        // Za duże poziomy odpadają od razu.
        while levels.len() > 1 && levels[0].0.max(levels[0].1) > side {
            levels.remove(0);
        }
        Picture { levels }
    }

    /// Barwa w punkcie tekstury; `level` to pomniejszenie względem pierwszego poziomu.
    fn color(&self, u: f64, v: f64, level: usize) -> [u8; 3] {
        let (w, h, p) = &self.levels[level.min(self.levels.len() - 1)];
        let at =
            |t: f64, n: usize| ((t - t.floor()) * n as f64).min(n as f64 - 1.0).max(0.0) as usize;
        let i = (at(v, *h) * w + at(u, *w)) * 3;
        [p[i], p[i + 1], p[i + 2]]
    }
}

fn decode(i: &read::Image, side: usize) -> Option<Picture> {
    match i.mime {
        "image/jpeg" => {
            let mut d = jpeg_decoder::Decoder::new(i.bytes.as_slice());
            d.read_info().ok()?;
            let full = d.info()?;
            // Dekoder umie od razu pomniejszyć obraz 2, 4 albo 8 razy.
            let k = (full.width.max(full.height) as usize).div_ceil(side).max(1) as u16;
            let (w, h) = d.scale(full.width / k, full.height / k).ok()?;
            let px = d.decode().ok()?;
            let rgb = match d.info()?.pixel_format {
                jpeg_decoder::PixelFormat::RGB24 => px,
                jpeg_decoder::PixelFormat::L8 => px.iter().flat_map(|v| [*v; 3]).collect(),
                _ => return None,
            };
            (rgb.len() == usize::from(w) * usize::from(h) * 3)
                .then(|| Picture::new(w.into(), h.into(), rgb, side))
        }
        "image/png" => {
            let mut d = png::Decoder::new(std::io::Cursor::new(&i.bytes));
            d.set_transformations(png::Transformations::normalize_to_color8());
            let mut r = d.read_info().ok()?;
            let mut buf = vec![0; r.output_buffer_size()?];
            let o = r.next_frame(&mut buf).ok()?;
            let n = o.color_type.samples();
            let rgb: Vec<u8> = buf[..o.buffer_size()]
                .chunks_exact(n)
                .flat_map(|p| if n < 3 { [p[0]; 3] } else { [p[0], p[1], p[2]] })
                .collect();
            let (w, h) = (o.width as usize, o.height as usize);
            (rgb.len() == w * h * 3).then(|| Picture::new(w, h, rgb, side))
        }
        _ => None,
    }
}

/// Model przeliczony do układu mapy: wierzchołki od `origin` i trójkąty podzielone na komórki.
struct View {
    epsg: u32,
    origin: [f64; 3],
    at: Vec<[f32; 3]>,
    bbox: [f64; 4],
    size: f64,
    cols: usize,
    rows: usize,
    start: Vec<u32>,
    order: Vec<u32>,
}

impl View {
    fn cells(&self, b: &[f64; 4]) -> Option<[usize; 4]> {
        let e = &self.bbox;
        if b[0] > e[2] || b[2] < e[0] || b[1] > e[3] || b[3] < e[1] {
            return None;
        }
        let at = |v: f64, o: f64, n: usize| {
            ((v - o) / self.size).floor().clamp(0.0, (n - 1) as f64) as usize
        };
        Some([
            at(b[0], e[0], self.cols),
            at(b[1], e[1], self.rows),
            at(b[2], e[0], self.cols),
            at(b[3], e[1], self.rows),
        ])
    }

    fn corners(&self, f: &[u32; 3]) -> [[f64; 3]; 3] {
        f.map(|i| {
            let p = self.at[i as usize];
            std::array::from_fn(|k| f64::from(p[k]) + self.origin[k])
        })
    }

    /// Trójkąty z komórek przecinających prostokąt, bez powtórzeń.
    fn within(&self, b: &[f64; 4]) -> Vec<u32> {
        let Some([c0, r0, c1, r1]) = self.cells(b) else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for r in r0..=r1 {
            let (a, z) = (
                self.start[r * self.cols + c0],
                self.start[r * self.cols + c1 + 1],
            );
            out.extend_from_slice(&self.order[a as usize..z as usize]);
        }
        out.sort_unstable();
        out.dedup();
        out
    }
}

pub struct Model {
    mesh: Mesh,
    crs: SpatialRef,
    assumed: bool,
    place: Place,
    /// Zasięg w układzie warstwy: minimum i maksimum trzech osi.
    extent: [[f64; 3]; 2],
    view: Option<View>,
    pictures: Option<Vec<Option<Picture>>>,
}

/// Wynik rysowania z góry: numer trójkąta i wysokość każdego piksela.
struct Drawn {
    face: Vec<u32>,
    z: Vec<f64>,
}

impl Model {
    #[cfg(not(target_family = "wasm"))]
    pub fn open_path(path: &str, fallback: Option<u32>) -> Result<Self, String> {
        let bytes = std::fs::read(path).map_err(|e| format!("Nie można odczytać pliku: {e}"))?;
        Self::new(
            read::read(path, bytes, &|n| read::beside(path, n))?,
            fallback,
        )
    }

    /// Model z plików w pamięci: pierwszy pasujący jest główny, reszta to materiały i tekstury.
    pub fn open_files(
        mut files: Vec<(String, Vec<u8>)>,
        fallback: Option<u32>,
    ) -> Result<Self, String> {
        let i = files
            .iter()
            .position(|(n, b)| is_model(n, b))
            .ok_or("Nie ma pliku w obsługiwanym formacie.")?;
        let (name, bytes) = files.swap_remove(i);
        let m = read::read(&name, bytes, &|n| read::find(&files, n).cloned())?;
        Self::new(m, fallback)
    }

    fn new(mesh: Mesh, fallback: Option<u32>) -> Result<Self, String> {
        let known = mesh.epsg.and_then(|c| srs(c).ok());
        let crs = match (&known, fallback) {
            (Some(c), _) => c.clone(),
            (None, Some(c)) => srs(c)?,
            (None, None) => srs(2180)?,
        };
        let place = Place {
            at: mesh.shift.unwrap_or([0.0; 3]),
            turn: 0.0,
            scale: 1.0,
            y_up: mesh.y_up,
        };
        let mut m = Model {
            mesh,
            crs,
            assumed: known.is_none(),
            place,
            extent: [[0.0; 3]; 2],
            view: None,
            pictures: None,
        };
        m.measure();
        Ok(m)
    }

    /// Wierzchołek w układzie warstwy.
    fn world(&self, i: usize) -> [f64; 3] {
        let p = self.mesh.at[i];
        let v: [f64; 3] = std::array::from_fn(|k| f64::from(p[k]) + self.mesh.base[k]);
        let [x, y, z] = if self.place.y_up {
            [v[0], -v[2], v[1]]
        } else {
            v
        };
        let (s, c) = self.place.turn.sin_cos();
        let k = self.place.scale;
        [
            self.place.at[0] + k * (x * c + y * s),
            self.place.at[1] + k * (y * c - x * s),
            self.place.at[2] + k * z,
        ]
    }

    fn measure(&mut self) {
        let mut e = [[f64::INFINITY; 3], [f64::NEG_INFINITY; 3]];
        for i in 0..self.mesh.at.len() {
            let p = self.world(i);
            for k in 0..3 {
                e[0][k] = e[0][k].min(p[k]);
                e[1][k] = e[1][k].max(p[k]);
            }
        }
        self.extent = e;
        self.view = None;
    }

    pub fn set_epsg(&mut self, epsg: u32) -> Result<(), String> {
        self.crs = srs(epsg)?;
        self.view = None;
        Ok(())
    }

    pub fn epsg(&self) -> Option<u32> {
        epsg_of(&self.crs)
    }

    /// Ustawia położenie: `at` (wschód, północ, wysokość), `turn` w gradach, `scale`, `yUp`.
    pub fn set_place(&mut self, v: &Value) -> Result<(), String> {
        let bad = || "Położenie modelu jest niepoprawne.".to_string();
        let mut at = [0.0; 3];
        for (k, a) in at.iter_mut().enumerate() {
            *a = v["at"][k].as_f64().ok_or_else(bad)?;
        }
        let p = Place {
            at,
            turn: v["turn"].as_f64().unwrap_or(0.0).to_radians() * 0.9,
            scale: v["scale"].as_f64().unwrap_or(1.0),
            y_up: v["yUp"].as_bool().unwrap_or(self.place.y_up),
        };
        if !(at.iter().chain([&p.turn]).all(|x| x.is_finite())
            && p.scale > 0.0
            && p.scale.is_finite())
        {
            return Err(bad());
        }
        self.place = p;
        self.measure();
        Ok(())
    }

    pub fn extent(&self) -> [f64; 4] {
        let [a, b] = self.extent;
        [a[0], a[1], b[0], b[1]]
    }

    pub fn info(&self) -> Value {
        let [a, b] = self.extent;
        json!({
            "epsg": self.epsg(),
            "crs": self.crs.name(),
            "assumed": self.assumed,
            "extent": self.extent(),
            "z": [a[2], b[2]],
            "faces": self.mesh.faces.len(),
            "vertices": self.mesh.at.len(),
            "textures": self.mesh.images.len(),
            "colors": !self.mesh.color.is_empty(),
            "format": self.mesh.format,
            "notes": self.mesh.notes,
            // Współrzędne bliskie zera: model trzeba ustawić na mapie.
            "local": self.place.at == [0.0; 3] && a[0].abs().max(a[1].abs()).max(b[0].abs()).max(b[1].abs()) < 50_000.0,
            "place": {
                "at": self.place.at,
                "turn": self.place.turn.to_degrees() / 0.9,
                "scale": self.place.scale,
                "yUp": self.place.y_up,
            },
        })
    }

    fn view(&mut self, epsg: u32) -> Result<(), String> {
        if self.view.as_ref().is_some_and(|v| v.epsg == epsg) {
            return Ok(());
        }
        let to = srs(epsg)?;
        let same = to.same_as(&self.crs) || self.crs.is_unknown();
        let convert = if same {
            None
        } else {
            Some(terrio::crs::Transformer::new(&exact(&self.crs), &exact(&to)).map_err(err)?)
        };
        let n = self.mesh.at.len();
        let mut origin = [0.0; 3];
        let mut at = Vec::with_capacity(n);
        let mut e = [
            f64::INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::NEG_INFINITY,
        ];
        for i in 0..n {
            let mut p = self.world(i);
            if let Some(t) = &convert {
                (p[0], p[1]) = t.transform(p[0], p[1]).map_err(err)?;
            }
            if p.iter().any(|v| !v.is_finite()) {
                return Err("Modelu nie da się przeliczyć do układu mapy.".into());
            }
            if i == 0 {
                origin = p.map(f64::floor);
            }
            e = [
                e[0].min(p[0]),
                e[1].min(p[1]),
                e[2].max(p[0]),
                e[3].max(p[1]),
            ];
            at.push(std::array::from_fn(|k| (p[k] - origin[k]) as f32));
        }
        const SIDE: f64 = 256.0;
        let size = ((e[2] - e[0]).max(e[3] - e[1]) / SIDE).max(1e-9);
        let mut v = View {
            epsg,
            origin,
            at,
            bbox: e,
            size,
            cols: ((e[2] - e[0]) / size) as usize + 1,
            rows: ((e[3] - e[1]) / size) as usize + 1,
            start: Vec::new(),
            order: Vec::new(),
        };
        let mut start = vec![0u32; v.cols * v.rows + 1];
        let each = |v: &View, put: &mut dyn FnMut(usize, u32)| {
            for (i, f) in self.mesh.faces.iter().enumerate() {
                let c = v.corners(f);
                let mm = |k: usize| {
                    c.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |a, p| {
                        (a.0.min(p[k]), a.1.max(p[k]))
                    })
                };
                let ((x0, x1), (y0, y1)) = (mm(0), mm(1));
                // Zaokrąglenie do pojedynczej precyzji może wyjść odrobinę poza zasięg.
                let Some([c0, r0, c1, r1]) = v.cells(&[
                    x0.min(v.bbox[2]),
                    y0.min(v.bbox[3]),
                    x1.max(v.bbox[0]),
                    y1.max(v.bbox[1]),
                ]) else {
                    continue;
                };
                for r in r0..=r1 {
                    for c in c0..=c1 {
                        put(r * v.cols + c, i as u32);
                    }
                }
            }
        };
        let mut total = 0u64;
        each(&v, &mut |c, _| {
            start[c + 1] += 1;
            total += 1;
        });
        if total > u64::from(u32::MAX) {
            return Err("Model jest za duży do narysowania na mapie.".into());
        }
        for i in 1..start.len() {
            start[i] += start[i - 1];
        }
        let mut next = start.clone();
        let mut order = vec![0u32; total as usize];
        each(&v, &mut |c, i| {
            order[next[c] as usize] = i;
            next[c] += 1;
        });
        v.start = start;
        v.order = order;
        self.view = Some(v);
        Ok(())
    }

    /// Najwyższy trójkąt w środku każdego piksela; `None`, gdy model nie zachodzi na kafel.
    fn draw(&mut self, t: &Tile) -> Result<Option<Drawn>, String> {
        self.view(t.epsg)?;
        let Some(v) = &self.view else { return Ok(None) };
        let list = v.within(&t.bbox);
        if list.is_empty() {
            return Ok(None);
        }
        let (rx, ry) = (
            (t.bbox[2] - t.bbox[0]) / t.width as f64,
            (t.bbox[3] - t.bbox[1]) / t.height as f64,
        );
        let mut out = Drawn {
            face: vec![u32::MAX; t.width * t.height],
            z: vec![f64::NEG_INFINITY; t.width * t.height],
        };
        for i in list {
            let c = v.corners(&self.mesh.faces[i as usize]);
            // Położenie w pikselach; środek piksela to liczba całkowita.
            let p = c.map(|p| [(p[0] - t.bbox[0]) / rx - 0.5, (t.bbox[3] - p[1]) / ry - 0.5]);
            let area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1])
                - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
            if area.abs() < 1e-12 {
                continue;
            }
            let mm = |k: usize, n: usize| {
                let lo = p[0][k].min(p[1][k]).min(p[2][k]).ceil().max(0.0);
                let hi = p[0][k]
                    .max(p[1][k])
                    .max(p[2][k])
                    .floor()
                    .min(n as f64 - 1.0);
                (lo as usize, hi)
            };
            let ((x0, x1), (y0, y1)) = (mm(0, t.width), mm(1, t.height));
            if x1 < x0 as f64 || y1 < y0 as f64 {
                continue;
            }
            for y in y0..=y1 as usize {
                for x in x0..=x1 as usize {
                    let q = [x as f64, y as f64];
                    let [a, b, c2] = weights(&p, q, area);
                    if a < -1e-9 || b < -1e-9 || c2 < -1e-9 {
                        continue;
                    }
                    let z = a * c[0][2] + b * c[1][2] + c2 * c[2][2];
                    let k = y * t.width + x;
                    if z > out.z[k] {
                        out.z[k] = z;
                        out.face[k] = i;
                    }
                }
            }
        }
        Ok(Some(out))
    }

    fn pictures(&mut self) {
        if self.pictures.is_none() {
            let n = self.mesh.images.len().max(1);
            // Poziomy pomniejszone dokładają jedną trzecią.
            let side = ((TEXTURES / n / 4) as f64).sqrt().clamp(256.0, 4096.0) as usize;
            self.pictures = Some(self.mesh.images.iter().map(|i| decode(i, side)).collect());
        }
    }

    /// Kafel RGBA z widokiem z góry; `None`, gdy model na niego nie zachodzi.
    pub fn tile(&mut self, t: Tile) -> Result<Option<Vec<u8>>, String> {
        t.check()?;
        let Some(d) = self.draw(&t)? else {
            return Ok(None);
        };
        self.pictures();
        let (Some(v), Some(pictures)) = (&self.view, &self.pictures) else {
            return Ok(None);
        };
        let (rx, ry) = (
            (t.bbox[2] - t.bbox[0]) / t.width as f64,
            (t.bbox[3] - t.bbox[1]) / t.height as f64,
        );
        let mut out = vec![0u8; t.width * t.height * 4];
        for (k, &i) in d.face.iter().enumerate() {
            if i == u32::MAX {
                continue;
            }
            let f = &self.mesh.faces[i as usize];
            let at = self
                .mesh
                .parts
                .partition_point(|p| p.start + p.count <= i as usize);
            let m = &self.mesh.materials[self.mesh.parts[at].material];
            let c = v.corners(f);
            let p = c.map(|p| [p[0], p[1]]);
            let area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1])
                - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
            let q = [
                t.bbox[0] + ((k % t.width) as f64 + 0.5) * rx,
                t.bbox[3] - ((k / t.width) as f64 + 0.5) * ry,
            ];
            let w = weights(&p, q, area);
            let picture = m
                .image
                .and_then(|i| pictures[i].as_ref())
                .filter(|_| !self.mesh.uv.is_empty());
            let mut rgb = [m.color[0], m.color[1], m.color[2]].map(f64::from);
            if !self.mesh.color.is_empty() {
                for (n, c) in rgb.iter_mut().enumerate() {
                    let x: f64 = (0..3)
                        .map(|j| w[j] * f64::from(self.mesh.color[f[j] as usize][n]))
                        .sum();
                    // Szarość domyślnego materiału nie przyciemnia barw wierzchołków.
                    *c = if m.image.is_none() && m.color == [205, 205, 200, 255] {
                        x
                    } else {
                        *c * x / 255.0
                    };
                }
            }
            if let Some(pic) = picture {
                let uv = f.map(|i| self.mesh.uv[i as usize].map(f64::from));
                let (tw, th) = (pic.levels[0].0 as f64, pic.levels[0].1 as f64);
                let texels = ((uv[1][0] - uv[0][0]) * (uv[2][1] - uv[0][1])
                    - (uv[2][0] - uv[0][0]) * (uv[1][1] - uv[0][1]))
                    .abs()
                    * tw
                    * th;
                let per_pixel = texels / (area.abs() / (rx * ry)).max(1e-12);
                let level = (per_pixel.max(1.0).log2() / 2.0) as usize;
                let at = |n: usize| (0..3).map(|j| w[j] * uv[j][n]).sum::<f64>();
                let c = pic.color(at(0), at(1), level);
                for n in 0..3 {
                    // Barwa materiału z teksturą to zwykle biel; MTL podaje tu bywa przypadkową szarość.
                    rgb[n] = f64::from(c[n]);
                }
            } else {
                // Bez tekstury kształt widać dopiero dzięki światłu, z północnego zachodu.
                let n = normal(&c);
                let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-300);
                let s = if n[2] < 0.0 { -1.0 } else { 1.0 };
                let dot = s * (-n[0] + n[1] + 1.6 * n[2]) / len / 4.56f64.sqrt();
                rgb = rgb.map(|v| v * (0.55 + 0.45 * dot.max(0.0)) * 1.05);
            }
            for n in 0..3 {
                out[k * 4 + n] = rgb[n].clamp(0.0, 255.0) as u8;
            }
            out[k * 4 + 3] = m.color[3].max(1);
        }
        Ok(Some(out))
    }

    /// Wysokości najwyższej powierzchni w punktach (wschód, północ); `NaN` poza modelem.
    pub fn values(&mut self, points: &[[f64; 2]], epsg: u32) -> Result<Vec<f64>, String> {
        self.view(epsg)?;
        let Some(v) = &self.view else {
            return Ok(Vec::new());
        };
        Ok(points
            .iter()
            .map(|q| {
                let mut best = f64::NEG_INFINITY;
                for i in v.within(&[q[0], q[1], q[0], q[1]]) {
                    let c = v.corners(&self.mesh.faces[i as usize]);
                    let p = c.map(|p| [p[0], p[1]]);
                    let area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1])
                        - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
                    if area.abs() < 1e-12 {
                        continue;
                    }
                    let w = weights(&p, *q, area);
                    if w.iter().all(|x| *x >= -1e-9) {
                        best = best.max((0..3).map(|j| w[j] * c[j][2]).sum());
                    }
                }
                if best.is_finite() {
                    best
                } else {
                    f64::NAN
                }
            })
            .collect())
    }

    /// Bufor sceny 3D w układzie `epsg`: opis JSON i za nim kolejno wierzchołki (trzy f32 od `origin`),
    /// tekstury (dwa f32), barwy (4 bajty), ściany (trzy u32) i obrazy.
    pub fn scene(&mut self, epsg: u32) -> Result<(Value, Vec<u8>), String> {
        self.view(epsg)?;
        let v = self.view.as_ref().ok_or("Model nie ma ścian.")?;
        let m = &self.mesh;
        let images: usize = m.images.iter().map(|i| i.bytes.len()).sum();
        let mut out = Vec::with_capacity(
            m.at.len() * 12 + m.uv.len() * 8 + m.color.len() * 4 + m.faces.len() * 12 + images,
        );
        for x in v.at.iter().flatten().chain(m.uv.iter().flatten()) {
            out.extend(x.to_le_bytes());
        }
        out.extend(m.color.iter().flatten());
        for x in m.faces.iter().flatten() {
            out.extend(x.to_le_bytes());
        }
        m.images.iter().for_each(|i| out.extend(&i.bytes));
        let head = json!({
            "origin": v.origin,
            "vertices": m.at.len(),
            "faces": m.faces.len(),
            "uv": !m.uv.is_empty(),
            "colors": !m.color.is_empty(),
            "parts": m.parts.iter().map(|p| {
                let x = &m.materials[p.material];
                json!({ "start": p.start, "count": p.count, "color": x.color, "image": x.image })
            }).collect::<Vec<_>>(),
            "images": m.images.iter().map(|i| json!({ "mime": i.mime, "size": i.bytes.len() })).collect::<Vec<_>>(),
        });
        Ok((head, out))
    }

    /// Raster z modelu w układzie warstwy: `dsm` to wysokości, `ortho` barwy widoku z góry.
    pub fn raster(&mut self, kind: &str, cell: f64) -> Result<RasterDataset, String> {
        if !(cell.is_finite() && cell > 0.0) {
            return Err("Rozmiar komórki musi być dodatni.".into());
        }
        let e = self.extent();
        let b = [
            (e[0] / cell).floor() * cell,
            (e[1] / cell).floor() * cell,
            (e[2] / cell).ceil() * cell,
            (e[3] / cell).ceil() * cell,
        ];
        let size = |a: f64, b: f64| (((b - a) / cell).round() as usize).max(1);
        let (cols, rows) = (size(b[0], b[2]), size(b[1], b[3]));
        let ortho = kind == "ortho";
        let bands = if ortho { 4 } else { 1 };
        fits(cols, rows, bands)?;
        let epsg = self.epsg().ok_or("Nieznany układ modelu.")?;
        // Pasami, żeby jeden kafel nie przekroczył dozwolonej wielkości.
        let step = (4 << 20) / cols.max(1);
        let step = step.clamp(1, rows);
        let mut heights: Vec<f32> = Vec::new();
        let mut colors = vec![0u8; if ortho { cols * rows * 4 } else { 0 }];
        for r in (0..rows).step_by(step) {
            let h = step.min(rows - r);
            let top = b[3] - r as f64 * cell;
            let t = Tile {
                epsg,
                bbox: [b[0], top - h as f64 * cell, b[0] + cols as f64 * cell, top],
                width: cols,
                height: h,
            };
            if ortho {
                if let Some(px) = self.tile(t)? {
                    for (k, p) in px.as_chunks::<4>().0.iter().enumerate() {
                        for (n, v) in p.iter().enumerate() {
                            colors[n * cols * rows + r * cols + k] = *v;
                        }
                    }
                }
            } else {
                match self.draw(&t)? {
                    Some(d) => heights.extend(d.z.iter().map(|z| {
                        if z.is_finite() {
                            *z as f32
                        } else {
                            NODATA as f32
                        }
                    })),
                    None => heights.resize(heights.len() + cols * h, NODATA as f32),
                }
            }
        }
        let cfg = RasterConfig {
            cols,
            rows,
            bands,
            x_min: b[0],
            y_min: b[1],
            cell_size: cell,
            nodata: NODATA,
            data_type: if ortho { DataType::U8 } else { DataType::F32 },
            crs: CrsInfo::from_epsg(epsg),
            ..Default::default()
        };
        let data = if ortho {
            RasterData::U8(colors)
        } else {
            RasterData::F32(heights)
        };
        let px = Pixels::from_data_native(cfg, data).map_err(|e| e.to_string())?;
        Ok(RasterDataset::new(px, !ortho))
    }
}

pub fn is_model(name: &str, head: &[u8]) -> bool {
    read::is_model(name, head)
}

/// Współrzędne barycentryczne punktu w trójkącie na płaszczyźnie.
fn weights(p: &[[f64; 2]; 3], q: [f64; 2], area: f64) -> [f64; 3] {
    let side = |a: [f64; 2], b: [f64; 2]| {
        ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / area
    };
    [side(p[1], p[2]), side(p[2], p[0]), side(p[0], p[1])]
}

fn normal(c: &[[f64; 3]; 3]) -> [f64; 3] {
    let u: [f64; 3] = std::array::from_fn(|k| c[1][k] - c[0][k]);
    let v: [f64; 3] = std::array::from_fn(|k| c[2][k] - c[0][k]);
    [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
    ]
}
