//! Wspólny model obiektów warstwy (dla czytników i zapisu) i zapis jako GML 3.2 w układzie EPSG,
//! który Pikieta wczytuje jak każdą warstwę GML.

use std::fmt::Write;

use pikieta_core::Point2;
use pikieta_crs::{transform, Crs, Geodetic};

/// Punkt: `[wschód, północ, wysokość]` (wysokość `NaN`, gdy jej nie ma). Dla WGS 84: długość, szerokość.
pub type P = [f64; 3];

#[derive(Debug, Clone, PartialEq)]
pub enum Geom {
    Point(P),
    MultiPoint(Vec<P>),
    /// Linie (jedna albo wiele części).
    Lines(Vec<Vec<P>>),
    /// Wieloboki: pierścień zewnętrzny i otwory (pierścienie bez powtórzonego pierwszego punktu
    /// albo z nim, zapis zamyka je sam).
    Polygons(Vec<Vec<Vec<P>>>),
}

impl Geom {
    pub fn kind(&self) -> &'static str {
        match self {
            Geom::Point(_) | Geom::MultiPoint(_) => "punkty",
            Geom::Lines(_) => "linie",
            Geom::Polygons(_) => "wieloboki",
        }
    }

    /// Wszystkie wierzchołki.
    pub fn vertices(&self) -> Vec<P> {
        match self {
            Geom::Point(p) => vec![*p],
            Geom::MultiPoint(v) => v.clone(),
            Geom::Lines(ls) => ls.concat(),
            Geom::Polygons(ps) => ps.iter().flatten().flatten().copied().collect(),
        }
    }

    /// Zmienia każdy wierzchołek (przeliczenie układu).
    pub fn map(&mut self, f: &impl Fn(P) -> P) {
        match self {
            Geom::Point(p) => *p = f(*p),
            Geom::MultiPoint(v) => v.iter_mut().for_each(|p| *p = f(*p)),
            Geom::Lines(ls) => ls.iter_mut().flatten().for_each(|p| *p = f(*p)),
            Geom::Polygons(ps) => ps.iter_mut().flatten().flatten().for_each(|p| *p = f(*p)),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Feature {
    /// Klasa obiektu (warstwa, typ, folder); nazwa elementu w GML.
    pub class: String,
    pub geom: Option<Geom>,
    /// Atrybuty w kolejności z pliku.
    pub attrs: Vec<(String, String)>,
}

/// Przelicza współrzędne z WGS 84 (długość, szerokość) albo z układu płaskiego `from` do `to`.
/// Błąd, gdy któregoś układu nie znamy.
pub fn reproject(features: &mut [Feature], from: u32, to: u32) -> Result<(), String> {
    if from == to {
        return Ok(());
    }
    let known = |c: u32| c == 4326 || Crs::from_epsg(c).is_some();
    if !(known(from) && known(to)) {
        let f = pikieta_crs::between(from, to)
            .ok_or_else(|| format!("nieobsługiwane przeliczenie EPSG:{from} → EPSG:{to}"))?;
        let f = |p: P| {
            let q = f([p[1], p[0]]);
            [q[1], q[0], p[2]]
        };
        features
            .iter_mut()
            .filter_map(|x| x.geom.as_mut())
            .for_each(|g| g.map(&f));
        return Ok(());
    }
    // Do WGS 84 (długość, szerokość): z układu płaskiego przez współrzędne geodezyjne.
    if to == 4326 {
        let source =
            Crs::from_epsg(from).ok_or_else(|| format!("nieobsługiwany układ EPSG:{from}"))?;
        let f = |p: P| {
            let g = source.inverse(Point2::new(p[1], p[0]));
            [g.lon, g.lat, p[2]]
        };
        features
            .iter_mut()
            .filter_map(|x| x.geom.as_mut())
            .for_each(|g| g.map(&f));
        return Ok(());
    }
    let target =
        Crs::from_epsg(to).ok_or_else(|| format!("nieobsługiwany układ docelowy EPSG:{to}"))?;
    if from == 4326 {
        let f = |p: P| {
            let q = target.forward(Geodetic::new(p[1], p[0]));
            [q.y, q.x, p[2]]
        };
        features
            .iter_mut()
            .filter_map(|x| x.geom.as_mut())
            .for_each(|g| g.map(&f));
        return Ok(());
    }
    let source = Crs::from_epsg(from).ok_or_else(|| format!("nieobsługiwany układ EPSG:{from}"))?;
    let f = |p: P| {
        // Pikieta: x północ, y wschód; model: [wschód, północ].
        let q = transform(Point2::new(p[1], p[0]), source, target);
        [q.y, q.x, p[2]]
    };
    features
        .iter_mut()
        .filter_map(|x| x.geom.as_mut())
        .for_each(|g| g.map(&f));
    Ok(())
}

pub(crate) fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Nazwa jako nazwa elementu XML (litery, cyfry, `_`, `-`, `.`; nie od cyfry).
pub fn element_name(s: &str) -> String {
    let mut out: String = s
        .trim()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '_' || c == '-' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if out.is_empty() || !out.starts_with(|c: char| c.is_alphabetic() || c == '_') {
        out.insert_str(0, "W_");
    }
    out
}

fn num(v: f64) -> String {
    let s = format!("{v:.4}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" {
        "0".into()
    } else {
        s.into()
    }
}

/// GML 3.2: każdy obiekt jako element klasy w przestrzeni `urn:pikieta:<ns>`, geometria w elemencie
/// `geometria`, atrybuty jako elementy (puste pomijane). Wysokość punktów trafia do atrybutu `z`.
pub fn to_gml(features: &[Feature], epsg: u32, ns: &str) -> String {
    let srs = format!("urn:ogc:def:crs:EPSG::{epsg}");
    let mut out = String::with_capacity(features.len() * 300);
    let _ = write!(
        out,
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gml:FeatureCollection xmlns:gml=\"http://www.opengis.net/gml/3.2\" \
         xmlns:{ns}=\"urn:pikieta:{ns}\" gml:id=\"{ns}\">\n"
    );
    // Kolejność osi z definicji układu: polskie układy płaskie północ, wschód; UTM odwrotnie.
    let north = pikieta_crs::north_first(epsg);
    let pos = |p: &P| {
        let (a, b) = if north { (p[1], p[0]) } else { (p[0], p[1]) };
        format!("{} {}", num(a), num(b))
    };
    let list = |v: &[P]| v.iter().map(pos).collect::<Vec<_>>().join(" ");
    let ring = |r: &Vec<P>| {
        let mut s = list(r);
        if r.len() > 1 && (r[0][0] != r[r.len() - 1][0] || r[0][1] != r[r.len() - 1][1]) {
            s.push(' ');
            s.push_str(&pos(&r[0]));
        }
        format!("<gml:LinearRing><gml:posList>{s}</gml:posList></gml:LinearRing>")
    };
    let polygon = |id: &str, p: &Vec<Vec<P>>, srs_attr: &str| {
        let holes: String = p[1..]
            .iter()
            .map(|r| format!("<gml:interior>{}</gml:interior>", ring(r)))
            .collect();
        format!("<gml:Polygon gml:id=\"{id}\"{srs_attr}><gml:exterior>{}</gml:exterior>{holes}</gml:Polygon>", ring(&p[0]))
    };
    for (i, f) in features.iter().enumerate() {
        let class = element_name(&f.class);
        let s = format!(" srsName=\"{srs}\"");
        let geom = match &f.geom {
            None => String::new(),
            Some(Geom::Point(p)) => format!("<gml:Point gml:id=\"g{i}\"{s}><gml:pos>{}</gml:pos></gml:Point>", pos(p)),
            Some(Geom::MultiPoint(v)) if v.len() == 1 => format!("<gml:Point gml:id=\"g{i}\"{s}><gml:pos>{}</gml:pos></gml:Point>", pos(&v[0])),
            Some(Geom::MultiPoint(v)) => format!(
                "<gml:MultiPoint gml:id=\"g{i}\"{s}>{}</gml:MultiPoint>",
                v.iter().enumerate().map(|(k, p)| format!("<gml:pointMember><gml:Point gml:id=\"g{i}p{k}\"><gml:pos>{}</gml:pos></gml:Point></gml:pointMember>", pos(p))).collect::<String>()
            ),
            Some(Geom::Lines(ls)) if ls.len() == 1 => format!("<gml:LineString gml:id=\"g{i}\"{s}><gml:posList>{}</gml:posList></gml:LineString>", list(&ls[0])),
            Some(Geom::Lines(ls)) => format!(
                "<gml:MultiCurve gml:id=\"g{i}\"{s}>{}</gml:MultiCurve>",
                ls.iter().enumerate().map(|(k, l)| format!("<gml:curveMember><gml:LineString gml:id=\"g{i}l{k}\"><gml:posList>{}</gml:posList></gml:LineString></gml:curveMember>", list(l))).collect::<String>()
            ),
            Some(Geom::Polygons(ps)) if ps.len() == 1 => polygon(&format!("g{i}"), &ps[0], &s),
            Some(Geom::Polygons(ps)) => format!(
                "<gml:MultiSurface gml:id=\"g{i}\"{s}>{}</gml:MultiSurface>",
                ps.iter().enumerate().map(|(k, p)| format!("<gml:surfaceMember>{}</gml:surfaceMember>", polygon(&format!("g{i}s{k}"), p, ""))).collect::<String>()
            ),
        };
        let _ = write!(out, "<gml:featureMember><{ns}:{class} gml:id=\"f{i}\">");
        if !geom.is_empty() {
            let _ = write!(out, "<{ns}:geometria>{geom}</{ns}:geometria>");
        }
        for (k, v) in &f.attrs {
            if !v.is_empty() {
                let k = element_name(k);
                let _ = write!(out, "<{ns}:{k}>{}</{ns}:{k}>", xml_escape(v));
            }
        }
        if let Some(Geom::Point(p)) = &f.geom {
            if p[2].is_finite() && !f.attrs.iter().any(|(k, _)| k == "z") {
                let _ = write!(out, "<{ns}:z>{}</{ns}:z>", num(p[2]));
            }
        }
        let _ = writeln!(out, "</{ns}:{class}></gml:featureMember>");
    }
    out.push_str("</gml:FeatureCollection>\n");
    out
}

/// Podsumowanie wczytania po polsku: liczba obiektów według geometrii i klas.
pub fn summary(features: &[Feature]) -> String {
    let mut kinds: std::collections::BTreeMap<&str, usize> = Default::default();
    let mut classes = std::collections::BTreeSet::new();
    for f in features {
        *kinds
            .entry(f.geom.as_ref().map_or("bez geometrii", Geom::kind))
            .or_default() += 1;
        classes.insert(f.class.as_str());
    }
    format!(
        "{} obiektów ({}), klasy: {}",
        features.len(),
        kinds
            .iter()
            .map(|(k, n)| format!("{k} {n}"))
            .collect::<Vec<_>>()
            .join(", "),
        classes.len()
    )
}
