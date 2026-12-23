//! Warstwy z bazy PostGIS, tylko do odczytu: lista tabel i kopia wybranej tabeli w pliku GeoPackage. Rozmawia
//! z bazą sterownik PostgreSQL z GDAL w osobnym procesie.
//!
//! Hasło idzie do procesu zmienną środowiskową, a nie wierszem poleceń, który widzą inni użytkownicy
//! komputera. Transakcje są z góry ustawione jako tylko do odczytu, więc nawet warunek wpisany przez
//! użytkownika niczego w bazie nie zmieni.

use serde::{Deserialize, Serialize};
use std::process::Command;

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
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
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
        let mut c = g.command("ogr2ogr");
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
    if has("password authentication failed") || has("no password supplied") {
        "Baza odrzuciła użytkownika albo hasło.".into()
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

impl Gdal {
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
        // Lista tabel sterownika rozdziela wpisy przecinkiem, a kolumnę nawiasem, więc te znaki trzeba osłonić.
        let odd = |t: &str| t.chars().any(|c| ",()'\"\\".contains(c) || c.is_control());
        if [&table.schema, &table.name, &table.column]
            .into_iter()
            .any(|t| t.is_empty() || odd(t))
        {
            return Err("Nazwa tabeli albo kolumny ma znaki, których nie obsługuje GDAL.".into());
        }
        let only = format!("{}.{}({})", table.schema, table.name, table.column);
        let mut c = at.command(self, password);
        c.args(["-progress", "-f", "GPKG", "-nlt", "CONVERT_TO_LINEAR"]);
        c.args(["-nln", &table.name]);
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
}
