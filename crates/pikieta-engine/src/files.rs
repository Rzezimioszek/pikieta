//! Narzędzia analizy na plikach: ta sama droga dla wiersza poleceń i serwera MCP.

use pikieta_tools::model;
use pikieta_tools::registry::{find, Kind, Output, Tool};
use serde_json::{json, Map, Value};

use crate::{write_file, Engine, Job, Reply};

/// Wynik zapisany w pliku.
#[derive(Debug)]
pub struct Saved {
    pub path: String,
    /// Liczba obiektów; `None` dla rastra.
    pub count: Option<usize>,
    pub epsg: u32,
    pub notes: Vec<String>,
}

/// Kod formatu zapisu z rozszerzenia pliku.
fn format_of(path: &str) -> Result<&'static str, String> {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    Ok(match ext.as_str() {
        "gpkg" => "gpkg",
        "fgb" => "fgb",
        "geojson" | "json" => "geojson",
        "zip" => "shp",
        "csv" => "csv",
        "kml" => "kml",
        "gml" => "gml",
        "parquet" => "parquet",
        "shp" => return Err("Shapefile zapisuje się jako archiwum: podaj plik .zip.".into()),
        _ => {
            return Err(
                "Nieznany format wyniku. Do wyboru: gpkg, fgb, geojson, zip (Shapefile), csv, kml, gml, parquet."
                    .into(),
            )
        }
    })
}

fn split(bytes: &[u8]) -> Result<(Value, &[u8]), String> {
    let bad = || "Nieoczekiwana odpowiedź silnika.".to_string();
    let (n, rest) = bytes.split_first_chunk::<4>().ok_or_else(bad)?;
    let (head, body) = rest
        .split_at_checked(u32::from_le_bytes(*n) as usize)
        .ok_or_else(bad)?;
    Ok((serde_json::from_slice(head).map_err(|_| bad())?, body))
}

fn bytes(r: Reply) -> Vec<u8> {
    match r {
        Reply::Bytes(b) => b,
        Reply::Json(s) => s.into_bytes(),
    }
}

/// Plik warstwy `ścieżka` albo `ścieżka#klasa`, gdy ma ich kilka.
struct Opened {
    doc: String,
    class: String,
    epsg: Option<u32>,
    name: String,
}

fn open(e: &Engine, text: &str, epsg: Option<u32>) -> Result<Opened, String> {
    let (path, class) = match text.rsplit_once('#') {
        Some((p, c)) if !std::path::Path::new(text).exists() => (p, Some(c)),
        _ => (text, None),
    };
    let doc = e
        .open_path(path, &json!({ "epsg": epsg.unwrap_or(0) }), &Job::NONE)
        .map_err(|m| format!("{path}: {m}"))?;
    let index = bytes(e.call(&doc, "index", &Value::Null, &Job::NONE)?);
    let index: Value = serde_json::from_slice(&index).map_err(|m| m.to_string())?;
    let classes: Vec<&str> = index["classes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let class = match (class, classes.as_slice()) {
        (Some(c), all) if all.contains(&c) => c,
        (None, [one]) => one,
        (_, all) => {
            return Err(format!(
                "{path}: wskaż warstwę po znaku #, do wyboru: {}.",
                all.join(", ")
            ))
        }
    };
    let file = path.rsplit(['/', '\\']).next().unwrap_or(path);
    let stem = file.rsplit_once('.').map_or(file, |(s, _)| s);
    Ok(Opened {
        class: class.to_string(),
        name: if classes.len() > 1 { class } else { stem }.to_string(),
        epsg: index["epsg"].as_u64().map(|v| v as u32),
        doc,
    })
}

/// Układ obliczeń: podany albo pierwszej warstwy. Odległości są w metrach, więc musi być płaski.
fn planar(given: Option<u32>, layers: &[(String, Opened)]) -> Result<u32, String> {
    let Some(code) = given.or_else(|| layers.iter().find_map(|(_, l)| l.epsg)) else {
        return if layers.is_empty() {
            Ok(0)
        } else {
            Err("Plik nie podaje układu współrzędnych. Podaj go (EPSG).".into())
        };
    };
    match pikieta_data::is_planar(code) {
        Some(true) => Ok(code),
        Some(false) => Err(format!(
            "Układ EPSG:{code} nie jest płaski w metrach. Podaj układ obliczeń, np. 2180."
        )),
        None => Err(format!("Nieznany układ EPSG:{code}.")),
    }
}

/// Narzędzie z rejestru albo model z pliku `.json`.
pub struct Work {
    pub tool: &'static Tool,
    /// Treść modelu.
    model: Option<Value>,
}

impl Work {
    pub fn find(name: &str) -> Result<Self, String> {
        if !name.to_ascii_lowercase().ends_with(".json") {
            return Ok(Work {
                tool: find(name)?,
                model: None,
            });
        }
        let text = std::fs::read_to_string(name).map_err(|e| format!("{name}: {e}"))?;
        let tool = model::parse(text.trim_start_matches('\u{feff}'))
            .map_err(|e| format!("{name}: {e}"))?
            .tool;
        Ok(Work {
            tool,
            model: serde_json::from_str(text.trim_start_matches('\u{feff}')).ok(),
        })
    }

    /// Parametr, dla którego podano kilka plików, choć bierze jeden: narzędzie ma się wykonać dla każdego.
    pub fn repeated(&self, args: &Value) -> Result<Option<(&'static str, Vec<String>)>, String> {
        let mut out = None;
        for p in self.tool.params {
            if !matches!(p.kind, Kind::Layer(_) | Kind::Raster) {
                continue;
            }
            let list: Vec<String> = args[p.name]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect();
            if list.len() > 1 {
                if out.is_some() {
                    return Err("Kilka plików można podać tylko dla jednego parametru.".into());
                }
                out = Some((p.name, list));
            }
        }
        Ok(out)
    }
}

/// Plik wejściowy i jego wynik.
pub type Each = (String, Result<Saved, String>);

/// Jedno narzędzie dla każdego pliku z listy. W `out` `{nazwa}` zastępuje nazwa pliku bez rozszerzenia.
/// Błąd jednego pliku nie przerywa pozostałych.
pub fn run_batch(
    w: &Work,
    args: &Value,
    param: &str,
    files: &[String],
    out: &str,
    epsg: Option<u32>,
    overwrite: bool,
) -> Result<Vec<Each>, String> {
    if !out.contains("{nazwa}") {
        return Err(
            "Przy kilku plikach wynik musi mieć w nazwie {nazwa}, np. wyniki/{nazwa}.gpkg.".into(),
        );
    }
    let mut taken = Vec::new();
    Ok(files
        .iter()
        .map(|f| {
            let file = f.rsplit(['/', '\\']).next().unwrap_or(f);
            // Warstwa z pliku, który ma ich kilka: `dane.gpkg#dzialki` daje `dane_dzialki`.
            let (file, class) = match file.rsplit_once('#') {
                Some((a, b)) if !std::path::Path::new(f).exists() => (a, Some(b)),
                _ => (file, None),
            };
            let stem = file.rsplit_once('.').map_or(file, |(s, _)| s);
            let name = match class {
                Some(c) => format!("{stem}_{}", c.replace(['/', '\\', ':'], "_")),
                None => stem.to_string(),
            };
            let to = out.replace("{nazwa}", &name);
            if taken.contains(&to) {
                let e = format!("Inny plik z listy też nazywa się {name}. Policz go osobno.");
                return (f.clone(), Err(e));
            }
            taken.push(to.clone());
            let mut a = args.clone();
            a[param] = json!(f);
            (f.clone(), run_tool(w, &a, &to, epsg, overwrite))
        })
        .collect())
}

/// Liczy narzędzie na plikach. W `args` warstwy i rastry są ścieżkami (lista tam, gdzie może być
/// kilka), pozostałe parametry jak w rejestrze. Istniejącego pliku wyniku bez `overwrite` nie rusza.
pub fn run_tool(
    work: &Work,
    args: &Value,
    out: &str,
    epsg: Option<u32>,
    overwrite: bool,
) -> Result<Saved, String> {
    let tool = work.tool;
    let raster = tool.output == Output::Raster;
    let format = if raster {
        let ok = out.to_ascii_lowercase();
        if !(ok.ends_with(".tif") || ok.ends_with(".tiff")) {
            return Err("Wynikiem jest raster: podaj plik .tif.".into());
        }
        ""
    } else {
        format_of(out)?
    };
    if !overwrite && std::path::Path::new(out).exists() {
        return Err(format!("Plik {out} już istnieje."));
    }
    let mut params: Map<String, Value> = args.as_object().cloned().unwrap_or_default();
    let engine = Engine::default();
    let (mut layers, mut rasters): (Vec<(String, Opened)>, Vec<Value>) = Default::default();
    for p in tool.params.iter().filter(|p| p.kind.is_data()) {
        let paths: Vec<String> = match params.remove(p.name) {
            Some(Value::String(s)) => vec![s],
            Some(Value::Array(a)) => a
                .iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect(),
            _ => Vec::new(),
        };
        if paths.len() > 1 && !matches!(p.kind, Kind::Layers | Kind::Rasters) {
            return Err(format!("{}: podaj jeden plik.", p.label));
        }
        for path in paths {
            if same_file(&path, out) {
                return Err("Wynik nie może zastąpić pliku z danymi.".into());
            }
            if matches!(p.kind, Kind::Layer(_) | Kind::Layers) {
                layers.push((p.name.into(), open(&engine, &path, epsg)?));
            } else {
                let id = engine
                    .open_grid_path(&path, &json!({ "epsg": epsg.unwrap_or(0) }))
                    .map_err(|m| format!("{path}: {m}"))?;
                rasters.push(json!({ "param": p.name, "name": path, "id": id }));
            }
        }
    }
    // Zmiana układu liczy od razu w układzie wyniku: bez przeliczania w dwie strony i z danych geograficznych.
    let target = (tool.name == "zmien_uklad" && work.model.is_none())
        .then(|| pikieta_tools::registry::check(tool, &Value::Object(params.clone())))
        .and_then(Result::ok)
        .and_then(|a| a["epsg"].as_u64())
        .map(|v| v as u32)
        .filter(|c| pikieta_data::is_planar(*c) == Some(true));
    let epsg = planar(epsg.or(target), &layers)?;
    let list: Vec<Value> = layers
        .iter()
        .map(|(p, l)| json!({ "param": p, "name": l.name, "doc": l.doc, "class": l.class }))
        .collect();
    let mut call = json!({ "params": params, "epsg": epsg, "layers": list, "rasters": rasters });
    if let Some(m) = &work.model {
        call["model"] = m.clone();
    }
    if raster {
        call["out"] = json!(out);
    }
    let r = bytes(engine.tool(tool.name, &call, Vec::new(), &Job::NONE)?);
    let (head, body) = split(&r)?;
    let mut notes: Vec<String> = head["notes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|n| n.as_str().map(str::to_string))
        .collect();
    if raster {
        // Zapis pod ścieżką robi biblioteka; mniejsze wyniki wracają jako bajty.
        if !body.is_empty() {
            write_file(out, body)?;
        }
        return Ok(Saved {
            path: out.into(),
            count: None,
            epsg,
            notes,
        });
    }
    // Bez warstw wejściowych (np. warstwice) wynik ma układ rastra.
    let file = vec![("wynik.fgb".to_string(), body.to_vec())];
    let doc = engine.open_files(file, &json!({ "epsg": epsg }), &Job::NONE)?;
    let index = bytes(engine.call(&doc, "index", &Value::Null, &Job::NONE)?);
    let index: Value = serde_json::from_slice(&index).map_err(|m| m.to_string())?;
    let epsg = match index["epsg"].as_u64() {
        Some(v) => v as u32,
        None => epsg,
    };
    let title = head["name"].as_str().unwrap_or("wynik");
    let a = json!({ "format": format, "epsg": epsg, "name": title, "hidden": [] });
    let e = bytes(engine.call(&doc, "export", &a, &Job::NONE)?);
    let (more, file) = split(&e)?;
    notes.extend(
        more.as_array()
            .into_iter()
            .flatten()
            .filter_map(|n| n.as_str().map(str::to_string)),
    );
    write_file(out, file)?;
    Ok(Saved {
        path: out.into(),
        count: head["count"].as_u64().map(|n| n as usize),
        epsg: if format == "geojson" || format == "kml" {
            4326
        } else {
            epsg
        },
        notes,
    })
}

fn same_file(a: &str, b: &str) -> bool {
    let a = a.rsplit_once('#').map_or(a, |(p, _)| {
        if std::path::Path::new(a).exists() {
            a
        } else {
            p
        }
    });
    matches!((std::fs::canonicalize(a), std::fs::canonicalize(b)), (Ok(x), Ok(y)) if x == y)
}
