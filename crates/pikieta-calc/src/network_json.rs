//! Wyrównanie sieci na danych JSON: ta sama postać dla programu i serwera MCP. Kąty w gradach, długości
//! i wysokości w metrach, błędy i poprawki w cc i mm.

use std::collections::HashMap;

use pikieta_core::{grad_to_rad, rad_to_grad, Point2};
use serde_json::{json, Value};

use crate::network::{
    adjust_levelling, adjust_network_in, Bench, Checked, Levelled, NetPoint, Observation, Plane,
    Quality, ToPlane, VectorError,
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
/// albo `[{st, wstecz, cel, kat}]`, `bledy` `{kierunek_cc, dlugosc_mm, ppm}`. GNSS: `wektory`
/// `[{od, do, d: [ΔX, ΔY, ΔZ], s: [3 błędy średnie] albo cov: [xx, xy, xz, yy, yz, zz]}]` i `pozycje`
/// `[{id, x, y, mm}]`, w `bledy` także `{gnss_mm, gnss_ppm, gnss_mnoznik, pozycja_mm}`, a obok `gnss_dopasuj`
/// (obrót i skala wektorów) i `geoida` (odstęp dodawany do wysokości `h` punktów). `scale` i `vector` jak w
/// [`Plane`]. Wynik: punkty z błędami, ocena każdej obserwacji i całej sieci.
pub fn network_json(
    v: &Value,
    scale: &dyn Fn(Point2, Point2) -> f64,
    vector: Option<ToPlane>,
) -> Result<Value, String> {
    let e = &v["bledy"];
    let positive = |k: &str, default: f64| -> Result<f64, String> {
        let x = number(&e[k], k)?.unwrap_or(default);
        if x > 0.0 || (k.ends_with("ppm") && x == 0.0) {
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
    let mut heights: HashMap<usize, f64> = HashMap::new();
    for p in v["punkty"].as_array().into_iter().flatten() {
        let id = text(&p["id"]).ok_or("Punkt sieci musi mieć numer.")?;
        if names.at.contains_key(&id) {
            return Err(format!("Punkt {id} jest na liście dwa razy."));
        }
        let (x, y) = (number(&p["x"], &id)?, number(&p["y"], &id)?);
        if let Some(h) = number(&p["h"], &id)? {
            heights.insert(given.len(), h);
        }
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
    let (gmm, gppm) = (positive("gnss_mm", 5.0)?, positive("gnss_ppm", 1.0)?);
    let (times, pmm) = (
        positive("gnss_mnoznik", 1.0)?,
        positive("pozycja_mm", 20.0)?,
    );
    let geoid = number(&v["geoida"], "geoida")?.unwrap_or(34.0);
    // Punkt bez wysokości: średnia ze znanych.
    let middle = heights.values().sum::<f64>() / heights.len().max(1) as f64;
    for (row, o) in v["wektory"].as_array().into_iter().flatten().enumerate() {
        let label = format!("Wektor {}", row + 1);
        let need = |k: &str| text(&o[k]).ok_or_else(|| format!("{label}: brak punktu ({k})."));
        let list = |k: &str| -> Result<Vec<f64>, String> {
            o[k].as_array()
                .into_iter()
                .flatten()
                .map(|x| number(x, &label)?.ok_or_else(|| format!("{label}: to nie jest liczba.")))
                .collect()
        };
        let d: [f64; 3] = list("d")?
            .try_into()
            .map_err(|_| format!("{label}: potrzeba ΔX, ΔY, ΔZ."))?;
        let km = d.iter().map(|x| x * x).sum::<f64>().sqrt() / 1000.0;
        let k = times * times;
        let error = match (list("cov")?.as_slice(), list("s")?.as_slice()) {
            (&[xx, xy, xz, yy, yz, zz], _) => {
                VectorError::Geocentric([xx, xy, xz, yy, yz, zz].map(|c| c * k))
            }
            ([], &[x, y, z]) => {
                VectorError::Geocentric([x * x, 0.0, 0.0, y * y, 0.0, z * z].map(|c| c * k))
            }
            ([], []) => VectorError::Plane((gmm + gppm * km) / 1000.0),
            _ => {
                return Err(format!(
                    "{label}: dokładność to 3 błędy średnie albo 6 kowariancji."
                ))
            }
        };
        let (a, b) = (names.id(need("od")?), names.id(need("do")?));
        obs.push(Observation::Vector {
            a,
            b,
            d,
            h: heights.get(&a).copied().unwrap_or(middle) + geoid,
            error,
        });
        from.extend([(row, "dx", 1000.0), (row, "dy", 1000.0)]);
    }
    for (row, o) in v["pozycje"].as_array().into_iter().flatten().enumerate() {
        let label = format!("Pozycja {}", row + 1);
        let id = text(&o["id"]).ok_or_else(|| format!("{label}: brak punktu (id)."))?;
        let xy = number(&o["x"], &label)?.zip(number(&o["y"], &label)?);
        let (x, y) = xy.ok_or_else(|| format!("{label}: brak współrzędnych."))?;
        obs.push(Observation::Position {
            p: names.id(id),
            at: Point2::new(x, y),
            sigma: number(&o["mm"], &label)?.unwrap_or(pmm) / 1000.0,
        });
        from.extend([(row, "x", 1000.0), (row, "y", 1000.0)]);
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
    for p in obs.iter().flat_map(Observation::points) {
        used[p] = true;
    }
    if let Some(i) = (0..points.len()).find(|&i| !used[i] && !points[i].fixed) {
        return Err(format!("Punkt {} nie ma obserwacji.", points[i].name));
    }
    let plane = Plane {
        scale,
        vector,
        fit: v["gnss_dopasuj"].as_bool().unwrap_or(false),
    };
    let r = adjust_network_in(&points, &obs, &plane)?;
    let degrees = |c: f64, kind: &str| {
        if kind == "kierunek" || kind == "kat" {
            rad_to_grad(1.0) * c
        } else {
            c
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
        "gnss": r.fit.map(|[turn, scale]| json!({
            "obrot_cc": rad_to_grad(turn.0) * CC, "m_obrot_cc": rad_to_grad(turn.1) * CC,
            "skala_ppm": scale.0 * 1e6, "m_skala_ppm": scale.1 * 1e6,
        })),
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
