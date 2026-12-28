<img src="app/public/favicon.svg" alt="" width="72">

# Pikieta

[English version](README.md)

Otwarty kalkulator geodezyjny z mapą, pisany w Ruście. Działa w przeglądarce, na Windows, Linux i Androidzie z jednego kodu.

**[Uruchom w przeglądarce](https://rzezimioszek.github.io/pikieta/)** · [Podręcznik](docs/podrecznik.md) · [Manual in English](docs/manual.md)

- **Obliczenia geodezyjne:** 25 zadań z raportem, od azymutu po ciąg poligonowy, ścisłe wyrównanie sieci (tachimetria i GNSS razem), transformacje i podział działki.
- **Mapa i warstwy:** GML (EGiB, GESUT, BDOT500) z zapisem bajt w bajt, GeoPackage, Shapefile, DXF i inne formaty, usługi GUGiK i powiatów, rastry i chmury punktów.
- **3D:** teren z mapą, bryły (CityGML, CityJSON, OBJ, DXF, LandXML), modele z teksturami (OBJ, glTF, GLB, PLY), chmury punktów (LAS, LAZ, E57, PLY) z wpasowaniem skanów na punkty, rysowanie, poprawianie i pomiar z przyciąganiem, TIN i objętości.
- **Analiza:** 72 narzędzia na warstwach i rastrach, własne modele z kilku kroków i praca na wielu plikach; także w wierszu poleceń i jako serwer MCP dla agentów AI.
- **Wydruki:** arkusze w skali z legendą, siatką i tabelką, seria arkuszy, PDF.
- Interfejs po polsku i po angielsku.

Kod powstaje w większości z pomocą asystenta AI (Claude Code); autor decyduje, co i jak ma działać. Projekt jest przed pierwszym wydaniem, a wielu funkcji nikt jeszcze nie sprawdził na prawdziwych danych, więc ważne wyniki porównaj z innym programem. Plan i stan prac: [PLAN_PRZEBUDOWY.md](PLAN_PRZEBUDOWY.md), lista rzeczy do sprawdzenia: [WERYFIKACJA.md](WERYFIKACJA.md).

## Struktura

| Katalog | Zawartość | Licencja |
|---|---|---|
| `crates/pikieta-core` | typy podstawowe: punkty, kąty | MIT OR Apache-2.0 |
| `crates/pikieta-calc` | obliczenia geodezyjne | MIT OR Apache-2.0 |
| `crates/pikieta-crs` | układy PL-2000, PL-1992, UTM (Gauss-Krüger) | MIT OR Apache-2.0 |
| `crates/pikieta-io` | tekstowe wykazy współrzędnych | MIT OR Apache-2.0 |
| `crates/pikieta-report` | raport obliczeń: TXT i HTML do druku | MIT OR Apache-2.0 |
| `crates/pikieta-gml` | bezstratny odczyt i zapis GML 3.2, profil EGiB, walidacja | MIT OR Apache-2.0 |
| `crates/pikieta-geo` | dowolne układy EPSG i wysokości (terrio-crs) | MIT OR Apache-2.0 |
| `crates/pikieta-formats` | GeoParquet, zapis warstw GML do formatów wymiany, kontrola działek | MIT OR Apache-2.0 |
| `crates/pikieta-data` | warstwy z plików: terrio, GeoPackage z dysku, zmiany i zapis | MIT OR Apache-2.0 |
| `crates/pikieta-expr` | wyrażenia na atrybutach i geometrii (składnia QGIS) | MIT OR Apache-2.0 |
| `crates/pikieta-grid` | rastry i chmury punktów: kafle, analizy terenu | MIT OR Apache-2.0 |
| `crates/pikieta-engine` | silnik warstw: jeden protokół dla komputera i przeglądarki | MIT OR Apache-2.0 |
| `crates/pikieta-tools` | narzędzia analizy z rejestrem: warstwy, rastry, SQL | MIT OR Apache-2.0 |
| `crates/pikieta-print` | zapis arkuszy do PDF | MIT OR Apache-2.0 |
| `crates/pikieta-gdal` | zamiana formatów programami GDAL z systemu | MIT OR Apache-2.0 |
| `crates/pikieta-cli` | polecenie `pikieta` | MIT OR Apache-2.0 |
| `crates/pikieta-wasm` | wiązania WebAssembly rdzenia | MIT OR Apache-2.0 |
| `crates/pikieta-data-wasm`, `crates/pikieta-print-wasm` | moduły formatów i rastrów z analizą oraz PDF dla przeglądarki, pobierane na żądanie | MIT OR Apache-2.0 |
| `app` | interfejs (TypeScript, Svelte, OpenLayers) | GPL-3.0-or-later |
| `app/src-tauri` | powłoka Tauri 2 (desktop, Android) | GPL-3.0-or-later |

## Uruchomienie

Wymagane: Rust (stable) z celem `wasm32-unknown-unknown` oraz Node.js 22.

```bash
rustup target add wasm32-unknown-unknown
cd app
npm install
npm run dev          # wersja przeglądarkowa: http://localhost:5173
npm run tauri dev    # okno desktopowe
```

Testy rdzenia: `cargo test` w katalogu głównym.

Wiersz poleceń:

```bash
cargo run -p pikieta-cli -- transformuj 2178 2180 5788456.49 7500833.51
cargo run -p pikieta-cli -- pomoc
cargo run -p pikieta-cli -- narzedzia
cargo run -p pikieta-cli -- narzedzie bufor --warstwa gaz.gpkg --odleglosc 50 --polacz --wynik strefa.gpkg
cargo run -p pikieta-cli -- narzedzie centroidy --warstwa dane/*.gpkg --wynik 'wyniki/{nazwa}.gpkg'
```

Serwer MCP dla agentów AI (Claude Code, Claude Desktop, Cursor): obliczenia Pikiety i analizy warstw z plików jako narzędzia
(przeliczenia układów, azymuty, pola, metoda biegunowa, ciąg poligonowy, transformacja Helmerta i afiniczna,
wcięcia, wyrównanie sieci poziomej i niwelacyjnej, odczyt wykazu). Klucz API nie jest potrzebny, model daje klient.

```bash
cargo build --release -p pikieta-cli
claude mcp add pikieta -- "$PWD/target/release/pikieta" mcp
```

Android wymaga Android SDK i NDK oraz JDK 17: `npm run tauri android init`, `node scripts/android.mjs` (uprawnienia do położenia), potem `npm run tauri android dev`.

## Licencje

Crate'y w `crates/` są dostępne na licencji MIT ([LICENSE-MIT](LICENSE-MIT)) albo Apache 2.0 ([LICENSE-APACHE](LICENSE-APACHE)), do wyboru. Aplikacja w `app/` jest na licencji GPL 3.0 lub nowszej ([app/LICENSE](app/LICENSE)).

Ortofotomapa pochodzi z usługi WMS Głównego Urzędu Geodezji i Kartografii (geoportal.gov.pl).

## Wydanie

1. Podnieś wersję w `app/src-tauri/tauri.conf.json`, `app/src-tauri/Cargo.toml`, `app/package.json` i `Cargo.toml`.
2. Wypchnij znacznik, np. `git tag v0.2.0 && git push origin v0.2.0`.
3. Przepływ „Wydanie” zbuduje instalatory (Windows, Linux) i wersję przeglądarkową w szkicu wydania na GitHubie. Szkic publikuje się ręcznie.

Instalatory nie są podpisane, więc Windows pokaże ostrzeżenie SmartScreen. Podpis wymaga certyfikatu wydawcy.
