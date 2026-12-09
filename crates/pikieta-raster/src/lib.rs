//! Rastry wysokościowe (NMT, NMPT): odczyt GeoTIFF i siatki ASCII (Esri), wysokość w punkcie
//! (interpolacja dwuliniowa), profil wzdłuż odcinka i cieniowanie rzeźby do pokazania na mapie.
//!
//! Współrzędne jak w OpenLayers i w plikach: `e` to wschód, `n` północ (w Pikiecie Y i X).
//! Plik jest traktowany jak obcy: rozmiar ograniczony, błędy opisane słowami.

use std::io::Cursor;

use tiff::decoder::{Decoder, DecodingResult, Limits};
use tiff::tags::Tag;

/// Najwięcej komórek jednego rastra (np. 6000 × 6000; pamięć ok. 150 MB w `f32`).
pub const MAX_CELLS: usize = 36_000_000;

#[derive(Debug, Clone, PartialEq)]
pub struct Grid {
    pub width: usize,
    pub height: usize,
    /// Zachodni brzeg (wschód) i północny brzeg (północ) rastra, krawędzie komórek.
    pub west: f64,
    pub north: f64,
    /// Wielkość komórki wzdłuż osi wschodniej i północnej (dodatnie).
    pub dx: f64,
    pub dy: f64,
    /// Wartości wierszami od północy; brak danych jako `NaN`.
    pub data: Vec<f32>,
    /// Układ z pliku (GeoTIFF), gdy jest podany.
    pub epsg: Option<u32>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Error(pub String);

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}

fn err<T>(msg: impl Into<String>) -> Result<T, Error> {
    Err(Error(msg.into()))
}

impl Grid {
    /// Zasięg `[zachód, południe, wschód, północ]`.
    pub fn extent(&self) -> [f64; 4] {
        [
            self.west,
            self.north - self.height as f64 * self.dy,
            self.west + self.width as f64 * self.dx,
            self.north,
        ]
    }

    /// Najmniejsza i największa wartość (bez braków danych); `None`, gdy raster jest pusty.
    pub fn min_max(&self) -> Option<(f32, f32)> {
        self.data
            .iter()
            .filter(|v| !v.is_nan())
            .fold(None, |acc, &v| match acc {
                None => Some((v, v)),
                Some((lo, hi)) => Some((lo.min(v), hi.max(v))),
            })
    }

    /// Wartości na danych percentylach (z próbki do 200 tys. komórek); `None` bez danych.
    pub fn percentiles(&self, low: f64, high: f64) -> Option<(f32, f32)> {
        let step = (self.data.len() / 200_000).max(1);
        let mut v: Vec<f32> = self
            .data
            .iter()
            .step_by(step)
            .copied()
            .filter(|x| !x.is_nan())
            .collect();
        if v.is_empty() {
            return None;
        }
        v.sort_by(|a, b| a.total_cmp(b));
        let at = |q: f64| v[((v.len() - 1) as f64 * q).round() as usize];
        Some((at(low), at(high)))
    }

    fn at(&self, col: isize, row: isize) -> f32 {
        if col < 0 || row < 0 || col as usize >= self.width || row as usize >= self.height {
            return f32::NAN;
        }
        self.data[row as usize * self.width + col as usize]
    }

    /// Wysokość w punkcie: interpolacja dwuliniowa między środkami czterech komórek; przy braku danych
    /// w którejś z nich wartość komórki, w której leży punkt. `NaN` poza rastrem albo bez danych.
    pub fn sample(&self, e: f64, n: f64) -> f64 {
        let fc = (e - self.west) / self.dx;
        let fr = (self.north - n) / self.dy;
        if !(fc >= 0.0 && fr >= 0.0 && fc <= self.width as f64 && fr <= self.height as f64) {
            return f64::NAN;
        }
        // Położenie względem środków komórek.
        let (cx, cy) = (fc - 0.5, fr - 0.5);
        let (c0, r0) = (cx.floor() as isize, cy.floor() as isize);
        let (tx, ty) = (cx - c0 as f64, cy - r0 as f64);
        let v = [
            self.at(c0, r0),
            self.at(c0 + 1, r0),
            self.at(c0, r0 + 1),
            self.at(c0 + 1, r0 + 1),
        ];
        if v.iter().all(|x| !x.is_nan()) {
            let top = v[0] as f64 * (1.0 - tx) + v[1] as f64 * tx;
            let bottom = v[2] as f64 * (1.0 - tx) + v[3] as f64 * tx;
            return top * (1.0 - ty) + bottom * ty;
        }
        let own = self.at(
            (fc.floor() as isize).min(self.width as isize - 1),
            (fr.floor() as isize).min(self.height as isize - 1),
        );
        own as f64
    }

    /// Profil od `a` do `b` (wschód, północ) co `step` metrów: pary (odległość od początku, wysokość).
    pub fn profile(&self, a: [f64; 2], b: [f64; 2], step: f64) -> Vec<(f64, f64)> {
        let len = ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt();
        let step = if step > 0.0 {
            step
        } else {
            self.dx.min(self.dy)
        };
        let n = ((len / step).ceil() as usize).clamp(1, 100_000);
        (0..=n)
            .map(|i| {
                let t = i as f64 / n as f64;
                (
                    len * t,
                    self.sample(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t),
                )
            })
            .collect()
    }

    /// Wymiary obrazu cieniowania dla najdłuższego boku `max_side` (raster jest wtedy przerzedzany).
    pub fn shade_size(&self, max_side: usize) -> (usize, usize, usize) {
        let step = self.width.max(self.height).div_ceil(max_side.max(1)).max(1);
        (self.width.div_ceil(step), self.height.div_ceil(step), step)
    }

    /// Cieniowanie rzeźby (oświetlenie z północnego zachodu, 45°) z kolorem hipsometrycznym, jako
    /// obraz RGBA o wymiarach z [`Grid::shade_size`]. Braki danych są przezroczyste.
    pub fn hillshade(&self, max_side: usize) -> Vec<u8> {
        let (w, h, step) = self.shade_size(max_side);
        // Kolor według percentyli 2–98 %: pojedyncze wysokie obiekty nie spłaszczają reszty.
        let (lo, hi) = self.percentiles(0.02, 0.98).unwrap_or((0.0, 1.0));
        let span = (hi - lo).max(1e-3);
        // Przewyższenie: na płaskim terenie (miasto, dolina) rzeźba bez niego jest niewidoczna.
        let exaggeration = 3.0;
        let (sx, sy) = (
            self.dx * step as f64 / exaggeration,
            self.dy * step as f64 / exaggeration,
        );
        let get = |c: isize, r: isize| -> f64 {
            let cc = (c.clamp(0, w as isize - 1) as usize * step).min(self.width - 1);
            let rr = (r.clamp(0, h as isize - 1) as usize * step).min(self.height - 1);
            self.data[rr * self.width + cc] as f64
        };
        // Kierunek światła: azymut 315°, wysokość 45°.
        let (az, alt) = (315f64.to_radians(), 45f64.to_radians());
        let mut out = vec![0u8; w * h * 4];
        for r in 0..h {
            for c in 0..w {
                let z = get(c as isize, r as isize);
                if z.is_nan() {
                    continue;
                }
                let at = |dc: isize, dr: isize| {
                    let v = get(c as isize + dc, r as isize + dr);
                    if v.is_nan() {
                        z
                    } else {
                        v
                    }
                };
                // Spadki (Horn) na siatce przerzedzonej.
                let dzdx = ((at(1, -1) + 2.0 * at(1, 0) + at(1, 1))
                    - (at(-1, -1) + 2.0 * at(-1, 0) + at(-1, 1)))
                    / (8.0 * sx);
                let dzdy = ((at(-1, 1) + 2.0 * at(0, 1) + at(1, 1))
                    - (at(-1, -1) + 2.0 * at(0, -1) + at(1, -1)))
                    / (8.0 * sy);
                let slope = (dzdx * dzdx + dzdy * dzdy).sqrt().atan();
                let aspect = dzdy.atan2(-dzdx);
                let shade = (alt.sin() * slope.cos()
                    + alt.cos() * slope.sin() * (az - std::f64::consts::FRAC_PI_2 - aspect).cos())
                .clamp(0.0, 1.0);
                let [cr, cg, cb] = tint(((z as f32 - lo) / span).clamp(0.0, 1.0));
                let k = 0.2 + 0.8 * shade;
                let i = (r * w + c) * 4;
                out[i] = (cr as f64 * k) as u8;
                out[i + 1] = (cg as f64 * k) as u8;
                out[i + 2] = (cb as f64 * k) as u8;
                out[i + 3] = 255;
            }
        }
        out
    }
}

/// Kolor hipsometryczny: zieleń nizin, żółć, brąz, biel szczytów.
fn tint(t: f32) -> [u8; 3] {
    const STOPS: [(f32, [f32; 3]); 5] = [
        (0.0, [70.0, 140.0, 90.0]),
        (0.3, [160.0, 190.0, 110.0]),
        (0.55, [225.0, 210.0, 140.0]),
        (0.8, [180.0, 130.0, 90.0]),
        (1.0, [250.0, 250.0, 250.0]),
    ];
    for w in STOPS.windows(2) {
        let ((t0, a), (t1, b)) = (w[0], w[1]);
        if t <= t1 {
            let u = ((t - t0) / (t1 - t0)).clamp(0.0, 1.0);
            return [0, 1, 2].map(|i| (a[i] + (b[i] - a[i]) * u) as u8);
        }
    }
    [250, 250, 250]
}

/// Rozpoznaje format po treści i czyta raster. `epsg` to układ przyjęty, gdy plik go nie podaje.
pub fn read(bytes: &[u8], epsg: Option<u32>) -> Result<Grid, Error> {
    if bytes.starts_with(b"II*\0")
        || bytes.starts_with(b"MM\0*")
        || bytes.starts_with(b"II+\0")
        || bytes.starts_with(b"MM\0+")
    {
        let mut g = read_geotiff(bytes)?;
        g.epsg = g.epsg.or(epsg);
        Ok(g)
    } else {
        let mut g = read_ascii(bytes)?;
        g.epsg = epsg;
        Ok(g)
    }
}

// --- Siatka ASCII (Esri ArcInfo ASCII Grid, `.asc`) ---

/// Siatka ASCII: nagłówek `ncols`, `nrows`, `xllcorner`/`xllcenter`, `yllcorner`/`yllcenter`,
/// `cellsize` (albo `dx` i `dy`), opcjonalnie `NODATA_value`, potem wiersze od północy.
pub fn read_ascii(bytes: &[u8]) -> Result<Grid, Error> {
    let text =
        std::str::from_utf8(bytes).map_err(|_| Error("Siatka ASCII nie jest tekstem.".into()))?;
    let mut tokens = text.split_ascii_whitespace().peekable();
    let (mut ncols, mut nrows) = (None, None);
    let (mut x, mut y, mut center) = (None, None, false);
    let (mut dx, mut dy, mut nodata) = (None, None, None);
    while let Some(&t) = tokens.peek() {
        if t.parse::<f64>().is_ok() {
            break;
        }
        let key = t.to_ascii_lowercase();
        tokens.next();
        let value = tokens.next().and_then(|v| v.parse::<f64>().ok());
        let Some(v) = value else {
            return err(format!(
                "To nie jest siatka ASCII ani GeoTIFF (pole „{t}” bez wartości)."
            ));
        };
        match key.as_str() {
            "ncols" => ncols = Some(v as usize),
            "nrows" => nrows = Some(v as usize),
            "xllcorner" => x = Some(v),
            "yllcorner" => y = Some(v),
            "xllcenter" => {
                x = Some(v);
                center = true
            }
            "yllcenter" => {
                y = Some(v);
                center = true
            }
            "cellsize" => {
                dx = Some(v);
                dy = Some(v)
            }
            "dx" => dx = Some(v),
            "dy" => dy = Some(v),
            "nodata_value" => nodata = Some(v as f32),
            _ => {
                return err(format!(
                    "To nie jest siatka ASCII ani GeoTIFF (nieznane pole „{t}”)."
                ))
            }
        }
    }
    let (Some(width), Some(height), Some(mut west), Some(mut south), Some(dx), Some(dy)) =
        (ncols, nrows, x, y, dx, dy)
    else {
        return err(
            "To nie jest siatka ASCII (brak ncols, nrows, xllcorner, yllcorner albo cellsize).",
        );
    };
    if width == 0
        || height == 0
        || width.saturating_mul(height) > MAX_CELLS
        || !(dx > 0.0 && dy > 0.0)
    {
        return err(format!(
            "Siatka ASCII ma nieobsługiwany rozmiar ({width} × {height}, komórka {dx})."
        ));
    }
    if center {
        west -= dx / 2.0;
        south -= dy / 2.0;
    }
    let mut data = Vec::with_capacity(width * height);
    for t in tokens.take(width * height) {
        let v: f32 = t
            .parse()
            .map_err(|_| Error(format!("Siatka ASCII: wartość „{t}” nie jest liczbą.")))?;
        data.push(if Some(v) == nodata { f32::NAN } else { v });
    }
    if data.len() < width * height {
        return err(format!(
            "Siatka ASCII jest niepełna: {} z {} wartości.",
            data.len(),
            width * height
        ));
    }
    Ok(Grid {
        width,
        height,
        west,
        north: south + height as f64 * dy,
        dx,
        dy,
        data,
        epsg: None,
    })
}

// --- GeoTIFF ---

const MODEL_PIXEL_SCALE: u16 = 33550;
const MODEL_TIEPOINT: u16 = 33922;
const MODEL_TRANSFORMATION: u16 = 34264;
const GEO_KEY_DIRECTORY: u16 = 34735;
const GDAL_NODATA: u16 = 42113;

/// GeoTIFF z jednym kanałem (wysokości): georeferencja z punktu dowiązania i skali piksela (albo
/// macierzy bez obrotu), układ z kluczy GeoTIFF, brak danych z tagu GDAL.
pub fn read_geotiff(bytes: &[u8]) -> Result<Grid, Error> {
    let tiff_err = |e: tiff::TiffError| Error(format!("Nie udało się odczytać pliku TIFF: {e}."));
    let mut d = Decoder::new(Cursor::new(bytes)).map_err(tiff_err)?;
    let mut limits = Limits::default();
    limits.decoding_buffer_size = MAX_CELLS * 8;
    limits.intermediate_buffer_size = MAX_CELLS * 8;
    d = d.with_limits(limits);
    let (w, h) = d.dimensions().map_err(tiff_err)?;
    let (width, height) = (w as usize, h as usize);
    if width == 0 || height == 0 || width.saturating_mul(height) > MAX_CELLS {
        return err(format!(
            "Raster jest za duży: {width} × {height} komórek (najwyżej {} mln).",
            MAX_CELLS / 1_000_000
        ));
    }
    let f64s = |d: &mut Decoder<Cursor<&[u8]>>, tag: u16| d.get_tag_f64_vec(Tag::Unknown(tag)).ok();
    let scale = f64s(&mut d, MODEL_PIXEL_SCALE);
    let tie = f64s(&mut d, MODEL_TIEPOINT);
    let matrix = f64s(&mut d, MODEL_TRANSFORMATION);
    let keys = d.get_tag_u32_vec(Tag::Unknown(GEO_KEY_DIRECTORY)).ok();
    let nodata = d
        .get_tag_ascii_string(Tag::Unknown(GDAL_NODATA))
        .ok()
        .and_then(|s| s.trim_matches(char::from(0)).trim().parse::<f32>().ok());

    let (mut west, mut north, dx, dy) = match (scale, tie, matrix) {
        (Some(s), Some(t), _) if s.len() >= 2 && t.len() >= 6 => {
            // Punkt dowiązania: piksel (i, j) w punkcie (x, y).
            (t[3] - t[0] * s[0], t[4] + t[1] * s[1], s[0], s[1])
        }
        (_, _, Some(m)) if m.len() >= 8 && m[1] == 0.0 && m[4] == 0.0 => (m[3], m[7], m[0], -m[5]),
        _ => {
            return err(
                "Plik TIFF nie ma georeferencji (brak tagów GeoTIFF); to nie jest NMT z układem.",
            )
        }
    };
    if !(dx > 0.0 && dy > 0.0) {
        return err("GeoTIFF z obrotem albo odwróconą osią nie jest obsługiwany.");
    }
    let geo = keys.map(|k| geo_keys(&k)).unwrap_or_default();
    // Piksel jako punkt (RasterTypeGeoKey = 2): punkt dowiązania to środek piksela.
    if geo.pixel_is_point {
        west -= dx / 2.0;
        north += dy / 2.0;
    }
    let image = d.read_image().map_err(tiff_err)?;
    let values: Vec<f32> = match image {
        DecodingResult::F32(v) => v,
        DecodingResult::F64(v) => v.into_iter().map(|x| x as f32).collect(),
        DecodingResult::I16(v) => v.into_iter().map(f32::from).collect(),
        DecodingResult::U16(v) => v.into_iter().map(f32::from).collect(),
        DecodingResult::I32(v) => v.into_iter().map(|x| x as f32).collect(),
        DecodingResult::U32(v) => v.into_iter().map(|x| x as f32).collect(),
        DecodingResult::I8(v) => v.into_iter().map(f32::from).collect(),
        DecodingResult::U8(v) => v.into_iter().map(f32::from).collect(),
        _ => return err("Nieobsługiwany typ wartości w pliku TIFF."),
    };
    if values.len() != width * height {
        let bands = values.len() / (width * height).max(1);
        return err(format!(
            "Plik ma {bands} kanały (np. obraz RGB), a model wysokościowy ma jeden. Pobierz NMT jako GeoTIFF float albo siatkę ASCII."
        ));
    }
    let data = values
        .into_iter()
        .map(|v| {
            if Some(v) == nodata || v <= -9999.0 {
                f32::NAN
            } else {
                v
            }
        })
        .collect();
    Ok(Grid {
        width,
        height,
        west,
        north,
        dx,
        dy,
        data,
        epsg: geo.epsg,
    })
}

#[derive(Default)]
struct GeoKeys {
    epsg: Option<u32>,
    pixel_is_point: bool,
}

/// Klucze GeoTIFF: układ (ProjectedCSTypeGeoKey 3072, GeographicTypeGeoKey 2048) i typ rastra (1025).
fn geo_keys(k: &[u32]) -> GeoKeys {
    let mut out = GeoKeys::default();
    let n = k.get(3).copied().unwrap_or(0) as usize;
    for i in 0..n {
        let Some(e) = k.get(4 + i * 4..8 + i * 4) else {
            break;
        };
        // Wartość w samym kluczu (lokalizacja 0).
        if e[1] != 0 {
            continue;
        }
        match e[0] {
            3072 if (1024..32767).contains(&e[3]) => out.epsg = Some(e[3]),
            2048 if out.epsg.is_none() && (1024..32767).contains(&e[3]) => out.epsg = Some(e[3]),
            1025 => out.pixel_is_point = e[3] == 2,
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use tiff::encoder::{colortype, TiffEncoder};

    const ASC: &str =
        "ncols 3\nnrows 2\nxllcorner 1000\nyllcorner 2000\ncellsize 1\nNODATA_value -9999\n\
                       10 11 12\n20 21 -9999\n";

    #[test]
    fn ascii_grid_reads_georeference_and_nodata() {
        let g = read(ASC.as_bytes(), Some(2180)).unwrap();
        assert_eq!((g.width, g.height, g.epsg), (3, 2, Some(2180)));
        assert_eq!(g.extent(), [1000.0, 2000.0, 1003.0, 2002.0]);
        assert!(g.data[5].is_nan());
        assert_eq!(g.min_max(), Some((10.0, 21.0)));
    }

    #[test]
    fn sample_interpolates_between_cell_centres() {
        let g = read_ascii(ASC.as_bytes()).unwrap();
        // Środek komórki (0, 0): dokładnie 10.
        assert_eq!(g.sample(1000.5, 2001.5), 10.0);
        // W połowie między środkami 10, 11, 20, 21.
        assert!((g.sample(1001.0, 2001.0) - 15.5).abs() < 1e-9);
        // Obok braku danych: wartość własnej komórki.
        assert!(g.sample(1002.4, 2000.6).is_nan());
        assert_eq!(g.sample(1001.9, 2000.6), 21.0);
        assert!(g.sample(999.0, 2001.0).is_nan());
    }

    #[test]
    fn profile_runs_from_start_to_end() {
        let g = read_ascii(ASC.as_bytes()).unwrap();
        let p = g.profile([1000.5, 2001.5], [1001.5, 2001.5], 0.5);
        assert_eq!(p.len(), 3);
        assert_eq!((p[0].0, p[0].1), (0.0, 10.0));
        assert_eq!((p[2].0, p[2].1), (1.0, 11.0));
    }

    fn geotiff(
        values: &[f32],
        w: u32,
        h: u32,
        tie: [f64; 6],
        scale: [f64; 3],
        keys: &[u16],
    ) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut enc = TiffEncoder::new(&mut buf).unwrap();
            let mut img = enc.new_image::<colortype::Gray32Float>(w, h).unwrap();
            img.encoder()
                .write_tag(Tag::Unknown(MODEL_PIXEL_SCALE), &scale[..])
                .unwrap();
            img.encoder()
                .write_tag(Tag::Unknown(MODEL_TIEPOINT), &tie[..])
                .unwrap();
            img.encoder()
                .write_tag(Tag::Unknown(GEO_KEY_DIRECTORY), keys)
                .unwrap();
            img.encoder()
                .write_tag(Tag::Unknown(GDAL_NODATA), "-32767")
                .unwrap();
            img.write_data(values).unwrap();
        }
        buf.into_inner()
    }

    #[test]
    fn geotiff_float_with_epsg_and_nodata() {
        let keys = [1, 1, 0, 2, 1024, 0, 1, 1, 3072, 0, 1, 2180];
        let bytes = geotiff(
            &[200.0, 201.0, 202.0, -32767.0],
            2,
            2,
            [0.0, 0.0, 0.0, 566000.0, 244100.0, 0.0],
            [1.0, 1.0, 0.0],
            &keys,
        );
        let g = read(&bytes, None).unwrap();
        assert_eq!(g.epsg, Some(2180));
        assert_eq!(g.extent(), [566000.0, 244098.0, 566002.0, 244100.0]);
        assert!(g.data[3].is_nan());
        assert_eq!(g.sample(566000.5, 244099.5), 200.0);
    }

    #[test]
    fn geotiff_pixel_is_point_shifts_by_half_cell() {
        let keys = [1, 1, 0, 2, 1025, 0, 1, 2, 3072, 0, 1, 2180];
        let bytes = geotiff(
            &[1.0; 4],
            2,
            2,
            [0.0, 0.0, 0.0, 100.0, 200.0, 0.0],
            [2.0, 2.0, 0.0],
            &keys,
        );
        let g = read(&bytes, None).unwrap();
        assert_eq!(g.extent(), [99.0, 197.0, 103.0, 201.0]);
    }

    #[test]
    fn hillshade_has_image_size_and_transparent_nodata() {
        let g = read_ascii(ASC.as_bytes()).unwrap();
        let (w, h, step) = g.shade_size(2);
        assert_eq!((w, h, step), (2, 1, 2));
        let img = g.hillshade(1000);
        assert_eq!(img.len(), 3 * 2 * 4);
        assert_eq!(img[5 * 4 + 3], 0);
        assert_eq!(img[3], 255);
    }

    #[test]
    fn not_a_raster_is_explained() {
        assert!(read(b"hello world", None)
            .unwrap_err()
            .0
            .contains("siatka ASCII"));
    }
}
