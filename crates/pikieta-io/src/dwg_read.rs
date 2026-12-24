//! Odczyt DWG (AutoCAD R12–R2018 i nowsze) biblioteką `acadrust` jako ta sama lista obiektów co DXF
//! ([`crate::dxf_read`]), więc dalej rysunek z obu formatów traktowany jest tak samo.
//!
//! Czytane: punkty, odcinki, okręgi, łuki, elipsy, polilinie (2D z łukami, 3D, lekkie), ściany 3D, siatki
//! (polyface, prostokątne, MESH), wypełnienia SOLID, krzywe sklejane (przez punkty dopasowania albo
//! kontrolne), teksty i atrybuty. Bloki są rozkładane na ich zawartość (z przesunięciem, obrotem i skalą).
//! Bryły ACIS (3DSOLID, REGION, BODY, SURFACE) zamienia na trójkąty moduł rysujący biblioteki, gdy włączona
//! jest cecha `dwg-solids` (wersja na komputer). Powierzchnie Civil 3D nie są czytane.

use std::f64::consts::PI;
use std::io::Cursor;

use acadrust::entities::{BoundaryEdge, EntityType, ExtendedEntityData};
use acadrust::types::Vector3;
use acadrust::CadDocument;
#[cfg(feature = "dwg-solids")]
use std::collections::BTreeMap;

use crate::dxf_read::{arc_points, clean_text, poly, DxfReport, Entity, Geom};

/// Najwięcej obiektów z jednego rysunku (po rozłożeniu bloków).
const MAX_ENTITIES: usize = 4_000_000;
/// Najgłębsze zagnieżdżenie bloków.
const MAX_DEPTH: usize = 8;

/// Przesunięcie, obrót w płaszczyźnie i skala bloku.
#[derive(Clone, Copy)]
struct Place {
    at: [f64; 3],
    cos: f64,
    sin: f64,
    scale: [f64; 3],
}

impl Place {
    const NONE: Place = Place {
        at: [0.0; 3],
        cos: 1.0,
        sin: 0.0,
        scale: [1.0; 3],
    };

    fn apply(&self, v: &Vector3) -> [f64; 3] {
        let (x, y) = (v.x * self.scale[0], v.y * self.scale[1]);
        [
            self.at[0] + x * self.cos - y * self.sin,
            self.at[1] + x * self.sin + y * self.cos,
            self.at[2] + v.z * self.scale[2],
        ]
    }

    /// Wstawienie bloku `inner` wewnątrz bloku `self`.
    fn then(&self, inner: Place) -> Place {
        let at = self.apply(&Vector3::new(inner.at[0], inner.at[1], inner.at[2]));
        Place {
            at,
            cos: self.cos * inner.cos - self.sin * inner.sin,
            sin: self.sin * inner.cos + self.cos * inner.sin,
            scale: [0, 1, 2].map(|k| self.scale[k] * inner.scale[k]),
        }
    }
}

struct Reader<'a> {
    doc: &'a CadDocument,
    out: Vec<Entity>,
    report: DxfReport,
    /// Bryły ACIS (uchwyt, warstwa) do zamiany na trójkąty.
    acis: Vec<(acadrust::types::Handle, String)>,
}

impl Reader<'_> {
    fn push(&mut self, kind: &'static str, layer: &str, geom: Geom, text: String, angle: f64) {
        *self.report.read.entry(kind.to_string()).or_default() += 1;
        self.out.push(Entity {
            kind,
            layer: layer.to_string(),
            geom,
            text,
            angle,
        });
    }

    fn skip(&mut self, what: &str) {
        *self.report.skipped.entry(what.to_string()).or_default() += 1;
    }

    fn walk<'b>(
        &mut self,
        list: impl Iterator<Item = &'b EntityType>,
        p: Place,
        depth: usize,
        layer_of_block: Option<&str>,
    ) -> Result<(), String> {
        for e in list {
            if self.out.len() > MAX_ENTITIES {
                return Err("Rysunek ma za dużo obiektów.".into());
            }
            self.entity(e, p, depth, layer_of_block)?;
        }
        Ok(())
    }

    fn entity(
        &mut self,
        e: &EntityType,
        p: Place,
        depth: usize,
        outer: Option<&str>,
    ) -> Result<(), String> {
        let c = e.common();
        // Obiekt bloku na warstwie „0” dziedziczy warstwę wstawienia.
        let layer = match outer {
            Some(l) if c.layer == "0" => l.to_string(),
            _ => c.layer.clone(),
        };
        let at = |v: &Vector3| p.apply(v);
        let angle = |a: f64| (a + p.sin.atan2(p.cos)).to_degrees();
        match e {
            EntityType::Point(x) => self.push(
                "POINT",
                &layer,
                Geom::Point(at(&x.location)),
                String::new(),
                0.0,
            ),
            EntityType::Line(x) => self.push(
                "LINE",
                &layer,
                Geom::Line(vec![at(&x.start), at(&x.end)]),
                String::new(),
                0.0,
            ),
            EntityType::Circle(x) => {
                let mut pts = arc_points(
                    [x.center.x, x.center.y, x.center.z],
                    x.radius,
                    0.0,
                    2.0 * PI,
                );
                pts.pop();
                let g = Geom::Polygon(pts.iter().map(|q| at(&v3(q))).collect());
                self.push("CIRCLE", &layer, g, String::new(), 0.0)
            }
            EntityType::Arc(x) => {
                let pts = arc_points(
                    [x.center.x, x.center.y, x.center.z],
                    x.radius,
                    x.start_angle,
                    x.end_angle,
                );
                self.push(
                    "ARC",
                    &layer,
                    Geom::Line(pts.iter().map(|q| at(&v3(q))).collect()),
                    String::new(),
                    0.0,
                )
            }
            EntityType::Ellipse(x) => {
                let (a, r) = (x.major_axis, x.minor_axis_ratio);
                let (mut t0, t1) = (x.start_parameter, x.end_parameter);
                if t1 <= t0 {
                    t0 -= 2.0 * PI;
                }
                let n = (((t1 - t0) / (2.0 * PI) * 72.0).ceil() as usize).max(4);
                let pts: Vec<[f64; 3]> = (0..=n)
                    .map(|k| {
                        let t = t0 + (t1 - t0) * k as f64 / n as f64;
                        let (s, cs) = t.sin_cos();
                        // Oś mała prostopadła do wielkiej w płaszczyźnie rysunku.
                        at(&Vector3::new(
                            x.center.x + a.x * cs - a.y * r * s,
                            x.center.y + a.y * cs + a.x * r * s,
                            x.center.z,
                        ))
                    })
                    .collect();
                let full = (t1 - t0 - 2.0 * PI).abs() < 1e-9;
                let g = if full {
                    Geom::Polygon(pts[..n].to_vec())
                } else {
                    Geom::Line(pts)
                };
                self.push("ELLIPSE", &layer, g, String::new(), 0.0)
            }
            EntityType::LwPolyline(x) => {
                let verts: Vec<([f64; 3], f64)> = x
                    .vertices
                    .iter()
                    .map(|v| ([v.location.x, v.location.y, x.elevation], v.bulge))
                    .collect();
                let g = map_geom(poly(&verts, x.is_closed), &at);
                self.push("LWPOLYLINE", &layer, g, String::new(), 0.0)
            }
            EntityType::Polyline2D(x) => {
                let verts: Vec<([f64; 3], f64)> = x
                    .vertices
                    .iter()
                    .map(|v| ([v.location.x, v.location.y, x.elevation], v.bulge))
                    .collect();
                let g = map_geom(poly(&verts, x.is_closed()), &at);
                self.push("POLYLINE", &layer, g, String::new(), 0.0)
            }
            EntityType::Polyline3D(x) => {
                let verts: Vec<([f64; 3], f64)> = x
                    .vertices
                    .iter()
                    .map(|v| ([v.position.x, v.position.y, v.position.z], 0.0))
                    .collect();
                let g = map_geom(poly(&verts, x.flags.closed), &at);
                self.push("POLYLINE", &layer, g, String::new(), 0.0)
            }
            EntityType::Polyline(x) => {
                let verts: Vec<([f64; 3], f64)> = x
                    .vertices
                    .iter()
                    .map(|v| ([v.location.x, v.location.y, v.location.z], 0.0))
                    .collect();
                let g = map_geom(poly(&verts, x.is_closed()), &at);
                self.push("POLYLINE", &layer, g, String::new(), 0.0)
            }
            EntityType::Face3D(x) => {
                let mut v = vec![
                    at(&x.first_corner),
                    at(&x.second_corner),
                    at(&x.third_corner),
                ];
                if x.fourth_corner != x.third_corner {
                    v.push(at(&x.fourth_corner));
                }
                self.push("3DFACE", &layer, Geom::Polygon(v), String::new(), 0.0)
            }
            EntityType::Solid(x) => {
                // Kolejność wierzchołków SOLID: 1, 2, 4, 3.
                let mut v = vec![
                    at(&x.first_corner),
                    at(&x.second_corner),
                    at(&x.fourth_corner),
                    at(&x.third_corner),
                ];
                v.dedup();
                self.push("SOLID", &layer, Geom::Polygon(v), String::new(), 0.0)
            }
            EntityType::PolyfaceMesh(x) => {
                let verts: Vec<[f64; 3]> = x.vertices.iter().map(|v| at(&v.location)).collect();
                for f in &x.faces {
                    let face: Vec<[f64; 3]> = [f.index1, f.index2, f.index3, f.index4]
                        .iter()
                        .filter(|i| **i != 0)
                        .filter_map(|i| verts.get(i.unsigned_abs() as usize - 1).copied())
                        .collect();
                    if face.len() >= 3 {
                        self.push("3DFACE", &layer, Geom::Polygon(face), String::new(), 0.0);
                    }
                }
            }
            EntityType::PolygonMesh(x) => {
                let (m, n) = (
                    x.m_vertex_count.max(0) as usize,
                    x.n_vertex_count.max(0) as usize,
                );
                let v: Vec<[f64; 3]> = x.vertices.iter().map(|v| at(&v.location)).collect();
                if m * n == v.len() {
                    for i in 0..m.saturating_sub(1) {
                        for j in 0..n.saturating_sub(1) {
                            let q = vec![
                                v[i * n + j],
                                v[i * n + j + 1],
                                v[(i + 1) * n + j + 1],
                                v[(i + 1) * n + j],
                            ];
                            self.push("3DFACE", &layer, Geom::Polygon(q), String::new(), 0.0);
                        }
                    }
                } else {
                    self.skip("POLYGONMESH (niezgodna liczba wierzchołków)");
                }
            }
            EntityType::Mesh(x) => {
                let v: Vec<[f64; 3]> = x.vertices.iter().map(&at).collect();
                for f in &x.faces {
                    let face: Vec<[f64; 3]> = f
                        .vertices
                        .iter()
                        .filter_map(|i| v.get(*i).copied())
                        .collect();
                    if face.len() >= 3 {
                        self.push("3DFACE", &layer, Geom::Polygon(face), String::new(), 0.0);
                    }
                }
            }
            EntityType::Spline(x) => {
                // Przybliżenie: punkty dopasowania, a bez nich wielobok kontrolny.
                let pts = if x.fit_points.len() >= 2 {
                    &x.fit_points
                } else {
                    &x.control_points
                };
                if pts.len() >= 2 {
                    let mut g: Vec<[f64; 3]> = pts.iter().map(&at).collect();
                    if x.flags.closed {
                        g.push(g[0]);
                    }
                    self.push("SPLINE", &layer, Geom::Line(g), String::new(), 0.0);
                }
            }
            EntityType::Hatch(x) => {
                let rings: Vec<Vec<[f64; 3]>> = x
                    .paths
                    .iter()
                    .map(|b| {
                        hatch_ring(&b.edges, x.elevation)
                            .iter()
                            .map(|q| at(&v3(q)))
                            .collect::<Vec<_>>()
                    })
                    .filter(|r| r.len() >= 3)
                    .collect();
                if rings.is_empty() {
                    self.skip("HATCH (bez obrysu)");
                } else {
                    self.push("HATCH", &layer, Geom::Rings(rings), String::new(), 0.0);
                }
            }
            EntityType::Text(x) => self.push(
                "TEXT",
                &layer,
                Geom::Point(at(&x.insertion_point)),
                clean_text(&x.value),
                angle(x.rotation),
            ),
            EntityType::MText(x) => self.push(
                "MTEXT",
                &layer,
                Geom::Point(at(&x.insertion_point)),
                clean_text(&x.value),
                angle(x.rotation),
            ),
            EntityType::AttributeEntity(x) => self.push(
                "TEXT",
                &layer,
                Geom::Point(at(&x.insertion_point)),
                clean_text(&x.value),
                angle(x.rotation),
            ),
            EntityType::Insert(x) => {
                if depth >= MAX_DEPTH {
                    self.skip("INSERT (za głęboko zagnieżdżony)");
                    return Ok(());
                }
                // Punkt bazowy bloku trafia w punkt wstawienia.
                let base = self
                    .doc
                    .block_records
                    .get(&x.block_name)
                    .map_or(Vector3::new(0.0, 0.0, 0.0), |b| b.base_point);
                let mut inner = Place {
                    at: [0.0; 3],
                    cos: x.rotation.cos(),
                    sin: x.rotation.sin(),
                    scale: [x.x_scale(), x.y_scale(), x.z_scale()],
                };
                let b = inner.apply(&base);
                inner.at = [
                    x.insert_point.x - b[0],
                    x.insert_point.y - b[1],
                    x.insert_point.z - b[2],
                ];
                let place = p.then(inner);
                let doc = self.doc;
                let block: Vec<&EntityType> = doc.entities_in_block(&x.block_name).collect();
                if block.is_empty() {
                    self.push(
                        "INSERT",
                        &layer,
                        Geom::Point(at(&x.insert_point)),
                        x.block_name.clone(),
                        angle(x.rotation),
                    );
                }
                self.walk(block.into_iter(), place, depth + 1, Some(&layer))?;
                for a in &x.attributes {
                    self.push(
                        "TEXT",
                        &layer,
                        Geom::Point(at(&a.insertion_point)),
                        clean_text(&a.value),
                        angle(a.rotation),
                    );
                }
            }
            EntityType::Solid3D(_)
            | EntityType::Region(_)
            | EntityType::Body(_)
            | EntityType::Surface(_) => {
                // Bryły zamienia na trójkąty `solids` (cecha `dwg-solids`) po przejściu całego rysunku.
                if cfg!(feature = "dwg-solids") {
                    self.acis.push((c.handle, layer));
                } else {
                    self.skip("3DSOLID (bryły ACIS otworzy wersja na komputer)");
                }
            }
            EntityType::Extended(x) => match &x.data {
                ExtendedEntityData::Arch(a) if a.dxf_name.starts_with("AECC_TIN") => {
                    self.skip("powierzchnia Civil 3D (wyeksportuj ją z Civil 3D do LandXML)")
                }
                ExtendedEntityData::Arch(a) => self.skip(&a.dxf_name.clone()),
                _ => self.skip(x.class_name()),
            },
            EntityType::Seqend(_)
            | EntityType::Block(_)
            | EntityType::BlockEnd(_)
            | EntityType::AttributeDefinition(_)
            | EntityType::Viewport(_) => {}
            other => self.skip(other.as_entity().entity_type()),
        }
        Ok(())
    }
}

/// Obrys kreskowania z krawędzi po kolei (odcinki, łuki, łuki elips, polilinie z łukami, krzywe sklejane).
fn hatch_ring(edges: &[BoundaryEdge], z: f64) -> Vec<[f64; 3]> {
    let mut out: Vec<[f64; 3]> = Vec::new();
    for e in edges {
        let pts: Vec<[f64; 3]> = match e {
            BoundaryEdge::Line(l) => vec![[l.start.x, l.start.y, z], [l.end.x, l.end.y, z]],
            BoundaryEdge::Polyline(p) => {
                let verts: Vec<([f64; 3], f64)> =
                    p.vertices.iter().map(|v| ([v.x, v.y, z], v.z)).collect();
                match poly(&verts, p.is_closed) {
                    Geom::Line(v) | Geom::Polygon(v) => v,
                    _ => Vec::new(),
                }
            }
            BoundaryEdge::CircularArc(a) => {
                let c = [a.center.x, a.center.y, z];
                if a.counter_clockwise {
                    arc_points(c, a.radius, a.start_angle, a.end_angle)
                } else {
                    // Łuk zgodny z ruchem wskazówek: od −start do −koniec.
                    let mut v = arc_points(c, a.radius, -a.end_angle, -a.start_angle);
                    v.reverse();
                    v
                }
            }
            BoundaryEdge::EllipticArc(a) => {
                let (m, r) = (a.major_axis_endpoint, a.minor_axis_ratio);
                let sign = if a.counter_clockwise { 1.0 } else { -1.0 };
                let (t0, mut t1) = (sign * a.start_angle, sign * a.end_angle);
                if a.counter_clockwise {
                    while t1 <= t0 {
                        t1 += 2.0 * PI;
                    }
                } else {
                    while t1 >= t0 {
                        t1 -= 2.0 * PI;
                    }
                }
                let n = (((t1 - t0).abs() / (2.0 * PI) * 72.0).ceil() as usize).max(4);
                (0..=n)
                    .map(|k| {
                        let (sn, cs) = (t0 + (t1 - t0) * k as f64 / n as f64).sin_cos();
                        [
                            a.center.x + m.x * cs - m.y * r * sn,
                            a.center.y + m.y * cs + m.x * r * sn,
                            z,
                        ]
                    })
                    .collect()
            }
            BoundaryEdge::Spline(sp) => {
                if sp.fit_points.len() >= 2 {
                    sp.fit_points.iter().map(|q| [q.x, q.y, z]).collect()
                } else {
                    sp.control_points.iter().map(|q| [q.x, q.y, z]).collect()
                }
            }
        };
        for q in pts {
            if out
                .last()
                .is_none_or(|l| (l[0] - q[0]).abs() > 1e-9 || (l[1] - q[1]).abs() > 1e-9)
            {
                out.push(q);
            }
        }
    }
    if out.len() > 1 && out.first() == out.last() {
        out.pop();
    }
    out
}

fn v3(p: &[f64; 3]) -> Vector3 {
    Vector3::new(p[0], p[1], p[2])
}

fn map_geom(g: Geom, at: &dyn Fn(&Vector3) -> [f64; 3]) -> Geom {
    let m = |v: Vec<[f64; 3]>| v.iter().map(|p| at(&v3(p))).collect();
    match g {
        Geom::Point(p) => Geom::Point(at(&v3(&p))),
        Geom::Line(v) => Geom::Line(m(v)),
        Geom::Polygon(v) => Geom::Polygon(m(v)),
        Geom::Rings(r) => Geom::Rings(r.into_iter().map(m).collect()),
        Geom::Faces(r) => Geom::Faces(r.into_iter().map(m).collect()),
    }
}

/// Bryły ACIS jako trójkąty z modułu rysującego biblioteki, na warstwie bryły. Bryła wstawiona kilka razy
/// (w blokach) daje osobny obiekt dla każdego wstawienia.
#[cfg(feature = "dwg-solids")]
fn solids(doc: &CadDocument, r: &mut Reader<'_>) {
    use std::collections::HashMap;
    if r.acis.is_empty() {
        return;
    }
    let layer: HashMap<_, String> = r.acis.drain(..).collect();
    // 1 cm w jednostkach rysunku ($INSUNITS: 1 cal, 2 stopa, 4 mm, 5 cm, 6 m; brak: metry jak w układach PL).
    let per_m = match doc.header.insertion_units {
        1 => 39.37,
        2 => 3.281,
        4 => 1000.0,
        5 => 100.0,
        _ => 1.0,
    };
    let tol = Some(0.01 * per_m);
    let scene = acadrust::render::compile(
        doc,
        &acadrust::render::CompileOptions {
            chord_tolerance: tol,
            ..Default::default()
        },
    );
    // (wstawienie, bryła) → (warstwa, trójkąty).
    type Solids<'a> = BTreeMap<(u64, u64), (&'a str, Vec<Vec<[f64; 3]>>)>;
    let mut by: Solids = BTreeMap::new();
    for f in &scene.fills {
        let Some(l) = layer.get(&f.source.handle) else {
            continue;
        };
        let key = (f.source.selection_handle().value(), f.source.handle.value());
        let e = by.entry(key).or_insert_with(|| (l.as_str(), Vec::new()));
        e.1.extend(
            f.triangles
                .as_chunks::<3>()
                .0
                .iter()
                .map(|t| t.iter().map(|v| [v.x, v.y, v.z]).collect()),
        );
    }
    let drawn: std::collections::HashSet<u64> = by.keys().map(|k| k.1).collect();
    let missing = layer.keys().filter(|h| !drawn.contains(&h.value())).count();
    for (_, (l, tris)) in by {
        r.push("3DSOLID", l, Geom::Faces(tris), String::new(), 0.0);
    }
    if missing > 0 {
        *r.report
            .skipped
            .entry("3DSOLID (bez powierzchni)".into())
            .or_default() += missing;
    }
}

/// Czyta DWG z bajtów: obiekty przestrzeni modelu i raport jak przy DXF.
pub fn read(bytes: Vec<u8>) -> Result<(Vec<Entity>, DxfReport), String> {
    if bytes.len() < 6 || !bytes.starts_with(b"AC") {
        return Err("To nie jest rysunek DWG.".into());
    }
    let version = String::from_utf8_lossy(&bytes[..6]).to_string();
    let doc = acadrust::DwgReader::from_stream(Cursor::new(bytes))
        .read()
        .map_err(|e| format!("Nie udało się odczytać rysunku DWG ({version}): {e}"))?;
    let mut r = Reader {
        doc: &doc,
        out: Vec::new(),
        report: DxfReport {
            encoding: "UTF-8",
            ..Default::default()
        },
        acis: Vec::new(),
    };
    let model: Vec<&EntityType> = doc.entities().collect();
    r.walk(model.into_iter(), Place::NONE, 0, None)?;
    #[cfg(feature = "dwg-solids")]
    solids(&doc, &mut r);
    let mut out = r.out;
    let mut report = r.report;
    let all = out.len();
    out.retain(|e| !matches!(&e.geom, Geom::Line(v) if v.len() < 2));
    if out.len() < all {
        report
            .skipped
            .insert("linie z jednego punktu".into(), all - out.len());
    }
    let first = out.iter().find_map(|e| match &e.geom {
        Geom::Point(p) => Some(*p),
        Geom::Line(v) | Geom::Polygon(v) => v.first().copied(),
        Geom::Rings(r) | Geom::Faces(r) => r.first().and_then(|v| v.first()).copied(),
    });
    report.epsg_guess = first
        .and_then(|p| pikieta_crs::guess_epsg(p[0], p[1]))
        .filter(|c| (2176..=2180).contains(c));
    if out.is_empty() && !report.skipped.is_empty() {
        let list: Vec<String> = report
            .skipped
            .iter()
            .map(|(k, v)| format!("{k} {v}"))
            .collect();
        return Err(format!(
            "W rysunku nie ma obiektów do wczytania (pominięte: {}).",
            list.join(", ")
        ));
    }
    report.layers = out
        .iter()
        .map(|e| e.layer.as_str())
        .collect::<std::collections::HashSet<_>>()
        .len();
    Ok((out, report))
}
