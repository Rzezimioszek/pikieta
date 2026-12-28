//! Dane działki do wydruku podobnego do wypisu z rejestru gruntów: działka z klasoużytkami, jednostka rejestrowa,
//! udziały z podmiotami, budynki z lokalami i rysunek otoczenia.
//!
//! Powiązania rozpoznaje się po klasie obiektu na drugim końcu, a nie po nazwie atrybutu, bo nazwy różnią się
//! między wersjami schematu (np. `adresZameldowania` i `adresOsobyFizycznej`).

use crate::geometry::{Geometry, P};
use crate::links::{Ids, Links};
use crate::register::{hectares, parcel_uses, text, PARCEL};
use crate::GmlDocument;
use serde_json::{json, Value};

/// Otoczenie działki na rysunku: część większego boku działki, nie mniej niż tyle metrów.
const AROUND: (f64, f64) = (0.35, 15.0);
/// Najwięcej innych działek tej samej jednostki rejestrowej wymienianych na wydruku.
const OTHERS: usize = 200;

struct Reader<'a> {
    doc: &'a GmlDocument,
    links: &'a Links,
}

impl Reader<'_> {
    fn class(&self, i: usize) -> &str {
        &self.doc.features[i].class
    }
    fn get(&self, i: usize, name: &str) -> String {
        self.doc.element(i).map_or(String::new(), |e| text(e, name))
    }
    fn first(&self, i: usize, names: &[&str]) -> String {
        names
            .iter()
            .map(|n| self.get(i, n))
            .find(|v| !v.is_empty())
            .unwrap_or_default()
    }
    /// Cele odwołań; obiekty pośrednie `EGB_Podmiot` i `EGB_JednostkaRejestrowa` zastępuje to, na co wskazują.
    fn targets(&self, i: usize) -> Vec<usize> {
        self.links
            .targets(i)
            .flat_map(|t| match self.class(t) {
                "EGB_Podmiot" | "EGB_JednostkaRejestrowa" => self.links.targets(t).collect(),
                _ => vec![t],
            })
            .collect()
    }
    fn sources(&self, i: usize) -> Vec<usize> {
        let mut v: Vec<usize> = self
            .links
            .sources(i)
            .flat_map(|t| match self.class(t) {
                "EGB_Podmiot" | "EGB_JednostkaRejestrowa" => self.links.sources(t).collect(),
                _ => vec![t],
            })
            .collect();
        v.sort_unstable();
        v.dedup();
        v
    }
    fn target(&self, i: usize, class: &str) -> Option<usize> {
        self.targets(i)
            .into_iter()
            .find(|&t| self.class(t).starts_with(class))
    }

    fn address(&self, i: usize) -> String {
        let place = self.first(i, &["miejscowosc", "nazwaMiejscowosci"]);
        let street = self.first(i, &["ulica", "nazwaUlicy"]);
        let mut number = self.get(i, "numerPorzadkowy");
        let flat = self.get(i, "numerLokalu");
        if !flat.is_empty() {
            number = format!("{number}/{flat}");
        }
        let line = |a: &str, b: &str| {
            [a, b]
                .iter()
                .filter(|s| !s.is_empty())
                .copied()
                .collect::<Vec<_>>()
                .join(" ")
        };
        let country = self.get(i, "kraj");
        let parts = if street.is_empty() {
            [
                line(&self.get(i, "kodPocztowy"), &line(&place, &number)),
                String::new(),
            ]
        } else {
            [
                line(&self.get(i, "kodPocztowy"), &place),
                line(&street, &number),
            ]
        };
        parts
            .into_iter()
            .chain([if country.eq_ignore_ascii_case("polska") {
                String::new()
            } else {
                country
            }])
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(", ")
    }
    fn addresses(&self, i: usize) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for t in self.targets(i) {
            let a = if self.class(t).starts_with("EGB_Adres") {
                self.address(t)
            } else {
                String::new()
            };
            if !a.is_empty() && !out.contains(&a) {
                out.push(a);
            }
        }
        out
    }

    /// Osoba, małżeństwo, instytucja albo grupa; `depth` chroni przed odwołaniami w kółko.
    fn subject(&self, i: usize, depth: usize) -> Option<Value> {
        let kind = match self.class(i) {
            "EGB_OsobaFizyczna" => "osoba",
            "EGB_Malzenstwo" => "małżeństwo",
            "EGB_Instytucja" => "instytucja",
            "EGB_PodmiotGrupowy" => "podmiot grupowy",
            "EGB_WspolnotaGruntowa" => "wspólnota gruntowa",
            _ => return None,
        };
        let members: Vec<Value> = if depth == 0 || kind == "osoba" {
            Vec::new()
        } else {
            self.targets(i)
                .into_iter()
                .filter_map(|t| self.subject(t, depth - 1))
                .collect()
        };
        Some(json!({
            "i": i, "typ": kind,
            "nazwa": if kind == "małżeństwo" { String::new() } else { crate::subject_name(&|n| self.get(i, n)) },
            "ojciec": self.get(i, "imieOjca"), "matka": self.get(i, "imieMatki"),
            "pesel": self.get(i, "pesel"), "regon": self.get(i, "regon"), "status": self.get(i, "status"),
            "adresy": self.addresses(i), "czlonkowie": members,
        }))
    }

    /// Udziały w jednostce rejestrowej: własność przed władaniem.
    fn shares(&self, unit: usize) -> Vec<Value> {
        let mut list: Vec<usize> = self
            .sources(unit)
            .into_iter()
            .filter(|&s| self.class(s).starts_with("EGB_Udzial"))
            .collect();
        list.sort_by_key(|&s| self.class(s) != "EGB_UdzialWeWlasnosci");
        list.into_iter()
            .map(|s| {
                let part =
                    |n: &str| self.first(s, &[&format!("{n}UlamkaOkreslajacegoWartoscUdzialu"), n]);
                let who: Vec<Value> = self
                    .targets(s)
                    .into_iter()
                    .filter_map(|t| self.subject(t, 2))
                    .collect();
                json!({
                    "i": s, "wladanie": self.class(s) != "EGB_UdzialWeWlasnosci",
                    "prawo": self.first(s, &["rodzajPrawa", "rodzajWladania", "rodzajUprawnien"]),
                    "licznik": part("licznik"), "mianownik": part("mianownik"), "podmioty": who,
                })
            })
            .collect()
    }

    fn unit(&self, i: usize) -> Value {
        let mut parcels: Vec<String> = self
            .sources(i)
            .into_iter()
            .filter(|&s| self.class(s) == PARCEL)
            .map(|s| self.get(s, "idDzialki"))
            .collect();
        parcels.sort_unstable();
        let count = parcels.len();
        parcels.truncate(OTHERS);
        json!({
            "i": i, "id": self.get(i, "idJednostkiRejestrowej"), "grupa": self.get(i, "grupaRejestrowa"),
            "dzialki": parcels, "ile": count, "udzialy": self.shares(i),
        })
    }

    fn building(&self, i: usize) -> Value {
        let mut flats: Vec<usize> = self
            .sources(i)
            .into_iter()
            .filter(|&s| self.class(s).starts_with("EGB_Lokal"))
            .collect();
        flats.sort_by_key(|&s| {
            let id = self.get(s, "idLokalu");
            (id.len(), id)
        });
        let flats: Vec<Value> = flats
            .into_iter()
            .map(|s| {
                let rooms: Vec<Value> = self
                    .targets(s)
                    .into_iter()
                    .chain(self.sources(s))
                    .filter(|&r| self.class(r).starts_with("EGB_Pomieszczenie"))
                    .map(|r| json!([self.get(r, "rodzajPomieszczeniaPrzynaleznego"), self.get(r, "powierzchniaPomieszczeniaPrzynaleznego")]))
                    .collect();
                json!({
                    "i": s, "id": self.get(s, "idLokalu"), "rodzaj": self.get(s, "rodzajLokalu"), "pow": self.get(s, "powUzytkowaLokalu"),
                    "kondygnacja": self.get(s, "nrKondygnacji"), "kw": self.get(s, "numerKW"), "adresy": self.addresses(s), "pomieszczenia": rooms,
                    "jednostka": self.target(s, "EGB_JednostkaRejestrowa").map(|u| self.get(u, "idJednostkiRejestrowej")),
                })
            })
            .collect();
        json!({
            "i": i, "id": self.get(i, "idBudynku"), "rodzaj": self.get(i, "rodzajWgKST"), "pow": self.get(i, "powZabudowy"),
            "nadziemne": self.get(i, "liczbaKondygnacjiNadziemnych"), "podziemne": self.get(i, "liczbaKondygnacjiPodziemnych"),
            "kw": self.get(i, "numerKW"), "adresy": self.addresses(i), "lokale": flats,
            // Budynek jako odrębny przedmiot własności ma własną jednostkę rejestrową.
            "jednostka": self.target(i, "EGB_JednostkaRejestrowaBudynkow").map(|u| self.unit(u)),
        })
    }

    /// Obręb albo jednostka ewidencyjna: z odwołania, a bez niego po początku identyfikatora działki.
    fn area(
        &self,
        from: Option<usize>,
        class: &str,
        key: &str,
        prefix: &str,
    ) -> (Option<usize>, Value) {
        let found = from.and_then(|i| self.target(i, class)).or_else(|| {
            (0..self.doc.features.len()).find(|&i| {
                self.class(i) == class && !self.doc.is_deleted(i) && self.get(i, key) == prefix
            })
        });
        let name = found.map_or(String::new(), |i| self.get(i, "nazwaWlasna"));
        let id = found.map(|i| self.get(i, key)).filter(|s| !s.is_empty());
        (
            found,
            json!({ "id": id.unwrap_or_else(|| prefix.into()), "nazwa": name }),
        )
    }

    /// Obiekty wokół działki: `{bbox, rzeczy: [[rodzaj, numer, opis, [pierścień…]]]}`, współrzędne północ i wschód.
    fn sketch(&self, parcel: usize) -> Option<Value> {
        let own = self.doc.features[parcel].geometry.as_ref()?.vertices();
        let limits = |v: &[P]| {
            v.iter()
                .fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |b, p| {
                    [
                        b[0].min(p[0]),
                        b[1].min(p[1]),
                        b[2].max(p[0]),
                        b[3].max(p[1]),
                    ]
                })
        };
        let b = limits(&own);
        let m = ((b[2] - b[0]).max(b[3] - b[1]) * AROUND.0).max(AROUND.1);
        let view = [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
        let srs = &self.doc.features[parcel].srs;
        let mut out = Vec::new();
        for (i, f) in self.doc.features.iter().enumerate() {
            let kind = match f.class.as_str() {
                PARCEL => "działka",
                "EGB_Budynek" => "budynek",
                "EGB_KonturUzytkuGruntowego" => "użytek",
                "EGB_KonturKlasyfikacyjny" => "klasa",
                "EGB_PunktGraniczny" => "punkt",
                _ => continue,
            };
            let Some(g) = f.geometry.as_ref().filter(|_| f.srs == *srs) else {
                continue;
            };
            let part = |v: &[P]| {
                let c = limits(v);
                c[0] <= view[2] && c[2] >= view[0] && c[1] <= view[3] && c[3] >= view[1]
            };
            let lines: Vec<Vec<P>> = match g {
                Geometry::Point(p) => vec![vec![*p]],
                g => g.rings().into_iter().cloned().collect(),
            };
            if lines.iter().any(|l| part(l)) {
                out.push(json!([kind, i, f.label, lines]));
            }
        }
        Some(json!({ "bbox": b, "rzeczy": out }))
    }
}

impl GmlDocument {
    /// Dane wypisu dla działki o numerze obiektu `parcel`.
    pub fn parcel_extract(&self, links: &Links, parcel: usize) -> Result<Value, String> {
        let e = self
            .element(parcel)
            .filter(|_| self.features[parcel].class == PARCEL && !self.is_deleted(parcel))
            .ok_or("Wypis powstaje tylko dla działki ewidencyjnej (EGB_DzialkaEwidencyjna).")?;
        let r = Reader { doc: self, links };
        let id = text(e, "idDzialki");
        let precinct = id.rsplit_once('.').map_or("", |(p, _)| p);
        // Arkusz mapy (`AR_1`) stoi między obrębem a numerem działki.
        let precinct = precinct.rsplit_once(".AR_").map_or(precinct, |(p, _)| p);
        let unit_id = precinct.split('.').next().unwrap_or("");
        let (area, precinct) = r.area(Some(parcel), "EGB_ObrebEwidencyjny", "idObrebu", precinct);
        let (_, commune) = r.area(area, "EGB_JednostkaEwidencyjna", "idJednostkiEwid", unit_id);
        let buildings: Vec<Value> = r
            .sources(parcel)
            .into_iter()
            .filter(|&s| r.class(s) == "EGB_Budynek")
            .map(|s| r.building(s))
            .collect();
        // Odwołanie bez obiektu w pliku: plik jest wycinkiem, więc brak danych trzeba nazwać.
        let mut missing: Vec<String> = Vec::new();
        let ids = Ids::new(self);
        self.references(parcel, &mut |key, href| {
            if ids.find(&href).is_none() && !missing.iter().any(|m| m == key) {
                missing.push(key.to_string());
            }
        });
        Ok(json!({
            "i": parcel, "id": id, "srs": self.features[parcel].srs, "kw": text(e, "numerKW"), "dokument": text(e, "dokumentWlasnosci"),
            "pole": hectares(e, "poleEwidencyjne"), "dokladnosc": text(e, "dokladnoscReprezentacjiPola"), "uzytki": parcel_uses(e),
            "obreb": precinct, "jednostkaEwid": commune, "adresy": r.addresses(parcel),
            "jednostka": r.target(parcel, "EGB_JednostkaRejestrowaGruntow").map(|u| r.unit(u)),
            "budynki": buildings, "brak": missing, "rysunek": r.sketch(parcel),
        }))
    }
}
