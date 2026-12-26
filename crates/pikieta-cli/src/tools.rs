//! Narzędzia analizy na plikach: polecenia `narzedzia` i `narzedzie` oraz te same narzędzia dla serwera MCP.

use std::fmt::Write;

use pikieta_engine::files::{run_batch, run_tool, Saved, Work};
use pikieta_tools::registry::{Kind, Options, Output, Param, Shape, Tool, TOOLS};
use serde_json::{json, Map, Value};

/// Początek nazw narzędzi w MCP: odróżnia je od obliczeń.
pub const PREFIX: &str = "gis_";
/// Narzędzie MCP, które wykonuje model z pliku.
const MODEL: &str = "model";

/// Plik wyniku; kilka narzędzi ma parametr o tej samej nazwie.
const OUT: &str = "wynik";
/// Tak nazywa się tu parametr narzędzia `wynik` (spływ, kriging, zasięg w sieci).
const OUT_KIND: &str = "rodzaj_wyniku";

/// Nazwa parametru narzędzia w wierszu poleceń i w MCP.
fn outer(name: &str) -> &str {
    if name == OUT {
        OUT_KIND
    } else {
        name
    }
}

fn choices(o: Options) -> String {
    let list: Vec<String> = o.iter().map(|(k, l)| format!("{k} ({l})")).collect();
    list.join(", ")
}

fn kind(k: &Kind) -> String {
    match k {
        Kind::Layer(s) => match s {
            Shape::Any => "plik warstwy",
            Shape::Polygon => "plik warstwy wieloboków",
            Shape::Line => "plik warstwy linii",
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
        Kind::Expr { of } => format!("wyrażenie na polach i geometrii ({of})"),
        Kind::Crs => "kod EPSG, np. 2178".into(),
        Kind::Sql { .. } => "zapytanie SELECT; warstwa nazywa się jak plik, małymi literami".into(),
    }
}

/// Opis parametru: rodzaj, warunek i podpowiedź.
fn describe(p: &Param) -> String {
    let mut s = format!("{}: {}", p.label, kind(&p.kind));
    if let Some((n, is)) = p.when {
        let _ = write!(s, "; tylko przy {} = {}", outer(n), is.join(" albo "));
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
    let t = Work::find(name)?.tool;
    let mut out = format!("{}: {}\n", t.title, t.about);
    for p in t.params {
        let state = match (p.optional, p.default) {
            (true, _) => " [opcjonalny]".to_string(),
            (_, "") => String::new(),
            (_, d) => format!(" [domyślnie {}]", d.trim_matches('"')),
        };
        let _ = writeln!(out, "  --{:<16} {}{state}", outer(p.name), describe(p));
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
        + "\nWarstwę z pliku, który ma ich kilka, wskazuje się po znaku #, np. dane.gpkg#dzialki.\n\
           Kilka plików naraz: --warstwa a.gpkg b.gpkg --wynik wyniki/{nazwa}.gpkg.")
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
        let kind = t
            .params
            .iter()
            .find(|p| outer(p.name) == name)
            .map(|p| p.kind);
        let data = kind.is_some_and(|k| k.is_data());
        let mut values: Vec<String> = value.into_iter().collect();
        // Pliki po jednym parametrze mogą być wymienione po kolei: tak powłoka rozwija `*.gpkg`.
        while values.is_empty() || data {
            match args.get(i).filter(|v| !v.starts_with("--")) {
                Some(v) => values.push(v.clone()),
                None => break,
            }
            i += 1;
        }
        if values.is_empty() {
            if name != "nadpisz" && kind != Some(Kind::Bool) {
                return Err(format!("parametr --{name} nie ma wartości"));
            }
            values.push("tak".into());
        }
        if !data {
            if out.insert(name.into(), json!(values[0])).is_some() {
                return Err(format!("parametr --{name} podano dwa razy"));
            }
            continue;
        }
        let list = out.entry(name).or_insert_with(|| json!([]));
        if let Value::Array(a) = list {
            a.extend(values.into_iter().map(Value::from));
        }
    }
    // Jeden plik to zwykłe wykonanie, kilka: osobne dla każdego.
    for p in t.params {
        if !matches!(p.kind, Kind::Layer(_) | Kind::Raster) {
            continue;
        }
        if let Some(Value::Array(a)) = out.get_mut(outer(p.name)) {
            if a.len() == 1 {
                let one = a.remove(0);
                out.insert(outer(p.name).into(), one);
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

/// Wyniki: plik wejściowy (tylko przy kilku) i zapisany plik albo błąd.
type Results = Vec<(Option<String>, Result<Saved, String>)>;

/// Wspólne dla wiersza poleceń i MCP: `wynik`, `uklad` i `nadpisz` obok parametrów narzędzia.
fn go(w: &Work, mut a: Map<String, Value>) -> Result<Results, String> {
    let Some(Value::String(out)) = a.remove(OUT) else {
        return Err("podaj plik wyniku (wynik)".into());
    };
    let crs = epsg(a.remove("uklad"))?;
    let over = a
        .remove("nadpisz")
        .is_some_and(|v| v == json!(true) || v == "tak");
    if w.tool.params.iter().any(|p| p.name == OUT) {
        if let Some(v) = a.remove(OUT_KIND) {
            a.insert(OUT.into(), v);
        }
    }
    let a = Value::Object(a);
    match w.repeated(&a)? {
        None => Ok(vec![(None, Ok(run_tool(w, &a, &out, crs, over)?))]),
        Some((p, files)) => Ok(run_batch(w, &a, p, &files, &out, crs, over)?
            .into_iter()
            .map(|(f, r)| (Some(f), r))
            .collect()),
    }
}

/// Wykonuje narzędzie z rejestru albo model z pliku `.json`.
pub fn run(name: &str, args: &[String]) -> Result<String, String> {
    let w = Work::find(name)?;
    let results = go(&w, parse(w.tool, args)?)?;
    let (all, mut failed, mut out) = (results.len(), 0, String::new());
    for (from, r) in results {
        if !out.is_empty() {
            out.push('\n');
        }
        match r {
            Ok(s) => {
                let _ = match s.count {
                    Some(n) => write!(out, "Zapisano {}: obiektów {n}, EPSG:{}", s.path, s.epsg),
                    None => write!(out, "Zapisano {}", s.path),
                };
                for n in s.notes {
                    let _ = write!(out, "\n  {n}");
                }
            }
            Err(e) => {
                failed += 1;
                let _ = write!(out, "Błąd, {}: {e}", from.unwrap_or_default());
            }
        }
    }
    if failed > 0 {
        return Err(format!("{out}\nNie udało się: {failed} z {all}"));
    }
    Ok(out)
}

/// Narzędzia w postaci dla MCP, ze schematem z rejestru.
pub fn mcp_tools() -> Vec<Value> {
    let mut all: Vec<Value> = TOOLS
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
                    Kind::Layer(_) | Kind::Raster => {
                        json!({ "type": ["string", "array"], "items": { "type": "string" } })
                    }
                    Kind::Crs => json!({ "type": "integer" }),
                    _ => json!({ "type": "string" }),
                };
                s["description"] = json!(describe(p));
                if !p.default.is_empty() {
                    s["default"] = p.default_value();
                } else if !p.optional && p.when.is_none() {
                    required.push(outer(p.name));
                }
                props.insert(outer(p.name).into(), s);
            }
            let formats = match t.output {
                Output::Vector => "Ścieżka wyniku: .gpkg, .fgb, .geojson, .zip (Shapefile), .csv, .kml, .gml, .parquet",
                Output::Raster => "Ścieżka wyniku: .tif",
            };
            props.insert(OUT.into(), json!({ "type": "string", "description": formats }));
            props.insert("uklad".into(), json!({ "type": "integer", "description": "Układ obliczeń (EPSG, płaski w metrach); bez niego układ pierwszej warstwy" }));
            props.insert("nadpisz".into(), json!({ "type": "boolean", "description": "Zastąp istniejący plik wyniku", "default": false }));
            required.push(OUT);
            json!({
                "name": format!("{PREFIX}{}", t.name),
                "description": format!("{}. {} Pliki podaje się ścieżkami; warstwę z pliku, który ma ich kilka, po znaku #, np. dane.gpkg#dzialki. Lista plików w jednym parametrze warstwy albo rastra daje osobny wynik dla każdego; wynik ma wtedy w nazwie {{nazwa}}.", t.title, t.about),
                "inputSchema": { "type": "object", "properties": props, "required": required }
            })
        })
        .collect();
    all.push(json!({
        "name": format!("{PREFIX}{MODEL}"),
        "description": "Wykonuje model: kilka narzędzi gis_ po kolei, zapisane w pliku .json (z Pikiety: Analiza, Moje modele, Zapisz do pliku). Bez parametru wynik zwraca opis parametrów modelu.",
        "inputSchema": { "type": "object", "properties": {
            "plik": { "type": "string", "description": "Plik modelu .json" },
            "parametry": { "type": "object", "description": "Parametry modelu; warstwy i rastry jako ścieżki" },
            "wynik": { "type": "string", "description": "Ścieżka wyniku" },
            "uklad": { "type": "integer", "description": "Układ obliczeń (EPSG)" },
            "nadpisz": { "type": "boolean", "default": false }
        }, "required": ["plik"] }
    }));
    all
}

pub fn mcp_call(name: &str, args: &Value) -> Result<Value, String> {
    let mut a = args.as_object().cloned().unwrap_or_default();
    let file;
    let name = if name == MODEL {
        file = match a.remove("plik") {
            Some(Value::String(s)) if s.to_ascii_lowercase().ends_with(".json") => s,
            _ => return Err("podaj plik modelu .json (plik)".into()),
        };
        if !a.contains_key("wynik") {
            return Ok(json!({ "opis": help(&file)? }));
        }
        if let Some(Value::Object(p)) = a.remove("parametry") {
            for (k, v) in p {
                a.entry(k).or_insert(v);
            }
        }
        &file
    } else {
        name
    };
    let show =
        |s: Saved| json!({ "plik": s.path, "obiekty": s.count, "uklad": s.epsg, "uwagi": s.notes });
    let mut all = go(&Work::find(name)?, a)?;
    if all.len() == 1 && all[0].0.is_none() {
        return all.remove(0).1.map(show);
    }
    Ok(all
        .into_iter()
        .map(|(f, r)| match r {
            Ok(s) => {
                let mut v = show(s);
                v["zrodlo"] = json!(f);
                v
            }
            Err(e) => json!({ "zrodlo": f, "blad": e }),
        })
        .collect())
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
        let t = Work::find("sql").unwrap().tool;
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
        // Kilka plików po jednym parametrze i zwykły parametr po nich.
        let t = Work::find("bufor").unwrap().tool;
        let a: Vec<String> = "--warstwa a.fgb b.fgb --polacz --odleglosc 5"
            .split(' ')
            .map(String::from)
            .collect();
        assert_eq!(
            Value::Object(parse(t, &a).unwrap()),
            json!({ "warstwa": ["a.fgb", "b.fgb"], "polacz": "tak", "odleglosc": "5" })
        );
    }

    #[test]
    fn many_files_and_models() {
        let dir = std::env::temp_dir().join(format!("pikieta-model-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let at = |f: &str| dir.join(f).to_string_lossy().into_owned();
        let (gaz, dz, st) = (data("gaz.fgb"), data("dzialki.fgb"), data("strefy.fgb"));
        let out = at("{nazwa}_punkty.gpkg");
        let r = cli("centroidy", &["--warstwa", &dz, &st, "--wynik", &out]).unwrap();
        assert_eq!(r.lines().count(), 2, "{r}");
        assert!(std::fs::metadata(at("strefy_punkty.gpkg")).is_ok());
        // Błąd jednego pliku nie zatrzymuje drugiego.
        let out = at("{nazwa}_nowe.gpkg");
        let e = cli(
            "centroidy",
            &["--warstwa", "brak.fgb", &dz, "--wynik", &out],
        )
        .unwrap_err();
        assert!(
            e.contains("Błąd, brak.fgb") && e.ends_with("Nie udało się: 1 z 2"),
            "{e}"
        );
        assert!(std::fs::metadata(at("dzialki_nowe.gpkg")).is_ok());
        assert!(cli("centroidy", &["--warstwa", &dz, &st, "--wynik", &gaz])
            .unwrap_err()
            .contains("{nazwa}"));
        // Zmiana układu bez podawania układu obliczeń, także z danych geograficznych.
        let (wgs, back) = (at("wgs.geojson"), at("powrot.fgb"));
        cli(
            "zmien_uklad",
            &["--warstwa", &dz, "--epsg", "4326", "--wynik", &wgs],
        )
        .unwrap();
        let r = cli(
            "zmien_uklad",
            &["--warstwa", &wgs, "--epsg", "2178", "--wynik", &back],
        );
        assert!(r.unwrap().contains("EPSG:2178"));

        let model = at("blisko.json");
        let text = json!({ "format": "pikieta-model", "version": 1, "title": "Działki blisko", "about": "Test",
            "params": [
                { "name": "os", "label": "Oś", "kind": { "type": "layer", "shape": "line" }, "default": null, "optional": false },
                { "name": "dzialki", "label": "Działki", "kind": { "type": "layer", "shape": "polygon" }, "default": null, "optional": false },
                { "name": "odleglosc", "label": "Odległość [m]", "kind": { "type": "number", "min": 0, "max": null }, "default": 50, "optional": false }
            ],
            "steps": [
                { "tool": "wybierz", "values": { "warstwa": { "param": "dzialki" }, "druga": { "param": "os" }, "relacja": "odleglosc", "odleglosc": { "param": "odleglosc" } } },
                { "tool": "pomiary", "values": { "warstwa": { "step": 1 } } }
            ] });
        std::fs::write(&model, text.to_string()).unwrap();
        assert!(help(&model).unwrap().contains("--odleglosc"));
        let csv = at("blisko.csv");
        let r = cli(&model, &["--os", &gaz, "--dzialki", &dz, "--wynik", &csv]).unwrap();
        let w: Value = serde_json::from_slice(&std::fs::read(data("wzor.json")).unwrap()).unwrap();
        let n = w["wybierz_odleglosc"].as_array().unwrap().len();
        assert!(r.contains(&format!("obiektów {n},")), "{r}");
        let a = json!({ "plik": model, "parametry": { "os": gaz, "dzialki": dz, "odleglosc": 0 }, "wynik": at("0.csv") });
        assert!(mcp_call("model", &a).unwrap()["obiekty"].as_u64().unwrap() < n as u64);
        assert!(
            mcp_call("model", &json!({ "plik": model })).unwrap()["opis"]
                .as_str()
                .unwrap()
                .contains("Oś")
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Parametr narzędzia `wynik` nie zasłania pliku wyniku.
    #[test]
    fn result_kind_and_result_file() {
        let taken = [OUT, OUT_KIND, "uklad", "nadpisz"];
        for t in TOOLS {
            for p in t.params {
                assert!(
                    !taken.contains(&outer(p.name)) || p.name == OUT,
                    "{}",
                    t.name
                );
            }
        }
        let dir = std::env::temp_dir().join(format!("pikieta-rodzaj-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let at = |f: &str| dir.join(f).to_string_lossy().into_owned();
        let nmt = format!(
            "{}/../pikieta-grid/tests/data/teren.tif",
            env!("CARGO_MANIFEST_DIR")
        );
        let (usual, area, pits, dir_cli, dir_mcp) = (
            at("0.tif"),
            at("1.tif"),
            at("2.tif"),
            at("3.tif"),
            at("4.tif"),
        );
        let go = |kind: &str, out: &str| {
            cli(
                "splyw",
                &["--raster", &nmt, "--rodzaj_wyniku", kind, "--wynik", out],
            )
        };
        cli("splyw", &["--raster", &nmt, "--wynik", &usual]).unwrap();
        go("zlewnia", &area).unwrap();
        go("wypelniony", &pits).unwrap();
        go("kierunek", &dir_cli).unwrap();
        let a = json!({ "raster": nmt, "rodzaj_wyniku": "kierunek", "wynik": dir_mcp });
        mcp_call("splyw", &a).unwrap();
        let read = |f: &str| std::fs::read(f).unwrap();
        assert_eq!(read(&usual), read(&area));
        assert_ne!(read(&area), read(&pits));
        assert_ne!(read(&area), read(&dir_cli));
        assert_eq!(read(&dir_cli), read(&dir_mcp));
        assert!(go("nic", &at("5.tif")).is_err());
        std::fs::remove_dir_all(&dir).unwrap();

        let h = help("zasieg_sieci").unwrap();
        assert!(h.contains("--rodzaj_wyniku") && h.contains("tylko przy rodzaj_wyniku = obszar"));
        assert_eq!(h.matches("\n  --wynik ").count(), 1, "{h}");
        let all = mcp_tools();
        let t = all.iter().find(|t| t["name"] == "gis_splyw").unwrap();
        let props = &t["inputSchema"]["properties"];
        assert!(props["rodzaj_wyniku"]["enum"].is_array() && props["wynik"]["enum"].is_null());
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
