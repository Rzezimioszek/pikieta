//! GeoPackage (SQLite): lista warstw i odczyt warstwy, opcjonalnie tylko z prostokąta (indeks
//! R-tree pliku, gdy jest). Tylko aplikacja desktopowa i wiersz poleceń (SQLite z kodu C).

use rusqlite::{types::ValueRef, Connection, OpenFlags};

use crate::model::{Feature, Geom};
use crate::wkb;

#[derive(Debug, Clone, PartialEq)]
pub struct GpkgLayer {
    pub table: String,
    pub geom_column: String,
    pub geom_type: String,
    /// Kod EPSG układu warstwy (0, gdy nieznany).
    pub epsg: u32,
    pub count: i64,
    /// Zasięg z `gpkg_contents` w układzie warstwy: `[min x, min y, max x, max y]`.
    pub extent: Option<[f64; 4]>,
}

fn open(path: &str) -> Result<Connection, String> {
    Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("Nie udało się otworzyć GeoPackage: {e}."))
}

/// Cudzysłowy SQL dla nazwy tabeli albo kolumny.
fn quote(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

/// Warstwy z geometrią.
pub fn layers(path: &str) -> Result<Vec<GpkgLayer>, String> {
    let db = open(path)?;
    let mut st = db
        .prepare(
            "SELECT g.table_name, g.column_name, g.geometry_type_name, \
                    COALESCE(CASE WHEN upper(s.organization) = 'EPSG' THEN s.organization_coordsys_id END, g.srs_id), \
                    c.min_x, c.min_y, c.max_x, c.max_y \
             FROM gpkg_geometry_columns g \
             LEFT JOIN gpkg_spatial_ref_sys s ON s.srs_id = g.srs_id \
             LEFT JOIN gpkg_contents c ON c.table_name = g.table_name",
        )
        .map_err(|_| "To nie jest GeoPackage (brak tabeli gpkg_geometry_columns).".to_string())?;
    let rows = st
        .query_map([], |r| {
            let ext: Option<[f64; 4]> = match (
                r.get::<_, Option<f64>>(4)?,
                r.get::<_, Option<f64>>(5)?,
                r.get::<_, Option<f64>>(6)?,
                r.get::<_, Option<f64>>(7)?,
            ) {
                (Some(a), Some(b), Some(c), Some(d)) => Some([a, b, c, d]),
                _ => None,
            };
            Ok(GpkgLayer {
                table: r.get(0)?,
                geom_column: r.get(1)?,
                geom_type: r.get(2)?,
                epsg: r.get::<_, i64>(3).map(|v| v.max(0) as u32).unwrap_or(0),
                count: 0,
                extent: ext,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(rows.len());
    for mut l in rows {
        l.count = db
            .query_row(
                &format!("SELECT count(*) FROM {}", quote(&l.table)),
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        out.push(l);
    }
    Ok(out)
}

/// Obiekty warstwy (geometria w układzie warstwy); `bbox` `[min x, min y, max x, max y]` w układzie
/// warstwy zawęża odczyt (przez R-tree, gdy plik go ma). `limit` chroni przed zbyt dużą warstwą.
pub fn read(
    path: &str,
    layer: &GpkgLayer,
    bbox: Option<[f64; 4]>,
    limit: usize,
) -> Result<(Vec<Feature>, bool), String> {
    let db = open(path)?;
    let table = quote(&layer.table);
    let gcol = &layer.geom_column;
    // Klucz główny (do złączenia z indeksem R-tree).
    let pk: Option<String> = db
        .prepare(&format!("PRAGMA table_info({table})"))
        .and_then(|mut s| {
            s.query_map([], |r| Ok((r.get::<_, String>(1)?, r.get::<_, i64>(5)?)))?
                .collect::<Result<Vec<_>, _>>()
        })
        .ok()
        .and_then(|cols| cols.into_iter().find(|c| c.1 > 0).map(|c| c.0));
    let rtree = format!("rtree_{}_{}", layer.table, gcol);
    let has_rtree = db
        .query_row(
            "SELECT count(*) FROM sqlite_master WHERE name = ?1",
            [&rtree],
            |r| r.get::<_, i64>(0),
        )
        .unwrap_or(0)
        > 0;
    let sql = match (bbox, &pk, has_rtree) {
        (Some(b), Some(pk), true) => format!(
            "SELECT t.* FROM {table} t JOIN {} r ON r.id = t.{} WHERE r.maxx >= {} AND r.minx <= {} AND r.maxy >= {} AND r.miny <= {} LIMIT {}",
            quote(&rtree),
            quote(pk),
            b[0],
            b[2],
            b[1],
            b[3],
            limit + 1
        ),
        _ => format!("SELECT * FROM {table} LIMIT {}", limit + 1),
    };
    let mut st = db.prepare(&sql).map_err(|e| e.to_string())?;
    let names: Vec<String> = st.column_names().map(|s| s.to_string()).collect();
    let gi = names.iter().position(|n| n.eq_ignore_ascii_case(gcol));
    let mut rows = st.query([]).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    while let Some(r) = rows.next().map_err(|e| e.to_string())? {
        if out.len() >= limit {
            return Ok((out, true));
        }
        let mut geom: Option<Geom> = None;
        let mut attrs = Vec::with_capacity(names.len());
        for (i, n) in names.iter().enumerate() {
            let v = r.get_ref(i).map_err(|e| e.to_string())?;
            if Some(i) == gi {
                if let ValueRef::Blob(b) = v {
                    geom = wkb::read_gpkg(b).map(|g| g.0);
                }
                continue;
            }
            let s = match v {
                ValueRef::Null => continue,
                ValueRef::Integer(x) => x.to_string(),
                ValueRef::Real(x) => x.to_string(),
                ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned(),
                ValueRef::Blob(_) => continue,
            };
            attrs.push((n.clone(), s));
        }
        // Bez indeksu R-tree: filtr prostokąta po geometrii.
        if let (Some(b), Some(g)) = (bbox, &geom) {
            if !(has_rtree && pk.is_some()) {
                let v = g.vertices();
                let inside = v
                    .iter()
                    .any(|p| p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]);
                if !inside {
                    continue;
                }
            }
        }
        out.push(Feature {
            class: layer.table.clone(),
            geom,
            attrs,
        });
    }
    Ok((out, false))
}
