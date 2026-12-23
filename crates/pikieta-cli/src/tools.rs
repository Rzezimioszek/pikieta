//! Narzędzia analizy na plikach: polecenia `narzedzia` i `narzedzie` oraz te same narzędzia dla serwera MCP.

use std::fmt::Write;

use pikieta_engine::files::{run_tool, Saved};
use pikieta_tools::registry::{find, Kind, Options, Output, Param, Shape, Tool, TOOLS};
use serde_json::{json, Map, Value};

/// Początek nazw narzędzi w MCP: odróżnia je od obliczeń.
pub const PREFIX: &str = "gis_";

fn choices(o: Options) -> String {
    let list: Vec<String> = o.iter().map(|(k, l)| format!("{k} ({l})")).collect();
    list.join(", ")
}

fn kind(k: &Kind) -> String {
    match k {
        Kind::Layer(s) => match s {
            Shape::Any => "plik warstwy",
            Shape::Polygon => "plik warstwy wieloboków",
            Shape::Point => "plik warstwy punktów",
        }
        .into(),
        Kind::Layers => "pliki warstw, parametr można powtórzyć".into(),
        Kind::Raster => "plik rastra".into(),
        Kind::Rasters => "pliki rastrów, parametr można powtórzyć".into(),
        Kind::Number { .. } => "liczba".into(),
        Kind::Choice(o) => format!("do wyboru: {}", choices(o)),
        Kind::Choices(o) => format!("po przecinku: {}", choices(o)),
        Kind::Bool => "tak albo nie".into(),
        Kind::Field { of, .. } => format!("nazwa pola ({of})"),
        Kind::Fields { of, .. } => format!("nazwy pól po przecinku ({of})"),
        Kind::Text => "tekst".into(),
        Kind::Sql { .. } => "zapytanie SELECT; warstwa nazywa się jak plik, małymi literami".into(),
    }
}

/// Opis parametru: rodzaj, warunek i podpowiedź.
fn describe(p: &Param) -> String {
    let mut s = format!("{}: {}", p.label, kind(&p.kind));
    if let Some((n, is)) = p.when {
        let _ = write!(s, "; tylko przy {n} = {}", is.join(" albo "));
    }
    if !p.help.is_empty() {
        let _ = write!(s, ". {}", p.help);
    }
    s
}

pub fn list() -> String {
    let mut out = String::new();
    let mut group = "";
    for t in TOOLS {
        if t.group != group {
            group = t.group;
            let _ = writeln!(out, "{}{group}:", if out.is_empty() { "" } else { "\n" });
        }
        let _ = writeln!(out, "  {:<20} {}", t.name, t.about);
    }
    out + "\nParametry: pikieta narzedzia <nazwa>"
}

pub fn help(name: &str) -> Result<String, String> {
    let t = find(name)?;
    let mut out = format!("{}: {}\n", t.title, t.about);
    for p in t.params {
        let state = match (p.optional, p.default) {
            (true, _) => " [opcjonalny]".to_string(),
            (_, "") => String::new(),
            (_, d) => format!(" [domyślnie {}]", d.trim_matches('"')),
        };
        let _ = writeln!(out, "  --{:<16} {}{state}", p.name, describe(p));
    }
    let _ = write!(
        out,
        "  --{:<16} {}",
        "wynik",
        match t.output {
            Output::Vector =>
                "plik gpkg, fgb, geojson, zip (Shapefile), csv, kml, gml albo parquet",
            Output::Raster => "plik tif",
        }
    );
    Ok(out
        + "\nWarstwę z pliku, który ma ich kilka, wskazuje się po znaku #, np. dane.gpkg#dzialki.")
}

/// Parametry wiersza poleceń: `--nazwa wartość`, `--nazwa=wartość` albo samo `--nazwa` dla „tak”.
fn parse(t: &Tool, args: &[String]) -> Result<Map<String, Value>, String> {
    let mut out: Map<String, Value> = Map::new();
    let mut i = 0;
    while i < args.len() {
        let a = args[i]
            .strip_prefix("--")
            .ok_or_else(|| format!("nieoczekiwany argument „{}”", args[i]))?;
        i += 1;
        let (name, value) = match a.split_once('=') {
            Some((n, v)) => (n, Some(v.to_string())),
            None => (a, None),
        };
        let p = t.params.iter().find(|p| p.name == name);
        let flag = name == "nadpisz" || p.is_some_and(|p| p.kind == Kind::Bool);
        let next = args.get(i).filter(|v| !v.starts_with("--"));
        let value = match (value, next) {
            (Some(v), _) => v,
            (None, Some(v)) => {
                i += 1;
                v.clone()
            }
            (None, None) if flag => "tak".into(),
            _ => return Err(format!("parametr --{name} nie ma wartości")),
        };
        match (out.get_mut(name), p.map(|p| p.kind)) {
            (Some(Value::Array(a)), _) => a.push(json!(value)),
            (Some(_), _) => return Err(format!("parametr --{name} podano dwa razy")),
            (None, Some(Kind::Layers | Kind::Rasters)) => {
                out.insert(name.into(), json!([value]));
            }
            (None, _) => {
                out.insert(name.into(), json!(value));
            }
        }
    }
    Ok(out)
}

fn epsg(v: Option<Value>) -> Result<Option<u32>, String> {
    let text = match v {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::String(s)) => s.to_lowercase().trim_start_matches("epsg:").to_string(),
        Some(v) => v.to_string(),
    };
    text.trim()
        .parse()
        .map(Some)
        .map_err(|_| format!("„{text}” nie jest kodem EPSG"))
}

/// Wspólne dla wiersza poleceń i MCP: `wynik`, `uklad` i `nadpisz` obok parametrów narzędzia.
fn go(t: &Tool, mut a: Map<String, Value>) -> Result<Saved, String> {
    let Some(Value::String(out)) = a.remove("wynik") else {
        return Err("podaj plik wyniku (wynik)".into());
    };
    let crs = epsg(a.remove("uklad"))?;
    let over = a
        .remove("nadpisz")
        .is_some_and(|v| v == json!(true) || v == "tak");
    run_tool(t.name, &Value::Object(a), &out, crs, over)
}

pub fn run(name: &str, args: &[String]) -> Result<String, String> {
    let t = find(name)?;
    let s = go(t, parse(t, args)?)?;
    let mut out = match s.count {
        Some(n) => format!("Zapisano {}: obiektów {n}, EPSG:{}", s.path, s.epsg),
        None => format!("Zapisano {}", s.path),
    };
    for n in s.notes {
        let _ = write!(out, "\n  {n}");
    }
    Ok(out)
}

/// Narzędzia w postaci dla MCP, ze schematem z rejestru.
pub fn mcp_tools() -> Vec<Value> {
    TOOLS
        .iter()
        .map(|t| {
            let mut props = Map::new();
            let mut required = Vec::new();
            for p in t.params {
                let mut s = match p.kind {
                    Kind::Number { min, max } => {
                        let mut v = json!({ "type": "number" });
                        if let Some(m) = min {
                            v["minimum"] = json!(m);
                        }
                        if let Some(m) = max {
                            v["maximum"] = json!(m);
                        }
                        v
                    }
                    Kind::Bool => json!({ "type": "boolean" }),
                    Kind::Choice(o) => {
                        json!({ "type": "string", "enum": o.iter().map(|x| x.0).collect::<Vec<_>>() })
                    }
                    Kind::Choices(o) => json!({ "type": "array", "items": {
                        "type": "string", "enum": o.iter().map(|x| x.0).collect::<Vec<_>>()
                    } }),
                    Kind::Layers | Kind::Rasters | Kind::Fields { .. } => {
                        json!({ "type": "array", "items": { "type": "string" } })
                    }
                    _ => json!({ "type": "string" }),
                };
                s["description"] = json!(describe(p));
                if !p.default.is_empty() {
                    s["default"] = p.default_value();
                } else if !p.optional && p.when.is_none() {
                    required.push(p.name);
                }
                props.insert(p.name.into(), s);
            }
            let formats = match t.output {
                Output::Vector => "Ścieżka wyniku: .gpkg, .fgb, .geojson, .zip (Shapefile), .csv, .kml, .gml, .parquet",
                Output::Raster => "Ścieżka wyniku: .tif",
            };
            props.insert("wynik".into(), json!({ "type": "string", "description": formats }));
            props.insert("uklad".into(), json!({ "type": "integer", "description": "Układ obliczeń (EPSG, płaski w metrach); bez niego układ pierwszej warstwy" }));
            props.insert("nadpisz".into(), json!({ "type": "boolean", "description": "Zastąp istniejący plik wyniku", "default": false }));
            required.push("wynik");
            json!({
                "name": format!("{PREFIX}{}", t.name),
                "description": format!("{}. {} Pliki podaje się ścieżkami; warstwę z pliku, który ma ich kilka, po znaku #, np. dane.gpkg#dzialki.", t.title, t.about),
                "inputSchema": { "type": "object", "properties": props, "required": required }
            })
        })
        .collect()
}

pub fn mcp_call(name: &str, args: &Value) -> Result<Value, String> {
    let s = go(find(name)?, args.as_object().cloned().unwrap_or_default())?;
    Ok(json!({ "plik": s.path, "obiekty": s.count, "uklad": s.epsg, "uwagi": s.notes }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn data(f: &str) -> String {
        format!(
            "{}/../pikieta-tools/tests/data/{f}",
            env!("CARGO_MANIFEST_DIR")
        )
    }

    fn cli(name: &str, args: &[&str]) -> Result<String, String> {
        run(
            name,
            &args.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
        )
    }

    /// Kryterium etapu 6: działki w strefie 50 m od gazociągu z powierzchnią, bez QGIS.
    #[test]
    fn plots_near_pipeline_with_area() {
        let dir = std::env::temp_dir().join(format!("pikieta-cli-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let at = |f: &str| dir.join(f).to_string_lossy().into_owned();
        let (gaz, dz) = (data("gaz.fgb"), data("dzialki.fgb"));
        let (zone, parts, done) = (at("strefa.gpkg"), at("czesci.gpkg"), at("wynik.csv"));
        let r = cli(
            "bufor",
            &[
                "--warstwa",
                &gaz,
                "--odleglosc",
                "50",
                "--polacz",
                "--segmenty=64",
                "--wynik",
                &zone,
            ],
        );
        assert_eq!(
            r.unwrap(),
            format!("Zapisano {zone}: obiektów 1, EPSG:2180")
        );
        let r = cli(
            "przytnij",
            &["--warstwa", &dz, "--maska", &zone, "--wynik", &parts],
        )
        .unwrap();
        // Tyle działek leży nie dalej niż 50 m od gazociągu według QGIS (`wybierz_odleglosc` we wzorcu).
        let w: Value = serde_json::from_slice(&std::fs::read(data("wzor.json")).unwrap()).unwrap();
        let n = w["wybierz_odleglosc"].as_array().unwrap().len();
        assert!(r.contains(&format!("obiektów {n},")), "{r}, wzór {n}");
        let r = mcp_call("pomiary", &json!({ "warstwa": parts, "wynik": done })).unwrap();
        assert_eq!(r["obiekty"], n);
        let csv = std::fs::read_to_string(&done).unwrap();
        assert!(csv.lines().next().unwrap().contains("pow_m2"), "{csv}");
        // Istniejącego pliku nie zastępuje bez zgody, a danych nigdy.
        assert!(cli("rozbij", &["--warstwa", &dz, "--wynik", &done])
            .unwrap_err()
            .contains("już istnieje"));
        assert!(cli(
            "rozbij",
            &["--warstwa", &parts, "--wynik", &parts, "--nadpisz"]
        )
        .unwrap_err()
        .contains("zastąpić"));
        cli("rozbij", &["--warstwa", &dz, "--wynik", &done, "--nadpisz"]).unwrap();
        // Raster z pliku i do pliku.
        let nmt = format!(
            "{}/../pikieta-grid/tests/data/teren.tif",
            env!("CARGO_MANIFEST_DIR")
        );
        let tif = at("spadki.tif");
        assert_eq!(
            cli("teren", &["--raster", &nmt, "--wynik", &tif]).unwrap(),
            format!("Zapisano {tif}")
        );
        assert!(std::fs::metadata(&tif).unwrap().len() > 1000);
        let lines = at("warstwice.geojson");
        assert!(cli(
            "warstwice",
            &["--raster", &tif, "--odstep", "2", "--wynik", &lines]
        )
        .unwrap()
        .contains("EPSG:4326"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn arguments() {
        let t = find("sql").unwrap();
        let v = |s: &[&str]| parse(t, &s.iter().map(|x| x.to_string()).collect::<Vec<_>>());
        assert_eq!(
            Value::Object(
                v(&[
                    "--warstwy",
                    "a.gpkg",
                    "--warstwy=b.gpkg",
                    "--zapytanie",
                    "SELECT 1"
                ])
                .unwrap()
            ),
            json!({ "warstwy": ["a.gpkg", "b.gpkg"], "zapytanie": "SELECT 1" })
        );
        assert!(v(&["--zapytanie"]).unwrap_err().contains("nie ma wartości"));
        assert!(cli("bufor", &["--odleglosc", "-5"])
            .unwrap_err()
            .contains("wynik"));
        assert!(cli("nic", &[]).unwrap_err().contains("Nie ma narzędzia"));
        assert!(help("bufor").unwrap().contains("--odleglosc"));
        assert!(list().contains("czesc_wspolna"));
    }

    #[test]
    fn schema_lists_required_parameters() {
        let all = mcp_tools();
        let t = all
            .iter()
            .find(|t| t["name"] == "gis_zlacz_tabele")
            .unwrap();
        assert_eq!(
            t["inputSchema"]["required"],
            json!(["warstwa", "pole", "druga", "pole_drugiej", "wynik"])
        );
    }
}
