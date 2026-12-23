//! Wyrównanie sieci na danych JSON: ta sama postać dla programu i serwera MCP. Kąty w gradach, długości
//! i wysokości w metrach, błędy i poprawki w cc i mm.

use std::collections::HashMap;

use pikieta_core::{grad_to_rad, rad_to_grad, Point2};
use serde_json::{json, Value};

use crate::network::{
    adjust_levelling, adjust_network, Bench, Checked, Levelled, NetPoint, Observation, Quality,
};

fn text(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.trim().to_string()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
    .filter(|s| !s.is_empty())
}
fn number(v: &Value, what: &str) -> Result<Option<f64>, String> {
    match v {
        Value::Null => Ok(None),
        v => v
            .as_f64()
            .filter(|x| x.is_finite())
            .map(Some)
            .ok_or_else(|| format!("{what}: to nie jest liczba.")),
    }
}

/// Punkty w kolejności pojawiania się; nieznane z listy dochodzą jako wyznaczane.
struct Names {
    list: Vec<String>,
    at: HashMap<String, usize>,
}
impl Names {
    fn id(&mut self, name: String) -> usize {
        if let Some(&i) = self.at.get(&name) {
            return i;
        }
        self.at.insert(name.clone(), self.list.len());
        self.list.push(name);
        self.list.len() - 1
    }
}

fn checked(c: &Checked, unit: f64) -> Value {
    json!({
        "v": c.v * unit, "sigma": c.sigma * unit, "r": c.redundancy, "w": c.w,
        "wykrywalny": c.detectable.map(|x| x * unit),
    })
}
fn quality(q: &Quality, defect: usize) -> Value {
    json!({
        "nadliczbowe": q.dof, "m0": q.m0,
        "m0_od": q.expected.map(|e| e.0), "m0_do": q.expected.map(|e| e.1),
        "podejrzana": q.suspect, "swobodna": defect > 0,
    })
}

const CC: f64 = 1e4;

/// Sieć pozioma. Wejście: `punkty` `[{id, x, y, staly}]`, `obserwacje` `[{st, cel, kierunek, dlugosc, seria}]`
/// albo `[{st, wstecz, cel, kat}]`, `bledy` `{kierunek_cc, dlugosc_mm, ppm}`. `scale` jak w
/// [`adjust_network`]. Wynik: punkty z błędami, ocena każdej obserwacji i całej sieci.
pub fn network_json(v: &Value, scale: &dyn Fn(Point2, Point2) -> f64) -> Result<Value, String> {
    let e = &v["bledy"];
    let positive = |k: &str, default: f64| -> Result<f64, String> {
        let x = number(&e[k], k)?.unwrap_or(default);
        if x > 0.0 || (k == "ppm" && x == 0.0) {
            Ok(x)
        } else {
            Err("Błąd średni obserwacji musi być dodatni.".into())
        }
    };
    let angle = grad_to_rad(positive("kierunek_cc", 10.0)? / CC);
    let (mm, ppm) = (positive("dlugosc_mm", 5.0)?, positive("ppm", 0.0)?);
    let mut names = Names {
        list: Vec::new(),
        at: HashMap::new(),
    };
    let mut given: Vec<(bool, Option<Point2>)> = Vec::new();
    for p in v["punkty"].as_array().into_iter().flatten() {
        let id = text(&p["id"]).ok_or("Punkt sieci musi mieć numer.")?;
        if names.at.contains_key(&id) {
            return Err(format!("Punkt {id} jest na liście dwa razy."));
        }
        let (x, y) = (number(&p["x"], &id)?, number(&p["y"], &id)?);
        names.id(id);
        given.push((
            p["staly"].as_bool().unwrap_or(false),
            x.zip(y).map(|(x, y)| Point2::new(x, y)),
        ));
    }
    let mut obs = Vec::new();
    // Wiersz wejścia, rodzaj i jednostka każdej obserwacji.
    let mut from: Vec<(usize, &str, f64)> = Vec::new();
    let mut sets: HashMap<String, usize> = HashMap::new();
    for (row, o) in v["obserwacje"].as_array().into_iter().flatten().enumerate() {
        let need = |k: &str| {
            text(&o[k]).ok_or_else(|| format!("Obserwacja {}: brak punktu ({k}).", row + 1))
        };
        let label = format!("Obserwacja {}", row + 1);
        let (at, to) = (names.id(need("st")?), names.id(need("cel")?));
        let before = obs.len();
        if let Some(d) = number(&o["kierunek"], &label)? {
            let n = sets.len();
            let set = *sets
                .entry(text(&o["seria"]).unwrap_or_default())
                .or_insert(n);
            obs.push(Observation::Direction {
                at,
                to,
                set,
                value: grad_to_rad(d),
                sigma: angle,
            });
            from.push((row, "kierunek", CC));
        }
        if let Some(a) = number(&o["kat"], &label)? {
            obs.push(Observation::Angle {
                at,
                back: names.id(need("wstecz")?),
                fore: to,
                value: grad_to_rad(a),
                sigma: angle * std::f64::consts::SQRT_2,
            });
            from.push((row, "kat", CC));
        }
        if let Some(d) = number(&o["dlugosc"], &label)? {
            if d <= 0.0 {
                return Err(format!("{label}: długość musi być dodatnia."));
            }
            obs.push(Observation::Distance {
                a: at,
                b: to,
                value: d,
                sigma: (mm + ppm * d / 1000.0) / 1000.0,
            });
            from.push((row, "dlugosc", 1000.0));
        }
        if obs.len() == before {
            return Err(format!("{label}: brak kierunku, kąta i długości."));
        }
    }
    let points: Vec<NetPoint> = names
        .list
        .iter()
        .enumerate()
        .map(|(i, name)| {
            let (fixed, at) = given.get(i).copied().unwrap_or((false, None));
            NetPoint {
                name: name.clone(),
                fixed,
                at,
            }
        })
        .collect();
    // Punkt z listy bez żadnej obserwacji zepsułby układ równań.
    let mut used = vec![false; points.len()];
    for o in &obs {
        match *o {
            Observation::Direction { at, to, .. } => (used[at], used[to]) = (true, true),
            Observation::Angle { at, back, fore, .. } => {
                (used[at], used[back], used[fore]) = (true, true, true)
            }
            Observation::Distance { a, b, .. } => (used[a], used[b]) = (true, true),
        }
    }
    if let Some(i) = (0..points.len()).find(|&i| !used[i] && !points[i].fixed) {
        return Err(format!("Punkt {} nie ma obserwacji.", points[i].name));
    }
    let r = adjust_network(&points, &obs, scale)?;
    let degrees = |c: f64, kind: &str| {
        if kind == "dlugosc" {
            c
        } else {
            rad_to_grad(1.0) * c
        }
    };
    Ok(json!({
        "punkty": points.iter().zip(&r.points).zip(&used).filter(|(_, u)| **u).map(|((p, a), _)| json!({
            "id": p.name, "staly": p.fixed, "x": a.p.x, "y": a.p.y,
            "mx": a.mx, "my": a.my, "mp": a.mp(), "a": a.a, "b": a.b, "azymut": rad_to_grad(a.azimuth),
        })).collect::<Vec<_>>(),
        "obserwacje": r.observations.iter().zip(&from).map(|(c, (row, kind, unit))| {
            let mut o = checked(c, degrees(*unit, kind));
            o["wiersz"] = json!(row);
            o["rodzaj"] = json!(kind);
            o
        }).collect::<Vec<_>>(),
        "ocena": quality(&r.quality, r.defect),
        "iteracje": r.iterations,
    }))
}

/// Sieć niwelacyjna. Wejście: `repery` `[{id, h, staly}]`, `odcinki` `[{od, do, dh, km}]`, `mm_km` błąd
/// średni na kilometr (bez długości odcinka: błąd odcinka).
pub fn levelling_json(v: &Value) -> Result<Value, String> {
    let per = number(&v["mm_km"], "mm_km")?.unwrap_or(5.0);
    if per <= 0.0 {
        return Err("Błąd średni obserwacji musi być dodatni.".into());
    }
    let mut names = Names {
        list: Vec::new(),
        at: HashMap::new(),
    };
    let mut given = Vec::new();
    for p in v["repery"].as_array().into_iter().flatten() {
        let id = text(&p["id"]).ok_or("Punkt sieci musi mieć numer.")?;
        if names.at.contains_key(&id) {
            return Err(format!("Punkt {id} jest na liście dwa razy."));
        }
        given.push((p["staly"].as_bool().unwrap_or(false), number(&p["h"], &id)?));
        names.id(id);
    }
    let mut obs = Vec::new();
    for (row, o) in v["odcinki"].as_array().into_iter().flatten().enumerate() {
        let label = format!("Odcinek {}", row + 1);
        let need = |k: &str| text(&o[k]).ok_or_else(|| format!("{label}: brak punktu ({k})."));
        let km = number(&o["km"], &label)?.unwrap_or(1.0);
        if km <= 0.0 {
            return Err(format!("{label}: długość musi być dodatnia."));
        }
        obs.push(Levelled {
            from: names.id(need("od")?),
            to: names.id(need("do")?),
            dh: number(&o["dh"], &label)?
                .ok_or_else(|| format!("{label}: brak różnicy wysokości."))?,
            sigma: per * km.sqrt() / 1000.0,
        });
    }
    let points: Vec<Bench> = names
        .list
        .iter()
        .enumerate()
        .map(|(i, name)| {
            let (fixed, h) = given.get(i).copied().unwrap_or((false, None));
            Bench {
                name: name.clone(),
                fixed,
                h,
            }
        })
        .collect();
    let r = adjust_levelling(&points, &obs)?;
    Ok(json!({
        "punkty": points.iter().zip(&r.heights).map(|(p, (h, m))| json!({
            "id": p.name, "staly": p.fixed, "h": h, "mh": m,
        })).collect::<Vec<_>>(),
        "obserwacje": r.observations.iter().enumerate().map(|(i, c)| {
            let mut o = checked(c, 1000.0);
            o["wiersz"] = json!(i);
            o
        }).collect::<Vec<_>>(),
        "ocena": quality(&r.quality, r.defect),
    }))
}
