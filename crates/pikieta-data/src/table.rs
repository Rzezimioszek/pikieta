//! Warstwa wektorowa: klasy obiektów ze źródła i nałożone na nie zmiany. Źródło nie zmienia się aż do
//! zapisu, a zmiany mają stałe identyfikatory obiektów, więc przeżywają ponowne otwarcie pliku.

use std::collections::{BTreeSet, HashMap};

use pikieta_formats::model as flat;
use pikieta_geo::{Crs, Transform};
use pikieta_gml::{describe_with, Described};
use serde_json::{json, Value as Json};

use crate::model::{
    close, grow, overlaps, parse_value, Ctl, Field, Geom, Kind, Part, Row, Value, EMPTY, P,
};
use crate::read::Loaded;
use crate::source::{matches, order, Class, Query};

/// Od tylu obiektów mapa dostaje tylko widoczny wycinek, a nie całą warstwę.
pub const WINDOWED: usize = 50_000;
/// To samo dla warstwy o niewielu, ale bardzo szczegółowych obiektach (np. obręby, linia brzegowa).
pub const WINDOWED_VERTICES: usize = 2_000_000;
/// Najwięcej obiektów z pełną geometrią w jednym wycinku.
const MAX_DETAIL: usize = 20_000;
/// Najwięcej obiektów uproszczonych do prostokąta albo punktu.
const MAX_SMALL: usize = 30_000;

/// Numer klasy i jej obiekty.
pub(crate) type ByClass = Vec<(usize, Vec<Row>)>;

struct Added {
    class: usize,
    row: Row,
}

/// Wycinek mapy: prostokąt w układzie mapy i rozmiar piksela.
#[derive(Debug, Clone, Copy)]
pub struct Window {
    pub bbox: [f64; 4],
    pub res: f64,
}

pub struct Table {
    classes: Vec<Class>,
    /// Numer pierwszego obiektu każdej klasy.
    starts: Vec<usize>,
    total: usize,
    windowed: bool,
    added: Vec<Added>,
    changed: HashMap<usize, Row>,
    deleted: BTreeSet<usize>,
    crs: Option<Crs>,
    pub notes: Vec<String>,
    /// Klasy pól dodanych od otwarcia albo zapisu, w kolejności dodania.
    new_fields: Vec<usize>,
    /// Prostokąty obiektów źródła (układ pliku), liczone przy pierwszym wycinku.
    boxes: Option<Vec<[f32; 4]>>,
}

/// Zmiany do zapisania w pliku źródłowym (numery w obrębie jednego źródła).
pub struct Changes<'a> {
    pub changed: Vec<(usize, &'a Row)>,
    pub deleted: Vec<usize>,
    pub added: Vec<&'a Row>,
}

/// Przeliczenie współrzędnych albo jego brak, gdy układy są te same lub nieznane.
struct Re(Option<Transform>);

impl Re {
    fn new(from: Option<&Crs>, to: Option<&Crs>) -> Result<Self, String> {
        let (Some(a), Some(b)) = (from, to) else {
            return Ok(Re(None));
        };
        if a.code().is_some() && a.code() == b.code() {
            return Ok(Re(None));
        }
        Transform::new(a, b)
            .map(|t| Re(Some(t)))
            .map_err(|e| e.to_string())
    }

    /// Przelicza geometrię w miejscu; `false`, gdy któregoś wierzchołka nie da się przeliczyć.
    fn apply(&self, g: &mut Geom) -> bool {
        let Some(t) = &self.0 else { return true };
        let mut xy = Vec::new();
        g.each(&mut |p| xy.push((p[0], p[1])));
        let ok = matches!(t.points(&mut xy), Ok(0));
        let mut it = xy.into_iter();
        g.each_mut(&mut |p| {
            if let Some((x, y)) = it.next() {
                (p[0], p[1]) = (x, y);
            }
        });
        ok
    }

    /// Prostokąt po przeliczeniu: z siatki punktów, bo boki prostokąta stają się krzywe.
    fn bbox(&self, b: [f64; 4]) -> [f64; 4] {
        if self.0.is_none() {
            return b;
        }
        let mut out = EMPTY;
        for i in 0..=8 {
            for j in 0..=8 {
                let (x, y) = (
                    b[0] + (b[2] - b[0]) * f64::from(i) / 8.0,
                    b[1] + (b[3] - b[1]) * f64::from(j) / 8.0,
                );
                if let Some((x, y)) = self.point(x, y) {
                    grow(&mut out, [x, y, x, y]);
                }
            }
        }
        // Zapas na krzywiznę boków między punktami siatki.
        let (dx, dy) = ((out[2] - out[0]) * 0.02, (out[3] - out[1]) * 0.02);
        [out[0] - dx, out[1] - dy, out[2] + dx, out[3] + dy]
    }

    fn point(&self, x: f64, y: f64) -> Option<(f64, f64)> {
        match &self.0 {
            None => Some((x, y)),
            Some(t) => t.point(x, y).ok(),
        }
    }
}

/// Bufor geometrii dla mapy (ten sam układ bajtów co `GmlDocument::render_buffer`).
#[derive(Default)]
struct Buffer {
    count: u32,
    coords: Vec<f64>,
    ops: Vec<u32>,
}

impl Buffer {
    fn line(&mut self, l: &[P]) {
        self.ops
            .extend([(self.coords.len() / 2) as u32, l.len() as u32]);
        self.coords.extend(l.iter().flat_map(|p| [p[0], p[1]]));
    }

    fn push(&mut self, g: Option<&Geom>) {
        self.count += 1;
        let Some(g) = g else {
            self.ops.push(0);
            return;
        };
        self.ops.push(g.parts.len() as u32);
        for p in &g.parts {
            match p {
                Part::Point(q) => {
                    self.ops.extend([1, (self.coords.len() / 2) as u32]);
                    self.coords.extend([q[0], q[1]]);
                }
                Part::Line(l) => {
                    self.ops.push(2);
                    self.line(l);
                }
                Part::Polygon(r) => {
                    self.ops.extend([3, r.len() as u32]);
                    r.iter().for_each(|l| self.line(l));
                }
            }
        }
    }

    /// `extra`: numery obiektów i opis wycinka (JSON) za geometrią.
    fn finish(self, extra: Option<(&[u32], String)>) -> Vec<u8> {
        let mut out = Vec::with_capacity(16 + self.coords.len() * 8 + self.ops.len() * 4);
        for v in [
            self.count,
            self.ops.len() as u32,
            self.coords.len() as u32,
            u32::from(extra.is_some()),
        ] {
            out.extend(v.to_le_bytes());
        }
        self.coords.iter().for_each(|c| out.extend(c.to_le_bytes()));
        self.ops.iter().for_each(|o| out.extend(o.to_le_bytes()));
        if let Some((nums, json)) = extra {
            nums.iter().for_each(|n| out.extend(n.to_le_bytes()));
            out.extend(json.into_bytes());
        }
        out
    }
}

/// `z`: także wysokości (mapa 2D ich nie potrzebuje).
fn geojson(g: &Geom, z: bool) -> Json {
    let c = |p: &P| {
        if z && p[2].is_finite() {
            json!([p[0], p[1], p[2]])
        } else {
            json!([p[0], p[1]])
        }
    };
    let line = |l: &[P]| Json::Array(l.iter().map(c).collect());
    let part = |p: &Part| match p {
        Part::Point(q) => c(q),
        Part::Line(l) => line(l),
        Part::Polygon(r) => Json::Array(r.iter().map(|x| line(x)).collect()),
    };
    let kind = |p: &Part| match p {
        Part::Point(_) => "Point",
        Part::Line(_) => "LineString",
        Part::Polygon(_) => "Polygon",
    };
    let one = |p: &Part| json!({ "type": kind(p), "coordinates": part(p) });
    match g.parts.as_slice() {
        [p] => one(p),
        ps if ps.windows(2).all(|w| kind(&w[0]) == kind(&w[1])) => json!({
            "type": format!("Multi{}", ps.first().map_or("Point", kind)),
            "coordinates": ps.iter().map(part).collect::<Vec<_>>()
        }),
        ps => {
            json!({ "type": "GeometryCollection", "geometries": ps.iter().map(one).collect::<Vec<_>>() })
        }
    }
}

fn from_geojson(g: &Json) -> Option<Vec<Part>> {
    let pt = |v: &Json| -> Option<P> {
        let z = v.get(2).and_then(Json::as_f64).unwrap_or(f64::NAN);
        Some([v.get(0)?.as_f64()?, v.get(1)?.as_f64()?, z])
    };
    let line = |v: &Json| -> Option<Vec<P>> { v.as_array()?.iter().map(pt).collect() };
    let long = |v: &Json| line(v).filter(|l| l.len() > 1).map(Part::Line);
    let poly = |v: &Json| -> Option<Part> {
        let rings: Vec<Vec<P>> = v
            .as_array()?
            .iter()
            .map(|r| line(r).map(close).filter(|r| r.len() > 3))
            .collect::<Option<_>>()?;
        (!rings.is_empty()).then_some(Part::Polygon(rings))
    };
    let c = g.get("coordinates");
    let many = |f: &dyn Fn(&Json) -> Option<Part>| c?.as_array()?.iter().map(f).collect();
    match g.get("type")?.as_str()? {
        "Point" => Some(vec![Part::Point(pt(c?)?)]),
        "LineString" => Some(vec![long(c?)?]),
        "Polygon" => Some(vec![poly(c?)?]),
        "MultiPoint" => many(&|v| pt(v).map(Part::Point)),
        "MultiLineString" => many(&long),
        "MultiPolygon" => many(&poly),
        "GeometryCollection" => {
            let mut out = Vec::new();
            for x in g.get("geometries")?.as_array()? {
                out.extend(from_geojson(x)?);
            }
            Some(out)
        }
        _ => None,
    }
}

impl Table {
    /// Warstwa z wczytanych klas. Gdy plik nie podaje układu: rozpoznanie po współrzędnych, inaczej
    /// `fallback` (układ projektu).
    pub fn new(loaded: Loaded, fallback: Option<u32>) -> Result<Self, String> {
        let mut starts = Vec::with_capacity(loaded.classes.len());
        let mut total = 0usize;
        for c in &loaded.classes {
            starts.push(total);
            total += c.source.len();
        }
        if total > u32::MAX as usize / 2 {
            return Err("Warstwa ma za dużo obiektów.".into());
        }
        let windowed = total > WINDOWED
            || loaded
                .classes
                .iter()
                .map(|c| c.source.vertices())
                .sum::<usize>()
                > WINDOWED_VERTICES;
        let mut t = Table {
            windowed,
            classes: loaded.classes,
            starts,
            total,
            added: Vec::new(),
            changed: HashMap::new(),
            deleted: BTreeSet::new(),
            crs: loaded.crs,
            notes: loaded.notes,
            new_fields: Vec::new(),
            boxes: None,
        };
        if t.crs.is_none() {
            t.guess_crs(fallback);
        }
        Ok(t)
    }

    /// Warstwa z obiektów o atrybutach tekstowych (GML); typy pól z wartości.
    pub fn from_features(list: Vec<flat::Feature>, epsg: u32) -> Result<Self, String> {
        Table::new(crate::read::from_features(list, epsg), None)
    }

    /// Układ odgadnięty z pierwszego obiektu z geometrią.
    fn guess_crs(&mut self, fallback: Option<u32>) {
        let first = (0..self.total.min(1000)).find_map(|i| self.source_bbox(i));
        let guess = first.and_then(|b| pikieta_crs::guess_epsg(b[0], b[1]));
        if let Some(code) = guess {
            self.crs = Crs::epsg(code).ok();
            self.notes
                .push(format!("Układ rozpoznany po współrzędnych: EPSG:{code}"));
        } else if let Some(code) = fallback {
            self.crs = Crs::epsg(code).ok();
            self.notes.push(format!(
                "Plik nie podaje układu współrzędnych, przyjęto układ projektu EPSG:{code}"
            ));
        }
        if guess.is_none() && first.is_some_and(|b| pikieta_crs::guess_epsg(b[1], b[0]).is_some()) {
            self.notes.push(
                "Współrzędne wyglądają na zapisane w kolejności północ, wschód. Obiekty trafią w złe miejsce.".into(),
            );
        }
    }

    fn source_bbox(&self, n: usize) -> Option<[f64; 4]> {
        let (c, i) = self.place(n);
        self.classes[c].source.bbox(i)
    }

    pub fn crs(&self) -> Option<&Crs> {
        self.crs.as_ref()
    }

    pub fn classes(&self) -> &[Class] {
        &self.classes
    }

    /// Liczba numerów obiektów, także usuniętych.
    pub fn len(&self) -> usize {
        self.total + self.added.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn windowed(&self) -> bool {
        self.windowed
    }

    pub fn is_dirty(&self) -> bool {
        !(self.changed.is_empty()
            && self.deleted.is_empty()
            && self.added.is_empty()
            && self.new_fields.is_empty())
    }

    /// Klasa i numer w jej źródle dla obiektu ze źródła.
    fn place(&self, n: usize) -> (usize, usize) {
        let c = self.starts.partition_point(|&s| s <= n) - 1;
        (c, n - self.starts[c])
    }

    fn class_of(&self, n: usize) -> usize {
        match n.checked_sub(self.total) {
            Some(k) => self.added[k].class,
            None => self.place(n).0,
        }
    }

    fn check(&self, n: usize) -> Result<(), String> {
        if n >= self.len() {
            return Err("nie ma takiego obiektu".into());
        }
        if self.deleted.contains(&n) {
            return Err("obiekt jest usunięty".into());
        }
        Ok(())
    }

    fn original(&self, n: usize) -> Result<Row, String> {
        let (c, i) = self.place(n);
        self.classes[c].source.row(i)
    }

    pub fn row(&self, n: usize) -> Result<Row, String> {
        self.check(n)?;
        if let Some(r) = self.changed.get(&n) {
            return Ok(r.clone());
        }
        match n.checked_sub(self.total) {
            Some(k) => Ok(self.added[k].row.clone()),
            None => self.original(n),
        }
    }

    /// Wiersz do rysowania z dokładnością `tol` w jednostkach pliku.
    fn sketch(&self, n: usize, tol: f64) -> Result<Row, String> {
        if n < self.total && !self.changed.contains_key(&n) {
            self.check(n)?;
            let (c, i) = self.place(n);
            return self.classes[c].source.sketch(i, tol);
        }
        let mut r = self.row(n)?;
        r.geom = r.geom.map(|g| g.thinned(tol));
        Ok(r)
    }

    /// Stały identyfikator: klasa (gdy jest ich więcej) i identyfikator w źródle; nowe obiekty mają
    /// numer kolejny, ten sam przy każdym odtworzeniu zmian.
    pub fn id(&self, n: usize) -> String {
        if let Some(k) = n.checked_sub(self.total) {
            return format!("nowy{}", k + 1);
        }
        let (c, i) = self.place(n);
        let id = self.classes[c].source.id(i);
        if self.classes.len() == 1 {
            id
        } else {
            format!("{}/{id}", self.classes[c].name)
        }
    }

    pub fn find(&self, id: &str) -> Option<usize> {
        if let Some(k) = id
            .strip_prefix("nowy")
            .and_then(|k| k.parse::<usize>().ok())
        {
            return (1..=self.added.len())
                .contains(&k)
                .then(|| self.total + k - 1);
        }
        let (c, id) = if self.classes.len() == 1 {
            (0, id)
        } else {
            let (name, id) = id.rsplit_once('/')?;
            (self.classes.iter().position(|c| c.name == name)?, id)
        };
        Some(self.starts[c] + self.classes[c].source.find(id)?)
    }

    /// Etykieta, wariant stylu i kod znaku: te same reguły co dla GML.
    fn describe(&self, class: usize, row: &Row) -> Described {
        let c = &self.classes[class];
        let get = |k: &str| {
            c.fields
                .iter()
                .position(|f| f.name == k)
                .map(|i| row.values[i].show())
                .unwrap_or_default()
        };
        let all = || {
            c.fields
                .iter()
                .zip(&row.values)
                .map(|(f, v)| (f.name.clone(), v.show()))
                .collect()
        };
        describe_with(&c.name, &get, &all, false)
    }

    /// Wszystkie istniejące obiekty po kolei, ze zmianami.
    pub fn each(
        &self,
        geom: bool,
        f: &mut dyn FnMut(usize, usize, &Row) -> Result<(), String>,
    ) -> Result<(), String> {
        for (c, class) in self.classes.iter().enumerate() {
            let start = self.starts[c];
            class.source.each(geom, &mut |i, r| {
                let n = start + i;
                if self.deleted.contains(&n) {
                    return Ok(());
                }
                f(n, c, self.changed.get(&n).unwrap_or(r))
            })?;
        }
        for (k, a) in self.added.iter().enumerate() {
            let n = self.total + k;
            if !self.deleted.contains(&n) {
                f(n, a.class, &a.row)?;
            }
        }
        Ok(())
    }

    /// Indeks warstwy. Dla dużej warstwy bez list obiektów: te przychodzą z wycinkami.
    pub fn index_json(&self) -> Result<String, String> {
        let mut counts: Vec<usize> = self.classes.iter().map(|c| c.source.len()).collect();
        self.added.iter().for_each(|a| counts[a.class] += 1);
        self.deleted
            .iter()
            .for_each(|&n| counts[self.class_of(n)] -= 1);
        let mut out = json!({
            "classes": self.classes.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(),
            "counts": counts,
            "count": self.len(),
            "epsg": self.crs.as_ref().and_then(Crs::epsg_code),
            "crs": self.crs.as_ref().map(Crs::name),
            "windowed": self.windowed(),
            "errors": {},
            "deleted": self.deleted,
            "editable": true,
            "saves": self.classes.iter().all(|c| c.source.can_save()),
        });
        // Czy warstwa ma wysokości: dla dużej warstwy z pierwszych obiektów.
        let tall = |r: &Row| r.geom.as_ref().is_some_and(Geom::has_z);
        let mut z = self.windowed() && (0..200).any(|n| self.row(n).is_ok_and(|r| tall(&r)));
        let mut lists = Lists::default();
        if !self.windowed() {
            let n = self.len();
            lists.fill(n);
            self.each(true, &mut |i, c, r| {
                z |= tall(r);
                lists.set(i, c, self.id(i), r.geom.as_ref(), self.describe(c, r));
                Ok(())
            })?;
            for &d in &self.deleted {
                lists.cls[d] = self.class_of(d);
                lists.id[d] = self.id(d);
            }
        }
        out["z"] = json!(z);
        lists.write(&mut out);
        Ok(out.to_string())
    }

    /// Istniejące obiekty jednej klasy, ze zmianami. `only` (rosnąco) ogranicza je do podanych numerów.
    pub fn each_of(
        &self,
        class: usize,
        geom: bool,
        only: Option<&[usize]>,
        f: &mut dyn FnMut(usize, &Row) -> Result<(), String>,
    ) -> Result<(), String> {
        if let Some(list) = only {
            for &n in list {
                if self.check(n).is_ok() && self.class_of(n) == class {
                    f(n, &self.row(n)?)?;
                }
            }
            return Ok(());
        }
        let start = self.starts[class];
        self.classes[class].source.each(geom, &mut |i, r| {
            let n = start + i;
            if self.deleted.contains(&n) {
                return Ok(());
            }
            f(n, self.changed.get(&n).unwrap_or(r))
        })?;
        for (k, a) in self.added.iter().enumerate() {
            let n = self.total + k;
            if a.class == class && !self.deleted.contains(&n) {
                f(n, &a.row)?;
            }
        }
        Ok(())
    }

    /// Geometria przeliczona do układu `epsg`; `None`, gdy się nie da.
    pub fn projector(&self, epsg: u32) -> Result<impl Fn(&Geom) -> Option<Geom>, String> {
        let re = self.re(epsg)?;
        Ok(move |g: &Geom| {
            let mut g = g.clone();
            re.apply(&mut g).then_some(g)
        })
    }

    /// Dodaje pole na końcu klasy; do pliku trafia przy zapisie.
    pub fn add_field(&mut self, class: &str, name: &str, kind: &str) -> Result<(), String> {
        let c = self.class_index(class)?;
        let kind = Kind::from_code(kind).ok_or_else(|| format!("Nieznany typ pola {kind}."))?;
        let name = name.trim();
        if name.is_empty() {
            return Err("Nazwa pola nie może być pusta.".into());
        }
        let k = &mut self.classes[c];
        if k.fields.iter().any(|f| f.name.eq_ignore_ascii_case(name)) || k.source.taken(name) {
            return Err(format!("Pole {name} już istnieje."));
        }
        let field = Field {
            name: name.into(),
            kind,
        };
        k.source.add_field(&field);
        k.fields.push(field);
        self.pad(c, |v| v.push(Value::Null));
        self.new_fields.push(c);
        Ok(())
    }

    /// Usuwa ostatnio dodane pole (cofnięcie); pól z pliku nie rusza.
    pub fn drop_field(&mut self, class: &str, name: &str) -> Result<(), String> {
        let c = self.class_index(class)?;
        let last = self.classes[c]
            .fields
            .last()
            .is_some_and(|f| f.name == name);
        if !last || !self.new_fields.contains(&c) || !self.classes[c].source.drop_field() {
            return Err(format!("Pola {name} nie da się usunąć."));
        }
        self.classes[c].fields.pop();
        self.pad(c, |v| drop(v.pop()));
        if let Some(k) = self.new_fields.iter().rposition(|x| *x == c) {
            self.new_fields.remove(k);
        }
        Ok(())
    }

    /// Zmienia długość wierszy trzymanych poza źródłem.
    fn pad(&mut self, class: usize, f: impl Fn(&mut Vec<Value>)) {
        let mut of: Vec<usize> = self.changed.keys().copied().collect();
        of.retain(|&n| self.class_of(n) == class);
        for n in of {
            if let Some(r) = self.changed.get_mut(&n) {
                f(&mut r.values);
            }
        }
        for a in self.added.iter_mut().filter(|a| a.class == class) {
            f(&mut a.row.values);
        }
    }

    fn re(&self, epsg: u32) -> Result<Re, String> {
        let to = if epsg == 0 {
            None
        } else {
            Some(Crs::epsg(epsg).map_err(|e| e.to_string())?)
        };
        Re::new(self.crs.as_ref(), to.as_ref())
    }

    /// Geometria całej warstwy w układzie `epsg` (0: układ pliku).
    pub fn render(&self, epsg: u32) -> Result<Vec<u8>, String> {
        let re = self.re(epsg)?;
        let mut b = Buffer::default();
        self.each(true, &mut |n, _, r| {
            while (b.count as usize) < n {
                b.push(None);
            }
            let mut g = r.geom.clone();
            let ok = g.as_mut().is_none_or(|g| re.apply(g));
            b.push(g.as_ref().filter(|_| ok));
            Ok(())
        })?;
        while (b.count as usize) < self.len() {
            b.push(None);
        }
        Ok(b.finish(None))
    }

    /// Prostokąty wszystkich obiektów źródła, zaokrąglone na zewnątrz.
    fn boxes(&mut self, ctl: &Ctl) -> Result<&[[f32; 4]], String> {
        if self.boxes.is_none() {
            let mut v = Vec::with_capacity(self.total);
            for c in &self.classes {
                for i in 0..c.source.len() {
                    ctl.tick(v.len(), self.total, "Zasięgi obiektów")?;
                    v.push(c.source.bbox(i).map_or([f32::NAN; 4], |b| {
                        [
                            (b[0] as f32).next_down(),
                            (b[1] as f32).next_down(),
                            (b[2] as f32).next_up(),
                            (b[3] as f32).next_up(),
                        ]
                    }));
                }
            }
            self.boxes = Some(v);
        }
        Ok(self.boxes.as_deref().unwrap_or_default())
    }

    /// Zasięg warstwy w układzie `epsg`.
    pub fn extent(&mut self, epsg: u32, ctl: &Ctl) -> Result<Option<[f64; 4]>, String> {
        let mut all = EMPTY;
        for b in self.boxes(ctl)?.iter().filter(|b| !b[0].is_nan()) {
            grow(&mut all, b.map(f64::from));
        }
        for g in self.overlay_geoms() {
            if let Some(b) = g.1.bbox() {
                grow(&mut all, b);
            }
        }
        if all[0] > all[2] {
            return Ok(None);
        }
        Ok(Some(self.re(epsg)?.bbox(all)))
    }

    /// Zasięg podanych obiektów w układzie `epsg`.
    pub fn extent_of(&self, list: &[usize], epsg: u32) -> Result<Option<[f64; 4]>, String> {
        let re = self.re(epsg)?;
        let mut all = EMPTY;
        for &n in list.iter().filter(|&&n| self.check(n).is_ok()) {
            if let Some(mut g) = self.row(n)?.geom {
                if let (true, Some(b)) = (re.apply(&mut g), g.bbox()) {
                    grow(&mut all, b);
                }
            }
        }
        Ok((all[0] <= all[2]).then_some(all))
    }

    /// Obiekty klas spoza `hidden`, których prostokąt obejmuje jedno z miejsc układu `epsg` (wschód, północ).
    pub fn near(
        &mut self,
        places: &[[f64; 2]],
        epsg: u32,
        tol: f64,
        hidden: &[String],
        ctl: &Ctl,
    ) -> Result<Vec<usize>, String> {
        let to = Crs::epsg(epsg).ok();
        let back = Re::new(to.as_ref(), self.crs.as_ref())?;
        let areas: Vec<[f64; 4]> = places
            .iter()
            .map(|p| back.bbox([p[0] - tol, p[1] - tol, p[0] + tol, p[1] + tol]))
            .collect();
        self.boxes(ctl)?;
        let hit = |b: [f64; 4]| areas.iter().any(|a| overlaps(&b, a));
        let boxes = self.boxes.as_deref().unwrap_or_default();
        let mut out: Vec<usize> = (0..boxes.len())
            .filter(|&n| {
                hit(boxes[n].map(f64::from))
                    && !self.deleted.contains(&n)
                    && !self.changed.contains_key(&n)
            })
            .collect();
        out.extend(
            self.overlay_geoms()
                .filter(|(_, g)| g.bbox().is_some_and(hit))
                .map(|(n, _)| n),
        );
        let off: Vec<bool> = self
            .classes
            .iter()
            .map(|c| hidden.contains(&c.name))
            .collect();
        out.retain(|&n| !off[self.class_of(n)]);
        Ok(out)
    }

    /// Geometrie obiektów zmienionych i nowych.
    fn overlay_geoms(&self) -> impl Iterator<Item = (usize, &Geom)> {
        let changed = self.changed.iter().map(|(n, r)| (*n, r));
        let added = self.added.iter().enumerate();
        changed
            .chain(added.map(|(k, a)| (self.total + k, &a.row)))
            .filter(|(n, _)| !self.deleted.contains(n))
            .filter_map(|(n, r)| r.geom.as_ref().map(|g| (n, g)))
    }

    /// Wycinek mapy bez filtra i stylu, od razu w bajtach.
    pub fn window(&mut self, epsg: u32, w: Window, ctl: &Ctl) -> Result<Vec<u8>, String> {
        self.window_with(epsg, w, ctl, &|_| false, &mut |_, _, _| {})
            .map(Drawn::finish)
    }

    /// Wycinek mapy. Obiekty mniejsze niż dwa piksele rysowane są jako ich prostokąty, najwyżej jeden na
    /// komórkę obrazu, więc koszt zależy od rozmiaru ekranu, a nie od liczby obiektów.
    ///
    /// `hidden` pomija obiekty odfiltrowane, a `seen` dostaje narysowane: numer, klasę i wiersz
    /// (`None` dla uproszczonych), w kolejności w buforze. To, co zwróci, trafia do opisu wycinka.
    pub fn window_with(
        &mut self,
        epsg: u32,
        w: Window,
        ctl: &Ctl,
        hidden: &dyn Fn(usize) -> bool,
        seen: &mut dyn FnMut(usize, usize, Option<&Row>),
    ) -> Result<Drawn, String> {
        let re = self.re(epsg)?;
        let back = {
            let to = Crs::epsg(epsg).ok();
            Re::new(to.as_ref(), self.crs.as_ref())?
        };
        let area = back.bbox(w.bbox);
        // Rozmiar piksela w jednostkach pliku.
        let res = w.res * ((area[2] - area[0]) / (w.bbox[2] - w.bbox[0]).max(1e-9)).abs();
        self.boxes(ctl)?;
        let boxes = self.boxes.as_deref().unwrap_or_default();
        let mut hits: Vec<(usize, [f64; 4])> = Vec::new();
        for (n, b) in boxes.iter().enumerate() {
            let b = b.map(f64::from);
            // Porównanie z NaN (brak geometrii) jest fałszywe.
            if overlaps(&b, &area)
                && !self.deleted.contains(&n)
                && !self.changed.contains_key(&n)
                && !hidden(n)
            {
                hits.push((n, b));
            }
        }
        for (n, g) in self.overlay_geoms() {
            if let Some(b) = g.bbox().filter(|b| overlaps(b, &area) && !hidden(n)) {
                hits.push((n, b));
            }
        }
        let matched = hits.len();
        let mut small: Vec<(usize, [f64; 4])> = Vec::new();
        let mut hidden = 0usize;
        if hits.len() > MAX_DETAIL {
            let size = |b: &[f64; 4]| (b[2] - b[0]).max(b[3] - b[1]);
            let mut big: Vec<(usize, [f64; 4])> = Vec::new();
            for h in hits {
                if size(&h.1) >= 2.0 * res {
                    big.push(h);
                } else {
                    small.push(h);
                }
            }
            // Za dużo widocznych obiektów: największe w całości, reszta jako prostokąty.
            if big.len() > MAX_DETAIL {
                big.select_nth_unstable_by(MAX_DETAIL, |a, b| size(&b.1).total_cmp(&size(&a.1)));
                small.extend(big.drain(MAX_DETAIL..));
            }
            big.sort_unstable_by_key(|h| h.0);
            hits = big;
            let before = small.len();
            // Jeden na komórkę obrazu. Gdy to wciąż za dużo, komórki rosną: rysunek jest rzadszy, ale
            // równomierny na całej mapie.
            let mut cell = 1.5 * res;
            loop {
                let mut seen = std::collections::HashSet::new();
                let at = |v: f64, o: f64| ((v - o) / cell) as i32;
                let kept: Vec<_> = small
                    .iter()
                    .filter(|(_, b)| {
                        seen.insert((
                            at((b[0] + b[2]) / 2.0, area[0]),
                            at((b[1] + b[3]) / 2.0, area[1]),
                        ))
                    })
                    .copied()
                    .collect();
                if kept.len() <= MAX_SMALL {
                    small = kept;
                    break;
                }
                cell *= 1.4;
            }
            hidden = before - small.len();
        }
        let mut buf = Buffer::default();
        let mut nums: Vec<u32> = Vec::with_capacity(hits.len() + small.len());
        let mut lists = Lists::default();
        let total = hits.len();
        for (k, (n, _)) in hits.into_iter().enumerate() {
            ctl.tick(k, total, "Rysowanie")?;
            // Wierzchołki gęstsze niż pół piksela nie zmieniają rysunku, a przy widoku całego kraju to prawie wszystkie.
            let mut r = self.sketch(n, 0.5 * res)?;
            let ok = r.geom.as_mut().is_none_or(|g| re.apply(g));
            buf.push(r.geom.as_ref().filter(|_| ok));
            nums.push(n as u32);
            let c = self.class_of(n);
            seen(n, c, Some(&r));
            lists.push(c, self.id(n), r.geom.as_ref(), self.describe(c, &r));
        }
        for (n, b) in &small {
            let corner = |x: f64, y: f64| re.point(x, y).map(|(x, y)| [x, y, f64::NAN]);
            let g = if b[2] - b[0] <= 0.5 * res && b[3] - b[1] <= 0.5 * res {
                corner((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0).map(Part::Point)
            } else {
                [(0, 1), (2, 1), (2, 3), (0, 3), (0, 1)]
                    .into_iter()
                    .map(|(i, j)| corner(b[i], b[j]))
                    .collect::<Option<Vec<P>>>()
                    .map(|r| Part::Polygon(vec![r]))
            }
            .map(Geom::single);
            buf.push(g.as_ref());
            nums.push(*n as u32);
            let blank = Described {
                label: String::new(),
                variant: 0,
                code: String::new(),
            };
            seen(*n, self.class_of(*n), None);
            lists.push(self.class_of(*n), String::new(), None, blank);
        }
        let mut info = json!({
            "matched": matched,
            "detail": total,
            "simplified": small.len() + hidden,
        });
        lists.write(&mut info);
        Ok(Drawn { buf, nums, info })
    }

    fn class_index(&self, class: &str) -> Result<usize, String> {
        self.classes
            .iter()
            .position(|c| c.name == class)
            .ok_or_else(|| format!("nie ma klasy {class}"))
    }

    pub fn fields_json(&self, class: &str) -> Result<String, String> {
        let c = &self.classes[self.class_index(class)?];
        Ok(json!({
            "keys": c.fields.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(),
            "kinds": c.fields.iter().map(|f| f.kind.code()).collect::<Vec<_>>(),
            "editable": c.fields.iter().map(|f| f.kind != crate::model::Kind::Blob).collect::<Vec<_>>(),
        })
        .to_string())
    }

    /// Numery obiektów klasy pasujących do szukania, w kolejności sortowania. `sort` to nazwa pola.
    pub fn rows(
        &self,
        class: &str,
        search: &str,
        sort: Option<&str>,
        desc: bool,
        ctl: &Ctl,
    ) -> Result<Vec<u32>, String> {
        let ci = self.class_index(class)?;
        let c = &self.classes[ci];
        let q = Query {
            search: search.trim().to_lowercase(),
            sort: sort.and_then(|s| c.fields.iter().position(|f| f.name == s)),
            desc,
        };
        let start = self.starts[ci];
        let mut out: Vec<u32> = if q.search.is_empty() && q.sort.is_none() {
            (0..c.source.len()).map(|i| (start + i) as u32).collect()
        } else {
            let mut v = c.source.query(&q, ctl)?;
            v.iter_mut().for_each(|i| *i += start as u32);
            v
        };
        out.retain(|n| {
            !self.deleted.contains(&(*n as usize)) && !self.changed.contains_key(&(*n as usize))
        });
        // Zmienione i nowe obiekty źródło zna w starej postaci albo wcale: wstawiane osobno.
        let mut extra: Vec<(usize, &Row)> = self
            .changed
            .iter()
            .map(|(n, r)| (*n, r))
            .chain(
                self.added
                    .iter()
                    .enumerate()
                    .map(|(k, a)| (self.total + k, &a.row)),
            )
            .filter(|(n, r)| {
                self.class_of(*n) == ci
                    && !self.deleted.contains(n)
                    && matches(&r.values, &q.search)
            })
            .collect();
        extra.sort_by_key(|(n, _)| *n);
        for (n, r) in extra {
            let mut failed = None;
            let at = match q.sort {
                None => out.partition_point(|&m| (m as usize) < n),
                Some(k) => out.partition_point(|&m| match self.row(m as usize) {
                    Ok(o) => order(&o.values[k], &r.values[k], desc)
                        .then((m as usize).cmp(&n))
                        .is_lt(),
                    Err(e) => {
                        failed = Some(e);
                        false
                    }
                }),
            };
            if let Some(e) = failed {
                return Err(e);
            }
            out.insert(at, n as u32);
        }
        Ok(out)
    }

    /// Wiersze tabeli: `[numer, etykieta, identyfikator, rodzaj geometrii, [wartości]]`.
    pub fn cells_json(&self, list: &[usize]) -> Result<String, String> {
        let rows: Vec<Json> = list
            .iter()
            .filter(|&&n| self.check(n).is_ok())
            .map(|&n| {
                let r = self.row(n)?;
                let values: Vec<String> = r.values.iter().map(Value::show).collect();
                Ok(json!([
                    n,
                    self.describe(self.class_of(n), &r).label,
                    self.id(n),
                    r.geom.as_ref().map_or(0, Geom::code),
                    values
                ]))
            })
            .collect::<Result<_, String>>()?;
        Ok(Json::Array(rows).to_string())
    }

    pub fn properties_json(&self, n: usize) -> Result<String, String> {
        let r = self.row(n)?;
        let list: Vec<Json> = self.classes[self.class_of(n)]
            .fields
            .iter()
            .zip(&r.values)
            .map(|(f, v)| json!([f.name, v.show(), f.kind != crate::model::Kind::Blob]))
            .collect();
        Ok(Json::Array(list).to_string())
    }

    /// Zapisuje nową postać obiektu; powrót do postaci ze źródła usuwa go ze zmian.
    fn put(&mut self, n: usize, row: Row) -> Result<(), String> {
        if let Some(k) = n.checked_sub(self.total) {
            self.added[k].row = row;
        } else if self.original(n)? == row {
            self.changed.remove(&n);
        } else {
            self.changed.insert(n, row);
        }
        Ok(())
    }

    /// Zmienia atrybut; zwraca nową etykietę.
    pub fn set(&mut self, n: usize, key: &str, text: &str) -> Result<String, String> {
        let mut row = self.row(n)?;
        let c = self.class_of(n);
        let k = self.classes[c]
            .fields
            .iter()
            .position(|f| f.name == key)
            .ok_or_else(|| format!("obiekt nie ma atrybutu {key}"))?;
        let mut v = parse_value(text, &self.classes[c].fields[k])?;
        // Ten sam zapis co w źródle (np. po cofnięciu) przywraca dokładnie wartość źródła.
        if n < self.total {
            let old = &self.original(n)?.values[k];
            if old.show() == text {
                v = old.clone();
            }
        }
        row.values[k] = v;
        let label = self.describe(c, &row).label;
        self.put(n, row)?;
        Ok(label)
    }

    /// Geometria jako GeoJSON w układzie `epsg`.
    pub fn geometry(&self, n: usize, epsg: u32, z: bool) -> Result<String, String> {
        let mut g = self.row(n)?.geom.ok_or("obiekt nie ma geometrii")?;
        if !self.re(epsg)?.apply(&mut g) {
            return Err("obiektu nie da się przeliczyć do układu projektu".into());
        }
        Ok(geojson(&g, z).to_string())
    }

    /// Nowa geometria (GeoJSON w układzie `epsg`). Wierzchołki, których nie ruszono, zachowują dokładne
    /// współrzędne i wysokości z pliku; wysokość podana w GeoJSON ma pierwszeństwo. Zwraca uwagę dla użytkownika albo pusty tekst.
    pub fn set_geometry(&mut self, n: usize, text: &str, epsg: u32) -> Result<String, String> {
        let mut row = self.row(n)?;
        let json: Json = serde_json::from_str(text).map_err(|e| format!("błędny GeoJSON: {e}"))?;
        let parts = from_geojson(&json)
            .filter(|p| !p.is_empty())
            .ok_or("niepoprawna geometria (za mało wierzchołków?)")?;
        let mut new = Geom {
            multi: parts.len() > 1,
            parts,
        };
        let to = (epsg != 0)
            .then(|| Crs::epsg(epsg))
            .transpose()
            .map_err(|e| e.to_string())?;
        let geographic = to.as_ref().is_some_and(Crs::is_geographic);
        let step = if geographic { 1e-9 } else { 1e-4 };
        let key = |p: &P| ((p[0] / step).round() as i64, (p[1] / step).round() as i64);
        let mut old_at: HashMap<(i64, i64), P> = HashMap::new();
        let mut has_z = false;
        if let Some(old) = &row.geom {
            has_z = old.has_z();
            new.multi |= old.multi;
            let mut shown = old.clone();
            self.re(epsg)?.apply(&mut shown);
            let mut source = Vec::new();
            old.each(&mut |p| source.push(*p));
            let mut it = source.into_iter();
            shown.each(&mut |p| {
                if let Some(s) = it.next() {
                    old_at.insert(key(p), s);
                }
            });
        }
        let kept = |p: &P| {
            let (x, y) = key(p);
            (-1..=1)
                .flat_map(|i| (-1..=1).map(move |j| (x + i, y + j)))
                .find_map(|k| old_at.get(&k).copied())
        };
        let mut exact: Vec<Option<P>> = Vec::new();
        new.each(&mut |p| exact.push(kept(p)));
        let back = Re::new(to.as_ref(), self.crs.as_ref())?;
        if !back.apply(&mut new) {
            return Err("nowego położenia nie da się przeliczyć do układu pliku".into());
        }
        let mut it = exact.into_iter();
        let mut last_z = f64::NAN;
        let mut guessed = 0;
        new.each_mut(&mut |p| match it.next().flatten() {
            Some(s) => {
                let given = p[2];
                *p = s;
                if given.is_finite() {
                    p[2] = given;
                }
                last_z = p[2];
            }
            None if p[2].is_finite() => last_z = p[2],
            None if has_z => {
                p[2] = last_z;
                guessed += 1;
            }
            None => {}
        });
        if guessed > 0 {
            // Początek geometrii mógł nie mieć poprzednika z wysokością.
            let mut first = f64::NAN;
            new.each(&mut |p| {
                if first.is_nan() {
                    first = p[2];
                }
            });
            let first = if first.is_nan() { 0.0 } else { first };
            new.each_mut(&mut |p| {
                if p[2].is_nan() {
                    p[2] = first;
                }
            });
        }
        row.geom = Some(new);
        self.put(n, row)?;
        Ok(if guessed > 0 {
            format!("Zmienione wierzchołki ({guessed}) dostały wysokość sąsiedniego wierzchołka.")
        } else {
            String::new()
        })
    }

    pub fn delete(&mut self, n: usize) -> Result<(), String> {
        self.check(n)?;
        self.deleted.insert(n);
        Ok(())
    }

    pub fn restore(&mut self, n: usize) -> Result<(), String> {
        if self.deleted.remove(&n) {
            Ok(())
        } else {
            Err("obiekt nie jest usunięty".into())
        }
    }

    /// Nowy obiekt klasy z geometrią (GeoJSON w układzie `epsg`) i pustymi atrybutami; zwraca jego numer.
    pub fn add(&mut self, class: &str, text: &str, epsg: u32) -> Result<usize, String> {
        let c = self.class_index(class)?;
        self.added.push(Added {
            class: c,
            row: Row {
                geom: None,
                values: vec![Value::Null; self.classes[c].fields.len()],
            },
        });
        let n = self.len() - 1;
        if let Err(e) = self.set_geometry(n, text, epsg) {
            self.added.pop();
            return Err(e);
        }
        Ok(n)
    }

    /// Powiela obiekt; zwraca numer kopii.
    pub fn copy(&mut self, n: usize) -> Result<usize, String> {
        let row = self.row(n)?;
        self.added.push(Added {
            class: self.class_of(n),
            row,
        });
        Ok(self.len() - 1)
    }

    /// Obiekty w modelu formatów tekstowych (układ `epsg`), etykiety i numery. Ostatni wynik to liczba
    /// części geometrii mieszanych, których ten model nie mieści.
    pub fn features(&self, epsg: u32, hidden: &[String]) -> Result<Features, String> {
        let re = self.re(epsg)?;
        let mut out = Features::default();
        self.each(true, &mut |n, c, r| {
            let class = &self.classes[c];
            if hidden.contains(&class.name) {
                return Ok(());
            }
            let mut g = r.geom.clone();
            if !g.as_mut().is_none_or(|g| re.apply(g)) {
                g = None;
                out.unprojected += 1;
            }
            let (geom, lost) = g.map_or((None, 0), |g| g.flat());
            out.lost_parts += lost;
            out.list.push(flat::Feature {
                class: class.name.clone(),
                geom,
                attrs: class
                    .fields
                    .iter()
                    .zip(&r.values)
                    .map(|(f, v)| (f.name.clone(), v.show()))
                    .collect(),
            });
            out.labels.push(self.describe(c, r).label);
            out.index.push(n);
            Ok(())
        })?;
        Ok(out)
    }

    /// Obiekty w układzie `epsg` z typami pól, klasa po klasie (do zapisu przez terrio).
    pub(crate) fn typed(&self, epsg: u32, hidden: &[String]) -> Result<(ByClass, usize), String> {
        let re = self.re(epsg)?;
        let mut out: ByClass = (0..self.classes.len()).map(|c| (c, Vec::new())).collect();
        let mut failed = 0;
        self.each(true, &mut |_, c, r| {
            if hidden.contains(&self.classes[c].name) {
                return Ok(());
            }
            let mut r = r.clone();
            if !r.geom.as_mut().is_none_or(|g| re.apply(g)) {
                r.geom = None;
                failed += 1;
            }
            out[c].1.push(r);
            Ok(())
        })?;
        out.retain(|(_, v)| !v.is_empty());
        Ok((out, failed))
    }

    /// Zapisuje zmiany w pliku źródłowym. Po zapisie numery obiektów są nowe.
    pub fn save(&mut self, ctl: &Ctl) -> Result<(), String> {
        if !self.classes.iter().all(|c| c.source.can_save()) {
            return Err("Tego formatu nie da się zmienić w miejscu. Użyj „Zapisz jako”.".into());
        }
        for (c, start) in (0..self.classes.len()).zip(self.starts.clone()) {
            let end = start + self.classes[c].source.len();
            let mut changed: Vec<(usize, &Row)> = self
                .changed
                .iter()
                .filter(|(n, _)| (start..end).contains(*n) && !self.deleted.contains(n))
                .map(|(n, r)| (n - start, r))
                .collect();
            changed.sort_by_key(|(n, _)| *n);
            let changes = Changes {
                changed,
                deleted: self.deleted.range(start..end).map(|n| n - start).collect(),
                added: self
                    .added
                    .iter()
                    .enumerate()
                    .filter(|(k, a)| a.class == c && !self.deleted.contains(&(self.total + k)))
                    .map(|(_, a)| &a.row)
                    .collect(),
            };
            self.classes[c].source.save(&changes, ctl)?;
        }
        self.changed.clear();
        self.deleted.clear();
        self.added.clear();
        self.new_fields.clear();
        self.boxes = None;
        self.total = 0;
        self.starts.clear();
        for c in &self.classes {
            self.starts.push(self.total);
            self.total += c.source.len();
        }
        Ok(())
    }
}

/// Narysowany wycinek; `info` można uzupełnić przed złożeniem w bajty.
pub struct Drawn {
    buf: Buffer,
    nums: Vec<u32>,
    pub info: Json,
}

impl Drawn {
    pub fn finish(self) -> Vec<u8> {
        self.buf.finish(Some((&self.nums, self.info.to_string())))
    }
}

#[derive(Default)]
pub struct Features {
    pub list: Vec<flat::Feature>,
    pub labels: Vec<String>,
    pub index: Vec<usize>,
    pub lost_parts: usize,
    pub unprojected: usize,
}

/// Listy opisujące obiekty (kolumnami, jak w indeksie GML).
#[derive(Default)]
struct Lists {
    cls: Vec<usize>,
    label: Vec<String>,
    id: Vec<String>,
    geom: Vec<u8>,
    variant: Vec<u8>,
    codes: Vec<String>,
    code: Vec<usize>,
}

impl Lists {
    fn fill(&mut self, n: usize) {
        self.cls.resize(n, 0);
        self.label.resize(n, String::new());
        self.id.resize(n, String::new());
        self.geom.resize(n, 0);
        self.variant.resize(n, 0);
        self.code.resize(n, 0);
        self.codes.push(String::new());
    }

    fn code_of(&mut self, code: String) -> usize {
        self.codes
            .iter()
            .position(|c| *c == code)
            .unwrap_or_else(|| {
                self.codes.push(code);
                self.codes.len() - 1
            })
    }

    fn set(&mut self, i: usize, cls: usize, id: String, g: Option<&Geom>, d: Described) {
        self.cls[i] = cls;
        self.label[i] = d.label;
        self.id[i] = id;
        self.geom[i] = g.map_or(0, Geom::code);
        self.variant[i] = d.variant;
        self.code[i] = self.code_of(d.code);
    }

    fn push(&mut self, cls: usize, id: String, g: Option<&Geom>, d: Described) {
        self.cls.push(cls);
        self.label.push(d.label);
        self.id.push(id);
        self.geom.push(g.map_or(0, Geom::code));
        self.variant.push(d.variant);
        let c = self.code_of(d.code);
        self.code.push(c);
    }

    fn write(self, out: &mut Json) {
        out["cls"] = json!(self.cls);
        out["label"] = json!(self.label);
        out["id"] = json!(self.id);
        out["geom"] = json!(self.geom);
        out["variant"] = json!(self.variant);
        out["codes"] = json!(self.codes);
        out["code"] = json!(self.code);
    }
}
