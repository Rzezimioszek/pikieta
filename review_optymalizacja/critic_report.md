# Etap 7: Critic Review — koncepcja_optymalizacji.md (linie 1–105)

Recenzenci:
- `egm-design` i `egm-structural`, według standardu feature-spec-standard;
- `egm-style`, według zasad z persony.

## Design Critic

**Werdykt:** wymaga poprawek. Jest 1 blocker, 9 majorów i 5 nitów. Struktura zgodna ze standardem.

- **🔴 Cel „zapis ≤16 ms” nie ma mechanizmu** (l. 28, 52–57, 95).
  - Debounce nie skraca synchronicznego `JSON.stringify` + `setItem` (117 ms i więcej).
  - Do wyboru:
    - złagodzić cel;
    - albo osobne klucze `points`, `calcs`, `report` z zapisem tylko zmienionej części;
    - albo `requestIdleCallback`;
    - albo IndexedDB z `$state.snapshot` (z pomiarem kosztu klonowania).
- **🟡 Przyczyny 2–3 przeczą kodowi.**
  - Zmiana kodu punktu (PointTable.svelte:72) nie uruchamia `setPoints` ani `PointIndex`, więc 132 ms to głównie zapis.
  - Zaznaczenie (158 ms) naprawdę przebudowuje mapę, bo efekt czyta `selection.has` dla wszystkich punktów.
  - Krok 1 ma rozbić czas na składowe.
- **🟡 Pomiary z trybu deweloperskiego.** Mierzyć na `vite build` + `vite preview` i na `tauri build`.
- **🟡 Metoda pomiaru nie obejmuje wszystkich celów.**
  - `note()` nie działa w workerze, bo nie ma tam `localStorage`. Flagę trzeba przekazać w wiadomości.
  - Pamięć nie ma narzędzia pomiaru: proponowane `WebAssembly.Memory.buffer.byteLength` i Menedżer zadań z opisaną procedurą.
  - Punkty trzeba generować deterministycznie.
- **🟡 Bilans kopii jest nieścisły.**
  - `&[u8]` też jest kopiowane do WASM, a Windows-1250 tworzy dodatkowy `String`.
  - Odpada jedna kopia (UTF-16, ok. 2× rozmiaru), nie dwie.
  - Pamięć WASM się nie kurczy, więc liczy się szczyt w WASM.
  - Wykrywanie kodowania ma być zgodne z `decodeGml` i deklaracją `encoding`.
- **🟡 Cel „<6 s” bez rozbicia czasu.**
  - Nie wiadomo, ile zabiera `JSON.parse(index_json())` dla 156 tys. obiektów.
  - Przy SIMD brak przesłanki, że pomoże.
  - Rozważyć indeks binarny zamiast JSON.
- **🟡 SIMD a WebKitGTK (Tauri na Linuksie).** Moduł obliczeń bez SIMD w silniku przeglądarki oznacza, że cała aplikacja nie wstaje. Potrzebne są wykrywanie SIMD i moduł zapasowy, albo SIMD tylko w module GML.
- **🟡 `opt-level = 3` zwiększa rozmiar WASM**, co koliduje z celem startowym. Osobne profile: `-O3` dla GML, `s`/`z` dla obliczeń.
- **🟡 „<200 kB gzip” bez analizy paczki.**
  - Nie wiadomo, ile waży OpenLayers.
  - Zapisane usługi (`ui.services`, `ui.layers`) i tak ładują `ogc.ts` i `vectorlayers.ts` przy starcie.
  - Cele trzeba podać dla obu przypadków.
- **🟡 Za mało alternatyw.**
  - Odrzucenie workera jest nieudowodnione, bo structured clone zwykle jest tańszy niż `stringify`.
  - Brak alternatyw: zapis przyrostowy, `File.stream()`, indeks binarny, podział OpenLayers.
- **🟡 Ryzyka bez `$state.raw` i limitu localStorage.**
  - `$state.raw` psuje mutacje w miejscu: PointTable:72, `push`, przypisanie indeksu.
  - Limit ok. 60–70 tys. punktów, a błąd jest połykany po cichu.
- **🟢 Nit:**
  - brak celu dla „podstawienia listy” (import, przeliczenie układu);
  - „dwóch–kilku obiektów” nie obejmuje zaznaczenia wszystkich;
  - podział zapisu już istnieje;
  - rysowanie 20 tys. etykiet z `declutter` nie jest zmierzone;
  - w kroku 4 Windows-1250 a przedziały bajtów; pamięć WASM się nie kurczy, więc zwolnienie warstwy pomaga tylko przez ponowne użycie pamięci.

## Structural

**Werdykt:** wymaga poprawek. Są 2 blockery, 6 majorów i 7 nitów. Wszystkie obszary wymagane przez standard mają swoje sekcje.

- **🔴 Cel zapisu bez rozwiązania, sprzeczny z uzasadnieniem w „Odrzucone” (l. 95).** Trzeba zmienić cel albo dodać mechanizm (zapis przyrostowy, idle, IndexedDB), a potem przepisać odrzucenie.
- **🔴 Dwie numeracje „kroków”** (l. 30, 97, 127). Odsyłać po nazwie albo ujednolicić numerację.
- **🟡 Krok 4 jest jednocześnie celem i „osobnym projektem”.** Przenieść go do nie-celów albo do sekcji „Kierunki dalsze”.
- **🟡 Brak metody pomiaru pamięci, rozmiaru gzip i czasu do pierwszej mapy.** `note()` mierzy tylko czas.
- **🟡 Niepowtarzalna baza pomiarowa:** brak opisu sprzętu, przeglądarki, trybu budowania i ziarna generatora.
- **🟡 Za mało alternatyw.**
  - Rozwiązanie 2: strumień, kawałki, UTF-8 w JS.
  - Rozwiązanie 3: brak progu decyzji o podziale.
  - Zaznaczenie: osobna warstwa.
- **🟡 Luki w ryzykach:**
  - limit localStorage;
  - różnice w wykrywaniu kodowania przez `encoding_rs`;
  - `$state.raw`;
  - zamknięcie okna Tauri bez zapisu;
  - SIMD bez wariantu awaryjnego;
  - krok 4 nie ma żadnych ryzyk.
- **🟡 Przepływ danych rozwiązania 2.**
  - Co z wariantem `{text}` w `GmlSource`?
  - Czy bufor jest przekazywany jako transferable?
  - Kopie przed i po trzeba rozpisać.
  - 3,7 s z IndexedDB myli się z czasem natywnym.
- **🟢 Nit:**
  - brak powiązań problem → przyczyna → rozwiązanie i inna kolejność tych sekcji;
  - „tym samym skryptem” odnosi się do skryptu, który jeszcze nie istnieje;
  - niejednolite listy;
  - nagłówek „Odrzucone” bez rzeczownika;
  - niezapisane założenie o unikalnych `id` (zmiana numeru to usunięcie i dodanie);
  - `$state.raw` bez progu decyzji;
  - daty zamiast odwołań do commitów lub PLAN.md.

## Style

**Werdykt:** brak blockerów, 6 majorów i 10 nitów.

- **🟡 l. 3:** „w tej sesji” trzeba zastąpić datą, maszyną, przeglądarką i trybem.
- **🟡 l. 11, 21:** 0,9 GB to pamięć całego procesu desktopowego, nie samo drzewo.
  - „W przeglądarce szybciej” i „2–3 pliki” to hipotezy.
  - Proporcja „6×” jest niepewna, więc cel „<3×” może być źle skalibrowany.
- **🟡 l. 57:** stan obecny opisany jako zmiana. „Niezależnie od tego, co się zmieniło” (l. 10) jest za mocne.
- **🟡 l. 20, 29, 66:** trzy różne liczby kopii pliku.
- **🟡 l. 101:** ryzyko utraty danych jest szersze niż 400 ms. Przepada wszystko od ostatniej przerwy, bo nie ma `maxWait`. „Rzadkie przypadki” to ocena bez danych.
- **🟡 l. 62 kontra l. 96:** raz koszt jest nieznany, raz podany jako fakt.
- **🟢 Nit:**
  - „wyraźnie się zacina” zamiast odniesienia do budżetu 16 ms;
  - „zwłaszcza na telefonie”;
  - rankingi w nagłówkach;
  - zbędne „docelowo”;
  - „tym samym skryptem”;
  - zdanie o SIMD odpowiada samo sobie;
  - „korzysta z tych samych zmian”;
  - „funkcja `cfg`” zamiast „cechy Cargo”;
  - „łagodzi problem”;
  - powtórzenie w l. 104.
