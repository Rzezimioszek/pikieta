//! Obróbka chmury punktów: grunt, szum, wysokość nad gruntem i porównanie dwóch pomiarów. Wynik to nowy
//! plik LAZ w układzie warstwy; filtry gruntu i szumu działają jak w PDAL (biblioteka terrio).

use serde_json::Value;
use terrio::pointcloud::filters::{
    csf, hag_delaunay, outlier_mask, sample_mask, smrf, CsfOptions, DimRange, HagOptions,
    OutlierMethod, OutlierOptions, SampleOptions, SmrfOptions,
};
use terrio::pointcloud::{PointCloud, Values};

use crate::change::{compare, Compare};
use crate::cloud::{put, Cloud, ABOVE, CHANGE, LIMIT};
use crate::err;
use crate::process::Made;

/// Najwięcej punktów w pamięci podczas obróbki.
#[cfg(target_family = "wasm")]
const MOST: u64 = 6_000_000;
#[cfg(not(target_family = "wasm"))]
const MOST: u64 = 25_000_000;

const GROUND: u8 = 2;
const NOISE: u8 = 7;

/// Liczba dodatnia z argumentów albo domyślna.
fn size(a: &Value, k: &str, default: f64) -> Result<f64, String> {
    match a[k].as_f64() {
        None => Ok(default),
        Some(v) if v.is_finite() && v > 0.0 => Ok(v),
        Some(_) => Err(format!("Wartość „{}” musi być dodatnia.", label(k))),
    }
}
fn label(k: &str) -> &str {
    match k {
        "cell" => "komórka",
        "slope" => "spadek",
        "window" => "największy obiekt",
        "threshold" => "próg wysokości",
        "radius" => "promień",
        "multiplier" => "krotność odchylenia",
        "width" => "średnica walca",
        "normal" => "średnica otoczenia",
        "depth" => "największa zmiana",
        _ => k,
    }
}

fn classes(c: &PointCloud) -> Vec<u8> {
    c.dim("classification")
        .map(|d| d.to_f64().iter().map(|v| *v as u8).collect())
        .unwrap_or_else(|| vec![0; c.len()])
}

fn share(n: usize, all: usize) -> String {
    format!("{:.1}", 100.0 * n as f64 / all.max(1) as f64).replace('.', ",")
}

fn made(cloud: &Cloud, c: &PointCloud, out: Option<&str>, note: String) -> Result<Made, String> {
    Ok(Made {
        ext: "laz",
        bytes: cloud.write(c, out)?,
        notes: vec![note],
    })
}

/// Operacja na jednej chmurze: `ground`, `noise` albo `above`.
pub fn one(cloud: &mut Cloud, op: &str, a: &Value, out: Option<&str>) -> Result<Made, String> {
    let mut c = cloud.everything(MOST)?;
    let n = c.len();
    match op {
        "ground" => {
            let known = c.dim("classification").is_some();
            // Punkty szumu nie biorą udziału: jeden punkt pod terenem wciągnąłby grunt w dół.
            let ignore = if known {
                DimRange::parse_list("classification[7:7],classification[18:18]").map_err(err)?
            } else {
                Vec::new()
            };
            let keep = a["keep"] == true;
            // Grunt z poprzedniej klasyfikacji liczy się od nowa.
            if keep && known {
                let v = classes(&c)
                    .iter()
                    .map(|k| if *k == GROUND { 1 } else { *k })
                    .collect();
                put(&mut c, "classification", Values::U8(v));
            }
            let cell = size(a, "cell", 1.0)?;
            let threshold = size(a, "threshold", 0.5)?;
            c = if a["method"] == "csf" {
                csf(
                    &c,
                    &CsfOptions {
                        resolution: cell,
                        threshold,
                        rigidness: a["rigidness"].as_u64().unwrap_or(3).clamp(1, 3) as usize,
                        ignore,
                        only_ground: keep,
                        ..Default::default()
                    },
                )
            } else {
                smrf(
                    &c,
                    &SmrfOptions {
                        cell,
                        slope: size(a, "slope", 0.15)?,
                        window: Some(size(a, "window", 18.0)?),
                        threshold,
                        ignore,
                        only_ground: keep,
                        ..Default::default()
                    },
                )
            }
            .map_err(err)?;
            let g = classes(&c).iter().filter(|k| **k == GROUND).count();
            made(
                cloud,
                &c,
                out,
                format!("grunt: {g} z {n} punktów ({}%)", share(g, n)),
            )
        }
        "noise" => {
            let near = |d: u64| a["near"].as_u64().unwrap_or(d).clamp(1, 200) as usize;
            let o = if a["method"] == "radius" {
                OutlierOptions {
                    method: OutlierMethod::Radius,
                    radius: size(a, "radius", 1.0)?,
                    min_k: near(2),
                    ..Default::default()
                }
            } else {
                OutlierOptions {
                    mean_k: near(8),
                    multiplier: size(a, "multiplier", 3.0)?,
                    ..Default::default()
                }
            };
            let bad = outlier_mask(&c, &o).map_err(err)?;
            let k = bad.iter().filter(|b| **b).count();
            if k == n {
                return Err("Przy tych ustawieniach szumem byłyby wszystkie punkty. Zwiększ promień albo zmniejsz liczbę sąsiadów.".into());
            }
            if a["remove"] == true {
                c = c.select(&bad.iter().map(|b| !b).collect::<Vec<_>>());
            } else {
                let v = classes(&c)
                    .iter()
                    .zip(&bad)
                    .map(|(c, b)| if *b { NOISE } else { *c })
                    .collect();
                put(&mut c, "classification", Values::U8(v));
            }
            made(
                cloud,
                &c,
                out,
                format!("szum: {k} z {n} punktów ({}%)", share(k, n)),
            )
        }
        "above" => {
            if !classes(&c).contains(&GROUND) {
                return Err(
                    "Chmura nie ma punktów klasy 2 (grunt). Wykonaj najpierw klasyfikację gruntu."
                        .into(),
                );
            }
            c = hag_delaunay(&c, &HagOptions::delaunay()).map_err(err)?;
            let top = c.dim(ABOVE).map(|d| d.to_f64()).unwrap_or_default();
            let top = top.into_iter().fold(0.0, f64::max);
            let top = format!("{top:.1}").replace('.', ",");
            made(
                cloud,
                &c,
                out,
                format!("najwyższy punkt {top} m nad gruntem"),
            )
        }
        _ => Err(format!("nieznana operacja {op}")),
    }
}

/// Zmiana od chmury `old` do `new`: w punktach starszej, przerzedzonych do odstępu `step`.
pub fn change(
    old: &mut Cloud,
    new: &mut Cloud,
    a: &Value,
    out: Option<&str>,
) -> Result<Made, String> {
    if old.epsg() != new.epsg() || !old.crs.same_as(&new.crs) {
        return Err("Chmury są w różnych układach. Ustaw im ten sam układ albo zapisz jedną z nich w układzie drugiej.".into());
    }
    // Dwie chmury naraz, więc każda może mieć najwyżej połowę.
    let (mut first, second) = (old.everything(MOST / 2)?, new.everything(MOST / 2)?);
    let only = |c: &PointCloud| -> Vec<bool> {
        let k = classes(c);
        let ground = a["ground"] == true;
        k.iter()
            .map(|k| !matches!(*k, NOISE | 18) && (!ground || *k == GROUND))
            .collect()
    };
    first = first.select(&only(&first));
    let xyz = |c: &PointCloud| -> Vec<[f64; 3]> {
        let v = ["x", "y", "z"].map(|n| c.dim(n).map(|d| d.to_f64()).unwrap_or_default());
        (0..v[0].len())
            .map(|i| [v[0][i], v[1][i], v[2][i]])
            .collect()
    };
    let (p1, p2) = (xyz(&first), xyz(&second.select(&only(&second))));
    if p1.is_empty() || p2.is_empty() {
        return Err("W jednej z chmur nie ma punktów do porównania.".into());
    }
    // Domyślny walec ma objąć ok. 20 punktów rzadszej chmury.
    let sparse = |p: &[[f64; 3]]| {
        let mut cells = std::collections::HashSet::new();
        p.iter().for_each(|q| {
            cells.insert((q[0].floor() as i64, q[1].floor() as i64));
        });
        p.len() as f64 / cells.len() as f64
    };
    let density = sparse(&p1).min(sparse(&p2)).max(1e-3);
    let width = size(
        a,
        "width",
        2.0 * (20.0 / density / std::f64::consts::PI).sqrt(),
    )?;
    let o = Compare {
        width,
        normal: if a["vertical"] == true {
            None
        } else {
            Some(size(a, "normal", 2.0 * width)?)
        },
        depth: size(a, "depth", 5.0)?,
        register: a["register"].as_f64().unwrap_or(0.0).max(0.0),
    };
    if let Some(step) = a["step"].as_f64().filter(|s| *s > 0.0) {
        let s = SampleOptions {
            radius: Some(step),
            cell: None,
            origin: None,
        };
        first = first.select(&sample_mask(&first, &s).map_err(err)?);
    }
    let found = compare(&xyz(&first), p1, p2, &o);
    let ok: Vec<bool> = found.iter().map(|c| c.distance.is_finite()).collect();
    first = first.select(&ok);
    let found: Vec<_> = found
        .into_iter()
        .filter(|c| c.distance.is_finite())
        .collect();
    if found.is_empty() {
        return Err("Chmury nigdzie nie leżą dość blisko siebie. Zwiększ największą zmianę albo sprawdź położenie chmur.".into());
    }
    // Nieskończony próg (za mało punktów) zapisuje się jako duża liczba, bo LAS nie wszędzie czyta nieskończoność.
    let limit = found.iter().map(|c| c.limit.min(1e6)).collect();
    put(
        &mut first,
        CHANGE,
        Values::F64(found.iter().map(|c| c.distance).collect()),
    );
    put(&mut first, LIMIT, Values::F64(limit));
    let sure: Vec<f64> = found
        .iter()
        .filter(|c| c.significant())
        .map(|c| c.distance)
        .collect();
    let m = |v: f64| format!("{v:.3}").replace('.', ",");
    let note = if sure.is_empty() {
        format!("brak istotnych zmian w {} punktach", found.len())
    } else {
        let (a, b) = sure
            .iter()
            .fold((f64::INFINITY, f64::NEG_INFINITY), |s, v| {
                (s.0.min(*v), s.1.max(*v))
            });
        format!(
            "istotna zmiana w {}% z {} punktów, średnio {} m, od {} do {} m",
            share(sure.len(), found.len()),
            found.len(),
            m(sure.iter().sum::<f64>() / sure.len() as f64),
            m(a),
            m(b)
        )
    };
    made(old, &first, out, note)
}
