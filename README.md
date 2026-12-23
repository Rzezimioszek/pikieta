# Pikieta

Otwarty kalkulator geodezyjny z mapą, pisany w Ruście. Działa w przeglądarce, na Windows, Linux i Androidzie z jednego kodu.

Projekt jest na wczesnym etapie. Interfejs ma wstążkę z obliczeniami, listę otwartych i ostatnich obliczeń, mapę z ortofotomapą lub BDOT10k z Geoportalu (obok obliczeń albo podzieloną 50/50) i tabelę punktów w stylu tabeli atrybutów QGIS. Pliki GML (np. EGiB) wczytują się jako warstwy z tabelą obiektów i walidacją, a eksport bez zmian daje plik identyczny z wczytanym. Projekt zapisuje się do pliku `.pikieta`, a raport do TXT, HTML lub PDF (przez druk). Działa import i eksport wykazów TXT, siedem zadań obliczeniowych (część wsadowo, w tabelach) z raportem oraz przeliczenia między PL-2000, PL-1992 i UTM. Interfejs jest po polsku i po angielsku. Dalsze kroki opisuje [PLAN.md](PLAN.md).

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
| `crates/pikieta-data-wasm`, `crates/pikieta-grid-wasm`, `crates/pikieta-print-wasm` | moduły formatów, rastrów z analizą i PDF dla przeglądarki, pobierane na żądanie | MIT OR Apache-2.0 |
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
```

Serwer MCP dla agentów AI (Claude Code, Claude Desktop, Cursor): obliczenia Pikiety i analizy warstw z plików jako narzędzia
(przeliczenia układów, azymuty, pola, metoda biegunowa, ciąg poligonowy, transformacja Helmerta i afiniczna,
wcięcia, odczyt wykazu). Klucz API nie jest potrzebny, model daje klient.

```bash
cargo build --release -p pikieta-cli
claude mcp add pikieta -- "$PWD/target/release/pikieta" mcp
```

Android wymaga Android SDK i NDK oraz JDK 17: `npm run tauri android init`, potem `npm run tauri android dev`.

## Licencje

Crate'y w `crates/` są dostępne na licencji MIT ([LICENSE-MIT](LICENSE-MIT)) albo Apache 2.0 ([LICENSE-APACHE](LICENSE-APACHE)), do wyboru. Aplikacja w `app/` jest na licencji GPL 3.0 lub nowszej ([app/LICENSE](app/LICENSE)).

Ortofotomapa pochodzi z usługi WMS Głównego Urzędu Geodezji i Kartografii (geoportal.gov.pl).
