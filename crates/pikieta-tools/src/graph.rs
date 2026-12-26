//! Sieć odcinków: rozcięcie w przecięciach i zamknięcie w wieloboki.

use std::collections::HashMap;

use geo::line_intersection::{line_intersection, LineIntersection};
use rstar::primitives::{GeomWithData, Rectangle};
use rstar::{RTree, AABB};

pub type P = [f64; 2];
pub type Seg = (P, P);

/// Punkty bliższe niż to są jednym węzłem [m].
pub const SNAP: f64 = 1e-5;

type Box2 = GeomWithData<Rectangle<P>, usize>;

/// Odcinki do wyszukiwania po położeniu.
pub struct Index(RTree<Box2>);

impl Index {
    pub fn new(segs: &[Seg]) -> Self {
        let boxes = segs
            .iter()
            .enumerate()
            .map(|(i, s)| GeomWithData::new(Rectangle::from_corners(s.0, s.1), i))
            .collect();
        Index(RTree::bulk_load(boxes))
    }
    /// Odcinki, których prostokąt leży nie dalej niż `d` od prostokąta `a`–`b`.
    pub fn near(&self, a: P, b: P, d: f64) -> Vec<usize> {
        let lo = [a[0].min(b[0]) - d, a[1].min(b[1]) - d];
        let hi = [a[0].max(b[0]) + d, a[1].max(b[1]) + d];
        let mut v: Vec<usize> = self
            .0
            .locate_in_envelope_intersecting(AABB::from_corners(lo, hi))
            .map(|x| x.data)
            .collect();
        v.sort_unstable();
        v
    }
}

pub fn dist(a: P, b: P) -> f64 {
    (a[0] - b[0]).hypot(a[1] - b[1])
}

/// Najbliższy punkt odcinka i jego położenie na nim (0–1).
pub fn project(p: P, s: &Seg) -> (P, f64) {
    let (dx, dy) = (s.1[0] - s.0[0], s.1[1] - s.0[1]);
    let l = dx * dx + dy * dy;
    if l == 0.0 {
        return (s.0, 0.0);
    }
    let t = (((p[0] - s.0[0]) * dx + (p[1] - s.0[1]) * dy) / l).clamp(0.0, 1.0);
    ([s.0[0] + t * dx, s.0[1] + t * dy], t)
}

impl Index {
    /// Najbliższy odcinek i odległość do niego.
    pub fn closest(&self, p: P, segs: &[Seg]) -> Option<(usize, f64)> {
        let mut best: Option<(usize, f64)> = None;
        // Kolejność według odległości prostokątów: dalszy prostokąt nie ma bliższego odcinka.
        for (b, box2) in self.0.nearest_neighbor_iter_with_distance_2(p) {
            if best.is_some_and(|(_, d)| box2 > d * d) {
                break;
            }
            let d = dist(project(p, &segs[b.data]).0, p);
            if best.is_none_or(|(_, m)| d < m) {
                best = Some((b.data, d));
            }
        }
        best
    }
}

/// Punkty wspólne dwóch odcinków: przecięcie albo końce leżące na drugim odcinku.
pub fn crossings(a: &Seg, b: &Seg) -> Vec<P> {
    let mut out: Vec<P> = Vec::new();
    let mut add = |p: P| {
        if !out.iter().any(|q| dist(*q, p) <= SNAP) {
            out.push(p);
        }
    };
    for (p, s) in [(a.0, b), (a.1, b), (b.0, a), (b.1, a)] {
        if dist(project(p, s).0, p) <= SNAP {
            add(p);
        }
    }
    if out.is_empty() {
        let line = |s: &Seg| {
            geo::Line::new(
                geo::Coord {
                    x: s.0[0],
                    y: s.0[1],
                },
                geo::Coord {
                    x: s.1[0],
                    y: s.1[1],
                },
            )
        };
        if let Some(LineIntersection::SinglePoint {
            intersection: c, ..
        }) = line_intersection(line(a), line(b))
        {
            out.push([c.x, c.y]);
        }
    }
    out
}

/// Węzły: punkty w odległości do [`SNAP`] mają jeden numer i współrzędne pierwszego z nich.
#[derive(Default)]
pub struct Nodes {
    pub at: Vec<P>,
    cells: HashMap<(i64, i64), Vec<usize>>,
}

impl Nodes {
    fn cell(p: P) -> (i64, i64) {
        ((p[0] / SNAP).floor() as i64, (p[1] / SNAP).floor() as i64)
    }
    pub fn find(&self, p: P) -> Option<usize> {
        let (i, j) = Self::cell(p);
        (-1..=1)
            .flat_map(|a| (-1..=1).map(move |b| (i + a, j + b)))
            .filter_map(|c| self.cells.get(&c))
            .flatten()
            .copied()
            .find(|&n| dist(self.at[n], p) <= SNAP)
    }
    pub fn id(&mut self, p: P) -> usize {
        if let Some(n) = self.find(p) {
            return n;
        }
        self.at.push(p);
        let n = self.at.len() - 1;
        self.cells.entry(Self::cell(p)).or_default().push(n);
        n
    }
}

/// Rozcina odcinki we wszystkich przecięciach. Krawędzie bez powtórzeń.
pub fn node(segs: &[Seg], stop: &dyn Fn() -> bool) -> Result<(Nodes, Vec<[usize; 2]>), String> {
    let index = Index::new(segs);
    let mut cuts: Vec<Vec<P>> = segs.iter().map(|s| vec![s.0, s.1]).collect();
    for i in 0..segs.len() {
        if i % 1024 == 0 && stop() {
            return Err(crate::CANCELLED.into());
        }
        for j in index.near(segs[i].0, segs[i].1, SNAP) {
            if j > i {
                for p in crossings(&segs[i], &segs[j]) {
                    cuts[i].push(p);
                    cuts[j].push(p);
                }
            }
        }
    }
    let mut nodes = Nodes::default();
    // Najpierw wierzchołki z danych: to ich współrzędne mają zostać w wyniku.
    for s in segs {
        nodes.id(s.0);
        nodes.id(s.1);
    }
    let mut edges = std::collections::BTreeSet::new();
    for (s, cut) in segs.iter().zip(cuts) {
        let mut on: Vec<(f64, usize)> = cut
            .into_iter()
            .map(|p| (project(p, s).1, nodes.id(p)))
            .collect();
        on.sort_by(|a, b| a.0.total_cmp(&b.0));
        for w in on.windows(2) {
            if w[0].1 != w[1].1 {
                edges.insert([w[0].1.min(w[1].1), w[0].1.max(w[1].1)]);
            }
        }
    }
    Ok((nodes, edges.into_iter().collect()))
}

pub fn signed_area(r: &[P]) -> f64 {
    let Some(o) = r.first() else { return 0.0 };
    let mut s = 0.0;
    for i in 0..r.len() {
        let (a, b) = (r[i], r[(i + 1) % r.len()]);
        s += (a[0] - o[0]) * (b[1] - o[1]) - (b[0] - o[0]) * (a[1] - o[1]);
    }
    s / 2.0
}

/// Czy punkt leży w pierścieniu (na granicy wynik jest dowolny).
pub fn inside(p: P, r: &[P]) -> bool {
    let mut c = false;
    for i in 0..r.len() {
        let (a, b) = (r[i], r[(i + 1) % r.len()]);
        if (a[1] > p[1]) != (b[1] > p[1])
            && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]
        {
            c = !c;
        }
    }
    c
}

/// Wielobok: pierścień zewnętrzny i otwory, bez powtórzonego ostatniego punktu.
#[derive(Debug)]
pub struct Face {
    pub shell: Vec<P>,
    pub holes: Vec<Vec<P>>,
}

/// Obchodzi ściany grafu. Zwraca pierścienie (numery węzłów) i numer ściany dla każdej półkrawędzi.
fn trace(at: &[P], edges: &[[usize; 2]]) -> (Vec<Vec<usize>>, Vec<usize>) {
    let half = |h: usize| {
        let e = edges[h / 2];
        if h.is_multiple_of(2) {
            (e[0], e[1])
        } else {
            (e[1], e[0])
        }
    };
    let mut out: Vec<Vec<usize>> = vec![Vec::new(); at.len()];
    for h in 0..edges.len() * 2 {
        out[half(h).0].push(h);
    }
    let mut place = vec![0; edges.len() * 2];
    for list in &mut out {
        let angle = |h: &usize| {
            let (a, b) = half(*h);
            (at[b][1] - at[a][1]).atan2(at[b][0] - at[a][0])
        };
        list.sort_by(|a, b| angle(a).total_cmp(&angle(b)));
        for (i, h) in list.iter().enumerate() {
            place[*h] = i;
        }
    }
    // Następna: pierwsza zgodnie z ruchem wskazówek od krawędzi powrotnej, więc ściana jest po lewej.
    let next = |h: usize| {
        let back = h ^ 1;
        let list = &out[half(back).0];
        list[(place[back] + list.len() - 1) % list.len()]
    };
    let mut face = vec![usize::MAX; edges.len() * 2];
    let mut rings = Vec::new();
    for start in 0..edges.len() * 2 {
        if face[start] != usize::MAX {
            continue;
        }
        let (mut h, mut ring) = (start, Vec::new());
        while face[h] == usize::MAX {
            face[h] = rings.len();
            ring.push(half(h).0);
            h = next(h);
        }
        rings.push(ring);
    }
    (rings, face)
}

/// Dzieli pierścień w powtórzonych węzłach na pierścienie proste.
fn simple(ring: &[usize]) -> Vec<Vec<usize>> {
    let (mut out, mut path): (Vec<Vec<usize>>, Vec<usize>) = Default::default();
    let mut seen: HashMap<usize, usize> = HashMap::new();
    for &n in ring {
        if let Some(&k) = seen.get(&n) {
            let part = path.split_off(k);
            for m in &part {
                seen.remove(m);
            }
            out.push(part);
        }
        seen.insert(n, path.len());
        path.push(n);
    }
    out.push(path);
    out.retain(|r| r.len() > 2);
    out
}

/// Zamyka odcinki w wieloboki. Drugi wynik: ile krawędzi niczego nie zamyka.
pub fn polygonize(segs: &[Seg], stop: &dyn Fn() -> bool) -> Result<(Vec<Face>, usize), String> {
    let (nodes, mut edges) = node(segs, stop)?;
    let at = &nodes.at;
    let all = edges.len();
    // Ślepe końce odpadają, dopóki jakieś są.
    let mut degree = vec![0usize; at.len()];
    let mut touching: Vec<Vec<usize>> = vec![Vec::new(); at.len()];
    for (i, e) in edges.iter().enumerate() {
        for n in e {
            degree[*n] += 1;
            touching[*n].push(i);
        }
    }
    let mut gone = vec![false; edges.len()];
    let mut ends: Vec<usize> = (0..at.len()).filter(|n| degree[*n] == 1).collect();
    while let Some(n) = ends.pop() {
        for &i in &touching[n] {
            if !gone[i] {
                gone[i] = true;
                for m in edges[i] {
                    degree[m] -= 1;
                    if degree[m] == 1 {
                        ends.push(m);
                    }
                }
            }
        }
    }
    let mut i = 0;
    edges.retain(|_| {
        i += 1;
        !gone[i - 1]
    });
    // Krawędź z tą samą ścianą po obu stronach (mostek) też niczego nie zamyka.
    let (mut rings, face) = trace(at, &edges);
    if (0..edges.len()).any(|e| face[2 * e] == face[2 * e + 1]) {
        let mut e = 0;
        edges.retain(|_| {
            e += 1;
            face[2 * e - 2] != face[2 * e - 1]
        });
        rings = trace(at, &edges).0;
    }
    let (mut faces, mut holes): (Vec<Face>, Vec<Vec<P>>) = Default::default();
    for r in rings.iter().flat_map(|r| simple(r)) {
        let shell: Vec<P> = r.iter().map(|n| at[*n]).collect();
        let a = signed_area(&shell);
        if a > 0.0 {
            faces.push(Face {
                shell,
                holes: Vec::new(),
            });
        } else if a < 0.0 {
            holes.push(shell);
        }
    }
    let areas: Vec<f64> = faces.iter().map(|f| signed_area(&f.shell)).collect();
    let boxes = RTree::bulk_load(
        faces
            .iter()
            .enumerate()
            .map(|(i, f)| {
                let (mut lo, mut hi) = (f.shell[0], f.shell[0]);
                for p in &f.shell {
                    lo = [lo[0].min(p[0]), lo[1].min(p[1])];
                    hi = [hi[0].max(p[0]), hi[1].max(p[1])];
                }
                GeomWithData::new(Rectangle::from_corners(lo, hi), i)
            })
            .collect(),
    );
    for h in holes {
        // Środek krawędzi: wierzchołek może leżeć na granicy większego wieloboku.
        let p = [(h[0][0] + h[1][0]) / 2.0, (h[0][1] + h[1][1]) / 2.0];
        let size = -signed_area(&h);
        let owner = boxes
            .locate_in_envelope_intersecting(AABB::from_point(p))
            .map(|b| b.data)
            .filter(|&i| areas[i] > size * (1.0 + 1e-9) && inside(p, &faces[i].shell))
            .min_by(|a, b| areas[*a].total_cmp(&areas[*b]));
        if let Some(i) = owner {
            faces[i].holes.push(h);
        }
    }
    let kept = edges.len();
    Ok((faces, all - kept))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ring(p: &[P]) -> Vec<Seg> {
        (0..p.len()).map(|i| (p[i], p[(i + 1) % p.len()])).collect()
    }
    fn square(x: f64, y: f64, a: f64) -> Vec<Seg> {
        ring(&[[x, y], [x + a, y], [x + a, y + a], [x, y + a]])
    }
    fn areas(segs: &[Seg]) -> (Vec<f64>, usize) {
        let (f, lost) = polygonize(segs, &|| false).unwrap();
        let mut a: Vec<f64> = f
            .iter()
            .map(|f| {
                let v = signed_area(&f.shell) + f.holes.iter().map(|h| signed_area(h)).sum::<f64>();
                (v * 1e6).round() / 1e6
            })
            .collect();
        a.sort_by(f64::total_cmp);
        (a, lost)
    }

    #[test]
    fn faces_holes_and_loose_ends() {
        // Linia dzieli kwadrat na pół i wystaje po obu stronach.
        let mut s = square(0.0, 0.0, 10.0);
        s.push(([-5.0, 5.0], [15.0, 5.0]));
        assert_eq!(areas(&s), (vec![50.0, 50.0], 2));
        // Kwadrat w kwadracie to otwór i osobny wielobok, z mostkiem i bez.
        let mut s = square(0.0, 0.0, 10.0);
        s.extend(square(4.0, 4.0, 2.0));
        assert_eq!(areas(&s), (vec![4.0, 96.0], 0));
        s.push(([0.0, 5.0], [4.0, 5.0]));
        assert_eq!(areas(&s), (vec![4.0, 96.0], 1));
        // Otwór dotyka granicy wierzchołkiem.
        let mut s = square(0.0, 0.0, 10.0);
        s.extend(ring(&[[0.0, 5.0], [3.0, 3.0], [3.0, 7.0]]));
        assert_eq!(areas(&s), (vec![6.0, 94.0], 0));
        // Dwa kwadraty stykające się rogiem i dwa o wspólnym boku.
        let mut s = square(0.0, 0.0, 1.0);
        s.extend(square(1.0, 1.0, 1.0));
        s.extend(square(1.0, 0.0, 1.0));
        assert_eq!(areas(&s), (vec![1.0, 1.0, 1.0], 0));
        // Bok wspólny tylko na części długości.
        let mut s = square(0.0, 0.0, 4.0);
        s.extend(square(4.0, 1.0, 1.0));
        assert_eq!(areas(&s), (vec![1.0, 16.0], 0));
    }

    #[test]
    fn large_coordinates_keep_original_vertices() {
        let (x, y) = (7_500_000.123, 5_800_000.456);
        let mut s = square(x, y, 100.0);
        s.push(([x - 1.0, y + 33.3], [x + 101.0, y + 71.7]));
        let (f, _) = polygonize(&s, &|| false).unwrap();
        assert_eq!(f.len(), 2);
        let all: Vec<P> = f.iter().flat_map(|f| f.shell.clone()).collect();
        assert!(s[..4].iter().all(|e| all.contains(&e.0)));
        let sum: f64 = f.iter().map(|f| signed_area(&f.shell)).sum();
        assert!((sum - 10_000.0).abs() < 1e-4, "{sum}");
    }
}
