# Etap 6: Test zrozumienia — koncepcja_optymalizacji.md

Recenzent: `egm-comprehension`, bez standardu i bez kontekstu. FeatureRange: linie 1–105, DetailedRange: linie 106–127.

## Parafraza: FeatureRange (linie 1–105)

### Co dokument proponuje

Dokument proponuje przyspieszyć aplikację „Pikieta” w czterech obszarach:
1. **Interfejs przy dużej liczbie punktów:**
   - zapis stanu odroczony o 400 ms, z wymuszonym zapisem przy ukryciu lub zamknięciu strony, przed „Zapisz projekt” i przy zamknięciu okna Tauri;
   - różnicowa aktualizacja punktów na mapie, z osobnym efektem dla zaznaczenia;
   - indeks `id → punkt` przebudowywany tylko przy zmianie zbioru identyfikatorów.
2. **Wczytywanie GML w przeglądarce:** surowe bajty do WASM, dekodowanie w Rust (`encoding_rs`), strojenie kompilacji (`-O3`, SIMD).
3. **Start:** leniwe ładowanie przez `import()`, możliwy podział WASM na obliczenia i GML.
4. **Pamięć GML (osobny projekt):** drzewo z przedziałów bajtów w arenie, edycje w osobnej mapie zmian.

Każdy krok zaczyna się i kończy pomiarem.

Cele:
- 16 ms na edycję i zaznaczenie;
- poniżej 6 s dla pliku 206 MB;
- pamięć poniżej 3× rozmiaru pliku;
- główny JS poniżej 200 kB gzip.

Odrzucone: zapis w Web Workerze, wirtualizacja punktów, strumieniowe parsowanie.

### Jak działa obecny system według dokumentu

- **Zapis:** cały projekt przez `JSON.stringify` do localStorage po każdej zmianie, w wątku interfejsu.
- **Punkty na mapie:** warstwa jest budowana od zera przy każdej zmianie punktów lub zaznaczenia, a `PointIndex.byId` odbudowuje się w całości.
- **GML w przeglądarce:** plik jest kopiowany kilka razy, a drzewo zajmuje ok. 6× rozmiaru pliku. Wersja natywna jest ok. 3 razy szybsza.
- **Paczka:** jeden plik JS. WASM z parserem GML jest ładowany w obu wątkach.

## Parafraza: DetailedRange (linie 106–127)

### Co dokument proponuje

Wdrożenie w pięciu krokach:
1. **Skrypt pomiarowy** (`perf.ts`) i tabela w PLAN.md.
2. **Interfejs przy wielu punktach** (`App.svelte`, `project.svelte.ts`, `map.ts`). Gotowe poniżej 16 ms.
3. **Wczytywanie GML** (`pikieta-wasm`, `gml.worker.ts`, ustawienia budowania). Gotowe poniżej 6 s, z zapisem bajt w bajt.
4. **Start** (`import()` w `App.svelte`, `Ribbon.svelte`, `map.ts`, ewentualnie podział WASM). Gotowe poniżej 200 kB gzip.
5. **Pamięć GML:** osobna koncepcja.

Otwarte pytania:
- granica płynności: 20 tys. czy 100 tys. punktów (przy 100 tys. własny renderer WebGL);
- czy telefon jest celem teraz.

### Jak działa obecny system według dokumentu

Ta część wskazuje tylko miejsca w kodzie do zmiany.

## Ustalenia

1. **🟡 Major: dwie różne numeracje kroków.**
   - W „Rozwiązaniach” krok 4 to pamięć GML. W „Kolejności wdrożenia” pamięć GML to krok 5, a krok 2 to interfejs.
   - Odwołania „krok 4” (l. 30, 97), „krok 2” (l. 126) i „krok 3 i SIMD” (l. 127) są przez to dwuznaczne.
2. **🟡 Major: najgorszy przypadek, „podstawienie listy” (527 ms), nie ma celu.** Nie wiadomo też, jaka operacja użytkownika to jest: import, cofnięcie, zmiana układu?
3. **🟡 Major: „skrypt pomiarowy” jest niedookreślony.** Nie wiadomo:
   - czy to procedura, test, czy plik;
   - jak generować punkty powtarzalnie (ziarno, zakres);
   - gdzie mierzyć GML, pamięć i start, skoro krok 1 obejmuje tylko edycję i zaznaczenie.
4. **🟡 Major: pytanie o 100 tys. punktów zmienia zakres kroku 2**, a dokument nie mówi, że trzeba je rozstrzygnąć przed startem, kto to robi i na jakiej podstawie.
5. **🟡 Major: środki zaradcze z „Ryzyk” nie mają miejsca w planie:**
   - test losowych operacji;
   - sprawdzenie Android WebView przed SIMD;
   - wskaźnik wczytywania przy leniwym ładowaniu.
6. **🟡 Major: brak zdania o tym, czym jest aplikacja i w jakich wersjach działa** (web, Tauri, Android). Nie wiadomo, których wersji dotyczy każdy cel.
7. **🟢 Nit:** skrót EGM bez definicji.
8. **🟢 Nit:** PLAN.md bez linku i opisu.
9. **🟢 Nit:** wcześniejsze zmiany przywołane tylko datą (l. 21, 91). Nie wiadomo, o ile zwalnianie warstw łagodzi problem pamięci.
10. **🟢 Nit:** pomiar 0,9 GB i cel pamięci dotyczą pliku 150 MB, którego nie ma w zestawie testowym. Nazwy plików nie są podane.
11. **🟢 Nit:** niewyjaśnione, dlaczego ponowne wczytanie z IndexedDB (3,7 s) jest szybsze niż zwykłe wczytanie (9 s).
12. **🟢 Nit:** „Projekt i interfejs zapisują się osobno” to stan obecny, a nie zmiana.
13. **🟢 Nit:** kryteria „gotowe” pomijają część celów:
    - szczyt pamięci w kroku 3;
    - czas do pierwszej mapy w kroku 4;
    - próg decyzji dla podziału WASM.
14. **🟢 Nit:** zapis przy zamknięciu okna Tauri wymaga kodu Tauri, którego nie ma na liście plików. Zmiana na `$state.raw` też nie jest w kroku 2.
15. **🟢 Nit:** nie podano, czym i na jakich plikach porównywać zapis GML bajt w bajt.

**Podsumowanie recenzenta:** obie parafrazy dało się napisać, więc nie ma blokera. Najważniejsza luka to niespójna numeracja kroków.
