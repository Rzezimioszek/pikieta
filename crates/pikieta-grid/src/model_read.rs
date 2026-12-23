//! Czytniki modeli 3D: OBJ z materiałami MTL, glTF i GLB, PLY ze ścianami oraz ZIP z takim zestawem.
//!
//! Współrzędne tekstur wychodzą stąd zawsze liczone od lewego górnego rogu obrazu.

use std::collections::HashMap;

use serde_json::Value;

/// Najwięcej trójkątów modelu.
#[cfg(target_family = "wasm")]
const MAX_FACES: usize = 8_000_000;
#[cfg(not(target_family = "wasm"))]
const MAX_FACES: usize = 40_000_000;
/// Najwięcej bajtów rozpakowanych z ZIP.
const MAX_UNPACKED: u64 = 2 << 30;

/// Pliki, do których model może się odwołać; cokolwiek innego nie jest czytane.
const SIDE: &[&str] = &["mtl", "jpg", "jpeg", "png", "webp", "bin", "xyz", "xml"];

pub(crate) struct Material {
    /// Barwa sRGB i krycie.
    pub color: [u8; 4],
    pub image: Option<usize>,
}

pub(crate) struct Image {
    pub mime: &'static str,
    pub bytes: Vec<u8>,
}

/// Trójkąty jednego materiału: zakres w liście ścian.
pub(crate) struct Part {
    pub material: usize,
    pub start: usize,
    pub count: usize,
}

#[derive(Default)]
pub(crate) struct Mesh {
    /// Punkt, od którego liczone są wierzchołki: pojedyncza precyzja nie mieści współrzędnych układu.
    pub base: [f64; 3],
    pub at: Vec<[f32; 3]>,
    /// Puste albo po jednym na wierzchołek.
    pub uv: Vec<[f32; 2]>,
    pub color: Vec<[u8; 4]>,
    pub faces: Vec<[u32; 3]>,
    pub parts: Vec<Part>,
    pub materials: Vec<Material>,
    pub images: Vec<Image>,
    /// Oś Y w górę (glTF).
    pub y_up: bool,
    /// Przesunięcie i układ zapisane obok modelu.
    pub shift: Option<[f64; 3]>,
    pub epsg: Option<u32>,
    pub format: &'static str,
    pub notes: Vec<String>,
}

/// Dostęp do plików obok modelu.
pub(crate) type Side<'a> = &'a dyn Fn(&str) -> Option<Vec<u8>>;

fn ext(name: &str) -> String {
    name.rsplit_once('.')
        .map_or(String::new(), |e| e.1.to_ascii_lowercase())
}
fn base(name: &str) -> &str {
    name.rsplit(['/', '\\']).next().unwrap_or(name)
}
fn stem(name: &str) -> &str {
    let n = base(name);
    n.rsplit_once('.').map_or(n, |s| s.0)
}

/// Czy ten plik czyta czytnik modeli. PLY bez ścian to chmura punktów.
pub(crate) fn is_model(name: &str, head: &[u8]) -> bool {
    match ext(name).as_str() {
        "obj" | "gltf" | "glb" | "zip" => true,
        "ply" => ply_faces(head),
        _ => false,
    }
}

fn ply_faces(head: &[u8]) -> bool {
    let text = String::from_utf8_lossy(&head[..head.len().min(65536)]);
    let end = text.find("end_header").unwrap_or(text.len());
    text[..end].lines().any(|l| {
        l.trim()
            .strip_prefix("element face")
            .is_some_and(|n| n.trim() != "0")
    })
}

/// Plik z listy: po ścieżce, a gdy jej nie ma, po samej nazwie.
pub(crate) fn find<'a>(files: &'a [(String, Vec<u8>)], name: &str) -> Option<&'a Vec<u8>> {
    let clean = |s: &str| s.replace('\\', "/").trim_start_matches("./").to_lowercase();
    let want = clean(name);
    files
        .iter()
        .find(|(n, _)| clean(n) == want)
        .or_else(|| {
            files
                .iter()
                .find(|(n, _)| base(n).eq_ignore_ascii_case(base(name)))
        })
        .map(|f| &f.1)
}

/// Plik obok modelu na dysku. Nazwa pochodzi z treści modelu, więc nie może wskazać innego katalogu.
#[cfg(not(target_family = "wasm"))]
pub(crate) fn beside(model: &str, name: &str) -> Option<Vec<u8>> {
    use std::path::{Component, Path};
    if !SIDE.contains(&ext(name).as_str()) {
        return None;
    }
    let dir = Path::new(model).parent()?;
    let clean = name.replace('\\', "/");
    let path = Path::new(&clean);
    let inside = path
        .components()
        .all(|c| matches!(c, Component::Normal(_) | Component::CurDir));
    inside
        .then(|| std::fs::read(dir.join(path)).ok())
        .flatten()
        .or_else(|| std::fs::read(dir.join(base(&clean))).ok())
}

pub(crate) fn read(name: &str, bytes: Vec<u8>, side: Side) -> Result<Mesh, String> {
    let mut m = match ext(name).as_str() {
        "obj" => obj(&bytes, side)?,
        "gltf" | "glb" => gltf(&bytes, side)?,
        "ply" => ply(&bytes, side)?,
        "zip" => return unzip(bytes),
        e => return Err(format!("Nieobsługiwany rodzaj pliku .{e}.")),
    };
    if m.faces.is_empty() {
        return Err("Model nie ma ścian.".into());
    }
    // Pix4D i podobne zapisują przesunięcie w pliku obok, a ContextCapture i Metashape w metadata.xml.
    if m.shift.is_none() {
        let near = [
            format!("{}_offset.xyz", stem(name)),
            "offset.xyz".to_string(),
        ];
        m.shift = near.iter().find_map(|n| triple(&text(&side(n)?)));
        if let Some(t) = side("metadata.xml").map(|b| text(&b)) {
            let tag = |k: &str| -> Option<String> {
                let a = t.find(&format!("<{k}>"))? + k.len() + 2;
                Some(t[a..].split('<').next()?.trim().to_string())
            };
            m.shift = m.shift.or_else(|| triple(&tag("SRSOrigin")?));
            m.epsg = m.epsg.or_else(|| {
                tag("SRS")?
                    .strip_prefix("EPSG:")?
                    .split('+')
                    .next()?
                    .parse()
                    .ok()
            });
        }
    }
    Ok(m)
}

fn text(b: &[u8]) -> String {
    String::from_utf8_lossy(b).into_owned()
}

fn triple(s: &str) -> Option<[f64; 3]> {
    let v: Vec<f64> = s
        .split(|c: char| c.is_whitespace() || c == ',' || c == ';')
        .filter(|w| !w.is_empty())
        .take(3)
        .map(|w| w.parse().ok().filter(|v: &f64| v.is_finite()))
        .collect::<Option<_>>()?;
    v.try_into().ok()
}

fn unzip(bytes: Vec<u8>) -> Result<Mesh, String> {
    use std::io::Read;
    let bad = |e: &dyn std::fmt::Display| format!("Nie udało się rozpakować ZIP: {e}");
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| bad(&e))?;
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut left = MAX_UNPACKED;
    let mut main: Option<usize> = None;
    for i in 0..z.len() {
        let f = z.by_index(i).map_err(|e| bad(&e))?;
        let name = f.name().map_err(|e| bad(&e))?.to_string();
        let e = ext(&name);
        let model = ["obj", "gltf", "glb", "ply"].contains(&e.as_str());
        if f.is_dir() || !(model || SIDE.contains(&e.as_str())) {
            continue;
        }
        let mut out = Vec::new();
        f.take(left + 1)
            .read_to_end(&mut out)
            .map_err(|e| bad(&e))?;
        if out.len() as u64 > left {
            return Err("Archiwum ZIP jest za duże.".into());
        }
        left -= out.len() as u64;
        // Archiwum bywa zbiorem kilku wersji modelu: największa jest właściwa.
        if model && main.is_none_or(|m| files[m].1.len() < out.len()) {
            main = Some(files.len());
        }
        files.push((name, out));
    }
    let i = main.ok_or("W archiwum nie ma modelu OBJ, glTF, GLB ani PLY.")?;
    let bytes = std::mem::take(&mut files[i].1);
    let name = files[i].0.clone();
    if ext(&name) == "ply" && !ply_faces(&bytes) {
        return Err("Model nie ma ścian.".into());
    }
    read(&name, bytes, &|n| find(&files, n).cloned())
}

/// Rodzaj obrazu z pierwszych bajtów: rozszerzenie bywa mylące.
fn image(bytes: Vec<u8>) -> Option<Image> {
    let mime = if bytes.starts_with(&[0xff, 0xd8]) {
        "image/jpeg"
    } else if bytes.starts_with(b"\x89PNG") {
        "image/png"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else {
        return None;
    };
    Some(Image { mime, bytes })
}

impl Mesh {
    /// Obraz spod nazwy; ten sam plik jest wczytywany raz.
    fn image_of(
        &mut self,
        name: &str,
        side: Side,
        seen: &mut HashMap<String, Option<usize>>,
    ) -> Option<usize> {
        if let Some(i) = seen.get(name) {
            return *i;
        }
        let i = side(name).and_then(image).map(|x| {
            self.images.push(x);
            self.images.len() - 1
        });
        if i.is_none() {
            self.notes
                .push(format!("Brak pliku tekstury: {}", base(name)));
        }
        seen.insert(name.into(), i);
        i
    }

    fn check(&self) -> Result<(), String> {
        if self.faces.len() > MAX_FACES {
            return Err(format!("Model ma więcej niż {MAX_FACES} trójkątów."));
        }
        Ok(())
    }

    /// Porządkuje ściany materiałami; `of` podaje materiał każdej ściany.
    fn group(&mut self, of: &[u32]) {
        let n = self.materials.len();
        let mut start = vec![0usize; n + 1];
        of.iter().for_each(|m| start[*m as usize + 1] += 1);
        for i in 0..n {
            start[i + 1] += start[i];
        }
        let mut next = start.clone();
        let mut out = vec![[0u32; 3]; self.faces.len()];
        for (f, m) in self.faces.iter().zip(of) {
            out[next[*m as usize]] = *f;
            next[*m as usize] += 1;
        }
        self.faces = out;
        self.parts = (0..n)
            .filter(|i| start[i + 1] > start[*i])
            .map(|i| Part {
                material: i,
                start: start[i],
                count: start[i + 1] - start[i],
            })
            .collect();
    }
}

const GRAY: Material = Material {
    color: [205, 205, 200, 255],
    image: None,
};

// --- OBJ ---

fn byte(v: f64) -> u8 {
    (v.clamp(0.0, 1.0) * 255.0).round() as u8
}

/// Nazwa pliku z wiersza `map_Kd`: przed nią bywają opcje z parametrami.
fn map_name(rest: &str) -> String {
    let mut w = rest.split_whitespace().peekable();
    while let Some(o) = w.peek().filter(|o| o.starts_with('-')) {
        let numbers = matches!(*o, "-o" | "-s" | "-t" | "-mm");
        w.next();
        if numbers {
            while w.peek().is_some_and(|v| v.parse::<f64>().is_ok()) {
                w.next();
            }
        } else {
            w.next();
        }
    }
    w.collect::<Vec<_>>().join(" ")
}

fn mtl(m: &mut Mesh, names: &mut HashMap<String, u32>, content: &str, side: Side) {
    let mut seen = HashMap::new();
    let mut now: Option<usize> = None;
    for line in content.lines() {
        let (key, rest) = line
            .trim()
            .split_once(char::is_whitespace)
            .unwrap_or((line.trim(), ""));
        let rest = rest.trim();
        match (key, now) {
            ("newmtl", _) => {
                now = Some(m.materials.len());
                names.insert(rest.into(), m.materials.len() as u32);
                m.materials.push(GRAY);
            }
            ("Kd", Some(i)) => {
                if let Some(c) = triple(rest) {
                    let [r, g, b] = c.map(byte);
                    m.materials[i].color = [r, g, b, m.materials[i].color[3]];
                }
            }
            ("d", Some(i)) => {
                if let Ok(a) = rest.parse::<f64>() {
                    m.materials[i].color[3] = byte(a);
                }
            }
            ("map_Kd", Some(i)) => {
                m.materials[i].image = m.image_of(&map_name(rest), side, &mut seen)
            }
            _ => {}
        }
    }
}

fn obj(bytes: &[u8], side: Side) -> Result<Mesh, String> {
    let content = String::from_utf8_lossy(bytes);
    let mut m = Mesh {
        format: "OBJ",
        ..Default::default()
    };
    m.materials.push(GRAY);
    let mut names: HashMap<String, u32> = HashMap::new();
    let mut now = 0u32;
    let (mut v, mut vt): (Vec<[f32; 3]>, Vec<[f32; 2]>) = Default::default();
    let mut vc: Vec<[u8; 4]> = Vec::new();
    // Wierzchołek modelu to para: położenie i tekstura.
    let mut pairs: HashMap<(u32, u32), u32> = HashMap::new();
    let mut of: Vec<u32> = Vec::new();
    let mut first = true;
    let mut bad = 0;
    let mut ring: Vec<u32> = Vec::new();
    for line in content.lines() {
        let line = line.trim();
        let (key, rest) = line
            .split_once(|c: char| c.is_ascii_whitespace())
            .unwrap_or((line, ""));
        match key {
            "v" => {
                let mut n = [0.0f64; 6];
                let mut k = 0;
                for w in rest.split_ascii_whitespace().take(6) {
                    n[k] = w
                        .parse()
                        .ok()
                        .filter(|x: &f64| x.is_finite())
                        .ok_or("Plik OBJ ma niepoprawny wierzchołek.")?;
                    k += 1;
                }
                if k < 3 {
                    return Err("Plik OBJ ma niepoprawny wierzchołek.".into());
                }
                if first {
                    m.base = [n[0].floor(), n[1].floor(), n[2].floor()];
                    first = false;
                }
                v.push([0, 1, 2].map(|i| (n[i] - m.base[i]) as f32));
                if k == 6 {
                    vc.resize(v.len() - 1, [255; 4]);
                    // Barwy wierzchołków bywają zapisane w skali 0–1 albo 0–255.
                    let s = if n[3..].iter().any(|c| *c > 1.0) {
                        255.0
                    } else {
                        1.0
                    };
                    vc.push([byte(n[3] / s), byte(n[4] / s), byte(n[5] / s), 255]);
                }
            }
            "vt" => {
                let mut w = rest.split_ascii_whitespace().map(|x| x.parse::<f32>());
                let mut next = || w.next().and_then(Result::ok).unwrap_or(0.0);
                let (a, b) = (next(), next());
                vt.push([a, 1.0 - b]);
            }
            "f" => {
                ring.clear();
                let index = |t: Option<&str>, n: usize| -> Option<u32> {
                    let i: i64 = t?.parse().ok()?;
                    let i = if i < 0 { n as i64 + i } else { i - 1 };
                    u32::try_from(i).ok().filter(|i| (*i as usize) < n)
                };
                let mut ok = true;
                for t in rest.split_ascii_whitespace() {
                    let mut p = t.split('/');
                    let Some(a) = index(p.next(), v.len()) else {
                        ok = false;
                        break;
                    };
                    let b = index(p.next(), vt.len()).unwrap_or(u32::MAX);
                    let n = pairs.len() as u32;
                    ring.push(*pairs.entry((a, b)).or_insert_with(|| {
                        m.at.push(v[a as usize]);
                        m.uv.push(vt.get(b as usize).copied().unwrap_or([0.0; 2]));
                        if !vc.is_empty() {
                            m.color
                                .push(vc.get(a as usize).copied().unwrap_or([255; 4]));
                        }
                        n
                    }));
                }
                if !ok || ring.len() < 3 {
                    bad += 1;
                    continue;
                }
                for i in 1..ring.len() - 1 {
                    m.faces.push([ring[0], ring[i], ring[i + 1]]);
                    of.push(now);
                }
                m.check()?;
            }
            "mtllib" => {
                // Nazwa ze spacjami albo kilka plików w wierszu.
                let list: Vec<String> = match side(rest) {
                    Some(_) => vec![rest.into()],
                    None => rest.split_whitespace().map(str::to_string).collect(),
                };
                for n in list {
                    match side(&n) {
                        Some(b) => mtl(&mut m, &mut names, &text(&b), side),
                        None => m.notes.push(format!("Brak pliku materiałów: {}", base(&n))),
                    }
                }
            }
            "usemtl" => {
                now = *names.entry(rest.into()).or_insert_with(|| {
                    m.materials.push(GRAY);
                    m.materials.len() as u32 - 1
                });
            }
            "#" => {
                let rest = rest.trim();
                if let Some(t) = rest.strip_prefix("pikieta-przesuniecie") {
                    m.shift = triple(t);
                } else if let Some(t) = rest.strip_prefix("pikieta-epsg") {
                    m.epsg = t.trim().parse().ok();
                }
            }
            _ => {}
        }
    }
    if vt.is_empty() {
        m.uv.clear();
    }
    // Barwy mogły zacząć się w środku pliku.
    if !m.color.is_empty() && m.color.len() < m.at.len() {
        let lack = m.at.len() - m.color.len();
        m.color.splice(0..0, std::iter::repeat_n([255; 4], lack));
    }
    if bad > 0 {
        m.notes
            .push(format!("Niepoprawne ściany, pominięte: {bad}"));
    }
    m.group(&of);
    Ok(m)
}

// --- glTF ---

type M4 = [f64; 16];
const ONE: M4 = [
    1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
];
/// Iloczyn macierzy zapisanych kolumnami.
fn times(a: &M4, b: &M4) -> M4 {
    std::array::from_fn(|i| (0..4).map(|k| a[k * 4 + i % 4] * b[i / 4 * 4 + k]).sum())
}

fn reals<const N: usize>(v: &Value) -> Option<[f64; N]> {
    let l: Vec<f64> = v
        .as_array()?
        .iter()
        .map(Value::as_f64)
        .collect::<Option<_>>()?;
    l.try_into().ok()
}

fn node_matrix(n: &Value) -> M4 {
    if let Some(m) = reals::<16>(&n["matrix"]) {
        return m;
    }
    let t = reals::<3>(&n["translation"]).unwrap_or([0.0; 3]);
    let [x, y, z, w] = reals::<4>(&n["rotation"]).unwrap_or([0.0, 0.0, 0.0, 1.0]);
    let s = reals::<3>(&n["scale"]).unwrap_or([1.0; 3]);
    [
        (1.0 - 2.0 * (y * y + z * z)) * s[0],
        2.0 * (x * y + z * w) * s[0],
        2.0 * (x * z - y * w) * s[0],
        0.0,
        2.0 * (x * y - z * w) * s[1],
        (1.0 - 2.0 * (x * x + z * z)) * s[1],
        2.0 * (y * z + x * w) * s[1],
        0.0,
        2.0 * (x * z + y * w) * s[2],
        2.0 * (y * z - x * w) * s[2],
        (1.0 - 2.0 * (x * x + y * y)) * s[2],
        0.0,
        t[0],
        t[1],
        t[2],
        1.0,
    ]
}

fn base64(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(s.len() / 4 * 3);
    let (mut acc, mut bits) = (0u32, 0);
    for c in s.bytes().filter(|c| !c.is_ascii_whitespace()) {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' => break,
            _ => return None,
        };
        acc = acc << 6 | u32::from(v);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Some(out)
}

/// Nazwa pliku z adresu względnego (`%20` to spacja).
fn unescape(uri: &str) -> String {
    let b = uri.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%')
            .then(|| uri.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(hex.unwrap_or(b[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    text(&out)
}

fn uri(u: &str, side: Side) -> Option<Vec<u8>> {
    match u.strip_prefix("data:") {
        Some(d) => base64(d.split_once(";base64,")?.1),
        None => side(&unescape(u)),
    }
}

/// Barwa liniowa glTF jako bajt sRGB.
fn srgb(v: f64) -> u8 {
    byte(if v <= 0.003_130_8 {
        v * 12.92
    } else {
        1.055 * v.max(0.0).powf(1.0 / 2.4) - 0.055
    })
}

struct Gltf<'a> {
    v: &'a Value,
    buffers: Vec<Vec<u8>>,
}

impl Gltf<'_> {
    fn view(&self, i: &Value) -> Option<(&[u8], usize)> {
        let v = &self.v["bufferViews"][i.as_u64()? as usize];
        let b = self.buffers.get(v["buffer"].as_u64()? as usize)?;
        let at = v["byteOffset"].as_u64().unwrap_or(0) as usize;
        let n = v["byteLength"].as_u64()? as usize;
        let data = b.get(at..at.checked_add(n)?)?;
        Some((data, v["byteStride"].as_u64().unwrap_or(0) as usize))
    }

    /// Wartości akcesora po kolei, `size` na element.
    fn numbers(&self, i: &Value, size: usize) -> Option<Vec<f64>> {
        let a = &self.v["accessors"][i.as_u64()? as usize];
        let kind = a["componentType"].as_u64()?;
        let width = match kind {
            5120 | 5121 => 1,
            5122 | 5123 => 2,
            5125 | 5126 => 4,
            _ => return None,
        };
        let have = match a["type"].as_str()? {
            "SCALAR" => 1,
            "VEC2" => 2,
            "VEC3" => 3,
            "VEC4" => 4,
            _ => return None,
        };
        if have != size || a.get("sparse").is_some() {
            return None;
        }
        let count = a["count"].as_u64()? as usize;
        let (data, stride) = self.view(&a["bufferView"])?;
        let step = if stride == 0 { width * size } else { stride };
        let at = a["byteOffset"].as_u64().unwrap_or(0) as usize;
        let need = count
            .checked_sub(1)?
            .checked_mul(step)?
            .checked_add(at)?
            .checked_add(width * size)?;
        if need > data.len() {
            return None;
        }
        let norm = a["normalized"].as_bool().unwrap_or(false);
        let mut out = Vec::with_capacity(count * size);
        for e in 0..count {
            for c in 0..size {
                let b = &data[at + e * step + c * width..];
                let (x, top) = match kind {
                    5120 => (f64::from(b[0] as i8), 127.0),
                    5121 => (f64::from(b[0]), 255.0),
                    5122 => (f64::from(i16::from_le_bytes([b[0], b[1]])), 32767.0),
                    5123 => (f64::from(u16::from_le_bytes([b[0], b[1]])), 65535.0),
                    5125 => (f64::from(u32::from_le_bytes([b[0], b[1], b[2], b[3]])), 1.0),
                    _ => (f64::from(f32::from_le_bytes([b[0], b[1], b[2], b[3]])), 1.0),
                };
                out.push(if norm { (x / top).max(-1.0) } else { x });
            }
        }
        Some(out)
    }
}

/// Nagłówek węzła, w którym nasz zapis GLB trzyma przesunięcie sceny.
const OURS: &str = "Pikieta: przesuniecie";

fn gltf(bytes: &[u8], side: Side) -> Result<Mesh, String> {
    let bad = || "Plik glTF jest uszkodzony.".to_string();
    let word = |i: usize| -> Option<usize> {
        Some(u32::from_le_bytes(bytes.get(i..i + 4)?.try_into().ok()?) as usize)
    };
    let (mut head, mut bin) = (bytes, None);
    if bytes.starts_with(b"glTF") {
        if word(4) != Some(2) {
            return Err("Program czyta glTF w wersji 2.".into());
        }
        let mut at = 12;
        head = &[];
        while let (Some(n), Some(kind)) = (word(at), word(at + 4)) {
            let end = (at + 8).checked_add(n).ok_or_else(bad)?;
            let data = bytes.get(at + 8..end).ok_or_else(bad)?;
            match kind {
                0x4E4F_534A => head = data,
                0x004E_4942 if bin.is_none() => bin = Some(data.to_vec()),
                _ => {}
            }
            at = end;
        }
    }
    let v: Value = serde_json::from_slice(head).map_err(|_| bad())?;
    let needs = |k: &str| {
        v["extensionsRequired"]
            .as_array()
            .is_some_and(|l| l.iter().any(|x| x == k))
    };
    for (k, n) in [
        ("KHR_draco_mesh_compression", "Draco"),
        ("EXT_meshopt_compression", "meshopt"),
    ] {
        if needs(k) {
            return Err(format!(
                "Model jest skompresowany metodą {n}, której program nie czyta. Zapisz go bez kompresji albo jako OBJ."
            ));
        }
    }
    let list = |k: &str| v[k].as_array().map(Vec::as_slice).unwrap_or_default();
    let mut buffers = Vec::new();
    for b in list("buffers") {
        buffers.push(match b["uri"].as_str() {
            Some(u) => uri(u, side)
                .ok_or_else(|| format!("Brak pliku z danymi modelu: {}", base(&unescape(u))))?,
            None => bin.take().ok_or_else(bad)?,
        });
    }
    let g = Gltf { v: &v, buffers };
    let mut m = Mesh {
        format: "glTF",
        y_up: true,
        ..Default::default()
    };
    // Obrazy w kolejności pliku; niepoprawne zostają bez tekstury.
    let mut at: Vec<Option<usize>> = Vec::new();
    for i in list("images") {
        let data = match i["uri"].as_str() {
            Some(u) => uri(u, side),
            None => g.view(&i["bufferView"]).map(|x| x.0.to_vec()),
        };
        at.push(data.and_then(image).map(|x| {
            m.images.push(x);
            m.images.len() - 1
        }));
    }
    let lost = at.iter().filter(|i| i.is_none()).count();
    if lost > 0 {
        m.notes
            .push(format!("Tekstury, których nie da się odczytać: {lost}"));
    }
    let mut shifts: Vec<Option<([f64; 2], [f64; 2])>> = Vec::new();
    for x in list("materials") {
        let p = &x["pbrMetallicRoughness"];
        let c = reals::<4>(&p["baseColorFactor"]).unwrap_or([1.0; 4]);
        let t = &p["baseColorTexture"];
        let image = t["index"].as_u64().and_then(|i| {
            let t = &v["textures"][i as usize];
            let source = t["source"]
                .as_u64()
                .or_else(|| t["extensions"]["EXT_texture_webp"]["source"].as_u64())?;
            *at.get(source as usize)?
        });
        let move_uv = &t["extensions"]["KHR_texture_transform"];
        shifts.push(move_uv.is_object().then(|| {
            (
                reals(&move_uv["offset"]).unwrap_or([0.0; 2]),
                reals(&move_uv["scale"]).unwrap_or([1.0; 2]),
            )
        }));
        m.materials.push(Material {
            color: [srgb(c[0]), srgb(c[1]), srgb(c[2]), byte(c[3])],
            image,
        });
    }
    m.materials.push(GRAY);
    let mut of: Vec<u32> = Vec::new();
    let (mut skipped, mut first) = (0, true);
    let scene = v["scene"].as_u64().unwrap_or(0) as usize;
    let roots = v["scenes"][scene]["nodes"].as_array();
    let mut stack: Vec<(usize, M4, usize)> = match roots {
        Some(l) => l
            .iter()
            .filter_map(|n| Some((n.as_u64()? as usize, ONE, 0)))
            .collect(),
        None => (0..list("nodes").len()).map(|i| (i, ONE, 0)).collect(),
    };
    while let Some((i, above, depth)) = stack.pop() {
        let n = &v["nodes"][i];
        // Pętla w drzewie węzłów to uszkodzony plik.
        if !n.is_object() || depth > 64 {
            return Err(bad());
        }
        let own = times(&above, &node_matrix(n));
        if let Some(t) = n["name"].as_str().and_then(|s| s.strip_prefix(OURS)) {
            m.shift = triple(t);
        }
        for c in n["children"].as_array().into_iter().flatten() {
            stack.push((c.as_u64().ok_or_else(bad)? as usize, own, depth + 1));
        }
        let Some(mesh) = n["mesh"].as_u64() else {
            continue;
        };
        for p in v["meshes"][mesh as usize]["primitives"]
            .as_array()
            .into_iter()
            .flatten()
        {
            let mode = p["mode"].as_u64().unwrap_or(4);
            if !(4..=6).contains(&mode) {
                skipped += 1;
                continue;
            }
            let a = &p["attributes"];
            let pos = g.numbers(&a["POSITION"], 3).ok_or_else(bad)?;
            let count = pos.len() / 3;
            let start = m.at.len() as u32;
            for q in pos.as_chunks::<3>().0 {
                let w: [f64; 3] = std::array::from_fn(|r| {
                    own[r] * q[0] + own[4 + r] * q[1] + own[8 + r] * q[2] + own[12 + r]
                });
                if w.iter().any(|x| !x.is_finite()) {
                    return Err(bad());
                }
                if first {
                    m.base = w.map(f64::floor);
                    first = false;
                }
                m.at.push([0, 1, 2].map(|k| (w[k] - m.base[k]) as f32));
            }
            let material = p["material"]
                .as_u64()
                .map_or(m.materials.len() - 1, |i| i as usize);
            if material >= m.materials.len() {
                return Err(bad());
            }
            if let Some(uv) = g
                .numbers(&a["TEXCOORD_0"], 2)
                .filter(|u| u.len() == count * 2)
            {
                m.uv.resize(start as usize, [0.0; 2]);
                let (o, s) = shifts
                    .get(material)
                    .copied()
                    .flatten()
                    .unwrap_or(([0.0; 2], [1.0; 2]));
                m.uv.extend(
                    uv.as_chunks::<2>()
                        .0
                        .iter()
                        .map(|u| [(u[0] * s[0] + o[0]) as f32, (u[1] * s[1] + o[1]) as f32]),
                );
            }
            for size in [3, 4] {
                if let Some(c) = g
                    .numbers(&a["COLOR_0"], size)
                    .filter(|c| c.len() == count * size)
                {
                    m.color.resize(start as usize, [255; 4]);
                    m.color.extend(
                        c.chunks(size)
                            .map(|c| [srgb(c[0]), srgb(c[1]), srgb(c[2]), 255]),
                    );
                }
            }
            let index: Vec<u32> = if p["indices"].is_null() {
                (0..count as u32).collect()
            } else {
                g.numbers(&p["indices"], 1)
                    .ok_or_else(bad)?
                    .into_iter()
                    .map(|i| i as u32)
                    .collect()
            };
            if index.iter().any(|i| *i as usize >= count) {
                return Err(bad());
            }
            let mut face = |a: u32, b: u32, c: u32| {
                m.faces.push([start + a, start + b, start + c]);
                of.push(material as u32);
            };
            match mode {
                4 => index
                    .as_chunks::<3>()
                    .0
                    .iter()
                    .for_each(|t| face(t[0], t[1], t[2])),
                5 => index.windows(3).enumerate().for_each(|(k, t)| {
                    if k % 2 == 0 {
                        face(t[0], t[1], t[2]);
                    } else {
                        face(t[1], t[0], t[2]);
                    }
                }),
                _ => index[1.min(index.len())..]
                    .windows(2)
                    .for_each(|t| face(index[0], t[0], t[1])),
            }
            m.check()?;
        }
    }
    if !m.uv.is_empty() {
        m.uv.resize(m.at.len(), [0.0; 2]);
    }
    if !m.color.is_empty() {
        m.color.resize(m.at.len(), [255; 4]);
    }
    if skipped > 0 {
        m.notes
            .push(format!("Punkty i linie modelu, pominięte: {skipped}"));
    }
    m.group(&of);
    Ok(m)
}

// --- PLY ---

#[derive(Clone, Copy)]
enum Num {
    I8,
    U8,
    I16,
    U16,
    I32,
    U32,
    F32,
    F64,
}
impl Num {
    fn of(s: &str) -> Option<Self> {
        Some(match s {
            "char" | "int8" => Num::I8,
            "uchar" | "uint8" => Num::U8,
            "short" | "int16" => Num::I16,
            "ushort" | "uint16" => Num::U16,
            "int" | "int32" => Num::I32,
            "uint" | "uint32" => Num::U32,
            "float" | "float32" => Num::F32,
            "double" | "float64" => Num::F64,
            _ => return None,
        })
    }
}
enum Prop {
    One(String, Num),
    List(String, Num, Num),
}

/// Kolejne liczby pliku, tekstowe albo binarne.
struct Feed<'a> {
    rest: &'a [u8],
    /// `None`: tekst, `Some(true)`: starszy bajt pierwszy.
    big: Option<bool>,
}
impl Feed<'_> {
    fn next(&mut self, t: Num) -> Option<f64> {
        let Some(big) = self.big else {
            let a = self.rest.iter().position(|c| !c.is_ascii_whitespace())?;
            let n = self.rest[a..]
                .iter()
                .position(u8::is_ascii_whitespace)
                .unwrap_or(self.rest.len() - a);
            let w = std::str::from_utf8(&self.rest[a..a + n]).ok()?;
            self.rest = &self.rest[a + n..];
            return w.parse().ok();
        };
        macro_rules! take {
            ($t:ty, $n:literal) => {{
                let (a, b) = self.rest.split_first_chunk::<$n>()?;
                self.rest = b;
                f64::from(if big {
                    <$t>::from_be_bytes(*a)
                } else {
                    <$t>::from_le_bytes(*a)
                })
            }};
        }
        Some(match t {
            Num::I8 => take!(i8, 1),
            Num::U8 => take!(u8, 1),
            Num::I16 => take!(i16, 2),
            Num::U16 => take!(u16, 2),
            Num::I32 => take!(i32, 4),
            Num::U32 => take!(u32, 4),
            Num::F32 => take!(f32, 4),
            Num::F64 => take!(f64, 8),
        })
    }
}

fn ply(bytes: &[u8], side: Side) -> Result<Mesh, String> {
    let bad = || "Plik PLY jest uszkodzony.".to_string();
    let mark = b"end_header";
    let end = bytes
        .windows(mark.len())
        .position(|w| w == mark)
        .ok_or_else(bad)?;
    let head = String::from_utf8_lossy(&bytes[..end]);
    let body = bytes[end..]
        .iter()
        .position(|c| *c == b'\n')
        .ok_or_else(bad)?
        + end
        + 1;
    let mut big = None;
    let mut elements: Vec<(String, usize, Vec<Prop>)> = Vec::new();
    let mut m = Mesh {
        format: "PLY",
        ..Default::default()
    };
    m.materials.push(GRAY);
    for l in head.lines() {
        let w: Vec<&str> = l.split_whitespace().collect();
        match w[..] {
            ["format", f, ..] => {
                big = match f {
                    "ascii" => None,
                    "binary_little_endian" => Some(false),
                    "binary_big_endian" => Some(true),
                    _ => return Err(bad()),
                }
            }
            ["comment", "TextureFile", ..] if m.materials[0].image.is_none() => {
                let name = w[2..].join(" ");
                m.materials[0].image = m.image_of(&name, side, &mut HashMap::new());
            }
            ["element", name, n] => {
                elements.push((name.into(), n.parse().map_err(|_| bad())?, Vec::new()));
            }
            ["property", "list", a, b, name] => {
                let p = Num::of(a).zip(Num::of(b)).ok_or_else(bad)?;
                let e = elements.last_mut().ok_or_else(bad)?;
                e.2.push(Prop::List(name.into(), p.0, p.1));
            }
            ["property", t, name] => {
                let t = Num::of(t).ok_or_else(bad)?;
                let e = elements.last_mut().ok_or_else(bad)?;
                e.2.push(Prop::One(name.into(), t));
            }
            _ => {}
        }
    }
    let mut feed = Feed {
        rest: &bytes[body..],
        big,
    };
    // Współrzędne tekstury bywają zapisane przy ścianach, osobno dla każdego narożnika.
    let mut corners: Vec<[[f32; 2]; 3]> = Vec::new();
    for (name, n, props) in &elements {
        let vertex = name == "vertex";
        let has = |k: &str| props.iter().any(|p| matches!(p, Prop::One(n, _) if n == k));
        let colored = vertex && has("red") && has("green") && has("blue");
        // Barwa w liczbach zmiennoprzecinkowych ma skalę 0–1.
        let deep = props
            .iter()
            .any(|p| matches!(p, Prop::One(n, Num::F32 | Num::F64) if n == "red"));
        let mapped = vertex && ["u", "s", "texture_u"].iter().any(|k| has(k));
        for k in 0..*n {
            let (mut at, mut rgb, mut uv) = ([0.0; 3], [255.0; 3], [0.0f32; 2]);
            let (mut ring, mut tex): (Vec<u32>, Vec<f32>) = Default::default();
            for p in props {
                match p {
                    Prop::One(name, t) => {
                        let v = feed.next(*t).ok_or_else(bad)?;
                        match name.as_str() {
                            "x" => at[0] = v,
                            "y" => at[1] = v,
                            "z" => at[2] = v,
                            "red" => rgb[0] = v,
                            "green" => rgb[1] = v,
                            "blue" => rgb[2] = v,
                            "u" | "s" | "texture_u" => uv[0] = v as f32,
                            "v" | "t" | "texture_v" => uv[1] = 1.0 - v as f32,
                            _ => {}
                        }
                    }
                    Prop::List(name, a, b) => {
                        let count = feed.next(*a).ok_or_else(bad)? as usize;
                        let index = matches!(name.as_str(), "vertex_indices" | "vertex_index");
                        for _ in 0..count {
                            let v = feed.next(*b).ok_or_else(bad)?;
                            if index {
                                ring.push(v as u32);
                            } else if name == "texcoord" {
                                tex.push(v as f32);
                            }
                        }
                    }
                }
            }
            if vertex {
                if at.iter().any(|v| !v.is_finite()) {
                    return Err(bad());
                }
                if k == 0 {
                    m.base = at.map(f64::floor);
                }
                m.at.push([0, 1, 2].map(|i| (at[i] - m.base[i]) as f32));
                if colored {
                    let c = rgb.map(|v| byte(if deep { v } else { v / 255.0 }));
                    m.color.push([c[0], c[1], c[2], 255]);
                }
                if mapped {
                    m.uv.push(uv);
                }
            } else if name == "face" && ring.len() > 2 {
                for i in 1..ring.len() - 1 {
                    m.faces.push([ring[0], ring[i], ring[i + 1]]);
                    if tex.len() == 2 * ring.len() {
                        corners.push([0, i, i + 1].map(|c| [tex[2 * c], 1.0 - tex[2 * c + 1]]));
                    }
                }
                m.check()?;
            }
        }
    }
    let n = m.at.len();
    if m.faces.iter().flatten().any(|i| *i as usize >= n) {
        return Err(bad());
    }
    if corners.len() == m.faces.len() && !corners.is_empty() {
        // Każdy narożnik ma własną teksturę, więc wierzchołki przestają być wspólne.
        let at = std::mem::take(&mut m.at);
        let color = std::mem::take(&mut m.color);
        m.uv.clear();
        for (f, c) in m.faces.iter_mut().zip(&corners) {
            for (i, uv) in f.iter_mut().zip(c) {
                let old = *i as usize;
                *i = m.at.len() as u32;
                m.at.push(at[old]);
                m.uv.push(*uv);
                if !color.is_empty() {
                    m.color.push(color[old]);
                }
            }
        }
    }
    let of = vec![0; m.faces.len()];
    m.group(&of);
    Ok(m)
}
