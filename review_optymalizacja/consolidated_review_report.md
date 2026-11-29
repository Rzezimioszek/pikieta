# Zbiorczy raport przeglądu — koncepcja_optymalizacji.md

Przegląd pełny, bez zatrzymywania (etapy 5 → 9). Koncepcja to linie 1–105, plan wdrożenia linie 106–127.

Raporty z etapów:
- [zoom_out_report.md](zoom_out_report.md)
- [comprehension_report.md](comprehension_report.md)
- [critic_report.md](critic_report.md)
- [intermediate_zoom_out_report.md](intermediate_zoom_out_report.md)
- [implementation_readiness_report.md](implementation_readiness_report.md)

## Werdykt

**Kierunek jest dobry i nie ma blokerów architektonicznych, ale dokument w obecnej postaci nie przechodzi.** Trzy rzeczy są źle:
1. **Przyczyny i pomiary.** Część przyczyn przeczy kodowi: indeks punktów i mapa nie reagują na edycję pola, a 132 ms to zapis do localStorage. Pomiary pochodzą z serwera deweloperskiego.
2. **Cel zapisu (≤16 ms) nie ma mechanizmu.** Debounce przesuwa blokadę w czasie, ale jej nie skraca.
3. **Plan wdrożenia nie wskazuje konkretnych plików, API ani testów.** W kroku 4 leniwe ładowanie nie zadziała, bo moduły są importowane statycznie w innych plikach.

Etapy 5 i 8 zgodnie zalecają, żeby dokument raczej skrócić, niż rozbudowywać:
- usunąć SIMD;
- zamiast różnicowego `setPoints` dodać samo `setSelection`;
- cel pamięci GML przenieść do osobnej koncepcji.

## Zadania według priorytetu

### 🔴 Blocker

- **O1. Cel zapisu.** Zmienić na „brak zapisu w trakcie ciągłej pracy, z `maxWait` 2 s; pojedynczy zapis zmierzony”. Wpis o workerze w „Odrzucone” przepisać na „odłożone”. Segmenty i IndexedDB wracają tylko przy celu 100 tys. punktów.
- **O2. Jedna numeracja kroków albo odwołania po nazwie.**
- **O3. Przyczyny 2–3 poprawić.**
  - Edycja pola uruchamia zapis, a zaznaczenie przebudowuje mapę (`selection.has` w efekcie).
  - Usunąć punkt o indeksie, bo już działa tak, jak proponowano.
  - Usunąć zdanie o osobnym zapisie projektu i interfejsu, bo to stan obecny.
  - Różnicowe `setPoints` zastąpić metodą `setSelection(ids)` w `MapHandle`, która szuka punktów po `pid`.
- **O4. Pomiar wyjściowy na buildzie produkcyjnym**, z jedną linijką bazy: data, maszyna, przeglądarka, tryb, ziarno generatora.
  - Narzędzia:
    - czas: `timed()`/`note()`;
    - rozmiar paczki: gzip z `vite build` i visualizer;
    - pamięć: Menedżer zadań przeglądarki.
  - Krok 1 to „Instrumentacja” z listą miejsc: PointTable, App.svelte:206, `write()`. Worker mierzy etapy przez `performance.now()` i zwraca czasy, bo `note()` w workerze nie działa.
- **O5. Krok GML: konkretne pliki i API.**
  - Dekodowanie przenieść do `pikieta-gml` jako `parse_bytes(&[u8])`, używane przez Tauri i WASM. `encoding_rs` trafia do `crates/pikieta-gml/Cargo.toml`.
  - Dodać `GmlDoc::from_bytes`, a konstruktor tekstowy zostaje dla `{text}`.
  - Scalić duplikat `decode` w files.svelte.ts z `decodeGml`.
  - Opt-level tylko jako eksperyment przez `[profile.release.package.pikieta-gml]`.
  - Bez SIMD.
- **O6. Krok „Start”: najpierw analiza paczki.**
  - Lista plików obejmuje maplayers.ts (dynamiczne gałęzie `buildLayer`), layers.svelte.ts (`countText`), ToolPanel.svelte (raport), a także `LayerCatalog`, `ImportPreview` i `CrsChange` z nazwy.
  - Zapisane usługi i tak ładują OGC przy starcie.
  - Pierwsza próba to odłożone `init()` WASM.
  - Podział modułów WASM odpada, dopóki `points_to_gml` jest używane w wątku głównym.

### 🟡 Major

- **O7. Jedna liczba kopii pliku.** Odpada kopia UTF-16, a kopia bajtów do WASM zostaje. Pamięć WASM się nie kurczy.
- **O8. Cel pamięci GML usunąć z tej koncepcji.** Krok 4 zostaje „kierunkiem dalszym”. 0,9 GB opisać jako pamięć procesu desktopowego.
- **O9. Ryzyka do dopisania:**
  - utrata zmian do `maxWait`;
  - limit localStorage (ok. 60–70 tys. punktów) z widocznym ostrzeżeniem zamiast cichego `catch` w `write()`;
  - zgodność dekodowania;
  - opóźnienie leniwego ładowania;
  - `$state.raw` psuje mutacje w miejscu (jeśli zostanie przyjęte).
- **O10. Decyzja o liczbie punktów (20 tys. czy 100 tys.)** jako warunek przed krokiem „Interfejs”, z wartością domyślną 20 tys.
  - Przy 100 tys.: warstwa WebGL OpenLayers albo `glrender.ts`/`gmlmap.ts`.
  - Wartość domyślna dla telefonu: poza celem.
- **O11. Kryteria „gotowe” zgodne z celami:**
  - zapis bez blokady w trakcie pracy;
  - szczyt pamięci przy wczytywaniu GML;
  - cel startowy po analizie paczki;
  - „podstawienie listy” z nazwą operacji i celem albo w nie-celach.
- **O12. Plan testów.**
  - Rust: test `parse_bytes` dla UTF-8, Windows-1250 i BOM oraz istniejące testy bajt w bajt.
  - Frontend: brak runnera, więc test ręczny według opisanej procedury albo jawna decyzja o vitest.
  - Zapis bajt w bajt w przeglądarce dotyczy tylko plików UTF-8, bo `xml()` zwraca UTF-8.
- **O13. Krok 2: pliki i kontrakty.**
  - files.svelte.ts (`saveProjectFile`);
  - App.svelte:231–232 i miejsce `pagehide`;
  - najpierw sprawdzić `pagehide` w WebView2, a hak Tauri dodać tylko wtedy, gdy nie działa;
  - sygnatura `setSelection`.
- **O14. Nowe pliki oznaczone jako „utworzyć”.**

### 🟢 Nit

- **O15.** Zdanie o tym, czym jest aplikacja i jakie ma wersje. Rozwinąć skrót EGM, dodać link do PLAN.md, zamienić daty na odwołania.
- **O16.** Klatki 100–300 ms przy przebudowie WebGL wpisać do nie-celów.
- **O17.** Drobny styl:
  - „wyraźnie się zacina”, rankingi w nagłówkach, „docelowo”, „na teraz”;
  - „funkcja `cfg`”;
  - pełne ścieżki;
  - nagłówek „Odrzucone” zamienić na „Rozważane i odrzucone alternatywy”;
  - wyrównać l. 62 z l. 96.

## Macierz śledzenia

| Ustalenie | Zadanie |
| --- | --- |
| E5 ZO 3, E5 IC 1, E7 Des B, E7 Str B1, E7 Sty M5, E8 B1 | O1 |
| E6 1, E7 Str B2, E8 B2, E9 Sty 6 | O2 |
| E5 ZO 1, 2, 8, E5 IC 2, E6 12, E7 Des M1, E7 Sty M3, M6, E8 P1, E9 CD M1, M2 | O3 |
| E5 ZO 4, 5, 11, E6 3, E7 Des M2–M3, E7 Str M2–M3, E7 Sty M1, E8 P2–P3, E9 IR B1, E9 CD M3, E9 Sty 1–2 | O4 |
| E5 ZO 5, 6, E5 IC 6, E7 Des M5–M7, E7 Str M6, E8 sekcja 4, E9 IR B2, E9 CD M4–M5 | O5 |
| E5 ZO 7, E5 IC 5, E7 Des M8, E9 IR B3, E9 CD B1–B2, N1 | O6 |
| E7 Des M4, E7 Str M6, E7 Sty M4, E8 P4 | O7 |
| E6 9–10, E7 Str M1, E7 Sty M2, E8 P8 | O8 |
| E5 IC 3, E7 Des M9, E7 Str M5, E7 Sty M5, E8 P5 | O9 |
| E5 IC 4, E6 4, E9 IR M4, E9 CD M8, E9 Sty 7 | O10 |
| E6 2, 13, E7 Des N1, E9 IR M3, E9 Sty 3–4, 8 | O11 |
| E9 IR M2, E9 CD M6, E7 Str M5 | O12 |
| E5 ZO 9, E6 14, E9 IR M1, E9 CD M1, N3 | O13 |
| E9 CD M7 | O14 |
| E6 6–9, E7 Str N7, E7 Sty N | O15 |
| E5 ZO 10 | O16 |
| E7 Sty N1–N10, E7 Str N1–N6, E9 Sty 9–12 | O17 |

Skróty: E5–E9 to etapy; ZO zoom-out, IC inventive catalyst, Des design, Str structural, Sty style, IR implementation readiness, CD codebase details; P to punkt sekcji „Potrzebne” w etapie 8.

## Odrzucone jako rozrost zakresu (według etapu 8)

- SIMD z wykrywaniem i modułem zapasowym;
- dwa crate'y i osobne profile;
- indeks binarny GML (tylko gdyby pomiar pokazał, że dominuje `JSON.parse`);
- szyna zdarzeń zmian punktów;
- segmentowany zapis i IndexedDB dla punktów;
- rozpisany przepływ transferable;
- dodatkowe alternatywy (`File.stream()`, przetwarzanie w kawałkach, UTF-8 w JS, podział OpenLayers);
- ryzyka i cele kroku „Pamięć GML”.
