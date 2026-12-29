//! Zamiana plików programami GDAL (`ogr2ogr`, `gdal_translate`) zainstalowanego w systemie. GDAL działa jako
//! osobny proces: jego błąd nie zamyka Pikiety, a bez niego program działa jak dotąd, tylko bez tych formatów.

pub mod postgis;

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Duration;

/// Formaty wektorowe czytane przez GDAL, a nie przez Pikietę (`gdb` to katalog).
pub const VECTOR: &[&str] = &["gdb", "dgn", "dwg", "osm", "pbf", "000", "vfk", "sqlite"];
/// Formaty rastrowe.
pub const RASTER: &[&str] = &[
    "img", "ecw", "sid", "jp2", "j2k", "nc", "grb", "grb2", "grib2", "hgt", "bil", "dt2",
];

#[derive(Debug, Clone, PartialEq)]
pub struct Gdal {
    bin: PathBuf,
    /// Np. `3.12.2`.
    pub version: String,
}

/// Co ma powstać.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// Warstwy do GeoPackage.
    Vector,
    /// Raster do GeoTIFF z piramidą (COG).
    Raster,
}

const EXE: &str = if cfg!(windows) { ".exe" } else { "" };

/// Katalogi, w których bywa GDAL: wskazany zmienną `PIKIETA_GDAL`, ze ścieżki systemu i z instalacji QGIS.
fn places() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::env::var_os("PIKIETA_GDAL")
        .map(PathBuf::from)
        .into_iter()
        .collect();
    if let Some(p) = std::env::var_os("PATH") {
        out.extend(std::env::split_paths(&p));
    }
    if cfg!(windows) {
        out.push(r"C:\OSGeo4W\bin".into());
        out.push(r"C:\OSGeo4W64\bin".into());
        for v in ["ProgramFiles", "ProgramFiles(x86)"] {
            let Some(root) = std::env::var_os(v) else {
                continue;
            };
            let Ok(list) = std::fs::read_dir(&root) else {
                continue;
            };
            let mut qgis: Vec<PathBuf> = list
                .flatten()
                .filter(|e| e.file_name().to_string_lossy().starts_with("QGIS"))
                .map(|e| e.path().join("bin"))
                .collect();
            // Najnowsza wersja najpierw.
            qgis.sort();
            out.extend(qgis.into_iter().rev());
        }
    } else {
        for p in [
            "/usr/bin",
            "/usr/local/bin",
            "/opt/homebrew/bin",
            "/Applications/QGIS.app/Contents/MacOS/bin",
            "/Applications/QGIS-LTR.app/Contents/MacOS/bin",
        ] {
            out.push(p.into());
        }
    }
    out
}

impl Gdal {
    /// Katalog z programami GDAL.
    pub fn folder(&self) -> &Path {
        &self.bin
    }
}

/// GDAL w systemie; `None`, gdy go nie ma.
pub fn find() -> Option<Gdal> {
    places().into_iter().find_map(|bin| {
        // Względny wpis w PATH wskazywałby na katalog, z którego uruchomiono program.
        if !bin.is_absolute() || !bin.join(format!("ogr2ogr{EXE}")).is_file() {
            return None;
        }
        let mut g = Gdal {
            bin,
            version: String::new(),
        };
        let out = g.command("ogr2ogr").arg("--version").output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        g.version = text
            .strip_prefix("GDAL ")?
            .split([' ', ',', '"'])
            .next()?
            .to_string();
        Some(g)
    })
}

/// Rozszerzenie małymi literami.
pub fn extension(path: &str) -> String {
    Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

/// Jak zamienić plik o tym rozszerzeniu; `None`, gdy to nie jest format dla GDAL.
pub fn kind_of(path: &str) -> Option<Kind> {
    let e = extension(path.trim_end_matches(['/', '\\']));
    if VECTOR.contains(&e.as_str()) {
        Some(Kind::Vector)
    } else if RASTER.contains(&e.as_str()) {
        Some(Kind::Raster)
    } else {
        None
    }
}

/// Dlaczego nie powstał plik.
enum Failure {
    /// Program skończył się błędem: jego komunikaty.
    Said(Vec<String>),
    Other(String),
}

impl Gdal {
    fn command(&self, program: &str) -> Command {
        let mut c = Command::new(self.bin.join(format!("{program}{EXE}")));
        // Instalacja QGIS na Windows nie ustawia tych zmiennych poza swoją powłoką.
        if let Some(root) = self.bin.parent() {
            for (name, dirs) in [
                ("PROJ_DATA", ["share/proj", "share/proj"]),
                ("GDAL_DATA", ["apps/gdal/share/gdal", "share/gdal"]),
            ] {
                if std::env::var_os(name).is_some() {
                    continue;
                }
                if let Some(d) = dirs.iter().map(|d| root.join(d)).find(|d| d.is_dir()) {
                    c.env(name, d);
                }
            }
        }
        c.env("GDAL_NUM_THREADS", "ALL_CPUS");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // Bez migającego okna konsoli.
            c.creation_flags(0x0800_0000);
        }
        c
    }

    /// Zamienia `from` na nowy plik `to` (`.gpkg` albo `.tif`). Istniejący plik zastępuje dopiero po udanej
    /// zamianie. Zwraca ostrzeżenia GDAL.
    pub fn convert(
        &self,
        from: &str,
        to: &str,
        progress: &dyn Fn(u64, u64, &str),
        stop: &dyn Fn() -> bool,
    ) -> Result<Vec<String>, String> {
        let kind = kind_of(from)
            .ok_or_else(|| format!("Nieobsługiwany rodzaj pliku .{}.", extension(from)))?;
        if !Path::new(from).exists() {
            return Err("Nie ma takiego pliku.".into());
        }
        let want = if kind == Kind::Vector { "gpkg" } else { "tif" };
        if extension(to) != want {
            return Err(format!("Plik wyniku musi mieć rozszerzenie .{want}."));
        }
        let c = match kind {
            Kind::Vector => {
                let mut c = self.command("ogr2ogr");
                // Łuki na odcinki: GeoPackage je przechowa, ale nie każdy program je przeczyta.
                c.args(["-progress", "-f", "GPKG", "-nlt", "CONVERT_TO_LINEAR"]);
                c.arg("-skipfailures");
                c
            }
            Kind::Raster => {
                let mut c = self.command("gdal_translate");
                c.args([
                    "-of",
                    "COG",
                    "-co",
                    "COMPRESS=DEFLATE",
                    "-co",
                    "BIGTIFF=IF_SAFER",
                ]);
                c
            }
        };
        let paths = |c: &mut Command, tmp: &Path| {
            match kind {
                Kind::Vector => c.arg(tmp).arg(from),
                Kind::Raster => c.arg(from).arg(tmp),
            };
        };
        self.produce(c, to, paths, "Zamiana przez GDAL", progress, stop)
            .map_err(|e| match e {
                Failure::Said(notes) => {
                    let why = notes.last().cloned().unwrap_or_default();
                    format!("GDAL nie zamienił pliku: {why}")
                }
                Failure::Other(e) => e,
            })
    }

    /// Uruchamia program piszący do pliku tymczasowego obok `to`, a po powodzeniu podstawia go na miejsce.
    /// `paths` dopisuje do polecenia ścieżki, z tymczasową w miejscu wyniku.
    fn produce(
        &self,
        mut c: Command,
        to: &str,
        paths: impl FnOnce(&mut Command, &Path),
        stage: &str,
        progress: &dyn Fn(u64, u64, &str),
        stop: &dyn Fn() -> bool,
    ) -> Result<Vec<String>, Failure> {
        let target = PathBuf::from(to);
        // Nazwa tymczasowa zachowuje rozszerzenie: po nim GDAL sprawdza format.
        let tmp = target.with_extension(format!("{}.{}", std::process::id(), extension(to)));
        let _ = std::fs::remove_file(&tmp);
        paths(&mut c, &tmp);
        let r = run(&mut c, stage, progress, stop);
        let clean = || {
            let _ = std::fs::remove_file(&tmp);
            for s in ["-wal", "-shm", "-journal", ".aux.xml"] {
                let mut p = tmp.clone().into_os_string();
                p.push(s);
                let _ = std::fs::remove_file(p);
            }
        };
        let (ok, notes) = r.map_err(|e| {
            clean();
            Failure::Other(e)
        })?;
        if !ok || !tmp.is_file() {
            clean();
            return Err(Failure::Said(notes));
        }
        replace(&tmp, &target).map_err(|e| {
            clean();
            Failure::Other(format!("Nie można zapisać pliku: {e}"))
        })?;
        clean();
        Ok(notes)
    }
}

/// Podmienia plik. Windows odmawia, póki poprzedni jest jeszcze otwarty, a zamknięcie warstwy trwa chwilę.
fn replace(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut tries = 0;
    loop {
        match std::fs::rename(from, to) {
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied && tries < 20 => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(100));
            }
            r => return r,
        }
    }
}

/// Uruchamia program, śledzi postęp na wyjściu (`0...10...20`) i kończy go na żądanie.
fn run(
    c: &mut Command,
    stage: &str,
    progress: &dyn Fn(u64, u64, &str),
    stop: &dyn Fn() -> bool,
) -> Result<(bool, Vec<String>), String> {
    let mut child: Child = c
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Nie udało się uruchomić GDAL: {e}"))?;
    let (tx, rx) = std::sync::mpsc::channel::<Vec<u8>>();
    let mut out = child.stdout.take().ok_or("brak wyjścia GDAL")?;
    let reader = std::thread::spawn(move || {
        let mut buf = [0u8; 256];
        while let Ok(n) = out.read(&mut buf) {
            if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
                break;
            }
        }
    });
    let mut err = child.stderr.take().ok_or("brak wyjścia GDAL")?;
    let errors = std::thread::spawn(move || {
        let mut s = Vec::new();
        // Uszkodzony plik potrafi dać miliony ostrzeżeń: reszta jest czytana i odrzucana.
        let _ = err.by_ref().take(200_000).read_to_end(&mut s);
        let _ = std::io::copy(&mut err, &mut std::io::sink());
        String::from_utf8_lossy(&s).into_owned()
    });
    progress(0, 100, stage);
    let mut text = String::new();
    let status = loop {
        if stop() {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Przerwano.".into());
        }
        while let Ok(b) = rx.try_recv() {
            text.push_str(&String::from_utf8_lossy(&b));
        }
        if let Some(p) = percent(&text) {
            progress(p, 100, stage);
        }
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) => std::thread::sleep(Duration::from_millis(60)),
            Err(e) => return Err(e.to_string()),
        }
    };
    let _ = reader.join();
    let notes = errors.join().unwrap_or_default();
    let mut lines: Vec<String> = Vec::new();
    for l in notes.lines().map(str::trim).filter(|l| !l.is_empty()) {
        if !lines.iter().any(|x| x == l) && lines.len() < 20 {
            lines.push(l.into());
        }
    }
    Ok((status.success(), lines))
}

/// Ostatnia liczba z paska postępu `0...10...20...`.
fn percent(text: &str) -> Option<u64> {
    text.split(|c: char| !c.is_ascii_digit())
        .filter_map(|p| p.parse().ok())
        .rfind(|p| *p <= 100)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_and_kinds() {
        assert_eq!(percent("0...10...20..."), Some(20));
        assert_eq!(percent(""), None);
        assert_eq!(kind_of("/a/dane.GDB/"), Some(Kind::Vector));
        assert_eq!(kind_of(r"C:\x\mapa.dgn"), Some(Kind::Vector));
        assert_eq!(kind_of("a.jp2"), Some(Kind::Raster));
        assert_eq!(kind_of("a.gpkg"), None);
    }

    /// Prawdziwa zamiana; bez GDAL w systemie (np. w CI) test nic nie sprawdza.
    #[test]
    fn converts_geodatabase_dgn_and_raster() {
        let Some(g) = find() else {
            eprintln!("nie ma GDAL: pominięte");
            return;
        };
        assert!(g.folder().join(format!("ogr2ogr{EXE}")).is_file());
        let dir = std::env::temp_dir().join(format!("pikieta gdal ł {}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let at = |n: &str| dir.join(n).to_string_lossy().into_owned();
        let src = format!(
            "{}/../pikieta-tools/tests/data/dzialki.fgb",
            env!("CARGO_MANIFEST_DIR")
        );
        let nmt = format!(
            "{}/../pikieta-grid/tests/data/teren.tif",
            env!("CARGO_MANIFEST_DIR")
        );
        let quiet = |c: &mut Command| assert!(c.output().unwrap().status.success());
        quiet(
            g.command("ogr2ogr")
                .args(["-f", "OpenFileGDB", &at("dane.gdb"), &src]),
        );
        quiet(
            g.command("ogr2ogr")
                .args(["-f", "DGN", &at("mapa.dgn"), &src]),
        );
        quiet(
            g.command("gdal_translate")
                .args(["-q", "-of", "HFA", &nmt, &at("nmt.img")]),
        );

        let seen = std::cell::Cell::new(0);
        let go = |a: &str, b: &str| g.convert(&at(a), &at(b), &|p, _, _| seen.set(p), &|| false);
        go("dane.gdb", "dane.gpkg").unwrap();
        go("mapa.dgn", "mapa.gpkg").unwrap();
        go("nmt.img", "nmt.tif").unwrap();
        for f in ["dane.gpkg", "mapa.gpkg", "nmt.tif"] {
            assert!(std::fs::metadata(at(f)).unwrap().len() > 1000, "{f}");
        }
        // Błąd nie rusza istniejącego wyniku i nie zostawia plików tymczasowych.
        std::fs::write(at("zly.dgn"), "to nie jest DGN").unwrap();
        let before = std::fs::read(at("dane.gpkg")).unwrap();
        assert!(go("zly.dgn", "dane.gpkg")
            .unwrap_err()
            .contains("GDAL nie zamienił"));
        assert_eq!(std::fs::read(at("dane.gpkg")).unwrap(), before);
        let stopped = g.convert(&at("dane.gdb"), &at("x.gpkg"), &|_, _, _| {}, &|| true);
        assert_eq!(stopped.unwrap_err(), "Przerwano.");
        assert!(go("dane.gdb", "dane.shp").unwrap_err().contains(".gpkg"));
        let left: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.contains(&std::process::id().to_string()))
            .collect();
        assert!(left.is_empty(), "{left:?}");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
