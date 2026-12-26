//! Średnie z powtórzonych pomiarów i porównanie dwóch zbiorów punktów. Dane i wyniki w JSON, w metrach.

use serde_json::{json, Value};
use std::collections::HashMap;

struct Pt {
    id: String,
    x: f64,
    y: f64,
    h: Option<f64>,
    code: String,
}

fn points(v: &Value) -> Result<Vec<Pt>, String> {
    v.as_array()
        .ok_or("brak listy punktów")?
        .iter()
        .map(|p| {
            let id = match &p["id"] {
                Value::String(s) => s.trim().to_string(),
                Value::Number(n) => n.to_string(),
                _ => String::new(),
            };
            let num = |k: &str| p[k].as_f64().filter(|v| v.is_finite());
            let (Some(x), Some(y)) = (num("x"), num("y")) else {
                return Err(format!("{id}: brak współrzędnych"));
            };
            Ok(Pt {
                id,
                x,
                y,
                h: num("h"),
                code: p["kod"].as_str().unwrap_or("").trim().to_string(),
            })
        })
        .collect()
}

/// Średnia i błąd średni pojedynczego pomiaru; błąd tylko przy co najmniej dwóch.
fn mean(v: &[f64]) -> Option<(f64, Option<f64>)> {
    let n = v.len() as f64;
    // Od pierwszej wartości: współrzędne mają siedem cyfr przed przecinkiem.
    let base = *v.first()?;
    let m = base + v.iter().map(|x| x - base).sum::<f64>() / n;
    let s =
        (v.len() > 1).then(|| (v.iter().map(|x| (x - m).powi(2)).sum::<f64>() / (n - 1.0)).sqrt());
    Some((m, s))
}

/// Średnie punktów o tym samym numerze. Wejście: `punkty` `[{id, x, y, h, kod}]`, `tolerancja` i `tolerancja_h` [m].
///
/// Wynik dla każdego numeru, w kolejności pojawienia się: `n`, średnie `x`, `y`, `h`, błędy średnie średniej
/// `mx`, `my`, `mh`, odległości pomiarów od średniej `dl` i `dh` oraz `poza`: numery pomiarów poza tolerancją.
pub fn average_json(v: &Value) -> Result<Value, String> {
    let all = points(&v["punkty"])?;
    let (tol, tol_h) = (v["tolerancja"].as_f64(), v["tolerancja_h"].as_f64());
    let mut order: Vec<&str> = Vec::new();
    let mut groups: HashMap<&str, Vec<usize>> = HashMap::new();
    for (i, p) in all.iter().enumerate() {
        groups
            .entry(&p.id)
            .or_insert_with(|| {
                order.push(&p.id);
                Vec::new()
            })
            .push(i);
    }
    let out: Vec<Value> = order
        .iter()
        .map(|id| {
            let list: Vec<&Pt> = groups[id].iter().map(|&i| &all[i]).collect();
            let of = |f: fn(&Pt) -> Option<f64>| {
                mean(&list.iter().filter_map(|p| f(p)).collect::<Vec<_>>())
            };
            let (x, y, h) = (of(|p| Some(p.x)), of(|p| Some(p.y)), of(|p| p.h));
            let (Some((mx, sx)), Some((my, sy))) = (x, y) else {
                return Value::Null;
            };
            let root = |s: Option<f64>, n: usize| s.map(|s| s / (n as f64).sqrt());
            let dl: Vec<f64> = list.iter().map(|p| (p.x - mx).hypot(p.y - my)).collect();
            let dh: Vec<Option<f64>> = list.iter().map(|p| Some(p.h? - h?.0)).collect();
            let bad: Vec<usize> = (0..list.len())
                .filter(|&i| {
                    tol.is_some_and(|t| dl[i] > t)
                        || tol_h.is_some_and(|t| dh[i].is_some_and(|d| d.abs() > t))
                })
                .map(|i| groups[id][i])
                .collect();
            let mut codes: Vec<&str> = Vec::new();
            for p in &list {
                if !p.code.is_empty() && !codes.contains(&p.code.as_str()) {
                    codes.push(&p.code);
                }
            }
            json!({
                "id": id, "n": list.len(), "x": mx, "y": my, "h": h.map(|h| h.0),
                "mx": root(sx, list.len()), "my": root(sy, list.len()),
                "mh": h.and_then(|h| root(h.1, list.iter().filter(|p| p.h.is_some()).count())),
                "dl": dl, "dh": dh, "poza": bad, "kody": codes, "pomiary": groups[id],
            })
        })
        .collect();
    Ok(json!({ "punkty": out }))
}

/// Porównanie zbiorów `a` (dane porównywane z) i `b` (kontrola): różnice `b − a`. `wedlug`: `numer` albo
/// `polozenie` z `promien` [m] (każdy punkt najwyżej w jednej parze, najbliższe najpierw).
///
/// Wynik: `pary` z różnicami, numery bez pary i ocena: średnie różnice, błąd średni różnicy położenia i wysokości,
/// największa różnica oraz błąd średni położenia punktu przy równej dokładności obu pomiarów.
pub fn compare_json(v: &Value) -> Result<Value, String> {
    let (a, b) = (points(&v["a"])?, points(&v["b"])?);
    let mut pairs: Vec<(usize, usize)> = Vec::new();
    if v["wedlug"] == "polozenie" {
        let r = v["promien"]
            .as_f64()
            .filter(|r| *r > 0.0)
            .ok_or("podaj promień wyszukiwania większy od zera")?;
        let cell = |p: &Pt| ((p.x / r).floor() as i64, (p.y / r).floor() as i64);
        let mut grid: HashMap<(i64, i64), Vec<usize>> = HashMap::new();
        for (i, p) in b.iter().enumerate() {
            grid.entry(cell(p)).or_default().push(i);
        }
        let mut near: Vec<(f64, usize, usize)> = Vec::new();
        for (i, p) in a.iter().enumerate() {
            let (cx, cy) = cell(p);
            for key in (-1..=1).flat_map(|dx| (-1..=1).map(move |dy| (cx + dx, cy + dy))) {
                for &j in grid.get(&key).into_iter().flatten() {
                    let d = (b[j].x - p.x).hypot(b[j].y - p.y);
                    if d <= r {
                        near.push((d, i, j));
                    }
                }
            }
        }
        near.sort_by(|p, q| p.0.total_cmp(&q.0));
        let (mut used_a, mut used_b) = (vec![false; a.len()], vec![false; b.len()]);
        for (_, i, j) in near {
            if !used_a[i] && !used_b[j] {
                (used_a[i], used_b[j]) = (true, true);
                pairs.push((i, j));
            }
        }
        pairs.sort_unstable();
    } else {
        let mut by: HashMap<&str, usize> = HashMap::new();
        for (j, p) in b.iter().enumerate() {
            if by.insert(&p.id, j).is_some() {
                return Err(format!("Numer {} jest w drugim zbiorze więcej niż raz. Najpierw uśrednij powtórzone pomiary.", p.id));
            }
        }
        let mut seen: HashMap<&str, ()> = HashMap::new();
        for (i, p) in a.iter().enumerate() {
            if seen.insert(&p.id, ()).is_some() {
                return Err(format!("Numer {} jest w pierwszym zbiorze więcej niż raz. Najpierw uśrednij powtórzone pomiary.", p.id));
            }
            if let Some(&j) = by.get(p.id.as_str()) {
                pairs.push((i, j));
            }
        }
    }
    let d: Vec<(f64, f64, Option<f64>)> = pairs
        .iter()
        .map(|&(i, j)| {
            (
                b[j].x - a[i].x,
                b[j].y - a[i].y,
                b[j].h.zip(a[i].h).map(|(p, q)| p - q),
            )
        })
        .collect();
    let dh: Vec<f64> = d.iter().filter_map(|d| d.2).collect();
    let rms = |v: &[f64]| {
        (!v.is_empty()).then(|| (v.iter().map(|x| x * x).sum::<f64>() / v.len() as f64).sqrt())
    };
    let dl: Vec<f64> = d.iter().map(|d| d.0.hypot(d.1)).collect();
    let list: Vec<Value> = pairs
        .iter()
        .zip(&d)
        .zip(&dl)
        .map(|((&(i, j), d), l)| {
            json!({ "a": a[i].id, "b": b[j].id, "ia": i, "ib": j, "dx": d.0, "dy": d.1, "dl": l, "dh": d.2, "kod_a": a[i].code, "kod_b": b[j].code })
        })
        .collect();
    let rest = |all: &[Pt], k: fn(&(usize, usize)) -> usize| -> Vec<String> {
        let mut used = vec![false; all.len()];
        pairs.iter().for_each(|p| used[k(p)] = true);
        all.iter()
            .zip(used)
            .filter(|(_, u)| !u)
            .map(|(p, _)| p.id.clone())
            .collect()
    };
    let avg = |v: Vec<f64>| mean(&v).map(|m| m.0);
    let worst = (0..dl.len()).max_by(|&i, &j| dl[i].total_cmp(&dl[j]));
    let m = rms(&dl);
    Ok(json!({
        "pary": list, "tylko_a": rest(&a, |p| p.0), "tylko_b": rest(&b, |p| p.1),
        "ocena": {
            "n": dl.len(), "dx": avg(d.iter().map(|d| d.0).collect()), "dy": avg(d.iter().map(|d| d.1).collect()), "dh": avg(dh.clone()),
            "ml": m, "mh": rms(&dh), "mp": m.map(|m| m / 2f64.sqrt()), "najwieksza": worst.map(|i| json!({ "para": i, "dl": dl[i] })),
        }
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeated_points_are_averaged_with_errors_and_outliers() {
        let v = json!({ "tolerancja": 0.03, "tolerancja_h": 0.05, "punkty": [
            { "id": "1", "x": 5_788_000.00, "y": 7_500_000.00, "h": 100.00, "kod": "g" },
            { "id": 2, "x": 1.0, "y": 2.0, "h": null },
            { "id": "1", "x": 5_788_000.02, "y": 7_500_000.02, "h": 100.02, "kod": "k" },
            { "id": "1", "x": 5_788_000.10, "y": 7_500_000.01, "h": null },
        ]});
        let r = average_json(&v).unwrap();
        let p = &r["punkty"][0];
        let f = |k: &str| p[k].as_f64().unwrap();
        assert_eq!((p["id"].as_str(), p["n"].as_u64()), (Some("1"), Some(3)));
        assert!((f("x") - 5_788_000.04).abs() < 1e-7 && (f("y") - 7_500_000.01).abs() < 1e-7);
        assert!((f("h") - 100.01).abs() < 1e-9);
        // Odchylenia −4, −2, +6 cm: błąd pojedynczego 5,2915 cm, średniej 3,0551 cm.
        assert!((f("mx") - 0.030_550_5).abs() < 1e-6, "{p}");
        assert!((f("mh") - 0.01).abs() < 1e-6);
        assert_eq!(p["poza"], json!([0, 3]));
        assert_eq!(p["kody"], json!(["g", "k"]));
        assert_eq!(r["punkty"][1]["mx"], Value::Null);
        assert!(
            average_json(&json!({ "punkty": [{ "id": "7", "x": 1.0 }] }))
                .unwrap_err()
                .contains('7')
        );
    }

    #[test]
    fn sets_are_compared_by_number_and_by_position() {
        let a = json!([{ "id": "1", "x": 0.0, "y": 0.0, "h": 10.0 }, { "id": "2", "x": 10.0, "y": 0.0 }, { "id": "9", "x": 50.0, "y": 50.0 }]);
        let b = json!([{ "id": "2", "x": 10.03, "y": 0.04 }, { "id": "1", "x": 0.0, "y": -0.01, "h": 10.02 }, { "id": "8", "x": 50.0, "y": 50.02 }]);
        let r = compare_json(&json!({ "a": a, "b": b })).unwrap();
        assert_eq!(r["pary"].as_array().unwrap().len(), 2);
        assert_eq!(
            (&r["tylko_a"], &r["tylko_b"]),
            (&json!(["9"]), &json!(["8"]))
        );
        let f = |v: &Value| v.as_f64().unwrap();
        assert!((f(&r["pary"][1]["dl"]) - 0.05).abs() < 1e-9);
        assert!((f(&r["ocena"]["ml"]) - (0.0026f64 / 2.0).sqrt()).abs() < 1e-9);
        assert!((f(&r["ocena"]["dh"]) - 0.02).abs() < 1e-9);
        assert_eq!(r["ocena"]["najwieksza"]["para"], 1);
        let r = compare_json(&json!({ "a": a, "b": b, "wedlug": "polozenie", "promien": 0.045 }))
            .unwrap();
        // Punkt 2 jest 5 cm dalej, poza promieniem, a 9 i 8 tworzą parę mimo innych numerów.
        assert_eq!(r["pary"][1]["b"], "8");
        assert_eq!(r["tylko_a"], json!(["2"]));
        let twice = json!([{ "id": "1", "x": 0.0, "y": 0.0 }, { "id": "1", "x": 0.0, "y": 0.0 }]);
        assert!(compare_json(&json!({ "a": twice, "b": b }))
            .unwrap_err()
            .contains("uśrednij"));
    }
}
