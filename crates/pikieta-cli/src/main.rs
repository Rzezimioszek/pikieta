//! `pikieta`: transformacje układów i obliczenia geodezyjne i analizy warstw z wiersza poleceń.

mod mcp;
mod tools;

use pikieta_calc::{area, azimuth_distance};
use pikieta_core::{rad_to_grad, Point2};
use pikieta_crs::{transform, Crs, Geodetic};
use std::process::ExitCode;

const USAGE: &str = "\
Użycie:
  pikieta transformuj <z EPSG> <do EPSG> <X> <Y>   przeliczenie między układami płaskimi
  pikieta xy <EPSG> <B> <L>                        geodezyjne (stopnie) na płaskie
  pikieta bl <EPSG> <X> <Y>                        płaskie na geodezyjne (stopnie)
  pikieta azymut <Xa> <Ya> <Xb> <Yb>               azymut (grady) i długość
  pikieta pole <X1> <Y1> <X2> <Y2> <X3> <Y3> ...   pole wieloboku ze współrzędnych
  pikieta skala <EPSG> <X> <Y>                     skala odwzorowania i zbieżność południków (grady)
  pikieta redukcja <EPSG> <Xa> <Ya> <Xb> <Yb>      długość z XY, skala odcinka, długość na elipsoidzie
  pikieta pole-elipsoida <EPSG> <X1> <Y1> ...      pole wieloboku zredukowane na elipsoidę
  pikieta narzedzia [nazwa]                        lista narzędzi analizy albo parametry jednego z nich
  pikieta narzedzie <nazwa> --parametr wartość ... --wynik plik [--uklad EPSG] [--nadpisz]
                                                   analiza warstw i rastrów z plików; zamiast nazwy może
                                                   być plik modelu .json, a kilka plików po --warstwa
                                                   daje osobne wyniki: --wynik wyniki/{nazwa}.gpkg
  pikieta mcp                                      serwer MCP dla agentów AI (stdin/stdout)

X to północ, Y to wschód. Układy: 2176-2179 (PL-2000), 2180 (PL-1992), 25833-25835 (UTM).
„transformuj” i narzędzia analizy znają też resztę bazy EPSG, w tym układ 1965: 3120 (strefa 1), 2172-2175
(strefy 2-5). Przeliczenie układu 1965 ma dokładność ok. 1 m, a z siatką korekt GUGiK ok. 2 cm: w zmiennej
PIKIETA_TRANSPOL podaj ścieżkę do pliku PL_grid_001.bin z programu TRANSPOL 2.06. Wynik jest w PL-ETRF2000,
a z PIKIETA_ETRF89=1 w dawnym PL-ETRF89.
Liczby można pisać z kropką albo przecinkiem.";

fn number(s: &str) -> Result<f64, String> {
    s.replace(',', ".")
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite())
        .ok_or_else(|| format!("„{s}” nie jest liczbą"))
}

fn crs(s: &str) -> Result<Crs, String> {
    let code = s
        .strip_prefix("EPSG:")
        .or_else(|| s.strip_prefix("epsg:"))
        .unwrap_or(s);
    code.parse()
        .ok()
        .and_then(Crs::from_epsg)
        .ok_or_else(|| format!("nieobsługiwany układ „{s}”"))
}

/// Kod EPSG dowolnego układu z bazy, nie tylko polskiego.
fn code(s: &str) -> Result<u32, String> {
    s.trim_start_matches("EPSG:")
        .trim_start_matches("epsg:")
        .parse()
        .map_err(|_| format!("nieobsługiwany układ „{s}”"))
}

/// Przeliczenie między układami z bazy EPSG; dla układu 1965 z siatką korekt, gdy jest podana.
pub(crate) fn reproject(p: Point2, from: u32, to: u32) -> Result<Point2, String> {
    if let (Some(a), Some(b)) = (Crs::from_epsg(from), Crs::from_epsg(to)) {
        return Ok(transform(p, a, b));
    }
    if from == to {
        return Ok(p);
    }
    pikieta_data::connect_crs();
    let f = pikieta_crs::between(from, to)
        .ok_or_else(|| format!("nieobsługiwane przeliczenie z EPSG:{from} do EPSG:{to}"))?;
    let [x, y] = f([p.x, p.y]);
    if x.is_finite() && y.is_finite() {
        Ok(Point2::new(x, y))
    } else {
        Err("punkt poza zakresem układu".into())
    }
}

/// Siatka korekt układu 1965 z pliku wskazanego zmienną `PIKIETA_TRANSPOL`.
fn correction() -> Result<(), String> {
    let Some(path) = std::env::var_os("PIKIETA_TRANSPOL").filter(|p| !p.is_empty()) else {
        return Ok(());
    };
    let bytes = std::fs::read(&path)
        .map_err(|e| format!("PIKIETA_TRANSPOL: nie można odczytać pliku: {e}"))?;
    let etrf89 = std::env::var("PIKIETA_ETRF89").is_ok_and(|v| v == "1");
    pikieta_engine::set_correction(Some(&bytes), etrf89)
        .map_err(|e| format!("PIKIETA_TRANSPOL: {e}"))
}

fn numbers(args: &[String]) -> Result<Vec<f64>, String> {
    args.iter().map(|a| number(a)).collect()
}

fn run(args: &[String]) -> Result<String, String> {
    let (command, rest) = args.split_first().ok_or("brak polecenia")?;
    match (command.as_str(), rest) {
        ("narzedzia", []) => Ok(tools::list()),
        ("narzedzia", [name]) => tools::help(name),
        ("narzedzie", [name, args @ ..]) => tools::run(name, args),
        ("transformuj", [from, to, x, y]) => {
            let p = reproject(Point2::new(number(x)?, number(y)?), code(from)?, code(to)?)?;
            Ok(format!("{:.4} {:.4}", p.x, p.y))
        }
        ("xy", [epsg, lat, lon]) => {
            let p = crs(epsg)?.forward(Geodetic::new(number(lat)?, number(lon)?));
            Ok(format!("{:.4} {:.4}", p.x, p.y))
        }
        ("bl", [epsg, x, y]) => {
            let g = crs(epsg)?.inverse(Point2::new(number(x)?, number(y)?));
            Ok(format!("{:.9} {:.9}", g.lat, g.lon))
        }
        ("azymut", coords @ [_, _, _, _]) => {
            let c = numbers(coords)?;
            let (az, d) = azimuth_distance(Point2::new(c[0], c[1]), Point2::new(c[2], c[3]))
                .ok_or("punkty się pokrywają, azymut jest nieokreślony")?;
            Ok(format!("{:.4} {:.4}", rad_to_grad(az), d))
        }
        ("skala", [epsg, x, y]) => {
            let (crs, p) = (crs(epsg)?, Point2::new(number(x)?, number(y)?));
            Ok(format!(
                "{:.8} {:.5}",
                crs.scale(p),
                rad_to_grad(crs.convergence(p))
            ))
        }
        ("redukcja", [epsg, coords @ ..]) if coords.len() == 4 => {
            let (crs, c) = (crs(epsg)?, numbers(coords)?);
            let (a, b) = (Point2::new(c[0], c[1]), Point2::new(c[2], c[3]));
            let (_, d) = azimuth_distance(a, b).ok_or("punkty się pokrywają")?;
            Ok(format!(
                "{:.4} {:.8} {:.4}",
                d,
                crs.line_scale(a, b),
                crs.ellipsoidal_distance(a, b)
            ))
        }
        ("pole-elipsoida", [epsg, coords @ ..]) if coords.len() >= 6 && coords.len() % 2 == 0 => {
            let points: Vec<Point2> = numbers(coords)?
                .chunks(2)
                .map(|c| Point2::new(c[0], c[1]))
                .collect();
            Ok(format!("{:.4}", crs(epsg)?.ellipsoidal_area(&points)))
        }
        ("pole", coords) if coords.len() >= 6 && coords.len() % 2 == 0 => {
            let points: Vec<Point2> = numbers(coords)?
                .chunks(2)
                .map(|c| Point2::new(c[0], c[1]))
                .collect();
            Ok(format!("{:.4}", area(&points)))
        }
        _ => Err(format!(
            "nieznane polecenie albo zła liczba argumentów: {command}"
        )),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() || matches!(args[0].as_str(), "-h" | "--help" | "pomoc") {
        println!("{USAGE}");
        return ExitCode::SUCCESS;
    }
    if let Err(e) = correction() {
        eprintln!("Błąd: {e}");
        return ExitCode::FAILURE;
    }
    if args[0] == "mcp" {
        return match mcp::serve() {
            Ok(()) => ExitCode::SUCCESS,
            Err(e) => {
                eprintln!("Błąd serwera MCP: {e}");
                ExitCode::FAILURE
            }
        };
    }
    match run(&args) {
        Ok(out) => {
            println!("{out}");
            ExitCode::SUCCESS
        }
        // Pomoc do narzędzia jest w `pikieta narzedzia <nazwa>`.
        Err(e) if args[0].starts_with("narzedzi") => {
            eprintln!("Błąd: {e}");
            ExitCode::FAILURE
        }
        Err(e) => {
            eprintln!("Błąd: {e}\n\n{USAGE}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::run;

    fn call(line: &str) -> Result<String, String> {
        let args: Vec<String> = line.split_whitespace().map(String::from).collect();
        run(&args)
    }

    #[test]
    fn other_systems() {
        // GDAL 3.12: PL-1992 → układ 1965 strefa 1 (parametry EPSG, bez siatki).
        let r = call("transformuj 2180 3120 500000 500000").unwrap();
        assert_eq!(r, "5662722.3235 4495222.6037");
        assert!(call("transformuj 2180 999999 1 1").is_err());
    }

    #[test]
    fn commands() {
        assert_eq!(
            call("transformuj 2178 EPSG:2180 5788456.48654 7500833.51239").unwrap(),
            "486757.2095 637382.2044"
        );
        assert_eq!(
            call("xy 2178 52,2297 21,0122").unwrap(),
            "5788456.4865 7500833.5124"
        );
        assert_eq!(
            call("bl 2178 5788456.48654 7500833.51239").unwrap(),
            "52.229700000 21.012200000"
        );
        assert_eq!(call("azymut 0 0 100 100").unwrap(), "50.0000 141.4214");
        assert_eq!(call("pole 0 0 100 0 100 100 0 100").unwrap(), "10000.0000");
        // Warszawa w strefie 7: skala i zbieżność (0,00964377° = 0,01072g) jak w PROJ.
        assert_eq!(
            call("skala 2178 5788456.48654 7500833.51239").unwrap(),
            "0.99992301 0.01072"
        );
        assert_eq!(
            call("redukcja 2178 5788456.49 7500833.51 5788456.49 7501833.51").unwrap(),
            "1000.0000 0.99992302 1000.0770"
        );
        assert_eq!(
            call("pole-elipsoida 2178 5788400 7500800 5788500 7500800 5788500 7500900 5788400 7500900")
                .unwrap(),
            "10001.5400"
        );
    }

    #[test]
    fn errors() {
        assert!(call("transformuj 999999 2180 1 2").is_err());
        assert!(call("azymut 1 1 1 1").is_err());
        assert!(call("azymut 1 1 x 1").is_err());
        assert!(call("pole 0 0 1 1").is_err());
        assert!(call("cokolwiek").is_err());
    }
}
