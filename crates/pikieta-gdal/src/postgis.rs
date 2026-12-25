//! Warstwy z bazy PostGIS: lista tabel, kopia wybranej tabeli w pliku GeoPackage, zapis zmian z tej kopii i nowe
//! tabele z warstw. Rozmawia z bazą sterownik PostgreSQL z GDAL w osobnym procesie.
//!
//! Hasło idzie do procesu zmienną środowiskową, a nie wierszem poleceń, który widzą inni użytkownicy
//! komputera. Odczyt ma transakcje z góry ustawione jako tylko do odczytu, więc nawet warunek wpisany przez
//! użytkownika niczego w bazie nie zmieni. Zapis ([`Gdal::postgis_save`]) to jedna transakcja: albo wchodzą
//! wszystkie zmiany, albo żadna, i tylko wtedy, gdy nikt w międzyczasie nie zmienił tych samych wartości.

use serde::{Deserialize, Serialize};
use std::process::Command;

use pikieta_data::origin::{Cell, Delta};

use crate::Gdal;

/// Połączenie bez hasła.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Connection {
    pub host: String,
    pub port: u16,
    pub database: String,
    pub user: String,
    /// `disable`, `prefer`, `require`, `verify-ca` albo `verify-full`.
    pub ssl: String,
}

/// Tabela, widok albo widok zmaterializowany z kolumną geometrii.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Table {
    pub schema: String,
    pub name: String,
    pub column: String,
    /// Rodzaj geometrii z definicji kolumny, np. `MULTIPOLYGON`.
    pub kind: String,
    pub srid: i32,
    /// Szacunek z katalogu bazy; `None`, gdy tabeli jeszcze nie policzono (i dla widoków).
    pub count: Option<u64>,
}

/// Co wczytać z tabeli.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Part {
    /// Prostokąt: zachód, południe, wschód, północ w układzie `epsg`.
    pub bbox: Option<[f64; 4]>,
    pub epsg: u32,
    /// Warunek SQL (treść po WHERE).
    pub filter: String,
}

impl Part {
    /// Warunek dla bazy. Prostokąt jest jego częścią, bo opcję `-spat` programu ogr2ogr sterownik PostgreSQL
    /// pomija bez ostrzeżenia. Rzutowanie nic nie zmienia dla `geometry`, a pozwala czytać też `geography`.
    fn condition(&self, table: &Table) -> Result<String, String> {
        let filter = self.filter.trim();
        let Some(b) = self.bbox else {
            return Ok(filter.into());
        };
        if !b.iter().all(|v| v.is_finite()) || b[0] >= b[2] || b[1] >= b[3] || table.srid <= 0 {
            return Err("Niepoprawny zasięg.".into());
        }
        // Boki prostokąta w innym układzie są krzywe: zagęszczone, żeby nie obciąć brzegu widoku.
        let step = (b[2] - b[0]).max(b[3] - b[1]) / 16.0;
        let area = format!(
            "\"{}\"::geometry && ST_Transform(ST_Segmentize(ST_MakeEnvelope({}, {}, {}, {}, {}), {step}), {})",
            table.column, b[0], b[1], b[2], b[3], self.epsg, table.srid
        );
        // Nowy wiersz: komentarz na końcu warunku użytkownika nie połknie nawiasu.
        Ok(if filter.is_empty() {
            area
        } else {
            format!("{area} AND ({filter}\n)")
        })
    }
}

const SSL: [&str; 5] = ["disable", "prefer", "require", "verify-ca", "verify-full"];

const LIST: &str = "SELECT g.s, g.t, g.c, g.k, g.srid, \
CASE WHEN c.relkind IN ('r','m') AND c.reltuples >= 0 THEN c.reltuples::bigint END AS n \
FROM (SELECT f_table_schema::text s, f_table_name::text t, f_geometry_column::text c, type::text k, srid::int srid FROM geometry_columns \
UNION ALL SELECT f_table_schema::text, f_table_name::text, f_geography_column::text, type::text, srid::int FROM geography_columns) g \
JOIN pg_namespace ns ON ns.nspname = g.s JOIN pg_class c ON c.relname = g.t AND c.relnamespace = ns.oid \
WHERE has_table_privilege(c.oid, 'SELECT') ORDER BY 1, 2, 3";

/// Wartość w napisie połączenia libpq.
fn quoted(v: &str) -> String {
    format!("'{}'", v.replace('\\', "\\\\").replace('\'', "\\'"))
}

impl Connection {
    fn check(&self) -> Result<(), String> {
        let text = [&self.host, &self.database, &self.user];
        if text.iter().any(|t| t.trim().is_empty()) || self.port == 0 {
            return Err("Podaj serwer, port, bazę i użytkownika.".into());
        }
        if text.iter().any(|t| t.chars().any(char::is_control)) || !SSL.contains(&self.ssl.as_str())
        {
            return Err("Niepoprawne dane połączenia z bazą.".into());
        }
        Ok(())
    }

    fn source(&self, more: &str) -> String {
        format!(
            "PG:host={} port={} dbname={} user={} sslmode={}{more}",
            quoted(self.host.trim()),
            self.port,
            quoted(self.database.trim()),
            quoted(self.user.trim()),
            self.ssl
        )
    }

    fn command(&self, g: &Gdal, password: &str) -> Command {
        self.command_for(g, "ogr2ogr", password)
    }

    fn command_for(&self, g: &Gdal, program: &str, password: &str) -> Command {
        let mut c = g.command(program);
        // Bez hasła libpq sprawdzi jeszcze plik haseł użytkownika.
        c.env_remove("PGPASSWORD");
        if !password.is_empty() {
            c.env("PGPASSWORD", password);
        }
        c.env("PGCONNECT_TIMEOUT", "15")
            .env("PGOPTIONS", "-c default_transaction_read_only=on")
            .env("PGCLIENTENCODING", "UTF8")
            // Komunikaty serwera i biblioteki po angielsku: po nich rozpoznaje się przyczynę błędu.
            .env("LC_ALL", "C.UTF-8");
        c
    }
}

/// Przyczyna błędu słowami użytkownika, a gdy nieznana, ostatni komunikat GDAL.
fn explain(notes: &[String]) -> String {
    let all = notes.join("\n");
    let has = |t: &str| all.contains(t);
    if let Some(at) = all.find("PIKIETA_KONFLIKT ") {
        let list = all[at + 17..].lines().next().unwrap_or("").trim();
        return format!("Ktoś zmienił te same obiekty w bazie od czasu wczytania (numery: {list}). Nic nie zapisano. Wczytaj tabelę ponownie i powtórz zmiany tych obiektów.");
    }
    if has("password authentication failed") || has("no password supplied") {
        "Baza odrzuciła użytkownika albo hasło.".into()
    } else if has("permission denied") || has("must be owner") {
        "Użytkownik bazy nie ma prawa zapisu w tym miejscu.".into()
    } else if has("already exists") {
        "Tabela o tej nazwie już jest w bazie. Podaj inną nazwę.".into()
    } else if has("could not translate host name") {
        "Nie ma serwera o tej nazwie.".into()
    } else if has("Connection refused") || has("timeout expired") || has("No route to host") {
        "Serwer nie odpowiada pod tym adresem i portem.".into()
    } else if has("does not exist") && has("database") {
        "Na serwerze nie ma takiej bazy.".into()
    } else if has("geometry_columns") || has("geography_columns") {
        "Ta baza nie ma rozszerzenia PostGIS.".into()
    } else if has("server does not support SSL") || has("certificate") {
        "Nie udało się nawiązać szyfrowanego połączenia z wybranymi ustawieniami SSL.".into()
    } else if has("Unable to find driver")
        || (has("Unable to open datasource") && !has("PQconnectdb"))
    {
        "GDAL w systemie nie obsługuje PostgreSQL. Zainstaluj QGIS albo GDAL ze sterownikiem PostgreSQL.".into()
    } else {
        let last = notes.iter().rfind(|n| n.contains("ERROR")).or(notes.last());
        format!("Błąd bazy: {}", last.cloned().unwrap_or_default())
    }
}

/// Wiersze CSV z cudzysłowami.
fn csv(text: &str) -> Vec<Vec<String>> {
    let (mut rows, mut row, mut cell) = (Vec::new(), Vec::new(), String::new());
    let mut quote = false;
    let mut it = text.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '"' if quote && it.peek() == Some(&'"') => {
                it.next();
                cell.push('"');
            }
            '"' => quote = !quote,
            ',' if !quote => row.push(std::mem::take(&mut cell)),
            '\r' if !quote => {}
            '\n' if !quote => {
                row.push(std::mem::take(&mut cell));
                rows.push(std::mem::take(&mut row));
            }
            c => cell.push(c),
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows
}

/// Nazwa, której nie obsłuży GDAL: lista tabel sterownika rozdziela wpisy przecinkiem, a kolumnę nawiasem.
fn odd(t: &str) -> bool {
    t.is_empty() || t.chars().any(|c| ",()'\"\\".contains(c) || c.is_control())
}

/// Kolumna tabeli w bazie.
#[derive(Debug, Clone, PartialEq)]
struct Column {
    name: String,
    /// Nazwa typu z katalogu (`int4`, `_text`) i zapis typu do rzutowania.
    kind: String,
    cast: String,
    /// Wartość liczy baza.
    generated: bool,
    key: bool,
}

fn ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}
fn text(v: &str) -> String {
    let v = v
        .replace('\0', "")
        .replace('\\', "\\\\")
        .replace('\'', "''");
    format!("E'{v}'")
}
fn bytes(b: &[u8]) -> String {
    use std::fmt::Write;
    let mut s = String::with_capacity(2 * b.len() + 16);
    s.push_str("'\\x");
    b.iter().for_each(|x| {
        let _ = write!(s, "{x:02x}");
    });
    s.push_str("'::bytea");
    s
}

struct Target {
    columns: Vec<Column>,
    geometry: String,
    /// Wielokrotna geometria i liczba wymiarów z definicji kolumny.
    multi: bool,
    dims: u8,
    srid: i32,
}

impl Target {
    fn shape(&self, b: &[u8]) -> String {
        let mut g = format!("ST_GeomFromWKB({}, {})", bytes(b), self.srid.max(0));
        if self.dims == 2 {
            g = format!("ST_Force2D({g})");
        } else if self.dims == 3 {
            g = format!("ST_Force3D({g})");
        }
        if self.multi {
            g = format!("ST_Multi({g})");
        }
        g
    }

    /// Wartość do wpisania; typ dobiera baza z kolumny.
    fn value(&self, c: &Cell) -> String {
        match c {
            Cell::Null | Cell::Shape(None) => "NULL".into(),
            Cell::Int(n) => format!("'{n}'"),
            Cell::Real(x) => format!("'{x}'"),
            Cell::Text(t) => text(t),
            Cell::Bytes(b) => bytes(b),
            Cell::Shape(Some(b)) => self.shape(b),
        }
    }

    /// Warunek „w bazie jest jeszcze wartość z chwili wczytania”. `None` dla typów, których kopia w pliku nie
    /// oddaje dokładnie.
    fn same(&self, column: &Column, old: &Cell) -> Option<String> {
        if column.generated {
            return None;
        }
        let c = ident(&column.name);
        match old {
            Cell::Null | Cell::Shape(None) => return Some(format!("{c} IS NULL")),
            Cell::Shape(Some(b)) => {
                let old = format!("ST_GeomFromWKB({}, {})", bytes(b), self.srid.max(0));
                return Some(format!(
                    "ST_OrderingEquals(ST_CurveToLine({c}::geometry), {old})"
                ));
            }
            Cell::Bytes(b) => return Some(format!("{c} = {}", bytes(b))),
            _ => {}
        }
        let v = self.value(old);
        let k = column.kind.as_str();
        Some(match k {
            "json" | "xml" | "hstore" => return None,
            _ if k.starts_with('_') => return None,
            // Plik trzyma milisekundy, zaokrąglone.
            "timestamp" | "timestamptz" => format!(
                "abs(extract(epoch FROM {c} - {v}::{})) < 0.002",
                column.cast
            ),
            "numeric" | "float8" | "money" => format!("{c}::numeric::float8 = {v}::float8"),
            "bpchar" => format!("rtrim({c}) = rtrim({v})"),
            "text" | "varchar" | "name" | "uuid" => format!("{c}::text = {v}"),
            _ => format!("{c} = {v}::{}", column.cast),
        })
    }

    /// Blok zmian: jedna transakcja, która nic nie zapisuje, gdy ktoś zmienił te same wartości.
    fn script(&self, table: &Table, d: &Delta) -> Result<String, String> {
        let find = |name: &str| {
            self.columns
                .iter()
                .find(|c| c.name == name)
                .ok_or_else(|| format!("Tabela nie ma już kolumny {name}."))
        };
        let key = self.columns.iter().find(|c| c.key).ok_or(
            "Tabela nie ma klucza głównego z jednej liczby całkowitej, więc nie da się zapisać w niej zmian. Zapisz warstwę jako nową tabelę.",
        )?;
        let (t, k) = (
            format!("{}.{}", ident(&table.schema), ident(&table.name)),
            ident(&key.name),
        );
        let mut s =
            String::from("DO $pikieta_zapis$\nDECLARE n bigint; zle bigint[] := '{}';\nBEGIN\n");
        let test = |s: &mut String, id: i64| {
            s.push_str(&format!(
                "GET DIAGNOSTICS n = ROW_COUNT; IF n <> 1 THEN zle := zle || {id}::bigint; END IF;\n"
            ));
        };
        for (id, list) in &d.changed {
            let (mut set, mut when) = (Vec::new(), vec![format!("{k} = {id}")]);
            for c in list {
                let column = find(&c.column)?;
                if column.generated {
                    continue;
                }
                set.push(format!("{} = {}", ident(&c.column), self.value(&c.new)));
                when.extend(self.same(column, &c.old));
            }
            if !set.is_empty() {
                s.push_str(&format!(
                    "UPDATE {t} SET {} WHERE {};\n",
                    set.join(", "),
                    when.join(" AND ")
                ));
                test(&mut s, *id);
            }
        }
        for (id, list) in &d.removed {
            let mut when = vec![format!("{k} = {id}")];
            for (name, old) in list {
                when.extend(self.same(find(name)?, old));
            }
            s.push_str(&format!("DELETE FROM {t} WHERE {};\n", when.join(" AND ")));
            test(&mut s, *id);
        }
        for list in &d.added {
            let (mut names, mut values) = (Vec::new(), Vec::new());
            for (name, v) in list {
                if !find(name)?.generated {
                    names.push(ident(name));
                    values.push(self.value(v));
                }
            }
            s.push_str(&if names.is_empty() {
                format!("INSERT INTO {t} DEFAULT VALUES;\n")
            } else {
                format!(
                    "INSERT INTO {t} ({}) VALUES ({});\n",
                    names.join(", "),
                    values.join(", ")
                )
            });
        }
        s.push_str("IF array_length(zle, 1) > 0 THEN RAISE EXCEPTION 'PIKIETA_KONFLIKT %', array_to_string(zle[1:20], ', '); END IF;\nEND\n$pikieta_zapis$");
        if s.matches("$pikieta_zapis$").count() != 2 {
            return Err("Wartość w warstwie zawiera znacznik używany przy zapisie.".into());
        }
        Ok(s)
    }
}

impl Gdal {
    /// Kolumny tabeli i definicja jej geometrii.
    fn target(&self, at: &Connection, password: &str, table: &Table) -> Result<Target, String> {
        let name = text(&format!("{}.{}", ident(&table.schema), ident(&table.name)));
        let columns = format!(
            "SELECT a.attname::text, t.typname::text, format_type(a.atttypid, a.atttypmod), \
             (a.attgenerated <> '' OR a.attidentity = 'a')::int AS liczona, (i.indrelid IS NOT NULL AND i.indnatts = 1 AND t.typname IN ('int2','int4','int8'))::int AS klucz, \
             COALESCE((SELECT max(g.coord_dimension) FROM (SELECT f_table_schema s, f_table_name t, f_geometry_column c, coord_dimension FROM geometry_columns \
             UNION ALL SELECT f_table_schema, f_table_name, f_geography_column, coord_dimension FROM geography_columns) g \
             WHERE g.s::text = {} AND g.t::text = {} AND g.c::text = a.attname::text), 0) AS wymiary \
             FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid \
             LEFT JOIN pg_index i ON i.indrelid = a.attrelid AND i.indisprimary AND a.attnum = ANY(i.indkey) \
             WHERE a.attrelid = {name}::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum",
            text(&table.schema),
            text(&table.name)
        );
        let rows = self.ask(at, password, &columns)?;
        let dims = rows
            .iter()
            .find(|r| r[0] == table.column)
            .and_then(|r| r.get(5)?.parse().ok())
            .ok_or_else(|| format!("Tabela nie ma już kolumny {}.", table.column))?;
        Ok(Target {
            columns: rows
                .iter()
                .filter(|r| r.len() >= 6)
                .map(|r| Column {
                    name: r[0].clone(),
                    kind: r[1].clone(),
                    cast: r[2].clone(),
                    generated: r[3] == "1",
                    key: r[4] == "1",
                })
                .collect(),
            geometry: table.column.clone(),
            multi: table.kind.starts_with("MULTI"),
            dims,
            srid: table.srid,
        })
    }

    /// Wynik zapytania jako wiersze tekstu.
    fn ask(&self, at: &Connection, password: &str, sql: &str) -> Result<Vec<Vec<String>>, String> {
        let out = at
            .command(self, password)
            .args(["-f", "CSV", "/vsistdout/"])
            .arg(at.source(""))
            .args(["-sql", sql])
            .stdin(std::process::Stdio::null())
            .output()
            .map_err(|e| format!("Nie udało się uruchomić GDAL: {e}"))?;
        if !out.status.success() {
            let notes = String::from_utf8_lossy(&out.stderr);
            let notes: Vec<String> = notes.lines().map(String::from).collect();
            return Err(explain(&notes));
        }
        Ok(csv(&String::from_utf8_lossy(&out.stdout))
            .into_iter()
            .skip(1)
            .collect())
    }

    /// Zapisuje w tabeli zmiany z jej kopii: w jednej transakcji i tylko wtedy, gdy zmieniane wartości są
    /// w bazie takie jak przy wczytaniu.
    pub fn postgis_save(
        &self,
        at: &Connection,
        password: &str,
        table: &Table,
        delta: &Delta,
    ) -> Result<(), String> {
        at.check()?;
        if delta.is_empty() {
            return Ok(());
        }
        let target = self.target(at, password, table)?;
        debug_assert_eq!(target.geometry, table.column);
        let script = target.script(table, delta)?;
        // Skrypt bywa duży, więc idzie plikiem; nazwa jest losowa, a plik znika po zapisie.
        let file = std::env::temp_dir().join(format!(
            "pikieta-{}-{:x}.sql",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos())
        ));
        private(&file, script.as_bytes())?;
        let mut c = at.command_for(self, "ogrinfo", password);
        c.env_remove("PGOPTIONS");
        let out = c
            .arg("-q")
            .arg(at.source(""))
            .args(["-sql", &format!("@{}", file.display())])
            .stdin(std::process::Stdio::null())
            .output();
        let _ = std::fs::remove_file(&file);
        let out = out.map_err(|e| format!("Nie udało się uruchomić GDAL: {e}"))?;
        let notes = String::from_utf8_lossy(&out.stderr);
        // Błąd zapytania nie zawsze zmienia kod wyjścia programu.
        if !out.status.success() || notes.contains("ERROR") {
            let notes: Vec<String> = notes.lines().map(String::from).collect();
            return Err(explain(&notes));
        }
        Ok(())
    }

    /// Nowa tabela w bazie z warstwy pliku GeoPackage; istniejącej tabeli nie rusza.
    #[allow(clippy::too_many_arguments)]
    pub fn postgis_create(
        &self,
        at: &Connection,
        password: &str,
        file: &str,
        layer: &str,
        schema: &str,
        name: &str,
        progress: &dyn Fn(u64, u64, &str),
        stop: &dyn Fn() -> bool,
    ) -> Result<Vec<String>, String> {
        at.check()?;
        if odd(schema) || odd(name) || name.contains('.') || schema.contains('.') {
            return Err(
                "Nazwa schematu i tabeli: bez kropek, przecinków, nawiasów i cudzysłowów.".into(),
            );
        }
        // GDAL dopisałby obiekty do istniejącej tabeli bez pytania.
        let full = text(&format!("{}.{}", ident(schema), ident(name)));
        let there = self.ask(
            at,
            password,
            &format!("SELECT (to_regclass({full}) IS NOT NULL)::int AS jest"),
        )?;
        if there.first().is_none_or(|r| r[0] != "0") {
            return Err("Tabela o tej nazwie już jest w bazie. Podaj inną nazwę.".into());
        }
        let mut c = at.command_for(self, "ogr2ogr", password);
        c.env_remove("PGOPTIONS");
        c.args(["-progress", "-f", "PostgreSQL", "-nlt", "PROMOTE_TO_MULTI"]);
        c.args(["-lco", "GEOMETRY_NAME=geom", "-lco", "FID=id"]);
        c.args(["-lco", "LAUNDER=NO", "-lco", "PRECISION=NO"]);
        // Jedna transakcja: przerwany zapis nie zostawia połowy tabeli.
        c.args(["-gt", "unlimited", "-nln", &format!("{schema}.{name}")]);
        c.arg(at.source("")).arg(file).arg(layer);
        let (ok, notes) = crate::run(&mut c, "Zapis do bazy", progress, stop)?;
        if ok {
            Ok(notes)
        } else {
            Err(explain(&notes))
        }
    }

    /// Tabele z geometrią, które użytkownik może czytać.
    pub fn postgis_tables(&self, at: &Connection, password: &str) -> Result<Vec<Table>, String> {
        at.check()?;
        let out = at
            .command(self, password)
            .args(["-f", "CSV", "/vsistdout/"])
            .arg(at.source(""))
            .args(["-sql", LIST])
            .stdin(std::process::Stdio::null())
            .output()
            .map_err(|e| format!("Nie udało się uruchomić GDAL: {e}"))?;
        if !out.status.success() {
            let notes = String::from_utf8_lossy(&out.stderr);
            let notes: Vec<String> = notes.lines().map(String::from).collect();
            return Err(explain(&notes));
        }
        Ok(csv(&String::from_utf8_lossy(&out.stdout))
            .into_iter()
            .skip(1)
            .filter(|r| r.len() >= 6)
            .map(|r| Table {
                schema: r[0].clone(),
                name: r[1].clone(),
                column: r[2].clone(),
                kind: r[3].to_uppercase(),
                srid: r[4].parse().unwrap_or(0),
                count: r[5].parse().ok(),
            })
            .collect())
    }

    /// Kopiuje tabelę (całą albo część) do nowego pliku GeoPackage; istniejący plik zastępuje dopiero po
    /// udanym odczycie. Zwraca ostrzeżenia GDAL.
    #[allow(clippy::too_many_arguments)]
    pub fn postgis_copy(
        &self,
        at: &Connection,
        password: &str,
        table: &Table,
        part: &Part,
        to: &str,
        progress: &dyn Fn(u64, u64, &str),
        stop: &dyn Fn() -> bool,
    ) -> Result<Vec<String>, String> {
        at.check()?;
        if crate::extension(to) != "gpkg" {
            return Err("Plik wyniku musi mieć rozszerzenie .gpkg.".into());
        }
        if [&table.schema, &table.name, &table.column]
            .into_iter()
            .any(|t| odd(t))
        {
            return Err("Nazwa tabeli albo kolumny ma znaki, których nie obsługuje GDAL.".into());
        }
        let only = format!("{}.{}({})", table.schema, table.name, table.column);
        let mut c = at.command(self, password);
        c.args(["-progress", "-f", "GPKG", "-nlt", "CONVERT_TO_LINEAR"]);
        // Numery obiektów jak w bazie: po nich zapis zmian znajduje wiersze.
        c.args(["-preserve_fid", "-nln", &table.name]);
        let condition = part.condition(table)?;
        if !condition.is_empty() {
            c.args(["-where", &condition]);
        }
        self.produce(
            c,
            to,
            |c, tmp| {
                c.arg(tmp)
                    .arg(at.source(&format!(" tables={}", quoted(&only))));
            },
            "Odczyt z bazy",
            progress,
            stop,
        )
        .map_err(|e| match e {
            crate::Failure::Said(notes) => explain(&notes),
            crate::Failure::Other(e) => e,
        })
    }

    /// Czy GDAL ma sterownik PostgreSQL.
    pub fn has_postgres(&self) -> bool {
        self.command("ogr2ogr")
            .arg("--formats")
            .output()
            .is_ok_and(|o| String::from_utf8_lossy(&o.stdout).contains("PostgreSQL"))
    }
}

/// Plik tymczasowy czytelny tylko dla użytkownika: skrypt zawiera dane z warstwy.
fn private(path: &std::path::Path, data: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    o.open(path)
        .and_then(|mut f| f.write_all(data))
        .map_err(|e| format!("Nie można zapisać pliku: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn local() -> Connection {
        Connection {
            host: "localhost".into(),
            port: 5432,
            database: "gis".into(),
            user: "o'neil".into(),
            ssl: "prefer".into(),
        }
    }

    #[test]
    fn connection_text_and_checks() {
        assert_eq!(
            local().source(" x"),
            r"PG:host='localhost' port=5432 dbname='gis' user='o\'neil' sslmode=prefer x"
        );
        let mut c = local();
        c.ssl = "require host=evil".into();
        assert!(c.check().is_err());
        c = local();
        c.host = " ".into();
        assert!(c.check().is_err());
    }

    #[test]
    fn condition_for_part_of_table() {
        let t = Table {
            schema: "s".into(),
            name: "t".into(),
            column: "geom".into(),
            kind: "POINT".into(),
            srid: 2178,
            count: None,
        };
        let mut p = Part {
            filter: " a = 1 ".into(),
            ..Default::default()
        };
        assert_eq!(p.condition(&t).unwrap(), "a = 1");
        p.bbox = Some([0.0, 0.0, 16.0, 8.0]);
        p.epsg = 2180;
        assert_eq!(
            p.condition(&t).unwrap(),
            "\"geom\"::geometry && ST_Transform(ST_Segmentize(ST_MakeEnvelope(0, 0, 16, 8, 2180), 1), 2178) AND (a = 1\n)"
        );
        p.bbox = Some([f64::NAN, 0.0, 1.0, 1.0]);
        assert!(p.condition(&t).is_err());
    }

    #[test]
    fn reads_csv_and_errors() {
        let r = csv("s,t\r\n\"a \"\"b\"\",c\",d\n1,\n");
        assert_eq!(r, [vec!["s", "t"], vec!["a \"b\",c", "d"], vec!["1", ""]]);
        let e = |t: &str| explain(&[t.to_string()]);
        assert!(e("FATAL:  password authentication failed for user \"x\"").contains("hasło"));
        assert!(e("ERROR:  syntax error at or near \"=\"").contains("syntax error"));
    }

    /// Serwer, którego nie ma: czytelny powód, a hasło nie trafia do komunikatu.
    #[test]
    fn unreachable_server() {
        let Some(g) = crate::find().filter(Gdal::has_postgres) else {
            eprintln!("nie ma GDAL ze sterownikiem PostgreSQL: pominięte");
            return;
        };
        let mut c = local();
        c.host = "127.0.0.1".into();
        c.port = 1;
        let e = g.postgis_tables(&c, "tajne-haslo").unwrap_err();
        assert_eq!(e, "Serwer nie odpowiada pod tym adresem i portem.");
    }

    /// Prawdziwa baza: w CI usługa `postgis`, gdzie indziej zmienna `PIKIETA_POSTGIS` z adresem
    /// `host:port:baza:użytkownik:hasło` do pustej bazy testowej.
    #[test]
    fn reads_real_database() {
        let Ok(at) = std::env::var("PIKIETA_POSTGIS") else {
            eprintln!("nie ma bazy testowej: pominięte");
            return;
        };
        let g = crate::find().expect("test z bazą wymaga GDAL");
        let v: Vec<&str> = at.split(':').collect();
        let c = Connection {
            host: v[0].into(),
            port: v[1].parse().unwrap(),
            database: v[2].into(),
            user: v[3].into(),
            ssl: "disable".into(),
        };
        // Dane wpisuje sam GDAL, zwykłym połączeniem do zapisu.
        let src = format!(
            "{}/../pikieta-tools/tests/data/dzialki.fgb",
            env!("CARGO_MANIFEST_DIR")
        );
        let out = g
            .command("ogr2ogr")
            .env("PGPASSWORD", v[4])
            .args(["-f", "PostgreSQL", "-overwrite", "-nln", "public.działki"])
            .args(["-lco", "GEOMETRY_NAME=geom"])
            .arg(c.source(""))
            .arg(&src)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );

        let e = g.postgis_tables(&c, "zle").unwrap_err();
        assert_eq!(e, "Baza odrzuciła użytkownika albo hasło.");
        let list = g.postgis_tables(&c, v[4]).unwrap();
        let t = list.iter().find(|t| t.name == "działki").unwrap().clone();
        assert_eq!((t.schema.as_str(), t.column.as_str()), ("public", "geom"));
        assert!(t.kind.contains("POLYGON") && t.srid > 0, "{t:?}");

        let dir = std::env::temp_dir().join(format!("pikieta-pg-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let to = dir.join("kopia.gpkg").to_string_lossy().into_owned();
        let copy = |part: &Part, pass: &str| {
            g.postgis_copy(&c, pass, &t, part, &to, &|_, _, _| {}, &|| false)
        };
        let count = || {
            let o = g
                .command("ogr2ogr")
                .args(["-f", "CSV", "/vsistdout/", &to])
                .output()
                .unwrap();
            csv(&String::from_utf8_lossy(&o.stdout)).len() - 1
        };
        copy(&Part::default(), v[4]).unwrap();
        let all = count();
        assert!(all > 1, "{all}");
        let part = |filter: &str| Part {
            filter: filter.into(),
            ..Default::default()
        };
        copy(&part("ogc_fid = 1"), v[4]).unwrap();
        assert_eq!(count(), 1);
        // Prostokąty w innych układach: prawie ta sama liczba obiektów, co przy wycinaniu z pliku źródłowego.
        let mut wrong = Vec::new();
        for (epsg, b) in [
            (2180, [637_000.0, 486_600.0, 637_200.0, 486_750.0]),
            (4326, [21.006542, 52.228382, 21.00953, 52.229681]),
            (2180, [100_000.0, 100_000.0, 100_100.0, 100_100.0]),
            (4326, [15.0, 50.0, 15.01, 50.01]),
            (4326, [0.0, 0.0, 1.0, 1.0]),
        ] {
            let part = Part {
                bbox: Some(b),
                epsg,
                ..Default::default()
            };
            let notes = copy(&part, v[4]);
            let mut o = g.command("ogr2ogr");
            o.args(["-f", "CSV", "/vsistdout/", &src, "-spat"]);
            o.args(b.map(|v| v.to_string()));
            o.args(["-spat_srs", &format!("EPSG:{epsg}")]);
            let o = o.output().unwrap();
            let want = csv(&String::from_utf8_lossy(&o.stdout)).len() - 1;
            // Baza porównuje prostokąty obiektów, więc na brzegu może dodać kilka.
            let extra = if want == 0 { 0 } else { 8 };
            if !(want..=want + extra).contains(&count()) {
                wrong.push(format!(
                    "EPSG:{epsg} {b:?}: {} zamiast {want}, {notes:?}",
                    count()
                ));
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join(" | "));
        let both = Part {
            bbox: Some([637_000.0, 486_600.0, 637_200.0, 486_750.0]),
            epsg: 2180,
            filter: "ogc_fid < 0 -- nic".into(),
        };
        copy(&both, v[4]).unwrap();
        assert_eq!(count(), 0);
        // Błędny warunek i próba zapisu: baza odmawia, a poprzednia kopia zostaje.
        let before = std::fs::read(&to).unwrap();
        assert!(copy(&part("nie ma takiego pola = 1"), v[4]).is_err());
        let write = "ogc_fid IN (SELECT 1 FROM setval(pg_get_serial_sequence('public.\"działki\"', 'ogc_fid'), 999))";
        assert!(copy(&part(write), v[4]).is_err());
        assert_eq!(std::fs::read(&to).unwrap(), before);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Zapis zmian do prawdziwej bazy: zmiana, usunięcie i nowy obiekt, konflikt i brak zapisu przy błędzie.
    #[test]
    fn writes_changes_to_real_database() {
        use pikieta_data::origin;
        let Ok(at) = std::env::var("PIKIETA_POSTGIS") else {
            eprintln!("nie ma bazy testowej: pominięte");
            return;
        };
        let g = crate::find().expect("test z bazą wymaga GDAL");
        let v: Vec<&str> = at.split(':').collect();
        let c = Connection {
            host: v[0].into(),
            port: v[1].parse().unwrap(),
            database: v[2].into(),
            user: v[3].into(),
            ssl: "disable".into(),
        };
        let exec = |sql: &str| {
            let mut o = c.command_for(&g, "ogrinfo", v[4]);
            let o = o
                .env_remove("PGOPTIONS")
                .arg("-q")
                .arg(c.source(""))
                .args(["-sql", sql])
                .output()
                .unwrap();
            let e = String::from_utf8_lossy(&o.stderr);
            assert!(!e.contains("ERROR"), "{e}");
        };
        let one = |sql: &str| g.ask(&c, v[4], sql).unwrap()[0][0].clone();
        exec("DROP TABLE IF EXISTS public.\"zapis ł\"");
        exec("CREATE TABLE public.\"zapis ł\" (nr serial PRIMARY KEY, nazwa text, pow numeric(12,3), ok boolean, dnia date, \
              kiedy timestamptz DEFAULT now(), tagi text[], dwa numeric GENERATED ALWAYS AS (pow * 2) STORED, geom geometry(MultiPolygon, 2180))");
        exec("INSERT INTO public.\"zapis ł\" (nazwa, pow, ok, dnia, tagi, geom) SELECT 'obiekt '\'\\' || i, i * 1.125, i % 2 = 0, DATE '2026-01-01' + i, ARRAY['a', 'b'], \
              ST_Multi(ST_MakeEnvelope(637000 + 10 * i, 487000, 637010 + 10 * i, 487010, 2180)) FROM generate_series(1, 5) i");
        let t = g
            .postgis_tables(&c, v[4])
            .unwrap()
            .into_iter()
            .find(|t| t.name == "zapis ł")
            .unwrap();
        let dir = std::env::temp_dir().join(format!("pikieta-pgw-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let to = dir.join("kopia.gpkg").to_string_lossy().into_owned();
        // Tylko część tabeli: reszta nie może zniknąć z bazy.
        let part = Part {
            filter: "nr > 1".into(),
            ..Default::default()
        };
        let load = || {
            g.postgis_copy(&c, v[4], &t, &part, &to, &|_, _, _| {}, &|| false)
                .unwrap();
            origin::remember(&to, &t.name, "{}").unwrap();
        };
        let edit = |sql: &str| {
            let db = rusqlite::Connection::open(&to).unwrap();
            // Wyzwalacze indeksu przestrzennego potrzebują funkcji GDAL.
            db.execute_batch("DROP TRIGGER IF EXISTS x").unwrap();
            let names: Vec<String> = db
                .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'")
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .map(|x| x.unwrap())
                .collect();
            for n in names {
                db.execute_batch(&format!("DROP TRIGGER \"{n}\"")).unwrap();
            }
            db.execute_batch(sql).unwrap();
        };
        load();
        assert!(origin::delta(&to, &t.name).unwrap().is_empty());
        edit("UPDATE \"zapis ł\" SET nazwa = 'nowa ''nazwa'' \\ ł', pow = 7.5, ok = NULL WHERE nr = 2;
              UPDATE \"zapis ł\" SET geom = (SELECT geom FROM \"zapis ł\" WHERE nr = 5) WHERE nr = 3;
              DELETE FROM \"zapis ł\" WHERE nr = 4;
              INSERT INTO \"zapis ł\" (nazwa, pow, geom) SELECT 'dodany', 1.5, geom FROM \"zapis ł\" WHERE nr = 5;");
        let d = origin::delta(&to, &t.name).unwrap();
        assert_eq!(
            (d.changed.len(), d.added.len(), d.removed.len()),
            (2, 1, 1),
            "{d:?}"
        );
        assert_eq!(
            d.changed[0]
                .1
                .iter()
                .map(|c| c.column.as_str())
                .collect::<Vec<_>>(),
            ["nazwa", "pow", "ok"]
        );
        g.postgis_save(&c, v[4], &t, &d).unwrap();
        assert_eq!(
            one("SELECT string_agg(nr::text, ',' ORDER BY nr) FROM public.\"zapis ł\""),
            "1,2,3,5,6"
        );
        assert_eq!(one("SELECT concat_ws('|', nazwa, pow, ok IS NULL, dwa, tagi) FROM public.\"zapis ł\" WHERE nr = 2"), "nowa 'nazwa' \\ ł|7.500|t|15.000|{a,b}");
        assert_eq!(
            one("SELECT ST_XMin(geom)::int FROM public.\"zapis ł\" WHERE nr = 3"),
            "637050"
        );
        assert_eq!(one("SELECT concat_ws('|', nazwa, kiedy IS NOT NULL) FROM public.\"zapis ł\" WHERE nr = 6"), "dodany|t");

        // Ktoś zmienił ten sam obiekt: nic nie wchodzi, także zmiana innego obiektu.
        load();
        exec("UPDATE public.\"zapis ł\" SET pow = 100 WHERE nr = 3");
        edit("UPDATE \"zapis ł\" SET pow = 1 WHERE nr IN (2, 3)");
        let e = g
            .postgis_save(&c, v[4], &t, &origin::delta(&to, &t.name).unwrap())
            .unwrap_err();
        assert!(e.contains("numery: 3)"), "{e}");
        assert_eq!(one("SELECT string_agg(pow::text, ',' ORDER BY nr) FROM public.\"zapis ł\" WHERE nr IN (2, 3)"), "7.500,100.000");
        // Zmiana innej kolumny tego samego obiektu nie przeszkadza.
        load();
        exec("UPDATE public.\"zapis ł\" SET nazwa = 'cudza' WHERE nr = 3");
        edit("UPDATE \"zapis ł\" SET pow = 2 WHERE nr = 3");
        g.postgis_save(&c, v[4], &t, &origin::delta(&to, &t.name).unwrap())
            .unwrap();
        assert_eq!(
            one("SELECT nazwa || pow FROM public.\"zapis ł\" WHERE nr = 3"),
            "cudza2.000"
        );
        // Błąd typu cofa całość.
        load();
        edit("UPDATE \"zapis ł\" SET nazwa = 'x' WHERE nr = 2; UPDATE \"zapis ł\" SET pow = 1e12 WHERE nr = 5");
        assert!(g
            .postgis_save(&c, v[4], &t, &origin::delta(&to, &t.name).unwrap())
            .unwrap_err()
            .contains("numeric field overflow"));
        assert_eq!(
            one("SELECT count(*) FROM public.\"zapis ł\" WHERE nazwa = 'x'"),
            "0"
        );

        // Nowa tabela z warstwy; drugi raz pod tą samą nazwą odmowa.
        exec("DROP TABLE IF EXISTS public.\"nowa z warstwy\"");
        let create = || {
            g.postgis_create(
                &c,
                v[4],
                &to,
                &t.name,
                "public",
                "nowa z warstwy",
                &|_, _, _| {},
                &|| false,
            )
        };
        create().unwrap();
        assert_eq!(
            one("SELECT count(*) FROM public.\"nowa z warstwy\" WHERE geom IS NOT NULL"),
            "4"
        );
        assert_eq!(
            create().unwrap_err(),
            "Tabela o tej nazwie już jest w bazie. Podaj inną nazwę."
        );
        assert!(g
            .postgis_create(
                &c,
                v[4],
                &to,
                &t.name,
                "public",
                "a.b",
                &|_, _, _| {},
                &|| false
            )
            .is_err());
        exec("DROP TABLE public.\"nowa z warstwy\", public.\"zapis ł\"");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
