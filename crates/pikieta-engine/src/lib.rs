//! Silnik warstw: dokumenty i polecenia. Aplikacja na komputer (Tauri) i wątek roboczy przeglądarki (WASM)
//! wołają te same polecenia po nazwie, z argumentami w JSON; odpowiedzią jest JSON albo bajty.
//!
//! Nowe polecenie dodaje się w jednym miejscu: w [`COMMANDS`] i w `run`.

#[cfg(all(feature = "rasters", feature = "tables", not(target_family = "wasm")))]
pub mod files;
mod gml;
#[cfg(feature = "rasters")]
mod grid;
#[cfg(feature = "tables")]
mod join;
/// Moduł startowy przeglądarki nie zna dołączonych pól: warstwę z nimi otwiera moduł danych.
#[cfg(not(feature = "tables"))]
mod join {
    pub(crate) struct Join;
}
mod look;
#[cfg(feature = "tables")]
mod table;
mod topology;
#[cfg(feature = "wasm")]
pub mod wasm;

#[cfg(all(feature = "rasters", not(target_family = "wasm")))]
pub use pikieta_grid::lazcut;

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
    read(
        "geometry",
        "geometria obiektu jako GeoJSON; z argumentem z także wysokości",
    ),
    read(
        "solid",
        "geometria z wysokościami dla widoku 3D, w prostokącie bbox",
    ),
    read("links", "powiązania obiektu w obie strony (GML)"),
    read(
        "extract",
        "działka z podmiotami, budynkami i otoczeniem do wypisu (GML EGiB)",
    ),
    read(
        "control",
        "łuki, rzędne GESUT bez obiektu i budynki z innym polem zabudowy niż kontur (GML)",
    ),
    read(
        "conform",
        "zgodność z opisem standardu baz z 2021 r. z argumentu standard (GML)",
    ),
    read("parcels", "działki ewidencyjne z klasoużytkami (GML EGiB)"),
    read(
        "changes",
        "zmiany działek względem stanu old z polecenia parcels (GML EGiB)",
    ),
    read("object", "pola obiektu do formularza standardu z 2021 r. (GML)"),
    read(
        "referrers",
        "obiekty spoza listy list, które na nią wskazują (GML)",
    ),
    read(
        "signs",
        "pola fields i geometrie pomocnicze shapes obiektów list do znaków umownych (GML)",
    ),
    read(
        "signIndex",
        "opisy z PrezentacjaGraficzna, obroty symboli i sieci rzędnych GESUT (GML)",
    ),
    read(
        "movedLabel",
        "pola etykieta prezentacji feature z opisem n w miejscu at i obrotem turn (GML)",
    ),
    read("filePoints", "punkty points zapisane w układzie pliku (GML)"),
    read("dangling", "odwołania do usuniętych obiektów (GML)"),
    read("hosts", "obiekty GESUT najbliższe rzędnej feature"),
    read(
        "byPlace",
        "obiekty klas classes pasujące położeniem do obiektu feature (GML)",
    ),
    read(
        "history",
        "obiekty GML dodane, zmienione i usunięte od wczytania pliku",
    ),
    read(
        "versions",
        "plik GML z historią wersji: chwila at, numer operatu survey, poprzednie wersje archive, same zmiany only",
    ),
    edit("settle", "zmiany zapisano w pliku źródłowym (GML)"),
    edit(
        "insert",
        "nowy obiekt GML z wycinka xml z geometrią geojson w układzie epsg",
    ),
    edit(
        "field",
        "zamiana pola name obiektu GML na elementy z wycinka xml (za polami before); zwraca poprzednią treść",
    ),
    edit("add", "nowy obiekt klasy z geometrią (nie GML)"),
    edit("set", "zmiana atrybutu"),
    edit("setGeometry", "zmiana geometrii"),
    edit(
        "feature",
        "usunięcie, przywrócenie albo powielenie obiektu; w GML także zamiana łuków na łamane (straighten, tolerance) i powiązanie rzędnej z obiektem (link, to) oraz ich cofnięcie (unstraighten, unlink)",
    ),
    edit("save", "zapis zmian w pliku źródłowym"),
    edit(
        "setMany",
        "zmiana atrybutu wielu obiektów: values to pary numer i tekst",
    ),
    edit("addField", "nowe pole na końcu klasy"),
    edit("dropField", "usunięcie ostatnio dodanego pola"),
    read("export", "zapis w formacie wymiany"),
    read(
        "features",
        "obiekty klasy dla narzędzi: FlatGeobuf w układzie epsg, z filtrem warstwy i wyborem list",
    ),
    read(
        "look",
        "wygląd: filtr, klasy stylu i etykiety; z argumentem list tylko dla podanych obiektów",
    ),
    read(
        "check",
        "sprawdzenie wyrażenia i wynik dla pierwszego obiektu",
    ),
    read(
        "matching",
        "numery obiektów klasy, które spełniają warunek expr",
    ),
    read(
        "numbers",
        "numery obiektów, które daje features, w tej samej kolejności",
    ),
    read(
        "lookup",
        "wartości pól fields według pola key: tabela do dołączenia w innej warstwie",
    ),
    read(
        "join",
        "dołączone pola z innych warstw (joins: class, key, names i rows z lookup); zastępuje poprzednie",
    ),
    read("distinct", "unikalne wartości wyrażenia"),
    read("breaks", "granice przedziałów wartości wyrażenia"),
    read("calculate", "podgląd nowych wartości pola z wyrażenia"),
    read("quality", "kontrola jakości wieloboków"),
    read("neighbours", "obiekty stykające się z podanymi"),
    read(
        "shared",
        "nowe geometrie obiektów, które mają wierzchołki wspólne ze zmienianą geometrią",
    ),
];

pub(crate) enum Document {
    Gml(Box<gml::Gml>),
    #[cfg(feature = "tables")]
    Table(Box<pikieta_data::Table>),
}

impl Document {
    fn rows(&mut self) -> &mut dyn look::Rows {
        match self {
            Document::Gml(d) => &mut **d,
            #[cfg(feature = "tables")]
            Document::Table(t) => &mut **t,
        }
    }

    fn windowed(&self) -> bool {
        match self {
            Document::Gml(_) => false,
            #[cfg(feature = "tables")]
            Document::Table(t) => t.windowed(),
        }
    }

    fn run(
        &mut self,
        op: &str,
        a: &Args,
        job: &Job,
        look: Option<&look::Look>,
        joins: &[join::Join],
    ) -> Result<Reply, String> {
        #[cfg(not(feature = "tables"))]
        let _ = (job, joins);
        match self {
            Document::Gml(d) if op == "solid" => Ok(d.solid(a, look)),
            Document::Gml(d) => d.run(op, a),
            #[cfg(feature = "tables")]
            Document::Table(t) => table::run(t, op, a, job, look, joins),
        }
    }
}

/// Otwarty dokument razem z ustawionym wyglądem.
struct Open {
    doc: Document,
    look: Option<look::Look>,
    /// Ustawiony wygląd w postaci z polecenia i jego układ: nowe pola przesuwają numery kolumn.
    #[cfg(feature = "tables")]
    looks: Option<(Value, u32)>,
    joins: Vec<join::Join>,
}

/// Obiekty z dołączonymi polami. Osobna funkcja na polach `Open`, bo wygląd jest wtedy pożyczony obok.
#[cfg(not(feature = "tables"))]
fn with<'a>(doc: &'a mut Document, _: &[join::Join]) -> &'a mut dyn look::Rows {
    doc.rows()
}
#[cfg(feature = "tables")]
fn with<'a>(doc: &'a mut Document, joins: &'a [join::Join]) -> join::With<'a> {
    join::With {
        rows: doc.rows(),
        joins,
    }
}

impl Open {
    fn call(&mut self, op: &str, a: &Args, job: &Job) -> Result<Reply, String> {
        let epsg = a.epsg();
        match op {
            // Inny wygląd niż na ekranie (kompozycja na wydruku): liczony na bok, bez zmiany ustawionego.
            "look" if a.0["aside"] == true => {
                let looks =
                    look::Look::new(&mut with(&mut self.doc, &self.joins), &a.0["looks"], epsg)?;
                let mine = self.look.replace(looks);
                let r = self.look(&Args(&serde_json::json!({ "epsg": epsg })));
                self.look = mine;
                r
            }
            "window" if a.0["looks"].is_object() => {
                let looks =
                    look::Look::new(&mut with(&mut self.doc, &self.joins), &a.0["looks"], epsg)?;
                self.doc.run(op, a, job, Some(&looks), &self.joins)
            }
            "look" => self.look(a),
            "check" => Reply::json(look::check(
                &mut with(&mut self.doc, &self.joins),
                a.text("class")?,
                a.text("expr")?,
                epsg,
            )?),
            "matching" => look::matching(
                &mut with(&mut self.doc, &self.joins),
                a.text("class")?,
                a.text("expr")?,
                epsg,
                self.look.as_ref(),
            )
            .map(|l| numbers(&l)),
            #[cfg(feature = "tables")]
            "lookup" => Reply::json(join::lookup(
                self.doc.rows(),
                a.text("class")?,
                a.text("key")?,
                &a.texts("fields"),
            )?),
            #[cfg(feature = "tables")]
            "join" => {
                let list = a.0["joins"].as_array().into_iter().flatten();
                let joins: Vec<join::Join> =
                    list.map(join::Join::read).collect::<Result<_, _>>()?;
                let counts: Vec<[usize; 2]> = joins
                    .iter()
                    .map(|j| j.matched(self.doc.rows()))
                    .collect::<Result<_, _>>()?;
                self.joins = joins;
                self.again()?;
                Reply::json(serde_json::json!(counts))
            }
            #[cfg(feature = "tables")]
            "fields" | "cells" | "properties" if !self.joins.is_empty() => {
                let Reply::Json(r) = self.doc.run(op, a, job, None, &[])? else {
                    return Err("nieoczekiwana odpowiedź".into());
                };
                self.extend(op, a, &r)
            }
            "numbers" => {
                let list = a.0["list"].is_array().then(|| a.nums("list"));
                self.numbers(a.text("class")?, list).map(|l| numbers(&l))
            }
            "distinct" => Reply::json(look::distinct(
                &mut with(&mut self.doc, &self.joins),
                a.text("class")?,
                a.text("expr")?,
                epsg,
                a.0["sum"].as_str(),
            )?),
            "breaks" => Reply::json(look::breaks(
                &mut with(&mut self.doc, &self.joins),
                a.text("class")?,
                a.text("expr")?,
                epsg,
                a.0["method"].as_str().unwrap_or(""),
                a.num("n")?,
            )?),
            "calculate" => {
                let mut list = a.nums("list");
                list.sort_unstable();
                let only = a.0["list"].is_array().then_some(list.as_slice());
                Reply::json(look::calculate(
                    &mut with(&mut self.doc, &self.joins),
                    a.text("class")?,
                    a.text("key")?,
                    a.text("expr")?,
                    epsg,
                    only,
                    self.look.as_ref(),
                )?)
            }
            "setMany" => self.set_many(a, job),
            "shared" => self.shared(a, job),
            "features" => self
                .features(
                    a.text("class")?,
                    epsg,
                    a.0["list"].is_array().then(|| a.nums("list")),
                )
                .map(Reply::Bytes),
            "rows" => {
                let r = self.rows(a, job)?;
                Ok(match (&self.look, r) {
                    // Filtr warstwy dotyczy także tabeli.
                    (Some(l), Reply::Bytes(b)) => Reply::Bytes(
                        b.as_chunks::<4>()
                            .0
                            .iter()
                            .filter(|c| !l.hides(u32::from_le_bytes(**c) as usize))
                            .flatten()
                            .copied()
                            .collect(),
                    ),
                    (_, r) => r,
                })
            }
            _ => {
                let r = self.doc.run(op, a, job, self.look.as_ref(), &self.joins)?;
                if let Some(l) = &mut self.look {
                    // Zmieniony obiekt mógł zmienić klasę stylu albo przestać przechodzić przez filtr.
                    match (op, &r) {
                        ("set" | "setGeometry", _) => l.refresh(
                            &mut with(&mut self.doc, &self.joins),
                            Some(&[a.num("feature")?]),
                        )?,
                        ("feature" | "add", Reply::Json(n)) => {
                            let n: usize = n.parse().unwrap_or(0);
                            l.refresh(&mut with(&mut self.doc, &self.joins), Some(&[n]))?;
                        }
                        ("save", _) => l.refresh(&mut with(&mut self.doc, &self.joins), None)?,
                        _ => {}
                    }
                }
                #[cfg(feature = "tables")]
                if matches!(op, "addField" | "dropField") && !self.joins.is_empty() {
                    self.again()?;
                }
                Ok(r)
            }
        }
    }

    #[cfg(feature = "tables")]
    /// Ustawia ten sam wygląd od nowa: zmieniły się numery kolumn.
    fn again(&mut self) -> Result<(), String> {
        if let (Some(_), Some((looks, epsg))) = (&self.look, &self.looks) {
            let mut d = with(&mut self.doc, &self.joins);
            self.look = Some(look::Look::new(&mut d, looks, *epsg)?);
        }
        Ok(())
    }

    #[cfg(feature = "tables")]
    /// Dopisuje dołączone pola do odpowiedzi `fields`, `cells` i `properties`.
    fn extend(&mut self, op: &str, a: &Args, reply: &str) -> Result<Reply, String> {
        let mut v: Value = serde_json::from_str(reply).map_err(|e| e.to_string())?;
        let mut d = with(&mut self.doc, &self.joins);
        let push = |v: &mut Value, x: Value| {
            if let Some(l) = v.as_array_mut() {
                l.push(x);
            }
        };
        if op == "fields" {
            for (name, number) in d.added(a.text("class")?) {
                push(&mut v["keys"], name.into());
                push(&mut v["kinds"], if number { "real" } else { "text" }.into());
                push(&mut v["editable"], false.into());
            }
            return Reply::json(v);
        }
        let mut list = match op {
            "cells" => a.nums("list"),
            _ => vec![a.num("feature")?],
        };
        list.sort_unstable();
        for class in d.classes() {
            let texts = d.texts(&class, Some(&list))?;
            if op == "cells" {
                for row in v.as_array_mut().into_iter().flatten() {
                    let n = row[0].as_u64().unwrap_or(u64::MAX) as usize;
                    for t in texts.iter().filter(|t| t.0 == n).flat_map(|t| &t.1) {
                        push(&mut row[4], t.as_str().into());
                    }
                }
            } else if let Some((_, t)) = texts.first() {
                for ((name, _), t) in d.added(&class).iter().zip(t) {
                    push(&mut v, serde_json::json!([name, t, false]));
                }
            }
        }
        Reply::json(v)
    }

    #[cfg(not(feature = "tables"))]
    fn rows(&mut self, a: &Args, job: &Job) -> Result<Reply, String> {
        self.doc.run("rows", a, job, None, &[])
    }

    #[cfg(feature = "tables")]
    /// Wiersze tabeli: szukanie i sortowanie obejmuje też dołączone pola.
    fn rows(&mut self, a: &Args, job: &Job) -> Result<Reply, String> {
        let class = a.text("class")?;
        let search = a.0["search"].as_str().unwrap_or("").trim().to_lowercase();
        let mut d = with(&mut self.doc, &self.joins);
        let sort = a.0["sort"].as_str();
        let by = sort.and_then(|s| d.added(class).iter().position(|(n, _)| *n == s));
        let own = d.added(class).is_empty() || (by.is_none() && search.is_empty());
        if own {
            return self.doc.run("rows", a, job, None, &[]);
        }
        let mut texts: Vec<Vec<String>> = vec![Vec::new(); look::Rows::count(&d)];
        for (n, t) in d.texts(class, None)? {
            texts[n] = t;
        }
        let mut run = |search: &str, sort: Option<&str>| {
            let args = serde_json::json!({ "class": class, "search": search, "sort": sort, "desc": a.0["desc"] });
            match self.doc.run("rows", &Args(&args), job, None, &[])? {
                Reply::Bytes(b) => Ok(b
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .map(|c| u32::from_le_bytes(*c))
                    .collect::<Vec<u32>>()),
                Reply::Json(_) => Err("nieoczekiwana odpowiedź".to_string()),
            }
        };
        let mut list = run("", sort.filter(|_| by.is_none()))?;
        if !search.is_empty() {
            let mut keep: Vec<bool> = texts
                .iter()
                .map(|t| t.iter().any(|t| t.to_lowercase().contains(&search)))
                .collect();
            for n in run(&search, None)? {
                keep[n as usize] = true;
            }
            list.retain(|n| keep[*n as usize]);
        }
        if let Some(k) = by {
            let desc = a.0["desc"] == true;
            let of = |n: &u32| texts[*n as usize].get(k).map_or("", String::as_str);
            list.sort_by(|x, y| gml::order(of(x), of(y), desc));
        }
        Ok(numbers(&list))
    }

    fn features(
        &self,
        class: &str,
        epsg: u32,
        list: Option<Vec<usize>>,
    ) -> Result<Vec<u8>, String> {
        let list = list.map(|mut l| {
            l.sort_unstable();
            l
        });
        let hides = |n: usize| self.look.as_ref().is_some_and(|l| l.hides(n));
        match &self.doc {
            Document::Gml(d) => d.features(class, epsg, list.as_deref(), &hides),
            #[cfg(feature = "tables")]
            Document::Table(t) => {
                pikieta_data::export::features(t, class, epsg, list.as_deref(), &hides)
            }
        }
    }

    /// Numery obiektów w kolejności, w jakiej daje je `features`.
    fn numbers(&mut self, class: &str, list: Option<Vec<usize>>) -> Result<Vec<u32>, String> {
        let list = list.map(|mut l| {
            l.sort_unstable();
            l
        });
        let look = self.look.as_ref();
        let mut out = Vec::new();
        look::Rows::each(
            &mut with(&mut self.doc, &self.joins),
            class,
            None,
            list.as_deref(),
            &mut |r| {
                if !look.is_some_and(|l| l.hides(r.n)) {
                    out.push(r.n as u32);
                }
                Ok(())
            },
        )?;
        Ok(out)
    }

    /// Przenosi zmianę geometrii (`before` na `after`) na widoczne obiekty z tymi samymi wierzchołkami.
    /// Niczego nie zapisuje: zwraca nowe geometrie i liczby obiektów, których nie dało się zmienić.
    fn shared(&mut self, a: &Args, job: &Job) -> Result<Reply, String> {
        let bad = |e: serde_json::Error| format!("błędny GeoJSON: {e}");
        let before: Value = serde_json::from_str(a.text("before")?).map_err(bad)?;
        let after: Value = serde_json::from_str(a.text("after")?).map_err(bad)?;
        let change = topology::Change::between(&before, &after).ok_or("niepoprawna geometria")?;
        let (epsg, tol) = (a.epsg(), a.real("tolerance")?);
        let except = a.0["feature"].as_u64().map(|n| n as usize);
        let places = change.places();
        let (mut list, mut left, mut broken, mut arcs) = (Vec::new(), 0, 0, 0);
        if places.is_empty() {
            return Reply::json(
                serde_json::json!({ "list": list, "left": left, "broken": broken, "arcs": arcs }),
            );
        }
        let hidden = a.texts("hidden");
        let near = match &mut self.doc {
            Document::Gml(d) => d.near(&places, epsg, tol, &hidden),
            #[cfg(feature = "tables")]
            Document::Table(t) => table::near(t, &places, epsg, tol, &hidden, job)?,
        };
        #[cfg(not(feature = "tables"))]
        let _ = job;
        for n in near {
            if Some(n) == except || self.look.as_ref().is_some_and(|l| l.hides(n)) {
                continue;
            }
            let args = serde_json::json!({ "feature": n, "epsg": epsg, "z": true });
            let Ok(Reply::Json(g)) = self.doc.run("geometry", &Args(&args), job, None, &[]) else {
                continue;
            };
            let g: Value = serde_json::from_str(&g).map_err(bad)?;
            match change.apply(&g, tol) {
                topology::Applied::Untouched => {}
                topology::Applied::Left => left += 1,
                topology::Applied::Broken => broken += 1,
                topology::Applied::Changed(g, l) => {
                    left += usize::from(l);
                    arcs += usize::from(match &self.doc {
                        Document::Gml(d) => d.has_arcs(n),
                        #[cfg(feature = "tables")]
                        Document::Table(_) => false,
                    });
                    list.push(serde_json::json!([n, g.to_string()]));
                }
            }
        }
        Reply::json(
            serde_json::json!({ "list": list, "left": left, "broken": broken, "arcs": arcs }),
        )
    }

    fn look(&mut self, a: &Args) -> Result<Reply, String> {
        if let Some(looks) = a.0.get("looks") {
            self.look = None;
            #[cfg(feature = "tables")]
            {
                self.looks = Some((looks.clone(), a.epsg()));
            }
            if looks.as_object().is_some_and(|m| !m.is_empty()) {
                self.look = Some(look::Look::new(
                    &mut with(&mut self.doc, &self.joins),
                    looks,
                    a.epsg(),
                )?);
            }
        }
        let Some(l) = &self.look else {
            return Reply::json(Value::Null);
        };
        let hidden = l.style.iter().filter(|s| **s == look::HIDDEN).count();
        if a.0["list"].is_array() {
            let mut list = a.nums("list");
            list.sort_unstable();
            let labels = l.labels(&mut with(&mut self.doc, &self.joins), Some(&list))?;
            let style: Vec<u16> = list
                .iter()
                .map(|&n| l.style.get(n).copied().unwrap_or(0))
                .collect();
            return Reply::json(
                serde_json::json!({ "list": list, "style": style, "labels": labels, "vars": l.vars(&mut with(&mut self.doc, &self.joins), Some(&list))?, "hidden": hidden }),
            );
        }
        // Dużą warstwę opisują wycinki.
        if self.doc.windowed() {
            return Reply::json(serde_json::json!({ "hidden": hidden }));
        }
        let labels = l.labels(&mut with(&mut self.doc, &self.joins), None)?;
        let vars = l.vars(&mut with(&mut self.doc, &self.joins), None)?;
        Reply::json(
            serde_json::json!({ "style": l.style, "labels": labels, "vars": vars, "hidden": hidden }),
        )
    }

    /// Zapisuje wiele wartości jednego pola. Wartości niezgodne z typem pola pomija i wymienia.
    fn set_many(&mut self, a: &Args, job: &Job) -> Result<Reply, String> {
        let key = a.text("key")?;
        let list = a.0["values"].as_array().ok_or("brak argumentu values")?;
        let (mut done, mut failed, mut why) = (Vec::new(), Vec::new(), String::new());
        for (i, x) in list.iter().enumerate() {
            if i % 4096 == 0 {
                (job.progress)(i as u64, list.len() as u64, "Zmiana wartości");
            }
            let (Some(n), Some(text)) = (x[0].as_u64(), x[1].as_str()) else {
                continue;
            };
            let one = serde_json::json!({ "feature": n, "key": key, "value": text });
            match self.doc.run("set", &Args(&one), job, None, &[]) {
                Ok(_) => done.push(n as usize),
                Err(e) => {
                    failed.push(n);
                    if why.is_empty() {
                        why = e;
                    }
                }
            }
        }
        done.sort_unstable();
        if let Some(l) = &mut self.look {
            l.refresh(&mut with(&mut self.doc, &self.joins), Some(&done))?;
        }
        Reply::json(serde_json::json!({ "failed": failed, "why": why }))
    }
}

/// Polecenia na otwartym rastrze albo chmurze punktów.
#[cfg(feature = "rasters")]
pub const GRID_COMMANDS: &[Command] = &[
    read("info", "rozmiar, układ, zasięg, kanały albo klasy punktów"),
    read("paint", "styl domyślny rastra"),
    read("stats", "zakres wartości kanału"),
    read("tile", "kafel RGBA w układzie epsg; puste bajty poza zasięgiem"),
    read("values", "wartości kanału w punktach układu epsg (f64)"),
    read(
        "points",
        "punkty chmury w prostokącie bbox z wysokością i kolorem, najwyżej max",
    ),
    read("scene", "model 3D dla sceny: opis JSON, wierzchołki, tekstury i ściany"),
    edit("setEpsg", "układ pliku, który go nie podaje"),
    edit("place", "położenie chmury albo modelu 3D: przesunięcie, obrót, pochylenie, skala, oś pionowa"),
    read("pick", "punkt chmury albo modelu 3D pod wskazaniem, we współrzędnych pliku"),
    read("process", "operacja z wynikiem w pliku: przeliczenie, przycięcie, analiza terenu, warstwice, siatka z chmury, chmura do LAZ, raster z modelu 3D, kalibracja skanu"),
];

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
    #[cfg(feature = "tables")]
    fn flag(&self, k: &str) -> bool {
        self.0[k].as_bool().unwrap_or(false)
    }
    fn texts(&self, k: &str) -> Vec<String> {
        let list = self.0[k].as_array().into_iter().flatten();
        list.filter_map(|v| v.as_str().map(str::to_string))
            .collect()
    }
    fn reals(&self, k: &str) -> Vec<f64> {
        let list = self.0[k].as_array().into_iter().flatten();
        list.filter_map(Value::as_f64).collect()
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

/// Porcja pobieranych obiektów (GML albo GeoJSON w układzie `epsg`) do tabeli `table` w GeoPackage w układzie `epsg`: `first` zakłada plik,
/// kolejne dopisują. Zwraca liczbę zapisanych obiektów.
#[cfg(all(feature = "gpkg", not(target_family = "wasm")))]
pub fn gpkg_part(
    path: &str,
    table: &str,
    gml: &[u8],
    epsg: u32,
    first: bool,
    job: &Job,
) -> Result<usize, String> {
    let mut list = if gml.starts_with(b"{") {
        // Obiekty z usługi przeliczone już przez interfejs do układu pliku.
        let text = std::str::from_utf8(gml).map_err(|e| e.to_string())?;
        pikieta_formats::geojson::read(text, table)?.0
    } else {
        let doc = GmlDocument::parse_bytes(gml).map_err(|e| format!("Błąd XML w {e}"))?;
        pikieta_formats::from_gml::features(&doc, epsg, &[])?.0
    };
    let table = pikieta_formats::model::element_name(table);
    if first {
        let n = list.len();
        list.iter_mut().for_each(|f| f.class = table.clone());
        let t = pikieta_data::Table::from_features(list, epsg)?;
        let e = pikieta_data::export::export(&t, "gpkg", epsg, &[], &table)?;
        write_file(path, &e.bytes)?;
        return Ok(n);
    }
    let ctl = pikieta_data::Ctl {
        progress: job.progress,
        cancelled: &|| job.cancelled.load(Ordering::Relaxed),
    };
    pikieta_data::gpkg::append(path, &table, list, epsg, &ctl)
}

/// Pobrany GeoPackage `from` jako `to` w formacie `format` (`fgb`, `parquet`). Zwraca liczbę obiektów; plik
/// źródłowy zostaje.
#[cfg(all(feature = "gpkg", not(target_family = "wasm")))]
pub fn gpkg_convert(
    from: &str,
    to: &str,
    format: &str,
    epsg: u32,
    job: &Job,
) -> Result<usize, String> {
    let ctl = pikieta_data::Ctl {
        progress: job.progress,
        cancelled: &|| job.cancelled.load(Ordering::Relaxed),
    };
    let t = pikieta_data::open(pikieta_data::Input::Path(from.into()), &[], None, &ctl)?;
    let name = t.classes().first().map(|c| c.name.clone());
    let e = pikieta_data::export::export(&t, format, epsg, &[], &name.unwrap_or_default())?;
    write_file(to, &e.bytes)?;
    Ok(t.len())
}

type Shared = Arc<Mutex<Open>>;

/// Otwarte dokumenty. Każdy ma własną blokadę, więc długa praca na jednej warstwie nie wstrzymuje innych.
pub struct Engine {
    next: AtomicU64,
    docs: Mutex<HashMap<String, Shared>>,
    #[cfg(feature = "rasters")]
    grids: Mutex<HashMap<String, Arc<Mutex<grid::Grid>>>>,
    /// Pliki, których bajty dostarcza interfejs (adres w sieci, plik w przeglądarce).
    #[cfg(feature = "rasters")]
    sparse: Mutex<HashMap<String, pikieta_grid::SparseFile>>,
}

impl Default for Engine {
    fn default() -> Self {
        #[cfg(feature = "tables")]
        pikieta_data::connect_crs();
        Engine {
            next: AtomicU64::new(0),
            docs: Mutex::default(),
            #[cfg(feature = "rasters")]
            grids: Mutex::default(),
            #[cfg(feature = "rasters")]
            sparse: Mutex::default(),
        }
    }
}

/// Siatka korekt układu 1965 (`PL_grid_001.bin` z programu TRANSPOL) dla całego procesu; `None` ją wyłącza.
/// `etrf89`: współrzędne PL-2000 i PL-1992 są w dawnym układzie odniesienia PL-ETRF89.
#[cfg(any(feature = "tables", feature = "rasters"))]
pub fn set_correction(bytes: Option<&[u8]>, etrf89: bool) -> Result<(), String> {
    use pikieta_geo::pl1965::{set_grid, Frame};
    let frame = if etrf89 {
        Frame::Etrf89
    } else {
        Frame::Etrf2000
    };
    set_grid(bytes.map(|b| (b, frame)), cfg!(feature = "rasters"))
}

impl Engine {
    fn insert(&self, doc: Document) -> Result<String, String> {
        let id = format!("d{}", self.next.fetch_add(1, Ordering::Relaxed));
        self.docs.lock().map_err(|_| "blokada dokumentów")?.insert(
            id.clone(),
            Arc::new(Mutex::new(Open {
                doc,
                look: None,
                #[cfg(feature = "tables")]
                looks: None,
                joins: Vec::new(),
            })),
        );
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
            if is_gml(name) && !city(bytes) {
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
            let name = path.rsplit(['/', '\\']).next().unwrap_or(path);
            return self.open_files(vec![(name.into(), bytes)], options, job);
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

    fn doc(&self, id: &str) -> Result<Shared, String> {
        let docs = self.docs.lock().map_err(|_| "blokada dokumentów")?;
        docs.get(id)
            .cloned()
            .ok_or_else(|| "dokument nie jest wczytany".into())
    }

    /// Wykonuje polecenie na dokumencie.
    pub fn call(&self, id: &str, op: &str, args: &Value, job: &Job) -> Result<Reply, String> {
        let doc = self.doc(id)?;
        let mut doc = doc.lock().map_err(|_| "blokada dokumentu")?;
        doc.call(op, &Args(args), job)
    }

    pub fn close(&self, id: &str) {
        #[cfg(feature = "rasters")]
        if let Ok(mut g) = self.grids.lock() {
            let doc = g.remove(id);
            drop(g);
            drop(doc);
        }
        let doc = self.docs.lock().ok().and_then(|mut d| d.remove(id));
        drop(doc);
    }
}

/// Rastry i chmury punktów.
#[cfg(feature = "rasters")]
impl Engine {
    fn insert_grid(
        &self,
        name: &str,
        from: grid::Origin,
        options: &Value,
    ) -> Result<String, String> {
        let epsg = Args(options).epsg();
        let g = if options["scan"] == true {
            grid::Grid::open_scan(name, from)
        } else {
            grid::Grid::open(name, from, (epsg != 0).then_some(epsg))
        }?;
        let id = format!("g{}", self.next.fetch_add(1, Ordering::Relaxed));
        self.grids
            .lock()
            .map_err(|_| "blokada dokumentów")?
            .insert(id.clone(), Arc::new(Mutex::new(g)));
        Ok(id)
    }

    #[cfg(not(target_family = "wasm"))]
    pub fn open_grid_path(&self, path: &str, options: &Value) -> Result<String, String> {
        self.insert_grid(path, grid::Origin::Path(path.into()), options)
    }

    pub fn open_grid_bytes(
        &self,
        name: &str,
        bytes: Vec<u8>,
        options: &Value,
    ) -> Result<String, String> {
        self.insert_grid(name, grid::Origin::Bytes(bytes), options)
    }

    /// Model 3D z materiałami i teksturami; `name` to plik główny.
    pub fn open_grid_files(
        &self,
        name: &str,
        files: Vec<(String, Vec<u8>)>,
        options: &Value,
    ) -> Result<String, String> {
        self.insert_grid(name, grid::Origin::Files(files), options)
    }

    /// Nowy plik czytany kawałkami, o długości `len` bajtów; zwraca jego klucz.
    pub fn sparse_new(&self, len: u64) -> Result<String, String> {
        let key = format!("f{}", self.next.fetch_add(1, Ordering::Relaxed));
        self.sparse
            .lock()
            .map_err(|_| "blokada dokumentów")?
            .insert(key.clone(), pikieta_grid::SparseFile::new(len));
        Ok(key)
    }

    fn sparse_file(&self, key: &str) -> Result<pikieta_grid::SparseFile, String> {
        let files = self.sparse.lock().map_err(|_| "blokada dokumentów")?;
        files
            .get(key)
            .cloned()
            .ok_or_else(|| "plik nie jest otwarty".into())
    }

    /// Zakresy bajtów (początek, długość), których zabrakło ostatniemu poleceniu. Po ich dostarczeniu
    /// polecenie trzeba powtórzyć; pusta lista oznacza, że się udało albo błąd jest prawdziwy.
    pub fn sparse_missing(&self, key: &str) -> Result<Vec<(u64, u64)>, String> {
        let f = self.sparse_file(key)?;
        let m = f.missing();
        if m.is_empty() {
            f.trim(192 << 20);
        }
        Ok(m)
    }

    pub fn sparse_insert(&self, key: &str, offset: u64, bytes: &[u8]) -> Result<(), String> {
        let f = self.sparse_file(key)?;
        f.insert(offset, bytes);
        // Dociągany zakres bywa szerszy niż brakujący i mógł nadpisać poprawkę nagłówka. Plik niesprawdzalny, bo jeszcze
        // niepełny, sprawdzi otwarcie.
        let _ = pikieta_grid::tables::fix_sparse(&f.quiet());
        Ok(())
    }

    pub fn sparse_close(&self, key: &str) {
        if let Ok(mut f) = self.sparse.lock() {
            f.remove(key);
        }
    }

    pub fn open_grid_sparse(
        &self,
        key: &str,
        name: &str,
        options: &Value,
    ) -> Result<String, String> {
        self.insert_grid(name, grid::Origin::Sparse(self.sparse_file(key)?), options)
    }

    fn grid(&self, id: &str) -> Result<Arc<Mutex<grid::Grid>>, String> {
        let g = self.grids.lock().map_err(|_| "blokada dokumentów")?;
        g.get(id)
            .cloned()
            .ok_or_else(|| "dokument nie jest wczytany".into())
    }

    pub fn call_grid(&self, id: &str, op: &str, args: &Value) -> Result<Reply, String> {
        let g = self.grid(id)?;
        let mut g = g.lock().map_err(|_| "blokada dokumentu")?;
        g.run(op, &Args(args))
    }

    /// Narzędzie analizy (`pikieta-tools`). `args`: `params` parametry, `epsg` układ obliczeń, `out` ścieżka
    /// wyniku rastrowego, `layers` warstwy (`param`, `name` i `doc` z `class` i `list` albo kolejna pozycja
    /// `files`), `rasters` rastry (`param`, `name`, `id`), `model` treść modelu zamiast narzędzia z rejestru,
    /// `pick` zamiast warstwy oddaje pozycje wybranych obiektów wejścia (u32, od 0), `fresh` każe znaleźć wolną nazwę zamiast zastąpić plik `out`. Odpowiedź: opis wyniku w JSON i plik.
    pub fn tool(
        &self,
        name: &str,
        args: &Value,
        files: Vec<Vec<u8>>,
        job: &Job,
    ) -> Result<Reply, String> {
        let a = Args(args);
        let epsg = a.epsg();
        let model = match &args["model"] {
            Value::Null => None,
            m => Some(pikieta_tools::model::parse(&m.to_string())?),
        };
        let mut files = files.into_iter();
        let mut sources = Vec::new();
        let entries = |k: &str| args[k].as_array().cloned().unwrap_or_default();
        for l in &entries("layers") {
            (job.progress)(sources.len() as u64, 0, "Czytanie warstw");
            let l = Args(l);
            let bytes = match l.0["doc"].as_str() {
                Some(id) => {
                    let doc = self.doc(id)?;
                    let doc = doc.lock().map_err(|_| "blokada dokumentu")?;
                    let list = l.0["list"].is_array().then(|| l.nums("list"));
                    doc.features(l.text("class")?, epsg, list)?
                }
                None => files.next().ok_or("brak treści warstwy")?,
            };
            sources.push(pikieta_tools::Source {
                param: l.text("param")?.into(),
                name: l.text("name")?.into(),
                bytes,
            });
        }
        (job.progress)(0, 0, "Obliczenia");
        let entries = entries("rasters");
        let ids: Vec<String> = entries
            .iter()
            .map(|g| Args(g).text("id").map(str::to_string))
            .collect::<Result<_, _>>()?;
        let list = self.grids(&ids)?;
        let mut locks: Vec<_> = list
            .iter()
            .map(|g| g.lock().map_err(|_| "blokada dokumentu"))
            .collect::<Result<_, _>>()?;
        let mut grids = Vec::new();
        for (g, e) in locks.iter_mut().zip(&entries) {
            let e = Args(e);
            let grid::Grid::Raster(raster) = &mut **g else {
                return Err("Ta operacja działa tylko na rastrach.".into());
            };
            grids.push(pikieta_tools::Grid {
                param: e.text("param")?.into(),
                name: e.text("name")?.into(),
                raster,
            });
        }
        let stop = || job.cancelled.load(Ordering::Relaxed);
        let out = args["out"].as_str().map(|p| {
            if args["fresh"] == true {
                free_path(p)
            } else {
                p.to_string()
            }
        });
        let (p, to) = (&args["params"], out.as_deref());
        if args["pick"] == true {
            let (list, notes) = pikieta_tools::pick(name, p, epsg, sources, &stop)?;
            let head = serde_json::json!({
                "ext": "", "name": name, "count": list.len(), "notes": notes, "path": null
            });
            let bytes = list.iter().flat_map(|n| n.to_le_bytes()).collect();
            return Ok(Reply::Bytes(gml::with_head(bytes, &head)));
        }
        let d = match &model {
            Some(m) => pikieta_tools::model::run(m, p, epsg, sources, grids, to, &stop)?,
            None => pikieta_tools::run(name, p, epsg, sources, grids, to, &stop)?,
        };
        let head = serde_json::json!({
            "ext": d.ext, "name": d.name, "count": d.count, "notes": d.notes, "path": out
        });
        Ok(Reply::Bytes(gml::with_head(d.bytes, &head)))
    }

    /// Rastry o podanych numerach; każdy tylko raz, bo ma jedną blokadę.
    fn grids(&self, ids: &[String]) -> Result<Vec<Arc<Mutex<grid::Grid>>>, String> {
        let mut unique: Vec<&String> = ids.iter().collect();
        unique.sort();
        unique.dedup();
        if unique.len() != ids.len() {
            return Err("Każdy raster można podać tylko raz.".into());
        }
        ids.iter().map(|i| self.grid(i)).collect()
    }

    /// Operacja na kilku rastrach w podanej kolejności (A, B, C…).
    pub fn call_grids(&self, ids: &[String], op: &str, args: &Value) -> Result<Reply, String> {
        let list = self.grids(ids)?;
        let mut locks: Vec<_> = list
            .iter()
            .map(|g| g.lock().map_err(|_| "blokada dokumentu"))
            .collect::<Result<_, _>>()?;
        let mut refs: Vec<&mut grid::Grid> = locks.iter_mut().map(|g| &mut **g).collect();
        grid::many(&mut refs, op, &Args(args))
    }
}

/// Ścieżka, pod którą nie ma jeszcze pliku: `wynik.tif`, `wynik_2.tif`…
#[cfg(feature = "rasters")]
fn free_path(path: &str) -> String {
    let (stem, ext) = path.rsplit_once('.').unwrap_or((path, "tif"));
    std::iter::once(path.to_string())
        .chain((2..).map(|i| format!("{stem}_{i}.{ext}")))
        .find(|p| !std::path::Path::new(p).exists())
        .unwrap_or_default()
}

/// CityGML czyta moduł danych, jak pozostałe formaty z tabelą atrybutów.
fn city(bytes: &[u8]) -> bool {
    #[cfg(feature = "tables")]
    return pikieta_data::solid::is_citygml(bytes);
    #[cfg(not(feature = "tables"))]
    {
        let _ = bytes;
        false
    }
}

/// Pliki GML otwiera nasz sterownik: bezstratny zapis i polskie profile.
fn is_gml(name: &str) -> bool {
    let e = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    e == "gml" || e == "xml"
}

#[cfg(test)]
mod tests;
