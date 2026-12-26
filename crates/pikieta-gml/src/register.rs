//! Działki ewidencyjne z pliku EGiB i zmiany między dwoma stanami ewidencji (wykaz zmian danych ewidencyjnych).
//!
//! Klasoużytki czytane są z elementów, a nie z atrybutów pokazywanych w tabeli: tam kilka klasoużytków jednej działki
//! łączy się w jeden tekst i nie wiadomo, która klasa należy do którego użytku.

use crate::geometry::P;
use crate::xml::Element;
use crate::GmlDocument;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};

const PARCEL: &str = "EGB_DzialkaEwidencyjna";
/// Najmniejsza różnica pola, którą widać w ewidencji: 1 m² w hektarach.
const HA: f64 = 1e-4;

fn child<'a>(e: &'a Element, name: &str) -> Option<&'a Element> {
    e.elements().find(|c| c.local_name() == name)
}
fn text(e: &Element, name: &str) -> String {
    child(e, name).map_or(String::new(), |c| c.text().trim().to_string())
}
/// Pole w hektarach; jednostkę podaje `uom`, a bez niej ewidencja używa hektarów.
fn hectares(e: &Element, name: &str) -> Option<f64> {
    let c = child(e, name)?;
    let v: f64 = c.text().trim().replace(',', ".").parse().ok()?;
    Some(match c.attr("uom").as_deref() {
        Some("m2" | "m²" | "m") => v / 10_000.0,
        _ => v,
    })
}

impl GmlDocument {
    /// Działki warstwy: `[{i, id, kw, jr, pole, uzytki: [{ofu, ozu, ozk, pole}], ring}]`, pola w hektarach.
    pub fn parcels(&self) -> Value {
        let groups: HashMap<&str, String> = (0..self.features.len())
            .filter(|&i| {
                self.features[i]
                    .class
                    .starts_with("EGB_JednostkaRejestrowa")
            })
            .filter_map(|i| {
                let id = text(self.element(i)?, "idJednostkiRejestrowej");
                (!id.is_empty()).then_some((self.features[i].id.as_str(), id))
            })
            .collect();
        let list = self.features.iter().enumerate().filter_map(|(i, f)| {
            if f.class != PARCEL || self.is_deleted(i) {
                return None;
            }
            let e = self.element(i)?;
            // Element nazywa się różnie w kolejnych wersjach schematu, a zawartość jest ta sama.
            let uses: Vec<Value> = e
                .elements()
                .filter(|c| c.local_name().to_lowercase().starts_with("klasouzytek"))
                .filter_map(|c| c.elements().next())
                .map(|k| json!({ "ofu": text(k, "OFU"), "ozu": text(k, "OZU"), "ozk": text(k, "OZK"), "pole": hectares(k, "powierzchnia") }))
                .collect();
            let unit = e
                .elements()
                .filter(|c| c.local_name().starts_with("JRG"))
                .find_map(|c| c.attr_local("href"))
                .and_then(|h| groups.get(h.trim_start_matches('#')).cloned())
                .unwrap_or_default();
            let ring = f.geometry.as_ref().and_then(|g| g.rings().first().map(|r| (*r).clone()));
            Some(json!({
                "i": i, "id": text(e, "idDzialki"), "kw": text(e, "numerKW"), "jr": unit,
                "pole": hectares(e, "poleEwidencyjne"), "uzytki": uses, "ring": ring,
            }))
        });
        json!({ "srs": self.srs(), "dzialki": list.collect::<Vec<_>>() })
    }
}

struct Parcel<'a> {
    v: &'a Value,
    id: &'a str,
    ring: Vec<P>,
}

fn read(v: &Value) -> Result<Vec<Parcel<'_>>, String> {
    v["dzialki"]
        .as_array()
        .ok_or("brak listy działek")?
        .iter()
        .map(|p| {
            let ring = p["ring"].as_array().map_or(Vec::new(), |r| {
                r.iter()
                    .filter_map(|q| Some([q[0].as_f64()?, q[1].as_f64()?]))
                    .collect()
            });
            Ok(Parcel {
                v: p,
                id: p["id"].as_str().unwrap_or(""),
                ring,
            })
        })
        .collect()
}

fn inside(ring: &[P], p: P) -> bool {
    let mut c = false;
    for (a, b) in ring.iter().zip(ring.iter().cycle().skip(1)) {
        if (a[1] > p[1]) != (b[1] > p[1])
            && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]
        {
            c = !c;
        }
    }
    c
}

/// Punkt na pewno wewnątrz: środek najdłuższego odcinka poziomej prostej w połowie wysokości.
fn interior(ring: &[P]) -> Option<P> {
    let (lo, hi) = ring
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), p| {
            (a.min(p[1]), b.max(p[1]))
        });
    // Połowa wysokości może trafić w wierzchołek; ułamek jest celowo nierówny.
    let y = lo + (hi - lo) * 0.499_137;
    let mut xs: Vec<f64> = ring
        .iter()
        .zip(ring.iter().cycle().skip(1))
        .filter(|(a, b)| (a[1] > y) != (b[1] > y))
        .map(|(a, b)| a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]))
        .collect();
    xs.sort_by(f64::total_cmp);
    xs.as_chunks::<2>()
        .0
        .iter()
        .max_by(|p, q| (p[1] - p[0]).total_cmp(&(q[1] - q[0])))
        .map(|p| [(p[0] + p[1]) / 2.0, y])
}

fn same_ring(a: &[P], b: &[P]) -> bool {
    // Obrys może zaczynać się w innym wierzchołku albo mieć przeciwny kierunek: porównujemy zbiory punktów.
    let near = |p: &P, r: &[P]| r.iter().any(|q| (p[0] - q[0]).hypot(p[1] - q[1]) < 0.005);
    a.iter().all(|p| near(p, b)) && b.iter().all(|p| near(p, a))
}

type Uses = BTreeMap<(String, String, String), f64>;
fn uses(v: &Value) -> Uses {
    let mut out = Uses::new();
    for u in v["uzytki"].as_array().into_iter().flatten() {
        let s = |k: &str| u[k].as_str().unwrap_or("").to_string();
        *out.entry((s("ofu"), s("ozu"), s("ozk"))).or_default() +=
            u["pole"].as_f64().unwrap_or(0.0);
    }
    out
}

/// Zmiany działek między stanami `old` i `new` (wyniki [`GmlDocument::parcels`]).
///
/// Wynik: `zmiany` `[{rodzaj, przed, po, roznica, co, uwagi}]` (działki bez pola `ring`), liczby działek i bez zmian.
/// Działki, które zniknęły i powstały, łączy położenie: podział, połączenie albo jedno i drugie.
pub fn changes(old: &Value, new: &Value) -> Result<Value, String> {
    let code = |v: &Value| v["srs"].as_str().and_then(crate::epsg_from_srs);
    if let (Some(a), Some(b)) = (code(old), code(new)) {
        if a != b {
            return Err(format!("Warstwy są w różnych układach (EPSG:{a} i EPSG:{b}). Porównaj pliki w tym samym układzie."));
        }
    }
    let (a, b) = (read(old)?, read(new)?);
    if a.is_empty() || b.is_empty() {
        return Err("Jedna z warstw nie ma działek ewidencyjnych (EGB_DzialkaEwidencyjna).".into());
    }
    let index = |l: &[Parcel]| -> HashMap<String, usize> {
        l.iter()
            .enumerate()
            .rev()
            .map(|(i, p)| (p.id.to_string(), i))
            .collect()
    };
    let (ia, ib) = (index(&a), index(&b));

    let mut same = 0;
    let mut out: Vec<(String, Value)> = Vec::new();
    for p in &a {
        let Some(&j) = ib.get(p.id) else { continue };
        let q = &b[j];
        let mut what: Vec<&str> = Vec::new();
        let area = |v: &Value| v["pole"].as_f64().unwrap_or(0.0);
        if (area(p.v) - area(q.v)).abs() > HA / 2.0 {
            what.push("pole");
        }
        let (u, w) = (uses(p.v), uses(q.v));
        if u.len() != w.len()
            || u.iter()
                .any(|(k, x)| w.get(k).is_none_or(|y| (x - y).abs() > HA / 2.0))
        {
            what.push("użytki");
        }
        if p.v["kw"] != q.v["kw"] {
            what.push("księga wieczysta");
        }
        if p.v["jr"] != q.v["jr"] {
            what.push("jednostka rejestrowa");
        }
        if !same_ring(&p.ring, &q.ring) {
            what.push("granice");
        }
        if what.is_empty() {
            same += 1;
        } else {
            out.push((p.id.to_string(), group("zmiana", &[p], &[q], &what)));
        }
    }

    // Działki usunięte i nowe: krawędź, gdy punkt wnętrza jednej leży w drugiej.
    let gone: Vec<&Parcel> = a.iter().filter(|p| !ib.contains_key(p.id)).collect();
    let made: Vec<&Parcel> = b.iter().filter(|p| !ia.contains_key(p.id)).collect();
    let mut root: Vec<usize> = (0..gone.len() + made.len()).collect();
    fn find(root: &mut [usize], mut i: usize) -> usize {
        while root[i] != i {
            root[i] = root[root[i]];
            i = root[i];
        }
        i
    }
    let points: Vec<Option<P>> = gone
        .iter()
        .chain(&made)
        .map(|p| interior(&p.ring))
        .collect();
    for i in 0..gone.len() {
        for (j, m) in made.iter().enumerate() {
            let k = gone.len() + j;
            if points[k].is_some_and(|p| inside(&gone[i].ring, p))
                || points[i].is_some_and(|p| inside(&m.ring, p))
            {
                let (x, y) = (find(&mut root, i), find(&mut root, k));
                root[y] = x;
            }
        }
    }
    let mut parts: BTreeMap<usize, (Vec<&Parcel>, Vec<&Parcel>)> = BTreeMap::new();
    for i in 0..root.len() {
        let g = parts.entry(find(&mut root, i)).or_default();
        if i < gone.len() {
            g.0.push(gone[i]);
        } else {
            g.1.push(made[i - gone.len()]);
        }
    }
    for (before, after) in parts.into_values() {
        let kind = match (before.len(), after.len()) {
            (0, _) => "nowa działka",
            (_, 0) => "działka usunięta",
            (1, 1) => "zmiana numeru",
            (1, _) => "podział",
            (_, 1) => "połączenie",
            _ => "połączenie i podział",
        };
        let first = before.first().or(after.first()).map_or("", |p| p.id);
        out.push((first.to_string(), group(kind, &before, &after, &[])));
    }
    out.sort_by_key(|x| natural(&x.0));
    Ok(
        json!({ "przed": a.len(), "po": b.len(), "bez_zmian": same, "zmiany": out.into_iter().map(|o| o.1).collect::<Vec<_>>() }),
    )
}

/// Numery działek w kolejności liczb: 9 przed 10, 12/2 przed 12/10.
fn natural(s: &str) -> Vec<(String, u64)> {
    let mut out = Vec::new();
    let mut rest = s;
    while !rest.is_empty() {
        let n = rest
            .find(|c: char| c.is_ascii_digit())
            .unwrap_or(rest.len());
        let (word, tail) = rest.split_at(n);
        let m = tail
            .find(|c: char| !c.is_ascii_digit())
            .unwrap_or(tail.len());
        out.push((word.to_string(), tail[..m].parse().unwrap_or(0)));
        rest = &tail[m..];
    }
    out
}

fn group(kind: &str, before: &[&Parcel], after: &[&Parcel], what: &[&str]) -> Value {
    let strip = |l: &[&Parcel]| -> Vec<Value> {
        l.iter()
            .map(|p| {
                let mut v = p.v.clone();
                if let Some(m) = v.as_object_mut() {
                    m.remove("ring");
                }
                v
            })
            .collect()
    };
    let total = |l: &[&Parcel]| {
        l.iter()
            .map(|p| p.v["pole"].as_f64().unwrap_or(0.0))
            .sum::<f64>()
    };
    let diff = ((total(after) - total(before)) / HA).round() * HA;
    let mut notes: Vec<String> = Vec::new();
    if !before.is_empty() && !after.is_empty() && kind != "zmiana" && diff != 0.0 {
        notes.push(format!("suma pól zmienia się o {:+.4} ha", diff));
    }
    for p in after {
        let (sum, area) = (uses(p.v).values().sum::<f64>(), p.v["pole"].as_f64());
        match area {
            None => notes.push(format!("{}: brak pola ewidencyjnego", p.id)),
            Some(a) if (sum - a).abs() > HA / 2.0 => notes.push(format!(
                "{}: suma klasoużytków {sum:.4} ha zamiast {a:.4} ha",
                p.id
            )),
            _ => {}
        }
    }
    json!({ "rodzaj": kind, "przed": strip(before), "po": strip(after), "roznica": diff, "co": what, "uwagi": notes })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `(numer, księga, pole, klasoużytki, prostokąt [N0, E0, N1, E1])`.
    type Row<'a> = (
        &'a str,
        &'a str,
        &'a str,
        &'a [(&'a str, &'a str, &'a str)],
        [f64; 4],
    );
    fn file(rows: &[Row]) -> GmlDocument {
        let mut s = String::from("<gml:FeatureCollection xmlns:gml=\"http://www.opengis.net/gml/3.2\" xmlns:egb=\"urn:egb\" xmlns:xlink=\"http://www.w3.org/1999/xlink\"><gml:featureMember><egb:EGB_JednostkaRejestrowaGruntow gml:id=\"J1\"><egb:idJednostkiRejestrowej>1_2.0001.G7</egb:idJednostkiRejestrowej></egb:EGB_JednostkaRejestrowaGruntow></gml:featureMember>");
        for (id, kw, area, uses, [a, b, c, d]) in rows {
            let u: String = uses.iter().map(|(ofu, class, ha)| {
                let c = if class.is_empty() { String::new() } else { format!("<egb:OZU>{ofu}</egb:OZU><egb:OZK>{class}</egb:OZK>") };
                format!("<egb:klasouzytek><egb:EGB_Klasouzytek><egb:OFU>{ofu}</egb:OFU>{c}<egb:powierzchnia uom=\"ha\">{ha}</egb:powierzchnia></egb:EGB_Klasouzytek></egb:klasouzytek>")
            }).collect();
            s += &format!("<gml:featureMember><egb:EGB_DzialkaEwidencyjna gml:id=\"D{id}\"><egb:idDzialki>1_2.0001.{id}</egb:idDzialki><egb:geometria><gml:Polygon srsName=\"urn:ogc:def:crs:EPSG::2178\"><gml:exterior><gml:LinearRing><gml:posList>{a} {b} {c} {b} {c} {d} {a} {d} {a} {b}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></egb:geometria><egb:numerKW>{kw}</egb:numerKW><egb:poleEwidencyjne uom=\"ha\">{area}</egb:poleEwidencyjne>{u}<egb:JRG2 xlink:href=\"J1\"/></egb:EGB_DzialkaEwidencyjna></gml:featureMember>");
        }
        GmlDocument::parse(&(s + "</gml:FeatureCollection>")).unwrap()
    }
    const N: f64 = 5_788_000.0;
    const E: f64 = 7_500_000.0;

    #[test]
    fn division_merge_and_changed_attributes_are_grouped() {
        let old = file(&[
            (
                "1",
                "K1",
                "1.0000",
                &[("R", "IVa", "0.7000"), ("B", "", "0.3000")],
                [N, E, N + 100.0, E + 100.0],
            ),
            (
                "2",
                "K2",
                "0.5000",
                &[("R", "IVa", "0.5000")],
                [N, E + 100.0, N + 100.0, E + 150.0],
            ),
            (
                "3",
                "K3",
                "0.5000",
                &[("R", "IVa", "0.5000")],
                [N, E + 150.0, N + 100.0, E + 200.0],
            ),
            (
                "9",
                "K9",
                "0.1000",
                &[("R", "V", "0.1000")],
                [N + 200.0, E, N + 210.0, E + 100.0],
            ),
            (
                "10",
                "K9",
                "0.1000",
                &[("R", "V", "0.1000")],
                [N + 210.0, E, N + 220.0, E + 100.0],
            ),
        ]);
        let new = file(&[
            (
                "1/1",
                "K1",
                "0.4000",
                &[("R", "IVa", "0.4000")],
                [N, E, N + 40.0, E + 100.0],
            ),
            (
                "1/2",
                "K1",
                "0.6001",
                &[("R", "IVa", "0.3001"), ("B", "", "0.2900")],
                [N + 40.0, E, N + 100.0, E + 100.0],
            ),
            (
                "4",
                "K2",
                "1.0000",
                &[("R", "IVa", "1.0000")],
                [N, E + 100.0, N + 100.0, E + 200.0],
            ),
            (
                "9",
                "K8",
                "0.1000",
                &[("R", "V", "0.0400"), ("Bp", "", "0.0600")],
                [N + 200.0, E, N + 210.0, E + 100.0],
            ),
            (
                "10",
                "K9",
                "0.1000",
                &[("R", "V", "0.1000")],
                [N + 210.0, E, N + 220.0, E + 100.0],
            ),
        ]);
        assert_eq!(old.parcels()["dzialki"][0]["jr"], "1_2.0001.G7");
        assert_eq!(
            old.parcels()["dzialki"][0]["uzytki"][1],
            json!({ "ofu": "B", "ozu": "", "ozk": "", "pole": 0.3 })
        );
        let r = changes(&old.parcels(), &new.parcels()).unwrap();
        assert_eq!(
            (&r["przed"], &r["po"], &r["bez_zmian"]),
            (&json!(5), &json!(5), &json!(1))
        );
        let z = r["zmiany"].as_array().unwrap();
        let kinds: Vec<&str> = z.iter().map(|z| z["rodzaj"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["podział", "połączenie", "zmiana"]);
        assert_eq!(z[0]["po"].as_array().unwrap().len(), 2);
        assert_eq!(
            z[0]["uwagi"],
            json!([
                "suma pól zmienia się o +0.0001 ha",
                "1_2.0001.1/2: suma klasoużytków 0.5901 ha zamiast 0.6001 ha"
            ])
        );
        assert_eq!(z[1]["przed"][1]["id"], "1_2.0001.3");
        assert_eq!(z[1]["uwagi"], json!([]));
        assert_eq!(z[2]["co"], json!(["użytki", "księga wieczysta"]));
        assert_eq!(z[2]["przed"][0].get("ring"), None);
    }

    #[test]
    fn moved_border_new_and_missing_parcels_and_wrong_input() {
        let old = file(&[
            (
                "1",
                "",
                "1.0000",
                &[("R", "V", "1.0000")],
                [N, E, N + 100.0, E + 100.0],
            ),
            (
                "5",
                "",
                "1.0000",
                &[("R", "V", "1.0000")],
                [N, E + 500.0, N + 100.0, E + 600.0],
            ),
        ]);
        let new = file(&[
            (
                "1",
                "",
                "1.0000",
                &[("R", "V", "1.0000")],
                [N, E, N + 100.02, E + 100.0],
            ),
            (
                "7",
                "",
                "1.0000",
                &[("R", "V", "1.0000")],
                [N, E + 900.0, N + 100.0, E + 950.0],
            ),
        ]);
        let r = changes(&old.parcels(), &new.parcels()).unwrap();
        let got: Vec<(&str, &str)> = r["zmiany"]
            .as_array()
            .unwrap()
            .iter()
            .map(|z| {
                (
                    z["rodzaj"].as_str().unwrap(),
                    z["co"][0].as_str().unwrap_or(""),
                )
            })
            .collect();
        assert_eq!(
            got,
            [
                ("zmiana", "granice"),
                ("działka usunięta", ""),
                ("nowa działka", "")
            ]
        );
        assert!(changes(&old.parcels(), &json!({ "dzialki": [] }))
            .unwrap_err()
            .contains("nie ma działek"));
        let mut other = new.parcels();
        other["srs"] = json!("EPSG:2180");
        assert!(changes(&old.parcels(), &other)
            .unwrap_err()
            .contains("różnych układach"));
        assert!(natural("a.9") < natural("a.10") && natural("a.12/2") < natural("a.12/10"));
    }
}
