//! Odwołania między obiektami pliku (`xlink:href`): kto na kogo wskazuje, w obie strony.
//!
//! W plikach z ośrodków spotyka się trzy zapisy: `gml:id` z `#` i bez niego oraz identyfikator z rejestru
//! (`urn:pzgik:id:PL.PZGiK.264.EGiB:<lokalnyId>`, czasem z wersją na końcu), który trzeba odszukać po `idIIP`.

use crate::xml::{Element, Node};
use crate::{child_text, GmlDocument, GmlNames};
use serde_json::{json, Value};
use std::cell::OnceCell;
use std::collections::{BTreeMap, HashMap};

/// Opisy obiektów po drugiej stronie podaje się dla tylu pierwszych; numery dla wszystkich.
const NAMED: usize = 60;

/// Nazwa atrybutu zagnieżdżonego. Elementy typów (np. `EGB_Klasouzytek`) nie dokładają się do nazwy,
/// a liście (np. `OFU`) zawsze tak, nawet pisane wielką literą.
pub(crate) fn nested_key(key: &str, c: &Element) -> String {
    let name = c.local_name();
    if name.starts_with(char::is_uppercase) && c.has_elements() {
        key.to_string()
    } else {
        format!("{key}.{name}")
    }
}

/// Odszukiwanie obiektu po treści odwołania.
pub struct Ids<'a> {
    doc: &'a GmlDocument,
    by_id: HashMap<&'a str, usize>,
    /// `przestrzenNazw:lokalnyId`; powstaje przy pierwszym odwołaniu tego rodzaju.
    by_iip: OnceCell<HashMap<String, usize>>,
}

pub(crate) fn iip(e: &Element) -> Option<String> {
    let id = e.child("idIIP")?;
    let id = id.elements().find(|c| c.has_elements()).unwrap_or(id);
    let local = child_text(id, "lokalnyId");
    (!local.is_empty()).then(|| format!("{}:{local}", child_text(id, "przestrzenNazw")))
}

impl<'a> Ids<'a> {
    pub fn new(doc: &'a GmlDocument) -> Self {
        let mut by_id = HashMap::with_capacity(doc.features.len());
        for (i, f) in doc.features.iter().enumerate() {
            if !f.id.is_empty() && !doc.is_deleted(i) {
                by_id.entry(f.id.as_str()).or_insert(i);
            }
        }
        Ids {
            doc,
            by_id,
            by_iip: OnceCell::new(),
        }
    }

    fn iips(&self) -> &HashMap<String, usize> {
        self.by_iip.get_or_init(|| {
            let mut m: HashMap<String, usize> = HashMap::new();
            // Wersje archiwalne tylko wtedy, gdy w pliku nie ma aktualnej.
            let mut old = Vec::new();
            for i in 0..self.doc.features.len() {
                let Some(e) = self.doc.element(i).filter(|_| !self.doc.is_deleted(i)) else {
                    continue;
                };
                let Some(key) = iip(e) else { continue };
                if child_text(e, "koniecWersjaObiekt").is_empty() {
                    m.entry(key).or_insert(i);
                } else {
                    old.push((key, i));
                }
            }
            for (key, i) in old {
                m.entry(key).or_insert(i);
            }
            m
        })
    }

    pub fn find(&self, href: &str) -> Option<usize> {
        let h = href.trim();
        let h = h.strip_prefix('#').unwrap_or(h);
        if let Some(&i) = self.by_id.get(h) {
            return Some(i);
        }
        let rest = h.strip_prefix("urn:pzgik:id:")?;
        // Po lokalnym identyfikatorze może stać wersja z datą, a w niej kolejne dwukropki.
        let (space, tail) = rest.split_once(':')?;
        let local = tail.split(':').next()?;
        self.iips()
            .get(&format!("{space}:{local}"))
            .copied()
            .or_else(|| self.by_id.get(local).copied())
    }
}

fn hrefs(names: &GmlNames, e: &Element, key: String, f: &mut impl FnMut(&str, String)) {
    if let Some(h) = e.attr_local("href") {
        return f(&key, h);
    }
    for c in e.children.iter() {
        if let Node::Element(c) = c {
            if !names.is_gml(c) {
                hrefs(names, c, nested_key(&key, c), f);
            }
        }
    }
}

/// Powiązania całego pliku; do trzymania między pytaniami, aż dokument się zmieni.
pub struct Links {
    keys: Vec<String>,
    /// Dla obiektu: atrybut i cel odwołania.
    out: HashMap<u32, Vec<(u16, u32)>>,
    /// Dla obiektu: atrybut i obiekt, który na niego wskazuje.
    into: HashMap<u32, Vec<(u16, u32)>>,
}

impl Links {
    pub fn new(doc: &GmlDocument) -> Self {
        let ids = Ids::new(doc);
        let mut l = Links {
            keys: Vec::new(),
            out: HashMap::new(),
            into: HashMap::new(),
        };
        let mut known: HashMap<String, u16> = HashMap::new();
        for i in 0..doc.features.len() {
            if doc.is_deleted(i) {
                continue;
            }
            doc.references(i, &mut |key, href| {
                let Some(t) = ids.find(&href) else { return };
                let k = *known.entry(key.to_string()).or_insert_with(|| {
                    l.keys.push(key.to_string());
                    (l.keys.len() - 1) as u16
                });
                l.out.entry(i as u32).or_default().push((k, t as u32));
                l.into.entry(t as u32).or_default().push((k, i as u32));
            });
        }
        l
    }

    fn side(
        map: &HashMap<u32, Vec<(u16, u32)>>,
        i: usize,
    ) -> impl Iterator<Item = (u16, usize)> + '_ {
        map.get(&(i as u32))
            .into_iter()
            .flatten()
            .map(|&(k, t)| (k, t as usize))
    }
    /// Obiekty, na które wskazuje obiekt `i`.
    pub fn targets(&self, i: usize) -> impl Iterator<Item = usize> + '_ {
        Self::side(&self.out, i).map(|(_, t)| t)
    }
    /// Obiekty wskazujące na obiekt `i`.
    pub fn sources(&self, i: usize) -> impl Iterator<Item = usize> + '_ {
        Self::side(&self.into, i).map(|(_, t)| t)
    }
}

impl Links {
    /// Czy na obiekt `i` wskazuje jakiś atrybut o nazwie `name`.
    pub fn named(&self, i: usize, name: &str) -> bool {
        Self::side(&self.into, i).any(|(k, _)| self.keys[k as usize] == name)
    }
}

impl GmlDocument {
    /// Wywołuje `f` z nazwą atrybutu i treścią każdego odwołania obiektu.
    pub(crate) fn references(&self, feature: usize, f: &mut impl FnMut(&str, String)) {
        for c in self
            .element(feature)
            .into_iter()
            .flat_map(Element::elements)
        {
            if !self.names.is_gml(c) {
                hrefs(&self.names, c, c.local_name().to_string(), f);
            }
        }
    }

    /// Powiązania obiektu: `{out: [{key, cls, list, labels}], missing: [[key, href]], in: [{key, cls, list, labels}]}`.
    pub fn links_json(&self, links: &Links, feature: usize) -> Value {
        let group = |map, sorted: bool| -> Vec<Value> {
            let mut found: BTreeMap<(usize, &str, u16), Vec<usize>> = BTreeMap::new();
            let mut order: HashMap<(u16, &str), usize> = HashMap::new();
            for (k, t) in Links::side(map, feature) {
                let cls = self.features[t].class.as_str();
                let n = order.len();
                let at = *order.entry((k, cls)).or_insert(n);
                // Odwołania własne w kolejności z pliku, cudze według klasy.
                let list = found
                    .entry((if sorted { 0 } else { at }, cls, k))
                    .or_default();
                if !list.contains(&t) || list.len() > NAMED {
                    list.push(t);
                }
            }
            found
                .into_iter()
                .map(|((_, cls, k), list)| {
                    let labels: Vec<&str> = list
                        .iter()
                        .take(NAMED)
                        .map(|&t| self.features[t].label.as_str())
                        .collect();
                    json!({ "key": links.keys[k as usize], "cls": cls, "list": list, "labels": labels })
                })
                .collect()
        };
        let ids = OnceCell::new();
        let mut missing = Vec::new();
        let known = Links::side(&links.out, feature).count();
        let mut all = 0;
        self.references(feature, &mut |_, _| all += 1);
        if all > known {
            self.references(feature, &mut |key, href| {
                let ids = ids.get_or_init(|| Ids::new(self));
                if missing.len() < NAMED && ids.find(&href).is_none() {
                    missing.push(json!([key, href]));
                }
            });
        }
        json!({ "out": group(&links.out, false), "in": group(&links.into, true), "missing": missing })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DOC: &str = include_str!("../tests/data/egib-wypis.gml");

    fn at(d: &GmlDocument, class: &str, label: &str) -> usize {
        d.features
            .iter()
            .position(|f| f.class == class && f.label == label)
            .unwrap_or_else(|| panic!("nie ma {class} {label}"))
    }

    #[test]
    fn references_by_register_identifier_both_ways() {
        let mut d = GmlDocument::parse(DOC).unwrap();
        let parcel = at(&d, "EGB_DzialkaEwidencyjna", "10/1");
        let v = d.links_json(&Links::new(&d), parcel);
        let groups = |side: &str| -> Vec<String> {
            v[side]
                .as_array()
                .unwrap()
                .iter()
                .map(|g| format!("{}:{}", g["key"].as_str().unwrap(), g["labels"]))
                .collect()
        };
        assert_eq!(
            groups("out"),
            [
                r#"lokalizacjaDzialki:["0001"]"#,
                r#"JRG2:["G5"]"#,
                r#"punktGranicyDzialki:["1","2","3","4"]"#,
                r#"adresDzialki:["3A"]"#
            ]
        );
        assert_eq!(groups("in"), [r#"dzialkaZabudowana:["m2"]"#]);
        // Operatu nie ma w pliku: zostaje treść odwołania.
        assert_eq!(v["missing"].as_array().unwrap().len(), 1);
        assert_eq!(v["missing"][0][0], "operatTechniczny2");

        // Udział wskazuje osobę przez element pośredni, a nazwą osoby jest nazwisko i imię.
        let who = at(&d, "EGB_OsobaFizyczna", "Przykładowa Anna");
        let v = d.links_json(&Links::new(&d), who);
        assert_eq!(v["in"][0]["key"], "podmiotUdzialuWlasnosci.osobaFizyczna");
        assert_eq!(v["in"][0]["labels"][0], "1/2");

        // Usunięty obiekt nie jest celem, a po przywróceniu znowu tak.
        d.delete_feature(at(&d, "EGB_Budynek", "m2")).unwrap();
        assert_eq!(d.links_json(&Links::new(&d), parcel)["in"], json!([]));
    }

    #[test]
    fn reference_forms() {
        let d = GmlDocument::parse(DOC).unwrap();
        let ids = Ids::new(&d);
        let f = &d.features[3];
        let local = f.id.rsplit('_').next().unwrap();
        for h in [
            f.id.clone(),
            format!("#{}", f.id),
            format!("urn:pzgik:id:PL.PZGiK.999.EGiB:{local}"),
            format!("urn:pzgik:id:PL.PZGiK.999.EGiB:{local}:2024-03-01T10:00:00"),
        ] {
            assert_eq!(ids.find(&h), Some(3), "{h}");
        }
        for h in [
            "",
            "#",
            "urn:pzgik:id:",
            "urn:pzgik:id:PL.PZGiK.111.EGiB:nic",
        ] {
            assert_eq!(ids.find(h), None, "{h}");
        }
        assert_eq!(
            ids.find(&format!("urn:pzgik:id:PL.PZGiK.111.EGiB:{local}")),
            None
        );
    }

    #[test]
    fn parcel_extract_follows_owners_buildings_and_premises() {
        let d = GmlDocument::parse(DOC).unwrap();
        let l = Links::new(&d);
        let v = d
            .parcel_extract(&l, at(&d, "EGB_DzialkaEwidencyjna", "10/1"))
            .unwrap();
        assert_eq!(
            v["obreb"],
            json!({ "id": "999999_9.0001", "nazwa": "Zmyślona" })
        );
        assert_eq!(v["jednostkaEwid"]["nazwa"], "Przykładowo");
        assert_eq!(v["adresy"], json!(["Zmyślona, Leśna 3A"]));
        assert_eq!(
            v["uzytki"][1],
            json!({ "ofu": "R", "ozu": "R", "ozk": "IIIb", "pole": 0.12 })
        );
        assert_eq!(v["brak"], json!(["operatTechniczny2"]));
        let unit = &v["jednostka"];
        assert_eq!(
            (unit["id"].as_str(), unit["ile"].as_u64()),
            (Some("999999_9.0001.G5"), Some(2))
        );
        // Własność przed władaniem, niezależnie od kolejności w pliku.
        let shares = unit["udzialy"].as_array().unwrap();
        let kinds: Vec<bool> = shares
            .iter()
            .map(|s| s["wladanie"].as_bool().unwrap())
            .collect();
        assert_eq!(kinds, [false, false, true]);
        assert_eq!(shares[0]["podmioty"][0]["nazwa"], "Przykładowa Anna");
        assert_eq!(
            shares[0]["podmioty"][0]["adresy"],
            json!(["00-001 Przykładowo, Polna 7/2"])
        );
        let pair = &shares[1]["podmioty"][0];
        assert_eq!(pair["typ"], "małżeństwo");
        assert_eq!(pair["czlonkowie"][1]["nazwa"], "Zmyślona Maria");
        assert_eq!(
            shares[2]["podmioty"][0]["nazwa"],
            "Spółdzielnia Testowa & Wspólnicy"
        );
        let flat = &v["budynki"][0]["lokale"][0];
        assert_eq!(flat["jednostka"], "999999_9.0001.L1");
        assert_eq!(flat["pomieszczenia"], json!([["2", "18.00"]]));
        let things = v["rysunek"]["rzeczy"].as_array().unwrap();
        assert_eq!(things.iter().filter(|t| t[0] == "działka").count(), 2);
        // Dwa punkty z drugiego końca sąsiedniej działki leżą poza marginesem rysunku.
        assert_eq!(things.iter().filter(|t| t[0] == "punkt").count(), 4);
        // Jednostka rejestrowa odnaleziona przez identyfikator z rejestru także w wykazie działek.
        assert_eq!(d.parcels()["dzialki"][0]["jr"], "999999_9.0001.G5");
        assert!(d.parcel_extract(&l, 0).is_err());
    }
}
