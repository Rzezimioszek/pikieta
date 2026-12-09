# RustGIS: co można przenieść do Pikiety

Analiza repozytorium [opengeos/RustGIS](https://github.com/opengeos/RustGIS) (stan z 09.12.2026, v0.10)
pod kątem funkcji i rozwiązań przydatnych w Pikiecie. Obie licencje to Apache-2.0, więc kod można
przenosić z zachowaniem informacji o autorstwie (plik NOTICE, nagłówek w przeniesionym pliku).

## Czym jest RustGIS

Ogólny GIS (odpowiednik QGIS/ArcGIS Pro) w czystym Ruście: ok. 1,2 mln linii, interfejs w egui
(nie w przeglądarce DOM), rysowanie przez GPU, ta sama aplikacja na Windows, macOS, Linux, w
przeglądarce (WebAssembly), na Androidzie i iOS, a także jako CLI, pakiet Python i serwer MCP.

Warstwy kodu (niższe nie zależą od wyższych):

| Warstwa | Crate | Zadanie |
| --- | --- | --- |
| L0 | `geom` | współrzędne, zasięgi, geodezja (geographiclib) |
| L1 | `data` | ok. 40 formatów wektorowych i rastrowych, układy (terrio-crs), bazy danych |
| L2 | `map`, `analysis`, `tiles` | warstwy, symbolizacja, opisy; geoprzetwarzanie; kafle |
| L3 | `render`, `plugins` | rysowanie (tiny-skia, wgpu), wydruki; wtyczki WASM |
| L4 | `engine` | sesja, rejestr poleceń, cofanie, projekty |
| L5–L7 | `assistant`, `ui-egui`, `ui-touch` | asystent AI, interfejs komputerowy i dotykowy |

Zasady projektu (AGENTS.md, architecture.md):

- **Wszystko jest poleceniem.** Każda akcja to `CommandSpec` (id, etykieta, miejsce na wstążce,
  skrót, opis parametrów, `enabled`, `run`). Wstążka, wyszukiwarka poleceń, CLI, Python i MCP
  wywołują to samo `Session::run`.
- **Cofanie wszystkiego.** Polecenie zmieniające projekt robi migawkę projektu przed wykonaniem
  i przywraca ją po błędzie albo panice.
- **Nigdy po cichu.** Czytnik, zapis albo narzędzie, które coś pomija albo przybliża, zgłasza to
  z kodem straty (np. `approximated.datum`), a tryb `--strict` traktuje to jak błąd.
- **Nigdy awaria.** Bez `unsafe`, bez `unwrap`/`expect`/`panic` w bibliotekach (Clippy), pliki
  traktowane jak wrogie (limity liczności, zagnieżdżeń), testy wrogich parametrów, fuzzing.
- **Czysty Rust.** GDAL, PROJ i DuckDB są opcjonalne; bez nich działa wszystko, także w WASM.

## Czego RustGIS nie ma (tu Pikieta jest lepsza)

- **Układy pionowe.** RustGIS nie zna układów wysokościowych ani geoidy (coordinates.md): wysokości
  „nie mają układu”. Pikieta może tu dać więcej: PL-KRON86-NH ↔ PL-EVRF2007-NH, wysokości
  normalne z elipsoidalnych (model PL-geoid-2021).
- **Obliczenia geodezyjne.** Ciąg poligonowy w RustGIS to rysowanie linii z odległości i azymutów
  w metrach Web Mercatora, bez wyrównania i bez dokładności. Wcięć, tachimetrii, tyczenia,
  transformacji Helmerta i podziałów nie ma.
- **Polskie dane.** Brak profilu EGiB, GUGiK, EZiUDP, TERYT; GML czyta ogólnie.

Kierunki Pikiety (narzędzie geodety z mapą) i RustGIS (ogólny GIS) są więc różne. Warto brać
pojedyncze formaty i wzorce, nie całość.

## Propozycje

Kolejność według wartości dla geodety i nakładu.

### A. Formaty i dane

1. **Rastry wysokościowe (GeoTIFF i siatka ASCII).** Najlepsze dopełnienie modułu WCS: NMT
   pobrany z GUGiK można by od razu wczytać, zamiast tylko zapisać.
   - Odczyt: crate `tiff` (czysty Rust, działa w WASM); w RustGIS `data/src/raster/geotiff.rs`
     (georeferencja z tagów GeoTIFF, typy pikseli) i `raster/ascii.rs`.
   - W Pikiecie: warstwa cieniowania rzeźby na mapie, wysokość H dla punktów projektu z NMT
     (interpolacja dwuliniowa), profil terenu wzdłuż odcinka, kolumna „H z NMT” w tabeli.
   - Nakład: średni (2–3 tyg.). Czytnik do nowego crate `pikieta-raster`.
2. **DXF.** W planie Pikiety od początku (etap 4a). RustGIS tylko czyta DXF (`data/src/dxf.rs`,
   ok. 4400 linii: bloki, łuki z „bulge”, teksty, kolory ACI, strona kodowa, limity dla wrogich
   plików).
   - Import: przeniesienie czytnika z uproszczeniem do punktów, linii i tekstów (np. podkład
     mapy zasadniczej z biura).
   - Eksport (RustGIS go nie ma): punkty z numerami i wysokościami, szkic obliczenia, warstwy GML
     z warstwami DXF według klas EGiB. Tego najczęściej potrzebuje geodeta.
   - Nakład: eksport 1–2 tyg., import 2 tyg.
3. **Wczytywanie gotowych paczek GUGiK.** Paczki z opendata są dziś tylko linkami.
   - GeoParquet: RustGIS czyta go crate `parquet` bez Arrow (mały WASM), geometria WKB przez
     `geozero`. Pikieta mogłaby czytać działki województwa wycięte do obszaru.
   - GeoPackage wymaga SQLite (`rusqlite`), więc tylko w desktopie, po stronie Tauri.
   - Shapefile (crate `shapefile`, kodowanie DBF przez `encoding_rs`): częsty format od klientów.
   - Nakład: GeoParquet i SHP po ok. 1 tyg., GPKG 1–2 tyg.
4. **Excel i ODS.** Import wykazów współrzędnych z arkuszy (crate `calamine`, czysty Rust, WASM).
   Nakład: kilka dni, bo parser TXT już rozpoznaje kolumny.
5. **LandXML.** Punkty i powierzchnie z instrumentów i programów do obliczeń
   (`data/src/landxml.rs`, ok. 600 linii). Nakład: kilka dni.
6. **LAS/LAZ.** Chmury punktów ze skorowidza LIDAR (crate `laz`). Duży nakład, wartość głównie
   do podglądu i wycinania punktów terenu; na później.

### B. Układy współrzędnych

7. **Układ 1965 i inne archiwalne.** Pikieta zna PL-2000, PL-1992 i UTM; nie ma 1965 (EPSG
   2172–2175, 3120) ani GUGiK-80, a dane archiwalne w nich wciąż wracają. RustGIS używa `terrio-crs`
   (czysty Rust, tabele EPSG i ESRI, przesunięcia datum, siatki). Uwaga: przeliczenie 1965 z
   dokładnością centymetrową wymaga wzorów GUGiK (wielomiany jak w TRANSPOL), a nie samych
   parametrów 7-parametrowych; `terrio-crs` dałby dokładność metrową. Do decyzji: własna
   implementacja wzorów GUGiK.
8. **Układy wysokościowe** (punkt „Czego RustGIS nie ma”): przewaga Pikiety, do zrobienia
   samodzielnie.

### C. Rozwiązania w kodzie

9. **Cofanie (Ctrl+Z).** Pikieta go nie ma. Wzorzec z RustGIS jest prosty i pasuje do Svelte:
   migawka projektu (punkty, obliczenia, raport, warstwy) przed każdą zmianą, stos cofnięć i
   ponowień, jedna pozycja na polecenie. Nakład: ok. 1 tyg. Duża wartość przy edycji tabeli
   punktów i atrybutów GML.
10. **Rejestr poleceń.** Jedna definicja akcji (id, etykieta, skrót, parametry, `enabled`, `run`)
    dla wstążki, Ctrl+K i CLI. Dziś akcje są rozproszone po komponentach. Porządkuje kod i jest
    podstawą punktu 11.
11. **Serwer MCP w `pikieta-cli`.** Obliczenia z `pikieta-calc` i transformacje z `pikieta-crs`
    jako narzędzia dla agentów AI (Claude Code, Cursor): „przelicz ten wykaz z 2000/7 do 1992”,
    „policz wcięcie”. RustGIS robi to przez stdin/stdout bez klucza API (model daje klient).
    Nakład: ok. 1 tyg. na obliczenia i układy.
12. **Kody strat przy imporcie i eksporcie.** Pikieta ma uwagi walidacji GML; to samo dla TXT/CSV,
    DXF i rastrów: co pominięto, ile i gdzie, w podsumowaniu importu.
13. **Fuzzing i testy wrogich danych.** RustGIS ma `fuzz/` (cargo-fuzz) dla czytników. Pikieta
    czyta GML i TXT od obcych; fuzzing `pikieta-gml` i `pikieta-io` to tani zysk.
14. **Zrzuty ekranu z kodu.** RustGIS generuje wszystkie zrzuty do dokumentacji przykładem
    `ui_shot`. W Pikiecie: Playwright na zbudowanej aplikacji, zrzuty do instrukcji i porównania
    regresji.

### D. Czego nie brać

- Interfejsu egui i rysowania przez wgpu: Pikieta ma działający frontend Svelte i OpenLayers.
- Ponad 1000 narzędzi GeoLibre, globusa 3D, map innych planet, układów wydruku i asystenta AI
  w aplikacji: duże, poza profilem geodety (MCP z punktu 11 daje podobną możliwość taniej).
- Baz danych (PostGIS, MySQL, SQL Server): wcześniej uznane za poza zakresem.

## Stan

- Cofanie (9): zrobione 09.12.2026.
- Rastry wysokościowe (1): zrobione 09.12.2026, z profilem terenu.
- DXF (2): eksport punktów i warstw GML oraz import (jako warstwa GML) zrobione 09.12.2026.
- Excel i ODS (4): import wykazu z .xlsx i .ods zrobiony 09.12.2026 (w TypeScript; `calamine` za bardzo powiększał WASM).
- Shapefile (3): import jako warstwa (także z ZIP) zrobiony 09.12.2026; GeoParquet i GeoPackage do zrobienia.
- Serwer MCP (11): `pikieta mcp` z 11 narzędziami obliczeń zrobiony 09.12.2026; rejestr poleceń interfejsu (10) odłożony.

## Proponowana kolejność

1. Cofanie (9): podstawowa wygoda, niezależne od reszty.
2. Rastry wysokościowe (1): domyka moduł WCS i daje wysokości punktów.
3. Eksport DXF, potem import (2).
4. Excel i Shapefile (4, 3).
5. Rejestr poleceń i serwer MCP (10, 11).
6. Reszta według potrzeb: GeoParquet/GPKG, LandXML, układ 1965, wysokości, fuzzing.
