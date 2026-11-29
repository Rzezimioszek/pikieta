# Etap 8: Intermediate Zoom Out — koncepcja_optymalizacji.md

Recenzent: `egm-zoom-out` (standard zoom-out-standard). Podstawa: dokument (nie zmieniany od etapu 5) i raporty z etapów 5–7.

## Werdykt

**Werdykt z etapu 5 (brak blokerów architektonicznych) obowiązuje nadal, ale dokument w obecnej postaci nie przejdzie.**
- Oba blokery z etapu 7 są prawdziwe. Każdy usuwa się jednym–dwoma zdaniami.
- Z ok. 45 próśb z etapów 6–7:
  - ok. 12 jest potrzebnych;
  - ok. 10 da się sprowadzić do jednej linijki;
  - reszta to rozrost zakresu.
- Najmniejszy dokument, który przejdzie, będzie krótszy niż obecny.

## Blokery w najtańszej postaci

- **🔴 Cel zapisu ≤16 ms.** Zmienić cel, nie dokładać mechanizmu.
  - Nowe brzmienie: „brak zapisu w trakcie ciągłej pracy; pojedynczy zapis zmierzony”.
  - Debounce dostaje `maxWait` 2 s.
  - Na teraz odpadają: segmenty, paczki, IndexedDB i worker. Wracają przy decyzji o 100 tys. punktów.
  - `requestIdleCallback` nie skraca blokady.
  - Wpis o workerze w „Odrzucone”: „odłożone, bo po zmianie celu zbędne”.
- **🔴 Dwie numeracje kroków.** Jedna numeracja albo odwołania po nazwie.

## Potrzebne

1. **Przyczyny 2–3 poprawić.**
   - Indeks usunąć, bo działa już dziś tak, jak proponowano.
   - Różnicowe `setPoints` zastąpić metodą `setSelection`, która szuka punktów po `pid`. Odpada ryzyko rozjazdu mapy i listy oraz test losowych operacji.
2. **Pomiar na buildzie produkcyjnym** (vite build + preview, Tauri release), zanim zakres kroków będzie wiążący.
3. **Rozbicie 9 s wczytania GML na etapy.** `note()` w workerze po cichu nie działa (perf.ts:4–8). Worker mierzy etapy przez `performance.now()` i zwraca czasy w odpowiedzi.
4. **Jedna liczba kopii pliku:** odpada kopia UTF-16, a kopia bajtów do WASM zostaje.
5. **Limit localStorage:** wpis w ryzykach i widoczne ostrzeżenie przy błędzie zapisu (zmiana w `write()`). Bez migracji do IndexedDB.
6. **Najpierw analiza paczki (visualizer), potem lista `import()`.**
   - Zapisane usługi i tak ładują OGC przy starcie; wystarczy jedno zdanie.
   - Cel startowy skorygować po pomiarze.
7. **Pytanie „20 tys. czy 100 tys.”** to warunek przed krokiem „Interfejs”.
8. **Cel pamięci GML usunąć z tej koncepcji.**
   - 0,9 GB to pamięć procesu desktopowego, a plik 150 MB nie należy do zestawu testowego.
   - Krok 4 zostaje kierunkiem dalszym.
   - W kroku GML zostaje kryterium: szczyt pamięci karty.

## Jedna linijka

- **Baza pomiarowa:** data, maszyna, przeglądarka, tryb budowania, ziarno generatora (`addPoints`).
- **Narzędzia pomiaru:**
  - czas: `timed()` i `note()`;
  - rozmiar paczki: gzip z `vite build`;
  - pamięć: Menedżer zadań przeglądarki.
- **„Podstawienie listy”:** nazwać operację i dać jej cel albo wpisać do nie-celów.
- **Jedno zdanie** o aplikacji i jej wersjach.
- **Dekodowanie w `pikieta-gml`**, wspólne dla web i Tauri. Usuwa duplikat z gml.rs i ryzyko różnic.
- **`pagehide` w WebView2:** sprawdzić, zanim powstanie osobny hak Tauri.
- **Wskaźnik wczytywania** przy leniwym ładowaniu.
- **Poprawki redakcyjne:**
  - usunąć zdanie o osobnym zapisie (to stan obecny);
  - 3,7 s z IndexedDB podać jako obserwację;
  - zdefiniować EGM;
  - link do PLAN.md;
  - odwołania do PLAN.md zamiast dat;
  - wyrównać l. 62 z l. 96.
- **Klatki 100–300 ms przy przebudowie WebGL:** wpis w nie-celach.

## Rozrost zakresu (odrzucić)

- **SIMD:** usunąć z planu. Odpadają wtedy też ryzyko SIMD, sprawdzenie Android WebView i część pytania 2.
- **Osobne profile i dwa crate'y:** najpierw eksperyment po rozbiciu czasu. Pierwsza próba to odłożone `init()`.
- **Indeks binarny:** tylko jeśli dominuje `JSON.parse`.
- **Dodatkowe alternatywy** (`stream()`, kawałki, UTF-8 w JS, podział OpenLayers, osobna warstwa zaznaczenia): nie są potrzebne. Warstwę WebGL z OpenLayers wspomnieć jednym zdaniem przy pytaniu o 100 tys.
- **Szyna zdarzeń i `$state.raw` jako plan:** `$state.raw` zostaje do sprawdzenia, a ryzyko wystarczy opisać jednym zdaniem.
- **Rozpisany przepływ danych rozwiązania 2:** to poziom implementacji.
- **Ryzyka i cele kroku 4:** należą do osobnej koncepcji.
- **Nity stylistyczne:** poprawić przy okazji.

## Najmniejszy dokument, który przejdzie

1. **Problem i przyczyny:**
   - poprawione przyczyny 2–3;
   - jedna liczba kopii;
   - 0,9 GB jako pamięć procesu;
   - baza pomiarowa;
   - zdanie o wersjach aplikacji.
2. **Cele:**
   - edycja i zaznaczenie <16 ms;
   - brak zapisu w trakcie pracy (z `maxWait`);
   - 206 MB <6 s i niższy szczyt pamięci;
   - cel startowy po analizie paczki;
   - „podstawienie listy” z celem albo w nie-celach.
3. **Rozwiązania:**
   - debounce z `maxWait` i `pagehide`;
   - `setSelection`;
   - bajty do WASM z dekodowaniem w `pikieta-gml`;
   - rozbicie czasu wczytania;
   - opt-level jako eksperyment, bez SIMD;
   - visualizer, potem `import()`;
   - odłożone `init()`.
4. **Ryzyka:**
   - utrata danych do `maxWait`;
   - limit localStorage z ostrzeżeniem;
   - zgodność dekodowania;
   - opóźnienie leniwego ładowania;
   - `$state.raw`.
5. **Kolejność:**
   - jedna numeracja;
   - decyzja o 100 tys. przed krokiem „Interfejs”;
   - kryteria zgodne z celami.
