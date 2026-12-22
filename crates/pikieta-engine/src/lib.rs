//! Silnik warstw: dokumenty i polecenia. Aplikacja na komputer (Tauri) i wątek roboczy przeglądarki (WASM)
//! wołają te same polecenia po nazwie, z argumentami w JSON; odpowiedzią jest JSON albo bajty.
//!
//! Nowe polecenie dodaje się w jednym miejscu: w [`COMMANDS`] i w `run`.

mod gml;
#[cfg(feature = "wasm")]
pub mod wasm;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use pikieta_gml::GmlDocument;
use serde_json::Value;

/// Odpowiedź polecenia.
#[derive(Debug, PartialEq)]
pub enum Reply {
    /// Dokument JSON.
    Json(String),
    Bytes(Vec<u8>),
}

impl Reply {
    fn json(v: impl Into<Value>) -> Result<Self, String> {
        Ok(Reply::Json(v.into().to_string()))
    }
}

/// Postęp i przerwanie zadania.
pub struct Job<'a> {
    pub progress: &'a dyn Fn(u64, u64, &str),
    pub cancelled: &'a AtomicBool,
}

static NEVER: AtomicBool = AtomicBool::new(false);
impl Job<'static> {
    pub const NONE: Job<'static> = Job {
        progress: &|_, _, _| {},
        cancelled: &NEVER,
    };
}

/// Polecenie silnika.
pub struct Command {
    pub name: &'static str,
    /// Zmienia dokument (trafia do dziennika zmian i cofania po stronie interfejsu).
    pub edits: bool,
    pub about: &'static str,
}

const fn read(name: &'static str, about: &'static str) -> Command {
    Command {
        name,
        edits: false,
        about,
    }
}
const fn edit(name: &'static str, about: &'static str) -> Command {
    Command {
        name,
        edits: true,
        about,
    }
}

/// Polecenia na otwartym dokumencie. Każde działa dla GML i dla pozostałych formatów, chyba że opis mówi inaczej.
pub const COMMANDS: &[Command] = &[
    read("index", "klasy, liczby i listy obiektów"),
    read("issues", "uwagi z wczytania i walidacji"),
    read("render", "geometria całej warstwy w układzie epsg"),
    read(
        "window",
        "geometria i opisy obiektów w prostokącie bbox przy pikselu res",
    ),
    read(
        "extent",
        "zasięg warstwy albo obiektów list w układzie epsg",
    ),
    read("texts", "teksty kartograficzne (GML)"),
    read("fields", "pola klasy z typami"),
    read("rows", "numery obiektów klasy: szukanie i sortowanie"),
    read("cells", "wartości obiektów o podanych numerach"),
    read("properties", "atrybuty jednego obiektu"),
    read(
        "find",
        "numery obiektów o podanych stałych identyfikatorach",
    ),
    read("geometry", "geometria obiektu jako GeoJSON"),
    edit("set", "zmiana atrybutu"),
    edit("setGeometry", "zmiana geometrii"),
    edit("feature", "usunięcie, przywrócenie albo powielenie obiektu"),
    edit("save", "zapis zmian w pliku źródłowym"),
    read("export", "zapis w formacie wymiany"),
    read("quality", "kontrola jakości wieloboków"),
    read("neighbours", "obiekty stykające się z podanymi"),
];

pub(crate) enum Document {
    Gml(Box<gml::Gml>),
    #[cfg(feature = "tables")]
    Table(Box<pikieta_data::Table>),
}

/// Argumenty polecenia: obiekt JSON z czytelnym błędem, gdy czegoś brakuje.
struct Args<'a>(&'a Value);

impl Args<'_> {
    fn text(&self, k: &str) -> Result<&str, String> {
        self.0[k]
            .as_str()
            .ok_or_else(|| format!("brak argumentu {k}"))
    }
    fn num(&self, k: &str) -> Result<usize, String> {
        self.0[k]
            .as_u64()
            .map(|v| v as usize)
            .ok_or_else(|| format!("brak argumentu {k}"))
    }
    fn real(&self, k: &str) -> Result<f64, String> {
        self.0[k]
            .as_f64()
            .ok_or_else(|| format!("brak argumentu {k}"))
    }
    /// Układ mapy; 0, gdy nie podano (układ pliku).
    fn epsg(&self) -> u32 {
        self.0["epsg"].as_u64().unwrap_or(0) as u32
    }
    fn texts(&self, k: &str) -> Vec<String> {
        let list = self.0[k].as_array().into_iter().flatten();
        list.filter_map(|v| v.as_str().map(str::to_string))
            .collect()
    }
    fn nums(&self, k: &str) -> Vec<usize> {
        let list = self.0[k].as_array().into_iter().flatten();
        list.filter_map(|v| v.as_u64().map(|n| n as usize))
            .collect()
    }
}

/// Numery jako `u32` (little endian): milion wierszy to 4 MB zamiast kilkunastu w JSON.
fn numbers(list: &[u32]) -> Reply {
    Reply::Bytes(list.iter().flat_map(|n| n.to_le_bytes()).collect())
}

/// Zapis przez plik tymczasowy obok i podmianę: awaria nie zniszczy poprzedniej wersji.
#[cfg(not(target_family = "wasm"))]
pub fn write_file(path: &str, bytes: &[u8]) -> Result<(), String> {
    let fail = |e: std::io::Error| format!("Nie można zapisać pliku: {e}");
    // Dowiązanie: podmienia się plik, na który wskazuje, a nie samo dowiązanie.
    let target = std::fs::canonicalize(path).unwrap_or_else(|_| path.into());
    let mut tmp = target.clone().into_os_string();
    tmp.push(format!(".{}.tmp", std::process::id()));
    let result = (|| {
        let mut f = std::fs::File::create(&tmp)?;
        std::io::Write::write_all(&mut f, bytes)?;
        f.sync_all()?;
        if let Ok(m) = std::fs::metadata(&target) {
            let _ = std::fs::set_permissions(&tmp, m.permissions());
        }
        std::fs::rename(&tmp, &target)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result.map_err(fail)
}

#[cfg(feature = "tables")]
fn table(t: &mut pikieta_data::Table, op: &str, a: &Args, job: &Job) -> Result<Reply, String> {
    use pikieta_data::{export, Ctl, Window};
    use serde_json::json;
    let ctl = Ctl {
        progress: job.progress,
        cancelled: &|| job.cancelled.load(Ordering::Relaxed),
    };
    match op {
        "index" => t.index_json().map(Reply::Json),
        "issues" => {
            let list: Vec<Value> = t
                .notes
                .iter()
                .map(|n| json!({ "severity": "info", "feature": null, "message": n }))
                .collect();
            Reply::json(list)
        }
        "render" => t.render(a.epsg()).map(Reply::Bytes),
        "window" => {
            let b: Vec<f64> = a.0["bbox"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_f64)
                .collect();
            let bbox = b.try_into().map_err(|_| "brak argumentu bbox")?;
            let w = Window {
                bbox,
                res: a.real("res")?,
            };
            t.window(a.epsg(), w, &ctl).map(Reply::Bytes)
        }
        "extent" if a.0["list"].is_array() => {
            Reply::json(json!(t.extent_of(&a.nums("list"), a.epsg())?))
        }
        "extent" => Reply::json(json!(t.extent(a.epsg(), &ctl)?)),
        "texts" => Reply::json(json!([])),
        "fields" => t.fields_json(a.text("class")?).map(Reply::Json),
        "rows" => t
            .rows(
                a.text("class")?,
                a.0["search"].as_str().unwrap_or(""),
                a.0["sort"].as_str(),
                a.0["desc"].as_bool().unwrap_or(false),
                &ctl,
            )
            .map(|v| numbers(&v)),
        "cells" => t.cells_json(&a.nums("list")).map(Reply::Json),
        "properties" => t.properties_json(a.num("feature")?).map(Reply::Json),
        "find" => {
            let found: Vec<Option<usize>> = a.texts("ids").iter().map(|i| t.find(i)).collect();
            Reply::json(json!(found))
        }
        "geometry" => t.geometry(a.num("feature")?, a.epsg()).map(Reply::Json),
        "set" => Reply::json(t.set(a.num("feature")?, a.text("key")?, a.text("value")?)?),
        "setGeometry" => {
            Reply::json(t.set_geometry(a.num("feature")?, a.text("geojson")?, a.epsg())?)
        }
        "feature" => {
            let n = a.num("feature")?;
            Reply::json(match a.text("op")? {
                "delete" => t.delete(n).map(|_| n)?,
                "restore" => t.restore(n).map(|_| n)?,
                "copy" => t.copy(n)?,
                other => return Err(format!("nieznana operacja {other}")),
            })
        }
        "save" => {
            t.save(&ctl)?;
            Reply::json(Value::Null)
        }
        "export" => {
            let format = a.text("format")?;
            let (epsg, hidden, name) = (a.epsg(), a.texts("hidden"), a.text("name")?);
            // Znaki mapy zasadniczej w DXF ma tylko nasz pisarz, który pracuje na dokumencie GML.
            let e = if format == "dxf" {
                let gml = export::export(t, "gml", epsg, &hidden, name)?;
                let doc = GmlDocument::parse_bytes(&gml.bytes).map_err(|e| e.to_string())?;
                let bytes = doc.to_dxf(None, a.real("textHeight")?, &[]);
                export::Exported {
                    bytes,
                    notes: gml.notes,
                }
            } else {
                export::export(t, format, epsg, &hidden, name)?
            };
            Ok(Reply::Bytes(gml::with_notes(e.bytes, &e.notes)))
        }
        "quality" => {
            let f = t.features(a.epsg(), &a.texts("hidden"))?;
            Ok(Reply::Json(pikieta_formats::quality_features(
                &f.list,
                &f.index,
                a.real("tolerance")?,
            )))
        }
        "neighbours" => {
            let f = t.features(a.epsg(), &[])?;
            Reply::json(json!(pikieta_formats::neighbours_features(
                &f.list,
                &f.index,
                &a.nums("selected"),
                a.real("tolerance")?
            )))
        }
        other => Err(format!("nieznane polecenie {other}")),
    }
}

type Shared = Arc<Mutex<Document>>;

/// Otwarte dokumenty. Każdy ma własną blokadę, więc długa praca na jednej warstwie nie wstrzymuje innych.
pub struct Engine {
    next: AtomicU64,
    docs: Mutex<HashMap<String, Shared>>,
}

impl Default for Engine {
    fn default() -> Self {
        #[cfg(feature = "tables")]
        pikieta_data::connect_crs();
        Engine {
            next: AtomicU64::new(0),
            docs: Mutex::default(),
        }
    }
}

impl Engine {
    fn insert(&self, doc: Document) -> Result<String, String> {
        let id = format!("d{}", self.next.fetch_add(1, Ordering::Relaxed));
        self.docs
            .lock()
            .map_err(|_| "blokada dokumentów")?
            .insert(id.clone(), Arc::new(Mutex::new(doc)));
        Ok(id)
    }

    /// Otwiera GML z tekstu.
    pub fn open_text(&self, text: &str) -> Result<String, String> {
        let d = GmlDocument::parse(text).map_err(|e| format!("Błąd XML w {e}"))?;
        self.insert(Document::Gml(Box::new(gml::Gml::new(d))))
    }

    /// Otwiera pliki z pamięci (Shapefile razem z towarzyszącymi). `options`: `only` nazwy warstw,
    /// `epsg` układ przyjęty dla pliku bez opisu układu.
    pub fn open_files(
        &self,
        files: Vec<(String, Vec<u8>)>,
        options: &Value,
        job: &Job,
    ) -> Result<String, String> {
        if let [(name, bytes)] = files.as_slice() {
            if is_gml(name) {
                let d = GmlDocument::parse_bytes(bytes).map_err(|e| format!("Błąd XML w {e}"))?;
                return self.insert(Document::Gml(Box::new(gml::Gml::new(d))));
            }
        }
        #[cfg(feature = "tables")]
        return self.open_table(pikieta_data::Input::Files(files), options, job);
        #[cfg(not(feature = "tables"))]
        {
            let _ = (options, job);
            Err("Ten format wymaga modułu danych.".into())
        }
    }

    /// Otwiera plik z dysku.
    #[cfg(not(target_family = "wasm"))]
    pub fn open_path(&self, path: &str, options: &Value, job: &Job) -> Result<String, String> {
        if is_gml(path) {
            let bytes =
                std::fs::read(path).map_err(|e| format!("Nie można odczytać pliku: {e}"))?;
            return self.open_files(vec![(path.into(), bytes)], options, job);
        }
        #[cfg(feature = "tables")]
        return self.open_table(pikieta_data::Input::Path(path.into()), options, job);
        #[cfg(not(feature = "tables"))]
        Err("Ten format wymaga modułu danych.".into())
    }

    #[cfg(feature = "tables")]
    fn open_table(
        &self,
        input: pikieta_data::Input,
        options: &Value,
        job: &Job,
    ) -> Result<String, String> {
        let a = Args(options);
        let ctl = pikieta_data::Ctl {
            progress: job.progress,
            cancelled: &|| job.cancelled.load(Ordering::Relaxed),
        };
        let epsg = a.epsg();
        let t = pikieta_data::open(input, &a.texts("only"), (epsg != 0).then_some(epsg), &ctl)?;
        self.insert(Document::Table(Box::new(t)))
    }

    /// Warstwy pliku do wyboru, JSON: `[{table, count, geom_type, epsg}]`.
    #[cfg(feature = "tables")]
    pub fn list(input: &pikieta_data::Input) -> Result<String, String> {
        let list: Vec<Value> = pikieta_data::list(input)?
            .into_iter()
            .map(|l| {
                serde_json::json!({
                    "table": l.name, "count": l.count, "geom_type": l.geometry, "epsg": l.epsg
                })
            })
            .collect();
        Ok(Value::Array(list).to_string())
    }

    /// Wykonuje polecenie na dokumencie.
    pub fn call(&self, id: &str, op: &str, args: &Value, job: &Job) -> Result<Reply, String> {
        let doc = self
            .docs
            .lock()
            .map_err(|_| "blokada dokumentów")?
            .get(id)
            .cloned()
            .ok_or("dokument nie jest wczytany")?;
        let mut doc = doc.lock().map_err(|_| "blokada dokumentu")?;
        #[cfg(not(feature = "tables"))]
        let _ = job;
        match &mut *doc {
            Document::Gml(d) => d.run(op, &Args(args)),
            #[cfg(feature = "tables")]
            Document::Table(t) => table(t, op, &Args(args), job),
        }
    }

    pub fn close(&self, id: &str) {
        let doc = self.docs.lock().ok().and_then(|mut d| d.remove(id));
        drop(doc);
    }
}

/// Pliki GML otwiera nasz sterownik: bezstratny zapis i polskie profile.
fn is_gml(name: &str) -> bool {
    let e = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    e == "gml" || e == "xml"
}

#[cfg(test)]
mod tests;
