//! Wysokości i bryły: rzutowanie na powierzchnię, TIN z liniami nieciągłości, bryły z obrysów, pomiary
//! przestrzenne i objętości.

use geo::Contains;
use rstar::primitives::{GeomWithData, Rectangle};
use rstar::{RTree, AABB};
use spade::handles::FixedVertexHandle;
use spade::{
    ConstrainedDelaunayTriangulation, FloatTriangulation, HasPosition, Point2, Triangulation,
};
use terrio::ops::vector_filter::explode;
use terrio::vector::{Coord, Ring};
use terrio::{FieldType, FieldValue, Geometry, Layer};

use crate::graph::dist;
use crate::shape::{
    append, at, blank, bounds, columns, dim, gather, paths, push, remap, round, to_geo, values,
};
use crate::{join, Run, CANCELLED};

type T = [f64; 3];

fn xyz(c: &Coord) -> Option<T> {
    Some([c.x, c.y, c.z?])
}

fn cross(a: T, b: T, c: T) -> T {
    let (u, v) = (
        [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
        [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
    );
    [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
    ]
}

/// Trójkąty ściany: wachlarz dla trzech wierzchołków, inaczej podział wieloboku rzutowanego w poziomie.
/// Ściany pionowe nie mają powierzchni w rzucie, więc ich tu nie ma.
fn triangles(exterior: &Ring, interiors: &[Ring]) -> Vec<[T; 3]> {
    use geo::TriangulateEarcut;
    let open = |r: &Ring| -> Option<Vec<T>> {
        let mut v = r.0.iter().map(xyz).collect::<Option<Vec<T>>>()?;
        if v.len() > 1 && v.first() == v.last() {
            v.pop();
        }
        Some(v)
    };
    let Some(shell) = open(exterior).filter(|v| v.len() > 2) else {
        return Vec::new();
    };
    if shell.len() == 3 && interiors.is_empty() {
        return vec![[shell[0], shell[1], shell[2]]];
    }
    let o = shell[0];
    let mut back = std::collections::HashMap::new();
    let mut line = |v: &[T]| {
        geo::LineString::new(
            v.iter()
                .map(|p| {
                    let c = geo::Coord {
                        x: p[0] - o[0],
                        y: p[1] - o[1],
                    };
                    back.entry((c.x.to_bits(), c.y.to_bits())).or_insert(*p);
                    c
                })
                .collect(),
        )
    };
    let outer = line(&shell);
    let holes = interiors
        .iter()
        .filter_map(open)
        .map(|h| line(&h))
        .collect();
    geo::Polygon::new(outer, holes)
        .earcut_triangles_iter()
        .filter_map(|t| {
            let p = t
                .to_array()
                .map(|c| back.get(&(c.x.to_bits(), c.y.to_bits())).copied());
            Some([p[0]?, p[1]?, p[2]?])
        })
        .collect()
}

/// Powierzchnia z wieloboków z wysokościami: teren TIN, dachy, bryły.
struct Surface {
    faces: Vec<[T; 3]>,
    index: RTree<GeomWithData<Rectangle<[f64; 2]>, usize>>,
}

impl Surface {
    fn new(l: &Layer) -> Result<Self, String> {
        let faces: Vec<[T; 3]> = l
            .features
            .iter()
            .filter_map(|f| f.geometry.as_ref())
            .flat_map(explode)
            .flat_map(|p| match p {
                Geometry::Polygon {
                    exterior,
                    interiors,
                } => triangles(&exterior, &interiors),
                _ => Vec::new(),
            })
            .filter(|t| cross(t[0], t[1], t[2])[2].abs() > 1e-9)
            .collect();
        if faces.is_empty() {
            return Err(format!(
                "Warstwa {} nie ma powierzchni z wysokościami.",
                l.name
            ));
        }
        let index = RTree::bulk_load(
            faces
                .iter()
                .enumerate()
                .map(|(i, t)| {
                    let lo = [0, 1].map(|k| t[0][k].min(t[1][k]).min(t[2][k]));
                    let hi = [0, 1].map(|k| t[0][k].max(t[1][k]).max(t[2][k]));
                    GeomWithData::new(Rectangle::from_corners(lo, hi), i)
                })
                .collect(),
        );
        Ok(Surface { faces, index })
    }

    fn near(&self, a: [f64; 2], b: [f64; 2]) -> impl Iterator<Item = &[T; 3]> {
        let lo = [a[0].min(b[0]), a[1].min(b[1])];
        let hi = [a[0].max(b[0]), a[1].max(b[1])];
        self.index
            .locate_in_envelope_intersecting(AABB::from_corners(lo, hi))
            .map(|x| &self.faces[x.data])
    }

    /// Najwyższa powierzchnia nad punktem.
    fn height(&self, p: [f64; 2]) -> Option<f64> {
        self.near(p, p)
            .filter_map(|t| {
                let n = cross(t[0], t[1], t[2]);
                let side = |a: T, b: T| {
                    ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) * n[2].signum()
                        / dist([a[0], a[1]], [b[0], b[1]]).max(1e-12)
                };
                let inside = side(t[0], t[1]) > -1e-6
                    && side(t[1], t[2]) > -1e-6
                    && side(t[2], t[0]) > -1e-6;
                inside.then(|| t[0][2] - (n[0] * (p[0] - t[0][0]) + n[1] * (p[1] - t[0][1])) / n[2])
            })
            .max_by(f64::total_cmp)
    }

    /// Miejsca (0–1), w których odcinek przechodzi nad krawędziami powierzchni.
    fn breaks(&self, a: [f64; 2], b: [f64; 2]) -> Vec<f64> {
        let mut out = Vec::new();
        let d = [b[0] - a[0], b[1] - a[1]];
        for t in self.near(a, b) {
            for k in 0..3 {
                let (p, q) = (t[k], t[(k + 1) % 3]);
                let e = [q[0] - p[0], q[1] - p[1]];
                let det = d[0] * e[1] - d[1] * e[0];
                if det.abs() < 1e-12 {
                    continue;
                }
                let w = [p[0] - a[0], p[1] - a[1]];
                let s = (w[0] * e[1] - w[1] * e[0]) / det;
                let u = (w[0] * d[1] - w[1] * d[0]) / det;
                if s > 1e-9 && s < 1.0 - 1e-9 && (-1e-9..=1.0 + 1e-9).contains(&u) {
                    out.push(s);
                }
            }
        }
        out
    }
}

fn coords(l: &Layer) -> usize {
    l.features
        .iter()
        .filter_map(|f| f.geometry.as_ref())
        .map(|g| g.all_coords().len())
        .sum()
}

/// Wstawia wierzchołki: co `step` metrów i w miejscach z `extra`.
fn dense(
    l: Layer,
    step: f64,
    extra: &dyn Fn([f64; 2], [f64; 2]) -> Vec<f64>,
) -> Result<Layer, String> {
    crate::each(l, |g| {
        Ok(remap(g, &|c, _| {
            let mut out: Vec<Coord> = Vec::new();
            for w in c.windows(2) {
                let (a, b) = (at(&w[0]), at(&w[1]));
                let mut t = extra(a, b);
                if step > 0.0 {
                    let n = (dist(a, b) / step - 1e-9).ceil().max(1.0) as usize;
                    t.extend((1..n).map(|i| i as f64 / n as f64));
                }
                t.sort_by(f64::total_cmp);
                let short = 1e-4 / dist(a, b).max(1e-9);
                t.dedup_by(|x, y| *x - *y < short);
                out.push(w[0].clone());
                out.extend(
                    t.into_iter()
                        .map(|t| Coord::xy(a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))),
                );
            }
            out.extend(c.last().cloned());
            out
        }))
    })
}

/// Ustawia wysokości wierzchołków w kolejności [`Geometry::all_coords`]. `None`: brak wartości.
fn lift(l: Layer, z: &[Option<f64>]) -> Result<Layer, String> {
    let k = std::cell::Cell::new(0);
    crate::each(l, |g| {
        Ok(remap(g, &|c, ring| {
            // Domknięty pierścień powtarza pierwszy wierzchołek, którego biblioteka nie trzyma.
            let start = k.get();
            let n = c.len() - usize::from(ring);
            k.set(start + n);
            c.into_iter()
                .enumerate()
                .map(|(i, mut c)| {
                    c.z = z[start + if ring && i == n { 0 } else { i }];
                    c
                })
                .collect()
        }))
    })
}

/// Ciągi wierzchołków bez powtórzonego końca pierścieni, żeby kolejność zgadzała się z [`lift`].
fn opened(l: &mut Layer) {
    for f in &mut l.features {
        let Some(g) = &mut f.geometry else { continue };
        let fix = |r: &mut Ring| {
            if r.0.len() > 1 && r.0.first() == r.0.last() {
                r.0.pop();
            }
        };
        match g {
            Geometry::Polygon {
                exterior,
                interiors,
            } => {
                fix(exterior);
                interiors.iter_mut().for_each(fix);
            }
            Geometry::MultiPolygon(v) => v.iter_mut().for_each(|(e, i)| {
                fix(e);
                i.iter_mut().for_each(fix);
            }),
            _ => {}
        }
    }
}

pub fn assign(r: &mut Run) -> Result<Layer, String> {
    let mut l = r.layer("warstwa")?;
    let (from, add, step) = (
        r.text("skad").to_string(),
        r.number("dodaj"),
        r.number("odstep"),
    );
    if step > 0.0 {
        let long: f64 = l
            .features
            .iter()
            .filter_map(|f| f.geometry.as_ref())
            .map(|g| crate::shape::measure(g).1)
            .sum();
        crate::make::limit(long / step / 10.0)?;
    }
    let points = |l: &Layer| -> Vec<[f64; 2]> {
        l.features
            .iter()
            .filter_map(|f| f.geometry.as_ref())
            .flat_map(|g| g.all_coords().into_iter().map(at).collect::<Vec<_>>())
            .collect()
    };
    let mut z: Vec<Option<f64>> = match from.as_str() {
        "warstwa" => {
            let s = Surface::new(&r.layer("powierzchnia")?)?;
            l = dense(l, step, &|a, b| s.breaks(a, b))?;
            opened(&mut l);
            points(&l).into_iter().map(|p| s.height(p)).collect()
        }
        "raster" => {
            if step > 0.0 {
                l = dense(l, step, &|_, _| Vec::new())?;
            }
            opened(&mut l);
            let p = points(&l);
            let epsg = r.epsg;
            r.raster("raster")?
                .values_with(1, &p, epsg, true)?
                .into_iter()
                .map(|v| Some(v).filter(|v| v.is_finite()))
                .collect()
        }
        "pole" => {
            opened(&mut l);
            let by = join::numbers(&l, r.field(&l, "pole")?);
            l.features
                .iter()
                .zip(by)
                .flat_map(|(f, v)| vec![v; f.geometry.as_ref().map_or(0, |g| g.all_coords().len())])
                .collect()
        }
        "obecna" => {
            opened(&mut l);
            l.features
                .iter()
                .filter_map(|f| f.geometry.as_ref())
                .flat_map(|g| g.all_coords().into_iter().map(|c| c.z).collect::<Vec<_>>())
                .collect()
        }
        "brak" => {
            opened(&mut l);
            vec![None; coords(&l)]
        }
        _ => {
            opened(&mut l);
            vec![Some(r.number("wysokosc")); coords(&l)]
        }
    };
    let none = z.iter().filter(|v| v.is_none()).count();
    if none > 0 && from != "brak" {
        r.note(format!("Wierzchołki bez wysokości: {none} z {}", z.len()));
    }
    z.iter_mut().flatten().for_each(|v| *v += add);
    if from != "brak" && none == z.len() {
        return Err(
            "Żaden wierzchołek nie dostał wysokości. Sprawdź, czy dane leżą w tym samym miejscu."
                .into(),
        );
    }
    // W jednym obiekcie wysokość mają wszystkie wierzchołki albo żaden: formaty nie znają mieszanych.
    let mut k = 0;
    let mut mixed = 0;
    for g in l.features.iter().filter_map(|f| f.geometry.as_ref()) {
        let n = g.all_coords().len();
        let part = &mut z[k..k + n];
        k += n;
        if part.iter().any(Option::is_some) && part.iter().any(Option::is_none) {
            mixed += 1;
            fill(part);
        }
    }
    if mixed > 0 {
        r.note(format!(
            "Obiekty, w których brakujące wysokości wzięto z sąsiednich wierzchołków: {mixed}"
        ));
    }
    lift(l, &z)
}

/// Brakujące wysokości z najbliższego wierzchołka z wysokością.
fn fill(z: &mut [Option<f64>]) {
    let mut last = None;
    for v in z.iter_mut() {
        *v = v.or(last);
        last = *v;
    }
    let mut next = None;
    for v in z.iter_mut().rev() {
        *v = v.or(next);
        next = *v;
    }
}

#[derive(Clone, Copy)]
struct Spot {
    p: Point2<f64>,
    z: f64,
}
impl HasPosition for Spot {
    type Scalar = f64;
    fn position(&self) -> Point2<f64> {
        self.p
    }
}

/// Powierzchnia z samych punktów pomiaru: daje wysokości liniom, które ich nie mają.
struct Ground<'a> {
    tin: &'a ConstrainedDelaunayTriangulation<Spot>,
    points: RTree<GeomWithData<[f64; 2], f64>>,
}

impl<'a> Ground<'a> {
    fn new(tin: &'a ConstrainedDelaunayTriangulation<Spot>) -> Self {
        let points = tin
            .vertices()
            .map(|v| GeomWithData::new([v.data().p.x, v.data().p.y], v.data().z))
            .collect();
        Ground {
            tin,
            points: RTree::bulk_load(points),
        }
    }

    /// Wysokość na trójkącie pod punktem, a poza siatką z najbliższego punktu.
    fn at(&self, x: f64, y: f64) -> Option<f64> {
        self.tin
            .barycentric()
            .interpolate(|v| v.data().z, Point2::new(x, y))
            .or_else(|| self.points.nearest_neighbor([x, y]).map(|p| p.data))
    }

    /// Linia z wysokością w każdym wierzchołku i liczba uzupełnionych. Między wierzchołkami z wysokością jest liczona
    /// wzdłuż linii, a linia bez żadnej kładzie się na punktach.
    fn fit(&self, path: &[Coord]) -> (Vec<Option<T>>, usize) {
        let known: Vec<Option<f64>> = path.iter().map(|c| c.z.filter(|z| z.is_finite())).collect();
        let mut way = vec![0.0];
        for w in path.windows(2) {
            way.push(way[way.len() - 1] + (w[1].x - w[0].x).hypot(w[1].y - w[0].y));
        }
        let some = known.iter().any(Option::is_some);
        let mut added = 0;
        let out = (0..path.len())
            .map(|i| {
                let z = known[i].or_else(|| {
                    let z = if some {
                        let a = (0..i).rev().find_map(|k| Some((way[k], known[k]?)));
                        let b = (i + 1..path.len()).find_map(|k| Some((way[k], known[k]?)));
                        match (a, b) {
                            (Some(a), Some(b)) if b.0 > a.0 => {
                                Some(a.1 + (b.1 - a.1) * (way[i] - a.0) / (b.0 - a.0))
                            }
                            (a, b) => a.or(b).map(|p| p.1),
                        }
                    } else {
                        self.at(path[i].x, path[i].y)
                    };
                    added += usize::from(z.is_some());
                    z
                })?;
                Some([path[i].x, path[i].y, z])
            })
            .collect();
        (out, added)
    }
}

/// TIN z punktów i (opcjonalnie) linii nieciągłości: krawędzie trójkątów idą po liniach, a żaden ich nie przecina.
pub fn tin(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let has = |r: &Run, k: &str| r.layers.iter().any(|(p, _)| p == k);
    let lines = has(r, "linie").then(|| r.layer("linie")).transpose()?;
    let area = has(r, "obszar").then(|| r.valid("obszar")).transpose()?;
    let field = if r.text("pole").is_empty() {
        None
    } else {
        Some(join::numbers(&l, r.field(&l, "pole")?))
    };
    let longest = r.number("najdluzszy");
    let mut t = ConstrainedDelaunayTriangulation::<Spot>::new();
    let bad = |_| "Współrzędne punktów są niepoprawne.".to_string();
    let mut lost = 0;
    for (i, f) in l.features.iter().enumerate() {
        if i % 4096 == 0 && (r.stop)() {
            return Err(CANCELLED.into());
        }
        for c in f.geometry.iter().flat_map(|g| g.all_coords()) {
            let z = match &field {
                Some(v) => v[i],
                None => c.z,
            };
            match z.filter(|z| z.is_finite()) {
                Some(z) => {
                    let p = Point2::new(c.x, c.y);
                    t.insert(Spot { p, z }).map_err(bad)?;
                }
                None => lost += 1,
            }
        }
    }
    // Najpierw wysokości wszystkich linii, z samych punktów: wstawiona linia nie może wpływać na następną.
    let mut breaks: Vec<Vec<T>> = Vec::new();
    let mut taken = 0;
    if let Some(l) = &lines {
        let ground = Ground::new(&t);
        for path in l
            .features
            .iter()
            .filter_map(|f| f.geometry.as_ref())
            .flat_map(paths)
        {
            let (path, n) = ground.fit(&path);
            taken += n;
            lost += path.iter().filter(|p| p.is_none()).count();
            breaks.extend(
                path.split(Option::is_none)
                    .map(|p| p.iter().flatten().copied().collect()),
            );
        }
    }
    let mut crossed = 0;
    for path in &breaks {
        let mut before: Option<(FixedVertexHandle, T)> = None;
        for c in path {
            let p = Point2::new(c[0], c[1]);
            let v = t.insert(Spot { p, z: c[2] }).map_err(bad)?;
            if let Some((a, from)) = before.filter(|(a, _)| *a != v) {
                if t.can_add_constraint(a, v) {
                    t.add_constraint(a, v);
                } else {
                    // Obie linie zostają krawędziami, a w miejscu przecięcia powstaje wierzchołek.
                    crossed += 1;
                    let len = (c[0] - from[0]).hypot(c[1] - from[1]);
                    t.add_constraint_and_split(a, v, |p| {
                        let k = (p.x - from[0]).hypot(p.y - from[1]) / len;
                        Spot {
                            p,
                            z: from[2] + (c[2] - from[2]) * k.clamp(0.0, 1.0),
                        }
                    });
                }
            }
            before = Some((v, *c));
        }
    }
    if lost > 0 {
        r.note(format!("Wierzchołki bez wysokości, pominięte: {lost}"));
    }
    if taken > 0 {
        r.note(format!(
            "Wierzchołki linii nieciągłości, którym wysokość policzono z sąsiednich punktów: {taken}"
        ));
    }
    if crossed > 0 {
        r.note(format!(
            "Odcinki linii nieciągłości przecinające inne linie, podzielone w miejscu przecięcia: {crossed}"
        ));
    }
    if t.num_inner_faces() == 0 {
        return Err(
            "Potrzebne są co najmniej trzy punkty z wysokością, które nie leżą na jednej prostej."
                .into(),
        );
    }
    let area: Vec<geo::Geometry> = area
        .iter()
        .flat_map(|l| &l.features)
        .filter_map(|f| f.geometry.as_ref())
        .map(to_geo)
        .collect();
    let mut out = blank(&l);
    columns(
        &mut out,
        &[
            ("nr", FieldType::Integer),
            ("spadek_proc", FieldType::Float),
        ],
    );
    for f in t.inner_faces() {
        let v = f.vertices().map(|v| {
            let s = v.data();
            [s.p.x, s.p.y, s.z]
        });
        let c = [0, 1].map(|k| (v[0][k] + v[1][k] + v[2][k]) / 3.0);
        let middle = geo::Point::new(c[0], c[1]);
        if !area.is_empty() && !area.iter().any(|a| a.contains(&middle)) {
            continue;
        }
        let side = |a: T, b: T| (a[0] - b[0]).hypot(a[1] - b[1]);
        if longest > 0.0 && side(v[0], v[1]).max(side(v[1], v[2])).max(side(v[2], v[0])) > longest {
            continue;
        }
        let n = cross(v[0], v[1], v[2]);
        let slope = n[0].hypot(n[1]) / n[2].abs().max(1e-12) * 100.0;
        let mut ring: Vec<Coord> = v.iter().map(|p| Coord::xyz(p[0], p[1], p[2])).collect();
        ring.push(ring[0].clone());
        let id = out.features.len() as i64 + 1;
        push(
            &mut out,
            Some(Geometry::Polygon {
                exterior: Ring(ring),
                interiors: Vec::new(),
            }),
            vec![FieldValue::Integer(id), FieldValue::Float(round(slope))],
        );
    }
    Ok(out)
}

/// Bryły z obrysów: podłoga, dach i ściany.
pub fn extrude(r: &mut Run) -> Result<Layer, String> {
    let mut l = r.valid("warstwa")?;
    opened(&mut l);
    let heights = if r.text("pole").is_empty() {
        vec![Some(r.number("wysokosc")); l.features.len()]
    } else {
        join::numbers(&l, r.field(&l, "pole")?)
    };
    let from = r.text("podstawa").to_string();
    let bases: Vec<Option<f64>> = match from.as_str() {
        "raster" => {
            let epsg = r.epsg;
            let mut out = Vec::new();
            for f in &l.features {
                let p: Vec<[f64; 2]> = f
                    .geometry
                    .iter()
                    .flat_map(|g| g.all_coords())
                    .map(at)
                    .collect();
                let v = r.raster("raster")?.values_with(1, &p, epsg, true)?;
                // Najniższy narożnik: bryła nie wisi nad terenem na stoku.
                out.push(
                    v.into_iter()
                        .filter(|v| v.is_finite())
                        .min_by(f64::total_cmp),
                );
            }
            out
        }
        "pole" => join::numbers(&l, r.field(&l, "pole_podstawy")?),
        "geometria" => l
            .features
            .iter()
            .map(|f| {
                f.geometry
                    .iter()
                    .flat_map(|g| g.all_coords())
                    .filter_map(|c| c.z)
                    .min_by(f64::total_cmp)
            })
            .collect(),
        _ => vec![Some(r.number("poziom")); l.features.len()],
    };
    let mut out = crate::shape::like(&l);
    columns(
        &mut out,
        &[("h_dolu", FieldType::Float), ("h_gory", FieldType::Float)],
    );
    let mut lost = 0;
    for ((f, h), base) in l.features.iter().zip(heights).zip(bases) {
        let (Some(g), Some(h), Some(base)) = (&f.geometry, h, base) else {
            lost += 1;
            continue;
        };
        if h == 0.0 {
            lost += 1;
            continue;
        }
        let (low, high) = (base.min(base + h), base.max(base + h));
        let mut faces = Vec::new();
        for p in explode(g) {
            let Geometry::Polygon {
                exterior,
                interiors,
            } = p
            else {
                continue;
            };
            let level = |r: &Ring, z: f64, turn: bool| {
                let mut v: Vec<Coord> = r.0.iter().map(|c| Coord::xyz(c.x, c.y, z)).collect();
                if turn {
                    v.reverse();
                }
                v.extend(v.first().cloned());
                Ring(v)
            };
            for (z, turn) in [(low, true), (high, false)] {
                faces.push(Geometry::Polygon {
                    exterior: level(&exterior, z, turn),
                    interiors: interiors.iter().map(|i| level(i, z, turn)).collect(),
                });
            }
            for r in std::iter::once(&exterior).chain(&interiors) {
                for i in 0..r.0.len() {
                    let (a, b) = (&r.0[i], &r.0[(i + 1) % r.0.len()]);
                    let p = |c: &Coord, z| Coord::xyz(c.x, c.y, z);
                    faces.push(Geometry::Polygon {
                        exterior: Ring(vec![
                            p(a, low),
                            p(b, low),
                            p(b, high),
                            p(a, high),
                            p(a, low),
                        ]),
                        interiors: Vec::new(),
                    });
                }
            }
        }
        let mut v = values(&l, f);
        v.extend([
            FieldValue::Float(round(low)),
            FieldValue::Float(round(high)),
        ]);
        push(&mut out, gather(faces), v);
    }
    if lost > 0 {
        r.note(format!(
            "Obiekty bez wysokości albo podstawy, pominięte: {lost}"
        ));
    }
    Ok(out)
}

/// Długość i powierzchnia w przestrzeni, najniższa i najwyższa wysokość.
pub fn measures(r: &mut Run) -> Result<Layer, String> {
    let mut l = r.layer("warstwa")?;
    let mut cols: [Vec<FieldValue>; 5] = Default::default();
    let mut flat = 0;
    for f in &l.features {
        let g = f.geometry.as_ref();
        let z: Vec<f64> = g
            .iter()
            .flat_map(|g| g.all_coords())
            .filter_map(|c| c.z)
            .filter(|z| z.is_finite())
            .collect();
        flat += usize::from(z.is_empty());
        let some = |v: Option<f64>| {
            v.filter(|v| v.is_finite())
                .map_or(FieldValue::Null, |v| FieldValue::Float(round(v)))
        };
        let lines = |c: &Vec<Coord>| -> f64 {
            c.windows(2)
                .map(|w| {
                    let dz = w[1].z.unwrap_or(0.0) - w[0].z.unwrap_or(0.0);
                    dist(at(&w[0]), at(&w[1])).hypot(dz)
                })
                .sum()
        };
        let have = !z.is_empty();
        let d = g.and_then(dim);
        let length = g
            .filter(|_| have && d == Some(1))
            .map(|g| paths(g).iter().map(lines).sum());
        // Pole ściany z wektora normalnego (Newell), więc działa dla każdego położenia, także pionowego.
        let area = g.filter(|_| have && d == Some(2)).map(|g| {
            explode(g)
                .iter()
                .map(|p| match p {
                    Geometry::Polygon {
                        exterior,
                        interiors,
                    } => newell(exterior) - interiors.iter().map(newell).sum::<f64>(),
                    _ => 0.0,
                })
                .sum()
        });
        let (lo, hi) = (
            z.iter().copied().min_by(f64::total_cmp),
            z.iter().copied().max_by(f64::total_cmp),
        );
        let drop = lo.zip(hi).map(|(a, b)| b - a);
        for (c, v) in cols.iter_mut().zip([length, area, lo, hi, drop]) {
            c.push(some(v));
        }
    }
    if flat == l.features.len() {
        return Err(
            "Warstwa nie ma wysokości. Nadaj je narzędziem „Wysokości wierzchołków”.".into(),
        );
    }
    if flat > 0 {
        r.note(format!("Obiekty bez wysokości: {flat}"));
    }
    for (n, c) in ["dl_3d", "pow_3d", "h_min", "h_max", "h_roznica"]
        .into_iter()
        .zip(cols)
    {
        if c.iter().any(|v| *v != FieldValue::Null) {
            append(&mut l, n, FieldType::Float, c);
        }
    }
    Ok(l)
}

fn newell(r: &Ring) -> f64 {
    let v: Vec<T> = r.0.iter().map(|c| [c.x, c.y, c.z.unwrap_or(0.0)]).collect();
    let Some(o) = v.first().copied() else {
        return 0.0;
    };
    let mut n = [0.0; 3];
    for i in 0..v.len() {
        let c = cross(o, v[i], v[(i + 1) % v.len()]);
        (0..3).for_each(|k| n[k] += c[k]);
    }
    (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt() / 2.0
}

/// Objętości mas ziemnych w wielobokach: różnica powierzchni i odniesienia, sumowana po siatce punktów.
pub fn volume(r: &mut Run) -> Result<Layer, String> {
    let l = r.valid("warstwa")?;
    let step = r.number("krok");
    if step <= 0.0 {
        return Err("Krok siatki musi być większy od zera.".into());
    }
    let level = (r.text("odniesienie") != "raster").then(|| r.number("poziom"));
    let mut out = crate::shape::like(&l);
    columns(
        &mut out,
        &[
            ("wykop_m3", FieldType::Float),
            ("nasyp_m3", FieldType::Float),
            ("bilans_m3", FieldType::Float),
            ("pow_m2", FieldType::Float),
            ("bez_danych_m2", FieldType::Float),
        ],
    );
    let cells: f64 = l
        .features
        .iter()
        .filter_map(|f| bounds(f.geometry.iter()))
        .map(|b| (b[2] - b[0]) * (b[3] - b[1]) / step / step)
        .sum();
    if cells > 50e6 {
        return Err("Za dużo punktów siatki. Zwiększ krok.".into());
    }
    let epsg = r.epsg;
    for f in &l.features {
        if (r.stop)() {
            return Err(CANCELLED.into());
        }
        let Some(g) = &f.geometry else { continue };
        let Some(b) = bounds(std::iter::once(g)) else {
            continue;
        };
        let rings: Vec<Vec<[f64; 2]>> = paths(g)
            .iter()
            .map(|p| p.iter().map(at).collect())
            .collect();
        let mut points: Vec<[f64; 2]> = Vec::new();
        let rows = ((b[3] - b[1]) / step).ceil() as usize;
        for j in 0..rows {
            let y = b[1] + (j as f64 + 0.5) * step;
            // Przecięcia wiersza z granicami: punkt leży w środku między nieparzystym i parzystym.
            let mut xs: Vec<f64> = rings
                .iter()
                .flat_map(|r| r.windows(2))
                .filter(|w| (w[0][1] > y) != (w[1][1] > y))
                .map(|w| w[0][0] + (y - w[0][1]) / (w[1][1] - w[0][1]) * (w[1][0] - w[0][0]))
                .collect();
            xs.sort_by(f64::total_cmp);
            for w in xs.as_chunks::<2>().0 {
                let first = ((w[0] - b[0]) / step - 0.5).ceil().max(0.0) as usize;
                points.extend(
                    (first..)
                        .map(|i| b[0] + (i as f64 + 0.5) * step)
                        .take_while(|x| *x < w[1])
                        .map(|x| [x, y]),
                );
            }
        }
        let top = r.raster("raster")?.values_with(1, &points, epsg, true)?;
        let base = match level {
            Some(h) => vec![h; points.len()],
            None => r.raster("drugi")?.values_with(1, &points, epsg, true)?,
        };
        let (mut cut, mut fill, mut good) = (0.0, 0.0, 0usize);
        for (a, b) in top.iter().zip(&base) {
            let d = a - b;
            if d.is_finite() {
                good += 1;
                if d > 0.0 {
                    cut += d;
                } else {
                    fill -= d;
                }
            }
        }
        // Siatka punktów nie trafia dokładnie w granice, więc objętość liczymy z prawdziwego pola.
        let area = crate::shape::measure(g).0;
        let k = if points.is_empty() {
            0.0
        } else {
            area / points.len() as f64
        };
        let mut v = values(&l, f);
        v.extend(
            [
                cut * k,
                fill * k,
                (cut - fill) * k,
                good as f64 * k,
                (points.len() - good) as f64 * k,
            ]
            .map(|x| FieldValue::Float(round(x))),
        );
        push(&mut out, Some(g.clone()), v);
    }
    Ok(out)
}
