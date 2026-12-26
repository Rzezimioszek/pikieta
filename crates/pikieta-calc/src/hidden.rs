//! Punkt niedostępny dla lustra: z tyczki z dwoma lustrami albo z pomiaru mimośrodowego.

use serde_json::{json, Value};

fn num(v: &Value, k: &str) -> Result<f64, String> {
    v[k].as_f64()
        .filter(|x| x.is_finite())
        .ok_or_else(|| format!("brak wartości „{k}”"))
}

/// Wejście `{sposob: "tyczka", a: {x, y, h}, b: {x, y, h}, do_punktu, ab?}`: lustra `a` i `b` (bliższe punktu)
/// leżą na prostej z punktem, `do_punktu` to odległość od `b`, a `ab` nominalna odległość luster do kontroli.
///
/// Wejście `{sposob: "mimosrod", stanowisko: {x, y}, cel: {x, y, h?}, dalej, w_prawo, wyzej}`: przesunięcia od
/// pomierzonego celu do punktu, patrząc ze stanowiska.
pub fn hidden_json(v: &Value) -> Result<Value, String> {
    if v["sposob"] == "mimosrod" {
        let (s, c) = (&v["stanowisko"], &v["cel"]);
        let (sx, sy, x, y) = (num(s, "x")?, num(s, "y")?, num(c, "x")?, num(c, "y")?);
        let d = (x - sx).hypot(y - sy);
        if d < 1e-6 {
            return Err("cel pokrywa się ze stanowiskiem".into());
        }
        let or0 = |k: &str| v[k].as_f64().unwrap_or(0.0);
        let (ux, uy) = ((x - sx) / d, (y - sy) / d);
        let (along, right) = (or0("dalej"), or0("w_prawo"));
        // X na północ, Y na wschód: w prawo od kierunku (ux, uy) jest (−uy, ux).
        return Ok(json!({
            "x": x + along * ux - right * uy,
            "y": y + along * uy + right * ux,
            "h": c["h"].as_f64().map(|h| h + or0("wyzej")),
        }));
    }
    let (a, b) = (&v["a"], &v["b"]);
    let p = |v: &Value, name: &str| -> Result<[f64; 3], String> {
        Ok([
            num(v, "x")?,
            num(v, "y")?,
            num(v, "h").map_err(|_| format!("lustro {name} nie ma wysokości"))?,
        ])
    };
    let (a, b) = (p(a, "A")?, p(b, "B")?);
    let to = num(v, "do_punktu")?;
    let d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    let len = d.iter().map(|x| x * x).sum::<f64>().sqrt();
    if len < 0.01 {
        return Err("lustra leżą w tym samym miejscu".into());
    }
    let q = |k: usize| b[k] + d[k] / len * to;
    Ok(
        json!({ "x": q(0), "y": q(1), "h": q(2), "ab": len, "odchylka": v["ab"].as_f64().map(|n| len - n) }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rod_extends_the_line_of_prisms_and_checks_their_distance() {
        let v = json!({ "sposob": "tyczka", "a": { "x": 100.0, "y": 200.0, "h": 51.0 }, "b": { "x": 100.3, "y": 200.4, "h": 49.8 }, "do_punktu": 0.65, "ab": 1.302 });
        let r = hidden_json(&v).unwrap();
        // |AB| = 1,3; punkt leży o połowę tego odcinka dalej.
        for (k, want) in [
            ("x", 100.45),
            ("y", 200.6),
            ("h", 49.2),
            ("ab", 1.3),
            ("odchylka", -0.002),
        ] {
            assert!((r[k].as_f64().unwrap() - want).abs() < 1e-9, "{k} {r}");
        }
        assert!(hidden_json(
            &json!({ "a": { "x": 0, "y": 0 }, "b": { "x": 0, "y": 0, "h": 1 }, "do_punktu": 1 })
        )
        .unwrap_err()
        .contains("lustro A"));
        assert!(hidden_json(&json!({ "a": { "x": 0, "y": 0, "h": 1 }, "b": { "x": 0, "y": 0, "h": 1 }, "do_punktu": 1 })).is_err());
    }

    #[test]
    fn offsets_follow_the_line_of_sight() {
        // Celowa na wschód: w prawo to południe, dalej to wschód.
        let v = json!({ "sposob": "mimosrod", "stanowisko": { "x": 0, "y": 0 }, "cel": { "x": 0, "y": 20, "h": 5 }, "dalej": 1.0, "w_prawo": 0.5, "wyzej": -0.2 });
        let r = hidden_json(&v).unwrap();
        for (k, want) in [("x", -0.5), ("y", 21.0), ("h", 4.8)] {
            assert!((r[k].as_f64().unwrap() - want).abs() < 1e-12, "{k} {r}");
        }
    }
}
