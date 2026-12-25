//! Kopia tabeli z bazy w GeoPackage: pamięta, skąd pochodzi i jaka była, więc da się policzyć, co się w niej
//! zmieniło, i wysłać do bazy same zmiany. Dane leżą w dwóch zwykłych tabelach pliku: `pikieta_baza` (wiersze
//! z chwili wczytania) i `pikieta_zrodlo` (opis połączenia, bez hasła).

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OptionalExtension};

const BASE: &str = "pikieta_baza";
const SOURCE: &str = "pikieta_zrodlo";

/// Wartość komórki do zapisu w bazie.
#[derive(Debug, Clone, PartialEq)]
pub enum Cell {
    Null,
    Int(i64),
    Real(f64),
    Text(String),
    Bytes(Vec<u8>),
    /// Geometria jako WKB; `None`: pusta.
    Shape(Option<Vec<u8>>),
}

/// Kolumna i jej wartości: dawna (z chwili wczytania) i obecna.
#[derive(Debug, Clone, PartialEq)]
pub struct Change {
    pub column: String,
    pub old: Cell,
    pub new: Cell,
}

/// Numer obiektu i wartości wszystkich jego kolumn.
pub type Whole = (i64, Vec<(String, Cell)>);

/// Różnice między warstwą a jej stanem z chwili wczytania; klucz to numer obiektu w tabeli bazy.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Delta {
    pub changed: Vec<(i64, Vec<Change>)>,
    /// Nowe obiekty: kolumny, które mają wartość.
    pub added: Vec<Vec<(String, Cell)>>,
    /// Usunięte obiekty z dawnymi wartościami.
    pub removed: Vec<Whole>,
    /// Pola dodane w warstwie, których tabela nie ma.
    pub extra: Vec<String>,
}

impl Delta {
    pub fn is_empty(&self) -> bool {
        self.changed.is_empty() && self.added.is_empty() && self.removed.is_empty()
    }
}

fn err(e: rusqlite::Error) -> String {
    format!("GeoPackage: {e}")
}
fn quote(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}
fn open(path: &str) -> Result<Connection, String> {
    // Bez tworzenia: literówka w ścieżce nie zakłada pustego pliku.
    Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(err)
}

/// Zapamiętuje w pliku obecny stan tabeli i opis źródła.
pub fn remember(path: &str, table: &str, source: &str) -> Result<(), String> {
    let mut db = open(path)?;
    let tx = db.transaction().map_err(err)?;
    tx.execute_batch(&format!(
        "DROP TABLE IF EXISTS {BASE}; DROP TABLE IF EXISTS {SOURCE};
         CREATE TABLE {BASE} AS SELECT * FROM {}; CREATE TABLE {SOURCE} (opis TEXT NOT NULL);",
        quote(table)
    ))
    .map_err(err)?;
    tx.execute(&format!("INSERT INTO {SOURCE} VALUES (?1)"), [source])
        .map_err(err)?;
    tx.commit().map_err(err)
}

/// Opis źródła zapisany w pliku; `None`, gdy to zwykły GeoPackage.
pub fn source(path: &str) -> Result<Option<String>, String> {
    let db = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(err)?;
    let there: bool = db
        .query_row(
            "SELECT count(*) = 2 FROM sqlite_master WHERE type = 'table' AND name IN (?1, ?2)",
            [BASE, SOURCE],
            |r| r.get(0),
        )
        .map_err(err)?;
    if !there {
        return Ok(None);
    }
    db.query_row(&format!("SELECT opis FROM {SOURCE}"), [], |r| r.get(0))
        .optional()
        .map_err(err)
}

/// WKB z geometrii GeoPackage: bez nagłówka z układem i prostokątem.
fn wkb(b: &[u8]) -> Option<Vec<u8>> {
    if b.len() < 8 || &b[..2] != b"GP" {
        return None;
    }
    let size = match (b[3] >> 1) & 7 {
        0 => 0,
        1 => 32,
        2 | 3 => 48,
        4 => 64,
        _ => return None,
    };
    (b[3] & 0b1_0000 == 0)
        .then(|| b.get(8 + size..).map(<[u8]>::to_vec))
        .flatten()
}

fn cell(v: ValueRef, shape: bool) -> Cell {
    match v {
        ValueRef::Null if shape => Cell::Shape(None),
        ValueRef::Null => Cell::Null,
        ValueRef::Integer(n) => Cell::Int(n),
        ValueRef::Real(x) => Cell::Real(x),
        ValueRef::Text(t) => Cell::Text(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) if shape => Cell::Shape(wkb(b)),
        ValueRef::Blob(b) => Cell::Bytes(b.to_vec()),
    }
}

/// Co zmieniło się w tabeli od wczytania z bazy.
pub fn delta(path: &str, table: &str) -> Result<Delta, String> {
    let db = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(err)?;
    let columns = |t: &str| -> Result<Vec<(String, bool)>, String> {
        let mut st = db
            .prepare(&format!("PRAGMA table_info({})", quote(t)))
            .map_err(err)?;
        let rows = st
            .query_map([], |r| Ok((r.get(1)?, r.get::<_, i64>(5)? > 0)))
            .map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)
    };
    let now = columns(table)?;
    let before: Vec<String> = columns(BASE)?.into_iter().map(|c| c.0).collect();
    let key =
        now.iter().find(|c| c.1).map(|c| c.0.clone()).ok_or(
            "Warstwa nie ma klucza liczbowego, więc nie da się wskazać jej obiektów w bazie.",
        )?;
    let geometry: String = db
        .query_row(
            "SELECT column_name FROM gpkg_geometry_columns WHERE table_name = ?1",
            [table],
            |r| r.get(0),
        )
        .map_err(err)?;
    let shared: Vec<&String> = now
        .iter()
        .map(|c| &c.0)
        .filter(|c| **c != key && before.contains(c))
        .collect();
    let extra = now
        .iter()
        .map(|c| &c.0)
        .filter(|c| !before.contains(c))
        .cloned()
        .collect();
    let (k, t) = (quote(&key), quote(table));
    let list = |alias: &str| {
        shared
            .iter()
            .map(|c| format!("{alias}.{}", quote(c)))
            .collect::<Vec<_>>()
            .join(", ")
    };
    let is_shape = |c: &str| c == geometry;
    let mut out = Delta {
        extra,
        ..Default::default()
    };
    let n = shared.len();

    let differs: Vec<String> = shared
        .iter()
        .map(|c| format!("n.{0} IS NOT b.{0}", quote(c)))
        .collect();
    if !differs.is_empty() {
        let mut st = db
            .prepare(&format!(
                "SELECT n.{k}, {}, {} FROM {t} n JOIN {BASE} b ON b.{k} = n.{k} WHERE {} ORDER BY 1",
                list("b"),
                list("n"),
                differs.join(" OR ")
            ))
            .map_err(err)?;
        let mut rows = st.query([]).map_err(err)?;
        while let Some(r) = rows.next().map_err(err)? {
            let mut list = Vec::new();
            for (i, c) in shared.iter().enumerate() {
                let old = cell(r.get_ref(1 + i).map_err(err)?, is_shape(c));
                let new = cell(r.get_ref(1 + n + i).map_err(err)?, is_shape(c));
                // Zapis pliku może zmienić sam nagłówek geometrii.
                if old != new {
                    list.push(Change {
                        column: (*c).clone(),
                        old,
                        new,
                    });
                }
            }
            if !list.is_empty() {
                out.changed.push((r.get(0).map_err(err)?, list));
            }
        }
    }
    let alone = |from: &str, other: &str| -> Result<Vec<Whole>, String> {
        let mut st = db
            .prepare(&format!(
                "SELECT a.{k}{}{} FROM {from} a WHERE NOT EXISTS (SELECT 1 FROM {other} o WHERE o.{k} = a.{k}) ORDER BY 1",
                if n > 0 { ", " } else { "" },
                list("a")
            ))
            .map_err(err)?;
        let mut rows = st.query([]).map_err(err)?;
        let mut all = Vec::new();
        while let Some(r) = rows.next().map_err(err)? {
            let mut list = Vec::new();
            for (i, c) in shared.iter().enumerate() {
                list.push((
                    (*c).clone(),
                    cell(r.get_ref(1 + i).map_err(err)?, is_shape(c)),
                ));
            }
            all.push((r.get(0).map_err(err)?, list));
        }
        Ok(all)
    };
    out.added = alone(&t, BASE)?
        .into_iter()
        .map(|(_, v)| {
            v.into_iter()
                .filter(|(_, c)| !matches!(c, Cell::Null | Cell::Shape(None)))
                .collect()
        })
        .collect();
    out.removed = alone(BASE, &t)?;
    Ok(out)
}
