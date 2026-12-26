//! Serwer MCP (Model Context Protocol): obliczenia Pikiety jako narzędzia dla agentów AI (Claude Code,
//! Claude Desktop, Cursor, VS Code). Rozmowa przez stdin i stdout, po jednym komunikacie JSON-RPC 2.0
//! w wierszu. Klucz API nie jest potrzebny: model daje klient.
//!
//! Konwencje jak w Pikiecie: X to północ, Y wschód, kąty w gradach, długości w metrach.

use std::io::{BufRead, Write};

use pikieta_calc::{
    area, azimuth_distance, distance_intersection, fit_transform, line_intersection, polar,
    traverse, TransformKind, Traverse, TraverseKind,
};
use pikieta_core::{grad_to_rad, rad_to_grad, Point2};
use pikieta_crs::{Crs, Geodetic};
use serde_json::{json, Value};

const PROTOCOL: &str = "2025-06-18";

fn code(v: &Value) -> u32 {
    match v {
        Value::Number(n) => n.as_u64().unwrap_or(0) as u32,
        Value::String(s) => s
            .trim_start_matches("EPSG:")
            .trim_start_matches("epsg:")
            .parse()
            .unwrap_or(0),
        _ => 0,
    }
}

/// Kod dowolnego układu z bazy EPSG.
fn epsg(v: &Value) -> Result<u32, String> {
    Some(code(v))
        .filter(|c| *c > 0)
        .ok_or_else(|| format!("nieobsługiwany układ {v}"))
}

fn crs(v: &Value) -> Result<Crs, String> {
    Crs::from_epsg(code(v)).ok_or_else(|| format!("nieobsługiwany układ {v}; dostępne: 2176–2179 (PL-2000), 2180 (PL-1992), 25833–25835 (UTM)"))
}

fn num(v: &Value, key: &str) -> Result<f64, String> {
    match &v[key] {
        Value::Number(n) => n.as_f64().ok_or_else(|| format!("{key}: zła liczba")),
        Value::String(s) => s
            .replace(',', ".")
            .trim()
            .parse()
            .map_err(|_| format!("{key}: „{s}” nie jest liczbą")),
        Value::Null => Err(format!("brak pola {key}")),
        other => Err(format!("{key}: {other} nie jest liczbą")),
    }
}

fn pt(v: &Value) -> Result<Point2, String> {
    Ok(Point2::new(num(v, "x")?, num(v, "y")?))
}

fn points(v: &Value, key: &str) -> Result<Vec<(String, Point2)>, String> {
    v[key]
        .as_array()
        .ok_or_else(|| format!("{key} musi być listą punktów {{id, x, y}}"))?
        .iter()
        .enumerate()
        .map(|(i, p)| {
            Ok((
                p["id"]
                    .as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| (i + 1).to_string()),
                pt(p)?,
            ))
        })
        .collect()
}

fn r4(v: f64) -> Value {
    // `+ 0.0` zamienia −0 na 0.
    json!((v * 1e4).round() / 1e4 + 0.0)
}

fn xy(p: Point2) -> Value {
    json!({ "x": r4(p.x), "y": r4(p.y) })
}

/// Opis narzędzi: obliczenia i analizy warstw z rejestru `pikieta-tools`.
fn tools() -> Value {
    let mut all = calculations();
    if let Value::Array(a) = &mut all {
        a.extend(crate::tools::mcp_tools());
    }
    all
}

/// Obliczenia geodezyjne (nazwa, opis, schemat wejścia).
fn calculations() -> Value {
    let point = json!({ "type": "object", "properties": { "id": { "type": "string" }, "x": { "type": "number", "description": "X (północ) [m]" }, "y": { "type": "number", "description": "Y (wschód) [m]" } }, "required": ["x", "y"] });
    let measured = json!({ "type": "object", "properties": { "id": { "type": "string" }, "x": { "type": "number" }, "y": { "type": "number" }, "h": { "type": "number" }, "kod": { "type": "string" } }, "required": ["x", "y"] });
    let epsg = json!({ "type": "integer", "description": "EPSG: 2176–2179 PL-2000 strefy 5–8, 2180 PL-1992, 25833–25835 UTM" });
    let any = json!({ "type": "integer", "description": "EPSG: 2176–2179 PL-2000 strefy 5–8, 2180 PL-1992, 3120 układ 1965 strefa 1, 2172–2175 układ 1965 strefy 2–5, inne z bazy EPSG" });
    json!([
        {
            "name": "przelicz_uklad",
            "description": "Przelicza punkty między układami: polskimi (PL-2000 strefy 5–8, PL-1992, UTM), układem 1965 (EPSG 3120, 2172–2175 dla stref 1–5) i innymi z bazy EPSG. X północ, Y wschód.",
            "inputSchema": { "type": "object", "properties": { "z_epsg": any, "do_epsg": any, "punkty": { "type": "array", "items": point } }, "required": ["z_epsg", "do_epsg", "punkty"] }
        },
        {
            "name": "na_geodezyjne",
            "description": "Współrzędne płaskie na geodezyjne B, L (stopnie dziesiętne, GRS80/ETRF2000).",
            "inputSchema": { "type": "object", "properties": { "epsg": epsg, "punkty": { "type": "array", "items": point } }, "required": ["epsg", "punkty"] }
        },
        {
            "name": "na_plaskie",
            "description": "Współrzędne geodezyjne B, L (stopnie dziesiętne) na płaskie w układzie EPSG.",
            "inputSchema": { "type": "object", "properties": { "epsg": epsg, "punkty": { "type": "array", "items": { "type": "object", "properties": { "id": { "type": "string" }, "b": { "type": "number" }, "l": { "type": "number" } }, "required": ["b", "l"] } } }, "required": ["epsg", "punkty"] }
        },
        {
            "name": "azymut_dlugosc",
            "description": "Azymut (grady) i długość odcinka A→B; z podanym EPSG także skala odwzorowania odcinka i długość na elipsoidzie.",
            "inputSchema": { "type": "object", "properties": { "a": point, "b": point, "epsg": epsg }, "required": ["a", "b"] }
        },
        {
            "name": "pole",
            "description": "Pole i obwód wieloboku ze współrzędnych wierzchołków (po kolei); z EPSG także pole na elipsoidzie.",
            "inputSchema": { "type": "object", "properties": { "punkty": { "type": "array", "items": point, "minItems": 3 }, "epsg": epsg }, "required": ["punkty"] }
        },
        {
            "name": "biegunowe",
            "description": "Punkty metodą biegunową ze stanowiska: azymut nawiązania z punktu nawiązania albo podany wprost, kąt od nawiązania (grady, w prawo) i długość pozioma.",
            "inputSchema": { "type": "object", "properties": {
                "stanowisko": point, "nawiazanie": point,
                "azymut_nawiazania": { "type": "number", "description": "Gdy brak punktu nawiązania [grady]" },
                "pomiary": { "type": "array", "items": { "type": "object", "properties": { "id": { "type": "string" }, "kat": { "type": "number" }, "dlugosc": { "type": "number" } }, "required": ["kat", "dlugosc"] } }
            }, "required": ["stanowisko", "pomiary"] }
        },
        {
            "name": "ciag_poligonowy",
            "description": "Ciąg poligonowy z wyrównaniem przybliżonym: dwustronnie nawiązany (rodzaj nawiazany: punkty wstecz, poczatek, koniec, wprzod), zamknięty (zamkniety) albo wiszący (wiszacy). Kąty lewe w gradach (prawe z katy_prawe), długości w metrach.",
            "inputSchema": { "type": "object", "properties": {
                "rodzaj": { "type": "string", "enum": ["nawiazany", "zamkniety", "wiszacy"] },
                "wstecz": point, "poczatek": point, "koniec": point, "wprzod": point,
                "katy": { "type": "array", "items": { "type": "number" } },
                "dlugosci": { "type": "array", "items": { "type": "number" } },
                "katy_prawe": { "type": "boolean" }
            }, "required": ["rodzaj", "wstecz", "poczatek", "katy", "dlugosci"] }
        },
        {
            "name": "transformacja",
            "description": "Transformacja płaska Helmerta albo afiniczna z punktów dostosowania (MNK), z odchyłkami i m0; przelicza punkty, opcjonalnie z korektą Hausbrandta.",
            "inputSchema": { "type": "object", "properties": {
                "metoda": { "type": "string", "enum": ["helmert", "afiniczna"] },
                "dostosowanie": { "type": "array", "items": { "type": "object", "properties": { "id": { "type": "string" }, "xp": { "type": "number" }, "yp": { "type": "number" }, "xw": { "type": "number" }, "yw": { "type": "number" } }, "required": ["xp", "yp", "xw", "yw"] }, "description": "xp, yp w układzie pierwotnym; xw, yw we wtórnym" },
                "punkty": { "type": "array", "items": point },
                "hausbrandt": { "type": "boolean" }
            }, "required": ["metoda", "dostosowanie"] }
        },
        {
            "name": "wciecie_liniowe",
            "description": "Wcięcie liniowe: oba punkty przecięcia okręgów o środkach A, B i promieniach da, db (lewy i prawy względem A→B).",
            "inputSchema": { "type": "object", "properties": { "a": point, "b": point, "da": { "type": "number" }, "db": { "type": "number" } }, "required": ["a", "b", "da", "db"] }
        },
        {
            "name": "przeciecie_prostych",
            "description": "Punkt przecięcia prostych A–B i C–D.",
            "inputSchema": { "type": "object", "properties": { "a": point, "b": point, "c": point, "d": point }, "required": ["a", "b", "c", "d"] }
        },
        {
            "name": "wyrownanie_sieci",
            "description": "Wyrównanie ścisłe sieci poziomej metodą najmniejszych kwadratów z kierunków, kątów, długości, wektorów i pozycji GNSS. Punkty stałe (staly=true) nawiązują sieć, bez nich wyrównanie jest swobodne i wszystkie punkty muszą mieć współrzędne przybliżone. Wynik: współrzędne, błędy średnie i elipsy [m], poprawki v [cc, mm], części nadliczbowe r, poprawki standaryzowane w (ponad 3,29: podejrzenie błędu grubego; podejrzana to numer obserwacji), m0 z przedziałem 95%.",
            "inputSchema": { "type": "object", "properties": {
                "punkty": { "type": "array", "items": { "type": "object", "properties": { "id": { "type": "string" }, "x": { "type": "number" }, "y": { "type": "number" }, "h": { "type": "number" }, "staly": { "type": "boolean" } }, "required": ["id"] }, "description": "punkty stałe i znane przybliżenia; pozostałe punkty biorą się z obserwacji; h [m] potrzebne tylko wektorom GNSS" },
                "wektory": { "type": "array", "items": { "type": "object", "properties": { "od": { "type": "string" }, "do": { "type": "string" }, "d": { "type": "array", "items": { "type": "number" } }, "s": { "type": "array", "items": { "type": "number" } }, "cov": { "type": "array", "items": { "type": "number" } } }, "required": ["od", "do", "d"] }, "description": "wektory GNSS: d = [dX, dY, dZ] geocentryczne [m], s = 3 błędy średnie [m] albo cov = [xx, xy, xz, yy, yz, zz] [m²]; wymagają epsg" },
                "pozycje": { "type": "array", "items": { "type": "object", "properties": { "id": { "type": "string" }, "x": { "type": "number" }, "y": { "type": "number" }, "mm": { "type": "number" } }, "required": ["id", "x", "y"] }, "description": "współrzędne z RTK albo RTN jako obserwacje, mm: błąd średni współrzędnej" },
                "gnss_dopasuj": { "type": "boolean", "description": "wyznacza obrót i skalę wektorów względem punktów stałych" },
                "geoida": { "type": "number", "description": "odstęp quasi-geoidy od elipsoidy [m], domyślnie 34" },
                "obserwacje": { "type": "array", "items": { "type": "object", "properties": { "st": { "type": "string" }, "cel": { "type": "string" }, "kierunek": { "type": "number" }, "dlugosc": { "type": "number" }, "seria": { "type": "string" }, "wstecz": { "type": "string" }, "kat": { "type": "number" } }, "required": ["st", "cel"] }, "description": "kierunek: odczyt koła [g]; kat: w prawo od punktu wstecz do celu [g]; dlugosc pozioma [m]; seria: osobna orientacja na tym samym stanowisku" },
                "bledy": { "type": "object", "properties": { "kierunek_cc": { "type": "number" }, "dlugosc_mm": { "type": "number" }, "ppm": { "type": "number" }, "gnss_mm": { "type": "number" }, "gnss_ppm": { "type": "number" }, "gnss_mnoznik": { "type": "number" }, "pozycja_mm": { "type": "number" } }, "description": "błędy średnie; domyślnie 10 cc, 5 mm, 0 mm/km, wektor bez własnej dokładności 5 mm + 1 mm/km, pozycja 20 mm; gnss_mnoznik powiększa podane błędy wektorów" },
                "epsg": { "type": ["integer", "string"], "description": "układ punktów: włącza redukcję odwzorowawczą długości, potrzebny wektorom GNSS" }
            } }
        },
        {
            "name": "wyrownanie_niwelacji",
            "description": "Wyrównanie ścisłe sieci niwelacyjnej metodą najmniejszych kwadratów. Wynik: wysokości i błędy średnie [m], poprawki [mm], poprawki standaryzowane, m0. Bez reperu stałego sieć jest swobodna.",
            "inputSchema": { "type": "object", "properties": {
                "repery": { "type": "array", "items": { "type": "object", "properties": { "id": { "type": "string" }, "h": { "type": "number" }, "staly": { "type": "boolean" } }, "required": ["id"] } },
                "odcinki": { "type": "array", "items": { "type": "object", "properties": { "od": { "type": "string" }, "do": { "type": "string" }, "dh": { "type": "number" }, "km": { "type": "number" } }, "required": ["od", "do", "dh"] }, "description": "dh [m] od punktu od do punktu do; km długość odcinka (bez niej 1)" },
                "mm_km": { "type": "number", "description": "błąd średni na kilometr niwelacji, domyślnie 5 mm" }
            }, "required": ["odcinki"] }
        },
        {
            "name": "srednie",
            "description": "Średnie współrzędne z powtórzonych pomiarów (punkty o tym samym id): średnia, błędy średnie średniej mx, my, mh [m], odległości pomiarów od średniej i numery pomiarów poza tolerancją.",
            "inputSchema": { "type": "object", "properties": { "punkty": { "type": "array", "items": measured }, "tolerancja": { "type": "number", "description": "położenie [m]" }, "tolerancja_h": { "type": "number" } }, "required": ["punkty"] }
        },
        {
            "name": "porownanie",
            "description": "Porównanie dwóch zbiorów punktów, różnice b − a [m]: według numeru albo najbliższego położenia w promieniu. Ocena: średnie różnice, ml i mh (średnie kwadratowe), mp (błąd położenia punktu przy równej dokładności obu pomiarów), największa różnica.",
            "inputSchema": { "type": "object", "properties": { "a": { "type": "array", "items": measured }, "b": { "type": "array", "items": measured }, "wedlug": { "type": "string", "enum": ["numer", "polozenie"] }, "promien": { "type": "number" } }, "required": ["a", "b"] }
        },
        {
            "name": "punkt_ukryty",
            "description": "Punkt niedostępny dla lustra. sposob=tyczka: lustra a i b (bliższe punktu) z h, do_punktu [m] od b, ab: nominalna odległość luster do kontroli. sposob=mimosrod: stanowisko, cel i przesunięcia dalej, w_prawo, wyzej [m], patrząc ze stanowiska.",
            "inputSchema": { "type": "object", "properties": { "sposob": { "type": "string", "enum": ["tyczka", "mimosrod"] }, "a": measured, "b": measured, "do_punktu": { "type": "number" }, "ab": { "type": "number" }, "stanowisko": measured, "cel": measured, "dalej": { "type": "number" }, "w_prawo": { "type": "number" }, "wyzej": { "type": "number" } }, "required": ["sposob"] }
        },
        {
            "name": "dziennik",
            "description": "Średnie z dziennika pomiarów: kierunki, kąty zenitalne [g] i odległości z obu położeń lunety i serii, podwójna kolimacja, błąd indeksu, błąd kierunku. Dane jako odczyty albo tekst pliku Leica GSI, Sokkia SDR lub tabeli z nagłówkiem.",
            "inputSchema": { "type": "object", "properties": { "tekst": { "type": "string" }, "odczyty": { "type": "array", "items": { "type": "object", "properties": { "st": { "type": "string" }, "seria": { "type": "string" }, "cel": { "type": "string" }, "hi": { "type": "number" }, "hc": { "type": "number" }, "hz": { "type": "number" }, "v": { "type": "number", "description": "kąt zenitalny, w drugim położeniu ponad 200" }, "s": { "type": "number", "description": "odległość skośna" }, "kod": { "type": "string" } } } } } }
        },
        {
            "name": "czytaj_wykaz",
            "description": "Odczyt tekstowego wykazu współrzędnych (numer X Y [H] [kod], separatory dowolne, przecinek albo kropka dziesiętna) do listy punktów; kolejność YX z yx=true.",
            "inputSchema": { "type": "object", "properties": { "tekst": { "type": "string" }, "yx": { "type": "boolean" } }, "required": ["tekst"] }
        }
    ])
}

fn call(name: &str, a: &Value) -> Result<Value, String> {
    match name {
        "przelicz_uklad" => {
            let (from, to) = (epsg(&a["z_epsg"])?, epsg(&a["do_epsg"])?);
            let out: Vec<Value> = points(a, "punkty")?
                .into_iter()
                .map(|(id, p)| {
                    let q = crate::reproject(p, from, to).map_err(|e| format!("{id}: {e}"))?;
                    Ok(json!({ "id": id, "x": r4(q.x), "y": r4(q.y) }))
                })
                .collect::<Result<_, String>>()?;
            let mut result = json!({ "uklad": to, "punkty": out });
            let of_1965 = |c| pikieta_geo::pl1965::zone_of(c).is_some();
            if (of_1965(from) || of_1965(to)) && !pikieta_geo::pl1965::loaded() {
                result["uwaga"] = json!("Przeliczenie układu 1965 bez siatki korekt GUGiK: dokładność ok. 1 m. Siatkę podaje zmienna PIKIETA_TRANSPOL.");
            }
            Ok(result)
        }
        "na_geodezyjne" => {
            let c = crs(&a["epsg"])?;
            let out: Vec<Value> = points(a, "punkty")?
                .into_iter()
                .map(|(id, p)| {
                    let g = c.inverse(p);
                    json!({ "id": id, "b": (g.lat * 1e9).round() / 1e9, "l": (g.lon * 1e9).round() / 1e9 })
                })
                .collect();
            Ok(json!({ "punkty": out }))
        }
        "na_plaskie" => {
            let c = crs(&a["epsg"])?;
            let list = a["punkty"]
                .as_array()
                .ok_or("punkty muszą być listą {id, b, l}")?;
            let out = list
                .iter()
                .enumerate()
                .map(|(i, p)| {
                    let q = c.forward(Geodetic::new(num(p, "b")?, num(p, "l")?));
                    let id = p["id"]
                        .as_str()
                        .map(str::to_string)
                        .unwrap_or_else(|| (i + 1).to_string());
                    Ok(json!({ "id": id, "x": r4(q.x), "y": r4(q.y) }))
                })
                .collect::<Result<Vec<_>, String>>()?;
            Ok(json!({ "uklad": c.epsg(), "punkty": out }))
        }
        "azymut_dlugosc" => {
            let (pa, pb) = (pt(&a["a"])?, pt(&a["b"])?);
            let (az, d) = azimuth_distance(pa, pb).ok_or("punkty się pokrywają")?;
            let mut out = json!({ "azymut_grad": r4(rad_to_grad(az)), "dlugosc": r4(d) });
            if !a["epsg"].is_null() {
                let c = crs(&a["epsg"])?;
                out["skala_odcinka"] = json!((c.line_scale(pa, pb) * 1e8).round() / 1e8);
                out["dlugosc_na_elipsoidzie"] = r4(c.ellipsoidal_distance(pa, pb));
            }
            Ok(out)
        }
        "pole" => {
            let pts: Vec<Point2> = points(a, "punkty")?.into_iter().map(|p| p.1).collect();
            if pts.len() < 3 {
                return Err("wielobok potrzebuje co najmniej 3 wierzchołków".into());
            }
            let perimeter: f64 = (0..pts.len())
                .map(|i| azimuth_distance(pts[i], pts[(i + 1) % pts.len()]).map_or(0.0, |r| r.1))
                .sum();
            let mut out = json!({ "pole_m2": r4(area(&pts)), "pole_ha": (area(&pts) / 1e4 * 1e4).round() / 1e4, "obwod": r4(perimeter) });
            if !a["epsg"].is_null() {
                out["pole_na_elipsoidzie_m2"] = r4(crs(&a["epsg"])?.ellipsoidal_area(&pts));
            }
            Ok(out)
        }
        "biegunowe" => {
            let st = pt(&a["stanowisko"])?;
            let base = if a["nawiazanie"].is_object() {
                azimuth_distance(st, pt(&a["nawiazanie"])?)
                    .ok_or("stanowisko i nawiązanie się pokrywają")?
                    .0
            } else {
                grad_to_rad(
                    num(a, "azymut_nawiazania")
                        .map_err(|_| "podaj nawiazanie albo azymut_nawiazania")?,
                )
            };
            let list = a["pomiary"]
                .as_array()
                .ok_or("pomiary muszą być listą {id, kat, dlugosc}")?;
            let out = list
                .iter()
                .enumerate()
                .map(|(i, m)| {
                    let p = polar(st, base + grad_to_rad(num(m, "kat")?), num(m, "dlugosc")?);
                    let id = m["id"]
                        .as_str()
                        .map(str::to_string)
                        .unwrap_or_else(|| (i + 1).to_string());
                    Ok(json!({ "id": id, "x": r4(p.x), "y": r4(p.y) }))
                })
                .collect::<Result<Vec<_>, String>>()?;
            Ok(json!({ "azymut_nawiazania_grad": r4(rad_to_grad(base)), "punkty": out }))
        }
        "ciag_poligonowy" => {
            let kind = match a["rodzaj"].as_str().unwrap_or("") {
                "nawiazany" => TraverseKind::Connected,
                "zamkniety" => TraverseKind::Closed,
                "wiszacy" => TraverseKind::Open,
                r => {
                    return Err(format!(
                        "nieznany rodzaj ciągu „{r}” (nawiazany, zamkniety, wiszacy)"
                    ))
                }
            };
            let list = |k: &str| -> Result<Vec<f64>, String> {
                a[k].as_array()
                    .ok_or(format!("{k} musi być listą liczb"))?
                    .iter()
                    .map(|v| v.as_f64().ok_or(format!("{k}: zła liczba")))
                    .collect()
            };
            let opt = |k: &str| -> Result<Option<Point2>, String> {
                if a[k].is_object() {
                    pt(&a[k]).map(Some)
                } else {
                    Ok(None)
                }
            };
            let t = Traverse {
                kind,
                back: pt(&a["wstecz"])?,
                start: pt(&a["poczatek"])?,
                end: opt("koniec")?,
                forward: opt("wprzod")?,
                angles: list("katy")?.into_iter().map(grad_to_rad).collect(),
                distances: list("dlugosci")?,
                right_angles: a["katy_prawe"].as_bool().unwrap_or(false),
            };
            let r = traverse(&t)?;
            Ok(json!({
                "punkty": r.points.iter().map(|&p| xy(p)).collect::<Vec<_>>(),
                "azymuty_grad": r.azimuths.iter().map(|&z| r4(rad_to_grad(z))).collect::<Vec<_>>(),
                "odchylka_katowa_cc": r.angular_misclosure.map(|f| (rad_to_grad(f) * 1e4).round()),
                "fx": r.misclosure.map(|m| r4(m.0)),
                "fy": r.misclosure.map(|m| r4(m.1)),
                "odchylka_liniowa": r.linear_misclosure().map(r4),
                "dlugosc_ciagu": r4(r.length),
                "odchylka_wzgledna": r.linear_misclosure().filter(|f| *f > 0.0).map(|f| format!("1:{}", (r.length / f).round()))
            }))
        }
        "transformacja" => {
            let kind = match a["metoda"].as_str().unwrap_or("helmert") {
                "afiniczna" => TransformKind::Affine,
                _ => TransformKind::Helmert,
            };
            let ctrl = a["dostosowanie"]
                .as_array()
                .ok_or("dostosowanie musi być listą {xp, yp, xw, yw}")?;
            let from = ctrl
                .iter()
                .map(|c| Ok(Point2::new(num(c, "xp")?, num(c, "yp")?)))
                .collect::<Result<Vec<_>, String>>()?;
            let to = ctrl
                .iter()
                .map(|c| Ok(Point2::new(num(c, "xw")?, num(c, "yw")?)))
                .collect::<Result<Vec<_>, String>>()?;
            let fit = fit_transform(kind, &from, &to)?;
            let hb = a["hausbrandt"].as_bool().unwrap_or(false);
            let pts = if a["punkty"].is_array() {
                points(a, "punkty")?
            } else {
                Vec::new()
            };
            let (sx, sy) = fit.transform.scales();
            Ok(json!({
                "m0": fit.m0.map(r4),
                "skale": [ (sx * 1e8).round() / 1e8, (sy * 1e8).round() / 1e8 ],
                "odchylki": ctrl.iter().zip(&fit.residuals).enumerate().map(|(i, (c, r))| json!({
                    "id": c["id"].as_str().map(str::to_string).unwrap_or_else(|| (i + 1).to_string()), "vx": r4(r.x), "vy": r4(r.y)
                })).collect::<Vec<_>>(),
                "punkty": pts.into_iter().map(|(id, p)| { let q = fit.apply(&from, p, hb); json!({ "id": id, "x": r4(q.x), "y": r4(q.y) }) }).collect::<Vec<_>>()
            }))
        }
        "wciecie_liniowe" => {
            let (l, r) =
                distance_intersection(pt(&a["a"])?, num(a, "da")?, pt(&a["b"])?, num(a, "db")?)
                    .ok_or("okręgi się nie przecinają")?;
            Ok(json!({ "lewy": xy(l), "prawy": xy(r) }))
        }
        "przeciecie_prostych" => {
            let p = line_intersection(pt(&a["a"])?, pt(&a["b"])?, pt(&a["c"])?, pt(&a["d"])?)
                .ok_or("proste są równoległe")?;
            Ok(xy(p))
        }
        "wyrownanie_sieci" => {
            let system = if a["epsg"].is_null() {
                None
            } else {
                Some(crs(&a["epsg"])?)
            };
            let shift = system.map(|c| move |p, h, d| c.vector(p, h, d));
            let vector = shift.as_ref().map(|f| f as pikieta_calc::network::ToPlane);
            let scale = |p, q| system.map_or(1.0, |c| c.line_scale(p, q));
            pikieta_calc::network_json::network_json(a, &scale, vector)
        }
        "wyrownanie_niwelacji" => pikieta_calc::network_json::levelling_json(a),
        "srednie" | "porownanie" | "punkt_ukryty" | "dziennik" => pikieta_calc::field_json(name, a),
        "czytaj_wykaz" => {
            let order = if a["yx"].as_bool().unwrap_or(false) {
                pikieta_io::ColumnOrder::NrYX
            } else {
                pikieta_io::ColumnOrder::NrXY
            };
            let parsed = pikieta_io::parse_points(a["tekst"].as_str().ok_or("brak tekstu")?, order);
            Ok(json!({
                "punkty": parsed.points.iter().map(|p| json!({ "id": p.id, "x": p.x, "y": p.y, "h": p.h, "kod": p.code })).collect::<Vec<_>>(),
                "bledy": parsed.errors.iter().map(|e| format!("wiersz {}: {}", e.line, e.message)).collect::<Vec<_>>()
            }))
        }
        other => match other.strip_prefix(crate::tools::PREFIX) {
            Some(tool) => crate::tools::mcp_call(tool, a),
            None => Err(format!("nieznane narzędzie {other}")),
        },
    }
}

/// Odpowiedź na jeden komunikat; `None` dla powiadomień (bez `id`).
pub fn handle(msg: &Value) -> Option<Value> {
    let id = msg.get("id")?.clone();
    let method = msg["method"].as_str().unwrap_or("");
    let result = match method {
        "initialize" => Ok(json!({
            "protocolVersion": msg["params"]["protocolVersion"].as_str().unwrap_or(PROTOCOL),
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "pikieta", "version": env!("CARGO_PKG_VERSION") },
            "instructions": "Obliczenia geodezyjne Pikiety. X to północ, Y wschód, kąty w gradach (400 g), długości w metrach. Układy: PL-2000 (EPSG 2176–2179), PL-1992 (2180), UTM (25833–25835). Narzędzia gis_… czytają i zapisują pliki warstw i rastrów na tym komputerze: gis_bufor, gis_czesc_wspolna itd.; wynik jednego może być wejściem następnego."
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools() })),
        "tools/call" => {
            let name = msg["params"]["name"].as_str().unwrap_or("");
            let args = &msg["params"]["arguments"];
            // Błąd obliczenia to wynik narzędzia z `isError`, żeby model mógł poprawić dane.
            Ok(match call(name, args) {
                Ok(v) => {
                    json!({ "content": [{ "type": "text", "text": v.to_string() }], "structuredContent": v })
                }
                Err(e) => {
                    json!({ "content": [{ "type": "text", "text": format!("Błąd: {e}") }], "isError": true })
                }
            })
        }
        _ => Err(json!({ "code": -32601, "message": format!("nieznana metoda {method}") })),
    };
    Some(match result {
        Ok(r) => json!({ "jsonrpc": "2.0", "id": id, "result": r }),
        Err(e) => json!({ "jsonrpc": "2.0", "id": id, "error": e }),
    })
}

/// Pętla serwera: komunikat w wierszu na wejściu, odpowiedź w wierszu na wyjściu.
pub fn serve() -> std::io::Result<()> {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let reply = match serde_json::from_str::<Value>(&line) {
            Ok(msg) => handle(&msg),
            Err(e) => Some(
                json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": format!("zły JSON: {e}") } }),
            ),
        };
        if let Some(r) = reply {
            writeln!(out, "{r}")?;
            out.flush()?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tool(name: &str, args: Value) -> Value {
        let r = handle(&json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": name, "arguments": args } })).unwrap();
        r["result"].clone()
    }

    #[test]
    fn initialize_and_list() {
        let r = handle(&json!({ "jsonrpc": "2.0", "id": 0, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } })).unwrap();
        assert_eq!(r["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(r["result"]["serverInfo"]["name"], "pikieta");
        assert!(
            handle(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).is_none()
        );
        let list = handle(&json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" })).unwrap();
        let names: Vec<&str> = list["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        assert!(names.contains(&"przelicz_uklad") && names.contains(&"ciag_poligonowy"));
        assert!(names.contains(&"gis_bufor") && names.contains(&"gis_sql"));
    }

    #[test]
    fn transform_round_trip_and_azimuth() {
        let r = tool(
            "przelicz_uklad",
            json!({ "z_epsg": 2180, "do_epsg": "EPSG:2178", "punkty": [{ "id": "PKiN", "x": 487000, "y": 637000 }] }),
        );
        let p = &r["structuredContent"]["punkty"][0];
        let back = tool(
            "przelicz_uklad",
            json!({ "z_epsg": 2178, "do_epsg": 2180, "punkty": [{ "x": p["x"], "y": p["y"] }] }),
        );
        let q = &back["structuredContent"]["punkty"][0];
        assert!((q["x"].as_f64().unwrap() - 487000.0).abs() < 0.001);
        let az = tool(
            "azymut_dlugosc",
            json!({ "a": { "x": 0, "y": 0 }, "b": { "x": 0, "y": 100 } }),
        );
        assert_eq!(az["structuredContent"]["azymut_grad"], 100.0);
        assert_eq!(az["structuredContent"]["dlugosc"], 100.0);
    }

    #[test]
    fn network_and_levelling() {
        let r = tool(
            "wyrownanie_sieci",
            json!({ "epsg": 2178,
                "punkty": [{ "id": "A", "x": 5788000, "y": 7500000, "staly": true }, { "id": "B", "x": 5788300, "y": 7500000, "staly": true }],
                "obserwacje": [{ "st": "A", "cel": "B", "kierunek": 0 }, { "st": "A", "cel": "P", "kierunek": 100, "dlugosc": 400.0 }] }),
        );
        let p = &r["structuredContent"]["punkty"][2];
        assert_eq!(p["id"], "P", "{r}");
        // Bok zmierzony 400 m ma na południku osiowym PL-2000 długość 400 · 0,999923.
        assert!(
            (p["y"].as_f64().unwrap() - 7500399.969).abs() < 0.001,
            "{p}"
        );
        // Wektor pionowy nie przesuwa punktu na mapie, a pozycja z RTN go tylko sprawdza.
        let r = tool(
            "wyrownanie_sieci",
            json!({ "epsg": 2178,
                "punkty": [{ "id": "A", "x": 5788000, "y": 7500000, "h": 100, "staly": true }],
                "wektory": [{ "od": "A", "do": "P", "d": [5.718684, 2.195197, 7.904288] }],
                "pozycje": [{ "id": "P", "x": 5788000, "y": 7500000 }] }),
        );
        let p = &r["structuredContent"]["punkty"][1];
        assert_eq!(r["structuredContent"]["ocena"]["nadliczbowe"], 2, "{r}");
        assert!((p["x"].as_f64().unwrap() - 5_788_000.0).abs() < 1e-5, "{p}");
        assert!((p["y"].as_f64().unwrap() - 7_500_000.0).abs() < 1e-5, "{p}");
        let r = tool(
            "wyrownanie_niwelacji",
            json!({ "repery": [{ "id": "R", "h": 100, "staly": true }], "odcinki": [{ "od": "R", "do": "1", "dh": 1.5 }] }),
        );
        assert_eq!(r["structuredContent"]["punkty"][1]["h"], 101.5);
    }

    #[test]
    fn field_calculations() {
        let r = tool(
            "srednie",
            json!({ "punkty": [{ "id": "1", "x": 0, "y": 0 }, { "id": "1", "x": 0.02, "y": 0 }] }),
        );
        assert_eq!(r["structuredContent"]["punkty"][0]["n"], 2, "{r}");
        let r = tool(
            "porownanie",
            json!({ "a": [{ "id": "1", "x": 0, "y": 0 }], "b": [{ "id": "1", "x": 0.03, "y": 0.04 }] }),
        );
        assert!((r["structuredContent"]["pary"][0]["dl"].as_f64().unwrap() - 0.05).abs() < 1e-9);
        let r = tool(
            "punkt_ukryty",
            json!({ "sposob": "mimosrod", "stanowisko": { "x": 0, "y": 0 }, "cel": { "x": 10, "y": 0 }, "dalej": 1 }),
        );
        assert_eq!(r["structuredContent"]["x"], 11.0);
        let r = tool(
            "dziennik",
            json!({ "tekst": "st;cel;hz;v\nS;A;10;100\nS;A;210,002;300" }),
        );
        assert!(
            (r["structuredContent"]["stanowiska"][0]["cele"][0]["hz"]
                .as_f64()
                .unwrap()
                - 10.001)
                .abs()
                < 1e-9,
            "{r}"
        );
    }

    #[test]
    fn errors_are_tool_results() {
        let r = tool(
            "przelicz_uklad",
            json!({ "z_epsg": "abc", "do_epsg": 2180, "punkty": [] }),
        );
        assert_eq!(r["isError"], true);
        assert!(r["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("nieobsługiwany układ"));
        let bad = handle(&json!({ "jsonrpc": "2.0", "id": 9, "method": "nope" })).unwrap();
        assert_eq!(bad["error"]["code"], -32601);
    }

    #[test]
    fn area_and_points_list() {
        let r = tool(
            "pole",
            json!({ "punkty": [{ "x": 0, "y": 0 }, { "x": 0, "y": 100 }, { "x": 100, "y": 100 }, { "x": 100, "y": 0 }] }),
        );
        assert_eq!(r["structuredContent"]["pole_m2"], 10000.0);
        assert_eq!(r["structuredContent"]["obwod"], 400.0);
        let w = tool(
            "czytaj_wykaz",
            json!({ "tekst": "1 5500000,10 7500000,20 210.5 słup\n2 x y" }),
        );
        assert_eq!(w["structuredContent"]["punkty"][0]["kod"], "słup");
        assert_eq!(w["structuredContent"]["bledy"].as_array().unwrap().len(), 1);
    }
}
