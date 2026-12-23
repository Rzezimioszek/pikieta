//! Edycja topologiczna: zmiana wierzchołków jednego obiektu przeniesiona na obiekty, które mają te same
//! wierzchołki albo ten sam odcinek granicy. Pracuje na GeoJSON-ie w układzie mapy, więc działa tak samo
//! dla GML i pozostałych formatów.

use serde_json::{json, Value};

/// Wierzchołek: wschód, północ i ewentualna wysokość.
type P = Vec<f64>;

/// Różnica, którą daje sam zapis współrzędnych z czterema miejscami po przecinku.
const SAME: f64 = 1.5e-4;

fn near(a: &[f64], b: &[f64], tol: f64) -> bool {
    (a[0] - b[0]).hypot(a[1] - b[1]) <= tol
}

/// Ciąg wierzchołków; pierścień bez powtórzonego pierwszego.
#[derive(Debug, Clone, PartialEq)]
struct Path {
    ring: bool,
    at: Vec<P>,
}

fn point(v: &Value) -> Option<P> {
    let p: Vec<f64> = v
        .as_array()?
        .iter()
        .map(Value::as_f64)
        .collect::<Option<_>>()?;
    (p.len() >= 2).then_some(p)
}

/// Przechodzi po ciągach wierzchołków geometrii i zapisuje to, co zwróci `f`.
fn each(g: &mut Value, f: &mut dyn FnMut(Path) -> Option<Path>) -> Option<()> {
    if let Some(list) = g["geometries"].as_array_mut() {
        return list.iter_mut().try_for_each(|x| each(x, f));
    }
    let kind = g["type"].as_str()?.to_string();
    let c = &mut g["coordinates"];
    let mut path = |v: &mut Value, ring: bool| -> Option<()> {
        let mut at: Vec<P> = v.as_array()?.iter().map(point).collect::<Option<_>>()?;
        if ring && at.len() > 1 && near(&at[0], &at[at.len() - 1], 1e-9) {
            at.pop();
        }
        let old = Path { ring, at };
        if let Some(mut new) = f(old) {
            if ring {
                new.at.extend(new.at.first().cloned());
            }
            *v = json!(new.at);
        }
        Some(())
    };
    match kind.as_str() {
        "Point" => {
            let mut one = json!([c.take()]);
            path(&mut one, false)?;
            *c = one[0].take();
            Some(())
        }
        // Wierzchołki wielopunktu nie są połączone, więc każdy jest osobnym ciągiem.
        "MultiPoint" => c.as_array_mut()?.iter_mut().try_for_each(|p| {
            let mut one = json!([p.take()]);
            path(&mut one, false)?;
            *p = one[0].take();
            Some(())
        }),
        "LineString" => path(c, false),
        "MultiLineString" => c
            .as_array_mut()?
            .iter_mut()
            .try_for_each(|l| path(l, false)),
        "Polygon" => c.as_array_mut()?.iter_mut().try_for_each(|r| path(r, true)),
        "MultiPolygon" => c
            .as_array_mut()?
            .iter_mut()
            .try_for_each(|p| p.as_array_mut()?.iter_mut().try_for_each(|r| path(r, true))),
        _ => None,
    }
}

fn paths(g: &Value) -> Option<Vec<Path>> {
    let mut out = Vec::new();
    each(&mut g.clone(), &mut |p| {
        out.push(p);
        None
    })?;
    Some(out)
}

/// Zmiana jednego obiektu.
#[derive(Debug, Default, PartialEq)]
pub(crate) struct Change {
    /// Przesunięte wierzchołki: skąd, dokąd.
    moves: Vec<(P, P)>,
    /// Dodane albo usunięte: dawny i nowy ciąg, oba razem z niezmienionymi końcami.
    swaps: Vec<(Vec<P>, Vec<P>)>,
}

impl Change {
    /// Porównuje geometrię przed zmianą i po niej. Zmiana liczby części albo pierścieni nie przenosi się na sąsiadów.
    pub(crate) fn between(before: &Value, after: &Value) -> Option<Self> {
        let (a, b) = (paths(before)?, paths(after)?);
        let mut out = Change::default();
        if a.len() != b.len() || a.iter().zip(&b).any(|(a, b)| a.ring != b.ring) {
            return Some(out);
        }
        for (a, b) in a.iter().zip(&b) {
            let ring = a.ring;
            let (a, b) = (&a.at, &b.at);
            let short = a.len().min(b.len());
            let same = |(p, q): &(&P, &P)| near(p, q, SAME);
            let head = a.iter().zip(b).take_while(same).count();
            let tail = a
                .iter()
                .rev()
                .zip(b.iter().rev())
                .take(short - head)
                .take_while(same)
                .count();
            let (old, new) = (&a[head..a.len() - tail], &b[head..b.len() - tail]);
            if old.len() == new.len() {
                let moved = old.iter().zip(new).filter(|x| !same(x));
                out.moves.extend(moved.map(|(p, q)| (p.clone(), q.clone())));
                continue;
            }
            // Niezmienione wierzchołki po obu stronach; w pierścieniu także przez jego początek.
            let prev = match head {
                0 if ring && tail > 0 => a.last(),
                0 => None,
                n => Some(&a[n - 1]),
            };
            let next = match tail {
                0 if ring && head > 0 => a.first(),
                0 => None,
                n => Some(&a[a.len() - n]),
            };
            if let (Some(p), Some(n)) = (prev, next) {
                let whole = |m: &[P]| {
                    let mut v = vec![p.clone()];
                    v.extend_from_slice(m);
                    v.push(n.clone());
                    v
                };
                out.swaps.push((whole(old), whole(new)));
            }
        }
        Some(out)
    }

    /// Miejsca, w których muszą mieć wierzchołek obiekty do zmiany.
    pub(crate) fn places(&self) -> Vec<[f64; 2]> {
        let m = self.moves.iter().map(|m| &m.0);
        m.chain(self.swaps.iter().flat_map(|s| &s.0))
            .map(|p| [p[0], p[1]])
            .collect()
    }

    /// Przenosi zmianę na geometrię innego obiektu.
    pub(crate) fn apply(&self, g: &Value, tol: f64) -> Applied {
        let mut g = g.clone();
        let (mut touched, mut left, mut broken) = (false, false, false);
        let ok = each(&mut g, &mut |mut path| {
            let mut changed = false;
            for (old, new) in &self.swaps {
                let back = |v: &Vec<P>| v.iter().rev().cloned().collect::<Vec<_>>();
                if swap(&mut path, old, new, tol) || swap(&mut path, &back(old), &back(new), tol) {
                    changed = true;
                } else {
                    // Usunięty wierzchołek zostaje tam, gdzie łączy także inne granice.
                    let gone = &old[1..old.len() - 1];
                    left |= gone.iter().any(|o| path.at.iter().any(|p| near(p, o, tol)));
                }
            }
            for p in &mut path.at {
                if let Some((_, to)) = self.moves.iter().find(|(from, _)| near(p, from, tol)) {
                    p[..2].copy_from_slice(&to[..2]);
                    changed = true;
                }
            }
            if !changed {
                return None;
            }
            // Wierzchołek przesunięty na sąsiedni: zostaje jeden.
            let size = path.at.len();
            if size > 1 {
                path.at.dedup_by(|a, b| near(a, b, 1e-9));
                if path.ring && near(&path.at[0], &path.at[path.at.len() - 1], 1e-9) {
                    path.at.pop();
                }
                broken |= path.at.len() < if path.ring { 3 } else { 2 };
            }
            touched = true;
            Some(path)
        });
        match () {
            () if ok.is_none() || broken => Applied::Broken,
            () if touched => Applied::Changed(g, left),
            () if left => Applied::Left,
            () => Applied::Untouched,
        }
    }
}

#[derive(Debug, PartialEq)]
pub(crate) enum Applied {
    Untouched,
    /// Nowa geometria; `true`, gdy w innym miejscu usunięty wierzchołek został.
    Changed(Value, bool),
    /// Obiekt ma usunięty wierzchołek, ale potrzebny także innej granicy.
    Left,
    /// Zmiana zwinęłaby pierścień albo linię.
    Broken,
}

/// Zastępuje w ciągu fragment `old` fragmentem `new`; oba zaczynają się i kończą tymi samymi wierzchołkami.
fn swap(path: &mut Path, old: &[P], new: &[P], tol: f64) -> bool {
    let (n, k) = (path.at.len(), old.len());
    if n < k {
        return false;
    }
    let last = if path.ring { n } else { n + 1 - k };
    let Some(i) = (0..last).find(|&i| (0..k).all(|j| near(&path.at[(i + j) % n], &old[j], tol)))
    else {
        return false;
    };
    let (a, b) = (path.at[i].clone(), path.at[(i + k - 1) % n].clone());
    let middle = new[1..new.len() - 1].iter().map(|p| {
        let mut p = p[..2].to_vec();
        if let (Some(za), Some(zb)) = (a.get(2), b.get(2)) {
            let (da, db) = (
                (p[0] - a[0]).hypot(p[1] - a[1]),
                (p[0] - b[0]).hypot(p[1] - b[1]),
            );
            p.push(za + (zb - za) * da / (da + db).max(1e-9));
        }
        p
    });
    if i + k <= n {
        path.at.splice(i + 1..i + k - 1, middle);
    } else {
        // Fragment przechodzi przez początek pierścienia: początkiem zostaje pierwszy niezmieniony wierzchołek.
        let end = (i + k - 1) % n;
        let mut out: Vec<P> = path.at[end..=i].to_vec();
        out.extend(middle);
        path.at = out;
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn square(x: f64, y: f64) -> Value {
        json!({ "type": "Polygon", "coordinates": [[[x, y], [x, y + 10.0], [x + 10.0, y + 10.0], [x + 10.0, y], [x, y]]] })
    }
    fn changed(c: &Change, g: &Value) -> Value {
        match c.apply(g, 1e-3) {
            Applied::Changed(g, _) => g["coordinates"].clone(),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn moved_vertex_goes_to_every_object() {
        let a = square(0.0, 0.0);
        let mut b = a.clone();
        b["coordinates"][0][2] = json!([11.0, 12.0]);
        let c = Change::between(&a, &b).unwrap();
        assert_eq!(c.places(), vec![[10.0, 10.0]]);
        // Sąsiad przez bok, sąsiad przez narożnik (początek pierścienia), punkt graniczny i linia z wysokością.
        let right = json!([[
            [11.0, 12.0],
            [20.0, 10.0],
            [20.0, 0.0],
            [10.0, 0.0],
            [11.0, 12.0]
        ]]);
        let g = json!({ "type": "Polygon", "coordinates": [[[10.0, 10.0], [20.0, 10.0], [20.0, 0.0], [10.0, 0.0], [10.0, 10.0]]] });
        assert_eq!(changed(&c, &g), right);
        assert_eq!(changed(&c, &square(10.0, 10.0))[0][4], json!([11.0, 12.0]));
        let g = json!({ "type": "Point", "coordinates": [10.0004, 10.0, 105.5] });
        assert_eq!(changed(&c, &g), json!([11.0, 12.0, 105.5]));
        let g = json!({ "type": "MultiPoint", "coordinates": [[1.0, 1.0], [10.0, 10.0]] });
        assert_eq!(changed(&c, &g), json!([[1.0, 1.0], [11.0, 12.0]]));
        let g = json!({ "type": "GeometryCollection", "geometries": [{ "type": "LineString", "coordinates": [[10.0, 10.0], [30.0, 30.0]] }] });
        assert!(matches!(c.apply(&g, 1e-3), Applied::Changed(..)));
        assert_eq!(c.apply(&square(30.0, 0.0), 1e-3), Applied::Untouched);
    }

    #[test]
    fn added_and_removed_vertices_follow_the_shared_edge() {
        let a = square(0.0, 0.0);
        for (edge, new) in [(3, json!([10.0, 4.0])), (4, json!([5.0, 0.5]))] {
            let mut b = a.clone();
            b["coordinates"][0]
                .as_array_mut()
                .unwrap()
                .insert(edge, new.clone());
            let c = Change::between(&a, &b).unwrap();
            let next = if edge == 3 {
                square(10.0, 0.0)
            } else {
                square(0.0, -10.0)
            };
            let ring = changed(&c, &next)[0].clone();
            assert_eq!(ring.as_array().unwrap().len(), 6);
            assert!(ring.as_array().unwrap().contains(&new));
            assert_eq!(ring[0], ring[5]);
            // Usunięcie wraca do kwadratu, a przy styku trzech granic wierzchołek zostaje.
            let d = Change::between(&b, &a).unwrap();
            let g = json!({ "type": "Polygon", "coordinates": [ring] });
            let back = changed(&d, &g)[0].as_array().unwrap().len();
            assert_eq!(back, 5);
            let line = json!({ "type": "LineString", "coordinates": [new, [50.0, 50.0]] });
            assert_eq!(d.apply(&line, 1e-3), Applied::Left);
        }
        // Wierzchołek na początku pierścienia i odcinek przechodzący przez początek sąsiada.
        let mut b = a.clone();
        b["coordinates"][0] = json!([[0.0, 10.0], [10.0, 10.0], [10.0, 0.0], [0.0, 10.0]]);
        let c = Change::between(&a, &b).unwrap();
        let g = json!({ "type": "Polygon", "coordinates": [[[0.0, 0.0], [10.0, 0.0], [-9.0, -9.0], [0.0, 10.0], [0.0, 0.0]]] });
        assert_eq!(
            changed(&c, &g),
            json!([[[10.0, 0.0], [-9.0, -9.0], [0.0, 10.0], [10.0, 0.0]]])
        );
    }

    #[test]
    fn heights_and_collapsed_rings() {
        let a = square(0.0, 0.0);
        let mut b = a.clone();
        b["coordinates"][0]
            .as_array_mut()
            .unwrap()
            .insert(3, json!([10.0, 5.0]));
        let c = Change::between(&a, &b).unwrap();
        let g = json!({ "type": "LineString", "coordinates": [[10.0, 0.0, 100.0], [10.0, 10.0, 110.0]] });
        assert_eq!(changed(&c, &g)[1], json!([10.0, 5.0, 105.0]));

        let mut b = a.clone();
        b["coordinates"][0][2] = json!([10.0, 0.0]);
        let c = Change::between(&a, &b).unwrap();
        let g = json!({ "type": "Polygon", "coordinates": [[[10.0, 10.0], [20.0, 0.0], [10.0, 0.0], [10.0, 10.0]]] });
        assert_eq!(c.apply(&g, 1e-3), Applied::Broken);
        // Inna liczba pierścieni: sąsiedzi zostają.
        let mut b = a.clone();
        b["coordinates"].as_array_mut().unwrap().push(json!([
            [1.0, 1.0],
            [2.0, 1.0],
            [2.0, 2.0],
            [1.0, 1.0]
        ]));
        assert_eq!(Change::between(&a, &b).unwrap(), Change::default());
    }
}
