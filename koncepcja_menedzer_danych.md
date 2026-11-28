# Zwalnianie warstw GML z pamięci — koncepcja

Wersja po przeglądzie EGM (raport: [consolidated_review_report.md](consolidated_review_report.md)). Karty wstążki, okno menedżera i część o usługach są w osobnej notatce [koncepcja_wstazka_pozniej.md](koncepcja_wstazka_pozniej.md).

## Problem

1. **Warstwa GML zajmuje dużo pamięci.** Dokument 150 MB zajmuje ok. 0,9 GB (PLAN.md, etap 3). Kilka plików EGiB lub GESUT naraz potrafi wyczerpać pamięć, zwłaszcza w przeglądarce, gdzie silnik WASM ma własny limit.
2. **Do zwolnienia pamięci jest tylko „Usuń”.** Usuwa warstwę z listy razem z kopią pliku w przeglądarce (IndexedDB), ustawieniami i zmianami atrybutów. Żeby wrócić do pracy, trzeba wczytać plik od nowa i powtórzyć ustawienia.
3. **Zmiany atrybutów mogą trafić w niewłaściwe obiekty.** Edycja jest zapamiętana jako numer obiektu, klucz i wartość (`Edit = [feature, key, value]`). Przy każdym wczytaniu program odtwarza edycje bez sprawdzania (`load()`). Jeśli plik na dysku zmienił się między uruchomieniami, numery wskazują inne obiekty. Ten błąd istnieje już dziś, a zwalnianie warstw sprawi, że będzie częstszy.

## Cele i nie-cele

**Cele:**
- zwolnić pamięć zajętą przez warstwę GML bez utraty warstwy, jej ustawień i zmian atrybutów;
- nie nakładać zmian atrybutów na inną wersję pliku niż ta, na której je zrobiono;
- pokazać użytkownikowi, skąd jest warstwa i ile zajmuje jej plik.

**Nie-cele w tej wersji:**
- nowe karty wstążki, okno menedżera danych, zarządzanie usługami sieciowymi (notatka „na później”);
- obserwowanie pliku na dysku w trakcie pracy, „Zastąp plikiem…”, „Pokaż w folderze”;
- działania na wielu warstwach naraz;
- pomiar pamięci zajętej przez silnik;
- dopasowanie edycji do obiektów po `gml:id` (rozwiązanie docelowe, na później);
- przezroczystość warstw GML.

## Pojęcia

Do dopisania w słowniku pojęć w PLAN.md:
- **Zwolnij z pamięci:** warstwa znika z mapy, a program zwalnia jej dokument w silniku i bufory GPU. Warstwa zostaje na liście z ustawieniami i zmianami atrybutów.
- **Wczytaj do pamięci:** ponowne wczytanie zwolnionej warstwy z jej źródła.
- **Źródło warstwy:**
  - na komputerze (Tauri) to zawsze plik na dysku, bo silnik natywny otwiera tylko ścieżkę;
  - w przeglądarce i na Androidzie to zawsze kopia pliku zapisana w programie (IndexedDB).
- **Zmiany atrybutów** to edycje wartości obiektów. Program zapisuje je od razu w IndexedDB i w pliku projektu.
- **Niewyeksportowane zmiany** (`dirty`) to zmiany atrybutów, których jeszcze nie zapisano do pliku GML przez „Eksportuj GML”. Nie grozi im utrata przy zwalnianiu.

## Model

`GmlLayer.status` zostaje bez zmian (`loading | ready | error`). Dochodzą dwa pola:
- **`released: boolean`**: warstwa jest zwolniona z pamięci. Gdy `released` jest ustawione, `status` nie ma znaczenia, a `doc` jest pusty.
- **`source?: { size: number; mtime?: number }`**: odcisk źródła, czyli rozmiar w bajtach i data zmiany pliku z chwili pierwszego wczytania. Odcisk jest odświeżany, gdy warstwa nie ma zmian atrybutów.

Oba pola są zapisywane w rekordzie `Meta` w IndexedDB i w `ProjectLayer` w pliku projektu jako pola opcjonalne. Stare rekordy bez tych pól oznaczają warstwę niezwolnioną i bez odcisku. Wersja bazy `pikieta` zostaje bez zmian, bo nie dochodzi nowy magazyn.

| Stan | Na mapie | Dokument w silniku | Na liście | W pliku projektu | Jak wrócić |
| --- | --- | --- | --- | --- | --- |
| Wczytana (`ready`) | tak, można ukryć | tak | tak | tak | — |
| Zwolniona (`released`) | nie | nie | tak | tak, ze zmianami atrybutów | „Wczytaj do pamięci” |
| Błąd (`error`), np. brak pliku | nie | nie | tak | tak | „Wskaż plik…” albo „Usuń” |
| Usunięta | nie | nie | nie | nie | ponowne wczytanie pliku |

**Ukrycie a zwolnienie:**
- ukryta warstwa (`visible = false`) dalej zajmuje pamięć i wraca od razu;
- zwolniona nie zajmuje pamięci, a jej powrót trwa tyle, co wczytanie pliku.

## Zachowanie

**Zwolnienie:**
- zamyka dokument w silniku (`engine.close`);
- zeruje `doc`, `index`, `decoded`, `texts`, `issues` i `renderedEpsg`;
- usuwa obiekty warstwy z zaznaczenia (`gmlSelection`) i z `gmlTableClass`;
- zamyka widok warstwy i kartę tabeli, jeśli były otwarte;
- zwalnia bufory GPU: App.svelte przekazuje mapie (`keepGmlLayers`) tylko warstwy niezwolnione.

**Kopia w przeglądarce musi istnieć przed zwolnieniem.**
- „Zwolnij z pamięci” działa tylko wtedy, gdy Blob warstwy jest w magazynie `gmlsrc`. Przed zwolnieniem program to sprawdza odczytem.
- Gdy kopii nie ma (tryb prywatny, brak miejsca), przycisk jest wyszarzony z objaśnieniem: „Przeglądarka nie zapisała kopii pliku. Po zwolnieniu nie dałoby się wczytać warstwy ponownie.”
- Na komputerze warunkiem jest zapis rekordu `Meta`.

**Start programu:** `restoreLayers` tworzy zwolnione warstwy na liście, ale ich nie wczytuje. `replaceLayers` (otwarcie projektu) postępuje tak samo.

**Plik projektu:**
- Warstwa z plikiem na dysku zapisuje się jak dziś: ścieżka i zmiany atrybutów, a do tego `released` i `source`.
- Wczytana warstwa z kopią w programie zapisuje się jak dziś: treść z silnika (`engine.xml`), już ze zmianami.
- Zwolniona warstwa z kopią w programie zapisuje treść oryginału odczytaną z Bloba w `gmlsrc` oraz osobno zmiany atrybutów.
  - Blob trzeba odkodować tak samo jak silnik w przeglądarce: UTF-8, a w razie błędu Windows-1250. Dekodowanie wydzielam z gml.worker.ts do wspólnej funkcji.
  - Limit 30 MB treści obowiązuje bez zmian.

**Wczytanie do pamięci** używa istniejącego `load()`, ze źródłem z nowej funkcji `sourceOf(layer)`, wydzielonej z `restoreLayers`. Po wczytaniu warstwa wraca na swoje miejsce w kolejności, z ukrytymi klasami i zmianami atrybutów.

## Bezpieczeństwo zmian atrybutów

**Skąd odcisk źródła:**
- na komputerze `gml_open` w Ruście i tak czyta plik, więc zwraca też jego rozmiar i datę zmiany (`std::fs::metadata`) w wyniku `Opened`. Nie trzeba nowej wtyczki ani uprawnień Tauri;
- w przeglądarce odcisk to rozmiar Bloba. Kopia w `gmlsrc` się nie zmienia, więc odcisk zawsze się zgadza.

**Przy każdym wczytaniu warstwy ze zmianami atrybutów** (start, otwarcie projektu, „Wczytaj do pamięci”, „Wskaż plik…”) program porównuje odcisk nowego źródła z zapisanym:
- **zgodny:** zmiany są nakładane jak dziś;
- **niezgodny:** zmiany nie są nakładane. Warstwa wczytuje się w nowej wersji, a program pokazuje komunikat:

  „Plik *EGiB_0605.gml* zmienił się od czasu wprowadzenia zmian atrybutów (N). Nie nałożono ich, bo mogłyby trafić w inne obiekty.”

  Do wyboru są dwie akcje:
  - **„Odrzuć zmiany”** czyści `edits` i `dirty` oraz zapisuje nowy odcisk;
  - **„Nałóż mimo to”** nakłada zmiany na nową wersję, na odpowiedzialność użytkownika.

  Do czasu wyboru warstwa jest wczytana bez zmian, a jej zmiany atrybutów zostają zapisane.

**Warstwa bez zmian atrybutów** po prostu wczytuje się w nowej wersji i dostaje nowy odcisk.

**Eksport do tego samego pliku:** gdy „Eksportuj GML” zapisuje warstwę pod ścieżką źródła, program czyści `edits` i `dirty` i zapisuje nowy odcisk, bo zmiany są już w pliku.

**Brak odcisku:** warstwy zapisane przed tą zmianą nie mają odcisku. Przy pierwszym wczytaniu dostają odcisk, a ich zmiany są nakładane jak dziś, bez sprawdzania (jednorazowo).

## Interfejs

**Pasmo „Warstwy GML” w panelu warstw:**
- w wierszu warstwy dochodzi przycisk „Zwolnij z pamięci” (wczytana) albo „Wczytaj do pamięci” (zwolniona);
- wiersz zwolnionej warstwy ma przygaszoną nazwę i podpis „zwolniona · 210 MB”;
- pole widoczności i przybliżenie są dla niej wyłączone;
- przy błędzie braku pliku w wierszu jest „Wskaż plik…”.

**Widok warstwy (GmlView):**
- pod nazwą jest źródło: ścieżka na komputerze albo „kopia w programie” w przeglądarce, z rozmiarem pliku;
- obok „Eksportuj GML” jest przycisk „Zwolnij z pamięci”;
- w stanie błędu oprócz „Usuń” jest „Wskaż plik…”.

**„Wskaż plik…”** otwiera okno wyboru pliku:
- na komputerze nowa ścieżka zastępuje `origin.path`;
- w przeglądarce nowy plik zastępuje Blob w `gmlsrc`.

Nowe źródło przechodzi przez porównanie odcisku, tak jak każde wczytanie.

## Odrzucone i odłożone

- **„Odpięcie” jako odłączenie warstwy od projektu.** Odrzucone: nikt nie zgłosił takiej potrzeby, a dodałoby trzeci wymiar stanu (w programie, ale nie w projekcie).
- **„Odpięcie” jako zrobienie własnej kopii pliku.** Odrzucone: na komputerze silnik otwiera tylko ścieżkę, a w przeglądarce kopia już jest.
- **Edycje po `gml:id` zamiast numeru obiektu.** Odłożone: wymaga migracji zapisanych edycji i zachowania zapasowego dla obiektów bez `gml:id` lub z powtórzonym `gml:id`. Odcisk źródła wystarcza, żeby nie uszkodzić danych.
- **Okno menedżera i karty wstążki GML oraz Usługi sieciowe.** Odłożone: zwiększają liczbę miejsc obsługi GML z czterech do pięciu i dublują panel warstw oraz katalog usług. Do oceny po wdrożeniu tej wersji ([koncepcja_wstazka_pozniej.md](koncepcja_wstazka_pozniej.md)).

## Ryzyka

- **Data zmiany pliku bywa zawodna**, np. przy kopiach z serwera i przywróconych kopiach zapasowych. Porównanie obejmuje też rozmiar. Zmiana treści bez zmiany rozmiaru i daty przejdzie niezauważona, co jest akceptowanym ograniczeniem do czasu przejścia na `gml:id`.
- **Przeglądarka może usunąć dane IndexedDB przy braku miejsca.** Program sprawdza istnienie kopii przed zwolnieniem, a nie później. Zwolniona warstwa, której kopia zniknęła, przechodzi w błąd z „Wskaż plik…”, a jej zmiany atrybutów zostają.
- **Limit 30 MB treści w pliku projektu** dotyczy też zwolnionych kopii w programie. Większe warstwy pomija się z komunikatem, jak dziś.

## Kolejność wdrożenia

1. **Model i zapis.**
   - Pliki do zmiany:
     - `app/src/lib/gml.svelte.ts`: pola `released` i `source` w `GmlLayer`, `Meta` i `ProjectLayer`;
       - funkcje `releaseLayer(layer)` i `loadLayer(layer)`;
       - funkcja `sourceOf(layer)` wydzielona z `restoreLayers`;
       - sprzątanie wspólne z `removeLayer`;
       - zmiany w `restoreLayers`, `replaceLayers` i `layersForProject`;
     - `app/src/lib/gml.worker.ts`: wydzielenie dekodowania do wspólnej funkcji;
     - `app/src/App.svelte`: `keepGmlLayers` bez warstw zwolnionych.
   - Gotowe, gdy test „zwolnij → zapisz projekt → zamknij → otwórz → wczytaj” odtwarza warstwę w obu wersjach.
2. **Odcisk źródła.**
   - Pliki do zmiany:
     - `app/src-tauri/src/gml.rs`: `size` i `mtime` w `Opened`;
     - `app/src/lib/gml-engine.ts`: pole `source` w `Opened`, a w wątku roboczym rozmiar Bloba;
     - `app/src/lib/gml.svelte.ts`: porównanie w `load()`, komunikat i obie akcje, czyszczenie edycji po eksporcie do pliku źródła.
   - Gotowe, gdy zmiana pliku na dysku przy istniejących edycjach blokuje ich nałożenie.
3. **Interfejs.**
   - Pliki do zmiany:
     - `app/src/lib/LayersPanel.svelte`: przyciski, podpis i „Wskaż plik…”;
     - `app/src/lib/GmlView.svelte`: źródło, rozmiar, „Zwolnij z pamięci”, „Wskaż plik…”.
4. **Dokumentacja.** `PLAN.md`: nowe pojęcia w słowniku i wpis w „Łatwość obsługi”.

## Testy

- **Zwolnienie i powrót:** zwolnij warstwę z ukrytą klasą i zmianą atrybutu, uruchom program ponownie, wczytaj do pamięci. Klasa jest ukryta, zmiana jest na miejscu, kolejność warstw bez zmian.
- **Plik projektu:** zapisz projekt ze zwolnioną warstwą przeglądarkową, otwórz go w czystej przeglądarce. Warstwa jest na liście jako zwolniona i po wczytaniu ma zmiany atrybutów.
- **Plik w Windows-1250:** to samo co wyżej. Polskie znaki są poprawne.
- **Stare dane:** rekord `Meta` i plik projektu bez nowych pól wczytują się jak dziś.
- **Zmieniony plik (komputer):** wczytaj, zmień atrybut, zwolnij, zmień plik na dysku, wczytaj do pamięci. Program pokazuje komunikat, a zmiana nie jest nałożona. „Odrzuć zmiany” czyści zmiany, „Nałóż mimo to” je nakłada.
- **Eksport do pliku źródła:** po eksporcie i ponownym wczytaniu nie ma komunikatu o zmianie pliku.
- **Brak pliku:** usuń plik z dysku i uruchom program. Warstwa jest w błędzie, a „Wskaż plik…” wczytuje wskazany plik przez porównanie odcisku.
- **Brak kopii w przeglądarce:** w trybie prywatnym „Zwolnij z pamięci” jest wyszarzony z objaśnieniem.
- **Pamięć:** po zwolnieniu dużej warstwy pamięć karty przeglądarki spada (sprawdzenie ręczne w menedżerze zadań przeglądarki).
- **Kontrola:** `npm run check` i `cargo test` przechodzą.
