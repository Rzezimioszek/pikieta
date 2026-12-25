//! Wysokości obiektów do widoku 3D: z trzeciej współrzędnej geometrii, a w GESUT także z obiektów
//! `GES_Rzedna`. Przewody mają tam geometrię płaską, a wysokość podają rzędne z nimi powiązane
//! (atrybut `rzedna`; urządzenia: `rzednaGory` i `rzednaDolu`, Dz.U. 2021 poz. 1374, zał. 2).

use std::collections::HashMap;

use crate::geometry::{Geometry, P};
use crate::view::Reproject;
use crate::{child_text, epsg_from_srs, GmlDocument};

/// Rzędna bez podanego powiązania należy do przewodu, na którym leży z tą dokładnością [m].
const ON_LINE: f64 = 0.05;
/// Rzędna powiązana z przewodem może leżeć obok niego.
const NEAR: f64 = 5.0;
/// Bok komórki siatki wyszukiwania [m].
const CELL: f64 = 20.0;

#[derive(Debug, Clone, PartialEq)]
pub enum Heights {
    /// Wysokość każdego wierzchołka, w kolejności [`Geometry::vertices`].
    Each(Vec<f64>),
    /// Punkt z rzędną dołu i góry: pionowy odcinek.
    Span(f64, f64),
}

struct Mark {
    at: P,
    /// Rzędna przewodu, góry i dołu.
    value: [Option<f64>; 3],
    /// Obiekty wskazane przez rzędną albo wskazujące na nią.
    of: Vec<usize>,
}

impl Mark {
    fn one(&self) -> Option<f64> {
        self.value.iter().flatten().next().copied()
    }
    fn heights(&self) -> Option<Heights> {
        match self.value {
            [_, Some(top), Some(low)] if top > low => Some(Heights::Span(low, top)),
            _ => self.one().map(|z| Heights::Each(vec![z])),
        }
    }
}

/// Miejsce na łamanej najbliższe punktowi: odległość, miara bieżąca i czy to wierzchołek.
fn foot(line: &[P], q: P) -> Option<(f64, f64, bool)> {
    let mut best: Option<(f64, f64, bool)> = None;
    let mut done = 0.0;
    for w in line.windows(2) {
        let d = [w[1][0] - w[0][0], w[1][1] - w[0][1]];
        let len = d[0].hypot(d[1]);
        let t = if len > 0.0 {
            (((q[0] - w[0][0]) * d[0] + (q[1] - w[0][1]) * d[1]) / (len * len)).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let off = (w[0][0] + t * d[0] - q[0]).hypot(w[0][1] + t * d[1] - q[1]);
        if best.is_none_or(|b| off < b.0) {
            let end = (t * len).min((1.0 - t) * len) <= ON_LINE;
            best = Some((off, done + t * len, end));
        }
        done += len;
    }
    best
}

/// Wysokości wierzchołków łamanej z rzędnych o znanej mierze bieżącej; poza skrajnymi bez zmiany.
fn along(line: &[P], mut marks: Vec<(f64, f64)>) -> Vec<f64> {
    marks.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut done = 0.0;
    line.iter()
        .enumerate()
        .map(|(i, p)| {
            if i > 0 {
                done += (p[0] - line[i - 1][0]).hypot(p[1] - line[i - 1][1]);
            }
            let k = marks.partition_point(|m| m.0 < done);
            match (k.checked_sub(1).map(|j| marks[j]), marks.get(k)) {
                (Some(a), Some(b)) => a.1 + (b.1 - a.1) * (done - a.0) / (b.0 - a.0).max(1e-9),
                (Some(a), None) => a.1,
                (None, Some(b)) => b.1,
                (None, None) => f64::NAN,
            }
        })
        .collect()
}

impl GmlDocument {
    /// Czy warstwa ma co pokazać w widoku 3D z własnymi wysokościami. Same pikiety BDOT500 nie wystarczą:
    /// reszta takiej mapy jest płaska.
    pub fn has_heights(&self) -> bool {
        self.features
            .iter()
            .any(|f| f.z.is_some() || (f.class == "GES_Rzedna" && f.geometry.is_some()))
    }

    fn marks(&self) -> Vec<(usize, Mark)> {
        let ids: HashMap<&str, usize> = self
            .features
            .iter()
            .enumerate()
            .map(|(i, f)| (f.id.as_str(), i))
            .collect();
        let links = |i: usize| -> Vec<usize> {
            self.element(i)
                .into_iter()
                .flat_map(|e| e.elements())
                .filter_map(|c| c.attr_local("href"))
                .filter_map(|h| ids.get(h.trim_start_matches('#')).copied())
                .collect()
        };
        let mut out: Vec<(usize, Mark)> = Vec::new();
        for (i, f) in self.features.iter().enumerate() {
            let (Some(Geometry::Point(at)), Some(el)) = (&f.geometry, self.element(i)) else {
                continue;
            };
            if !matches!(f.class.as_str(), "GES_Rzedna" | "OT_Rzedna") {
                continue;
            }
            let value = ["rzedna", "rzednaGory", "rzednaDolu"].map(|k| {
                let t = child_text(el, k).replace(',', ".");
                t.parse::<f64>().ok().filter(|v| v.is_finite())
            });
            let mark = Mark {
                at: *at,
                value,
                of: links(i),
            };
            if mark.one().is_some() {
                out.push((i, mark));
            }
        }
        let place: HashMap<usize, usize> =
            out.iter().enumerate().map(|(k, (i, _))| (*i, k)).collect();
        for (i, f) in self.features.iter().enumerate() {
            if f.class.starts_with("GES_") && f.class != "GES_Rzedna" {
                for k in links(i).iter().filter_map(|t| place.get(t)) {
                    out[*k].1.of.push(i);
                }
            }
        }
        out
    }

    /// Wysokości wszystkich obiektów, które je mają.
    pub fn heights(&self) -> HashMap<usize, Heights> {
        let mut out: HashMap<usize, Heights> = self
            .features
            .iter()
            .enumerate()
            .filter_map(|(i, f)| Some((i, Heights::Each(f.z.clone()?))))
            .collect();
        let marks = self.marks();
        let cell = |v: f64| (v / CELL).floor() as i64;
        let mut grid: HashMap<(i64, i64), Vec<usize>> = HashMap::new();
        for (k, (i, m)) in marks.iter().enumerate() {
            if let Some(h) = m.heights() {
                out.entry(*i).or_insert(h);
            }
            if self.features[*i].class == "GES_Rzedna" {
                grid.entry((cell(m.at[0]), cell(m.at[1])))
                    .or_default()
                    .push(k);
            }
        }
        if grid.is_empty() {
            return out;
        }
        // Obiekt → rzędna, która wskazuje go wprost (pierwsza na liście).
        let mut linked: HashMap<usize, usize> = HashMap::new();
        for (k, (_, m)) in marks.iter().enumerate() {
            for &i in &m.of {
                linked.entry(i).or_insert(k);
            }
        }
        // Rzędna → możliwe przewody: obiekt, część, miara bieżąca, czy przy wierzchołku.
        let mut found: Vec<Vec<(usize, usize, f64, bool)>> = vec![Vec::new(); marks.len()];
        for (i, f) in self.features.iter().enumerate() {
            if !f.class.starts_with("GES_") || f.class == "GES_Rzedna" || out.contains_key(&i) {
                continue;
            }
            match &f.geometry {
                Some(Geometry::Point(p)) => {
                    // Studnia, zawór: rzędna w tym samym miejscu albo wskazana wprost.
                    let near = around(&grid, [*p, *p], ON_LINE).into_iter().find(|&k| {
                        let m = &marks[k].1;
                        m.of.contains(&i)
                            || m.of.is_empty() && (m.at[0] - p[0]).hypot(m.at[1] - p[1]) <= ON_LINE
                    });
                    let m = near
                        .or_else(|| linked.get(&i).copied())
                        .map(|k| &marks[k].1);
                    if let Some(h) = m.and_then(Mark::heights) {
                        out.insert(i, h);
                    }
                }
                Some(g) if f.class.starts_with("GES_Przewod") => {
                    for (part, line) in lines(g).into_iter().enumerate() {
                        let b = line.iter().fold([[f64::MAX; 2], [f64::MIN; 2]], |b, p| {
                            [
                                [b[0][0].min(p[0]), b[0][1].min(p[1])],
                                [b[1][0].max(p[0]), b[1][1].max(p[1])],
                            ]
                        });
                        for k in around(&grid, b, NEAR) {
                            let m = &marks[k].1;
                            let mine = m.of.contains(&i);
                            if !(mine || m.of.is_empty()) {
                                continue;
                            }
                            if let Some((off, at, end)) = foot(line, m.at) {
                                if off <= if mine { NEAR } else { ON_LINE } {
                                    found[k].push((i, part, at, end || mine));
                                }
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        let mut use_: HashMap<(usize, usize), Vec<(f64, f64)>> = HashMap::new();
        for (k, list) in found.iter().enumerate() {
            let Some(z) = marks[k].1.one() else { continue };
            // Na skrzyżowaniu przewodów rzędna bez powiązania pasuje do kilku. Pewna jest tylko na końcu
            // albo załamaniu przewodu, a w środku odcinka wtedy, gdy przewód jest jeden.
            let sure = list.iter().any(|f| f.3);
            if !sure && list.len() > 1 {
                continue;
            }
            for (i, part, at, _) in list.iter().filter(|f| f.3 || !sure) {
                use_.entry((*i, *part)).or_default().push((*at, z));
            }
        }
        let mut ids: Vec<usize> = use_.keys().map(|k| k.0).collect();
        ids.sort_unstable();
        ids.dedup();
        for i in ids {
            if let Some(g) = &self.features[i].geometry {
                let z = lines(g)
                    .into_iter()
                    .enumerate()
                    .flat_map(|(part, l)| along(l, use_.remove(&(i, part)).unwrap_or_default()))
                    .collect();
                out.insert(i, Heights::Each(z));
            }
        }
        out
    }

    /// Obiekty z wysokościami jako bufor widoku 3D (układ bajtów jak `pikieta_data::solid::buffer`);
    /// `hides` pomija obiekt o danym numerze.
    pub fn solid_buffer(
        &self,
        target: Option<u32>,
        bbox: Option<[f64; 4]>,
        hides: &dyn Fn(usize) -> bool,
    ) -> Vec<u8> {
        let heights = self.heights();
        let mut names: HashMap<&str, u32> = HashMap::new();
        let (mut xyz, mut ops): (Vec<f64>, Vec<u32>) = Default::default();
        let (mut nums, mut cls): (Vec<u32>, Vec<u32>) = Default::default();
        let mut re: Option<(Option<u32>, Option<Reproject>)> = None;
        // Układ całego pliku liczy się ze wszystkich obiektów, więc raz, a nie dla każdego.
        let fallback = self.epsg();
        for (i, f) in self.features.iter().enumerate() {
            let n = names.len() as u32;
            let class = *names.entry(f.class.as_str()).or_insert(n);
            let (Some(g), Some(h)) = (&f.geometry, heights.get(&i)) else {
                continue;
            };
            if hides(i) {
                continue;
            }
            let src = f.srs.as_deref().and_then(epsg_from_srs).or(fallback);
            if re.as_ref().is_none_or(|r| r.0 != src) {
                re = Some((src, Reproject::new(src, target)));
            }
            let re = re.as_ref().and_then(|r| r.1.as_ref());
            let en = |p: P| {
                let q = re.map_or(p, |r| r.apply(p));
                [q[1], q[0]]
            };
            if let Some(b) = bbox {
                let e = g.vertices().into_iter().map(en).fold(
                    [f64::MAX, f64::MAX, f64::MIN, f64::MIN],
                    |e, p| {
                        [
                            e[0].min(p[0]),
                            e[1].min(p[1]),
                            e[2].max(p[0]),
                            e[3].max(p[1]),
                        ]
                    },
                );
                if e[0] > b[2] || e[2] < b[0] || e[1] > b[3] || e[3] < b[1] {
                    continue;
                }
            }
            nums.push(i as u32);
            cls.push(class);
            match h {
                Heights::Span(low, top) => {
                    let p = en(g.vertices().first().copied().unwrap_or([f64::NAN; 2]));
                    ops.extend([1, 2, (xyz.len() / 3) as u32, 2]);
                    xyz.extend([p[0], p[1], *low, p[0], p[1], *top]);
                }
                Heights::Each(z) => {
                    let at = ops.len();
                    ops.push(0);
                    let mut z = z.iter().copied().chain(std::iter::repeat(f64::NAN));
                    ops[at] = parts(g, &en, &mut z, &mut xyz, &mut ops);
                }
            }
        }
        let mut out = Vec::with_capacity(16 + xyz.len() * 8 + (ops.len() + nums.len() * 2) * 4);
        for v in [nums.len() as u32, ops.len() as u32, xyz.len() as u32, 0] {
            out.extend(v.to_le_bytes());
        }
        xyz.iter().for_each(|c| out.extend(c.to_le_bytes()));
        for v in ops.iter().chain(&nums).chain(&cls) {
            out.extend(v.to_le_bytes());
        }
        out
    }
}

fn parts(
    g: &Geometry,
    en: &dyn Fn(P) -> [f64; 2],
    z: &mut dyn Iterator<Item = f64>,
    xyz: &mut Vec<f64>,
    ops: &mut Vec<u32>,
) -> u32 {
    let mut line = |l: &[P], ops: &mut Vec<u32>| {
        ops.extend([(xyz.len() / 3) as u32, l.len() as u32]);
        for p in l {
            xyz.extend(en(*p));
            xyz.push(z.next().unwrap_or(f64::NAN));
        }
    };
    match g {
        Geometry::Point(p) => {
            ops.push(1);
            line(&[*p], ops);
            ops.pop();
            1
        }
        Geometry::Line(l) => {
            ops.push(2);
            line(l, ops);
            1
        }
        Geometry::Polygon(r) => {
            ops.extend([3, r.len() as u32]);
            r.iter().for_each(|l| line(l, ops));
            1
        }
        Geometry::Multi(m) => m.iter().map(|g| parts(g, en, z, xyz, ops)).sum(),
    }
}

fn lines(g: &Geometry) -> Vec<&Vec<P>> {
    match g {
        Geometry::Line(l) => vec![l],
        Geometry::Multi(m) => m.iter().flat_map(lines).collect(),
        _ => Vec::new(),
    }
}

/// Rzędne z komórek siatki wokół prostokąta.
fn around(grid: &HashMap<(i64, i64), Vec<usize>>, b: [P; 2], pad: f64) -> Vec<usize> {
    let at = |v: f64| (v / CELL).floor() as i64;
    let (x0, x1) = (at(b[0][0] - pad), at(b[1][0] + pad));
    let (y0, y1) = (at(b[0][1] - pad), at(b[1][1] + pad));
    // Długi przewód: taniej przejrzeć zajęte komórki niż wszystkie w prostokącie.
    if (x1 - x0 + 1).saturating_mul(y1 - y0 + 1) > grid.len() as i64 {
        let hit = |k: &(i64, i64)| (x0..=x1).contains(&k.0) && (y0..=y1).contains(&k.1);
        let mut v: Vec<usize> = grid
            .iter()
            .filter(|(k, _)| hit(k))
            .flat_map(|(_, v)| v.iter().copied())
            .collect();
        v.sort_unstable();
        return v;
    }
    (x0..=x1)
        .flat_map(|x| (y0..=y1).map(move |y| (x, y)))
        .filter_map(|k| grid.get(&k))
        .flatten()
        .copied()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(body: &str) -> GmlDocument {
        let body = body
            .replace("<O ", "<gml:featureMember><ges:")
            .replace("</O>", "</gml:featureMember>");
        GmlDocument::parse(&format!(
            r#"<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:ges="ges" xmlns:xlink="http://www.w3.org/1999/xlink">{body}</gml:FeatureCollection>"#
        ))
        .unwrap()
    }
    fn line(id: &str, list: &str) -> String {
        format!(
            r#"<O GES_PrzewodKanalizacyjny gml:id="{id}"><ges:geometria><gml:LineString gml:id="{id}g" srsName="EPSG:2178"><gml:posList>{list}</gml:posList></gml:LineString></ges:geometria></ges:GES_PrzewodKanalizacyjny></O>"#
        )
    }
    fn point(class: &str, id: &str, at: &str, attrs: &str) -> String {
        format!(
            r#"<O {class} gml:id="{id}">{attrs}<ges:geometria><gml:Point gml:id="{id}g" srsName="EPSG:2178"><gml:pos>{at}</gml:pos></gml:Point></ges:geometria></ges:{class}></O>"#
        )
    }
    fn height(id: &str, at: &str, z: f64) -> String {
        point(
            "GES_Rzedna",
            id,
            at,
            &format!("<ges:rzedna>{z}</ges:rzedna>"),
        )
    }

    #[test]
    fn conduits_take_heights_from_marks() {
        let d = doc(&[
            line("a", "0 0 0 10 0 20 0 40"),
            // Krzyżuje się z „a” w środku odcinka, bez własnych rzędnych.
            line("b", "-10 5 10 5"),
            line("c", "100 0 100 10"),
            height("r1", "0 0", 100.0),
            height("r2", "0 20", 98.0),
            height("skrzyzowanie", "0 5", 50.0),
            // Obok przewodu, ale z odwołaniem do niego; zamiast przecinka może być kropka.
            point(
                "GES_Rzedna",
                "r3",
                "101 5",
                r##"<ges:rzedna>77,5</ges:rzedna><ges:relacja xlink:href="#c"/>"##,
            ),
        ]
        .concat());
        assert!(d.has_heights());
        let h = d.heights();
        assert_eq!(h[&0], Heights::Each(vec![100.0, 99.0, 98.0, 98.0]));
        assert!(!h.contains_key(&1));
        assert_eq!(h[&2], Heights::Each(vec![77.5, 77.5]));
        assert_eq!(h[&3], Heights::Each(vec![100.0]));
    }

    #[test]
    fn devices_are_vertical() {
        let both = "<ges:rzednaGory>101.5</ges:rzednaGory><ges:rzednaDolu>99</ges:rzednaDolu>";
        let d = doc(&[
            point("GES_UrzadzeniaSiecKanalizacyjna", "s", "5 5", ""),
            point("GES_UrzadzeniaSiecKanalizacyjna", "bez", "50 50", ""),
            point("GES_Rzedna", "r", "5 5", both),
        ]
        .concat());
        let h = d.heights();
        assert_eq!(h[&0], Heights::Span(99.0, 101.5));
        assert_eq!(h.len(), 2);
        // Bufor: dwa obiekty, każdy z linią z dwóch wierzchołków.
        let b = d.solid_buffer(Some(2178), Some([0.0, 0.0, 10.0, 10.0]), &|_| false);
        let u = |k: usize| u32::from_le_bytes(b[4 * k..4 * k + 4].try_into().unwrap());
        assert_eq!([u(0), u(1), u(2), u(3)], [2, 8, 12, 0]);
        let z = |k: usize| f64::from_le_bytes(b[16 + 8 * k..24 + 8 * k].try_into().unwrap());
        assert_eq!([z(0), z(1), z(2), z(5)], [5.0, 5.0, 99.0, 101.5]);
        assert_eq!(
            d.solid_buffer(None, Some([90.0, 0.0, 99.0, 9.0]), &|_| false)
                .len(),
            16
        );
    }

    #[test]
    fn own_heights_win_and_survive_editing() {
        let mut d = doc(&line("a", "").replace(
            "<gml:posList></gml:posList>",
            r#"<gml:posList srsDimension="3">0.00 0.00 100.25 0.00 10.00 101.00 5.00 10.00 102.00</gml:posList>"#,
        ));
        assert_eq!(d.features[0].z, Some(vec![100.25, 101.0, 102.0]));
        let flat = d.geometry_geojson(0, None, false).unwrap();
        assert!(!flat.contains("100.25"));
        // Zmiana z mapy nie zna wysokości: nietknięte zostają, przesunięty dostaje wysokość sąsiada.
        d.set_geometry_geojson(0, &flat.replace("[10.0,5.0]", "[12.0,6.0]"), None)
            .unwrap();
        assert_eq!(d.features[0].z, Some(vec![100.25, 101.0, 101.0]));
        assert!(d.to_xml().contains(
            r#"<gml:posList srsDimension="3">0.00 0.00 100.25 0.00 10.00 101.00 6.00 12.00 101.00</gml:posList>"#
        ), "{}", d.to_xml());
        // Podana wysokość ma pierwszeństwo.
        let g = d.geometry_geojson(0, None, true).unwrap();
        d.set_geometry_geojson(0, &g.replace("[12.0,6.0,101.0]", "[12.0,6.0,55.5]"), None)
            .unwrap();
        assert_eq!(d.features[0].z, Some(vec![100.25, 101.0, 55.5]));
        // Warstwa płaska zostaje płaska.
        let mut d = doc(&line("a", "0 0 0 10"));
        let g = r#"{"type":"LineString","coordinates":[[0,0,5],[10,1,5]]}"#;
        d.set_geometry_geojson(0, g, None).unwrap();
        assert_eq!(
            (
                d.features[0].z.as_ref(),
                d.to_xml().contains("srsDimension")
            ),
            (None, false)
        );
    }
}
