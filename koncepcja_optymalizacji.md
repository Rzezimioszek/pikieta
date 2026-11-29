# Optymalizacja wydajności — koncepcja

Wersja po przeglądzie EGM (Elephant-Goldfish Model: wieloetapowy przegląd dokumentu przez niezależnych recenzentów). Raport: [review_optymalizacja/consolidated_review_report.md](review_optymalizacja/consolidated_review_report.md). Wcześniejsze pomiary i zmiany opisuje [PLAN.md](PLAN.md), sekcja „Wydajność dużych plików”.

Pikieta działa w trzech postaciach z tym samym interfejsem Svelte:
- **przeglądarka:** rdzeń Rust skompilowany do WASM, a pliki GML w wątku roboczym;
- **aplikacja desktopowa Tauri:** rdzeń GML natywny, obliczenia przez WASM;
- **Android:** jak przeglądarka; niesprawdzone na urządzeniu.

Cele dotyczą przeglądarki i Tauri, chyba że przy celu napisano inaczej.

## Problem

Pomiary wstępne z 28.11.2026: serwer deweloperski Vite, Chrome. Pomiar wyjściowy na zbudowanej aplikacji jest pierwszym krokiem wdrożenia, a cele mogą się po nim przesunąć.

| Obszar | Pomiar wstępny | Skutek |
| --- | --- | --- |
| Zmiana kodu jednego punktu przy 20 tys. punktów | 132 ms (budżet klatki: 16 ms) | zacięcie przy wpisywaniu w tabeli |
| Zaznaczenie punktu przy 20 tys. punktów | 158 ms | zacięcie przy klikaniu |
| Podmiana całej listy punktów (import wykazu, przeliczenie układu) | 527 ms | jednorazowa przerwa po operacji |
| Zapis stanu do localStorage | 1,5 MB przy 20 tys. punktów, `JSON.stringify` 117 ms, po każdej zmianie projektu | zacięcie przy każdej zmianie |
| Wczytanie GML w przeglądarce | 206 MB w ok. 9 s, natywnie 3,2–3,7 s (PLAN.md) | długie czekanie na warstwę |
| Start | główny JS 305 kB gzip, WASM 182 kB gzip | wolniejsze pierwsze otwarcie wersji webowej |

## Przyczyny (z kodu)

1. **Zapis po każdej zmianie projektu.** `$effect(saveProject)` w `app/src/App.svelte:231` przy każdej zmianie projektu synchronicznie serializuje go w całości (`write()` w `app/src/lib/project.svelte.ts:97`).
   - To główny koszt edycji pola. Zmiana kodu punktu nie przebudowuje ani mapy, ani indeksu punktów, bo te czytają tylko `id` i współrzędne.
   - Projekt i interfejs zapisują się już osobno (dwa klucze), co zostaje bez zmian.
2. **Zaznaczenie przebudowuje wszystkie punkty na mapie.** Efekt `handle?.setPoints(project.points, selection)` (`App.svelte:206`) czyta `selection.has(id)` dla każdego punktu. Każde kliknięcie czyści więc warstwę i tworzy od nowa 20 tys. obiektów OpenLayers (`app/src/lib/map.ts:324`).
3. **Cicha utrata zapisu przy dużych projektach.** localStorage ma zwykle ok. 5 MB. Przy ok. 60–70 tys. punktów zapis zacznie zawodzić, a `write()` połyka błąd bez komunikatu.
4. **Plik GML przechodzi przez napis JS.** W przeglądarce droga to `File → ArrayBuffer → TextDecoder` (napis UTF-16, ok. 2× rozmiaru pliku) `→ kopia UTF-8 w pamięci WASM → drzewo`. Na komputerze Rust czyta bajty i dekoduje je sam (`app/src-tauri/src/gml.rs:63–70`). Nie wiadomo, jaką część z 9 s zajmuje ta droga, a jaką parser i `JSON.parse(index_json())` (`app/src/lib/gml.worker.ts:27`).
5. **Moduły rzadko używane w paczce startowej.**
   - Katalog usług, OGC, warstwy wektorowe i identyfikacja są importowane statycznie, część pośrednio: `maplayers.ts:12–14` importuje `ogc.ts` i `vectorlayers.ts`, a `layers.svelte.ts:8` importuje `vectorlayers.ts`.
   - Nie wiadomo, ile z 305 kB to OpenLayers, który i tak jest potrzebny przy starcie.

## Cele i nie-cele

**Cele** (na zbudowanej aplikacji, na tej samej maszynie i tych samych danych co pomiar wyjściowy):
- **C1.** Zaznaczenie punktu przy 20 tys. punktów: poniżej 16 ms do następnej klatki.
- **C2.** Zmiana pola punktu przy 20 tys. punktów: poniżej 16 ms do następnej klatki. W trakcie ciągłej pracy nie ma zapisu stanu. Zapis następuje po 400 ms przerwy, a najpóźniej 2 s po pierwszej niezapisanej zmianie.
- **C3.** Błąd zapisu stanu (brak miejsca) jest widoczny dla użytkownika.
- **C4.** Wczytanie pliku 206 MB w przeglądarce: czas krótszy od wyjściowego. Szczyt pamięci karty niższy o rozmiar napisu UTF-16 (ok. 2× rozmiaru pliku). Cel liczbowy czasu ustalam po rozbiciu czasu na etapy (krok 1).
- **C5.** Rozmiar głównego JS: cel ustalam po analizie paczki (krok 1). Mierzy się dwa przypadki: bez zapisanych usług i z zapisanymi usługami.

**Nie-cele:**
- podmiana całej listy punktów (527 ms): operacja jednorazowa, mierzona, bez celu;
- zmiana silnika mapy;
- zmiana formatu pliku projektu i wykazu współrzędnych;
- zmiana wyników obliczeń;
- pamięć dokumentu GML (ok. 0,9 GB procesu desktopowego na plik 150 MB): osobna koncepcja, patrz „Kierunki dalsze”;
- pojedyncze klatki 100–300 ms przy przebudowie buforów WebGL GML (PLAN.md);
- wersja webowa na telefonie jako cel tej koncepcji;
- więcej niż ok. 20 tys. punktów w projekcie (patrz „Decyzje”).

## Decyzje

- **Skala: do 20 tys. punktów.**
  - Jeśli trzeba będzie obsłużyć 100 tys. i więcej, ta koncepcja nie wystarczy. Potrzebne będą wtedy:
    - punkty w IndexedDB zamiast localStorage;
    - zapis w częściach;
    - rysowanie punktów przez GPU: warstwa WebGL z OpenLayers albo istniejący renderer `glrender.ts`.
  - Ta decyzja musi zapaść przed krokiem 2.
- **Telefon poza celem.** Kroki nie zależą od wyników na Androidzie.
- **Bez SIMD i bez podziału modułu WASM.** Nie ma przesłanki, że SIMD przyspieszy parser XML. Podział modułu WASM nie jest możliwy bez przeniesienia eksportu punktów do GML (`points_to_gml` w `gml.svelte.ts:11`) do wątku roboczego.

## Rozwiązania

### R1. Zapis stanu

- `$effect(saveProject)` w `App.svelte` zastępuje efekt, który planuje zapis:
  - debounce 400 ms;
  - `maxWait` 2 s.
- Zapis natychmiastowy przy `pagehide` i `visibilitychange` (strona ukryta).
  - Najpierw sprawdzam, czy `pagehide` działa w WebView2 przy zamknięciu okna Tauri.
  - Jeśli nie działa, dochodzi `getCurrentWindow().onCloseRequested` z `@tauri-apps/api/window`.
- `write()` przy błędzie `QuotaExceededError` pokazuje trwały komunikat: „Projekt jest za duży, żeby zapisać go w przeglądarce. Zapisz go do pliku.” Dziś zapis zawodzi po cichu.

### R2. Zaznaczenie bez przebudowy mapy

- `MapHandle` dostaje metodę `setSelection(ids: ReadonlySet<string>)`. Zmienia ona właściwość `selected` tylko u punktów, które weszły do zaznaczenia albo z niego wyszły. Punkty znajduje po `pid` przez `Feature.setId`/`getFeatureById`.
- `setPoints(points)` przestaje przyjmować zaznaczenie. W App.svelte są dwa osobne efekty.
- Zaznaczenie wszystkich punktów nadal zmienia 20 tys. obiektów. Ten przypadek jest mierzony, ale nie ma celu.

### R3. GML z bajtów

- Dekodowanie (UTF-8, a przy błędzie Windows-1250) przechodzi z `app/src-tauri/src/gml.rs` do `pikieta-gml` jako `GmlDocument::parse_bytes(&[u8])`. Korzystają z niej Tauri i WASM, więc nie ma dwóch różnych reguł.
- `pikieta-wasm` dostaje konstruktor `GmlDoc::from_bytes(bytes: &[u8])`. Konstruktor tekstowy `GmlDoc::new(&str)` zostaje dla warstw z pliku projektu (`{ text }`).
- Wątek roboczy przekazuje `Uint8Array` z `File.arrayBuffer()` bez `TextDecoder`.
- Kopia bajtów do pamięci WASM zostaje. Pamięć WASM się nie kurczy, więc szczyt pamięci w WASM nie maleje. Maleje szczyt po stronie JS.
- Funkcja `decode` w `files.svelte.ts:70` duplikuje `decodeGml` z `gmltext.ts`. Zostaje tylko ta druga.
- **Eksperyment, nie plan:** `[profile.release.package.pikieta-gml] opt-level = 3` w głównym `Cargo.toml`. Przyjmuję go tylko wtedy, gdy rozbicie czasu (krok 1) pokaże, że dominuje parser, a zysk przeważa wzrost rozmiaru WASM. Zmiana dotyka też wersji natywnej.

### R4. Start

- **Kolejność działań:**
  1. analiza paczki (`rollup-plugin-visualizer`, jednorazowo, bez dodawania do zależności);
  2. lista modułów do `import()` według rzeczywistej wagi.
- **Kandydaci:**
  - `LayerCatalog` i `ImportPreview` (statycznie w `App.svelte:7–8`);
  - `CrsChange` (`Ribbon.svelte:18`);
  - `ReportView` (`ToolPanel.svelte:5`);
  - gałęzie WMTS i warstw wektorowych w `buildLayer` (`maplayers.ts`) oraz `countText` (`layers.svelte.ts:8`), żeby `ogc.ts` i `vectorlayers.ts` wypadły z paczki startowej.
- Użytkownik z zapisanymi usługami i tak pobierze te moduły przy starcie. Zysk dotyczy pozostałych użytkowników.
- Okna ładowane leniwie pokazują w miejscu treści stan „Wczytywanie…”, dopóki moduł nie dotrze.

## Rozważane i odrzucone alternatywy

- **Zapis w Web Workerze albo w IndexedDB.** Odłożony: przy celu „bez zapisu w trakcie pracy” wystarcza debounce z `maxWait`. Wraca przy decyzji o skali ponad 20 tys. punktów.
- **Różnicowe `setPoints`** (porównywanie całej listy z mapą). Odrzucone: edycja pola nie przebudowuje mapy, a zaznaczenie załatwia R2. Porównywanie list to nowy algorytm i ryzyko rozjazdu mapy z listą.
- **Szyna zdarzeń zmian punktów i `$state.raw`.** Odrzucone: wymaga zmiany wszystkich miejsc edycji punktów (tabela, import, zmiana układu), a pomiar nie pokazał takiej potrzeby.
- **SIMD i podział WASM:** patrz „Decyzje”.
- **Indeks GML w postaci binarnej zamiast JSON.** Odłożony: tylko jeśli rozbicie czasu pokaże, że dominuje `JSON.parse`.
- **Strumieniowe parsowanie GML.** Odrzucone: edycja atrybutów i zapis bajt w bajt wymagają drzewa.

## Ryzyka

- **Utrata zmian przy awarii przeglądarki:** przepada najwyżej to, co zmieniło się od ostatniego zapisu, czyli do 2 s pracy (`maxWait`). Zamknięcie strony lub okna wymusza zapis.
- **Różnice w dekodowaniu:** wspólna funkcja w `pikieta-gml` musi dawać ten sam tekst co dzisiejsze ścieżki. Pilnuje tego test na plikach UTF-8, Windows-1250 i z BOM.
- **Opóźnienie leniwego ładowania:** pierwsze otwarcie okna przy wolnej sieci trwa dłużej, a użytkownik widzi wtedy stan „Wczytywanie…”.
- **Zaznaczenie wszystkich punktów** zostaje kosztowne (R2).

## Kolejność wdrożenia

### Krok 1. Instrumentacja i pomiar wyjściowy

- **Pliki do zmiany:**
  - `app/src/lib/perf.ts`: funkcja `untilFrame(label, since)`, która mierzy czas do następnej klatki (`requestAnimationFrame`);
  - `app/src/lib/PointTable.svelte`: pomiar edycji pola;
  - `app/src/App.svelte`: pomiar zaznaczenia (`onMapClick`) i efektu punktów;
  - `app/src/lib/project.svelte.ts`: pomiar `write()`;
  - `app/src/lib/gml.worker.ts`: czasy etapów (dekodowanie, parser, `index_json`) przez `performance.now()`, zwracane w odpowiedzi, bo w wątku roboczym `note()` nie działa (brak `localStorage`);
  - `PLAN.md`: tabela wyników.
- **Pliki do utworzenia:** brak. Punkty testowe generuje się w konsoli przez `addPoints` z prostym generatorem o stałym ziarnie. Opis procedury trafia do PLAN.md.
- **Procedura:**
  - build `vite build` + `vite preview` i Tauri w trybie release;
  - zapisać datę, maszynę i przeglądarkę;
  - pamięć mierzyć Menedżerem zadań przeglądarki;
  - rozmiar paczki brać z `vite build` (gzip) i z jednorazowej analizy paczki.
- **Gotowe, gdy:** PLAN.md ma tabelę wyjściową dla C1–C5, z rozbiciem czasu wczytania GML na etapy. Cele C4 i C5 mają wtedy wpisane liczby.

### Krok 2. Zapis stanu i zaznaczenie (R1, R2)

- **Warunek:** decyzja o skali (20 tys.) potwierdzona.
- **Pliki do zmiany:**
  - `app/src/App.svelte`: efekty zapisu, osobne efekty punktów i zaznaczenia, `pagehide`/`visibilitychange`;
  - `app/src/lib/project.svelte.ts`: planowanie zapisu, `flushSave()`, komunikat przy błędzie zapisu;
  - `app/src/lib/map.ts`: `setSelection`, `setPoints` bez zaznaczenia, `Feature.setId(pid)`;
  - ewentualnie `app/src/App.svelte` z `onCloseRequested`, jeśli `pagehide` nie działa w WebView2.
- **Gotowe, gdy:**
  - C1 i C2 spełnione według procedury z kroku 1;
  - komunikat przy błędzie zapisu sprawdzony przez zapełnienie localStorage w konsoli;
  - po zamknięciu i otwarciu karty ostatnia zmiana jest zapisana.

### Krok 3. GML z bajtów (R3)

- **Pliki do zmiany:**
  - `crates/pikieta-gml/Cargo.toml`: zależność `encoding_rs`;
  - `crates/pikieta-gml/src/`: `GmlDocument::parse_bytes`;
  - `app/src-tauri/src/gml.rs`: użycie `parse_bytes` zamiast własnego dekodowania;
  - `crates/pikieta-wasm/src/lib.rs`: `GmlDoc::from_bytes`;
  - `app/src/lib/gml.worker.ts`: przekazanie `Uint8Array`, `textOf` tylko dla `{ text }`;
  - `app/src/lib/files.svelte.ts`: `decode` zastąpione przez `decodeGml`.
- **Testy do utworzenia** w `crates/pikieta-gml`: `parse_bytes` dla UTF-8, Windows-1250 i UTF-8 z BOM daje ten sam tekst co dziś, a zapis pliku UTF-8 jest bajt w bajt (istniejące testy `round_trip_is_byte_identical` i `isap_samples` dalej przechodzą).
- **Gotowe, gdy:**
  - cel C4 (wpisany w kroku 1) spełniony na pliku 206 MB z `test_gml/`;
  - `cargo test` przechodzi;
  - wczytanie pliku w Windows-1250 w przeglądarce i w Tauri daje te same polskie znaki co przed zmianą.

### Krok 4. Start (R4)

- **Pliki do zmiany:** według analizy z kroku 1, z kandydatów:
  - `app/src/App.svelte`;
  - `app/src/lib/Ribbon.svelte`;
  - `app/src/lib/ToolPanel.svelte`;
  - `app/src/lib/maplayers.ts`;
  - `app/src/lib/layers.svelte.ts`.
- **Gotowe, gdy:**
  - cel C5 (wpisany w kroku 1) spełniony dla obu przypadków;
  - okna ładowane leniwie działają przy ograniczeniu sieci „Fast 4G”.

## Kierunki dalsze (poza tą koncepcją)

- **Pamięć dokumentu GML:** drzewo z przedziałów bajtów oryginalnego pliku w jednej tablicy i edycje w osobnej mapie zmian. Do tego czasu pamięć ogranicza zwalnianie warstw GML (PLAN.md, „zwalnianie warstw GML z pamięci”). Wymaga osobnej koncepcji i przeglądu.
- **Skala ponad 20 tys. punktów:** patrz „Decyzje”.

## Wyniki wdrożenia (28.11.2026)

Szczegóły i tabela „przed → po” są w [PLAN.md](PLAN.md), we wpisie „optymalizacja”.

- **Krok 1:** pomiar wyjściowy na zbudowanej aplikacji. Wczytanie GML w przeglądarce trwało 4,5 s dla pliku 206 MB, a nie ok. 9 s, jak podawał wcześniejszy pomiar w trybie deweloperskim. Ustalone cele:
  - **C4:** czas krótszy niż 4,5 s;
  - **C5:** główny JS mniejszy niż 309,6 kB gzip.
- **Krok 2 (C1–C3) spełniony.**
  - Zmiana pola i zaznaczenie przy 20 tys. punktów zajmują ok. 1 ms pracy wątku.
  - Zapis stanu odbywa się po przerwie w pracy, z komunikatem przy braku miejsca.
- **Krok 3 (C4) niespełniony.**
  - Przekazanie bajtów do WASM okazało się wolniejsze niż napis, więc przeglądarka zostaje przy dotychczasowej drodze.
  - Zostało wspólne dekodowanie w rdzeniu dla aplikacji desktopowej.
- **Krok 4 (C5) spełniony.** Główny JS przy starcie ma 266,7 kB gzip zamiast 309,6 kB. Pozostałe okna z listy kandydatów (podgląd importu, zmiana układu, raport) ważą po kilka kB, więc zostają w głównej paczce.
