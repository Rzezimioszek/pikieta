//! Sterownik warstw z `pikieta-data`: wszystkie formaty poza GML.

use std::sync::atomic::Ordering;

use pikieta_data::model::{Geom, Part, Row, Value as Cell};
use pikieta_data::{export, Ctl, Table, Window};
use pikieta_expr::Val;
use pikieta_gml::GmlDocument;
use serde_json::{json, Value};

use crate::join::{Join, With};
use crate::look::{Look, Measure, Measurer, Rec, Rows};
use crate::{gml, numbers, Args, Job, Reply};

fn cell(v: Option<&Cell>) -> Val {
    match v {
        None | Some(Cell::Null | Cell::Blob(_)) => Val::Null,
        Some(Cell::Int(x)) => Val::Num(*x as f64),
        Some(Cell::Real(x)) => Val::Num(*x),
        Some(Cell::Text(s)) => Val::Text(s.clone()),
        Some(Cell::Bool(b)) => Val::Bool(*b),
    }
}

fn measure(g: &Geom) -> Measure {
    let mut m = Measurer::default();
    let xy = |p: &pikieta_data::model::P| [p[0], p[1]];
    for p in &g.parts {
        match p {
            Part::Point(q) => m.point(xy(q)),
            Part::Line(l) => m.line(l.iter().map(xy)),
            Part::Polygon(r) => r
                .iter()
                .enumerate()
                .for_each(|(i, r)| m.ring(r.iter().map(xy), i > 0)),
        }
    }
    m.done()
}

impl Rows for Table {
    fn count(&self) -> usize {
        self.len()
    }

    fn id(&self, n: usize) -> String {
        Table::id(self, n)
    }

    fn columns(&mut self, class: &str) -> Result<Vec<String>, String> {
        let c = self.classes().iter().find(|c| c.name == class);
        let c = c.ok_or_else(|| format!("nie ma klasy {class}"))?;
        Ok(c.fields.iter().map(|f| f.name.clone()).collect())
    }

    fn each(
        &mut self,
        class: &str,
        epsg: Option<u32>,
        only: Option<&[usize]>,
        f: &mut dyn FnMut(&Rec) -> Result<(), String>,
    ) -> Result<(), String> {
        let c = self.classes().iter().position(|c| c.name == class);
        let c = c.ok_or_else(|| format!("nie ma klasy {class}"))?;
        let project = epsg.map(|e| self.projector(e)).transpose()?;
        self.each_of(c, project.is_some(), only, &mut |n, r| {
            let shape = project
                .as_ref()
                .zip(r.geom.as_ref())
                .and_then(|(p, g)| p(g));
            f(&Rec {
                n,
                value: &|k| cell(r.values.get(k)),
                measure: shape.as_ref().map(measure).unwrap_or_default(),
            })
        })
    }
}

/// Wycinek mapy z klasami stylu i etykietami.
fn window(
    t: &mut Table,
    epsg: u32,
    w: Window,
    ctl: &Ctl,
    look: Option<&Look>,
    joins: &[Join],
) -> Result<Reply, String> {
    let mut style: Vec<u16> = Vec::new();
    let mut detail: Vec<usize> = Vec::new();
    let mut drawn = t.window_with(
        epsg,
        w,
        ctl,
        &|n| look.is_some_and(|l| l.hides(n)),
        &mut |n, _, row: Option<&Row>| {
            if let Some(l) = look {
                style.push(l.style.get(n).copied().unwrap_or(0));
                if row.is_some() {
                    detail.push(n);
                }
            }
        },
    )?;
    if let Some(l) = look {
        // Numery dokładnie narysowanych są rosnące poza zmienionymi, które są na końcu listy.
        let mut order: Vec<usize> = (0..detail.len()).collect();
        order.sort_unstable_by_key(|&i| detail[i]);
        let sorted: Vec<usize> = order.iter().map(|&i| detail[i]).collect();
        let place: std::collections::HashMap<usize, usize> =
            order.iter().map(|&i| (detail[i], i)).collect();
        let t = &mut With { rows: t, joins };
        let labels = l.labels(t, Some(&sorted))?;
        let vars = l.vars(t, Some(&sorted))?;
        drawn.info["vars"] = vars
            .into_iter()
            .filter_map(|(n, v)| Some(json!([place.get(&n)?, v])))
            .collect();
        drawn.info["style"] = json!(style);
        drawn.info["labels"] = labels
            .into_iter()
            .filter_map(|(n, s)| Some(json!([place.get(&n)?, s])))
            .collect();
    }
    Ok(Reply::Bytes(drawn.finish()))
}

/// Obiekty, które mogą mieć wierzchołek w jednym z miejsc.
pub(crate) fn near(
    t: &mut Table,
    places: &[[f64; 2]],
    epsg: u32,
    tol: f64,
    hidden: &[String],
    job: &Job,
) -> Result<Vec<usize>, String> {
    let ctl = Ctl {
        progress: job.progress,
        cancelled: &|| job.cancelled.load(Ordering::Relaxed),
    };
    t.near(places, epsg, tol, hidden, &ctl)
}

pub(crate) fn run(
    t: &mut Table,
    op: &str,
    a: &Args,
    job: &Job,
    look: Option<&Look>,
    joins: &[Join],
) -> Result<Reply, String> {
    let ctl = Ctl {
        progress: job.progress,
        cancelled: &|| job.cancelled.load(Ordering::Relaxed),
    };
    match op {
        "index" => t.index_json().map(Reply::Json),
        "parcels" | "changes" => {
            Err("Wykaz zmian działa tylko na warstwach GML z ewidencji gruntów.".into())
        }
        "insert" | "field" | "object" | "history" | "referrers" | "dangling" | "hosts"
        | "byPlace" | "settle" | "versions" | "signs" | "signIndex" | "movedLabel"
        | "filePoints" => Err("To polecenie działa tylko na warstwach GML.".into()),
        "control" | "conform" => Err("Ta kontrola działa tylko na warstwach GML.".into()),
        "links" | "extract" => {
            Err("Powiązania obiektów i wypis działają tylko na warstwach GML.".into())
        }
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
            window(t, a.epsg(), w, &ctl, look, joins)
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
        "geometry" => t
            .geometry(a.num("feature")?, a.epsg(), a.0["z"] == true)
            .map(Reply::Json),
        "add" => Reply::json(t.add(a.text("class")?, a.text("geojson")?, a.epsg())?),
        "solid" => {
            let b: Vec<f64> = a.reals("bbox");
            let hidden = a.texts("hidden");
            let off: Vec<bool> = t
                .classes()
                .iter()
                .map(|c| hidden.contains(&c.name))
                .collect();
            pikieta_data::solid::buffer(t, a.epsg(), b.try_into().ok(), &|n, c| {
                off[c] || look.is_some_and(|l| l.hides(n))
            })
            .map(Reply::Bytes)
        }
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
        "addField" => {
            t.add_field(a.text("class")?, a.text("name")?, a.text("type")?)?;
            Reply::json(Value::Null)
        }
        "dropField" => {
            t.drop_field(a.text("class")?, a.text("name")?)?;
            Reply::json(Value::Null)
        }
        "save" => {
            t.save(&ctl)?;
            Reply::json(Value::Null)
        }
        "export" => {
            let format = a.text("format")?;
            let (epsg, hidden, name) = (a.epsg(), a.texts("hidden"), a.text("name")?);
            // Znaki mapy zasadniczej w DXF ma tylko nasz pisarz, który pracuje na dokumencie GML.
            let e = if format == "dxf" && a.0["z"] == true {
                export::export(t, "dxf3d", epsg, &hidden, name)?
            } else if format == "dxf" {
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
