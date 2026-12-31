//! GeoPackage na komputerze: tabela czytana z dysku po kawałku i zapisywana w miejscu. W pamięci są tylko
//! klucze i prostokąty obiektów, więc rozmiar pliku nie ma znaczenia.

use std::cell::RefCell;

use pikieta_geo::Crs;
use rusqlite::types::{Value as Sql, ValueRef};
use rusqlite::{functions::FunctionFlags, Connection, OpenFlags, OptionalExtension};
use terrio::Geometry;

use crate::export::to_terrio;
use crate::model::{Ctl, Field, Geom, Kind, Row, Value};
use crate::read::{geom, Loaded};
use crate::source::{Class, Source};
use crate::table::Changes;
use crate::Listed;

fn sql(e: rusqlite::Error) -> String {
    format!("GeoPackage: {e}")
}

/// Nazwa tabeli albo kolumny w cudzysłowie SQL.
fn quote(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

fn connect(path: &str) -> Result<Connection, String> {
    Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("Nie udało się otworzyć GeoPackage: {e}"))
}

struct Meta {
    table: String,
    column: String,
    geometry: String,
    srs_id: i64,
    epsg: u32,
    wkt: String,
}

fn metas(db: &Connection) -> Result<Vec<Meta>, String> {
    let mut st = db
        .prepare(
            "SELECT g.table_name, g.column_name, g.geometry_type_name, g.srs_id,
                    CASE WHEN upper(s.organization) = 'EPSG' THEN s.organization_coordsys_id ELSE 0 END,
                    s.definition
             FROM gpkg_geometry_columns g LEFT JOIN gpkg_spatial_ref_sys s ON s.srs_id = g.srs_id
             ORDER BY g.rowid",
        )
        .map_err(|_| "To nie jest GeoPackage (brak tabeli gpkg_geometry_columns).".to_string())?;
    let rows = st
        .query_map([], |r| {
            Ok(Meta {
                table: r.get(0)?,
                column: r.get(1)?,
                geometry: r.get(2)?,
                srs_id: r.get(3)?,
                epsg: r.get::<_, Option<i64>>(4)?.unwrap_or(0).clamp(0, 1 << 24) as u32,
                wkt: r.get::<_, Option<String>>(5)?.unwrap_or_default(),
            })
        })
        .map_err(sql)?;
    rows.collect::<Result<_, _>>().map_err(sql)
}

pub fn list(path: &str) -> Result<Vec<Listed>, String> {
    let db = connect(path)?;
    metas(&db)?
        .into_iter()
        .map(|m| {
            let n: i64 = db
                .query_row(
                    &format!("SELECT count(*) FROM {}", quote(&m.table)),
                    [],
                    |r| r.get(0),
                )
                .map_err(sql)?;
            Ok(Listed {
                name: m.table,
                count: n as usize,
                geometry: m.geometry,
                epsg: m.epsg,
            })
        })
        .collect()
}

/// Rozmiar i data zmiany pliku: wykrywa zmianę przez inny program między otwarciem a zapisem.
type Stamp = (u64, Option<std::time::SystemTime>);

fn stamp(path: &str) -> Stamp {
    std::fs::metadata(path).map_or((0, None), |m| (m.len(), m.modified().ok()))
}

struct Gpkg {
    path: String,
    table: String,
    column: String,
    srs_id: i64,
    key: String,
    fields: Vec<Field>,
    /// Pola dodane po otwarciu: w pliku powstaną przy zapisie.
    extra: Vec<Field>,
    db: RefCell<Connection>,
    keys: Vec<i64>,
    /// Prostokąty z indeksu przestrzennego pliku; `NaN`: brak geometrii.
    boxes: Vec<[f32; 4]>,
    stamp: Stamp,
}

fn kind(declared: &str) -> Kind {
    let d = declared.to_ascii_uppercase();
    let base = d.split('(').next().unwrap_or("").trim();
    match base {
        "BOOLEAN" => Kind::Bool,
        "TINYINT" | "SMALLINT" | "MEDIUMINT" | "INT" | "INTEGER" => Kind::Int,
        "FLOAT" | "DOUBLE" | "REAL" => Kind::Real,
        "DATE" => Kind::Date,
        "DATETIME" => Kind::DateTime,
        "BLOB" => Kind::Blob,
        _ => Kind::Text,
    }
}

fn sql_type(k: Kind) -> &'static str {
    match k {
        Kind::Int => "INTEGER",
        Kind::Real => "REAL",
        Kind::Bool => "BOOLEAN",
        Kind::Date => "DATE",
        Kind::DateTime => "DATETIME",
        Kind::Blob => "BLOB",
        Kind::Text | Kind::Json => "TEXT",
    }
}

fn value(v: ValueRef, kind: Kind) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(x) if kind == Kind::Bool => Value::Bool(x != 0),
        ValueRef::Integer(x) if kind == Kind::Real => Value::Real(x as f64),
        ValueRef::Integer(x) => Value::Int(x),
        ValueRef::Real(x) => Value::Real(x),
        ValueRef::Text(t) => Value::Text(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => Value::Blob(b.to_vec()),
    }
}

fn to_sql(v: &Value) -> Sql {
    match v {
        Value::Null => Sql::Null,
        Value::Int(x) => Sql::Integer(*x),
        Value::Real(x) => Sql::Real(*x),
        Value::Text(s) => Sql::Text(s.clone()),
        Value::Bool(b) => Sql::Integer(i64::from(*b)),
        Value::Blob(b) => Sql::Blob(b.clone()),
    }
}

/// Prostokąt z geometrii GeoPackage: z nagłówka, a gdy go tam nie ma, z wierzchołków.
fn blob_box(b: &[u8]) -> Option<[f64; 4]> {
    if b.len() < 8 || &b[..2] != b"GP" {
        return None;
    }
    let flags = b[3];
    if flags & 0b1_0000 != 0 {
        return None; // pusta geometria
    }
    if (flags >> 1) & 7 != 0 {
        let n = |i: usize| -> Option<f64> {
            let a: [u8; 8] = b.get(8 + i * 8..16 + i * 8)?.try_into().ok()?;
            Some(if flags & 1 == 1 {
                f64::from_le_bytes(a)
            } else {
                f64::from_be_bytes(a)
            })
        };
        let (x0, x1, y0, y1) = (n(0)?, n(1)?, n(2)?, n(3)?);
        return (x0 <= x1).then_some([x0, y0, x1, y1]);
    }
    let (g, _) = Geometry::from_gpkg_wkb(b).ok()?;
    let e = g.bbox()?;
    Some([e.min_x, e.min_y, e.max_x, e.max_y])
}

/// Otwiera tabelę. `None`, gdy nie ma klucza całkowitego (np. widok): taką warstwę czyta się w całości.
pub fn open(path: &str, table: &str, ctl: &Ctl) -> Result<Option<Loaded>, String> {
    let Some((mut source, crs)) = describe(path, table)? else {
        return Ok(None);
    };
    source.scan(ctl)?;
    if source.keys.is_empty() {
        return Err(format!("Warstwa {table} nie ma obiektów."));
    }
    Ok(Some(Loaded {
        classes: vec![Class {
            name: table.into(),
            fields: source.fields.clone(),
            source: Box::new(source),
        }],
        crs,
        notes: Vec::new(),
    }))
}

/// Tabela z polami i układem, jeszcze bez spisu obiektów.
fn describe(path: &str, table: &str) -> Result<Option<(Gpkg, Option<Crs>)>, String> {
    let db = connect(path)?;
    let m = metas(&db)?
        .into_iter()
        .find(|m| m.table == table)
        .ok_or_else(|| format!("W pliku nie ma warstwy {table}."))?;
    let columns: Vec<(String, String, i64)> = {
        let mut st = db
            .prepare(&format!("PRAGMA table_info({})", quote(table)))
            .map_err(sql)?;
        let rows = st
            .query_map([], |r| Ok((r.get(1)?, r.get(2)?, r.get(5)?)))
            .map_err(sql)?;
        rows.collect::<Result<_, _>>().map_err(sql)?
    };
    let pk: Vec<&(String, String, i64)> = columns.iter().filter(|c| c.2 > 0).collect();
    let key = match pk.as_slice() {
        [k] if k.1.eq_ignore_ascii_case("INTEGER") => k.0.clone(),
        _ => return Ok(None),
    };
    let fields: Vec<Field> = columns
        .iter()
        .filter(|c| c.0 != key && !c.0.eq_ignore_ascii_case(&m.column))
        .map(|c| Field {
            name: c.0.clone(),
            kind: kind(&c.1),
        })
        .collect();
    let crs = Crs::epsg(m.epsg)
        .ok()
        .filter(|_| m.epsg != 0)
        .or_else(|| Crs::parse(&m.wkt).ok().map(Crs::identified));
    Ok(Some((
        Gpkg {
            path: path.into(),
            table: table.into(),
            column: m.column,
            srs_id: m.srs_id,
            key,
            fields,
            extra: Vec::new(),
            db: RefCell::new(db),
            keys: Vec::new(),
            boxes: Vec::new(),
            stamp: stamp(path),
        },
        crs,
    )))
}

/// Połączenie do zapisu z funkcjami, które wołają wyzwalacze indeksu przestrzennego GeoPackage.
fn writable(path: &str) -> Result<Connection, String> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|e| format!("Nie można zapisać pliku: {e}"))?;
    db.busy_timeout(std::time::Duration::from_secs(10))
        .map_err(sql)?;
    let flags = FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC;
    for (k, name) in ["ST_MinX", "ST_MinY", "ST_MaxX", "ST_MaxY"]
        .into_iter()
        .enumerate()
    {
        db.create_scalar_function(name, 1, flags, move |ctx| {
            Ok(match ctx.get_raw(0) {
                ValueRef::Blob(b) => blob_box(b).map(|e| e[k]),
                _ => None,
            })
        })
        .map_err(sql)?;
    }
    db.create_scalar_function("ST_IsEmpty", 1, flags, |ctx| {
        Ok(match ctx.get_raw(0) {
            ValueRef::Blob(b) => Some(i64::from(blob_box(b).is_none())),
            _ => None,
        })
    })
    .map_err(sql)?;
    Ok(db)
}

/// Dopisuje obiekty (np. kolejną porcję pobierania) do tabeli pliku i zwraca ich liczbę. Pola dopasowuje po
/// nazwie, brakujące dodaje, a pole, którego typ okazał się za wąski, zamienia na szerszy.
pub fn append(
    path: &str,
    table: &str,
    list: Vec<pikieta_formats::Feature>,
    epsg: u32,
    ctl: &Ctl,
) -> Result<usize, String> {
    let list = list
        .into_iter()
        .map(|mut f| {
            f.class = table.into();
            f
        })
        .collect();
    let new = crate::read::from_features(list, epsg);
    let Some(class) = new.classes.first() else {
        return Ok(0);
    };
    let (mut to, _) = describe(path, table)?.ok_or("Tabela nie ma klucza całkowitego.")?;
    if to.srs_id != i64::from(epsg) {
        return Err("Plik jest w innym układzie współrzędnych niż dopisywane obiekty.".into());
    }
    let mut rows = Vec::with_capacity(class.source.len());
    class.source.each(true, &mut |_, r| {
        rows.push(r.clone());
        Ok(())
    })?;
    let db = writable(path)?;
    let mut place = Vec::with_capacity(class.fields.len());
    for f in &class.fields {
        // Pole o nazwie klucza albo geometrii zapis pierwszej porcji nazwał z przyrostkiem.
        let name = if to.taken(&f.name) {
            format!("{}_1", f.name)
        } else {
            f.name.clone()
        };
        let all = to.fields.len();
        let at = to
            .all_fields()
            .position(|x| x.name.eq_ignore_ascii_case(&name));
        place.push(match at {
            Some(i) if i < all => {
                let was = to.fields[i].kind;
                if let Some(kind) = wider(&db, table, &to.fields[i], f.kind)? {
                    if kind != was {
                        retype(&db, table, &to.fields[i].name, kind)?;
                        to.fields[i].kind = kind;
                    }
                }
                i
            }
            Some(i) => i,
            None => {
                to.extra.push(Field { name, kind: f.kind });
                to.all_fields().count() - 1
            }
        });
    }
    let width = to.all_fields().count();
    let kinds: Vec<Kind> = to.all_fields().map(|f| f.kind).collect();
    for r in &mut rows {
        let mut values = vec![Value::Null; width];
        for (v, &i) in std::mem::take(&mut r.values).into_iter().zip(&place) {
            values[i] = match (v, kinds[i]) {
                (Value::Int(x), Kind::Text) => Value::Text(x.to_string()),
                (Value::Real(x), Kind::Text) => Value::Text(x.to_string()),
                (Value::Int(x), Kind::Real) => Value::Real(x as f64),
                (v, _) => v,
            };
        }
        r.values = values;
    }
    // Rodzaj geometrii z pierwszej porcji mógł być węższy niż to, co przyszło później.
    let declared: String = db
        .query_row(
            "SELECT geometry_type_name FROM gpkg_geometry_columns WHERE lower(table_name) = lower(?1)",
            [table],
            |r| r.get(0),
        )
        .map_err(sql)?;
    let now = crate::export::type_name(&rows);
    if rows.iter().any(|r| r.geom.is_some()) && !declared.eq_ignore_ascii_case(now) {
        let base = |n: &str| n.to_ascii_uppercase().replace("MULTI", "");
        let wide = if base(&declared) == base(now) {
            format!("MULTI{}", base(now))
        } else {
            "GEOMETRY".into()
        };
        if !declared.eq_ignore_ascii_case(&wide) {
            db.execute(
                "UPDATE gpkg_geometry_columns SET geometry_type_name = ?2 WHERE lower(table_name) = lower(?1)",
                [table, &wide],
            )
            .map_err(sql)?;
        }
    }
    drop(db);
    let changes = Changes {
        changed: Vec::new(),
        deleted: Vec::new(),
        added: rows.iter().collect(),
    };
    to.write(&changes, ctl)?;
    Ok(rows.len())
}

/// Typ, który pomieści dotychczasowe i nowe wartości pola; `None`, gdy nowe to same puste.
fn wider(db: &Connection, table: &str, field: &Field, new: Kind) -> Result<Option<Kind>, String> {
    if field.kind == new {
        return Ok(None);
    }
    let (c, t) = (quote(&field.name), quote(table));
    let empty: bool = db
        .query_row(
            &format!("SELECT NOT EXISTS (SELECT 1 FROM {t} WHERE {c} IS NOT NULL)"),
            [],
            |r| r.get(0),
        )
        .map_err(sql)?;
    Ok(Some(match (field.kind, new) {
        _ if empty => new,
        (Kind::Int, Kind::Real) | (Kind::Real, Kind::Int) => Kind::Real,
        _ => Kind::Text,
    }))
}

/// Zamienia typ kolumny razem z wartościami (SQLite nie ma do tego polecenia).
fn retype(db: &Connection, table: &str, column: &str, kind: Kind) -> Result<(), String> {
    let (t, c, tmp) = (
        quote(table),
        quote(column),
        quote(&format!("{column}__nowe")),
    );
    let kind = sql_type(kind);
    db.execute_batch(&format!(
        "BEGIN;
         ALTER TABLE {t} ADD COLUMN {tmp} {kind};
         UPDATE {t} SET {tmp} = CAST({c} AS {kind}) WHERE {c} IS NOT NULL;
         ALTER TABLE {t} DROP COLUMN {c};
         ALTER TABLE {t} RENAME COLUMN {tmp} TO {c};
         COMMIT;"
    ))
    .map_err(|e| {
        let _ = db.execute_batch("ROLLBACK");
        sql(e)
    })
}

impl Gpkg {
    /// Klucze i prostokąty wszystkich obiektów.
    fn scan(&mut self, ctl: &Ctl) -> Result<(), String> {
        let db = self.db.borrow();
        let table = quote(&self.table);
        let total: i64 = db
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .map_err(sql)?;
        let total = total as usize;
        let mut keys: Vec<i64> = Vec::with_capacity(total);
        {
            let key = quote(&self.key);
            let mut st = db
                .prepare(&format!("SELECT {key} FROM {table} ORDER BY {key}"))
                .map_err(sql)?;
            let mut rows = st.query([]).map_err(sql)?;
            while let Some(r) = rows.next().map_err(sql)? {
                ctl.tick(keys.len(), total, "Klucze obiektów")?;
                keys.push(r.get(0).map_err(sql)?);
            }
        }
        let mut boxes = vec![[f32::NAN; 4]; keys.len()];
        let rtree = format!("rtree_{}_{}", self.table, self.column);
        // Indeks liczy się tylko wtedy, gdy plik go deklaruje; porzucony indeks mógłby być nieaktualny.
        let indexed: bool = db
            .query_row(
                "SELECT count(*) > 0 FROM gpkg_extensions WHERE lower(table_name) = lower(?1)
                   AND lower(column_name) = lower(?2) AND extension_name = 'gpkg_rtree_index'
                   AND EXISTS (SELECT 1 FROM sqlite_master WHERE name = ?3)",
                [&self.table, &self.column, &rtree],
                |r| r.get(0),
            )
            .unwrap_or(false);
        let mut n = 0;
        if indexed {
            let mut st = db
                .prepare(&format!(
                    "SELECT id, minx, miny, maxx, maxy FROM {}",
                    quote(&rtree)
                ))
                .map_err(sql)?;
            let mut rows = st.query([]).map_err(sql)?;
            while let Some(r) = rows.next().map_err(sql)? {
                ctl.tick(n, total, "Indeks przestrzenny")?;
                n += 1;
                let id: i64 = r.get(0).map_err(sql)?;
                if let Ok(i) = keys.binary_search(&id) {
                    let mut b = [0f32; 4];
                    for (k, v) in b.iter_mut().enumerate() {
                        *v = r.get::<_, f64>(k + 1).map_err(sql)? as f32;
                    }
                    boxes[i] = b;
                }
            }
        } else {
            let (key, col) = (quote(&self.key), quote(&self.column));
            let mut st = db
                .prepare(&format!("SELECT {col} FROM {table} ORDER BY {key}"))
                .map_err(sql)?;
            let mut rows = st.query([]).map_err(sql)?;
            while let Some(r) = rows.next().map_err(sql)? {
                ctl.tick(n, total, "Zasięgi obiektów")?;
                if let Ok(ValueRef::Blob(b)) = r.get_ref(0) {
                    if let (Some(e), Some(slot)) = (blob_box(b), boxes.get_mut(n)) {
                        *slot = [
                            (e[0] as f32).next_down(),
                            (e[1] as f32).next_down(),
                            (e[2] as f32).next_up(),
                            (e[3] as f32).next_up(),
                        ];
                    }
                }
                n += 1;
            }
        }
        drop(db);
        self.keys = keys;
        self.boxes = boxes;
        Ok(())
    }

    /// Kolumny zapytania: pola, a na końcu geometria, gdy jest potrzebna.
    fn select(&self, geom: bool) -> String {
        let mut cols: Vec<String> = self.fields.iter().map(|f| quote(&f.name)).collect();
        cols.push(if geom {
            quote(&self.column)
        } else {
            "NULL".into()
        });
        format!("SELECT {} FROM {}", cols.join(", "), quote(&self.table))
    }

    fn decode(&self, r: &rusqlite::Row) -> Result<Row, String> {
        let values = self
            .fields
            .iter()
            .enumerate()
            .map(|(i, f)| r.get_ref(i).map(|v| value(v, f.kind)))
            .collect::<Result<_, _>>()
            .map_err(sql)?;
        let mut values: Vec<Value> = values;
        values.resize(self.fields.len() + self.extra.len(), Value::Null);
        let geom = match r.get_ref(self.fields.len()).map_err(sql)? {
            ValueRef::Blob(b) => Geometry::from_gpkg_wkb(b)
                .map_err(|e| format!("Uszkodzona geometria w warstwie {}: {e}", self.table))
                .map(|(g, _)| geom(&g))?,
            _ => None,
        };
        Ok(Row { geom, values })
    }

    /// Pola z pliku i dodane po otwarciu.
    fn all_fields(&self) -> impl Iterator<Item = &Field> {
        self.fields.iter().chain(&self.extra)
    }

    fn write(&self, c: &Changes, ctl: &Ctl) -> Result<(), String> {
        let mut db = writable(&self.path)?;
        let (table, key) = (quote(&self.table), quote(&self.key));
        let total = c.changed.len() + c.deleted.len() + c.added.len();
        let mut done = 0;
        // Wszystko w jednej transakcji: po błędzie albo przerwaniu plik zostaje jak był.
        let tx = db.transaction().map_err(sql)?;
        let blob = |g: &Option<Geom>| {
            g.as_ref().map_or(Sql::Null, |g| {
                Sql::Blob(to_terrio(g).to_gpkg_wkb(self.srs_id as i32))
            })
        };
        for f in &self.extra {
            tx.execute(
                &format!(
                    "ALTER TABLE {table} ADD COLUMN {} {}",
                    quote(&f.name),
                    sql_type(f.kind)
                ),
                [],
            )
            .map_err(sql)?;
        }
        let mut new_box = crate::model::EMPTY;
        for (i, row) in &c.changed {
            ctl.tick(done, total, "Zapis zmian")?;
            done += 1;
            let old = self.row(*i)?;
            let mut sets = Vec::new();
            let mut values = Vec::new();
            for ((f, a), b) in self.all_fields().zip(&old.values).zip(&row.values) {
                if a != b {
                    values.push(to_sql(b));
                    sets.push(format!("{} = ?{}", quote(&f.name), values.len()));
                }
            }
            if old.geom != row.geom {
                values.push(blob(&row.geom));
                sets.push(format!("{} = ?{}", quote(&self.column), values.len()));
                if let Some(b) = row.geom.as_ref().and_then(Geom::bbox) {
                    crate::model::grow(&mut new_box, b);
                }
            }
            if sets.is_empty() {
                continue;
            }
            values.push(Sql::Integer(self.keys[*i]));
            let n = tx
                .execute(
                    &format!(
                        "UPDATE {table} SET {} WHERE {key} = ?{}",
                        sets.join(", "),
                        values.len()
                    ),
                    rusqlite::params_from_iter(values),
                )
                .map_err(sql)?;
            if n != 1 {
                return Err(format!("W pliku nie ma już obiektu {}.", self.keys[*i]));
            }
        }
        for i in &c.deleted {
            ctl.tick(done, total, "Zapis zmian")?;
            done += 1;
            tx.execute(
                &format!("DELETE FROM {table} WHERE {key} = ?1"),
                [self.keys[*i]],
            )
            .map_err(sql)?;
        }
        if !c.added.is_empty() {
            let mut cols: Vec<String> = self.all_fields().map(|f| quote(&f.name)).collect();
            cols.push(quote(&self.column));
            let marks: Vec<String> = (1..=cols.len()).map(|i| format!("?{i}")).collect();
            let mut st = tx
                .prepare(&format!(
                    "INSERT INTO {table} ({}) VALUES ({})",
                    cols.join(", "),
                    marks.join(", ")
                ))
                .map_err(sql)?;
            for row in &c.added {
                ctl.tick(done, total, "Zapis zmian")?;
                done += 1;
                let mut values: Vec<Sql> = row.values.iter().map(to_sql).collect();
                values.push(blob(&row.geom));
                st.execute(rusqlite::params_from_iter(values))
                    .map_err(sql)?;
                if let Some(b) = row.geom.as_ref().and_then(Geom::bbox) {
                    crate::model::grow(&mut new_box, b);
                }
            }
        }
        tx.execute(
            "UPDATE gpkg_contents SET last_change = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE lower(table_name) = lower(?1)",
            [&self.table],
        )
        .map_err(sql)?;
        if new_box[0] <= new_box[2] {
            tx.execute(
                "UPDATE gpkg_contents SET min_x = min(coalesce(min_x, ?2), ?2), min_y = min(coalesce(min_y, ?3), ?3),
                   max_x = max(coalesce(max_x, ?4), ?4), max_y = max(coalesce(max_y, ?5), ?5)
                 WHERE lower(table_name) = lower(?1)",
                rusqlite::params![self.table, new_box[0], new_box[1], new_box[2], new_box[3]],
            )
            .map_err(sql)?;
        }
        tx.commit().map_err(sql)
    }
}

impl Source for Gpkg {
    fn len(&self) -> usize {
        self.keys.len()
    }
    fn id(&self, i: usize) -> String {
        self.keys[i].to_string()
    }
    fn find(&self, id: &str) -> Option<usize> {
        self.keys.binary_search(&id.parse().ok()?).ok()
    }
    fn bbox(&self, i: usize) -> Option<[f64; 4]> {
        let b = self.boxes.get(i)?;
        (!b[0].is_nan()).then(|| b.map(f64::from))
    }
    fn row(&self, i: usize) -> Result<Row, String> {
        let key = self.keys.get(i).ok_or("nie ma takiego obiektu")?;
        let db = self.db.borrow();
        let mut st = db
            .prepare_cached(&format!(
                "{} WHERE {} = ?1",
                self.select(true),
                quote(&self.key)
            ))
            .map_err(sql)?;
        let row = st
            .query_row([key], |r| Ok(self.decode(r)))
            .optional()
            .map_err(sql)?;
        row.ok_or_else(|| format!("W pliku nie ma już obiektu {key}. Wczytaj warstwę ponownie."))?
    }
    fn vertices(&self) -> usize {
        // Z rozmiaru zapisu, bez czytania geometrii: najmniejszy wierzchołek ma 16 bajtów.
        let sum = format!(
            "SELECT sum(length({})) FROM {}",
            quote(&self.column),
            quote(&self.table)
        );
        let bytes: Option<i64> = self
            .db
            .borrow()
            .query_row(&sum, [], |r| r.get(0))
            .unwrap_or(None);
        usize::try_from(bytes.unwrap_or(0) / 16).unwrap_or(0)
    }
    fn each(
        &self,
        geom: bool,
        f: &mut dyn FnMut(usize, &Row) -> Result<(), String>,
    ) -> Result<(), String> {
        let db = self.db.borrow();
        let mut st = db
            .prepare(&format!(
                "{}, {key} FROM {table} ORDER BY {key}",
                self.select(geom).split(" FROM ").next().unwrap_or_default(),
                key = quote(&self.key),
                table = quote(&self.table)
            ))
            .map_err(sql)?;
        let mut rows = st.query([]).map_err(sql)?;
        while let Some(r) = rows.next().map_err(sql)? {
            let key: i64 = r.get(self.fields.len() + 1).map_err(sql)?;
            // Wiersz dodany przez inny program po otwarciu nie ma numeru.
            if let Ok(i) = self.keys.binary_search(&key) {
                f(i, &self.decode(r)?)?;
            }
        }
        Ok(())
    }
    fn add_field(&mut self, field: &Field) {
        self.extra.push(field.clone());
    }
    fn taken(&self, name: &str) -> bool {
        name.eq_ignore_ascii_case(&self.key) || name.eq_ignore_ascii_case(&self.column)
    }
    fn drop_field(&mut self) -> bool {
        self.extra.pop().is_some()
    }
    fn can_save(&self) -> bool {
        std::fs::metadata(&self.path).is_ok_and(|m| !m.permissions().readonly())
    }
    fn save(&mut self, changes: &Changes, ctl: &Ctl) -> Result<(), String> {
        if stamp(&self.path) != self.stamp {
            return Err(
                "Plik zmienił się od otwarcia (inny program?). Wczytaj warstwę ponownie: zmiany zostaną na nią nałożone."
                    .into(),
            );
        }
        self.write(changes, ctl)?;
        self.fields.append(&mut self.extra);
        self.stamp = stamp(&self.path);
        self.scan(&Ctl::NONE)
    }
}
