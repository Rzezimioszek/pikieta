//! Wygląd warstwy: filtr, przydział obiektów do klas stylu i etykiety z wyrażeń, a także to, z czego styl
//! się układa (unikalne wartości, przedziały) i kalkulator pól. Działa tak samo dla GML i pozostałych formatów.
//!
//! Interfejs dostaje dla każdego obiektu numer klasy stylu; kolory i grubości zna tylko on.

use std::collections::HashMap;

use pikieta_expr::{azimuth, Expr, Item, Special, Val};
use serde_json::{json, Value};

/// Obiekt niewidoczny: odrzucił go filtr.
pub(crate) const HIDDEN: u16 = u16::MAX;
/// Obiekt bez klasy: rysowany stylem „pozostałe”.
pub(crate) const OTHER: u16 = u16::MAX - 1;

/// Wielkości geometrii w układzie mapy.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Measure {
    pub area: Option<f64>,
    pub length: Option<f64>,
    pub perimeter: Option<f64>,
    /// Azymut w stopniach.
    pub azimuth: Option<f64>,
    pub at: Option<[f64; 2]>,
}

/// Obiekt podczas przeglądania klasy.
pub(crate) struct Rec<'a> {
    pub n: usize,
    /// Wartość kolumny o numerze z [`Rows::columns`].
    pub value: &'a dyn Fn(usize) -> Val,
    pub measure: Measure,
}

/// Dokument przeglądany klasami.
pub(crate) trait Rows {
    /// Liczba numerów obiektów, także usuniętych.
    fn count(&self) -> usize;
    /// Stały identyfikator obiektu.
    fn id(&self, n: usize) -> String;
    fn columns(&mut self, class: &str) -> Result<Vec<String>, String>;
    /// `measure`: układ, w którym liczyć geometrię; `only`: rosnące numery obiektów.
    fn each(
        &mut self,
        class: &str,
        measure: Option<u32>,
        only: Option<&[usize]>,
        f: &mut dyn FnMut(&Rec) -> Result<(), String>,
    ) -> Result<(), String>;
}

/// Ten sam zapis wywołań co dla obiektów z dołączonymi polami.
#[cfg(not(feature = "tables"))]
impl Rows for &mut (dyn Rows + '_) {
    fn count(&self) -> usize {
        (**self).count()
    }
    fn id(&self, n: usize) -> String {
        (**self).id(n)
    }
    fn columns(&mut self, class: &str) -> Result<Vec<String>, String> {
        (**self).columns(class)
    }
    fn each(
        &mut self,
        class: &str,
        measure: Option<u32>,
        only: Option<&[usize]>,
        f: &mut dyn FnMut(&Rec) -> Result<(), String>,
    ) -> Result<(), String> {
        (**self).each(class, measure, only, f)
    }
}

struct Bound<'a> {
    rec: &'a Rec<'a>,
    cols: &'a [Option<usize>],
}
impl Item for Bound<'_> {
    fn field(&self, k: usize) -> Val {
        self.cols[k].map_or(Val::Null, |c| (self.rec.value)(c))
    }
    fn special(&self, s: Special) -> Val {
        let m = &self.rec.measure;
        let v = match s {
            Special::Id => Some(self.rec.n as f64 + 1.0),
            Special::Area => m.area,
            Special::Length => m.length,
            Special::Perimeter => m.perimeter,
            Special::Azimuth => m.azimuth,
            Special::X => m.at.map(|p| p[0]),
            Special::Y => m.at.map(|p| p[1]),
        };
        v.filter(|v| v.is_finite()).map_or(Val::Null, Val::Num)
    }
}

/// Wyrażenie z numerami kolumn danej klasy.
pub(crate) struct Ready {
    expr: Expr,
    cols: Vec<Option<usize>>,
}
impl Ready {
    pub(crate) fn new(text: &str, columns: &[String]) -> Result<Self, String> {
        let expr = Expr::parse(text)?;
        let cols = expr
            .fields
            .iter()
            .map(|f| {
                columns.iter().position(|c| c == f).or_else(|| {
                    // Wielkość liter jak w SQL: dokładna nazwa ma pierwszeństwo.
                    columns.iter().position(|c| c.eq_ignore_ascii_case(f))
                })
            })
            .collect();
        Ok(Ready { expr, cols })
    }
    fn eval(&self, rec: &Rec) -> Val {
        self.expr.eval(&Bound {
            rec,
            cols: &self.cols,
        })
    }
    fn missing(&self) -> Vec<&str> {
        let both = self.expr.fields.iter().zip(&self.cols);
        both.filter(|(_, c)| c.is_none())
            .map(|(f, _)| f.as_str())
            .collect()
    }
}

enum By {
    One,
    Values(Ready, HashMap<String, u16>),
    Ranges(Ready, Vec<f64>),
    Rules(Vec<Ready>),
}

/// Wygląd jednej klasy obiektów.
struct ClassLook {
    class: String,
    filter: Option<Ready>,
    by: By,
    label: Option<Ready>,
    /// Wyrażenia właściwości symbolu (wielkość, obrót, kolor, grubość) w kolejności z interfejsu.
    vars: Vec<Option<Ready>>,
    geometry: bool,
}

impl ClassLook {
    fn read(class: &str, v: &Value, columns: &[String]) -> Result<Self, String> {
        let make = |t: &str| Ready::new(t, columns);
        let opt = |k: &str, what: &str| match v[k].as_str().map(str::trim) {
            None | Some("") => Ok(None),
            Some(t) => make(t).map(Some).map_err(|e| format!("{what}: {e}")),
        };
        let by = &v["by"];
        let expr =
            || make(by["expr"].as_str().unwrap_or("")).map_err(|e| format!("Wyrażenie stylu: {e}"));
        let list = |k: &str| by[k].as_array().into_iter().flatten();
        let by = match by["kind"].as_str() {
            Some("values") => {
                let mut m = HashMap::new();
                for (i, x) in list("values").enumerate().take(usize::from(OTHER)) {
                    m.entry(x.as_str().unwrap_or("").to_string())
                        .or_insert(i as u16);
                }
                By::Values(expr()?, m)
            }
            Some("ranges") => {
                By::Ranges(expr()?, list("breaks").filter_map(Value::as_f64).collect())
            }
            Some("rules") => By::Rules(
                list("rules")
                    .take(usize::from(OTHER))
                    .enumerate()
                    .map(|(i, r)| match r.as_str().map(str::trim) {
                        None | Some("") => make("true"),
                        Some(t) => make(t).map_err(|e| format!("Reguła {}: {e}", i + 1)),
                    })
                    .collect::<Result<_, _>>()?,
            ),
            _ => By::One,
        };
        let filter = opt("filter", "Filtr")?;
        let label = opt("label", "Etykieta")?;
        let vars: Vec<Option<Ready>> = v["vars"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|t| match t.as_str().map(str::trim) {
                None | Some("") => Ok(None),
                Some(t) => make(t)
                    .map(Some)
                    .map_err(|e| format!("Właściwość z danych: {e}")),
            })
            .collect::<Result<_, _>>()?;
        let mut all: Vec<&Ready> = filter.iter().chain(&label).collect();
        all.extend(vars.iter().flatten());
        match &by {
            By::One => {}
            By::Values(e, _) | By::Ranges(e, _) => all.push(e),
            By::Rules(r) => all.extend(r),
        }
        let geometry = all.iter().any(|r| r.expr.uses_geometry());
        Ok(ClassLook {
            class: class.into(),
            filter,
            by,
            label,
            vars,
            geometry,
        })
    }

    fn style(&self, rec: &Rec) -> u16 {
        if let Some(f) = &self.filter {
            if f.eval(rec).truth() != Some(true) {
                return HIDDEN;
            }
        }
        match &self.by {
            By::One => 0,
            By::Values(e, m) => m.get(&e.eval(rec).show()).copied().unwrap_or(OTHER),
            By::Ranges(e, b) => match e.eval(rec).num() {
                // Przedziały domknięte z prawej, pierwszy także z lewej: jak w QGIS.
                Some(v) if b.len() > 1 && v >= b[0] && v <= b[b.len() - 1] => {
                    b[1..].partition_point(|x| *x < v).min(b.len() - 2) as u16
                }
                _ => OTHER,
            },
            By::Rules(r) => r
                .iter()
                .position(|e| e.eval(rec).truth() == Some(true))
                .map_or(OTHER, |i| i as u16),
        }
    }

    fn label(&self, rec: &Rec) -> Option<String> {
        self.label.as_ref().map(|l| l.eval(rec).show())
    }
}

/// Wygląd dokumentu z przydziałem policzonym dla wszystkich obiektów.
#[derive(Default)]
pub(crate) struct Look {
    classes: Vec<ClassLook>,
    epsg: u32,
    /// Klasa stylu obiektu; obiekty klas bez własnego wyglądu mają 0.
    pub(crate) style: Vec<u16>,
}

impl Look {
    /// `looks`: nazwa klasy obiektów → `{filter, by, label}`.
    pub(crate) fn new(d: &mut dyn Rows, looks: &Value, epsg: u32) -> Result<Self, String> {
        let mut classes = Vec::new();
        for (class, v) in looks.as_object().into_iter().flatten() {
            let columns = d.columns(class)?;
            classes.push(ClassLook::read(class, v, &columns)?);
        }
        let mut look = Look {
            classes,
            epsg,
            style: Vec::new(),
        };
        look.refresh(d, None)?;
        Ok(look)
    }

    pub(crate) fn hides(&self, n: usize) -> bool {
        self.style.get(n) == Some(&HIDDEN)
    }

    /// Przelicza przydział wszystkich albo podanych obiektów.
    pub(crate) fn refresh(
        &mut self,
        d: &mut dyn Rows,
        only: Option<&[usize]>,
    ) -> Result<(), String> {
        self.style.resize(d.count(), 0);
        for c in &self.classes {
            if only.is_none() && c.filter.is_none() && matches!(c.by, By::One) {
                continue;
            }
            let style = &mut self.style;
            d.each(&c.class, c.geometry.then_some(self.epsg), only, &mut |r| {
                style[r.n] = c.style(r);
                Ok(())
            })?;
        }
        Ok(())
    }

    /// Etykiety: numer obiektu i tekst, tylko dla klas z własną etykietą.
    pub(crate) fn labels(
        &self,
        d: &mut dyn Rows,
        only: Option<&[usize]>,
    ) -> Result<Vec<(usize, String)>, String> {
        let mut out = Vec::new();
        for c in self.classes.iter().filter(|c| c.label.is_some()) {
            d.each(&c.class, c.geometry.then_some(self.epsg), only, &mut |r| {
                if let Some(t) = c.label(r) {
                    out.push((r.n, t));
                }
                Ok(())
            })?;
        }
        Ok(out)
    }
}

impl Look {
    /// Właściwości symbolu z danych: numer obiektu i wartości (liczba, tekst albo `null`).
    pub(crate) fn vars(
        &self,
        d: &mut dyn Rows,
        only: Option<&[usize]>,
    ) -> Result<Vec<(usize, Value)>, String> {
        let mut out = Vec::new();
        for c in self
            .classes
            .iter()
            .filter(|c| c.vars.iter().any(Option::is_some))
        {
            d.each(&c.class, c.geometry.then_some(self.epsg), only, &mut |r| {
                if self.hides(r.n) {
                    return Ok(());
                }
                let list = c.vars.iter().map(|e| match e.as_ref().map(|e| e.eval(r)) {
                    None | Some(Val::Null) => Value::Null,
                    Some(v) => v.num().map_or_else(|| json!(v.show()), |x| json!(x)),
                });
                out.push((r.n, Value::Array(list.collect())));
                Ok(())
            })?;
        }
        Ok(out)
    }
}

/// Sprawdza wyrażenie: brakujące pola i wynik dla pierwszego obiektu.
pub(crate) fn check(d: &mut dyn Rows, class: &str, text: &str, epsg: u32) -> Result<Value, String> {
    let columns = d.columns(class)?;
    let e = Ready::new(text, &columns)?;
    let mut sample = None;
    // Przerwanie po pierwszym obiekcie: przeglądanie nie ma innego sposobu zakończenia.
    const DONE: &str = "\0";
    let m = e.expr.uses_geometry().then_some(epsg);
    match d.each(class, m, None, &mut |r| {
        sample = Some(e.eval(r).show());
        Err(DONE.into())
    }) {
        Err(m) if m != DONE => return Err(m),
        _ => {}
    }
    Ok(json!({ "missing": e.missing(), "sample": sample }))
}

/// Najwięcej wartości na liście kategorii.
const MAX_VALUES: usize = 1000;

/// Numery obiektów, dla których warunek jest prawdą; bez odrzuconych przez filtr warstwy.
pub(crate) fn matching(
    d: &mut dyn Rows,
    class: &str,
    text: &str,
    epsg: u32,
    look: Option<&Look>,
) -> Result<Vec<u32>, String> {
    let e = Ready::new(text, &d.columns(class)?)?;
    if let [f, ..] = e.missing().as_slice() {
        return Err(format!("Warstwa nie ma pola {f}."));
    }
    let m = e.expr.uses_geometry().then_some(epsg);
    let mut out = Vec::new();
    d.each(class, m, None, &mut |r| {
        if !look.is_some_and(|l| l.hides(r.n)) && e.eval(r).truth() == Some(true) {
            out.push(r.n as u32);
        }
        Ok(())
    })?;
    Ok(out)
}

/// Unikalne wartości wyrażenia i ile razy występują.
pub(crate) fn distinct(
    d: &mut dyn Rows,
    class: &str,
    text: &str,
    epsg: u32,
    sum: Option<&str>,
) -> Result<Value, String> {
    let columns = d.columns(class)?;
    let e = Ready::new(text, &columns)?;
    if let Some(what) = sum {
        return totals(d, class, &e, &Ready::new(what, &columns)?, epsg);
    }
    let mut seen: HashMap<String, usize> = HashMap::new();
    let m = e.expr.uses_geometry().then_some(epsg);
    d.each(class, m, None, &mut |r| {
        *seen.entry(e.eval(r).show()).or_default() += 1;
        Ok(())
    })?;
    let total = seen.len();
    let mut list: Vec<(String, usize)> = seen.into_iter().collect();
    if total > MAX_VALUES {
        list.sort_by_key(|x| std::cmp::Reverse(x.1));
        list.truncate(MAX_VALUES);
    }
    list.sort_by(|a, b| {
        (a.0.is_empty().cmp(&b.0.is_empty()))
            .then_with(|| pikieta_formats::compare_text(&a.0, &b.0))
    });
    Ok(json!({ "values": list, "total": total }))
}

/// Suma wyrażenia `what` dla każdej wartości `by`: `[wartość, liczba obiektów, suma]`, od największej sumy.
fn totals(
    d: &mut dyn Rows,
    class: &str,
    by: &Ready,
    what: &Ready,
    epsg: u32,
) -> Result<Value, String> {
    let mut seen: HashMap<String, (usize, f64)> = HashMap::new();
    let m = (by.expr.uses_geometry() || what.expr.uses_geometry()).then_some(epsg);
    d.each(class, m, None, &mut |r| {
        let v = what.eval(r).num().filter(|v| v.is_finite()).unwrap_or(0.0);
        let s = seen.entry(by.eval(r).show()).or_default();
        s.0 += 1;
        s.1 += v;
        Ok(())
    })?;
    let total = seen.len();
    let mut list: Vec<(String, usize, f64)> =
        seen.into_iter().map(|(k, (n, s))| (k, n, s)).collect();
    list.sort_by(|a, b| b.2.total_cmp(&a.2).then_with(|| a.0.cmp(&b.0)));
    list.truncate(MAX_VALUES);
    Ok(json!({ "values": list, "total": total }))
}

/// Granice przedziałów dla wartości liczbowych wyrażenia.
pub(crate) fn breaks(
    d: &mut dyn Rows,
    class: &str,
    text: &str,
    epsg: u32,
    method: &str,
    n: usize,
) -> Result<Value, String> {
    let e = Ready::new(text, &d.columns(class)?)?;
    let mut v: Vec<f64> = Vec::new();
    let mut skipped = 0usize;
    let m = e.expr.uses_geometry().then_some(epsg);
    d.each(class, m, None, &mut |r| {
        match e.eval(r).num() {
            Some(x) => v.push(x),
            None => skipped += 1,
        }
        Ok(())
    })?;
    if v.is_empty() {
        return Err("Wyrażenie nie daje żadnej liczby.".into());
    }
    v.sort_unstable_by(f64::total_cmp);
    let n = n.clamp(1, 50);
    let mut b = match method {
        "quantile" => quantiles(&v, n),
        "jenks" => jenks(&v, n),
        "pretty" => pretty(v[0], v[v.len() - 1], n),
        _ => equal(v[0], v[v.len() - 1], n),
    };
    b.dedup();
    if b.len() == 1 {
        b.push(b[0]);
    }
    let mut counts = vec![0usize; b.len() - 1];
    let last = counts.len() - 1;
    for x in &v {
        counts[b[1..].partition_point(|y| y < x).min(last)] += 1;
    }
    Ok(json!({
        "breaks": b, "counts": counts, "min": v[0], "max": v[v.len() - 1],
        "count": v.len(), "skipped": skipped,
    }))
}

fn equal(lo: f64, hi: f64, n: usize) -> Vec<f64> {
    let step = (hi - lo) / n as f64;
    (0..=n)
        .map(|i| if i == n { hi } else { lo + step * i as f64 })
        .collect()
}

fn quantiles(v: &[f64], n: usize) -> Vec<f64> {
    (0..=n)
        .map(|i| {
            let at = (v.len() - 1) as f64 * i as f64 / n as f64;
            let k = at.floor() as usize;
            let next = v[(k + 1).min(v.len() - 1)];
            v[k] + (next - v[k]) * at.fract()
        })
        .collect()
}

/// Okrągłe granice (1, 2 albo 5 razy potęga dziesięciu) obejmujące wszystkie wartości.
fn pretty(lo: f64, hi: f64, n: usize) -> Vec<f64> {
    if hi <= lo {
        return vec![lo, hi];
    }
    let raw = (hi - lo) / n as f64;
    let base = 10f64.powf(raw.log10().floor());
    let step = [1.0, 2.0, 5.0, 10.0]
        .into_iter()
        .map(|k| k * base)
        .min_by(|a, b| (a - raw).abs().total_cmp(&(b - raw).abs()))
        .unwrap_or(raw);
    let (first, last) = ((lo / step).floor() as i64, (hi / step).ceil() as i64);
    let places = (-step.log10().floor()).max(0.0) as i32;
    let k = 10f64.powi(places);
    (first..=last)
        .map(|i| (i as f64 * step * k).round() / k)
        .collect()
}

/// Naturalne przerwy (Fisher–Jenks). Przy wielu wartościach z równomiernej próbki z zachowanymi skrajnymi.
fn jenks(sorted: &[f64], n: usize) -> Vec<f64> {
    const SAMPLE: usize = 1500;
    let mut v: Vec<f64> = if sorted.len() > SAMPLE {
        (0..SAMPLE)
            .map(|i| sorted[i * (sorted.len() - 1) / (SAMPLE - 1)])
            .collect()
    } else {
        sorted.to_vec()
    };
    let mut distinct = v.clone();
    distinct.dedup();
    if distinct.len() <= n {
        distinct.insert(0, distinct[0]);
        return distinct;
    }
    // Wartości względem środka: przy dużych liczbach suma kwadratów nie traci dokładności.
    let mid = v[v.len() / 2];
    v.iter_mut().for_each(|x| *x -= mid);
    let m = v.len();
    let (mut s, mut q) = (vec![0.0; m + 1], vec![0.0; m + 1]);
    for i in 0..m {
        s[i + 1] = s[i] + v[i];
        q[i + 1] = q[i] + v[i] * v[i];
    }
    // Odchylenie wartości [a, b).
    let cost = |a: usize, b: usize| {
        let t = s[b] - s[a];
        (q[b] - q[a]) - t * t / (b - a) as f64
    };
    let mut best: Vec<f64> = (0..=m)
        .map(|b| if b == 0 { 0.0 } else { cost(0, b) })
        .collect();
    let mut from = vec![vec![0usize; m + 1]; n];
    for (k, row) in from.iter_mut().enumerate().skip(1) {
        let mut next = vec![f64::INFINITY; m + 1];
        for b in k + 1..=m {
            for (a, before) in best.iter().enumerate().take(b).skip(k) {
                let c = before + cost(a, b);
                if c < next[b] {
                    next[b] = c;
                    row[b] = a;
                }
            }
        }
        best = next;
    }
    let mut out = vec![v[m - 1] + mid];
    let mut b = m;
    for k in (1..n).rev() {
        b = from[k][b];
        out.push(v[b - 1] + mid);
    }
    out.push(v[0] + mid);
    out.reverse();
    out
}

/// Najwięcej obiektów zmienianych naraz kalkulatorem: każda zmiana trafia do dziennika i cofania.
const MAX_CALC: usize = 200_000;

/// Nowe wartości pola z wyrażenia, bez zapisywania: `[numer, było, będzie, identyfikator]`.
pub(crate) fn calculate(
    d: &mut dyn Rows,
    class: &str,
    key: &str,
    text: &str,
    epsg: u32,
    only: Option<&[usize]>,
    look: Option<&Look>,
) -> Result<Value, String> {
    let columns = d.columns(class)?;
    let e = Ready::new(text, &columns)?;
    if let [f, ..] = e.missing().as_slice() {
        return Err(format!("Warstwa nie ma pola {f}."));
    }
    let k = columns
        .iter()
        .position(|c| c == key)
        .ok_or_else(|| format!("Warstwa nie ma pola {key}."))?;
    let mut out: Vec<(usize, String, String)> = Vec::new();
    let mut seen = 0usize;
    let m = e.expr.uses_geometry().then_some(epsg);
    d.each(class, m, only, &mut |r| {
        if look.is_some_and(|l| l.hides(r.n)) {
            return Ok(());
        }
        seen += 1;
        let (old, new) = ((r.value)(k).show(), e.eval(r).show());
        if old != new {
            if out.len() == MAX_CALC {
                return Err(format!(
                    "Kalkulator zmienia najwyżej {MAX_CALC} obiektów naraz. Zawęź warstwę filtrem albo zaznacz obiekty."
                ));
            }
            out.push((r.n, old, new));
        }
        Ok(())
    })?;
    let out: Vec<Value> = out
        .into_iter()
        .map(|(n, old, new)| json!([n, old, new, d.id(n)]))
        .collect();
    Ok(json!({ "changes": out, "seen": seen }))
}

/// Wielkości z części geometrii: punkty, linie i wieloboki (pierścień zewnętrzny i otwory).
#[derive(Default)]
pub(crate) struct Measurer {
    points: usize,
    sum: [f64; 2],
    length: f64,
    lines: bool,
    area: f64,
    perimeter: f64,
    /// Moment do środka ciężkości wieloboków.
    moment: [f64; 2],
    polygons: bool,
    origin: Option<[f64; 2]>,
    /// Obrysy zewnętrzne względem `origin`: kierunek wieloboku.
    shape: Vec<[f64; 2]>,
    /// Początek i koniec linii.
    ends: Option<([f64; 2], [f64; 2])>,
}

impl Measurer {
    fn vertex(&mut self, p: [f64; 2]) {
        self.points += 1;
        self.sum[0] += p[0];
        self.sum[1] += p[1];
    }
    pub(crate) fn point(&mut self, p: [f64; 2]) {
        self.vertex(p);
    }
    pub(crate) fn line(&mut self, l: impl Iterator<Item = [f64; 2]>) {
        self.lines = true;
        let mut last: Option<[f64; 2]> = None;
        for p in l {
            if let Some(q) = last {
                self.length += (p[0] - q[0]).hypot(p[1] - q[1]);
            }
            self.vertex(p);
            last = Some(p);
            self.ends = Some((self.ends.map_or(p, |e| e.0), p));
        }
    }
    pub(crate) fn ring(&mut self, r: impl Iterator<Item = [f64; 2]>, hole: bool) {
        self.polygons = true;
        // Współrzędne względem pierwszego wierzchołka: pole nie traci cyfr przy milionach metrów.
        let mut pts: Vec<[f64; 2]> = Vec::new();
        for p in r {
            let o = *self.origin.get_or_insert(p);
            self.vertex(p);
            pts.push([p[0] - o[0], p[1] - o[1]]);
        }
        if !hole {
            self.shape.extend(&pts);
        }
        let (mut a, mut m) = (0.0, [0.0; 2]);
        for i in 0..pts.len() {
            let (p, q) = (pts[i], pts[(i + 1) % pts.len()]);
            let c = p[0] * q[1] - q[0] * p[1];
            a += c;
            m[0] += (p[0] + q[0]) * c;
            m[1] += (p[1] + q[1]) * c;
            self.perimeter += (p[0] - q[0]).hypot(p[1] - q[1]);
        }
        // Kierunek pierścienia nie ma znaczenia: zewnętrzny dodaje, otwór odejmuje.
        let k = a.signum() * if hole { -1.0 } else { 1.0 };
        self.area += k * a / 2.0;
        self.moment[0] += k * m[0] / 6.0;
        self.moment[1] += k * m[1] / 6.0;
    }
    pub(crate) fn done(self) -> Measure {
        let mean = (self.points > 0).then(|| self.sum.map(|s| s / self.points as f64));
        let center = self.origin.filter(|_| self.area > 0.0).map(|o| {
            [
                o[0] + self.moment[0] / self.area,
                o[1] + self.moment[1] / self.area,
            ]
        });
        Measure {
            area: self.polygons.then_some(self.area),
            length: self.lines.then_some(self.length),
            perimeter: self.polygons.then_some(self.perimeter),
            azimuth: if self.polygons {
                azimuth::main_direction(&self.shape)
            } else {
                self.ends.and_then(|(a, b)| azimuth::direction(a, b))
            },
            at: center.or(mean),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classification() {
        let v: Vec<f64> = [1.0, 2.0, 3.0, 10.0, 11.0, 12.0, 100.0, 101.0].into();
        assert_eq!(jenks(&v, 3), [1.0, 3.0, 12.0, 101.0]);
        assert_eq!(quantiles(&[0.0, 1.0, 2.0, 3.0, 4.0], 2), [0.0, 2.0, 4.0]);
        assert_eq!(equal(0.0, 10.0, 4), [0.0, 2.5, 5.0, 7.5, 10.0]);
        assert_eq!(pretty(3.0, 97.0, 5), [0.0, 20.0, 40.0, 60.0, 80.0, 100.0]);
        assert_eq!(pretty(0.013, 0.041, 3), [0.01, 0.02, 0.03, 0.04, 0.05]);
        // Mniej różnych wartości niż klas.
        assert_eq!(jenks(&[5.0, 5.0, 7.0], 4), [5.0, 5.0, 7.0]);
        let many: Vec<f64> = (0..100_000).map(f64::from).collect();
        let b = jenks(&many, 4);
        assert_eq!((b[0], b[4], b.len()), (0.0, 99_999.0, 5));
        assert!((b[2] - 50_000.0).abs() < 500.0, "{b:?}");
    }

    #[test]
    fn measures_large_coordinates() {
        let o = [7_500_000.0, 5_788_000.0];
        let sq = |s: f64, d: f64| {
            [[0.0, 0.0], [s, 0.0], [s, s], [0.0, s], [0.0, 0.0]]
                .map(|p| [p[0] + d + o[0], p[1] + d + o[1]])
        };
        let mut m = Measurer::default();
        m.ring(sq(10.0, 0.0).into_iter(), false);
        // Otwór w tym samym kierunku co obrys.
        m.ring(sq(2.0, 1.0).into_iter(), true);
        let r = m.done();
        assert!((r.area.unwrap() - 96.0).abs() < 1e-6);
        assert!((r.perimeter.unwrap() - 48.0).abs() < 1e-6);
        // Środek: (100·5 − 4·2) / 96.
        assert!((r.at.unwrap()[0] - o[0] - 492.0 / 96.0).abs() < 1e-6);
        assert_eq!(r.length, None);
        let mut m = Measurer::default();
        m.ring(
            [[0.0, 0.0], [9.0, 0.0], [9.0, 2.0], [0.0, 2.0]].into_iter(),
            false,
        );
        assert!((m.done().azimuth.unwrap() - 90.0).abs() < 1e-6);
        let mut m = Measurer::default();
        m.line([[0.0, 0.0], [5.0, 1.0], [0.0, -3.0]].into_iter());
        assert_eq!(m.done().azimuth, Some(180.0));
    }
}
