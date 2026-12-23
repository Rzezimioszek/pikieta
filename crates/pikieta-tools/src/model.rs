//! Model: kilka narzędzi po kolei, zapisane jako jedno. Krok bierze dane od użytkownika albo z wyniku
//! wcześniejszego kroku; wynikiem modelu jest wynik ostatniego. Plik modelu to JSON:
//!
//! ```json
//! { "format": "pikieta-model", "version": 1, "title": "Działki przy gazociągu", "about": "",
//!   "params": [{ "name": "gaz", "label": "Gazociąg", "kind": { "type": "layer", "shape": "line" }, "default": null, "optional": false }],
//!   "steps": [{ "tool": "bufor", "values": { "warstwa": { "param": "gaz" }, "odleglosc": 50 } }] }
//! ```
//!
//! Parametry mają ten sam opis co w rejestrze (`tools.json`). W kroku wartością jest stała, `{ "param": nazwa }`
//! albo `{ "step": numer }` (od 1); przy kilku warstwach lista. `names` podaje nazwy warstw dla zapytania SQL.

use pikieta_grid::Raster;
use serde_json::{Map, Value};

use crate::registry::{self, Kind, Options, Output, Param, Shape, Tool};
use crate::{Done, Grid, Source};

pub const FORMAT: &str = "pikieta-model";
const MAX_STEPS: usize = 100;

#[derive(Debug)]
pub struct Model {
    /// Opis jak narzędzia z rejestru: z niego powstaje pomoc i sprawdzanie parametrów.
    pub tool: &'static Tool,
    steps: Vec<Step>,
}

#[derive(Debug)]
struct Step {
    tool: &'static Tool,
    values: Map<String, Value>,
    /// Nazwy warstw w zapytaniu, w kolejności podania.
    names: Vec<String>,
}

enum From<'a> {
    Param(&'a str),
    Step(usize),
}

fn source(v: &Value) -> Option<From<'_>> {
    let o = v.as_object()?;
    if let Some(p) = o.get("param").and_then(Value::as_str) {
        return Some(From::Param(p));
    }
    o.get("step")
        .and_then(Value::as_u64)
        .map(|n| From::Step(n as usize))
}

/// Teksty na cały czas działania programu: rejestr narzędzi trzyma stałe, a modeli jest kilka i są małe.
fn keep(s: &str) -> &'static str {
    if s.is_empty() {
        ""
    } else {
        Box::leak(s.to_string().into_boxed_str())
    }
}

fn options(v: &Value) -> Options {
    let list: Vec<(&'static str, &'static str)> = v["options"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|o| Some((keep(o[0].as_str()?), keep(o[1].as_str()?))))
        .collect();
    Box::leak(list.into_boxed_slice())
}

fn kind(v: &Value) -> Option<Kind> {
    let of = || v["of"].as_str().map(keep);
    let numeric = v["numeric"].as_bool().unwrap_or(false);
    Some(match v["type"].as_str()? {
        "layer" => Kind::Layer(match v["shape"].as_str()? {
            "polygon" => Shape::Polygon,
            "line" => Shape::Line,
            "point" => Shape::Point,
            _ => Shape::Any,
        }),
        "layers" => Kind::Layers,
        "raster" => Kind::Raster,
        "rasters" => Kind::Rasters,
        "number" => Kind::Number {
            min: v["min"].as_f64(),
            max: v["max"].as_f64(),
        },
        "choice" => Kind::Choice(options(v)),
        "choices" => Kind::Choices(options(v)),
        "bool" => Kind::Bool,
        "field" => Kind::Field { of: of()?, numeric },
        "fields" => Kind::Fields { of: of()?, numeric },
        "text" => Kind::Text,
        "crs" => Kind::Crs,
        "expr" => Kind::Expr { of: of()? },
        "sql" => Kind::Sql { of: of()? },
        _ => return None,
    })
}

fn param(v: &Value) -> Option<Param> {
    Some(Param {
        name: keep(v["name"].as_str().filter(|n| !n.is_empty())?),
        label: keep(v["label"].as_str()?),
        kind: kind(&v["kind"])?,
        default: match &v["default"] {
            Value::Null => "",
            d => keep(&d.to_string()),
        },
        optional: v["optional"].as_bool().unwrap_or(false),
        help: keep(v["help"].as_str().unwrap_or("")),
        when: None,
    })
}

/// Czyta i sprawdza model. Każdy krok może brać tylko istniejące parametry i wcześniejsze wyniki.
pub fn parse(text: &str) -> Result<Model, String> {
    let v: Value =
        serde_json::from_str(text).map_err(|e| format!("To nie jest plik modelu: {e}"))?;
    if v["format"] != FORMAT {
        return Err("To nie jest plik modelu Pikiety.".into());
    }
    if v["version"].as_u64() != Some(1) {
        return Err("Model zapisano w nowszej wersji Pikiety.".into());
    }
    let title = v["title"].as_str().unwrap_or("").trim();
    let title = if title.is_empty() { "Model" } else { title };
    let list = |k: &str| v[k].as_array().cloned().unwrap_or_default();
    let mut params: Vec<Param> = Vec::new();
    for (i, p) in list("params").iter().enumerate() {
        let p = param(p).ok_or_else(|| format!("{title}: niepoprawny parametr {}.", i + 1))?;
        if params.iter().any(|q| q.name == p.name) {
            return Err(format!("{title}: parametr {} jest dwa razy.", p.name));
        }
        params.push(p);
    }
    let mut steps: Vec<Step> = Vec::new();
    let raw = list("steps");
    if raw.is_empty() || raw.len() > MAX_STEPS {
        return Err(format!("{title}: model nie ma kroków albo ma ich za dużo."));
    }
    for (i, s) in raw.iter().enumerate() {
        let n = i + 1;
        let tool = registry::find(s["tool"].as_str().unwrap_or(""))
            .map_err(|e| format!("Krok {n}: {e}"))?;
        let values = s["values"].as_object().cloned().unwrap_or_default();
        for (k, v) in &values {
            let p = tool.params.iter().find(|p| p.name == k).ok_or_else(|| {
                format!("Krok {n}: narzędzie {} nie ma parametru {k}.", tool.name)
            })?;
            let many = matches!(p.kind, Kind::Layers | Kind::Rasters);
            let all: Vec<&Value> = match v {
                Value::Array(a) if many => a.iter().collect(),
                v => vec![v],
            };
            let raster = matches!(p.kind, Kind::Raster | Kind::Rasters);
            for v in all {
                let fits = match source(v) {
                    Some(From::Param(q)) => params.iter().find(|x| x.name == q).is_some_and(|q| {
                        q.kind.is_data() == p.kind.is_data()
                            && (!p.kind.is_data()
                                || raster == matches!(q.kind, Kind::Raster | Kind::Rasters))
                    }),
                    Some(From::Step(k)) => {
                        k >= 1
                            && k < n
                            && p.kind.is_data()
                            && raster == (steps[k - 1].tool.output == Output::Raster)
                    }
                    None => !p.kind.is_data() || v.is_null(),
                };
                if !fits {
                    return Err(format!("Krok {n}, {}: brak danych.", p.label));
                }
            }
        }
        steps.push(Step {
            tool,
            values,
            names: s["names"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect(),
        });
    }
    let output = steps[steps.len() - 1].tool.output;
    let tool = Box::leak(Box::new(Tool {
        name: keep(&crate::sql_names(&[title.replace('.', "_")])[0]),
        group: "Moje modele",
        title: keep(title),
        about: keep(v["about"].as_str().unwrap_or("").trim()),
        output,
        params: Box::leak(params.into_boxed_slice()),
    }));
    Ok(Model { tool, steps })
}

enum Made {
    Vector(Vec<u8>, String),
    Raster(Raster, String),
}

/// Liczy model. `sources` i `grids` mają nazwy parametrów modelu, reszta jak w [`crate::run`].
pub fn run(
    m: &Model,
    args: &Value,
    epsg: u32,
    sources: Vec<Source>,
    mut grids: Vec<Grid>,
    out: Option<&str>,
    stop: &dyn Fn() -> bool,
) -> Result<Done, String> {
    let args = registry::check(m.tool, args)?;
    for p in m
        .tool
        .params
        .iter()
        .filter(|p| p.kind.is_data() && !p.optional)
    {
        if !sources.iter().any(|s| s.param == p.name) && !grids.iter().any(|g| g.param == p.name) {
            return Err(format!("{}: podaj wartość.", p.label));
        }
    }
    let base = sources
        .first()
        .map(|s| s.name.clone())
        .or_else(|| grids.first().map(|g| crate::stem(&g.name)))
        .unwrap_or_default();
    let mut made: Vec<Made> = Vec::new();
    let mut notes = Vec::new();
    let count = m.steps.len();
    for (i, s) in m.steps.iter().enumerate() {
        if stop() {
            return Err(crate::CANCELLED.into());
        }
        let fail = |e: String| {
            if e == crate::CANCELLED {
                e
            } else {
                format!("Krok {} ({}): {e}", i + 1, s.tool.title)
            }
        };
        let mut params = Map::new();
        let mut layers: Vec<Source> = Vec::new();
        // Rastry w kolejności z modelu (w kalkulatorze nazywają się A, B, C): parametr kroku i numer rastra,
        // najpierw podanych przez użytkownika, za nimi wyników kroków.
        let mut uses: Vec<(&str, usize)> = Vec::new();
        for p in s.tool.params {
            let Some(v) = s.values.get(p.name) else {
                continue;
            };
            if !p.kind.is_data() {
                let v = match source(v) {
                    Some(From::Param(n)) => args[n].clone(),
                    _ => v.clone(),
                };
                params.insert(p.name.into(), v);
                continue;
            }
            let all: Vec<&Value> = v.as_array().map_or(vec![v], |a| a.iter().collect());
            for v in all {
                match source(v) {
                    Some(From::Param(n)) => {
                        for x in sources.iter().filter(|x| x.param == n) {
                            layers.push(Source {
                                param: p.name.into(),
                                name: x.name.clone(),
                                bytes: x.bytes.clone(),
                            });
                        }
                        for (k, _) in grids.iter().enumerate().filter(|(_, g)| g.param == n) {
                            uses.push((p.name, k));
                        }
                    }
                    Some(From::Step(k)) => match &made[k - 1] {
                        Made::Vector(bytes, name) => layers.push(Source {
                            param: p.name.into(),
                            name: name.clone(),
                            bytes: bytes.clone(),
                        }),
                        Made::Raster(..) => uses.push((p.name, grids.len() + k - 1)),
                    },
                    None => {}
                }
            }
        }
        if s.tool.params.iter().any(|p| p.kind == Kind::Layers) {
            for (l, n) in layers.iter_mut().zip(&s.names) {
                l.name = n.clone();
            }
        }
        let mut rasters: Vec<(usize, Grid)> = Vec::new();
        let given = grids
            .iter_mut()
            .map(|g| Some((g.name.clone(), &mut *g.raster)));
        let results = made.iter_mut().map(|m| match m {
            Made::Raster(r, name) => Some((name.clone(), r)),
            Made::Vector(..) => None,
        });
        for (k, x) in given.chain(results).enumerate() {
            let Some(at) = uses.iter().position(|u| u.1 == k) else {
                continue;
            };
            if uses[at + 1..].iter().any(|u| u.1 == k) {
                return Err(fail("Każdy raster można podać tylko raz.".into()));
            }
            if let Some((name, raster)) = x {
                let param = uses[at].0.into();
                rasters.push((
                    at,
                    Grid {
                        param,
                        name,
                        raster,
                    },
                ));
            }
        }
        rasters.sort_by_key(|r| r.0);
        let rasters = rasters.into_iter().map(|r| r.1).collect();
        let last = i + 1 == count;
        let to = if last { out } else { None };
        let mut d = crate::run(
            s.tool.name,
            &Value::Object(params),
            epsg,
            layers,
            rasters,
            to,
            stop,
        )
        .map_err(fail)?;
        notes.extend(
            d.notes
                .drain(..)
                .map(|n| format!("{}. {}: {n}", i + 1, s.tool.title)),
        );
        if last {
            d.name = format!("{base}_{}", m.tool.name);
            d.notes = notes;
            return Ok(d);
        }
        made.push(if s.tool.output == Output::Raster {
            let name = format!("{}.tif", d.name);
            Made::Raster(Raster::open_bytes(d.bytes, &name, None)?, name)
        } else {
            Made::Vector(crate::settled(d.bytes, epsg).map_err(fail)?, d.name)
        });
    }
    Err("Model nie ma kroków.".into())
}
