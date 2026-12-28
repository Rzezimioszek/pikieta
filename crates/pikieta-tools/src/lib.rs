//! Narzędzia analizy. Warstwy wchodzą jako FlatGeobuf w jednym układzie płaskim (w metrach), rastry jako
//! otwarte pliki; wynikiem jest FlatGeobuf albo GeoTIFF. Opis narzędzi jest w [`registry`].

mod density;
mod fields;
mod graph;
mod heights;
mod hydro;
mod join;
mod kriging;
mod make;
pub mod model;
mod network;
pub mod registry;
mod shape;

use pikieta_grid::{process, Raster};
use serde_json::{json, Value};
use terrio::ops::layer_algebra::{layer_algebra, LayerAlgebraOperation as Op, LayerAlgebraOptions};
use terrio::ops::{
    coverage_clean, coverage_simplify, fill_nodata, geometry, hull, polygonize, rasterize,
    simplify, sql, topology, vector_grid, zonal,
};
use terrio::raster::DataType;
use terrio::{Feature, FieldType, FieldValue, Geometry, Layer};

use registry::{Kind, Output, Shape, Tool};
use shape::{append, dim, like, measure, only, rename, round, settle, values};

/// Komunikat przerwanej operacji, ten sam co w `pikieta-data`.
pub const CANCELLED: &str = "Przerwano.";

/// Warstwa wejściowa: parametr, do którego należy, nazwa i treść FlatGeobuf.
pub struct Source {
    pub param: String,
    pub name: String,
    pub bytes: Vec<u8>,
}

pub struct Grid<'a> {
    pub param: String,
    pub name: String,
    pub raster: &'a mut Raster,
}

#[derive(Debug)]
pub struct Done {
    /// Rozszerzenie pliku: `fgb` albo `tif`.
    pub ext: &'static str,
    /// Treść; pusta, gdy raster zapisano pod podaną ścieżką.
    pub bytes: Vec<u8>,
    /// Nazwa warstwy wyniku.
    pub name: String,
    /// Liczba obiektów wyniku (0 dla rastra).
    pub count: usize,
    pub notes: Vec<String>,
}

/// Jedno uruchomienie narzędzia.
pub(crate) struct Run<'a, 'g> {
    args: Value,
    epsg: u32,
    layers: Vec<(String, Layer)>,
    grids: Vec<Grid<'g>>,
    notes: Vec<String>,
    out: Option<&'a str>,
    stop: &'a dyn Fn() -> bool,
}

pub(crate) fn err(e: terrio::Error) -> String {
    match e {
        terrio::Error::Cancelled => CANCELLED.into(),
        e => format!("Nie udało się policzyć: {e}"),
    }
}

pub(crate) fn texts(v: &Value) -> Vec<String> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| x.as_str().map(str::to_string))
        .collect()
}

impl Run<'_, '_> {
    fn note(&mut self, text: String) {
        self.notes.push(text);
    }
    fn number(&self, k: &str) -> f64 {
        self.args[k].as_f64().unwrap_or(0.0)
    }
    fn flag(&self, k: &str) -> bool {
        self.args[k].as_bool().unwrap_or(false)
    }
    fn text(&self, k: &str) -> &str {
        self.args[k].as_str().unwrap_or("")
    }

    fn layer(&mut self, param: &str) -> Result<Layer, String> {
        let i = self.layers.iter().position(|(p, _)| p == param);
        i.map(|i| self.layers.remove(i).1)
            .ok_or_else(|| "Wybierz warstwę.".into())
    }

    /// Warstwa bez błędów geometrii: operacje na obszarach nie działają na samoprzecięciach.
    fn valid(&mut self, param: &str) -> Result<Layer, String> {
        let l = self.layer(param)?;
        let bad = topology::validity(&l);
        let at = bad.schema.len() - 2;
        let n = bad
            .features
            .iter()
            .filter(|f| f.attributes.get(at) == Some(&FieldValue::Boolean(false)))
            .count();
        if n == 0 {
            return Ok(l);
        }
        self.note(format!(
            "{}: naprawiono geometrię na czas obliczeń, obiektów: {n}",
            l.name
        ));
        topology::make_valid(&l).map_err(err)
    }

    fn field(&self, l: &Layer, param: &str) -> Result<usize, String> {
        let n = self.text(param);
        l.schema
            .field_index(n)
            .ok_or_else(|| format!("Warstwa {} nie ma pola {n}.", l.name))
    }

    fn raster(&mut self, param: &str) -> Result<&mut Raster, String> {
        self.grids
            .iter_mut()
            .find(|g| g.param == param)
            .map(|g| &mut *g.raster)
            .ok_or_else(|| "Wybierz raster.".into())
    }

    /// Wartości w punktach z jednego albo kilku rastrów parametru.
    fn heights(
        &mut self,
        param: &str,
        band: usize,
        points: &[[f64; 2]],
        smooth: bool,
    ) -> Result<Vec<f64>, String> {
        let epsg = self.epsg;
        let mut all: Vec<&mut Raster> = self
            .grids
            .iter_mut()
            .filter(|g| g.param == param)
            .map(|g| &mut *g.raster)
            .collect();
        if all.is_empty() {
            return Err("Wybierz raster.".into());
        }
        Raster::values_across(&mut all, band, points, epsg, smooth)
    }

    fn band(&mut self) -> Result<usize, String> {
        let b = self.number("kanal").max(1.0) as usize;
        let n = self.raster("raster")?.band_count();
        if b > n {
            return Err(format!("Raster ma kanałów: {n}."));
        }
        Ok(b)
    }

    /// Usuwa części innego wymiaru niż w źródle, skrawki i obiekty, z których nic nie zostało.
    fn trim(&mut self, l: &mut Layer, d: impl Fn(&Feature) -> Option<u8>) {
        let smallest = self.number("skrawki");
        let mut dropped = 0;
        l.features.retain_mut(|f| {
            let Some(g) = f.geometry.take() else {
                return false;
            };
            let (g, n) = match d(f).or_else(|| dim(&g)) {
                Some(d) => only(&g, d, smallest),
                None => (None, 0),
            };
            dropped += n;
            f.geometry = g;
            f.geometry.is_some()
        });
        if dropped > 0 {
            self.note(format!("Pominięte skrawki: {dropped}"));
        }
    }

    /// Obiekty osobno według wymiaru: każda grupa ma jeden rodzaj geometrii.
    fn by_dim(l: &Layer) -> Vec<(u8, Layer)> {
        let mut out: Vec<(u8, Layer)> = Vec::new();
        for f in &l.features {
            let Some(d) = f.geometry.as_ref().and_then(dim) else {
                continue;
            };
            let at = out.iter().position(|(k, _)| *k == d).unwrap_or_else(|| {
                out.push((d, like(l)));
                out.len() - 1
            });
            out[at].1.features.push(f.clone());
        }
        out
    }
}

/// Pozycje obiektów pierwszej warstwy (od 0), które wybrałoby narzędzie `name`, i uwagi. Tylko „wybierz”:
/// zaznaczanie na warstwie nie potrzebuje kopii obiektów.
pub fn pick(
    name: &str,
    args: &Value,
    epsg: u32,
    sources: Vec<Source>,
    stop: &dyn Fn() -> bool,
) -> Result<(Vec<u32>, Vec<String>), String> {
    let tool = registry::find(name)?;
    if name != "wybierz" {
        return Err(format!("Narzędzie {name} nie służy do zaznaczania."));
    }
    let args = registry::check(tool, args)?;
    let mut notes = Vec::new();
    let mut layers = Vec::new();
    for s in sources {
        layers.push((s.param.clone(), decode(tool, s, epsg, &mut notes)?));
    }
    let mut r = Run {
        args,
        epsg,
        layers,
        grids: Vec::new(),
        notes,
        out: None,
        stop,
    };
    let keep = join::chosen(&mut r)?.1;
    let list = keep.iter().zip(0u32..).filter(|(k, _)| **k);
    Ok((list.map(|(_, i)| i).collect(), r.notes))
}

/// Liczy narzędzie `name`. `epsg` to układ warstw wejściowych, `out` ścieżka wyniku rastrowego, `stop`
/// mówi, czy przerwać.
pub fn run(
    name: &str,
    args: &Value,
    epsg: u32,
    sources: Vec<Source>,
    grids: Vec<Grid>,
    out: Option<&str>,
    stop: &dyn Fn() -> bool,
) -> Result<Done, String> {
    let tool = registry::find(name)?;
    let args = registry::check(tool, args)?;
    let mut notes = Vec::new();
    let mut layers = Vec::new();
    for s in sources {
        layers.push((s.param.clone(), decode(tool, s, epsg, &mut notes)?));
    }
    for p in tool
        .params
        .iter()
        .filter(|p| p.kind.is_data() && !p.optional)
    {
        let vector = matches!(p.kind, Kind::Layer(_) | Kind::Layers);
        let there = if vector {
            layers.iter().any(|(n, _)| n == p.name)
        } else {
            grids.iter().any(|g| g.param == p.name)
        };
        if !there {
            return Err(format!("{}: podaj wartość.", p.label));
        }
    }
    let base = layers
        .first()
        .map(|(_, l)| l.name.clone())
        .or_else(|| grids.first().map(|g| stem(&g.name)))
        .unwrap_or_default();
    let mut r = Run {
        args,
        epsg,
        layers,
        grids,
        notes,
        out,
        stop,
    };
    // Kolejne rachunki na wyniku tego samego narzędzia nie wydłużają nazwy rastra.
    let again = base
        .trim_end_matches(|c: char| c.is_ascii_digit() || c == '_')
        .strip_suffix(name)
        .filter(|b| tool.output == Output::Raster && b.ends_with('_'));
    let title = match again {
        Some(b) => format!("{b}{name}"),
        None => format!("{base}_{name}"),
    };
    if tool.output == Output::Raster {
        let m = raster_tool(&mut r, name)?;
        return Ok(Done {
            ext: m.ext,
            bytes: m.bytes,
            name: title,
            count: 0,
            notes: r.notes,
        });
    }
    let mut l = vector_tool(&mut r, name)?;
    if l.features.is_empty() {
        let why = r.notes.last().map(|n| format!(" {n}.")).unwrap_or_default();
        return Err(format!(
            "Wynik jest pusty: żaden obiekt nie spełnia warunków.{why}"
        ));
    }
    if stop() {
        return Err(CANCELLED.into());
    }
    l.name = title.clone();
    settle(&mut l);
    for (i, f) in l.features.iter_mut().enumerate() {
        f.fid = i as u64 + 1;
    }
    let count = l.features.len();
    let bytes = to_bytes(l)?;
    Ok(Done {
        ext: "fgb",
        bytes,
        name: title,
        count,
        notes: r.notes,
    })
}

/// Wynik kroku modelu w układzie obliczeń: warstwice mają układ rastra, a zmiana układu dowolny.
fn settled(bytes: Vec<u8>, epsg: u32) -> Result<Vec<u8>, String> {
    let ds = terrio::memory::open_vector_bytes(bytes.clone(), "w.fgb", &Default::default())
        .map_err(err)?;
    let Some(mut l) = ds.into_resolved_layers().into_iter().next() else {
        return Ok(bytes);
    };
    match l.crs.as_ref().and_then(|c| c.epsg) {
        Some(from) if from != epsg && epsg != 0 => {
            make::reproject(&mut l, from, epsg)?;
            settle(&mut l);
            to_bytes(l)
        }
        _ => Ok(bytes),
    }
}

/// FlatGeobuf bez indeksu przestrzennego: z indeksem obiekty zmieniłyby kolejność.
fn to_bytes(l: Layer) -> Result<Vec<u8>, String> {
    let mut o = terrio::VectorWriteOptions::default();
    o.flatgeobuf.spatial_index = false;
    terrio::memory::write_vector_bytes(&[l], "wynik.fgb", &o).map_err(err)
}

fn stem(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    base.rsplit_once('.').map_or(base, |(a, _)| a).into()
}

fn decode(tool: &Tool, s: Source, epsg: u32, notes: &mut Vec<String>) -> Result<Layer, String> {
    let ds = terrio::memory::open_vector_bytes(s.bytes, "warstwa.fgb", &Default::default())
        .map_err(err)?;
    let mut l = ds
        .into_resolved_layers()
        .into_iter()
        .next()
        .ok_or_else(|| format!("Warstwa {} jest pusta.", s.name))?;
    l.name = s.name;
    l.set_crs_wkt(None);
    l.set_crs_epsg(Some(epsg));
    for (i, f) in l.features.iter_mut().enumerate() {
        f.fid = i as u64 + 1;
        if f.geometry.as_ref().is_some_and(|g| dim(g).is_none()) {
            f.geometry = None;
        }
    }
    let kind = tool
        .params
        .iter()
        .find(|p| p.name == s.param)
        .map(|p| p.kind);
    let want = match kind {
        Some(Kind::Layer(Shape::Polygon)) => Some((2, "wieloboków")),
        Some(Kind::Layer(Shape::Line)) => Some((1, "linii")),
        Some(Kind::Layer(Shape::Point)) => Some((0, "punktów")),
        Some(Kind::Layer(_) | Kind::Layers) => None,
        _ => {
            return Err(format!(
                "Narzędzie {} nie ma parametru {}.",
                tool.name, s.param
            ))
        }
    };
    if let Some((d, what)) = want {
        let all = l.features.len();
        l.features
            .retain(|f| f.geometry.as_ref().and_then(dim) == Some(d));
        let lost = all - l.features.len();
        if l.features.is_empty() {
            return Err(format!("Warstwa {} nie ma {what}.", l.name));
        }
        if lost > 0 {
            notes.push(format!(
                "{}: pominięto obiekty innego rodzaju: {lost}",
                l.name
            ));
        }
    }
    Ok(l)
}

/// Nakładanie dwóch warstw. Gdy granice prawie się pokrywają, biblioteka przerywa pracę na skrawku bez pola;
/// wtedy liczymy jeszcze raz z wierzchołkami na gęstej siatce, która takie skrawki usuwa.
fn overlay(
    r: &mut Run,
    a: &Layer,
    b: &Layer,
    op: Op,
    o: &LayerAlgebraOptions,
) -> Result<Layer, String> {
    let mut e = match layer_algebra(a, b, op, o) {
        Err(e @ terrio::Error::InvalidData(_)) => e,
        other => return other.map_err(err),
    };
    for (step, text) in [(1e-4, "0,1 mm"), (1e-3, "1 mm"), (1e-2, "1 cm")] {
        let c = topology::CleanOptions { snap_grid: step };
        let snap = |l: &Layer| {
            let mut l = topology::clean(l, &c)?;
            l.features.retain(|f| f.geometry.is_some());
            Ok(l)
        };
        match snap(a).and_then(|a| layer_algebra(&a, &snap(b)?, op, o)) {
            Ok(l) => {
                let note = format!(
                    "Granice obu warstw prawie się pokrywają: wierzchołki zaokrąglono do {text}"
                );
                if !r.notes.contains(&note) {
                    r.note(note);
                }
                return Ok(l);
            }
            Err(x @ terrio::Error::InvalidData(_)) => e = x,
            Err(x) => return Err(err(x)),
        }
    }
    Err(err(e))
}

fn algebra(r: &mut Run, op: Op, second: &str) -> Result<Layer, String> {
    let (a, mut b) = (r.valid("warstwa")?, r.valid(second)?);
    if second == "maska" {
        // Rozłączne części: w nakładających się obszarach biblioteka liczyłaby fragment linii dwa razy.
        b = geometry::singleparts(&topology::dissolve(&b, &[]).map_err(err)?);
    }
    let o = LayerAlgebraOptions {
        keep_lower_dimension_geometries: false,
        input_prefix: Some(String::new()),
        method_prefix: Some(String::new()),
    };
    // Każdy rodzaj geometrii osobno: przycięta linia nie może zostawić punktu na granicy.
    let mut out: Option<Layer> = None;
    for (da, la) in Run::by_dim(&a) {
        for (db, lb) in Run::by_dim(&b) {
            if op != Op::Intersection && db != 2 {
                continue;
            }
            let mut l = overlay(r, &la, &lb, op, &o)?;
            let d = if op == Op::Intersection {
                da.min(db)
            } else {
                da
            };
            r.trim(&mut l, |_| Some(d));
            match &mut out {
                Some(o) => o.features.extend(l.features),
                None => out = Some(l),
            }
        }
    }
    out.ok_or_else(|| "Warstwa nie ma geometrii.".into())
}

/// Zamienia geometrię każdego obiektu; obiekty bez wyniku odpadają.
fn each(
    l: Layer,
    f: impl Fn(&Geometry) -> Result<Option<Geometry>, String>,
) -> Result<Layer, String> {
    let mut out = like(&l);
    for x in &l.features {
        let g = x.geometry.as_ref().map(&f).transpose()?.flatten();
        if g.is_some() {
            out.features.push(Feature {
                fid: x.fid,
                geometry: g,
                attributes: values(&l, x),
            });
        }
    }
    Ok(out)
}

fn vector_tool(r: &mut Run, name: &str) -> Result<Layer, String> {
    match name {
        "bufor" => buffer(r),
        "przytnij" => algebra(r, Op::Clip, "maska"),
        "roznica" => algebra(r, Op::Erase, "maska"),
        "czesc_wspolna" => algebra(r, Op::Intersection, "druga"),
        "suma" => algebra(r, Op::Union, "druga"),
        "roznica_symetryczna" => algebra(r, Op::SymmetricDifference, "druga"),
        "rozpusc" => {
            let l = r.valid("warstwa")?;
            let fields = texts(&r.args["pola"]);
            for f in &fields {
                l.schema
                    .field_index(f)
                    .ok_or_else(|| format!("Warstwa {} nie ma pola {f}.", l.name))?;
            }
            let mut out = topology::dissolve(&l, &fields).map_err(err)?;
            let count = out.schema.fields().last().map(|f| f.name.clone());
            let to = shape::free(&out, "liczba");
            rename(&mut out, &count.unwrap_or_default(), &to);
            Ok(if r.flag("rozdziel") {
                geometry::singleparts(&out)
            } else {
                out
            })
        }
        "napraw" => {
            let l = r.layer("warstwa")?;
            let before = l.features.clone();
            let o = topology::CleanOptions {
                snap_grid: r.number("siatka"),
            };
            let mut out = topology::clean(&l, &o).map_err(err)?;
            let changed = out
                .features
                .iter()
                .zip(&before)
                .filter(|(a, b)| a.geometry != b.geometry)
                .count();
            let all = out.features.len();
            out.features.retain(|f| f.geometry.is_some());
            r.note(format!("Zmienione obiekty: {changed}"));
            if all > out.features.len() {
                r.note(format!(
                    "Usunięte obiekty bez powierzchni albo długości: {}",
                    all - out.features.len()
                ));
            }
            Ok(out)
        }
        "uprosc" => {
            let t = r.number("tolerancja");
            if r.text("metoda") == "wspolne" {
                let l = r.valid("warstwa")?;
                if l.features
                    .iter()
                    .any(|f| f.geometry.as_ref().and_then(dim) != Some(2))
                {
                    return Err("Wspólne granice mają tylko wieloboki.".into());
                }
                let o = coverage_simplify::CoverageSimplifyOptions {
                    tolerance: t,
                    preserve_boundary: false,
                };
                return coverage_simplify::simplify_coverage(&l, &o).map_err(err);
            }
            each(r.valid("warstwa")?, |g| {
                simplify::simplify_preserve_topology(g, t)
                    .map(Some)
                    .map_err(err)
            })
        }
        "otoczka" => {
            let ratio = r.number("wkleslosc");
            let of = |g: &Geometry| {
                let points = Geometry::MultiPoint(g.all_coords().into_iter().cloned().collect());
                let h = if ratio >= 1.0 {
                    hull::convex_hull(&points)
                } else {
                    hull::concave_hull(&points, ratio, false)
                };
                h.map(|h| (dim(&h) == Some(2)).then_some(h)).map_err(err)
            };
            let l = r.layer("warstwa")?;
            if !r.flag("razem") {
                return each(l, of);
            }
            let all: Vec<_> = l
                .features
                .iter()
                .filter_map(|f| f.geometry.as_ref())
                .flat_map(|g| g.all_coords().into_iter().cloned())
                .collect();
            let mut out = Layer::new(l.name.clone());
            out.crs = l.crs.clone();
            if let Some(g) = of(&Geometry::MultiPoint(all))? {
                out.features.push(Feature {
                    fid: 1,
                    geometry: Some(g),
                    attributes: Vec::new(),
                });
                append(
                    &mut out,
                    "liczba",
                    FieldType::Integer,
                    vec![FieldValue::Integer(l.features.len() as i64)],
                );
            }
            Ok(out)
        }
        "centroidy" => {
            let inside = r.flag("wewnatrz");
            let l = if inside {
                r.valid("warstwa")?
            } else {
                r.layer("warstwa")?
            };
            let mut out = geometry::centroids(&l).map_err(err)?;
            if inside {
                for (c, f) in out.features.iter_mut().zip(&l.features) {
                    if let Some(p) = f.geometry.as_ref().and_then(join::inner_point) {
                        c.geometry = Some(p);
                    }
                }
            }
            out.features.retain(|f| f.geometry.is_some());
            Ok(out)
        }
        "rozbij" => {
            let mut out = geometry::singleparts(&r.layer("warstwa")?);
            out.features.retain(|f| f.geometry.is_some());
            Ok(out)
        }
        "wierzcholki" => {
            let l = r.layer("warstwa")?;
            let n = l.schema.len();
            let mut out = geometry::vertices(&l);
            let added: Vec<String> = out.schema.fields()[n..]
                .iter()
                .map(|f| f.name.clone())
                .collect();
            for (from, to) in added.iter().zip(["obiekt", "czesc", "pierscien", "nr"]) {
                let to = shape::free(&out, to);
                rename(&mut out, from, &to);
            }
            Ok(out)
        }
        "pomiary" => measures(r),
        "zlacz_tabele" => join::by_field(r),
        "zlacz_przestrzennie" => join::by_place(r),
        "wybierz" => join::select(r),
        "najblizszy" => join::nearest(r),
        "sql" => query(r),
        "pierscienie" => make::rings(r),
        "polacz_warstwy" => make::concat(r),
        "podziel" => make::split(r),
        "siatka" => make::grid(r),
        "losowe_punkty" => make::scatter(r),
        "zbierz" => make::collect(r),
        "voronoi" => make::voronoi(r),
        "delaunay" => make::delaunay(r),
        "punkty_wzdluz" => make::along(r),
        "podziel_linie" => make::split_lines(r),
        "polacz_linie" => make::merge_lines(r),
        "linie_na_wieloboki" => make::from_lines(r),
        "wieloboki_na_linie" => make::boundaries(r),
        "punkty_na_linie" => make::connect(r),
        "zageszczenie" => make::densify(r),
        "prostokat" => make::frame(r),
        "usun_otwory" => make::fill_holes(r),
        "przeksztalc" => make::affine(r),
        "wygladz" => make::smooth(r),
        "przeciecia" => make::intersections(r),
        "duplikaty" => make::duplicates(r),
        "topologia" => make::check(r),
        "czyszczenie" => clean(r),
        "trasa" => network::route(r),
        "najblizszy_cel" => network::nearest(r),
        "zasieg_sieci" => network::area(r),
        "spojnosc_sieci" => network::parts(r),
        "cieki" => hydro::streams(r),
        "zlewnie" => hydro::basins(r),
        "wysokosci" => heights::assign(r),
        "tin" => heights::tin(r),
        "bryly" => heights::extrude(r),
        "pomiary_3d" => heights::measures(r),
        "objetosc" => heights::volume(r),
        "filtruj" => fields::filter(r),
        "oblicz_pole" => fields::calculate(r),
        "zmien_uklad" => {
            let mut l = r.layer("warstwa")?;
            let lost = make::reproject(&mut l, r.epsg, r.number("epsg") as u32)?;
            if lost > 0 {
                r.note(format!("Obiekty poza zakresem układu, pominięte: {lost}"));
            }
            Ok(l)
        }
        "statystyki_strefowe" => zones(r),
        "probkuj" => sample(r),
        "wektoryzuj" => vectorize(r),
        "warstwice" => {
            let a = json!({ "interval": r.number("odstep") });
            let m = process::one(r.raster("raster")?, "contour", &a, None)?;
            let ds = terrio::memory::open_vector_bytes(m.bytes, "w.fgb", &Default::default())
                .map_err(err)?;
            ds.into_resolved_layers()
                .into_iter()
                .next()
                .ok_or_else(|| "Przy tym odstępie nie ma żadnej warstwicy.".into())
        }
        other => Err(format!("Nie ma narzędzia {other}.")),
    }
}

fn buffer(r: &mut Run) -> Result<Layer, String> {
    let l = r.valid("warstwa")?;
    let make = |l: &Layer, d: f64, q: usize| {
        let o = topology::BufferOptions {
            distance: d,
            quadrant_segments: q,
        };
        topology::buffer(l, &o).map_err(err)
    };
    let q = r.number("segmenty") as usize;
    let mut out = if r.text("pole").is_empty() {
        make(&l, r.number("odleglosc"), q)?
    } else {
        let by = join::numbers(&l, r.field(&l, "pole")?);
        let lost = by.iter().filter(|v| v.is_none()).count();
        if lost > 0 {
            r.note(format!("Obiekty bez liczby w polu, pominięte: {lost}"));
        }
        let mut out = like(&l);
        for (f, d) in l.features.iter().zip(by) {
            if (r.stop)() {
                return Err(CANCELLED.into());
            }
            if let Some(d) = d {
                let mut one = like(&l);
                one.features.push(f.clone());
                out.features.extend(make(&one, d, q)?.features);
            }
        }
        out
    };
    let all = out.features.len();
    out.features
        .retain(|f| f.geometry.as_ref().is_some_and(|g| dim(g).is_some()));
    if all > out.features.len() {
        r.note(format!(
            "Obiekty, po których nic nie zostało: {}",
            all - out.features.len()
        ));
    }
    if r.flag("polacz") && !out.features.is_empty() {
        out = topology::dissolve(&out, &[]).map_err(err)?;
        rename(&mut out, "feature_count", "liczba");
    }
    Ok(out)
}

/// Usuwa nakładki i wąskie luki między wielobokami.
fn clean(r: &mut Run) -> Result<Layer, String> {
    let mut l = r.valid("warstwa")?;
    let all = l.features.len();
    l.features
        .retain(|f| f.geometry.as_ref().and_then(dim) == Some(2));
    if l.features.len() < all {
        r.note(format!(
            "Obiekty bez geometrii, pominięte: {}",
            all - l.features.len()
        ));
    }
    let before: Vec<f64> = l
        .features
        .iter()
        .map(|f| f.geometry.as_ref().map_or(0.0, |g| measure(g).0))
        .collect();
    let o = coverage_clean::CoverageCleanOptions {
        snapping_distance: r.number("przyciaganie"),
        merge_strategy: r.text("nakladki").parse().map_err(err)?,
        maximum_gap_width: r.number("luka"),
    };
    let mut out = coverage_clean::clean_coverage(&l, &o).map_err(err)?;
    let after: Vec<f64> = out
        .features
        .iter()
        .map(|f| f.geometry.as_ref().map_or(0.0, |g| measure(g).0))
        .collect();
    let (mut changed, mut most) = (0, 0.0f64);
    let diff: Vec<FieldValue> = before
        .iter()
        .zip(&after)
        .map(|(a, b)| {
            let d = b - a;
            if d.abs() > 0.005 {
                changed += 1;
                most = if d.abs() > most.abs() { d } else { most };
            }
            FieldValue::Float(round(d))
        })
        .collect();
    append(&mut out, "zmiana_m2", FieldType::Float, diff);
    // Wielobok, który cały leżał w innym, zostaje bez geometrii.
    let n = out.features.len();
    out.features
        .retain(|f| f.geometry.as_ref().is_some_and(|g| measure(g).0 > 0.0));
    if out.features.len() < n {
        r.note(format!(
            "Obiekty, po których nic nie zostało: {}",
            n - out.features.len()
        ));
    }
    r.note(if changed == 0 {
        "Powierzchnia żadnego obiektu się nie zmieniła".into()
    } else {
        format!(
            "Obiekty o zmienionej powierzchni: {changed}, największa zmiana {} m²",
            format!("{most:.2}").replace('.', ",")
        )
    });
    Ok(out)
}

fn measures(r: &mut Run) -> Result<Layer, String> {
    let mut l = r.layer("warstwa")?;
    let dims: Vec<Option<u8>> = l
        .features
        .iter()
        .map(|f| f.geometry.as_ref().and_then(dim))
        .collect();
    let sizes: Vec<(f64, f64)> = l
        .features
        .iter()
        .map(|f| f.geometry.as_ref().map_or((0.0, 0.0), measure))
        .collect();
    let some = |d: Option<u8>, want: u8, v: f64| {
        if d == Some(want) {
            FieldValue::Float(round(v))
        } else {
            FieldValue::Null
        }
    };
    let column = |want: u8, get: fn(&(f64, f64)) -> f64| -> Vec<FieldValue> {
        dims.iter()
            .zip(&sizes)
            .map(|(d, s)| some(*d, want, get(s)))
            .collect()
    };
    let centers = geometry::centroids(&l).map_err(err)?;
    let axis = |get: fn(&terrio::vector::Coord) -> f64| -> Vec<FieldValue> {
        centers
            .features
            .iter()
            .map(|f| match &f.geometry {
                Some(Geometry::Point(c)) => FieldValue::Float(round(get(c))),
                _ => FieldValue::Null,
            })
            .collect()
    };
    if dims.contains(&Some(2)) {
        append(&mut l, "pow_m2", FieldType::Float, column(2, |s| s.0));
        append(&mut l, "obwod_m", FieldType::Float, column(2, |s| s.1));
    }
    if dims.contains(&Some(1)) {
        append(&mut l, "dlugosc_m", FieldType::Float, column(1, |s| s.1));
    }
    // Jak w całym programie: X to północ, Y wschód.
    append(&mut l, "x_srodka", FieldType::Float, axis(|c| c.y));
    append(&mut l, "y_srodka", FieldType::Float, axis(|c| c.x));
    Ok(l)
}

/// Nazwy warstw w zapytaniu: litery, cyfry i podkreślenia, bez rozszerzenia i bez powtórzeń.
pub fn sql_names(names: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for n in names {
        let mut s: String = stem(n)
            .chars()
            .map(|c| if c.is_alphanumeric() { c } else { '_' })
            .collect::<String>()
            .to_lowercase();
        if !s.starts_with(|c: char| c.is_alphabetic() || c == '_') {
            s.insert(0, '_');
        }
        let base = s.clone();
        let mut k = 2;
        while out.contains(&s) {
            s = format!("{base}_{k}");
            k += 1;
        }
        out.push(s);
    }
    out
}

fn query(r: &mut Run) -> Result<Layer, String> {
    let text = r.text("zapytanie").trim().trim_end_matches(';').to_string();
    let mut layers: Vec<Layer> = std::mem::take(&mut r.layers)
        .into_iter()
        .map(|x| x.1)
        .collect();
    let names = sql_names(&layers.iter().map(|l| l.name.clone()).collect::<Vec<_>>());
    for (l, n) in layers.iter_mut().zip(&names) {
        l.name = n.clone();
    }
    if !text.to_lowercase().starts_with("select") {
        return Err("Zapytanie musi zaczynać się od SELECT.".into());
    }
    sql::query(&layers, &text)
        .map_err(|e| format!("Błąd w zapytaniu: {e}. Warstwy: {}", names.join(", ")))
}

fn zones(r: &mut Run) -> Result<Layer, String> {
    let l = r.valid("warstwa")?;
    let band = r.band()?;
    let stats = texts(&r.args["statystyki"])
        .iter()
        .map(|s| zonal::Statistic::parse(s).map_err(err))
        .collect::<Result<Vec<_>, _>>()?;
    let prefix = r.text("przedrostek").trim().to_string();
    let mut sources = [zonal::ZonalSource {
        raster: r.raster("raster")?.handle()?.into(),
        bands: vec![zonal::ZonalBand::new(band, prefix)],
    }];
    let o = zonal::ZonalOptions {
        stats,
        ..Default::default()
    };
    let before = l.schema.fields().len();
    let out = zonal::zonal_stats(&l, &mut sources, &o).map_err(err)?;
    let empty = |v: &FieldValue| v.is_null() || matches!(v, FieldValue::Integer(0));
    if out
        .features
        .iter()
        .all(|f| f.attributes[before..].iter().all(empty))
    {
        r.note("Żaden wielobok nie obejmuje komórek z wartościami. Sprawdź, czy raster i warstwa leżą w tym samym miejscu i mają dobrze ustawione układy".into());
    }
    Ok(out)
}

fn sample(r: &mut Run) -> Result<Layer, String> {
    let mut l = geometry::singleparts(&r.layer("warstwa")?);
    let band = r.band()?;
    let points: Vec<[f64; 2]> = l
        .features
        .iter()
        .map(|f| match &f.geometry {
            Some(Geometry::Point(c)) => [c.x, c.y],
            _ => [f64::NAN; 2],
        })
        .collect();
    let smooth = !r.flag("komorka");
    let v = r.heights("raster", band, &points, smooth)?;
    let none = v.iter().filter(|x| x.is_nan()).count();
    if none > 0 {
        r.note(format!("Punkty poza rastrem albo bez danych: {none}"));
    }
    let column = v
        .into_iter()
        .map(|x| {
            if x.is_nan() {
                FieldValue::Null
            } else {
                FieldValue::Float(round(x))
            }
        })
        .collect();
    let name = r.text("pole").trim().to_string();
    append(&mut l, &name, FieldType::Float, column);
    Ok(l)
}

/// Najwięcej odcinków jednakowych komórek: powyżej wynik miałby miliony wieloboków.
const MAX_RUNS: usize = 2_000_000;

fn vectorize(r: &mut Run) -> Result<Layer, String> {
    let band = r.band()?;
    let (field, corners) = (r.text("pole").trim().to_string(), r.flag("rogi"));
    let raster = r.raster("raster")?;
    let ds = raster.whole()?;
    let v = ds.raster.band_to_vec_f64(band - 1);
    let runs = v
        .chunks(ds.raster.cols.max(1))
        .map(|row| 1 + row.windows(2).filter(|w| w[0] != w[1]).count())
        .sum::<usize>();
    if runs > MAX_RUNS {
        return Err("Raster ma za dużo różnych wartości obok siebie. Najpierw podziel go na klasy kalkulatorem rastrów.".into());
    }
    let o = polygonize::PolygonizeOptions {
        band: band - 1,
        field_name: field,
        connectedness8: corners,
        ..Default::default()
    };
    let mut l = polygonize::polygonize(&ds, &o).map_err(err)?;
    raster.crs().apply_to_layer(&mut l);
    Ok(l)
}

fn raster_tool(r: &mut Run, name: &str) -> Result<process::Made, String> {
    match name {
        "teren" => {
            let a = json!({ "percent": r.flag("procent"), "exaggeration": 1.0 });
            let (op, out) = (r.text("rodzaj").to_string(), r.out);
            process::one(r.raster("raster")?, &op, &a, out)
        }
        "kalkulator_rastrow" => {
            let a = json!({ "expr": r.text("wyrazenie") });
            let mut list: Vec<&mut Raster> = r.grids.iter_mut().map(|g| &mut *g.raster).collect();
            process::many(&mut list, "calc", &a, r.out)
        }
        "rasteryzuj" => burn(r),
        "splyw" => hydro::flow(r),
        "widocznosc" => hydro::visible(r),
        "interpoluj" => interpolate(r),
        "gestosc" => density::density(r),
        "kriging" => kriging::kriging(r),
        "przytnij_raster" => {
            let l = r.valid("maska")?;
            let a = json!({ "epsg": r.epsg, "polygon": make::area(&l)? });
            let out = r.out;
            process::one(r.raster("raster")?, "clip", &a, out)
        }
        "polacz_rastry" => {
            // Biblioteka kładzie kolejne rastry na poprzednich.
            let mut list: Vec<&mut Raster> =
                r.grids.iter_mut().rev().map(|g| &mut *g.raster).collect();
            process::many(&mut list, "mosaic", &Value::Null, r.out)
        }
        "uklad_rastra" => {
            let a = json!({
                "epsg": r.args["epsg"], "cell": r.args["komorka"], "resampling": r.args["metoda"]
            });
            let out = r.out;
            process::one(r.raster("raster")?, "warp", &a, out)
        }
        "wypelnij" => {
            let o = fill_nodata::FillNodataOptions {
                band: r.band()?,
                max_distance: r.number("odleglosc"),
                ..Default::default()
            };
            let ds = r.raster("raster")?.whole()?;
            if ds.nodata().is_none() {
                return Err("Raster nie ma wartości „brak danych”, więc nie ma luk.".into());
            }
            process::finish(&fill_nodata::fill_nodata(&ds, &o).map_err(err)?, r.out)
        }
        other => Err(format!("Nie ma narzędzia {other}.")),
    }
}

fn burn(r: &mut Run) -> Result<process::Made, String> {
    let mut l = r.layer("warstwa")?;
    let mut o = rasterize::RasterizeOptions {
        data_type: Some(DataType::F32),
        nodata: Some(-9999.0),
        all_touched: r.flag("dotkniete"),
        ..Default::default()
    };
    if r.text("pole").is_empty() {
        o.burn_values = vec![r.number("wartosc")];
        l.features.retain(|f| f.geometry.is_some());
    } else {
        let by = join::numbers(&l, r.field(&l, "pole")?);
        let mut i = 0;
        l.features.retain(|f| {
            i += 1;
            by[i - 1].is_some() && f.geometry.is_some()
        });
        if by.len() > l.features.len() {
            r.note(format!(
                "Obiekty bez liczby w polu, pominięte: {}",
                by.len() - l.features.len()
            ));
        }
        o.attribute = Some(r.text("pole").into());
    }
    if l.features.is_empty() {
        return Err("Warstwa nie ma obiektów do zapisania w rastrze.".into());
    }
    if r.grids.iter().any(|g| g.param == "wzor") {
        let h = r.raster("wzor")?.handle()?;
        pikieta_grid::raster::fits(h.width(), h.height(), 1)?;
        o.grid = Some(rasterize::Grid {
            geo_transform: h.geo_transform(),
            cols: h.width(),
            rows: h.height(),
            crs: r.raster("wzor")?.crs().clone(),
        });
    } else {
        let cell = r.number("komorka");
        if cell <= 0.0 {
            return Err("Komórka musi być większa od zera.".into());
        }
        let b = l.bbox().ok_or("Warstwa nie ma geometrii.")?;
        let n = |a: f64, b: f64| ((b - a) / cell).ceil().max(1.0) as usize + 2;
        pikieta_grid::raster::fits(n(b.min_x, b.max_x), n(b.min_y, b.max_y), 1)?;
        o.resolution = Some((cell, cell));
        o.target_aligned = true;
    }
    let ds = rasterize::rasterize(&[l], &o).map_err(err)?;
    process::finish(&ds, r.out)
}

fn interpolate(r: &mut Run) -> Result<process::Made, String> {
    let l = r.layer("warstwa")?;
    let by = if r.text("pole").is_empty() {
        Vec::new()
    } else {
        join::numbers(&l, r.field(&l, "pole")?)
    };
    let (mut x, mut y, mut z) = (Vec::new(), Vec::new(), Vec::new());
    let (mut seen, mut lost, mut same) = (std::collections::HashSet::new(), 0, 0);
    for (i, f) in l.features.iter().enumerate() {
        for c in f.geometry.iter().flat_map(|g| g.all_coords()) {
            let v = if by.is_empty() { c.z } else { by[i] };
            match v.filter(|v| v.is_finite()) {
                None => lost += 1,
                Some(_) if !seen.insert((c.x.to_bits(), c.y.to_bits())) => same += 1,
                Some(v) => {
                    x.push(c.x);
                    y.push(c.y);
                    z.push(v);
                }
            }
        }
    }
    if x.is_empty() {
        return Err("Punkty nie mają wysokości ani wartości. Wybierz pole z liczbami.".into());
    }
    if lost > 0 {
        r.note(format!("Punkty bez wartości, pominięte: {lost}"));
    }
    if same > 0 {
        r.note(format!("Punkty w tym samym miejscu, pominięte: {same}"));
    }
    let cell = r.number("komorka");
    if cell <= 0.0 {
        return Err("Komórka musi być większa od zera.".into());
    }
    let low = |v: &[f64]| (v.iter().copied().fold(f64::INFINITY, f64::min) / cell).floor();
    let high = |v: &[f64]| (v.iter().copied().fold(f64::NEG_INFINITY, f64::max) / cell).ceil();
    let (x0, y0, x1, y1) = (low(&x), low(&y), high(&x), high(&y));
    let (cols, rows) = ((x1 - x0).max(1.0), (y1 - y0).max(1.0));
    pikieta_grid::raster::fits(cols as usize, rows as usize, 1)?;
    use vector_grid::{GridAlgorithm, GridMethod};
    let mut a = match r.text("metoda") {
        "idw" => {
            let mut a = GridAlgorithm::new(GridMethod::InverseDistanceNearest);
            a.power = r.number("potega");
            // Najbliższe punkty bez względu na odległość.
            a.radius = (cols.hypot(rows) + 1.0) * cell;
            a.max_points = r.number("sasiadow") as u32;
            a
        }
        "nearest" => GridAlgorithm::new(GridMethod::Nearest),
        _ => {
            if x.len() < 3 {
                return Err("Trójkąty potrzebują co najmniej trzech punktów.".into());
            }
            let mut a = GridAlgorithm::new(GridMethod::Linear);
            // Poza siatką trójkątów nie ma danych.
            a.radius = 0.0;
            a
        }
    };
    a.nodata = -9999.0;
    a.nodata_set = true;
    let mut points = shape::blank(&l);
    shape::columns(&mut points, &[("z", FieldType::Float)]);
    for i in 0..x.len() {
        let g = Geometry::Point(shape::coord([x[i], y[i]]));
        shape::push(&mut points, Some(g), vec![FieldValue::Float(z[i])]);
    }
    let o = vector_grid::VectorGridOptions {
        algorithm: a,
        z_field: Some("z".into()),
        extent: Some((x0 * cell, y0 * cell, (x0 + cols) * cell, (y0 + rows) * cell)),
        size: Some((cols as usize, rows as usize)),
        data_type: DataType::F32,
        ..Default::default()
    };
    let ds = vector_grid::vector_grid(&[points], &o).map_err(err)?;
    process::finish(&ds, r.out)
}
