//! Sterownik GML: te same polecenia co dla pozostałych formatów, na dokumencie z zapisem bajt w bajt.

use std::collections::HashMap;

use pikieta_gml::GmlDocument;
use serde_json::{json, Value};

use pikieta_expr::Val;
use pikieta_formats::model::Geom;

use crate::look::{Measure, Measurer, Rec, Rows};
use crate::{numbers, Args, Reply};

/// Tabela jednej klasy: kolumny w kolejności pojawiania się i teksty wierszy.
struct Cached {
    class: String,
    keys: Vec<String>,
    editable: Vec<bool>,
    rows: Vec<(usize, Vec<String>)>,
}

pub(crate) struct Gml {
    doc: GmlDocument,
    /// Atrybuty liczy się z drzewa XML, więc ostatnia tabela zostaje w pamięci do zmiany dokumentu.
    table: Option<Cached>,
    /// Numer obiektu dla `gml:id`; przy powtórzonym identyfikatorze pierwszy.
    ids: Option<HashMap<String, usize>>,
    /// Powiązania obiektów: liczone przy pierwszym pytaniu, ważne do zmiany dokumentu.
    links: Option<pikieta_gml::links::Links>,
}

/// Bajty pliku i uwagi o zapisie: `u32` długość uwag, JSON z uwagami, potem plik.
pub(crate) fn with_notes(bytes: Vec<u8>, notes: &[String]) -> Vec<u8> {
    with_head(bytes, &json!(notes))
}

/// Opis w JSON przed treścią pliku: `u32` długość opisu, opis, plik.
pub(crate) fn with_head(bytes: Vec<u8>, head: &Value) -> Vec<u8> {
    let head = head.to_string();
    let mut out = Vec::with_capacity(4 + head.len() + bytes.len());
    out.extend((head.len() as u32).to_le_bytes());
    out.extend(head.into_bytes());
    out.extend(bytes);
    out
}

impl Gml {
    pub(crate) fn new(doc: GmlDocument) -> Self {
        Gml {
            doc,
            table: None,
            ids: None,
            links: None,
        }
    }

    /// Obiekty jednej klasy dla narzędzi analizy (FlatGeobuf); por. `pikieta_data::export::features`.
    pub(crate) fn features(
        &self,
        class: &str,
        epsg: u32,
        only: Option<&[usize]>,
        hides: &dyn Fn(usize) -> bool,
    ) -> Result<Vec<u8>, String> {
        let mut others: Vec<String> = self.doc.features.iter().map(|f| f.class.clone()).collect();
        others.sort_unstable();
        others.dedup();
        others.retain(|c| c != class);
        let (list, _, index) =
            pikieta_formats::from_gml::features_indexed(&self.doc, epsg, &others)?;
        let list: Vec<_> = list
            .into_iter()
            .zip(index)
            .filter(|(_, n)| {
                !self.doc.is_deleted(*n)
                    && !hides(*n)
                    && only.is_none_or(|o| o.binary_search(n).is_ok())
            })
            .map(|(f, _)| f)
            .collect();
        Ok(pikieta_formats::fgb::write(&list, epsg, "warstwa"))
    }

    /// Czy geometrię da się przeliczyć do układu `to` (plik bez układu rysuje się bez przeliczenia).
    fn can_reach(&self, to: u32) -> bool {
        self.doc
            .epsg()
            .is_none_or(|from| from == to || pikieta_crs::between(from, to).is_some())
    }

    fn changed(&mut self) {
        self.table = None;
        self.ids = None;
        self.links = None;
    }

    fn table(&mut self, class: &str) -> &Cached {
        let fresh = match self.table.take() {
            Some(t) if t.class == class => t,
            _ => self.read_table(class),
        };
        self.table.insert(fresh)
    }

    fn read_table(&self, class: &str) -> Cached {
        let mut t = Cached {
            class: class.into(),
            keys: Vec::new(),
            editable: Vec::new(),
            rows: Vec::new(),
        };
        let mut col: HashMap<String, usize> = HashMap::new();
        for (i, f) in self.doc.features.iter().enumerate() {
            if f.class != class || self.doc.is_deleted(i) {
                continue;
            }
            let mut cells: Vec<String> = Vec::new();
            for p in self.doc.properties(i) {
                let c = *col.entry(p.key).or_insert_with_key(|k| {
                    t.keys.push(k.clone());
                    t.editable.push(false);
                    t.keys.len() - 1
                });
                t.editable[c] |= p.editable;
                if cells.len() <= c {
                    cells.resize(c + 1, String::new());
                }
                cells[c] = p.value;
            }
            t.rows.push((i, cells));
        }
        t
    }

    fn rows(&mut self, class: &str, search: &str, sort: Option<&str>, desc: bool) -> Vec<u32> {
        let labels: Vec<String> = if search.is_empty() {
            Vec::new()
        } else {
            self.doc
                .features
                .iter()
                .map(|f| f.label.to_lowercase())
                .collect()
        };
        let t = self.table(class);
        let q = search.trim().to_lowercase();
        let mut hits: Vec<&(usize, Vec<String>)> = t
            .rows
            .iter()
            .filter(|(i, r)| {
                q.is_empty()
                    || labels.get(*i).is_some_and(|l| l.contains(&q))
                    || r.iter().any(|v| v.to_lowercase().contains(&q))
            })
            .collect();
        if let Some(k) = sort.and_then(|s| t.keys.iter().position(|x| x == s)) {
            let get = |r: &(usize, Vec<String>)| r.1.get(k).cloned().unwrap_or_default();
            hits.sort_by(|a, b| order(&get(a), &get(b), desc));
        }
        hits.into_iter().map(|(i, _)| *i as u32).collect()
    }

    fn cells(&mut self, list: &[usize]) -> Value {
        let mut out = Vec::with_capacity(list.len());
        for &i in list {
            let Some(f) = self.doc.features.get(i) else {
                continue;
            };
            if self.doc.is_deleted(i) {
                continue;
            }
            let (class, label, id) = (f.class.clone(), f.label.clone(), f.id.clone());
            let geom = pikieta_gml::view::geom_code(f.geometry.as_ref());
            let t = self.table(&class);
            let mut values = t
                .rows
                .binary_search_by_key(&i, |r| r.0)
                .map_or_else(|_| Vec::new(), |k| t.rows[k].1.clone());
            values.resize(t.keys.len(), String::new());
            out.push(json!([i, label, id, geom, values]));
        }
        Value::Array(out)
    }

    /// Obiekty klas spoza `hidden` z wierzchołkiem w jednym z miejsc układu `epsg` (wschód, północ).
    pub(crate) fn near(
        &self,
        places: &[[f64; 2]],
        epsg: u32,
        tol: f64,
        hidden: &[String],
    ) -> Vec<usize> {
        self.doc
            .near(places, (epsg != 0).then_some(epsg), tol)
            .into_iter()
            .filter(|&i| !hidden.contains(&self.doc.features[i].class))
            .collect()
    }

    /// Obiekty z wysokościami dla widoku 3D, bez klas ukrytych i odfiltrowanych.
    pub(crate) fn solid(&self, a: &Args, look: Option<&crate::look::Look>) -> Reply {
        let (epsg, hidden) = (a.epsg(), a.texts("hidden"));
        Reply::Bytes(self.doc.solid_buffer(
            (epsg != 0).then_some(epsg),
            a.reals("bbox").try_into().ok(),
            &|i| hidden.contains(&self.doc.features[i].class) || look.is_some_and(|l| l.hides(i)),
        ))
    }

    pub(crate) fn has_arcs(&self, n: usize) -> bool {
        self.doc.has_arcs(n)
    }

    pub(crate) fn run(&mut self, op: &str, a: &Args) -> Result<Reply, String> {
        let epsg = a.epsg();
        let to = (epsg != 0).then_some(epsg);
        match op {
            // Układ mapy, którego ten moduł nie zna, dałby obiekty w złym miejscu.
            _ if to.is_some_and(|t| !self.can_reach(t)) => Err(format!(
                "Warstwy GML nie da się przeliczyć do układu EPSG:{epsg}."
            )),
            "index" => Ok(Reply::Json(self.doc.index_json())),
            "issues" => Ok(Reply::Json(self.doc.issues_json())),
            "render" => Ok(Reply::Bytes(self.doc.render_buffer(to))),
            "texts" => Ok(Reply::Json(self.doc.texts_json(to))),
            "window" | "extent" => Err("warstwa GML jest w całości w pamięci".into()),
            "fields" => {
                let t = self.table(a.text("class")?);
                let kinds = vec!["text"; t.keys.len()];
                Reply::json(json!({ "keys": t.keys, "kinds": kinds, "editable": t.editable }))
            }
            "rows" => Ok(numbers(&self.rows(
                a.text("class")?,
                a.0["search"].as_str().unwrap_or(""),
                a.0["sort"].as_str(),
                a.0["desc"].as_bool().unwrap_or(false),
            ))),
            "cells" => Reply::json(self.cells(&a.nums("list"))),
            "properties" => Ok(Reply::Json(self.doc.properties_json(a.num("feature")?))),
            "links" | "extract" => {
                let i = a.num("feature")?;
                if i >= self.doc.features.len() {
                    return Err("nie ma takiego obiektu".into());
                }
                let doc = &self.doc;
                let links = self
                    .links
                    .get_or_insert_with(|| pikieta_gml::links::Links::new(doc));
                Reply::json(match op {
                    "links" => doc.links_json(links, i),
                    _ => doc.parcel_extract(links, i)?,
                })
            }
            "referrers" => {
                let doc = &self.doc;
                let links = self
                    .links
                    .get_or_insert_with(|| pikieta_gml::links::Links::new(doc));
                Reply::json(doc.referrers(links, &a.nums("list")))
            }
            #[cfg(feature = "tables")]
            "signs" => Reply::json(self.doc.sign_data(
                &a.nums("list"),
                &a.texts("fields"),
                &a.texts("shapes"),
                to,
            )),
            #[cfg(feature = "tables")]
            "signIndex" => {
                let doc = &self.doc;
                let links = self
                    .links
                    .get_or_insert_with(|| pikieta_gml::links::Links::new(doc));
                Reply::json(doc.sign_index(links, to))
            }
            #[cfg(feature = "tables")]
            "movedLabel" => {
                let at = a.reals("at");
                let at = (at.len() == 2).then(|| [at[0], at[1]]);
                let turn = a.real("turn").unwrap_or(0.0);
                Reply::json(json!(self.doc.moved_label(
                    a.num("feature")?,
                    a.num("n")?,
                    at,
                    turn,
                    to
                )?))
            }
            #[cfg(feature = "tables")]
            "filePoints" => {
                let v = a.reals("points");
                let v = v.as_chunks::<2>().0;
                let (srs, pos) = self.doc.file_points(v, to)?;
                Reply::json(json!({ "srs": srs, "pos": pos }))
            }
            #[cfg(feature = "tables")]
            "dangling" => Reply::json(json!(self.doc.dangling())),
            #[cfg(feature = "tables")]
            "hosts" => Reply::json(self.doc.hosts(a.num("feature")?)),
            #[cfg(feature = "tables")]
            "byPlace" => Reply::json(self.doc.by_place(
                a.num("feature")?,
                &a.texts("classes"),
                a.real("tolerance")?,
            )),
            "control" => {
                let doc = &self.doc;
                let links = self
                    .links
                    .get_or_insert_with(|| pikieta_gml::links::Links::new(doc));
                Reply::json(doc.control(links))
            }
            #[cfg(feature = "tables")]
            "object" => Reply::json(self.doc.object_fields(a.num("feature")?)?),
            #[cfg(feature = "tables")]
            "history" => Reply::json(self.doc.changes()),
            #[cfg(feature = "tables")]
            "settle" => {
                self.doc.settle();
                Reply::json(Value::Null)
            }
            #[cfg(feature = "tables")]
            "versions" => Ok(Reply::Bytes(self.doc.with_history(
                &pikieta_gml::history::Work {
                    at: a.text("at")?,
                    survey: a.text("survey")?,
                    archive: a.flag("archive"),
                    only: a.flag("only"),
                },
            )?)),
            #[cfg(feature = "tables")]
            "insert" => {
                let n = self
                    .doc
                    .insert_object(a.text("xml")?, a.text("geojson")?, to)?;
                self.changed();
                Reply::json(n)
            }
            #[cfg(feature = "tables")]
            "field" => {
                let before = a.texts("before");
                let i = a.num("feature")?;
                let old = self
                    .doc
                    .replace_field(i, a.text("name")?, &before, a.text("xml")?)?;
                self.changed();
                let f = &self.doc.features[i];
                Reply::json(json!({ "old": old, "label": f.label }))
            }
            // Moduł startowy przeglądarki jest bez kontroli według standardu: warstwa otwiera się wtedy w module danych.
            #[cfg(feature = "tables")]
            "conform" => Reply::json(self.doc.conform(&a.0["standard"])?),
            "parcels" => Reply::json(self.doc.parcels()),
            "changes" => Reply::json(pikieta_gml::register::changes(
                &a.0["old"],
                &self.doc.parcels(),
            )?),
            "find" => {
                let doc = &self.doc;
                let ids = self.ids.get_or_insert_with(|| {
                    let mut m = HashMap::new();
                    for (i, f) in doc.features.iter().enumerate() {
                        m.entry(f.id.clone()).or_insert(i);
                    }
                    m
                });
                let found: Vec<Option<usize>> =
                    a.texts("ids").iter().map(|i| ids.get(i).copied()).collect();
                Reply::json(json!(found))
            }
            "geometry" => self
                .doc
                .geometry_geojson(a.num("feature")?, to, a.0["z"] == true)
                .map(Reply::Json),
            "set" => {
                let i = a.num("feature")?;
                self.doc.set_property(i, a.text("key")?, a.text("value")?)?;
                if a.text("key")?.starts_with("idIIP") {
                    self.links = None;
                }
                // Tabela w pamięci zostaje: zmienił się jeden wiersz.
                if let Some(t) = &mut self.table {
                    if let Ok(k) = t.rows.binary_search_by_key(&i, |r| r.0) {
                        if let Some(c) =
                            t.keys.iter().position(|x| x == a.text("key").unwrap_or(""))
                        {
                            if let Some(v) = t.rows[k].1.get_mut(c) {
                                *v = a.text("value")?.into();
                            }
                        }
                    }
                }
                Reply::json(self.doc.features[i].label.as_str())
            }
            "addField" | "dropField" => {
                Err("Pola warstwy GML wynikają ze schematu i nie da się ich dodawać.".into())
            }
            "setGeometry" => {
                self.doc
                    .set_geometry_geojson(a.num("feature")?, a.text("geojson")?, to)?;
                Reply::json("")
            }
            "feature" => {
                let i = a.num("feature")?;
                self.changed();
                Reply::json(match a.text("op")? {
                    "delete" => self.doc.delete_feature(i).map(|_| i)?,
                    "restore" => self.doc.restore_feature(i).map(|_| i)?,
                    "copy" => self.doc.copy_feature(i)?,
                    "straighten" => self.doc.straighten(i, a.real("tolerance")?).map(|_| i)?,
                    "unstraighten" => self.doc.unstraighten(i).map(|_| i)?,
                    "link" => self.doc.link_height(i, a.num("to")?).map(|_| i)?,
                    "revert" => self.doc.revert(i).map(|_| i)?,
                    "unrevert" => self.doc.unrevert(i).map(|_| i)?,
                    "unlink" => self.doc.unlink_height(i, a.num("to")?).map(|_| i)?,
                    other => return Err(format!("nieznana operacja {other}")),
                })
            }
            #[cfg(not(target_family = "wasm"))]
            "save" => {
                crate::write_file(a.text("path")?, &self.doc.to_bytes())?;
                Reply::json(Value::Null)
            }
            "export" => {
                let (format, hidden) = (a.text("format")?, a.texts("hidden"));
                let bytes = match format {
                    // Oryginał ze zmianami, w układzie i kodowaniu pliku i ze wszystkimi klasami.
                    "gml" => self.doc.to_bytes(),
                    "dxf" => self.doc.to_dxf(to, a.real("textHeight")?, &hidden),
                    #[cfg(feature = "tables")]
                    // Shapefile i FlatGeobuf w układzie spoza polskich: definicję układu zna tylko terrio.
                    "gpkg" | "mbtiles" | "pmtiles" | "shp" | "fgb"
                        if !matches!(format, "shp" | "fgb") || !(2176..=2180).contains(&epsg) =>
                    {
                        let (list, _) =
                            pikieta_formats::from_gml::features(&self.doc, epsg, &hidden)?;
                        let t = pikieta_data::Table::from_features(list, epsg)?;
                        let e =
                            pikieta_data::export::export(&t, format, epsg, &[], a.text("name")?)?;
                        return Ok(Reply::Bytes(with_notes(e.bytes, &e.notes)));
                    }
                    _ => pikieta_formats::export_layer(
                        &self.doc,
                        format,
                        epsg,
                        &hidden,
                        a.text("name")?,
                    )?,
                };
                Ok(Reply::Bytes(with_notes(bytes, &[])))
            }
            "quality" => pikieta_formats::quality_layer(
                &self.doc,
                epsg,
                &a.texts("hidden"),
                a.real("tolerance")?,
            )
            .map(Reply::Json),
            "neighbours" => Reply::json(json!(pikieta_formats::neighbours_layer(
                &self.doc,
                epsg,
                &a.nums("selected"),
                a.real("tolerance")?
            )?)),
            "add" => Err("Do warstwy GML nowy obiekt dodaje się na wzór istniejącego.".into()),
            "solid" => Err("Ta warstwa GML nie ma wysokości.".into()),
            other => Err(format!("nieznane polecenie {other}")),
        }
    }
}

fn measure(g: &Geom) -> Measure {
    let mut m = Measurer::default();
    let xy = |p: &[f64; 3]| [p[0], p[1]];
    match g {
        Geom::Point(p) => m.point(xy(p)),
        Geom::MultiPoint(v) => v.iter().for_each(|p| m.point(xy(p))),
        Geom::Lines(l) => l.iter().for_each(|l| m.line(l.iter().map(xy))),
        Geom::Polygons(p) => p.iter().for_each(|r| {
            r.iter()
                .enumerate()
                .for_each(|(i, r)| m.ring(r.iter().map(xy), i > 0));
        }),
    }
    m.done()
}

impl Rows for Gml {
    fn count(&self) -> usize {
        self.doc.features.len()
    }

    fn id(&self, n: usize) -> String {
        self.doc.features[n].id.clone()
    }

    fn columns(&mut self, class: &str) -> Result<Vec<String>, String> {
        Ok(self.table(class).keys.clone())
    }

    fn each(
        &mut self,
        class: &str,
        epsg: Option<u32>,
        only: Option<&[usize]>,
        f: &mut dyn FnMut(&Rec) -> Result<(), String>,
    ) -> Result<(), String> {
        // Pomiar geometrii: obiekty klasy w układzie mapy.
        let mut measures: HashMap<usize, Measure> = HashMap::new();
        if let Some(e) = epsg {
            let mut others: Vec<String> =
                self.doc.features.iter().map(|f| f.class.clone()).collect();
            others.sort_unstable();
            others.dedup();
            others.retain(|c| c != class);
            let (list, _, index) =
                pikieta_formats::from_gml::features_indexed(&self.doc, e, &others)?;
            for (x, n) in list.iter().zip(index) {
                if let Some(g) = &x.geom {
                    measures.insert(n, measure(g));
                }
            }
        }
        let t = self.table(class);
        for (n, cells) in &t.rows {
            if only.is_some_and(|l| l.binary_search(n).is_err()) {
                continue;
            }
            f(&Rec {
                n: *n,
                // Atrybuty GML są tekstami; pusty to brak wartości.
                value: &|k| match cells.get(k) {
                    Some(s) if !s.is_empty() => Val::Text(s.clone()),
                    _ => Val::Null,
                },
                measure: measures.get(n).copied().unwrap_or_default(),
            })?;
        }
        Ok(())
    }
}

/// Kolejność tekstów: liczby według wartości, reszta jak w polskiej tabeli; puste na końcu.
pub(crate) fn order(a: &str, b: &str, desc: bool) -> std::cmp::Ordering {
    use std::cmp::Ordering::*;
    match (a.is_empty(), b.is_empty()) {
        (true, true) => return Equal,
        (true, false) => return Greater,
        (false, true) => return Less,
        _ => {}
    }
    let o = match (a.parse::<f64>(), b.parse::<f64>()) {
        (Ok(x), Ok(y)) => x.total_cmp(&y),
        _ => pikieta_formats::compare_text(a, b),
    };
    if desc {
        o.reverse()
    } else {
        o
    }
}
