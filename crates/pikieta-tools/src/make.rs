//! Nowe geometrie: siatki, punkty, podziały, triangulacja, przekształcenia.

use pikieta_expr::azimuth::{long_side, rectangle};
use std::collections::{BTreeMap, HashMap, HashSet};

use geo::{BooleanOps, Contains, InteriorPoint};
use spade::{DelaunayTriangulation, HasPosition, Point2, Triangulation};
use terrio::ops::{geometry, topology};
use terrio::vector::Coord;
use terrio::{Feature, FieldType, FieldValue, Geometry, Layer};

use crate::graph::{self, crossings, dist, Index, Nodes, Seg, P};
use crate::shape::{
    at, blank, bounds, columns, coord, dim, from_geo, gather, like, measure, paths, polygon, push,
    remap, round, segments, text, to_geo, values,
};
use crate::{err, texts, Run, CANCELLED};

/// Najwięcej obiektów wyniku narzędzi, które je mnożą.
const MAX: usize = 2_000_000;

const NEED: &str = "podaj wartość większą od zera";

fn positive(r: &Run, k: &str, label: &str) -> Result<f64, String> {
    let v = r.number(k);
    if v > 0.0 {
        Ok(v)
    } else {
        Err(format!("{label}: {NEED}."))
    }
}

pub fn limit(n: f64) -> Result<(), String> {
    if n > MAX as f64 {
        return Err(format!(
            "Wynik miałby {:.0} mln obiektów, a najwięcej może być {}. Zwiększ odstęp.",
            n / 1e6,
            MAX / 1_000_000
        ));
    }
    Ok(())
}

/// Grupy obiektów o tych samych wartościach pól, w kolejności pierwszych wystąpień.
fn groups(l: &Layer, fields: &[String]) -> Result<(Vec<usize>, Vec<Vec<usize>>), String> {
    let at: Vec<usize> = fields
        .iter()
        .map(|f| {
            l.schema
                .field_index(f)
                .ok_or_else(|| format!("Warstwa {} nie ma pola {f}.", l.name))
        })
        .collect::<Result<_, _>>()?;
    let mut seen: HashMap<Vec<Option<String>>, usize> = HashMap::new();
    let mut out: Vec<Vec<usize>> = Vec::new();
    for (i, f) in l.features.iter().enumerate() {
        let v = values(l, f);
        let key = at.iter().map(|k| text(&v[*k])).collect();
        let n = *seen.entry(key).or_insert_with(|| {
            out.push(Vec::new());
            out.len() - 1
        });
        out[n].push(i);
    }
    Ok((at, out))
}

/// Pusta warstwa z polami grup i liczbą obiektów.
fn grouped(l: &Layer, at: &[usize]) -> Layer {
    let mut out = blank(l);
    for k in at {
        out.schema.add_field(l.schema.fields()[*k].clone());
    }
    columns(&mut out, &[("liczba", FieldType::Integer)]);
    out
}

fn row(l: &Layer, at: &[usize], first: usize, n: usize) -> Vec<FieldValue> {
    let v = values(l, &l.features[first]);
    at.iter()
        .map(|k| v[*k].clone())
        .chain([FieldValue::Integer(n as i64)])
        .collect()
}

pub fn rings(r: &mut Run) -> Result<Layer, String> {
    let l = r.valid("warstwa")?;
    let step = positive(r, "odstep", "Szerokość strefy [m]")?;
    let count = r.number("liczba") as usize;
    let mut out = like(&l);
    columns(
        &mut out,
        &[
            ("strefa", FieldType::Integer),
            ("od_m", FieldType::Float),
            ("do_m", FieldType::Float),
        ],
    );
    let mut before: Vec<Option<geo::MultiPolygon>> = vec![None; l.features.len()];
    let mut made: Vec<Vec<(usize, Geometry)>> = vec![Vec::new(); l.features.len()];
    for k in 1..=count {
        if (r.stop)() {
            return Err(CANCELLED.into());
        }
        let o = topology::BufferOptions {
            distance: step * k as f64,
            quadrant_segments: r.number("segmenty") as usize,
        };
        for (i, f) in topology::buffer(&l, &o)
            .map_err(err)?
            .features
            .iter()
            .enumerate()
        {
            let Some(geo::Geometry::MultiPolygon(now)) = f.geometry.as_ref().map(to_geo) else {
                continue;
            };
            let zone = match &before[i] {
                Some(b) => now.difference(b),
                None => now.clone(),
            };
            before[i] = Some(now);
            made[i].extend(from_geo(&zone).map(|g| (k, g)));
        }
    }
    for (f, zones) in l.features.iter().zip(made) {
        for (k, g) in zones {
            let mut v = values(&l, f);
            v.extend([
                FieldValue::Integer(k as i64),
                FieldValue::Float(step * (k - 1) as f64),
                FieldValue::Float(step * k as f64),
            ]);
            push(&mut out, Some(g), v);
        }
    }
    Ok(out)
}

/// Rozcina wieloboki liniami.
pub fn split(r: &mut Run) -> Result<Layer, String> {
    let (l, lines) = (r.valid("warstwa")?, r.layer("linie")?);
    let cuts: Vec<Seg> = lines
        .features
        .iter()
        .filter_map(|f| f.geometry.as_ref())
        .flat_map(segments)
        .collect();
    let index = Index::new(&cuts);
    let mut out = like(&l);
    let mut divided = 0;
    for (i, f) in l.features.iter().enumerate() {
        if i % 256 == 0 && (r.stop)() {
            return Err(CANCELLED.into());
        }
        let Some(g) = &f.geometry else { continue };
        let b = bounds(std::iter::once(g)).unwrap_or_default();
        let near = index.near([b[0], b[1]], [b[2], b[3]], graph::SNAP);
        let mut parts = Vec::new();
        for one in terrio::ops::vector_filter::explode(g) {
            let mut segs = segments(&one);
            segs.extend(near.iter().map(|k| cuts[*k]));
            let area = to_geo(&one);
            let faces: Vec<_> = if near.is_empty() {
                Vec::new()
            } else {
                graph::polygonize(&segs, r.stop)?
                    .0
                    .into_iter()
                    .map(face)
                    .filter(|p| p.interior_point().is_some_and(|c| area.contains(&c)))
                    .collect()
            };
            if faces.len() > 1 {
                parts.extend(faces.into_iter().filter_map(|p| from_geo(&p.into())));
            } else {
                parts.push(one);
            }
        }
        let whole = terrio::ops::vector_filter::explode(g).len();
        if parts.len() > whole {
            divided += 1;
            for p in parts {
                push(&mut out, Some(p), values(&l, f));
            }
        } else {
            push(&mut out, Some(g.clone()), values(&l, f));
        }
    }
    r.note(format!("Podzielone obiekty: {divided}"));
    Ok(out)
}

fn face(f: graph::Face) -> geo::Polygon {
    let line =
        |p: &[P]| geo::LineString::new(p.iter().map(|p| geo::Coord { x: p[0], y: p[1] }).collect());
    geo::Polygon::new(line(&f.shell), f.holes.iter().map(|h| line(h)).collect())
}

pub fn from_lines(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let segs: Vec<Seg> = l
        .features
        .iter()
        .filter_map(|f| f.geometry.as_ref())
        .flat_map(segments)
        .collect();
    let (faces, loose) = graph::polygonize(&segs, r.stop)?;
    if loose > 0 {
        r.note(format!("Odcinki, które niczego nie zamykają: {loose}"));
    }
    let mut out = blank(&l);
    columns(
        &mut out,
        &[("nr", FieldType::Integer), ("pow_m2", FieldType::Float)],
    );
    for f in faces {
        let g = from_geo(&face(f).into());
        let area = g.as_ref().map_or(0.0, |g| measure(g).0);
        let n = out.features.len() as i64 + 1;
        push(
            &mut out,
            g,
            vec![FieldValue::Integer(n), FieldValue::Float(round(area))],
        );
    }
    Ok(out)
}

pub fn boundaries(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    crate::each(l, |g| {
        Ok(gather(
            paths(g).into_iter().map(Geometry::LineString).collect(),
        ))
    })
}

pub fn grid(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let b = bounds(l.features.iter().filter_map(|f| f.geometry.as_ref()))
        .ok_or("Warstwa nie ma geometrii.")?;
    let step = positive(r, "odstep", "Odstęp [m]")?;
    let snap = |v: f64| {
        if r.flag("wyrownaj") {
            (v / step).floor() * step
        } else {
            v
        }
    };
    let (x0, y0) = (snap(b[0]), snap(b[1]));
    let kind = r.text("ksztalt").to_string();
    let count = |from: f64, to: f64, step: f64| ((to - from) / step - 1e-9).ceil().max(1.0);
    let mut made: Vec<(Geometry, i64, i64)> = Vec::new();
    match kind.as_str() {
        "szesciokaty" => {
            // Boki pionowe; kolejne rzędy przesunięte o pół oczka.
            let side = step / 3f64.sqrt();
            let (nx, ny) = (
                count(x0, b[2], step) + 1.0,
                count(y0, b[3], side * 1.5) + 1.0,
            );
            limit(nx * ny)?;
            for j in 0..ny as i64 {
                for i in 0..nx as i64 {
                    let cx = x0 + step * (i as f64 + if j % 2 == 1 { 0.5 } else { 0.0 });
                    let cy = y0 + side * 1.5 * j as f64;
                    let p: Vec<P> = [
                        (0.0, 1.0),
                        (-0.5, 0.5),
                        (-0.5, -0.5),
                        (0.0, -1.0),
                        (0.5, -0.5),
                        (0.5, 0.5),
                    ]
                    .iter()
                    .map(|(a, c)| [cx + a * step, cy + c * side])
                    .collect();
                    made.push((polygon(&p), i, j));
                }
            }
        }
        "trojkaty" => {
            // Trójkąty równoboczne w rzędach, na przemian wierzchołkiem w górę i w dół.
            let high = step * 3f64.sqrt() / 2.0;
            let (nx, ny) = (count(x0, b[2], step) * 2.0 + 1.0, count(y0, b[3], high));
            limit(nx * ny)?;
            for j in 0..ny as i64 {
                let (low, top) = (y0 + j as f64 * high, y0 + (j + 1) as f64 * high);
                for i in 0..nx as i64 {
                    let x = x0 + (i - 1) as f64 * step / 2.0;
                    let up = (i + j) % 2 == 0;
                    let (base, tip) = if up { (low, top) } else { (top, low) };
                    let p = [[x, base], [x + step / 2.0, tip], [x + step, base]];
                    made.push((polygon(&p), i, j));
                }
            }
        }
        "linie" => {
            let (nx, ny) = (count(x0, b[2], step), count(y0, b[3], step));
            limit(nx + ny)?;
            let (x1, y1) = (x0 + nx * step, y0 + ny * step);
            for i in 0..=nx as i64 {
                let x = x0 + i as f64 * step;
                let g = Geometry::LineString(vec![coord([x, y0]), coord([x, y1])]);
                made.push((g, i, -1));
            }
            for j in 0..=ny as i64 {
                let y = y0 + j as f64 * step;
                let g = Geometry::LineString(vec![coord([x0, y]), coord([x1, y])]);
                made.push((g, -1, j));
            }
        }
        _ => {
            let points = kind == "punkty";
            let (nx, ny) = (count(x0, b[2], step), count(y0, b[3], step));
            limit(nx * ny)?;
            let extra = i64::from(points);
            for j in 0..ny as i64 + extra {
                for i in 0..nx as i64 + extra {
                    let (x, y) = (x0 + i as f64 * step, y0 + j as f64 * step);
                    let g = if points {
                        Geometry::Point(coord([x, y]))
                    } else {
                        let (x1, y1) = (x0 + (i + 1) as f64 * step, y0 + (j + 1) as f64 * step);
                        polygon(&[[x, y], [x1, y], [x1, y1], [x, y1]])
                    };
                    made.push((g, i, j));
                }
            }
        }
    }
    let mut out = blank(&l);
    columns(
        &mut out,
        &[
            ("nr", FieldType::Integer),
            ("kolumna", FieldType::Integer),
            ("wiersz", FieldType::Integer),
        ],
    );
    let number = |n: i64| {
        if n < 0 {
            FieldValue::Null
        } else {
            FieldValue::Integer(n + 1)
        }
    };
    for (g, i, j) in made {
        push(
            &mut out,
            Some(g),
            vec![FieldValue::Null, number(i), number(j)],
        );
    }
    if r.flag("tylko_na") {
        let (a, b) = (crate::join::Placed::new(&out), crate::join::Placed::new(&l));
        let hit = crate::join::pairs(&a, &b, "przecina", 0.0, r.stop)?;
        let mut k = 0;
        out.features.retain(|_| {
            k += 1;
            !hit[k - 1].is_empty()
        });
    }
    for (n, f) in out.features.iter_mut().enumerate() {
        f.attributes[0] = FieldValue::Integer(n as i64 + 1);
    }
    Ok(out)
}

/// Liczby pseudolosowe z ziarna (splitmix64): te same na każdym komputerze.
struct Random(u64);
impl Random {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        ((z ^ (z >> 31)) >> 11) as f64 / (1u64 << 53) as f64
    }
}

pub fn scatter(r: &mut Run) -> Result<Layer, String> {
    let l = r.valid("warstwa")?;
    let (count, apart) = (r.number("liczba") as usize, r.number("odstep"));
    limit(count as f64 * l.features.len() as f64)?;
    let mut rnd = Random(r.number("ziarno") as u64);
    let mut out = like(&l);
    columns(&mut out, &[("nr", FieldType::Integer)]);
    let mut taken: HashMap<(i64, i64), Vec<P>> = HashMap::new();
    let cell = |p: P| ((p[0] / apart).floor() as i64, (p[1] / apart).floor() as i64);
    let mut short = 0;
    for (i, f) in l.features.iter().enumerate() {
        if i % 64 == 0 && (r.stop)() {
            return Err(CANCELLED.into());
        }
        let Some(g) = &f.geometry else { continue };
        let (area, b) = (to_geo(g), bounds(std::iter::once(g)).unwrap_or_default());
        let mut found = 0;
        for _ in 0..count.saturating_mul(200).max(2000) {
            if found == count {
                break;
            }
            let p = [
                b[0] + rnd.next() * (b[2] - b[0]),
                b[1] + rnd.next() * (b[3] - b[1]),
            ];
            if !area.contains(&geo::Point::new(p[0], p[1])) {
                continue;
            }
            if apart > 0.0 {
                let (x, y) = cell(p);
                let close = (-1..=1)
                    .flat_map(|a| (-1..=1).map(move |b| (x + a, y + b)))
                    .filter_map(|c| taken.get(&c))
                    .flatten()
                    .any(|q| dist(p, *q) < apart);
                if close {
                    continue;
                }
                taken.entry((x, y)).or_default().push(p);
            }
            found += 1;
            let mut v = values(&l, f);
            v.push(FieldValue::Integer(out.features.len() as i64 + 1));
            push(&mut out, Some(Geometry::Point(coord(p))), v);
        }
        short += count - found;
    }
    if short > 0 {
        r.note(format!("Nie zmieściło się punktów: {short}"));
    }
    Ok(out)
}

/// Punkty warstwy z numerem obiektu, bez powtórzeń położenia. Drugi wynik: ile powtórzeń.
fn unique_points(l: &Layer) -> (Vec<Spot>, usize) {
    let (mut out, mut seen, mut lost) = (Vec::new(), HashSet::new(), 0);
    for (i, f) in l.features.iter().enumerate() {
        for c in f.geometry.iter().flat_map(|g| g.all_coords()) {
            if seen.insert((c.x.to_bits(), c.y.to_bits())) {
                out.push(Spot {
                    p: Point2::new(c.x, c.y),
                    from: i,
                });
            } else {
                lost += 1;
            }
        }
    }
    (out, lost)
}

#[derive(Clone, Copy)]
struct Spot {
    p: Point2<f64>,
    from: usize,
}
impl HasPosition for Spot {
    type Scalar = f64;
    fn position(&self) -> Point2<f64> {
        self.p
    }
}

fn triangulate(r: &mut Run, l: &Layer) -> Result<DelaunayTriangulation<Spot>, String> {
    let (p, lost) = unique_points(l);
    if lost > 0 {
        r.note(format!("Punkty w tym samym miejscu, pominięte: {lost}"));
    }
    DelaunayTriangulation::bulk_load_stable(p)
        .map_err(|_| "Współrzędne punktów są niepoprawne.".into())
}

pub fn delaunay(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let t = triangulate(r, &l)?;
    if t.num_inner_faces() == 0 {
        return Err(
            "Potrzebne są co najmniej trzy punkty, które nie leżą na jednej prostej.".into(),
        );
    }
    let mut out = blank(&l);
    let int = FieldType::Integer;
    columns(
        &mut out,
        &[("nr", int), ("pkt_1", int), ("pkt_2", int), ("pkt_3", int)],
    );
    for f in t.inner_faces() {
        let v = f.vertices();
        let p: Vec<P> = v.iter().map(|v| [v.position().x, v.position().y]).collect();
        let mut a = vec![FieldValue::Integer(out.features.len() as i64 + 1)];
        a.extend(
            v.iter()
                .map(|v| FieldValue::Integer(v.data().from as i64 + 1)),
        );
        push(&mut out, Some(polygon(&p)), a);
    }
    Ok(out)
}

/// Część wypukłego wieloboku, w której do `a` jest bliżej niż do `b`.
fn closer(shape: &[P], a: P, b: P) -> Vec<P> {
    let m = [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0];
    let side = |p: P| (p[0] - m[0]) * (b[0] - a[0]) + (p[1] - m[1]) * (b[1] - a[1]);
    let mut out = Vec::with_capacity(shape.len() + 1);
    for i in 0..shape.len() {
        let (p, q) = (shape[i], shape[(i + 1) % shape.len()]);
        let (s, t) = (side(p), side(q));
        if s <= 0.0 {
            out.push(p);
        }
        if (s < 0.0 && t > 0.0) || (s > 0.0 && t < 0.0) {
            let k = s / (s - t);
            out.push([p[0] + k * (q[0] - p[0]), p[1] + k * (q[1] - p[1])]);
        }
    }
    out
}

pub fn voronoi(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let b = bounds(l.features.iter().filter_map(|f| f.geometry.as_ref()))
        .ok_or("Warstwa nie ma geometrii.")?;
    let k = r.number("zapas") / 100.0;
    let (w, h) = (b[2] - b[0], b[3] - b[1]);
    let (dx, dy) = (w * k, h * k);
    if w + 2.0 * dx <= 0.0 || h + 2.0 * dy <= 0.0 {
        return Err(
            "Punkty leżą na linii równoległej do osi układu, więc nie wyznaczają obszaru.".into(),
        );
    }
    let frame = [
        [b[0] - dx, b[1] - dy],
        [b[2] + dx, b[1] - dy],
        [b[2] + dx, b[3] + dy],
        [b[0] - dx, b[3] + dy],
    ];
    let t = triangulate(r, &l)?;
    let mut out = like(&l);
    for v in t.vertices() {
        let a = [v.position().x, v.position().y];
        let mut shape = frame.to_vec();
        for e in v.out_edges() {
            let q = e.to().position();
            shape = closer(&shape, a, [q.x, q.y]);
        }
        if shape.len() > 2 {
            let row = values(&l, &l.features[v.data().from]);
            push(&mut out, Some(polygon(&shape)), row);
        }
    }
    Ok(out)
}

/// Punkt na odcinku `a`–`b`, w `t` jego długości, z interpolowaną wysokością.
fn between(a: &Coord, b: &Coord, t: f64) -> Coord {
    let mut c = Coord::xy(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y));
    c.z = a.z.zip(b.z).map(|(p, q)| p + t * (q - p));
    c
}

/// Tnie linię w podanych odległościach od początku (rosnąco). Zwraca części.
fn cut(c: &[Coord], step: f64) -> Vec<Vec<Coord>> {
    let (mut out, mut now): (Vec<Vec<Coord>>, Vec<Coord>) = (Vec::new(), vec![c[0].clone()]);
    let mut left = step;
    for w in c.windows(2) {
        let d = dist(at(&w[0]), at(&w[1]));
        let mut done = 0.0;
        while d - done > left + 1e-9 {
            done += left;
            let p = between(&w[0], &w[1], done / d);
            now.push(p.clone());
            out.push(std::mem::replace(&mut now, vec![p]));
            left = step;
        }
        left -= d - done;
        now.push(w[1].clone());
    }
    if now.len() > 1 {
        out.push(now);
    }
    out
}

fn length(c: &[Coord]) -> f64 {
    c.windows(2).map(|w| dist(at(&w[0]), at(&w[1]))).sum()
}

fn total(l: &Layer) -> f64 {
    l.features
        .iter()
        .filter_map(|f| f.geometry.as_ref())
        .map(|g| measure(g).1)
        .sum()
}

pub fn along(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let step = positive(r, "odstep", "Odstęp [m]")?;
    limit(total(&l) / step)?;
    let mut out = like(&l);
    columns(
        &mut out,
        &[
            ("nr", FieldType::Integer),
            ("odleglosc", FieldType::Float),
            ("azymut_g", FieldType::Float),
        ],
    );
    for f in &l.features {
        let Some(g) = &f.geometry else { continue };
        let (mut before, mut n) = (0.0, 0);
        for path in paths(g) {
            let (all, ring) = (length(&path), at(&path[0]) == at(&path[path.len() - 1]));
            let mut add = |c: &Coord, d: f64, a: P, b: P| {
                n += 1;
                let az = (b[0] - a[0]).atan2(b[1] - a[1]).to_degrees() / 0.9;
                let mut v = values(&l, f);
                v.extend([
                    FieldValue::Integer(n),
                    FieldValue::Float(round(before + d)),
                    FieldValue::Float(round(az.rem_euclid(400.0))),
                ]);
                push(&mut out, Some(Geometry::Point(c.clone())), v);
            };
            let parts = cut(&path, step);
            let end = parts.len();
            for (i, p) in parts.iter().enumerate() {
                add(&p[0], i as f64 * step, at(&p[0]), at(&p[1]));
                if i + 1 == end {
                    let (a, b) = (&p[p.len() - 2], &p[p.len() - 1]);
                    let whole = (length(p) - step).abs() < 1e-6;
                    if !ring && (whole || r.flag("koniec")) {
                        add(b, all, at(a), at(b));
                    }
                }
            }
            before += all;
        }
    }
    Ok(out)
}

pub fn split_lines(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let step = if r.text("sposob") == "odcinki" {
        None
    } else {
        let s = positive(r, "dlugosc", "Długość części [m]")?;
        limit(total(&l) / s)?;
        Some(s)
    };
    let mut out = like(&l);
    columns(
        &mut out,
        &[
            ("czesc", FieldType::Integer),
            ("dlugosc_m", FieldType::Float),
        ],
    );
    for f in &l.features {
        let mut n = 0;
        for path in f.geometry.iter().flat_map(paths) {
            let parts = match step {
                Some(s) => cut(&path, s),
                None => path
                    .windows(2)
                    .filter(|w| at(&w[0]) != at(&w[1]))
                    .map(<[Coord]>::to_vec)
                    .collect(),
            };
            for p in parts {
                n += 1;
                let mut v = values(&l, f);
                v.extend([FieldValue::Integer(n), FieldValue::Float(round(length(&p)))]);
                push(&mut out, Some(Geometry::LineString(p)), v);
            }
        }
    }
    Ok(out)
}

pub fn merge_lines(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let (fields, list) = groups(&l, &texts(&r.args["pola"]))?;
    let mut out = grouped(&l, &fields);
    for g in list {
        let (mut nodes, mut parts) = (Nodes::default(), Vec::new());
        for &i in &g {
            for p in l.features[i].geometry.iter().flat_map(paths) {
                let ends = [nodes.id(at(&p[0])), nodes.id(at(&p[p.len() - 1]))];
                parts.push((ends, p, i));
            }
        }
        let mut touching: Vec<Vec<usize>> = vec![Vec::new(); nodes.at.len()];
        for (k, (e, _, _)) in parts.iter().enumerate() {
            touching[e[0]].push(k);
            touching[e[1]].push(k);
        }
        let mut used = vec![false; parts.len()];
        // Najpierw łańcuchy od końców i rozgałęzień, potem to, co zostało: pętle.
        let starts: Vec<(usize, usize)> = parts
            .iter()
            .enumerate()
            .flat_map(|(k, (e, _, _))| [(k, e[0]), (k, e[1])])
            .filter(|(_, n)| touching[*n].len() != 2)
            .chain(parts.iter().enumerate().map(|(k, (e, _, _))| (k, e[0])))
            .collect();
        for (first, start) in starts {
            let (mut k, mut from) = (first, start);
            if used[k] {
                continue;
            }
            let (mut line, mut members): (Vec<Coord>, HashSet<usize>) = Default::default();
            loop {
                used[k] = true;
                let (e, p, i) = &parts[k];
                members.insert(*i);
                let mut p = p.clone();
                let to = if e[0] == from {
                    e[1]
                } else {
                    p.reverse();
                    e[0]
                };
                let skip = usize::from(!line.is_empty());
                line.extend(p.into_iter().skip(skip));
                let on = &touching[to];
                match on.iter().find(|n| !used[**n]) {
                    Some(n) if on.len() == 2 => (k, from) = (*n, to),
                    _ => break,
                }
            }
            let a = row(&l, &fields, g[0], members.len());
            push(&mut out, Some(Geometry::LineString(line)), a);
        }
    }
    Ok(out)
}

pub fn connect(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let by: Vec<String> = Some(r.text("grupa").to_string())
        .filter(|s| !s.is_empty())
        .into_iter()
        .collect();
    let (fields, list) = groups(&l, &by)?;
    let order = match r.text("kolejnosc") {
        "" => None,
        _ => Some(r.field(&l, "kolejnosc")?),
    };
    let (close, need) = if r.flag("zamknij") {
        (true, 3)
    } else {
        (false, 2)
    };
    let mut out = grouped(&l, &fields);
    let mut short = 0;
    for mut g in list {
        if let Some(k) = order {
            let key = |i: &usize| {
                let v = values(&l, &l.features[*i]).swap_remove(k);
                natural(&text(&v).unwrap_or_default())
            };
            g.sort_by_cached_key(key);
        }
        let mut line: Vec<Coord> = Vec::new();
        for c in g
            .iter()
            .filter_map(|i| l.features[*i].geometry.as_ref())
            .flat_map(|x| x.all_coords())
        {
            if line.last().map(at) != Some(at(c)) {
                line.push(c.clone());
            }
        }
        if close && line.len() > 1 && at(&line[0]) == at(&line[line.len() - 1]) {
            line.pop();
        }
        if line.len() < need {
            short += 1;
            continue;
        }
        let a = row(&l, &fields, g[0], g.len());
        let geom = if close {
            line.push(line[0].clone());
            Geometry::Polygon {
                exterior: terrio::vector::Ring(line),
                interiors: Vec::new(),
            }
        } else {
            Geometry::LineString(line)
        };
        push(&mut out, Some(geom), a);
    }
    if short > 0 {
        r.note(format!("Grupy, w których jest za mało punktów: {short}"));
    }
    Ok(out)
}

/// Klucz porządku, w którym 2 jest przed 10, a „12a” po „12”.
fn natural(s: &str) -> Vec<(u8, u64, String)> {
    let mut out: Vec<(u8, u64, String)> = Vec::new();
    if let Ok(v) = s.replace(',', ".").parse::<f64>() {
        // Liczby ujemne i ułamki: bity uporządkowane jak wartości.
        let b = v.to_bits();
        let k = if v.is_sign_negative() {
            !b
        } else {
            b | (1 << 63)
        };
        return vec![(0, k, String::new())];
    }
    for c in s.to_lowercase().chars() {
        match (c.to_digit(10), out.last_mut()) {
            (Some(d), Some((0, n, _))) => {
                *n = n.saturating_mul(10).saturating_add(u64::from(d));
            }
            (Some(d), _) => out.push((0, u64::from(d), String::new())),
            (None, Some((1, _, t))) => t.push(c),
            (None, _) => out.push((1, 0, c.to_string())),
        }
    }
    // Ten sam porządek co dla samych liczb.
    for p in out.iter_mut().filter(|p| p.0 == 0) {
        p.1 = (p.1 as f64).to_bits() | (1 << 63);
    }
    out
}

pub fn densify(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let step = positive(r, "odstep", "Najdłuższy odcinek [m]")?;
    limit(total(&l) / step / 10.0)?;
    crate::each(l, |g| {
        Ok(remap(g, &|c, _| {
            let mut out: Vec<Coord> = Vec::new();
            for w in c.windows(2) {
                let n = (dist(at(&w[0]), at(&w[1])) / step - 1e-9).ceil().max(1.0) as usize;
                out.extend((0..n).map(|i| {
                    if i == 0 {
                        w[0].clone()
                    } else {
                        between(&w[0], &w[1], i as f64 / n as f64)
                    }
                }));
            }
            out.extend(c.last().cloned());
            out
        }))
    })
}

pub fn frame(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let turned = r.flag("obrocony");
    let mut out = like(&l);
    columns(
        &mut out,
        &[
            ("bok_dluzszy", FieldType::Float),
            ("bok_krotszy", FieldType::Float),
            ("azymut_st", FieldType::Float),
            ("azymut_g", FieldType::Float),
        ],
    );
    let mut flat = 0;
    for f in &l.features {
        let Some(g) = &f.geometry else { continue };
        let b = bounds(std::iter::once(g)).unwrap_or_default();
        let mut p: Vec<P> = vec![[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]];
        if turned {
            let c: Vec<P> = g.all_coords().iter().map(|c| at(c)).collect();
            if let Some(r) = rectangle(&c) {
                p = r.to_vec();
            }
        }
        let (u, v) = (dist(p[0], p[1]), dist(p[1], p[2]));
        if p.len() < 4 || u.min(v) < 1e-6 {
            flat += 1;
            continue;
        }
        let side = long_side(&[p[0], p[1], p[2], p[3]]);
        let mut a = values(&l, f);
        a.extend([
            FieldValue::Float(round(u.max(v))),
            FieldValue::Float(round(u.min(v))),
            FieldValue::Float(round(side)),
            FieldValue::Float(round(side / 0.9)),
        ]);
        push(&mut out, Some(polygon(&p)), a);
    }
    if flat > 0 {
        r.note(format!("Punkty i linie proste nie mają prostokąta: {flat}"));
    }
    Ok(out)
}

pub fn fill_holes(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let most = r.args["najwieksze"].as_f64().unwrap_or(f64::INFINITY);
    let gone = std::cell::Cell::new(0);
    let out = crate::each(l, |g| {
        let parts = terrio::ops::vector_filter::explode(g)
            .into_iter()
            .map(|p| match p {
                Geometry::Polygon {
                    exterior,
                    mut interiors,
                } => {
                    let n = interiors.len();
                    interiors.retain(|h| {
                        let p: Vec<P> = h.0.iter().map(at).collect();
                        graph::signed_area(&p).abs() >= most
                    });
                    gone.set(gone.get() + n - interiors.len());
                    Geometry::Polygon {
                        exterior,
                        interiors,
                    }
                }
                p => p,
            })
            .collect();
        Ok(gather(parts))
    })?;
    r.note(format!("Usunięte otwory: {}", gone.get()));
    Ok(out)
}

pub fn affine(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let k = r.number("skala");
    if k == 0.0 {
        return Err("Skala nie może być zerem.".into());
    }
    let (de, dn) = (r.number("wschod"), r.number("polnoc"));
    let (s, c) = (r.number("obrot") * 0.9).to_radians().sin_cos();
    let middle = |b: [f64; 4]| [(b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0];
    let all = bounds(l.features.iter().filter_map(|f| f.geometry.as_ref()))
        .map(middle)
        .ok_or("Warstwa nie ma geometrii.")?;
    let own = r.flag("osobno");
    let same = k == 1.0 && s == 0.0 && c == 1.0;
    crate::each(l, |g| {
        let o = if own {
            bounds(std::iter::once(g)).map_or(all, middle)
        } else {
            all
        };
        Ok(remap(g, &|v, _| {
            v.into_iter()
                .map(|mut p| {
                    if !same {
                        let (x, y) = ((p.x - o[0]) * k, (p.y - o[1]) * k);
                        // Obrót w prawo: od północy na wschód.
                        p.x = o[0] + x * c + y * s;
                        p.y = o[1] - x * s + y * c;
                    }
                    p.x += de;
                    p.y += dn;
                    p
                })
                .collect()
        }))
    })
}

pub fn smooth(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let times = r.number("powtorzenia") as usize;
    let points: usize = l
        .features
        .iter()
        .filter_map(|f| f.geometry.as_ref())
        .map(|g| g.all_coords().len())
        .sum();
    limit((points << times) as f64 / 10.0)?;
    crate::each(l, |g| {
        Ok(remap(g, &|mut c, ring| {
            // Ścinanie narożników (Chaikin): z każdego odcinka zostaje środkowa połowa.
            for _ in 0..times {
                if c.len() < 3 {
                    break;
                }
                let n = c.len() - 1;
                let mut out = Vec::with_capacity(2 * n + 2);
                for (i, w) in c.windows(2).enumerate() {
                    out.push(if i == 0 && !ring {
                        w[0].clone()
                    } else {
                        between(&w[0], &w[1], 0.25)
                    });
                    out.push(if i + 1 == n && !ring {
                        w[1].clone()
                    } else {
                        between(&w[0], &w[1], 0.75)
                    });
                }
                if ring {
                    out.push(out[0].clone());
                }
                c = out;
            }
            c
        }))
    })
}

pub fn intersections(r: &mut Run) -> Result<Layer, String> {
    let a = r.layer("warstwa")?;
    let b = r.layers.iter().any(|(p, _)| p == "druga");
    let b = if b { Some(r.layer("druga")?) } else { None };
    let flat = |l: &Layer| -> (Vec<Seg>, Vec<usize>) {
        l.features
            .iter()
            .enumerate()
            .flat_map(|(i, f)| {
                f.geometry
                    .iter()
                    .flat_map(segments)
                    .map(move |s| (s, i))
                    .collect::<Vec<_>>()
            })
            .unzip()
    };
    let other = b.as_ref().unwrap_or(&a);
    let ((sa, ia), (sb, ib)) = (flat(&a), flat(other));
    let index = Index::new(&sb);
    let mut out = like(&a);
    for f in other.schema.fields() {
        columns(&mut out, &[(&f.name, f.field_type)]);
    }
    let mut seen: HashMap<(usize, usize), Vec<P>> = HashMap::new();
    for (k, s) in sa.iter().enumerate() {
        if k % 1024 == 0 && (r.stop)() {
            return Err(CANCELLED.into());
        }
        for j in index.near(s.0, s.1, graph::SNAP) {
            let (x, y) = (ia[k], ib[j]);
            if b.is_none() && y <= x {
                continue;
            }
            for p in crossings(s, &sb[j]) {
                let have = seen.entry((x, y)).or_default();
                if have.iter().any(|q| dist(*q, p) <= graph::SNAP) {
                    continue;
                }
                have.push(p);
                let mut v = values(&a, &a.features[x]);
                v.extend(values(other, &other.features[y]));
                push(&mut out, Some(Geometry::Point(coord(p))), v);
            }
        }
    }
    Ok(out)
}

pub fn collect(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let (fields, list) = groups(&l, &texts(&r.args["pola"]))?;
    let mut out = grouped(&l, &fields);
    for g in list {
        // Punkty, linie i wieloboki osobno: jeden obiekt ma jeden rodzaj geometrii.
        let mut by: BTreeMap<u8, (usize, Vec<Geometry>)> = BTreeMap::new();
        for x in g.iter().filter_map(|i| l.features[*i].geometry.as_ref()) {
            let Some(d) = dim(x) else { continue };
            let e = by.entry(d).or_default();
            e.0 += 1;
            e.1.extend(terrio::ops::vector_filter::explode(x));
        }
        for (_, (n, parts)) in by {
            push(&mut out, gather(parts), row(&l, &fields, g[0], n));
        }
    }
    Ok(out)
}

/// Połączenie warstw: pola o tej samej nazwie w jednej kolumnie.
pub fn concat(r: &mut Run) -> Result<Layer, String> {
    let layers: Vec<Layer> = std::mem::take(&mut r.layers)
        .into_iter()
        .map(|x| x.1)
        .collect();
    let mut out = blank(&layers[0]);
    let source = r.flag("zrodlo");
    if source {
        columns(&mut out, &[("warstwa", FieldType::Text)]);
    }
    let first = out.schema.len();
    let mut cols: Vec<(String, FieldType)> = Vec::new();
    let mut maps = Vec::new();
    let mut mixed: Vec<String> = Vec::new();
    for l in &layers {
        let mut map = Vec::new();
        for f in l.schema.fields() {
            let k = cols.iter().position(|c| c.0.eq_ignore_ascii_case(&f.name));
            map.push(k.unwrap_or(cols.len()));
            match k {
                None => cols.push((f.name.clone(), f.field_type)),
                Some(k) if cols[k].1 != f.field_type => {
                    let number = |t| matches!(t, FieldType::Integer | FieldType::Float);
                    cols[k].1 = if number(cols[k].1) && number(f.field_type) {
                        FieldType::Float
                    } else {
                        if !mixed.contains(&cols[k].0) {
                            mixed.push(cols[k].0.clone());
                        }
                        FieldType::Text
                    };
                }
                _ => {}
            }
        }
        maps.push(map);
    }
    for (n, t) in &cols {
        columns(&mut out, &[(n, *t)]);
    }
    if !mixed.is_empty() {
        r.note(format!(
            "Pola różnych rodzajów zapisane jako tekst: {}",
            mixed.join(", ")
        ));
    }
    for (l, map) in layers.iter().zip(maps) {
        for f in &l.features {
            let mut v = vec![FieldValue::Null; first + cols.len()];
            if source {
                v[0] = FieldValue::Text(l.name.clone());
            }
            for (x, k) in values(l, f).into_iter().zip(&map) {
                v[first + k] = match cols[*k].1 {
                    FieldType::Text => text(&x).map_or(FieldValue::Null, FieldValue::Text),
                    FieldType::Float => x.as_f64().map_or(FieldValue::Null, FieldValue::Float),
                    _ => x,
                };
            }
            push(&mut out, f.geometry.clone(), v);
        }
    }
    Ok(out)
}

/// Klucz geometrii: te same punkty niezależnie od początku i kierunku.
fn signature(g: &Geometry) -> Vec<Vec<(i64, i64)>> {
    let key = |p: P| ((p[0] * 1e4).round() as i64, (p[1] * 1e4).round() as i64);
    let mut parts: Vec<Vec<(i64, i64)>> = Vec::new();
    for g in terrio::ops::vector_filter::explode(g) {
        if let Geometry::Point(c) = &g {
            parts.push(vec![key(at(c))]);
        }
        for p in paths(&g) {
            let mut k: Vec<_> = p.iter().map(|c| key(at(c))).collect();
            k.dedup();
            if k.len() > 1 && k.first() == k.last() {
                k.pop();
                let turn = |k: &[(i64, i64)]| {
                    let i = (0..k.len()).min_by_key(|i| k[*i]).unwrap_or(0);
                    [&k[i..], &k[..i]].concat()
                };
                let a = turn(&k);
                k.reverse();
                k = a.min(turn(&k));
                k.push(k[0]);
            } else {
                let mut b = k.clone();
                b.reverse();
                k = k.min(b);
            }
            parts.push(k);
        }
    }
    parts.sort();
    parts
}

pub fn duplicates(r: &mut Run) -> Result<Layer, String> {
    let mut l = r.layer("warstwa")?;
    let all = l.features.len();
    let keep: HashSet<usize> = if r.text("wedlug") == "pola" {
        let g = groups(&l, &texts(&r.args["pola"]))?.1;
        g.iter().map(|g| g[0]).collect()
    } else {
        let mut seen = HashSet::new();
        l.features
            .iter()
            .enumerate()
            // Obiekty bez geometrii nie są swoimi powtórzeniami.
            .filter(|(_, f)| {
                f.geometry
                    .as_ref()
                    .is_none_or(|g| seen.insert(signature(g)))
            })
            .map(|(i, _)| i)
            .collect()
    };
    let mut i = 0;
    l.features.retain(|_| {
        i += 1;
        keep.contains(&(i - 1))
    });
    r.note(format!("Usunięte powtórzenia: {}", all - l.features.len()));
    Ok(l)
}

/// Błąd, numery obiektów, pole i kształt.
type Fault = (&'static str, usize, Option<usize>, Option<f64>, Geometry);

/// Kontrola pokrycia terenu.
pub fn check(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let want = texts(&r.args["bledy"]);
    let on = |k: &str| want.iter().any(|w| w == k);
    let (smallest, near) = (r.number("najmniejsze"), r.number("tolerancja"));
    let mut found: Vec<Fault> = Vec::new();
    let bad = topology::validity(&l);
    let ok = bad.schema.len() - 2;
    let invalid: Vec<usize> = (0..l.features.len())
        .filter(|i| bad.features[*i].attributes.get(ok) == Some(&FieldValue::Boolean(false)))
        .collect();
    if on("geometria") {
        for &i in &invalid {
            if let Some(g) = &l.features[i].geometry {
                found.push(("niepoprawna geometria", i, None, None, g.clone()));
            }
        }
    }
    let good = topology::make_valid(&l).map_err(err)?;
    if on("nakladanie") {
        let p = crate::join::Placed::new(&good);
        let list = crate::join::pairs(&p, &p, "nachodzi", 0.0, r.stop)?;
        for (i, hits) in list.iter().enumerate() {
            for &j in hits.iter().filter(|j| **j > i) {
                let shape = |k: usize| good.features[k].geometry.as_ref().map(to_geo);
                if let (
                    Some(geo::Geometry::MultiPolygon(a)),
                    Some(geo::Geometry::MultiPolygon(b)),
                ) = (shape(i), shape(j))
                {
                    for g in from_geo(&a.intersection(&b))
                        .iter()
                        .flat_map(terrio::ops::vector_filter::explode)
                    {
                        let area = measure(&g).0;
                        if area > 0.0 && area >= smallest {
                            found.push(("nakładanie", i, Some(j), Some(area), g));
                        }
                    }
                }
            }
        }
    }
    if on("luki") {
        let whole = topology::dissolve(&good, &[]).map_err(err)?;
        let shapes = crate::join::Placed::new(&good);
        for part in whole
            .features
            .iter()
            .filter_map(|f| f.geometry.as_ref())
            .flat_map(terrio::ops::vector_filter::explode)
        {
            let Geometry::Polygon { interiors, .. } = part else {
                continue;
            };
            for h in interiors {
                let g = Geometry::Polygon {
                    exterior: h,
                    interiors: Vec::new(),
                };
                let area = measure(&g).0;
                if area > 0.0 && area >= smallest {
                    // Obiekt przy luce, żeby dało się ją znaleźć w tabeli.
                    let mut one = blank(&l);
                    push(&mut one, Some(g.clone()), Vec::new());
                    let p = crate::join::Placed::new(&one);
                    let next = crate::join::pairs(&p, &shapes, "odleglosc", 1e-3, r.stop)?;
                    let i = next[0].first().copied().unwrap_or(0);
                    found.push(("luka", i, None, Some(area), g));
                }
            }
        }
    }
    if on("wierzcholki") {
        let (segs, of): (Vec<Seg>, Vec<usize>) = l
            .features
            .iter()
            .enumerate()
            .flat_map(|(i, f)| {
                f.geometry
                    .iter()
                    .flat_map(segments)
                    .map(move |s| (s, i))
                    .collect::<Vec<_>>()
            })
            .unzip();
        let index = Index::new(&segs);
        let mut corners: Vec<Nodes> = Vec::new();
        for f in &l.features {
            let mut n = Nodes::default();
            for (a, b) in f.geometry.iter().flat_map(segments) {
                n.id(a);
                n.id(b);
            }
            corners.push(n);
        }
        for (i, c) in corners.iter().enumerate() {
            if i % 256 == 0 && (r.stop)() {
                return Err(CANCELLED.into());
            }
            for p in &c.at {
                let mut done = HashSet::from([i]);
                for k in index.near(*p, *p, near) {
                    let j = of[k];
                    if !done.contains(&j)
                        && dist(graph::project(*p, &segs[k]).0, *p) <= near
                        && corners[j].find(*p).is_none()
                    {
                        done.insert(j);
                        let g = Geometry::Point(coord(*p));
                        found.push(("wierzchołek bez pary", i, Some(j), None, g));
                    }
                }
            }
        }
    }
    let areas = r.text("postac") == "obszary";
    let mut out = blank(&l);
    columns(
        &mut out,
        &[
            ("blad", FieldType::Text),
            ("obiekt", FieldType::Integer),
            ("drugi", FieldType::Integer),
            ("pow_m2", FieldType::Float),
        ],
    );
    let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
    for (what, i, j, area, g) in found {
        *counts.entry(what).or_default() += 1;
        let g = if !areas {
            crate::join::inner_point(&g).or_else(|| {
                g.all_coords()
                    .first()
                    .map(|c| Geometry::Point(coord(at(c))))
            })
        } else if area.is_some() {
            Some(g)
        } else {
            continue;
        };
        push(
            &mut out,
            g,
            vec![
                FieldValue::Text(what.into()),
                FieldValue::Integer(i as i64 + 1),
                j.map_or(FieldValue::Null, |j| FieldValue::Integer(j as i64 + 1)),
                area.map_or(FieldValue::Null, |a| FieldValue::Float(round(a))),
            ],
        );
    }
    if counts.is_empty() {
        return Err("Nie znaleziono żadnych błędów.".into());
    }
    let list: Vec<String> = counts.iter().map(|(k, n)| format!("{k}: {n}")).collect();
    r.note(list.join(", "));
    Ok(out)
}

pub fn vertices(g: &Geometry) -> bool {
    g.all_coords()
        .iter()
        .all(|c| c.x.is_finite() && c.y.is_finite())
}

/// Przelicza warstwę do innego układu. Obiekty poza jego zakresem odpadają; zwraca ich liczbę.
pub fn reproject(l: &mut Layer, from: u32, to: u32) -> Result<usize, String> {
    l.set_crs_wkt(None);
    l.set_crs_epsg(Some(to));
    if from == to {
        return Ok(0);
    }
    let crs = |c: u32| pikieta_geo::Crs::epsg(c).map_err(|_| format!("Nieznany układ EPSG:{c}."));
    let t = pikieta_geo::Transform::new(&crs(from)?, &crs(to)?).map_err(|e| e.to_string())?;
    let all = l.features.len();
    let schema = l.schema.clone();
    l.features.retain_mut(|f: &mut Feature| {
        f.attributes.resize(schema.len(), FieldValue::Null);
        let Some(g) = f.geometry.take() else {
            return true;
        };
        f.geometry = remap(&g, &|c, _| {
            let mut xy: Vec<(f64, f64)> = c.iter().map(|c| (c.x, c.y)).collect();
            if t.points(&mut xy).is_err() {
                xy.fill((f64::NAN, f64::NAN));
            }
            c.into_iter()
                .zip(xy)
                .map(|(mut c, p)| {
                    (c.x, c.y) = p;
                    c
                })
                .collect()
        })
        .filter(vertices);
        f.geometry.is_some()
    });
    Ok(all - l.features.len())
}

/// Obszar warstwy jako GeoJSON, do przycinania rastra.
pub fn area(l: &Layer) -> Result<serde_json::Value, String> {
    let whole = topology::dissolve(l, &[]).map_err(err)?;
    let mut all = Vec::new();
    for g in geometry::singleparts(&whole)
        .features
        .iter()
        .filter_map(|f| f.geometry.as_ref())
    {
        let rings: Vec<Vec<P>> = paths(g)
            .iter()
            .map(|r| r.iter().map(at).collect())
            .collect();
        if !rings.is_empty() {
            all.push(rings);
        }
    }
    Ok(serde_json::json!({ "type": "MultiPolygon", "coordinates": all }))
}
