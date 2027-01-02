//! Dane do pełnych znaków umownych (Dz.U. 2021 poz. 1385, zał. 4): atrybuty, geometrie pomocnicze i opisy
//! z obiektów `PrezentacjaGraficzna`. Same znaki rysuje program (`app/src/lib/gml2021/signs.ts`).

use serde_json::{json, Map, Value};

use crate::geometry::{self, Geometry};
use crate::links::{Ids, Links};
use crate::view::Reproject;
use crate::xml::{self, Element, Node};
use crate::{child_text, east_first, epsg_from_srs, gesut_network, GmlDocument, P};

impl GmlDocument {
    /// Punkty pomocniczej geometrii w układzie mapy jako `[wschód, północ]`.
    fn map_points(&self, e: &Element, srs: Option<&str>, to: Option<u32>) -> Option<Vec<P>> {
        let g = self.names.find_geometry(e)?;
        let own = g
            .attr("srsName")
            .or_else(|| e.attr("srsName"))
            .or_else(|| srs.map(str::to_string));
        let mut geom = geometry::read(g, 2).ok()?;
        if east_first(own.as_deref()) {
            geom.swap_axes();
        }
        // Układ całego pliku przegląda wszystkie obiekty, więc tylko w razie potrzeby.
        let from = own
            .as_deref()
            .and_then(epsg_from_srs)
            .or_else(|| self.epsg());
        let re = Reproject::new(from, to);
        let v = match geom {
            Geometry::Point(p) => vec![p],
            other => other.vertices(),
        };
        let apply = |p: P| re.as_ref().map_or(p, |r| r.apply(p));
        Some(v.into_iter().map(apply).map(|[n, e]| [e, n]).collect())
    }

    /// Dla każdego obiektu z `list`: pola z `fields` (`p`) i geometrie pomocnicze z `shapes` (`g`).
    /// Pole powtórzone (np. `rodzajSieci`) ma wartości rozdzielone średnikiem.
    pub fn sign_data(
        &self,
        list: &[usize],
        fields: &[String],
        shapes: &[String],
        to: Option<u32>,
    ) -> Value {
        let one = |&i: &usize| {
            let (Some(el), Some(f)) = (self.element(i), self.features.get(i)) else {
                return Value::Null;
            };
            let (mut p, mut g) = (Map::new(), Map::new());
            for c in el.elements() {
                let name = c.local_name();
                // BDOT500 ma też pisownię z wielkiej litery (`RodzajObiektu`).
                if let Some(k) = fields.iter().find(|k| k.eq_ignore_ascii_case(name)) {
                    let text = c.text();
                    let text = text.trim();
                    if !text.is_empty() {
                        match p.get(k).and_then(Value::as_str) {
                            Some(old) => p.insert(k.clone(), json!(format!("{old};{text}"))),
                            None => p.insert(k.clone(), json!(text)),
                        };
                    }
                } else if shapes.iter().any(|k| k == name) {
                    if let Some(v) = self.map_points(c, f.srs.as_deref(), to) {
                        let all = g.entry(name.to_string()).or_insert_with(|| json!([]));
                        all.as_array_mut().expect("lista").push(json!(v));
                    }
                }
            }
            json!({ "p": p, "g": g })
        };
        Value::Array(list.iter().map(one).collect())
    }

    /// Opisy z pliku, obroty symboli i litery sieci rzędnych GESUT.
    /// `texts`: `f` prezentacja, `n` która to jej etykieta, `t` obiekt opisywany, `x`, `y`, `s` treść podana w pliku (może być pusta),
    /// `j` justyfikacja, `a` obrót [rad], `o` odnośnik albo null.
    pub fn sign_index(&self, links: &Links, to: Option<u32>) -> Value {
        let ids = Ids::new(self);
        let num = |e: &Element, k: &str| child_text(e, k).parse::<f64>().ok();
        let (mut texts, mut turns, mut nets) = (Vec::new(), Vec::new(), Vec::new());
        for (i, f) in self.features.iter().enumerate() {
            if self.is_deleted(i) {
                continue;
            }
            if f.class == "GES_Rzedna" {
                let net = links
                    .sources(i)
                    .filter(|&s| !self.is_deleted(s))
                    .find_map(|s| gesut_network(&self.features[s].class));
                if let Some(n) = net {
                    nets.push(json!([i, n.to_string()]));
                }
                continue;
            }
            if f.class != "PrezentacjaGraficzna" {
                continue;
            }
            let Some(el) = self.element(i) else { continue };
            let target = el
                .child("obiektPrzedstawiany")
                .and_then(|c| c.attr_local("href"))
                .and_then(|h| ids.find(&h));
            let turn = num(el, "katObrotu").unwrap_or(0.0);
            if let (Some(t), true) = (target, turn != 0.0) {
                turns.push(json!([t, turn]));
            }
            for (n, e) in el
                .elements()
                .filter(|c| c.local_name() == "etykieta")
                .enumerate()
                .filter_map(|(n, c)| Some((n, c.child("Etykieta")?)))
            {
                let point = |k: &str| {
                    e.child(k)
                        .and_then(|g| self.map_points(g, f.srs.as_deref(), to))
                        .and_then(|v| v.first().copied())
                };
                let Some([x, y]) = point("geometria") else {
                    continue;
                };
                let key = child_text(e, "nazwaAtrybutu");
                let mut s = child_text(e, "tekst");
                if let (true, false, Some(t)) = (s.is_empty(), key.is_empty(), target) {
                    s = self.property(t, &key).unwrap_or_default();
                }
                texts.push(json!({
                    "f": i, "n": n, "t": target, "x": x, "y": y, "s": s,
                    "j": child_text(e, "justyfikacja").parse::<u8>().unwrap_or(0),
                    "a": num(e, "katObrotu").unwrap_or(turn),
                    "o": point("odnosnik"),
                }));
            }
        }
        json!({ "texts": texts, "turns": turns, "nets": nets })
    }

    /// Układ nowych geometrii w pliku i punkty `[wschód, północ]` z układu `from` zapisane w nim jako `gml:pos`.
    pub fn file_points(
        &self,
        points: &[P],
        from: Option<u32>,
    ) -> Result<(String, Vec<String>), String> {
        let srs = self.new_srs(from)?;
        let re = Reproject::new(from, epsg_from_srs(&srs));
        let swapped = east_first(Some(&srs));
        let list = points
            .iter()
            .map(|&[e, n]| {
                let p = [n, e];
                let mut p = re.as_ref().map_or(p, |r| r.apply(p));
                if swapped {
                    p.swap(0, 1);
                }
                if p[0].is_finite() && p[1].is_finite() {
                    Ok(format!("{:.2} {:.2}", p[0], p[1]))
                } else {
                    Err("położenia opisu nie da się przeliczyć do układu pliku".to_string())
                }
            })
            .collect::<Result<_, _>>()?;
        Ok((srs, list))
    }

    /// Wszystkie pola `etykieta` prezentacji po przesunięciu albo obróceniu opisu `n` (`at` `None`: bez niego),
    /// jako wycinek do [`GmlDocument::replace_field`]. Reszta treści opisów zostaje taka jak w pliku.
    pub fn moved_label(
        &self,
        feature: usize,
        n: usize,
        at: Option<P>,
        turn: f64,
        from: Option<u32>,
    ) -> Result<String, String> {
        self.check(feature)?;
        let el = self.element(feature).ok_or("nie ma takiego obiektu")?;
        let mut all: Vec<Element> = el
            .elements()
            .filter(|c| c.local_name() == "etykieta")
            .cloned()
            .collect();
        if n >= all.len() {
            return Err("nie ma takiego opisu".into());
        }
        if let Some(p) = at {
            let (srs, pos) = self.file_points(&[p], from)?;
            let body = all[n].inner("Etykieta").ok_or("opis bez treści")?;
            let point = body
                .inner("geometria")
                .and_then(|g| g.inner("Point"))
                .ok_or("opis bez położenia")?;
            point.set_attr("srsName", &srs);
            let pos_at = point.inner("pos").ok_or("opis bez położenia")?;
            pos_at.set_text(&pos[0]);
            let angle = format!("{turn:.6}");
            if let Some(a) = body.inner("katObrotu") {
                a.set_text(&angle);
            } else if turn != 0.0 {
                let p = body.prefix();
                let mut a = Element::new(&if p.is_empty() {
                    "katObrotu".to_string()
                } else {
                    format!("{p}:katObrotu")
                });
                a.set_text(&angle);
                // Kolejność ze schematu: geometria, justyfikacja, kąt.
                let i = body
                    .children
                    .iter()
                    .rposition(|c| matches!(c, Node::Element(e) if matches!(e.local_name(), "geometria" | "justyfikacja")))
                    .map_or(0, |i| i + 1);
                body.children.insert(i, Node::Element(Box::new(a)));
            }
        } else {
            all.remove(n);
        }
        let mut wrap = Element::new("pola");
        for a in &self.doc.root().ok_or("pusty dokument")?.attrs {
            if &*a.name == "xmlns" || a.name.starts_with("xmlns:") {
                wrap.set_attr(&a.name, &xml::unescape(&a.raw));
            }
        }
        wrap.open();
        wrap.children = all
            .into_iter()
            .map(|e| Node::Element(Box::new(e)))
            .collect();
        Ok(wrap.to_xml())
    }
}
