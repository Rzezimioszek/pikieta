# Etap 9: Gotowość do wdrożenia — koncepcja_optymalizacji.md (linie 106–127)

Recenzenci:
- `egm-implementation-readiness` i `egm-codebase-details`, według standardu implementation-readiness-standard;
- `egm-style`.

**Werdykt wszystkich trzech:** plan wymaga poprawek przed wdrożeniem. Pierwsi dwaj recenzenci stwierdzili, że plan nie przechodzi.

## Implementation Readiness

- **🔴 B1. Krok 1 (skrypt pomiarowy) jest niedookreślony.** Brakuje:
  - postaci skryptu;
  - generatora 20 tys. punktów (ziarno, zakres, układ);
  - miejsc pomiaru: App.svelte, PointTable, `map.setPoints`;
  - definicji odcinka czasu (sam handler czy do następnej klatki);
  - etykiet i wzoru tabeli.
- **🔴 B2. Krok 3 nie ma API, plików Cargo ani ustawień budowania.**
  - Brakuje `crates/pikieta-wasm/Cargo.toml` (`encoding_rs`), sygnatury `GmlDoc::from_bytes` i wariantu `{text}`.
  - Reguła kodowania musi być zgodna z `decodeGml` i z gml.rs.
  - `decodeGml` jest też w gml.svelte.ts:599.
  - Brakuje miejsca dla `wasm-opt` i `+simd128`.
  - SIMD zależy od otwartego pytania.
- **🔴 B3. Krok 4 zostawia decyzje wykonawcy.**
  - Nie ma progu decyzji o podziale.
  - Nie ma plików dla obu wariantów podziału.
  - Nie ma listy importów zamienianych na `import()`.
  - Komponent wskaźnika wczytywania jest nieokreślony.
- **🟡 M1. Krok 2: niepełna lista plików i brak kontraktów.** Brakuje:
  - files.svelte.ts:183 (`saveProjectFile`);
  - obsługi zamknięcia okna Tauri;
  - miejsca rejestracji `pagehide`;
  - sygnatury nowej metody zaznaczenia w `MapHandle`;
  - sposobu wykrywania zmiany identyfikatorów;
  - miejsc dotkniętych przez `$state.raw`.
- **🟡 M2. Brak planu testów.**
  - Nie ma runnera testów TS (vitest), więc test losowych operacji wymaga decyzji o nowej zależności.
  - Brak sposobu sprawdzenia zapisu bajt w bajt w przeglądarce.
  - Brak przypadków brzegowych: Windows-1250, BOM, zwolnione warstwy, `pagehide`.
- **🟡 M3. Kryteria „gotowe” nie pokrywają celów:**
  - zapisu stanu;
  - szczytu pamięci;
  - bazy pomiarowej dla GML, gzip i Fast 4G.
- **🟡 M4. Otwarte pytania blokują kroki 2–4.** Brakuje wartości domyślnych, np. „20 tys., telefon poza celem, SIMD wyłączone”.
- **🟢 Nit:**
  - PLAN.md nie ma na liście plików kroku 1;
  - pełna ścieżka do Ribbon.svelte;
  - krok 5 bez warunku rozpoczęcia;
  - niejasna rola perf.ts.

## Codebase Details

- **🔴 B1. Leniwe ładowanie OGC i warstw wektorowych nie zadziała przy podanej liście plików.**
  - maplayers.ts:12–14 importuje statycznie `ogc.ts` i `vectorlayers.ts`.
  - map.ts:18 importuje statycznie `buildLayer`, potrzebny przy starcie dla podkładu.
  - layers.svelte.ts:8 importuje statycznie `countText` z vectorlayers.ts.
  - Trzeba dodać maplayers.ts i layers.svelte.ts oraz opisać dynamiczne gałęzie w `buildLayer`.
  - Raport importuje ToolPanel.svelte:5, którego nie ma na liście.
- **🔴 B2. Moduł obliczeń „bez parsera GML” przeczy kodowi.** Wątek główny woła `points_to_gml` (gml.svelte.ts:11, lib.rs:318–338). Do decyzji: przenieść eksport punktów do workera albo zostawić parser w module obliczeń.
- **🟡 M1. Krok 2.**
  - Indeks i `setPoints` nie reagują już dziś na edycję kodu. 132 ms to `saveProject`.
  - Zdanie o osobnym zapisie projektu i interfejsu opisuje stan obecny.
  - Brakuje files.svelte.ts i obsługi okna Tauri (`onCloseRequested`; prawdopodobnie też uprawnienia w capabilities, niezweryfikowane).
  - `$state.raw` dotyka PointTable:69–72, App:66, Ribbon:84, files:219, project:263.
- **🟡 M2. Różnicowe `setPoints`.**
  - Mutacje w miejscu: porównanie referencji nie wykryje zmian.
  - Brak sygnatury nowej metody.
  - Do ponownego użycia: wzorzec `applyOverlays` w map.ts:170–209.
- **🟡 M3. Krok 1.**
  - Nie ma generatora punktów ani pomiaru do odświeżenia.
  - Miejsca wpięcia: PointTable, App:76–83, App:206.
  - Do pomiarów GML wystarczą istniejące `note()` w gml.svelte.ts:229, 278 i `timed` w gmlmap.ts.
- **🟡 M4. Krok 3: konkretne miejsca.**
  - Pliki: lib.rs:262–267, crates/pikieta-wasm/Cargo.toml, główny Cargo.toml:28–30, package.json:8.
  - `opt-level` jest wspólny dla całego workspace, także Tauri. Gorący kod jest w `pikieta-gml`, więc zmiana musi trafić do `[profile.release.package.pikieta-gml]`.
  - SIMD: `.cargo/config.toml` (dziś go nie ma) albo RUSTFLAGS.
  - Do ponownego użycia: dekodowanie z gml.rs:63–70 przenieść do `pikieta-gml` jako `GmlDocument::parse_bytes(&[u8])`.
- **🟡 M5. Źródło `{text}`** (warstwy z pliku projektu): dwa konstruktory czy kodowanie do bajtów? W files.svelte.ts:70–76 jest duplikat `decodeGml`.
- **🟡 M6. Brak runnera testów frontendu.**
  - Do ponownego użycia: testy bajt w bajt w `pikieta-gml` (tests.rs:19, xml.rs:567, isap_samples.rs).
  - Brakuje testu wejścia w bajtach, w tym pliku Windows-1250.
- **🟡 M7. Nowe pliki nieoznaczone jako „Create”:** skrypt, `.cargo/config.toml`, testy, ewentualny drugi crate.
- **🟡 M8. Otwarte pytania zmieniają zakres.** Do ponownego użycia przy 100 tys. punktów: glrender.ts (`GmlGpu`) i gmlmap.ts (`GridIndex`).
- **🟢 Nit:**
  - kandydaci do `import()` z nazwy: `LayerCatalog`, `ImportPreview` (App:7–8), `CrsChange` (Ribbon:18);
  - `xml()` zwraca UTF-8, więc zapis bajt w bajt dotyczy tylko plików UTF-8;
  - App:231–232 też do zmiany.

## Style

- **🟡 Major:**
  - „Skrypt pomiarowy” bez lokalizacji: nazwać plik i polecenie albo zmienić nazwę na „Instrumentacja”.
  - Krok 1 bez „Gotowe, gdy”.
  - Kryterium kroku 2 węższe od celów: brak zapisu stanu i 527 ms.
  - Kryterium kroku 3: brak nazwy pliku testowego, brak pamięci, urwana fraza „bajt w bajt”.
  - Katalog i opis zamiast plików (l. 117, 119).
  - Dwie numeracje.
  - Pytanie 1 bez domyślnego rozstrzygnięcia i odpowiedzialnego.
- **🟢 Nit:**
  - „główny JS” i brak kryterium dla Fast 4G;
  - skrócone ścieżki i „ewentualnie”;
  - krok 5 w innej formie niż pozostałe i EGM bez rozwinięcia;
  - „na teraz” i „waga kroku 3”;
  - nawiasy mieszające nazwy funkcji z pojęciami.
