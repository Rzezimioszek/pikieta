//! Trasy po sieci linii (drogi, przewody, cieki): najkrótsza droga, najbliższy cel, zasięg i spójność sieci.
//!
//! Węzłem jest każdy wierzchołek linii. Linie łączą się we wspólnych wierzchołkach i tam, gdzie koniec jednej
//! leży na drugiej (w granicy tolerancji), a na życzenie także w każdym przecięciu. Punkty dołączają do
//! najbliższego miejsca sieci.

use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap};

use terrio::{Feature, FieldType, FieldValue, Geometry, Layer};

use crate::graph::{crossings, dist, project, Index, Seg, P, SNAP};
use crate::shape::{at, blank, columns, coord, gather, paths, push, round, segments, text, values};
use crate::{err, join, Run, CANCELLED};

/// Węzły z tolerancją: punkt bliższy niż `tol` od węzła jest tym węzłem.
struct Nodes {
    at: Vec<P>,
    tol: f64,
    cells: HashMap<(i64, i64), Vec<usize>>,
}
impl Nodes {
    fn new(tol: f64) -> Self {
        Nodes {
            at: Vec::new(),
            tol,
            cells: HashMap::new(),
        }
    }
    fn id(&mut self, p: P) -> usize {
        let cell = |v: f64| (v / self.tol).floor() as i64;
        let (i, j) = (cell(p[0]), cell(p[1]));
        let near = (-1..=1)
            .flat_map(|a| (-1..=1).map(move |b| (i + a, j + b)))
            .filter_map(|c| self.cells.get(&c))
            .flatten()
            .map(|&n| (n, dist(self.at[n], p)))
            .filter(|(_, d)| *d <= self.tol)
            .min_by(|a, b| a.1.total_cmp(&b.1));
        if let Some((n, _)) = near {
            return n;
        }
        self.at.push(p);
        self.cells
            .entry((i, j))
            .or_default()
            .push(self.at.len() - 1);
        self.at.len() - 1
    }
}

/// Krawędź: węzły, długość i koszt w obie strony (nieskończony: przejazdu nie ma).
struct Edge {
    ends: [usize; 2],
    length: f64,
    cost: [f64; 2],
}

/// Dołączenie punktu do sieci.
#[derive(Clone, Copy)]
struct Stop {
    node: usize,
    /// Odległość punktu od sieci.
    away: f64,
}

/// Dołączenia punktów z każdej z podanych list; `None`: za daleko od sieci.
type Stops = Vec<Vec<Option<Stop>>>;

struct Net {
    at: Vec<P>,
    edges: Vec<Edge>,
    /// Krawędzie wychodzące z węzła: numer krawędzi i kierunek (0: od pierwszego końca).
    out: Vec<Vec<(u32, u8)>>,
    time: bool,
}

#[derive(PartialEq)]
struct Next(f64, usize);
impl Eq for Next {}
impl Ord for Next {
    fn cmp(&self, o: &Self) -> Ordering {
        o.0.total_cmp(&self.0).then(o.1.cmp(&self.1))
    }
}
impl PartialOrd for Next {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}

/// Koszty dojścia od punktów startu.
struct Tree {
    cost: Vec<f64>,
    /// Krawędź, którą się przyszło, i kierunek.
    from: Vec<Option<(u32, u8)>>,
    /// Start, od którego jest najbliżej.
    owner: Vec<u32>,
}

impl Net {
    /// Buduje sieć i dołącza punkty z każdej z list. Punkt dalej niż `odleglosc` nie ma dołączenia.
    fn build(r: &mut Run, lines: &Layer, points: &[&[P]]) -> Result<(Net, Stops), String> {
        let time = r.text("koszt") == "czas";
        let speed = r.number("predkosc");
        let speeds = if time && !r.text("pole_predkosci").is_empty() {
            let f = r.field(lines, "pole_predkosci")?;
            join::numbers(lines, f)
        } else {
            vec![None; lines.features.len()]
        };
        if time && speed <= 0.0 {
            return Err("Prędkość musi być większa od zera.".into());
        }
        let ways: Vec<[bool; 2]> = if r.text("pole_kierunku").is_empty() {
            vec![[true, true]; lines.features.len()]
        } else {
            let f = r.field(lines, "pole_kierunku")?;
            let (one, back) = (r.text("w_przod").trim(), r.text("w_tyl").trim());
            lines
                .features
                .iter()
                .map(|x| match text(&values(lines, x)[f]) {
                    Some(v) if !one.is_empty() && v.trim() == one => [true, false],
                    Some(v) if !back.is_empty() && v.trim() == back => [false, true],
                    _ => [true, true],
                })
                .collect()
        };
        let tol = r.number("tolerancja").max(SNAP);
        let (mut segs, mut owner, mut tips): (Vec<Seg>, Vec<usize>, Vec<P>) = Default::default();
        for (i, f) in lines.features.iter().enumerate() {
            let Some(g) = &f.geometry else { continue };
            for s in segments(g) {
                segs.push(s);
                owner.push(i);
            }
            for p in paths(g) {
                tips.extend([at(&p[0]), at(&p[p.len() - 1])]);
            }
        }
        if segs.is_empty() {
            return Err("Sieć nie ma linii.".into());
        }
        let index = Index::new(&segs);
        let mut cuts: Vec<Vec<P>> = vec![Vec::new(); segs.len()];
        // Koniec linii na innej linii: tam jest skrzyżowanie.
        for t in &tips {
            for i in index.near(*t, *t, tol) {
                if dist(project(*t, &segs[i]).0, *t) <= tol {
                    cuts[i].push(*t);
                }
            }
        }
        if r.flag("przeciecia") {
            for i in 0..segs.len() {
                if i % 1024 == 0 && (r.stop)() {
                    return Err(CANCELLED.into());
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
        }
        let far = r.number("odleglosc");
        let mut lost = 0;
        let joined: Vec<Vec<Option<(P, f64)>>> = points
            .iter()
            .map(|list| {
                list.iter()
                    .map(|p| {
                        let (i, d) = index.closest(*p, &segs)?;
                        if far > 0.0 && d > far {
                            lost += 1;
                            return None;
                        }
                        let q = project(*p, &segs[i]).0;
                        cuts[i].push(q);
                        Some((q, d))
                    })
                    .collect()
            })
            .collect();
        if lost > 0 {
            r.note(format!("Punkty za daleko od sieci, pominięte: {lost}"));
        }
        let mut nodes = Nodes::new(tol);
        for s in &segs {
            nodes.id(s.0);
            nodes.id(s.1);
        }
        let mut edges = Vec::new();
        for (i, s) in segs.iter().enumerate() {
            let mut on: Vec<(f64, usize)> = cuts[i]
                .iter()
                .chain([&s.0, &s.1])
                .map(|p| (project(*p, s).1, nodes.id(*p)))
                .collect();
            on.sort_by(|a, b| a.0.total_cmp(&b.0));
            on.dedup_by_key(|x| x.1);
            let f = owner[i];
            // Minuty na metr albo metry.
            let unit = if time {
                0.06 / speeds[f].filter(|v| *v > 0.0).unwrap_or(speed)
            } else {
                1.0
            };
            for w in on.windows(2) {
                let ends = [w[0].1, w[1].1];
                let length = dist(nodes.at[ends[0]], nodes.at[ends[1]]);
                let cost = ways[f].map(|ok| if ok { length * unit } else { f64::INFINITY });
                edges.push(Edge { ends, length, cost });
            }
        }
        let stops = joined
            .into_iter()
            .map(|l| {
                l.into_iter()
                    .map(|s| {
                        s.map(|(q, away)| Stop {
                            node: nodes.id(q),
                            away,
                        })
                    })
                    .collect()
            })
            .collect();
        let mut out = vec![Vec::new(); nodes.at.len()];
        for (i, e) in edges.iter().enumerate() {
            for way in [0u8, 1] {
                if e.cost[way as usize].is_finite() {
                    out[e.ends[way as usize]].push((i as u32, way));
                }
            }
        }
        Ok((
            Net {
                at: nodes.at,
                edges,
                out,
                time,
            },
            stops,
        ))
    }

    /// Dijkstra od wielu startów naraz; kończy się na koszcie `limit` albo po dojściu do wszystkich `goals`.
    fn reach(&self, starts: &[usize], limit: f64, goals: &[usize]) -> Tree {
        let n = self.at.len();
        let mut t = Tree {
            cost: vec![f64::INFINITY; n],
            from: vec![None; n],
            owner: vec![u32::MAX; n],
        };
        let mut left: std::collections::HashSet<usize> = goals.iter().copied().collect();
        let mut heap = BinaryHeap::new();
        for (i, &s) in starts.iter().enumerate() {
            if t.cost[s] > 0.0 {
                t.cost[s] = 0.0;
                t.owner[s] = i as u32;
                heap.push(Next(0.0, s));
            }
        }
        while let Some(Next(c, a)) = heap.pop() {
            if c > t.cost[a] {
                continue;
            }
            if !goals.is_empty() {
                left.remove(&a);
                if left.is_empty() {
                    break;
                }
            }
            for &(i, way) in &self.out[a] {
                let e = &self.edges[i as usize];
                let (b, sum) = (e.ends[1 - way as usize], c + e.cost[way as usize]);
                if sum < t.cost[b] && sum <= limit {
                    t.cost[b] = sum;
                    t.from[b] = Some((i, way));
                    t.owner[b] = t.owner[a];
                    heap.push(Next(sum, b));
                }
            }
        }
        t
    }

    /// Droga do węzła: wierzchołki od startu i długość; `None`, gdy nie ma dojścia.
    fn path(&self, t: &Tree, to: usize) -> Option<(Vec<P>, f64)> {
        if !t.cost[to].is_finite() {
            return None;
        }
        let (mut line, mut length, mut n) = (vec![self.at[to]], 0.0, to);
        while let Some((i, way)) = t.from[n] {
            let e = &self.edges[i as usize];
            length += e.length;
            n = e.ends[way as usize];
            line.push(self.at[n]);
        }
        line.reverse();
        Some((line, length))
    }

    /// Minuty przejazdu; `Null`, gdy kosztem jest długość.
    fn minutes(&self, cost: f64) -> FieldValue {
        if self.time {
            FieldValue::Float(round(cost))
        } else {
            FieldValue::Null
        }
    }
}

fn line(p: &[P]) -> Option<Geometry> {
    (p.len() > 1).then(|| Geometry::LineString(p.iter().map(|p| coord(*p)).collect()))
}

/// Punkty warstwy i ich nazwy: z pola albo kolejne numery.
fn places(r: &Run, l: &Layer, field: &str) -> Result<(Vec<P>, Vec<String>), String> {
    let by = if r.text(field).is_empty() {
        None
    } else {
        Some(r.field(l, field)?)
    };
    let (mut p, mut names) = (Vec::new(), Vec::new());
    for (i, f) in l.features.iter().enumerate() {
        let name = by
            .and_then(|k| text(&values(l, f)[k]))
            .unwrap_or_else(|| (i + 1).to_string());
        for c in f.geometry.iter().flat_map(|g| g.all_coords()) {
            p.push(at(c));
            names.push(name.clone());
        }
    }
    Ok((p, names))
}

const ROUTE: [(&str, FieldType); 5] = [
    ("od", FieldType::Text),
    ("do", FieldType::Text),
    ("dlugosc", FieldType::Float),
    ("czas_min", FieldType::Float),
    ("poza_siecia", FieldType::Float),
];

/// Trasa przez punkty w kolejności warstwy albo w najkrótszej, a także od pierwszego do każdego z pozostałych.
pub fn route(r: &mut Run) -> Result<Layer, String> {
    let (lines, points) = (r.layer("warstwa")?, r.layer("punkty")?);
    let (p, names) = places(r, &points, "nazwa")?;
    if p.len() < 2 {
        return Err("Trasa potrzebuje co najmniej dwóch punktów.".into());
    }
    let (net, stops) = Net::build(r, &lines, &[&p])?;
    let there: Vec<usize> = (0..p.len()).filter(|&i| stops[0][i].is_some()).collect();
    let stop = |i: usize| stops[0][i].unwrap_or(Stop { node: 0, away: 0.0 });
    if there.len() < 2 {
        return Err("Za mało punktów leży przy sieci. Zwiększ największą odległość.".into());
    }
    let mode = r.text("kolejnosc").to_string();
    let back = r.flag("powrot") && mode != "gwiazda";
    let mut order = there;
    if mode == "najkrotsza" {
        if order.len() > 200 {
            return Err("Najkrótszą kolejność program szuka dla najwyżej 200 punktów.".into());
        }
        let nodes: Vec<usize> = order.iter().map(|&i| stop(i).node).collect();
        let mut cost = Vec::with_capacity(nodes.len());
        for &a in &nodes {
            if (r.stop)() {
                return Err(CANCELLED.into());
            }
            let t = net.reach(&[a], f64::INFINITY, &nodes);
            cost.push(nodes.iter().map(|&b| t.cost[b]).collect::<Vec<f64>>());
        }
        let seq = shortest_order(&cost, back);
        order = seq.into_iter().map(|k| order[k]).collect();
    }
    let mut legs: Vec<(usize, usize)> = if mode == "gwiazda" {
        order[1..].iter().map(|&b| (order[0], b)).collect()
    } else {
        order.windows(2).map(|w| (w[0], w[1])).collect()
    };
    if back {
        legs.extend(order.last().map(|&l| (l, order[0])));
    }
    let mut out = blank(&lines);
    columns(&mut out, &ROUTE);
    columns(&mut out, &[("nr", FieldType::Integer)]);
    let (mut none, mut sum, mut minutes) = (Vec::new(), 0.0, 0.0);
    let mut tree: Option<(usize, Tree)> = None;
    for (k, (a, b)) in legs.iter().enumerate() {
        if (r.stop)() {
            return Err(CANCELLED.into());
        }
        let (sa, sb) = (stop(*a), stop(*b));
        // Od jednego punktu do wielu: jedno liczenie wystarcza.
        if tree.as_ref().is_none_or(|(n, _)| *n != sa.node) {
            let goals = if mode == "gwiazda" {
                vec![]
            } else {
                vec![sb.node]
            };
            tree = Some((sa.node, net.reach(&[sa.node], f64::INFINITY, &goals)));
        }
        let Some((_, t)) = &tree else { continue };
        let Some((path, length)) = net.path(t, sb.node) else {
            none.push(format!("{} – {}", names[*a], names[*b]));
            continue;
        };
        sum += length;
        minutes += t.cost[sb.node];
        push(
            &mut out,
            line(&path),
            vec![
                FieldValue::Text(names[*a].clone()),
                FieldValue::Text(names[*b].clone()),
                FieldValue::Float(round(length)),
                net.minutes(t.cost[sb.node]),
                FieldValue::Float(round(sa.away + sb.away)),
                FieldValue::Integer(k as i64 + 1),
            ],
        );
        if mode != "gwiazda" {
            tree = None;
        }
    }
    if !none.is_empty() {
        let n = none.len();
        none.truncate(5);
        r.note(format!("Brak dojazdu ({n}): {}", none.join(", ")));
    }
    // Punkty w tym samym miejscu sieci: trasa bez długości nie ma linii.
    out.features.retain(|f| f.geometry.is_some());
    if mode != "gwiazda" {
        let time = if net.time {
            format!(", {} min", format!("{minutes:.1}").replace('.', ","))
        } else {
            String::new()
        };
        r.note(format!(
            "Razem {} km{time}",
            format!("{:.3}", sum / 1000.0).replace('.', ",")
        ));
    }
    Ok(out)
}

/// Kolejność odwiedzania od pierwszego punktu: najbliższy sąsiad poprawiany zamianami (2-opt i przestawianie).
/// Wynik jest bliski najkrótszemu, a dla najwyżej 9 punktów dokładny.
fn shortest_order(cost: &[Vec<f64>], back: bool) -> Vec<usize> {
    let n = cost.len();
    // Brak dojazdu kosztuje dużo, ale skończenie dużo: porównania dalej mają sens.
    let c = |a: usize, b: usize| cost[a][b].min(1e12);
    let total = |o: &[usize]| {
        o.windows(2).map(|w| c(w[0], w[1])).sum::<f64>()
            + if back { c(o[o.len() - 1], o[0]) } else { 0.0 }
    };
    if n <= 9 {
        let mut best = ((0..n).collect::<Vec<_>>(), f64::INFINITY);
        let mut o: Vec<usize> = (0..n).collect();
        permute(&mut o, 1, &mut |o| {
            let t = total(o);
            if t < best.1 {
                best = (o.to_vec(), t);
            }
        });
        return best.0;
    }
    let mut left: Vec<usize> = (1..n).collect();
    let mut o = vec![0];
    while !left.is_empty() {
        let a = o[o.len() - 1];
        let k = (0..left.len())
            .min_by(|i, j| c(a, left[*i]).total_cmp(&c(a, left[*j])))
            .unwrap_or(0);
        o.push(left.swap_remove(k));
    }
    let mut now = total(&o);
    loop {
        let before = now;
        for i in 1..n {
            for j in i..n {
                // Odwrócenie odcinka albo przeniesienie jednego punktu; koszty mogą zależeć od kierunku.
                let mut a = o.clone();
                a[i..=j].reverse();
                let mut b = o.clone();
                let x = b.remove(i);
                b.insert(j, x);
                let mut d = o.clone();
                let x = d.remove(j);
                d.insert(i, x);
                for t in [a, b, d] {
                    let v = total(&t);
                    if v < now - 1e-9 {
                        (o, now) = (t, v);
                    }
                }
            }
        }
        if now >= before - 1e-9 {
            return o;
        }
    }
}

fn permute(o: &mut [usize], k: usize, f: &mut dyn FnMut(&[usize])) {
    if k >= o.len() {
        return f(o);
    }
    for i in k..o.len() {
        o.swap(k, i);
        permute(o, k + 1, f);
        o.swap(k, i);
    }
}

/// Dla każdego punktu trasa do najbliższych celów.
pub fn nearest(r: &mut Run) -> Result<Layer, String> {
    let (lines, a, b) = (r.layer("warstwa")?, r.layer("punkty")?, r.layer("cele")?);
    let (pa, na) = places(r, &a, "nazwa")?;
    let (pb, nb) = places(r, &b, "nazwa_celu")?;
    let (net, stops) = Net::build(r, &lines, &[&pa, &pb])?;
    let many = r.number("ile").max(1.0) as usize;
    let limit = match r.number("najwyzej") {
        v if v > 0.0 => v,
        _ => f64::INFINITY,
    };
    let mut out = blank(&lines);
    columns(&mut out, &ROUTE);
    columns(&mut out, &[("kolejny", FieldType::Integer)]);
    let mut none = 0;
    for (i, s) in stops[0].iter().enumerate() {
        if (r.stop)() {
            return Err(CANCELLED.into());
        }
        let Some(s) = s else { continue };
        let t = net.reach(&[s.node], limit, &[]);
        let mut found: Vec<(f64, usize)> = stops[1]
            .iter()
            .enumerate()
            .filter_map(|(k, g)| Some((t.cost[(*g)?.node], k)))
            .filter(|(c, _)| c.is_finite())
            .collect();
        found.sort_by(|a, b| a.0.total_cmp(&b.0));
        none += usize::from(found.is_empty());
        for (k, (cost, g)) in found.into_iter().take(many).enumerate() {
            let Some(goal) = stops[1][g] else { continue };
            let Some((path, length)) = net.path(&t, goal.node) else {
                continue;
            };
            // Cel w tym samym miejscu sieci: linia zerowej długości, żeby wynik był pełny.
            let path = if path.len() == 1 {
                vec![path[0], path[0]]
            } else {
                path
            };
            push(
                &mut out,
                line(&path),
                vec![
                    FieldValue::Text(na[i].clone()),
                    FieldValue::Text(nb[g].clone()),
                    FieldValue::Float(round(length)),
                    net.minutes(cost),
                    FieldValue::Float(round(s.away + goal.away)),
                    FieldValue::Integer(k as i64 + 1),
                ],
            );
        }
    }
    if none > 0 {
        r.note(format!("Punkty bez dojazdu do celu: {none}"));
    }
    Ok(out)
}

/// Część sieci albo obszar, do którego da się dojść z punktów za podany koszt.
pub fn area(r: &mut Run) -> Result<Layer, String> {
    let (lines, points) = (r.layer("warstwa")?, r.layer("punkty")?);
    let (p, names) = places(r, &points, "nazwa")?;
    let mut steps: Vec<f64> = r
        .text("progi")
        .split([';', ' '])
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.trim().replace(',', ".").parse::<f64>())
        .collect::<Result<_, _>>()
        .map_err(|_| "Progi: podaj liczby rozdzielone średnikiem, np. 500; 1000.")?;
    steps.retain(|v| *v > 0.0 && v.is_finite());
    steps.sort_by(f64::total_cmp);
    steps.dedup();
    let Some(&most) = steps.last() else {
        return Err("Podaj co najmniej jeden próg większy od zera.".into());
    };
    let (net, stops) = Net::build(r, &lines, &[&p])?;
    let (nodes, kept): (Vec<usize>, Vec<usize>) = stops[0]
        .iter()
        .enumerate()
        .filter_map(|(i, s)| Some((s.as_ref()?.node, i)))
        .unzip();
    if nodes.is_empty() {
        return Err("Żaden punkt nie leży przy sieci. Zwiększ największą odległość.".into());
    }
    let shape = r.text("wynik") == "obszar";
    let mut out = blank(&lines);
    columns(
        &mut out,
        &[
            ("punkt", FieldType::Text),
            ("od", FieldType::Float),
            ("do", FieldType::Float),
            ("dlugosc", FieldType::Float),
        ],
    );
    // Podział: każdy fragment sieci należy do najbliższego punktu. Bez niego każdy punkt liczy się osobno.
    let runs: Vec<(Vec<usize>, Vec<usize>)> = if r.flag("podzial") {
        vec![(nodes, kept)]
    } else {
        nodes
            .into_iter()
            .zip(kept)
            .map(|(n, k)| (vec![n], vec![k]))
            .collect()
    };
    for (starts, who) in runs {
        if (r.stop)() {
            return Err(CANCELLED.into());
        }
        let t = net.reach(&starts, most, &[]);
        let mut parts: Vec<Vec<Vec<[P; 2]>>> = vec![vec![Vec::new(); steps.len()]; who.len()];
        for e in &net.edges {
            cover(&net, &t, e, most, &mut |owner, c0, c1, a, b| {
                split(&steps, c0, c1, a, b, &mut |k, seg| {
                    parts[owner as usize][k].push(seg);
                });
            });
        }
        for (i, bands) in parts.into_iter().enumerate() {
            let mut before: Vec<[P; 2]> = Vec::new();
            for (k, segs) in bands.into_iter().enumerate() {
                let length: f64 = segs.iter().map(|s| dist(s[0], s[1])).sum();
                let low = if k == 0 || shape { 0.0 } else { steps[k - 1] };
                let row = |len: f64| {
                    vec![
                        FieldValue::Text(names[who[i]].clone()),
                        FieldValue::Float(low),
                        FieldValue::Float(steps[k]),
                        FieldValue::Float(round(len)),
                    ]
                };
                if shape {
                    // Obszar do progu obejmuje też bliższe odcinki.
                    before.extend(segs);
                    let all: f64 = before.iter().map(|s| dist(s[0], s[1])).sum();
                    if let Some(g) = around(&before, r.number("wkleslosc"))? {
                        push(&mut out, Some(g), row(all));
                    }
                } else if !segs.is_empty() {
                    push(&mut out, chains(&segs), row(length));
                }
            }
        }
    }
    if shape {
        // Większe obszary pod spodem.
        out.features.reverse();
    }
    Ok(out)
}

/// Dojście wzdłuż krawędzi: wywołuje `f` dla każdego odcinka z jednym najbliższym startem i kosztami na końcach.
fn cover(net: &Net, t: &Tree, e: &Edge, limit: f64, f: &mut dyn FnMut(u32, f64, f64, P, P)) {
    let [a, b] = e.ends;
    let (ca, cb) = (t.cost[a], t.cost[b]);
    let (pa, pb) = (net.at[a], net.at[b]);
    let mid = |s: f64| [pa[0] + (pb[0] - pa[0]) * s, pa[1] + (pb[1] - pa[1]) * s];
    // Jak daleko (0–1) da się dojść od każdego końca.
    let go = |c: f64, w: f64| {
        if c.is_finite() && w.is_finite() && w > 0.0 {
            ((limit - c) / w).clamp(0.0, 1.0)
        } else {
            0.0
        }
    };
    let (w0, w1) = (e.cost[0], e.cost[1]);
    let (mut s0, mut s1) = (go(ca, w0), 1.0 - go(cb, w1));
    if s0 > s1 {
        // Spotkanie: ca + s·w0 = cb + (1−s)·w1.
        let m = ((cb + w1 - ca) / (w0 + w1)).clamp(s1, s0);
        (s0, s1) = (m, m);
    }
    if s0 > 0.0 {
        f(t.owner[a], ca, ca + s0 * w0, pa, mid(s0));
    }
    if s1 < 1.0 {
        f(t.owner[b], cb, cb + (1.0 - s1) * w1, pb, mid(s1));
    }
}

/// Dzieli odcinek na przedziały kosztu.
fn split(steps: &[f64], c0: f64, c1: f64, a: P, b: P, f: &mut dyn FnMut(usize, [P; 2])) {
    let at = |c: f64| {
        let s = if c1 > c0 { (c - c0) / (c1 - c0) } else { 1.0 };
        [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]
    };
    let mut from = (c0, a);
    for (k, &s) in steps.iter().enumerate() {
        if s <= from.0 {
            continue;
        }
        let to = if c1 <= s { (c1, b) } else { (s, at(s)) };
        if dist(from.1, to.1) > 0.0 {
            f(k, [from.1, to.1]);
        }
        if c1 <= s {
            return;
        }
        from = to;
    }
}

/// Odcinki połączone w jak najdłuższe linie.
fn chains(segs: &[[P; 2]]) -> Option<Geometry> {
    let mut nodes = Nodes::new(SNAP);
    let ends: Vec<[usize; 2]> = segs
        .iter()
        .map(|s| [nodes.id(s[0]), nodes.id(s[1])])
        .collect();
    let mut touch: Vec<Vec<usize>> = vec![Vec::new(); nodes.at.len()];
    for (i, e) in ends.iter().enumerate() {
        for n in e {
            touch[*n].push(i);
        }
    }
    let mut used = vec![false; segs.len()];
    let mut out = Vec::new();
    // Najpierw od końców i skrzyżowań, potem zamknięte pętle.
    let first: Vec<usize> = (0..touch.len()).filter(|n| touch[*n].len() != 2).collect();
    for start in first.into_iter().chain(0..nodes.at.len()) {
        while let Some(&i) = touch[start].iter().find(|i| !used[**i]) {
            let (mut n, mut path, mut e) = (start, vec![nodes.at[start]], i);
            loop {
                used[e] = true;
                n = if ends[e][0] == n {
                    ends[e][1]
                } else {
                    ends[e][0]
                };
                path.push(nodes.at[n]);
                match touch[n].iter().find(|i| !used[**i]) {
                    Some(&k) if touch[n].len() == 2 => e = k,
                    _ => break,
                }
            }
            out.extend(line(&path));
        }
    }
    gather(out)
}

/// Wielobok wokół odcinków.
fn around(segs: &[[P; 2]], ratio: f64) -> Result<Option<Geometry>, String> {
    // Długie odcinki dostają punkty pośrednie: wklęsła otoczka idzie po wierzchołkach.
    let total: f64 = segs.iter().map(|s| dist(s[0], s[1])).sum();
    let step = (total / 2000.0).max(1.0);
    let mut points = Vec::new();
    for [a, b] in segs {
        let n = (dist(*a, *b) / step).ceil().max(1.0) as usize;
        for i in 0..=n {
            let s = i as f64 / n as f64;
            points.push(coord([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]));
        }
    }
    let g = Geometry::MultiPoint(points);
    let h = if ratio >= 1.0 {
        terrio::ops::hull::convex_hull(&g)
    } else {
        terrio::ops::hull::concave_hull(&g, ratio, false)
    }
    .map_err(err)?;
    Ok((crate::shape::dim(&h) == Some(2)).then_some(h))
}

/// Części sieci, między którymi nie ma połączenia.
pub fn parts(r: &mut Run) -> Result<Layer, String> {
    let l = r.layer("warstwa")?;
    let (net, _) = Net::build(r, &l, &[])?;
    let mut nodes = Nodes::new(r.number("tolerancja").max(SNAP));
    let mut group: Vec<usize> = (0..net.at.len()).collect();
    fn root(g: &mut [usize], mut i: usize) -> usize {
        while g[i] != i {
            g[i] = g[g[i]];
            i = g[i];
        }
        i
    }
    for p in &net.at {
        nodes.id(*p);
    }
    for e in &net.edges {
        let (a, b) = (root(&mut group, e.ends[0]), root(&mut group, e.ends[1]));
        group[a.max(b)] = a.min(b);
    }
    let mut length: HashMap<usize, f64> = HashMap::new();
    for e in &net.edges {
        *length.entry(root(&mut group, e.ends[0])).or_default() += e.length;
    }
    let mut order: Vec<(usize, f64)> = length.into_iter().collect();
    order.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
    let rank: HashMap<usize, (usize, f64)> = order
        .iter()
        .enumerate()
        .map(|(i, (k, len))| (*k, (i + 1, *len)))
        .collect();
    let mut out = crate::shape::like(&l);
    columns(
        &mut out,
        &[
            ("czesc_sieci", FieldType::Integer),
            ("dlugosc_czesci", FieldType::Float),
        ],
    );
    for f in &l.features {
        let first = f.geometry.as_ref().and_then(|g| {
            let s = segments(g).into_iter().next()?;
            Some(nodes.id(s.0))
        });
        let Some((n, len)) = first
            .filter(|n| *n < group.len())
            .and_then(|n| rank.get(&root(&mut group, n)))
        else {
            continue;
        };
        let mut v = values(&l, f);
        v.extend([
            FieldValue::Integer(*n as i64),
            FieldValue::Float(round(*len)),
        ]);
        out.features.push(Feature {
            fid: f.fid,
            geometry: f.geometry.clone(),
            attributes: v,
        });
    }
    let all: f64 = order.iter().map(|o| o.1).sum();
    let biggest = order.first().map_or(0.0, |o| o.1);
    r.note(format!(
        "Części sieci: {}, największa ma {} % długości",
        order.len(),
        format!("{:.1}", 100.0 * biggest / all).replace('.', ",")
    ));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn order_of_many_points_is_close_to_the_circle() {
        // 24 punkty na okręgu w pomieszanej kolejności: najkrótsza droga zamknięta idzie po okręgu.
        let n = 24;
        let p: Vec<P> = (0..n)
            .map(|i| {
                let a = ((i * 7) % n) as f64 / n as f64 * std::f64::consts::TAU;
                [a.cos(), a.sin()]
            })
            .collect();
        let cost: Vec<Vec<f64>> = p
            .iter()
            .map(|a| p.iter().map(|b| dist(*a, *b)).collect())
            .collect();
        let o = shortest_order(&cost, true);
        let sum: f64 = (0..n).map(|i| cost[o[i]][o[(i + 1) % n]]).sum();
        let ring = n as f64 * 2.0 * (std::f64::consts::PI / n as f64).sin();
        assert!((sum - ring).abs() < 1e-9, "{sum} {ring}");
    }

    #[test]
    fn segments_join_into_long_lines() {
        let s = |a: f64, b: f64, c: f64, d: f64| [[a, b], [c, d]];
        // Litera T: trzy ramiona, jedno z dwóch odcinków.
        let g = chains(&[
            s(0.0, 0.0, 1.0, 0.0),
            s(2.0, 0.0, 1.0, 0.0),
            s(1.0, 0.0, 1.0, 1.0),
            s(1.0, 1.0, 1.0, 2.0),
        ]);
        let Some(Geometry::MultiLineString(l)) = g else {
            panic!("{g:?}")
        };
        assert_eq!(l.iter().map(Vec::len).max(), Some(3));
        assert_eq!(l.len(), 3);
    }
}
