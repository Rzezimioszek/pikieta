# Zbiorczy raport przeglądu — koncepcja_menedzer_danych.md

Tryb: pełny przegląd bez zatrzymywania (etapy 5 → 9). Koncepcja to linie 1–115, plan wdrożenia to linie 116–130.

Raporty etapów:
- [zoom_out_report.md](zoom_out_report.md)
- [comprehension_report.md](comprehension_report.md)
- [critic_report.md](critic_report.md)
- [intermediate_zoom_out_report.md](intermediate_zoom_out_report.md)
- [implementation_readiness_report.md](implementation_readiness_report.md)

## Werdykt

**Dokument nie przechodzi w obecnym zakresie.**
- Jądro koncepcji, czyli zwolnienie pamięci bez utraty warstwy, ma realną podstawę: PLAN.md podaje 0,9 GB na dokument 150 MB.
- Dwa mechanizmy grożą jednak cichą utratą lub uszkodzeniem danych.
- Większość reszty (karty wstążki, okno menedżera, część o usługach) dubluje istniejące miejsca. Jedno uzasadnienie przeczy kodowi.

Zgodne zalecenie etapów 5 i 8: zawęzić dokument do wersji minimalnej, a wstążkę, menedżer i usługi przenieść do notatki „na później”.

## Zadania według priorytetu

### 🔴 Blocker

- **A1. Edycje odtwarzane po numerze obiektu.**
  - Po zmianie pliku albo po „Zastąp plikiem…” lub „Wskaż plik…” trafią po cichu w złe obiekty. Dotyczy to już dziś `restoreLayers` dla warstw ze ścieżką.
  - Poprawka minimalna: odcisk źródła (rozmiar + data zmiany) zapisany przy edycjach. Przy niezgodności edycji nie odtwarzać, tylko zapytać.
  - Odcisk może zwracać `gml_open` w Ruście, bez nowej wtyczki.
  - Na później: klucz `gml:id`.
- **A2. Zwolnienie w przeglądarce bez potwierdzonej kopii w IndexedDB** oznacza utratę warstwy, bo `tx()` połyka błędy. Zwalniać tylko przy istniejącym Blobie w `gmlsrc`, a w przeciwnym razie wyszarzyć przycisk z objaśnieniem.
- **A3. Zwolniona kopia znika z pliku projektu**, bo `layersForProject` zapisuje tylko w stanie `ready`.
  - Treść czytać z Bloba w `gmlsrc`.
  - Dodać opcjonalne pole `released` w `Meta` i `ProjectLayer`, zgodne wstecz.
  - `restoreLayers` i `replaceLayers` nie wczytują zwolnionych warstw.
- **A4. Nierozstrzygnięte decyzje w planie.**
  - Znaczenie „odpięcia” zapisać jako decyzję: zwolnić pamięć, zostawić na liście.
  - Postać okna rozstrzyga wzorzec `<dialog>`, o ile okno w ogóle zostaje.
  - Pytanie o przełącznik „Po kliknięciu” znika razem z tą funkcją (patrz A7).
- **A5. Brak listy plików, testów i kryteriów ukończenia w planie.**
  - Dla wersji minimalnej:
    - gml.svelte.ts;
    - files.svelte.ts;
    - App.svelte (`keepGmlLayers`);
    - LayersPanel.svelte;
    - GmlView.svelte;
    - komenda `gml_open` w Rust;
    - PLAN.md.
  - Testy:
    - zwolnij → restart → wczytaj, z zachowaniem edycji i ukrytych klas;
    - zapis projektu ze zwolnioną kopią;
    - stare rekordy `Meta` bez pola;
    - zmieniony plik blokuje edycje;
    - brak pliku pokazuje „Wskaż plik…”.
- **A6. Brak alternatyw i ryzyk.**
  - Alternatywy, 3–4 pozycje: dwa odrzucone znaczenia „odpięcia”, menedżer i karty odłożone, klucz `gml:id` na później.
  - Ryzyka, 3 pozycje: odtwarzanie edycji, IndexedDB w trybie prywatnym, limit 30 MB.

### 🟡 Major

- **A7.** Usunąć przełącznik „Po kliknięciu”. Jego przesłanka przeczy kodowi: przy `ui.addByClick` App.svelte kończy obsługę przed `runIdentify`.
- **A8.** Odłożyć karty wstążki GML i Usługi sieciowe, okno menedżera i część o usługach.
  - Zwiększają liczbę miejsc obsługi GML z 4 do 5 i dublują LayerCatalog oraz LayersPanel.
  - „Aktywna warstwa” wprowadza drugi stan wyboru obok `ui.active`.
- **A9.** Model stanu w jednym zdaniu:
  - zwolnienie to flaga, a `status` zostaje `loading | ready | error`;
  - „brak pliku” to istniejący `error`;
  - `dirty` to zmiany niewyeksportowane do pliku GML, a edycje są zapisane w programie i w projekcie.
- **A10.** Zapisać relację wersji:
  - desktop: zawsze plik na dysku;
  - przeglądarka: zawsze kopia w IndexedDB;
  - makieta nie może mieszać obu rodzajów.
- **A11.** Wykorzystać istniejący kod zamiast go powielać:
  - wydzielić funkcję `sourceOf(layer)` z `restoreLayers`;
  - wydzielić sprzątanie z `removeLayer` do funkcji wspólnej z odpinaniem;
  - odtwarzanie użyje `load()`.
- **A12.** Zwolnienie GPU: odfiltrować zwolnione warstwy w `keepGmlLayers` (App.svelte) i wyzerować `doc`, `index`, `decoded`, `texts`, `renderedEpsg`, `gmlSelection` i `gmlTableClass`.
- **A13.** Usunąć z tekstu „przezroczystość” warstw GML, bo ta funkcja nie istnieje.

### 🟢 Nit

- **A14.** Nazwy „Zwolnij z pamięci” i „Wczytaj do pamięci” zamiast „Odepnij”. Dopisać je do słownika w PLAN.md.
- **A15.** Kolumna „Rozmiar” (rozmiar Bloba albo rozmiar z odcisku źródła) zamiast „Pamięć”.
- **A16.** Drobne poprawki tekstu:
  - „zbieranina”, „uruchamia się szybciej”, „przenoszę”, „wraca lista podkładu”;
  - gwiazdka bez legendy, ```text przy makietach;
  - nazwa karty Widok w PLAN.md.
- **A17.** Problem już istniejący, poza zakresem: na desktopie `replaceLayers` z `{text}` kończy się błędem, bo silnik natywny otwiera tylko ścieżkę.

## Macierz śledzenia

| Ustalenie źródłowe | Zadanie |
| --- | --- |
| E5 ZO 1, E5 IC 1, E7 Critic B2, E7 Struct B2, E7 Style 3, E8 1, E9 IR 6, E9 CD 8 | A1 |
| E7 Critic B3, E8 2 | A2 |
| E5 ZO 8, E5 IC 2, E7 Critic M5, E8 3, E9 IR 2, E9 CD 5 | A3 |
| E5 ZO 7, E9 IR 1, E9 CD 10, E9 Style 1–2 | A4 |
| E9 IR 8, E9 CD 1 | A5 |
| E7 Critic B1, E7 Struct B1–B2, E7 Struct M (cele) | A6 |
| E5 ZO 4, E5 IC 3, E7 Critic M1, E9 CD 11, E9 IR 10 | A7 |
| E5 ZO 2, 3, 5, 6, 10, 12; E7 Critic M2, M6, N2–N4; E6 5, 7, 10, 12; E7 Struct M (makiety, symetria); E9 IR 3–5; E9 CD 2–4, 7 | A8 |
| E5 ZO 8, E6 1, E7 Critic M4, E7 Struct M (stany), E7 Style 1, 4, E8 4–5, E9 IR 2 | A9 |
| E6 4, E8 6, E9 Style 3 | A10 |
| E9 CD 6, 12 | A11 |
| E9 IR 2, E9 CD 6 | A12 |
| E7 Critic M6, E9 CD 9 | A13 |
| E5 ZO 7, E6 2–3, E7 Struct M (nazwy), E7 Style 2, E8 7 | A14 |
| E5 ZO 9, E6 6, E7 Critic M3, E7 Style N, E8 8 | A15 |
| E6 8–9, 11, 13–14; E7 Style N; E7 Struct N; E7 Critic N1; E9 Style 5–6 | A16 |
| E8 6, E9 CD 5 | A17 |

Skróty: E5–E9 to etapy, ZO zoom-out, IC inventive catalyst, Struct structural, IR implementation readiness, CD codebase details.

## Rozbieżność

Odczyt daty zmiany pliku:
- **etap 8:** zwracany przez `gml_open`, bez nowych uprawnień;
- **etap 9:** `fs:allow-stat` albo nowa komenda Rust.

Wariant z etapu 8 jest tańszy.
