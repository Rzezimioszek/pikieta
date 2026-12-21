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
/// Warstwa jako plik GeoPackage (jedna tabela obiektów `name`, geometria w układzie `epsg`).
/// SQLite pisze do pliku tymczasowego, który wraca jako bajty.
pub fn write(features: &[Feature], epsg: u32, name: &str) -> Result<Vec<u8>, String> {
    let table = {
        let t: String = name
            .chars()
            .map(|c| {
                if c.is_alphanumeric() || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        if t.is_empty() {
            "warstwa".to_string()
        } else {
            t
        }
    };
    let tmp = std::env::temp_dir().join(format!(
        "pikieta-{}-{}.gpkg",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ));
    let result = (|| -> Result<(), rusqlite::Error> {
        let mut db = Connection::open(&tmp)?;
        db.execute_batch(
            "PRAGMA application_id = 1196444487; PRAGMA user_version = 10300; PRAGMA journal_mode = OFF;
             CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER PRIMARY KEY, organization TEXT NOT NULL,
               organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT);
             CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE,
               description TEXT DEFAULT '', last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
               min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER REFERENCES gpkg_spatial_ref_sys(srs_id));
             CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL,
               srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL,
               CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name));
             INSERT INTO gpkg_spatial_ref_sys VALUES ('Undefined cartesian SRS', -1, 'NONE', -1, 'undefined', NULL);
             INSERT INTO gpkg_spatial_ref_sys VALUES ('Undefined geographic SRS', 0, 'NONE', 0, 'undefined', NULL);",
        )?;
        let wgs = crate::export::prj(4326).unwrap_or_default();
        db.execute(
            "INSERT INTO gpkg_spatial_ref_sys VALUES ('WGS 84 geodetic', 4326, 'EPSG', 4326, ?1, NULL)",
            [&wgs],
        )?;
        if epsg != 4326 && epsg > 0 {
            let def = crate::export::prj(epsg).unwrap_or_else(|| "undefined".into());
            db.execute(
                "INSERT INTO gpkg_spatial_ref_sys VALUES (?1, ?2, 'EPSG', ?2, ?3, NULL)",
                rusqlite::params![format!("EPSG:{epsg}"), epsg, def],
            )?;
        }
        // Kolumny: typ z wartości (liczby całkowite, liczby, tekst; zera wiodące to tekst).
        let mut keys: Vec<String> = Vec::new();
        for f in features {
            for (k, _) in &f.attrs {
                if !keys.iter().any(|x| x.eq_ignore_ascii_case(k))
                    && !k.eq_ignore_ascii_case("fid")
                    && !k.eq_ignore_ascii_case("geom")
                {
                    keys.push(k.clone());
                }
            }
        }
        let kind = |k: &str| {
            let mut t = "INTEGER";
            for v in features
                .iter()
                .filter_map(|f| {
                    f.attrs
                        .iter()
                        .find(|(a, _)| a == k)
                        .map(|(_, v)| v.as_str())
                })
                .filter(|v| !v.is_empty())
            {
                let d = v.trim_start_matches('-');
                if d.len() > 1 && d.starts_with('0') && !d.starts_with("0.") {
                    return "TEXT";
                }
                if t == "INTEGER" && v.parse::<i64>().is_err() {
                    t = "REAL";
                }
                if t == "REAL" && v.parse::<f64>().is_err() {
                    return "TEXT";
                }
            }
            t
        };
        let kinds: Vec<&str> = keys.iter().map(|k| kind(k)).collect();
        let cols: String = keys
            .iter()
            .zip(&kinds)
            .map(|(k, t)| format!(", {} {t}", quote(k)))
            .collect();
        db.execute_batch(&format!(
            "CREATE TABLE {} (fid INTEGER PRIMARY KEY AUTOINCREMENT, geom BLOB{cols});",
            quote(&table)
        ))?;
        let types: std::collections::BTreeSet<&str> = features
            .iter()
            .filter_map(|f| f.geom.as_ref())
            .map(|g| match g {
                Geom::Point(_) => "POINT",
                Geom::MultiPoint(_) => "MULTIPOINT",
                Geom::Lines(l) if l.len() == 1 => "LINESTRING",
                Geom::Lines(_) => "MULTILINESTRING",
                Geom::Polygons(p) if p.len() == 1 => "POLYGON",
                Geom::Polygons(_) => "MULTIPOLYGON",
            })
            .collect();
        let gtype = match types.len() {
            0 => "GEOMETRY",
            1 => types.iter().next().copied().unwrap_or("GEOMETRY"),
            _ if types.iter().all(|t| t.ends_with("POLYGON")) => "MULTIPOLYGON",
            _ if types.iter().all(|t| t.ends_with("LINESTRING")) => "MULTILINESTRING",
            _ if types.iter().all(|t| t.ends_with("POINT")) => "MULTIPOINT",
            _ => "GEOMETRY",
        };
        let z = features
            .iter()
            .filter_map(|f| f.geom.as_ref())
            .any(|g| g.vertices().iter().any(|p| p[2].is_finite()));
        let srs = if epsg > 0 { epsg as i64 } else { -1 };
        let mut env = [
            f64::INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::NEG_INFINITY,
        ];
        let tx = db.transaction()?;
        {
            let marks: String = (0..keys.len()).map(|i| format!(", ?{}", i + 2)).collect();
            let names: String = keys.iter().map(|k| format!(", {}", quote(k))).collect();
            let mut st = tx.prepare(&format!(
                "INSERT INTO {} (geom{names}) VALUES (?1{marks})",
                quote(&table)
            ))?;
            for f in features {
                let blob = f.geom.as_ref().map(|g| {
                    let mut e = [
                        f64::INFINITY,
                        f64::INFINITY,
                        f64::NEG_INFINITY,
                        f64::NEG_INFINITY,
                    ];
                    for p in g.vertices() {
                        e = [
                            e[0].min(p[0]),
                            e[1].min(p[1]),
                            e[2].max(p[0]),
                            e[3].max(p[1]),
                        ];
                    }
                    env = [
                        env[0].min(e[0]),
                        env[1].min(e[1]),
                        env[2].max(e[2]),
                        env[3].max(e[3]),
                    ];
                    // Nagłówek GeoPackage: „GP”, wersja 0, flagi (little endian, prostokąt XY), SRS, prostokąt.
                    let mut b = vec![b'G', b'P', 0, 0b0000_0011];
                    b.extend_from_slice(&(srs as i32).to_le_bytes());
                    for v in [e[0], e[2], e[1], e[3]] {
                        b.extend_from_slice(&v.to_le_bytes());
                    }
                    b.extend_from_slice(&wkb::write(g));
                    b
                });
                let mut values: Vec<rusqlite::types::Value> =
                    vec![blob.map_or(rusqlite::types::Value::Null, rusqlite::types::Value::Blob)];
                for (k, t) in keys.iter().zip(&kinds) {
                    let v = f
                        .attrs
                        .iter()
                        .find(|(a, _)| a == k)
                        .map(|(_, v)| v.as_str())
                        .unwrap_or("");
                    values.push(if v.is_empty() {
                        rusqlite::types::Value::Null
                    } else {
                        match *t {
                            "INTEGER" => v.parse().map_or(
                                rusqlite::types::Value::Text(v.into()),
                                rusqlite::types::Value::Integer,
                            ),
                            "REAL" => v.parse().map_or(
                                rusqlite::types::Value::Text(v.into()),
                                rusqlite::types::Value::Real,
                            ),
                            _ => rusqlite::types::Value::Text(v.into()),
                        }
                    });
                }
                st.execute(rusqlite::params_from_iter(values))?;
            }
        }
        tx.commit()?;
        let (a, b, c, d) = if env[0].is_finite() {
            (Some(env[0]), Some(env[1]), Some(env[2]), Some(env[3]))
        } else {
            (None, None, None, None)
        };
        db.execute(
            "INSERT INTO gpkg_contents (table_name, data_type, identifier, min_x, min_y, max_x, max_y, srs_id) VALUES (?1, 'features', ?1, ?2, ?3, ?4, ?5, ?6)",
            rusqlite::params![table, a, b, c, d, srs],
        )?;
        db.execute(
            "INSERT INTO gpkg_geometry_columns VALUES (?1, 'geom', ?2, ?3, ?4, 0)",
            rusqlite::params![table, gtype, srs, i32::from(z)],
        )?;
        db.close().map_err(|(_, e)| e)?;
        Ok(())
    })();
    let bytes = result
        .map_err(|e| format!("Zapis GeoPackage: {e}."))
        .and_then(|_| std::fs::read(&tmp).map_err(|e| e.to_string()));
    let _ = std::fs::remove_file(&tmp);
    bytes
}
