# Etap 5: Initial Zoom Out — koncepcja_optymalizacji.md

Recenzenci: `egm-zoom-out` (zoom-out-standard) i `egm-inventive-catalyst` (REVIEW). Tło: App.svelte, project.svelte.ts, map.ts, gml.worker.ts, pikieta-wasm/src/lib.rs, perf.ts, PLAN.md.

## Zoom Out

**Werdykt:** brak blokerów. Cel, motywacja i nie-cele są jasne, a krok 4 słusznie wydzielono. Część przyczyn nie zgadza się jednak z kodem, jeden cel przeczy wybranemu rozwiązaniu, a jeden mechanizm jest nadmiarowy.

1. **🟡 Przyczyny 2 i 3 nie pasują do kodu przy edycji pola.**
   - `PointIndex.byId` (project.svelte.ts:209) czyta tylko tablicę i `p.id`, a `setPoints` czyta `id` i współrzędne.
   - Zmiana kodu punktu (PointTable.svelte:72) nie przelicza ani indeksu, ani mapy.
   - 132 ms to prawie na pewno `$effect(saveProject)` (117 ms) plus tabela.
   - Proponowana zmiana indeksu opisuje stan obecny.
   - Zalecenie: rozbić pomiar na składowe, a punkt o indeksie usunąć albo przenieść do „do sprawdzenia”.
2. **🟡 Różnicowe `setPoints` jest nadmiarowe wobec celów.** Mapa przebudowuje się od zera tylko przy zaznaczeniu (158 ms), bo `setPoints` czyta `selection.has()` dla każdego punktu.
   - Wystarczy osobna metoda `setSelection`, która zmienia `selected` na kilku obiektach znalezionych po `pid`.
   - Pełne porównanie listy z mapą odłożyć do pomiaru, który pokaże problem.
3. **🟡 Cel „zapis ≤16 ms” przeczy debounce.**
   - Odroczenie przenosi 117 ms i więcej na chwilę bezczynności, ale nie skraca blokady.
   - Uczciwy cel: „brak zapisu w trakcie ciągłej pracy”.
   - Przy 100 tys. punktów projekt ma ok. 7,5 MB, więcej niż limit localStorage (ok. 5 MB). Wtedy `write()` po cichu przestaje zapisywać.
4. **🟡 Pomiary z serwera deweloperskiego Vite.**
   - Tryb deweloperski Svelte i niespakowany kod mogą zawyżać czasy.
   - Mierzyć na `vite build` i `vite preview` oraz w Tauri w wydaniu release.
   - Dopiero potem potwierdzić zakres kroków 2 i 3.
5. **🟡 9 s wczytania GML bez rozbicia na etapy.**
   - Nie wiadomo, ile zabiera `TextDecoder`, przekazanie napisu do WASM, parser, a ile `index_json` i `JSON.parse`.
   - `opt-level = "s"` jest w głównym Cargo.toml i obejmuje też Tauri. Zmiana poziomu dotknie wersji natywnej i rozmiaru WASM, więc koliduje z krokiem 3.
   - SIMD nie ma przesłanki, że pomoże, czyli to optymalizacja na zapas.
   - Zalecenie: `note()` wokół każdego etapu, a opt-level i SIMD tylko jako eksperyment.
6. **🟢 Dekodowanie bajtów umieścić w rdzeniu `pikieta-gml`**, a nie w `pikieta-wasm`. Dziś ta logika jest w app/src-tauri/src/gml.rs:63–70. Jedna funkcja w rdzeniu usunie duplikat.
7. **🟢 Tańsza alternatywa dla dwóch modułów WASM:** odłożyć `init()` w wątku głównym do pierwszego obliczenia. Listę leniwego ładowania rozpisać po analizie paczki (visualizer), bo OpenLayers może stanowić większość głównego JS.
8. **🟢 „Projekt i interfejs zapisują się osobno”** to już jest prawda (App.svelte:231–232).
9. **🟢 Wyzwalacze zapisu.**
   - Zapis przed „Zapisz projekt” nie ma związku z plikiem projektu.
   - Dziś nie ma obsługi `pagehide` ani `visibilitychange`.
   - Trzeba sprawdzić, czy `pagehide` działa w WebView2. Jeśli tak, osobny hak Tauri jest zbędny.
10. **🟢 Pominięty zmierzony problem:** klatki 100–300 ms przy przebudowie buforów WebGL (PLAN.md:152). Dopisać do nie-celów albo „Do rozstrzygnięcia”.
11. **🟢 „Skrypt pomiarowy”:** wystarczą istniejące `timed()` i `note()` z perf.ts oraz generator punktów przez `addPoints`.

## Inventive Catalyst

1. **🟡 Fałszywy kompromis „trwałość kontra blokada wątku”.**
   - Debounce zmienia częstotliwość zapisu, nie jego koszt. Bez `maxWait` przy ciągłym pisaniu zapis nie następuje wcale.
   - Rozwiązanie (Segmentation): osobne segmenty z flagą „brudny” (`crs`/`precision`, `calcs`, `report`, `points`), a punkty w paczkach po ok. 1000. Do tego debounce z `maxWait` 2 s.
   - Koszty: migracja z `pikieta.project.v1`, składanie segmentów i ich spójność po awarii.
2. **🟡 Fałszywy kompromis „porównanie list albo rozjazd mapy”.**
   - Informacja o tym, co się zmieniło, istnieje w `addPoints`, `removePoints` i `renamePoint`, ale jest wyrzucana.
   - Rozwiązanie (Inversion i Intermediary): szyna zdarzeń `added`, `removed`, `updated` i `replacedAll`. Mapa aktualizuje obiekty przez `getFeatureById`, a indeks i paczki zapisu przyrostowo. Punkty trzymane jako `$state.raw`.
   - Koszty: dyscyplina, bo `bind:value` w tabeli omija szynę; pominięte zdarzenie zastępuje błąd porównania.
3. **🟡 Granica trwałości.**
   - Przy ok. 7,5 MB `write()` połyka `QuotaExceededError` i stan po cichu przestaje się zapisywać.
   - Rozwiązanie: punkty w IndexedDB, a przy przekroczeniu limitu trwałe ostrzeżenie dla użytkownika.
   - Koszt: IndexedDB przy `pagehide` nie daje gwarancji zapisu.
4. **🟢 Między „obiektami OpenLayers” a „własnym rendererem” jest trzecia droga:** warstwa WebGL z OpenLayers dla symboli punktów i warstwa Canvas tylko dla etykiet w widoku. Mieści się to w nie-celu „bez zmiany silnika mapy”.
5. **🟢 Leniwe ładowanie z wczytaniem z wyprzedzeniem** (`requestIdleCallback` po pierwszym narysowaniu mapy albo przy najechaniu na przycisk) zamiast samego wskaźnika wczytywania. Warunkować `saveData`.
6. **🟢 WASM kompilowany raz** (`compileStreaming`) i przekazany do wątku roboczego, gdy podział się nie opłaci. Gdy się opłaci, zamiast dwóch crate'ów użyć cechy Cargo `gml`.

**Bez uwag:**
- limit 4 GB wasm32;
- kierunek kroku 4;
- przejście na bajty i `encoding_rs`.
