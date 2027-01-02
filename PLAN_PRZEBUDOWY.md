# Pikieta 2: plan przebudowy na uniwersalny GIS

Stan na 22.12.2026, **zaakceptowany**. Dokument zawiera przegląd dzisiejszej aplikacji, wyniki prób z biblioteką terrio i plan prac. Zastępuje w [PLAN.md](PLAN.md) sekcje „Decyzje”, „Architektura” i „Etapy”. Historia zmian zostaje w PLAN.md.

## 1. W skrócie

**Cel.** Pikieta przestaje być kalkulatorem z mapą, a staje się programem GIS: otwiera dowolne dane w dowolnym układzie, stylizuje je, edytuje, analizuje i drukuje. Polskie dane, usługi i obliczenia geodezyjne zostają jako jej najmocniejsza część, ale przestają być założeniem wbudowanym w każdy moduł.

**Główna przeszkoda.** Dziś każdy plik wektorowy jest zamieniany na tekst GML i trzymany w pamięci jako drzewo XML. Punkty projektu, warstwy GML, nakładki z usług i rastry to cztery osobne światy, każdy z własną tabelą, stylem i zaznaczaniem. Na tym nie da się zbudować ogólnego GIS-u. Przebudowa zaczyna się więc od wspólnego modelu warstwy, a nie od nowych funkcji.

**Rozwiązania.**

| Temat | Propozycja |
|---|---|
| Sposób | Przebudowa etapami w tym samym repozytorium. Po każdym etapie aplikacja działa i ma wszystkie dotychczasowe funkcje. |
| terrio | Główny silnik danych, układów i analiz, na komputerze i w przeglądarce. Ukryty za własną warstwą pośrednią. |
| GDAL | Dodatek tylko w wersji na komputer: formaty, których terrio nie czyta, oraz wzorzec w testach. W osobnym procesie. |
| Własny kod, który zostaje | `pikieta-gml` (bezstratna edycja EGiB, GESUT, BDOT500, APP), `pikieta-calc`, `pikieta-report`, renderer WebGL |
| Interfejs | Svelte i OpenLayers zostają, zmienia się układ i logika warstw |
| Polska | Moduł `pikieta-pl`: usługi, katalogi, profile GML, układy domyślne |

**Czego nie obiecuję.** Dorównania QGIS. RustGIS ma ok. 1,4 mln linii Rusta, Pikieta ok. 18 tys. linii Rusta i 21 tys. linii interfejsu. Realny cel to dobry GIS do codziennej pracy z najlepszą obsługą polskich danych.

## 2. Przegląd obecnej aplikacji

### 2.1. Co jest i w jakim jest stanie

| Część | Rozmiar | Ocena | Los |
|---|---|---|---|
| `pikieta-calc` | 2,6 tys. linii, 42 testy | dobra, niezależna od reszty | zostaje bez zmian |
| `pikieta-gml` | 4,3 tys., 38 testów | najcenniejsza: zapis bajt w bajt, profile EGiB, GESUT, BDOT500, APP | zostaje jako sterownik jednego formatu, a nie model wszystkiego |
| `pikieta-report`, `pikieta-cli` (z MCP) | 1,5 tys. | dobre | zostają, CLI podłączone do rejestru poleceń |
| `pikieta-crs` | 0,5 tys. | dokładna, ale zna 8 układów | zostaje do redukcji geodezyjnych, przeliczenia przejmuje terrio |
| `pikieta-formats`, `pikieta-io`, `pikieta-raster` | 8,6 tys. | działają, ale powielają terrio | ok. 5 tys. linii do usunięcia po testach zgodności |
| Interfejs | 21 tys. | dopracowany, ale bez testów automatycznych | przebudowa stopniowa |

### 2.2. Problemy, które blokują uniwersalny GIS

1. **GML jako format wewnętrzny.** Shapefile, GeoPackage, GeoJSON i DXF są zamieniane na tekst GML (`convert_layer`). Skutki: plik 206 MB zajmuje ok. 1,1 GB pamięci, gubią się typy pól, a edycja GeoPackage nie wraca do pliku źródłowego.
2. **Cztery rodzaje warstw.** Punkty, GML, nakładki i rastry mają osobny kod w `App.svelte`, `map.ts`, tabelach i panelu warstw. Każda nowa funkcja powstaje kilka razy.
3. **Układy na sztywno.** Projekt może być tylko w PL-2000 albo PL-1992 (`CRS_LIST` w `map.ts`). Kody tych układów występują w ponad 30 plikach. Przeliczenia robią dwa silniki naraz: własny w Ruście i proj4 w przeglądarce.
4. **Style tylko dla polskich profili.** `gmlstyle.ts` zna znaki mapy zasadniczej. Użytkownik nie może ustawić koloru warstwy ani klasyfikacji po atrybucie.
5. **Stan w `localStorage`.** Limit ok. 5 MB, czyli 60–70 tys. punktów. Warstwy w przeglądarce nie trafiają do pliku projektu powyżej 30 MB.
6. **Edycje zapisane po numerze obiektu.** Zmiana pliku źródłowego unieważnia zmiany. Dziś chroni przed tym tylko porównanie rozmiaru i daty pliku.
7. **Brak wspólnego rejestru poleceń.** Akcje są rozrzucone po komponentach, więc wstążka, Ctrl+K, CLI i MCP mają osobne listy.
8. **Tylko język polski.** Teksty są wpisane w kod komponentów.

### 2.3. Ryzyko, które trzeba spłacić przed startem

- [WERYFIKACJA.md](WERYFIKACJA.md) ma **96 punktów i żadnego odhaczonego**.
- Interfejs **nie ma ani jednego testu automatycznego**.

„Zachować istniejące funkcje” można sprawdzić tylko wtedy, gdy wiadomo, że dziś działają. Bez tego po przebudowie nie da się odróżnić nowego błędu od starego. Dlatego etap 0 to testy, a nie nowy kod.

## 3. terrio i GDAL: co sprawdziłem

„terr.io” to [terrio](https://github.com/opengeos/terrio) (licencja MIT), biblioteka tych samych autorów co [RustGIS](https://github.com/opengeos/RustGIS) (Apache-2.0). Jest napisana w czystym Ruście i działa też w WebAssembly. Zbudowałem ją i porównałem z GDAL 3.12 na plikach z `test_gml/`.

### 3.1. Wyniki prób

| Próba | Wynik | Wniosek |
|---|---|---|
| Przeliczenia PL-2000, PL-1992 i układ 1965 (EPSG:3120) | zgodne z GDAL do ostatniej wypisanej cyfry (5 przeliczeń, 3 porównane) | zastąpi proj4 i rozszerzy listę układów |
| Wysokości elipsoidalne na KRON86 i EVRF2007 (3 punkty) | zgodne z PROJ do 0,1 mm, po pobraniu siatek | gotowe rozwiązanie dla wysokości |
| Te same wysokości **bez siatek** | wynik bez zmian i tylko ostrzeżenie; GDAL nie ostrzega wcale | Pikieta musi to traktować jako błąd |
| Odczyt GML 206 MB | 6,4 s i 146 MB pamięci | mało pamięci, ale wolniej niż nasz czytnik (3,7 s i ok. 1,1 GB) |
| GML 206 MB do GeoPackage | terrio 6,4 s, GDAL 43,8 s; w obu 9899 działek | dobry silnik konwersji |
| Atrybuty EGiB po konwersji | terrio **gubi pola zagnieżdżone** (`lokalnyId`, klasoużytek z powierzchnią), GDAL je zachowuje | `pikieta-gml` musi zostać |
| `PrezentacjaGraficzna` w BDOT500 | GDAL widzi punkt, terrio podaje warstwę bez geometrii | jak wyżej |
| Działki do FlatGeobuf i GeoParquet, bufor 5 m | poniżej 0,2 s | nadaje się do analiz na bieżąco |
| Rozmiar WASM (gzip) | dzisiejsza Pikieta 0,46 MB; terrio z podstawowymi formatami 3,6 MB; z Parquet, CAD, XLSX i LAS 6,8 MB | ładować na żądanie, nie przy starcie |
| Budowa bez ich pliku `Cargo.lock` | **nie kompiluje się** na WASM (rozjazd wersji `flatgeobuf`) | wersje zamrożone |
| Czas pełnej budowy narzędzia terrio | 7 min na 12 wątkach | osobna pamięć podręczna w CI |

Próby były wyrywkowe. Pełne testy zgodności należą do etapu 1.

### 3.2. Dojrzałość terrio

terrio ma ok. 560 tys. linii i rozwija się bardzo szybko: między 9 a 19 grudnia wyszło sześć wydań, a 0.15.0 zmienia API w sposób niezgodny. Autorzy sami piszą „early development”. RustGIS używa z niego tylko części z układami współrzędnych (`terrio-crs`).

Zasady, które z tego wynikają:
- wersja przypięta dokładnie (`=0.15.0`, a z nią `flatgeobuf =6.0.1`, bo z nowszą się nie kompiluje), aktualizacja świadomie i po przejściu testów;
- importuje ją **jeden** crate, `pikieta-data` (układy: `pikieta-geo`), a reszta kodu zna tylko nasze typy;
- własny kod formatu usuwamy dopiero, gdy terrio przejdzie testy zgodności na naszych plikach.

### 3.3. Do czego GDAL

terrio czyta i zapisuje większość codziennych formatów: GeoPackage, Shapefile, FlatGeobuf, GeoParquet, GeoJSON, KML, GPX, DXF, DWG, MapInfo, CSV, XLSX, GeoTIFF i COG, JPEG 2000, netCDF, GRIB, LAS/LAZ i COPC. Na jego liście formatów brakuje tych, które GDAL ma:

| Format | Znaczenie w Polsce |
|---|---|
| Esri File Geodatabase (`.gdb`) | dane z urzędów i instytucji pracujących na ArcGIS |
| MicroStation DGN | starsze mapy i projekty |
| PostGIS, SQL Server | bazy w firmach i urzędach |
| PDF z georeferencją, S-57, SXF, NITF, HDF4 | rzadkie |

ECW i MrSID wymagają zamkniętych bibliotek producentów. Nie ma ich nawet w GDAL zainstalowanym na tym komputerze, więc ich nie obiecujemy.

**Jak podłączyć GDAL.**

| Sposób | Za | Przeciw |
|---|---|---|
| Biblioteka wbudowana w program | wszystko w jednym pliku | ciężka budowa na trzy systemy, błąd w GDAL wywraca program |
| **Osobny proces pomocniczy (wybrany)** | błąd nie zamyka Pikiety, GDAL jest opcjonalny, program startuje bez niego | dane przechodzą przez plik tymczasowy |
| GDAL w przeglądarce (gdal3.js) | formaty w wersji webowej | 42 MB po rozpakowaniu, ostatnie stabilne wydanie z lutego 2024, brak dostępu do baz |

Wdrożenie w dwóch krokach:
1. Pikieta wykrywa GDAL zainstalowany w systemie i przez jego programy zamienia plik na GeoPackage albo COG. Tak samo robi RustGIS.
2. Własny program pomocniczy z dołączonym GDAL, jako opcjonalny składnik instalatora. Dopiero gdy okaże się potrzebny.

W przeglądarce i na Androidzie GDAL nie będzie. Program ma to mówić wprost: „Ten format otworzysz w wersji na komputer”.

## 4. Wybór kierunku

| | A. Moduł polski do RustGIS | B. Przebudowa Pikiety na terrio | C. Od zera |
|---|---|---|---|
| Funkcje GIS | od razu ogromne | przybywają etapami | po długim czasie |
| Interfejs | obcy (egui), nasz Svelte do kosza | zostaje, w tym układ na telefon | do napisania |
| Istniejące funkcje | większość do napisania od nowa | zostają cały czas | do odtworzenia |
| Niezależność | zależność od cudzego, szybko zmiennego projektu | zależność za warstwą pośrednią | pełna |

**Rekomendacja: B.** Wymaganie „zachować istniejące funkcje” w praktyce wyklucza A i C.

Uczciwie: jeśli najważniejsza jest liczba narzędzi GIS, a nie własna aplikacja, wariant A da ją szybciej. Warto wtedy przenieść do wtyczki RustGIS usługi GUGiK i profile EGiB. Wariant B tego nie zamyka, bo moduł `pikieta-pl` powstanie bez zależności od interfejsu.

Z RustGIS bierzemy wzorce: rejestr poleceń, zasadę „nic po cichu” z kodami strat i traktowanie plików jako niezaufanych. Jego crate'ów nie ma na crates.io, więc nie opieramy się na nich jako na bibliotekach.

## 5. Architektura docelowa

```
Interfejs (Svelte + OpenLayers + renderer WebGL)
        │  jeden protokół: polecenia, zapytania o dane, postęp zadań
        ▼
pikieta-engine   projekt, warstwy, polecenia, cofanie, zadania w tle
        │
        ├── pikieta-tools    narzędzia analizy (rejestr, parametry, wyniki)
        ├── pikieta-style    style, klasyfikacje, etykiety, QML/SLD
        ├── pikieta-calc     obliczenia geodezyjne        (bez zmian)
        ├── pikieta-report   raporty i wydruki
        ├── pikieta-pl       GUGiK, EZiUDP, TERYT, ULDK, profile GML
        ▼
pikieta-data     warstwa jako źródło danych; sterowniki:
        ├── terrio           większość formatów, także w WASM
        ├── pikieta-gml      GML z polskimi profilami, bezstratnie
        └── gdal             osobny proces, tylko komputer
pikieta-geo      układy współrzędnych i wysokości (terrio-crs)
```

Silnik działa w dwóch miejscach z tym samym protokołem: na komputerze jako natywny proces Tauri, w przeglądarce i na Androidzie w wątku roboczym jako WASM. Interfejs nie wie, z którym rozmawia. Dziś tak działa już `gml-engine.ts`, więc wzorzec jest sprawdzony i trzeba go uogólnić.

### 5.1. Warstwa

Jeden typ warstwy dla wszystkiego: wektor, raster, usługa, chmura punktów, grupa. Każda ma źródło, układ, styl, zakres skal, filtr i widoczność.

Źródło wektorowe odpowiada na te same pytania bez względu na format:
- schemat pól z typami;
- obiekty dla zasięgu i skali, w porcjach;
- wiersze tabeli od–do, z sortowaniem i filtrem;
- jeden obiekt po stałym identyfikatorze;
- co potrafi: edycję atrybutów, geometrii, dodawanie pól, zapis w miejscu.

Do mapy idą bufory binarne w układzie projektu, tak jak dziś dla GML. Do tabeli tylko widoczne wiersze.

### 5.2. Edycja

- Każda warstwa ma dziennik zmian z identyfikatorem obiektu: `gml:id`, klucz GeoPackage albo skrót treści, gdy źródło nie ma klucza.
- Oryginał nie zmienia się do polecenia „Zapisz”.
- Zapis w miejscu: GeoPackage i GML (bezstratnie). Pozostałe formaty: „Zapisz jako”.
- Zapis przez plik tymczasowy i podmianę, żeby awaria nie zniszczyła źródła.

### 5.3. Projekt

- Plik `.pikieta` w wersji 2: warstwy ze ścieżkami względnymi, style, układ, obliczenia, raport, wydruki.
- Projekty w wersji 1 otwierają się i są zamieniane. Test na prawdziwych plikach.
- Punkty projektu stają się zwykłą warstwą z rolą „punkty geodezyjne”. Obliczenia dalej biorą punkty po numerze.
- Stan w przeglądarce przechodzi z `localStorage` do pamięci plikowej przeglądarki (OPFS) i IndexedDB.

### 5.4. Układy współrzędnych

- Układ projektu dowolny, z wyszukiwarką po nazwie, kodzie i obszarze.
- Każda warstwa we własnym układzie, przeliczana w locie.
- Jeden silnik przeliczeń w Ruście i w przeglądarce, bez proj4.
- W kodzie zawsze kolejność wschód–północ. Kolejność X (północ), Y (wschód) dopiero w interfejsie, zależnie od układu.
- Wysokości z siatkami PL-geoid. Pochodzą z GUGiK, licencja CC BY 4.0, razem ok. 2,4 MB: dołączone do programu z podaniem źródła.
- Brak siatki albo dokładność gorsza niż oczekiwana to **widoczny błąd**, nie ostrzeżenie w dzienniku.
- Układ 1965: przeliczenie z parametrów EPSG ma dokładność rzędu metra. Dokładne (ok. 2 cm) działa po wskazaniu siatki z TRANSPOL-u, zob. etap 7.

### 5.5. Mapa

OpenLayers zostaje, bo rysuje w dowolnym układzie. MapLibre odpada: działa w odwzorowaniu Mercatora, a u nas mapa musi być w PL-2000.

Nasz renderer WebGL2 (dziś tylko GML) staje się rendererem wszystkich warstw wektorowych. Rastry: odczyt okien z COG i GeoTIFF przez terrio, bez wczytywania całego pliku.

### 5.6. Zasady dla całego kodu

1. **Wszystko jest poleceniem.** Jedna definicja: nazwa, parametry, kiedy dostępne, wykonanie. Korzystają z niej wstążka, Ctrl+K, CLI i MCP.
2. **Nic po cichu.** Pominięte pole, zamieniony łuk albo ucięty tekst dają komunikat z liczbą i miejscem.
3. **Pliki są niezaufane.** Limity pamięci i liczby obiektów, testy uszkodzonych plików.
4. **Długie operacje w tle**, z postępem i przerwaniem.
5. **`pikieta-pl` można wyłączyć**, a reszta programu dalej działa. To test, czy uniwersalność jest prawdziwa.

## 6. Interfejs

Układ na komputerze zmieniony 23.12.2026 na życzenie użytkownika (etap 11):

| Miejsce | Zawartość |
|---|---|
| Lewa strona | drzewo warstw i historia obliczeń, pod nimi właściwości warstwy i atrybuty klikniętego obiektu |
| Środek | mapa |
| Prawa krawędź mapy | bąbelki otwartych narzędzi i obliczeń z oknem; zamykanie krzyżykiem albo na kosz |
| Prawa strona | pionowa wstążka, zwijana do ikon |
| Pod mapą | tabela atrybutów: ukryta, pół na pół albo zamiast mapy |
| Wstążka | Projekt, Mapa, Dane, Edycja, Analiza, Geodezja, Polska, Wydruk |

- **Obliczenia** zostają w całości na karcie „Geodezja”, z historią i raportem.
- **Telefon** zachowuje dzisiejszy układ: dolny pasek, wysuwany panel i narzędzia mapy.
- **Start:** pusta mapa i trzy wejścia: otwórz dane, dodaj usługę, nowe obliczenie.
- **Języki:** teksty przeniesione do słowników, polski i angielski.

## 7. Co się stanie z istniejącymi funkcjami

Żadna funkcja nie znika. Własna implementacja jest usuwana dopiero po teście zgodności.

| Dziś | Po przebudowie | Etap |
|---|---|---|
| 18 rodzajów obliczeń, historia, raport | bez zmian, karta „Geodezja” | 0 (testy) |
| Punkty: tabela, TXT, XLSX, ODS, DXF | warstwa punktów geodezyjnych | 3 |
| GML EGiB, GESUT, BDOT500, APP: style, walidacja, edycja, zapis bajt w bajt | sterownik `pikieta-gml` | 2 |
| SHP, GPKG, FGB, GeoParquet, GeoJSON, KML, GPX, CSV, DXF | terrio, bez zamiany na GML | 2 |
| Eksport warstw | terrio; DXF ze znakami mapy zasadniczej zostaje własny | 2 |
| WMS, WMTS, WFS, OGC API, XYZ, kafle wektorowe, WCS, CSW, ATOM | te same moduły, wynik jako zwykła warstwa | 3 |
| Tabela nakładek, filtr, zaznaczanie obszarem | jedna tabela dla wszystkich warstw | 3 |
| Narzędzia Przesuń, Zaznacz, Atrybuty | bez zmian | 3 |
| Rastry wysokościowe, cieniowanie, profil, H z NMT | terrio, więcej formatów i większe pliki | 5 |
| Kontrola działek, sąsiedzi | narzędzia w „Analiza” i „Polska” | 6 |
| Pobierz dane GUGiK, EZiUDP, ULDK, TERYT, portale | `pikieta-pl` | 3 i 7 |
| Pomiar, druk A4, odnośnik do widoku | pomiar bez zmian, druk rozbudowany | 7 |
| Cofanie | rozszerzone na wszystkie polecenia | 1 |
| CLI i MCP | z rejestru poleceń, więcej narzędzi | 6 |
| Debuger usług | bez zmian | 3 |

## 8. Etapy

Rozmiar jest względny: S, M, L, XL. Nie podaję tygodni, bo zależą od tego, ile czasu dasz na sprawdzanie. Dla porównania skali: dotychczasowa Pikieta powstała między 15.11 a 22.12.2026 w 78 zmianach (commitach).

### Etap 0. Zabezpieczenie (M)

**Po co:** żeby było wiadomo, że niczego nie zepsuliśmy.

- Wspólne przejście 96 punktów z WERYFIKACJA.md: Ty te, które wymagają oka, urządzenia albo okien systemu, automat resztę.
- Testy interfejsu w przeglądarce (Playwright): wczytanie każdego formatu, każde obliczenie, edycja, cofanie, projekt, telefon.
- Wyniki wzorcowe: wszystkie obliczenia i przeliczenia zapisane jako dane do porównania.
- Zestaw plików testowych: polskie i zagraniczne, także uszkodzone.
- Pomiar wyjściowy: czasy, pamięć, rozmiar strony.

**Gotowe, gdy:** testy przechodzą w CI, a znane błędy są spisane.

### Etap 1. Fundament (L)

- `pikieta-geo` na `terrio-crs`: dowolny EPSG, wysokości, siatki. Testy względem `pikieta-crs` i PROJ.
- `pikieta-data`: typ warstwy, schemat, porcje obiektów, sterownik terrio.
- `pikieta-engine`: projekt, polecenia, cofanie, zadania z postępem.
- Jeden protokół dla Tauri i wątku WASM. Moduł danych ładowany na żądanie.
- Próba na jednej ścieżce od początku do końca: GeoPackage otwarty, narysowany, z tabelą. W przeglądarce i na komputerze.

**Gotowe, gdy:** GeoPackage z milionem obiektów otwiera się na komputerze bez wczytywania całości, a strona startowa urosła o nie więcej niż 10%.

**Punkt decyzji:** jeśli terrio nie sprosta, wymieniamy sterownik, a nie architekturę.

### Etap 2. Wspólne dane wektorowe (XL)

- `pikieta-gml` jako sterownik: ten sam schemat i identyfikatory, dalej zapis bajt w bajt.
- Wszystkie formaty przez `pikieta-data`, koniec z zamianą na GML.
- Renderer WebGL dla każdej warstwy wektorowej, etykiety w tle.
- Dziennik zmian po stałym identyfikatorze, zapis w miejscu do GeoPackage i GML.
- Testy zgodności każdego formatu: stary kod, terrio, GDAL. Potem usunięcie ok. 5 tys. linii.

**Gotowe, gdy:** wszystkie testy z etapu 0 przechodzą na nowym silniku.

### Etap 3. Jeden projekt i nowy interfejs (XL)

- Drzewo warstw z grupami; wszystkie rodzaje warstw w jednym panelu i jednej tabeli.
- Punkty projektu jako warstwa. Usługi jako warstwy.
- Dowolny układ projektu, przeliczanie w locie, wyszukiwarka układów.
- Plik projektu w wersji 2 i zamiana starych projektów.
- Rozbicie `App.svelte` i `map.ts` na mniejsze części, teksty w słownikach.
- `pikieta-pl` wydzielone i możliwe do wyłączenia.

**Gotowe, gdy:** projekt w Niemczech (EPSG:25832) z lokalnym GeoPackage i WMS działa tak samo wygodnie jak polski, a stare projekty otwierają się bez strat.

### Etap 4. Style i etykiety (L)

- Styl: jeden symbol, kategorie, przedziały, reguły.
- Etykiety z pola albo wyrażenia, otoczka, kolizje, zakres skal.
- Wyrażenia: filtr, etykiety, kalkulator pól. Jeden język wszędzie.
- Znaki mapy zasadniczej jako gotowe style `pikieta-pl`.
- Wczytywanie prostych stylów QGIS (QML) i SLD, z listą tego, czego nie odtworzono.

**Gotowe, gdy:** mapa tematyczna gmin powstaje bez pisania kodu.

### Etap 5. Rastry i chmury punktów (L)

- COG i GeoTIFF oknami, także z adresu. Style: kanały, rozciągnięcie, palety, cieniowanie.
- Przeliczanie układu, przycinanie, mozaika, kalkulator rastra.
- Teren: spadki, ekspozycja, warstwice, profil. NMT z GUGiK.
- LAS i LAZ: podgląd, filtr klas, model terenu z chmury.

**Gotowe, gdy:** raster 10 GB przesuwa się płynnie na komputerze bez wczytania do pamięci.

### Etap 6. Analiza (L)

- Rejestr narzędzi z formularzem tworzonym z opisu parametrów, historią i ponowieniem.
- Pierwszy zestaw, na operacjach terrio:
  - wektor: bufor, przycięcie, część wspólna, suma, różnica, rozpuszczenie, złączenie atrybutowe i przestrzenne, naprawa geometrii, uproszczenie, otoczka, centroidy, rozbicie;
  - raster: statystyki strefowe, próbkowanie, wektoryzacja, rasteryzacja, warstwice;
  - zapytania SQL do warstw, tylko do odczytu.
- Te same narzędzia w CLI i MCP.
- Wyniki porównywane z GDAL i QGIS na danych wzorcowych.

**Gotowe, gdy:** typowe zadanie, np. „działki w strefie 50 m od gazociągu z powierzchnią”, da się wykonać bez QGIS.

### Etap 7. Wydruk i Polska (L)

- Kompozycja wydruku: arkusz, mapa w skali, legenda, siatka, tabelka, PDF, seria arkuszy.
- Raport z obliczeń jako element wydruku.
- `pikieta-pl`: wzory GUGiK dla układu 1965, gotowe zestawy danych dla jednostki, szablony wydruków.

### Etap 8. GDAL i wydanie (M)

- Wykrywanie GDAL i import przez osobny proces: File Geodatabase, DGN.
- PostGIS tylko do odczytu, jeśli będzie potrzebny. Hasła w systemowym magazynie haseł.
- Instalatory, dokumentacja po polsku i angielsku, przykładowe projekty.

### Etap 9. Więcej analizy (M)

Kolejność ustalona 23.12.2026: po etapach 7 i 8.

- Ok. 20 najczęściej używanych narzędzi QGIS, których nie ma: łączenie warstw, siatka kwadratów, Voronoi, punkty wzdłuż linii, podział linii, duplikaty, interpolacja wysokości z punktów, zmiana układu do pliku, kontrola topologii.
- Przetwarzanie wsadowe: jedno narzędzie na wielu warstwach albo plikach.
- Modele: kroki z historii zapisane jako własne narzędzie, także w wierszu poleceń.

### Później

Wtyczki WASM, praca w terenie z GNSS i pozostałe zadania z PLAN.md (etapy 4b, 5 i 7).

### Zależności

```
0 ─► 1 ─► 2 ─► 3 ─┬─► 4 ─► 7
                  ├─► 5
                  ├─► 6
                  └─► 8
```

Etapy 4, 5, 6 i 8 są po trzecim niezależne, więc ich kolejność można zmienić według potrzeb.

## 9. Czego nie robimy

- Wtyczek QGIS w Pythonie. Technicznie niemożliwe bez całego QGIS.
- Pełnego odtwarzania projektów QGIS. Warstwy, kolejność, grupy i proste style tak (etap 42), reszta nie.
- Globusa. (Widok 3D terenu i brył doszedł 23.12.2026, zob. etap 10.)
- Baz danych w przeglądarce.
- Pogoni za liczbą narzędzi. Lepiej 25 pewnych niż 1000 niesprawdzonych.

## 10. Ryzyka

| Ryzyko | Skutek | Zabezpieczenie |
|---|---|---|
| terrio zmienia API albo ma błąd | praca przy każdej aktualizacji | wersja przypięta, jeden crate importujący, testy względem GDAL |
| Przebudowa bez końca | długo nic nowego dla użytkownika | każdy etap kończy się działającym wydaniem na `main` |
| Zepsucie obliczeń | utrata zaufania geodetów | wyniki wzorcowe z etapu 0, `pikieta-calc` bez zmian |
| Zaległa weryfikacja rośnie | nie wiadomo, co działa | nowy etap dopiero po sprawdzeniu poprzedniego |
| Ciężka strona | wolny start na telefonie | silnik danych na żądanie, limit rozmiaru w CI |
| Limit pamięci w przeglądarce (4 GB na moduł WASM) | duże pliki nie wejdą | odczyt porcjami, jasny komunikat, wersja na komputer |
| Ogólność kosztem Polski | tracimy to, co wyróżnia | `pikieta-pl` rozwijane w każdym etapie |

## 11. Decyzje (22.12.2026)

| # | Temat | Decyzja |
|---|---|---|
| 1 | Kierunek | Przebudowa Pikiety (wariant B) |
| 2 | Lista weryfikacji | Przechodzimy ją wspólnie w etapie 0 |
| 3 | Języki | Polski i angielski, słowniki od etapu 3 |
| 4 | Zakres wersji | **Komputer to pełna wersja.** Przeglądarka to podgląd: ma to, co da się zrobić w Ruście (WASM), bez GDAL i baz danych |
| 5 | Kolejność po etapie 3 | Style (etap 4), o ile nic się nie zmieni |

## 12. Stan prac

### Etap 0 (od 22.12.2026)

| Zadanie | Stan |
|---|---|
| Testy w przeglądarce w CI (`app/tests`, Playwright, bez sieci) | zrobione: 72 testy, ok. 30 s |
| 18 rodzajów obliczeń: wynik zgodny ze współrzędnymi policzonymi niezależnie i wzorzec raportu | zrobione |
| Wczytanie i zapis formatów, pliki uszkodzone | zrobione na małych plikach |
| Projekt: zapis, odczyt, cofanie, przeładowanie, plik w wersji 1 | zrobione |
| Mapa, edycja geometrii, telefon z prawdziwym dotykiem | zrobione |
| Usługi GUGiK na zapisanych odpowiedziach | EZiUDP, EGiB, ULDK; pozostałe do dopisania |
| Pomiar wyjściowy | [POMIARY.md](POMIARY.md) |
| Podział listy weryfikacji | zrobione: 23 punkty sprawdza automat, dla człowieka lista 12 rzeczy na początku WERYFIKACJA.md |
| Pliki spoza Polski | do etapu 3, dziś program ich nie obsługuje |
| Przejście 12 punktów przez autora | czeka |

Testy znalazły pierwszy błąd od razu: eksport do Shapefile tworzył uszkodzone archiwum. Naprawione.

Drugie znalezisko: od 29.11.2026 CI nie budowało wersji na komputer ani na Androida, bo wersje pakietów Tauri w npm
i w Ruście się rozjechały (`tauri build` wtedy odmawia pracy). Wersje są wyrównane i w `package.json` ograniczone do
wydań poprawkowych (`~`). Od teraz etap kończy się dopiero, gdy całe CI jest zielone.

### Etap 1 (zakończony 22.12.2026)

| Zadanie | Stan |
|---|---|
| `pikieta-geo` na `terrio-crs` 0.5.0 | zrobione; używają go wszystkie warstwy inne niż GML |
| Zgodność układów | 63 000 przeliczeń zgodnych z `pikieta-crs` do 0,1 mm, 91 punktów z PROJ; wysokość bez siatki to błąd |
| `pikieta-data`: typy pól, źródła, terrio 0.15.0 | zrobione |
| `pikieta-engine`: jeden protokół dla Tauri i WASM, postęp i przerywanie | zrobione: 19 poleceń (`COMMANDS`), te same dla każdego formatu |
| GeoPackage od pliku do mapy i tabeli | na komputerze z dysku i z zapisem w miejscu, w przeglądarce w pamięci |
| Milion obiektów bez wczytywania całości | 1 s do otwarcia w oknie programu, 33 MB w silniku ([POMIARY.md](POMIARY.md)) |
| Strona startowa | 736 kB, mniej niż przed przebudową (818 kB) |

**Co zostało poza etapem 1:** projekt i cofanie są nadal po stronie interfejsu. Silnik zna warstwy, a punkty, obliczenia
i wspólna historia przejdą do niego w etapie 3 razem z nowym plikiem projektu; wcześniej trzeba by to robić dwa razy.
Przerwanie działa w wersji na komputer. W przeglądarce trwającego polecenia WASM nie da się zatrzymać.

### Etap 2 (zakończony 22.12.2026, poza punktami niżej)

| Zadanie | Stan |
|---|---|
| `pikieta-gml` jako sterownik | zrobione: te same polecenia, zapis bajt w bajt |
| Pliki innych formatów bez zamiany na GML | zrobione; typy pól zachowane, doszły MapInfo (MIF, TAB) i GeoPackage w przeglądarce |
| Renderer WebGL dla każdej warstwy z pliku | zrobione; od 50 tys. obiektów mapa dostaje tylko wycinek |
| Jedna tabela, treść wierszy na żądanie | zrobione dla warstw z plików; szukanie i sortowanie w silniku |
| Dziennik zmian po stałym identyfikatorze | zrobione: `gml:id`, klucz GeoPackage albo skrót treści obiektu |
| Zapis w miejscu | GeoPackage (jedna transakcja) i GML (plik tymczasowy i podmiana), na komputerze |
| Testy zgodności z GDAL | odczyt 12 plików i zapis 7 formatów, w obie strony |
| Usunięcie starego kodu | ok. 2,3 tys. linii czytników (SHP, FlatGeobuf, KML, GPX, CSV, GeoPackage, zamiana DXF na GML) |

**Odstępstwa od planu, z powodami:**
- **GeoParquet i DXF czyta nadal nasz kod.** Parquet z terrio powiększa moduł przeglądarkowy o 1,7 MB, a nasz czytnik DXF
  zna Windows-1250 i raportuje pominięte obiekty.
- **Eksport warstw GML zostaje na naszych pisarzach.** Inaczej zapis Shapefile z EGiB na telefonie wymagałby pobrania 4 MB.
  Warstwy innych formatów zapisuje terrio, z typami pól.
- **Wyniki usług (GUGiK, WFS, OGC API) dalej zamieniane są na GML.** Staną się zwykłymi warstwami w etapie 3, zgodnie z planem.
- **Pamięć dużego GML się nie zmieniła** (206 MB pliku to ok. 0,8 GB w przeglądarce). Drzewo XML jest potrzebne do zapisu
  bajt w bajt; limit 300 MB wymaga osobnej pracy nad `pikieta-gml`.

**Znalezione przy okazji:** nasze pliki FlatGeobuf miały źle wyrównane liczby i ściślejsze czytniki je odrzucały; silnik
na komputerze przyjmował tylko ścieżkę do GML, więc według kodu nie wczytywał SHP, DXF, GeoJSON ani ZIP. Naprawione.

### Etap 3 (zrobiony 23.12.2026)

| Zadanie | Stan |
|---|---|
| Dowolny układ projektu | zrobione: każdy układ płaski EPSG w metrach, wyszukiwarka po nazwie, kodzie i obszarze |
| Przeliczanie w locie | zrobione dla punktów, warstw z plików (także GML), mapy i nakładek |
| Redukcje, zbieżność i pole na elipsoidzie poza Polską | zrobione z linii geodezyjnej; dla układów polskich zgodne z dotychczasowymi wzorami |
| Kolejność osi w GML | według definicji układu: polskie północ–wschód, np. UTM wschód–północ |
| Drzewo warstw z grupami, jeden panel | zrobione: punkty, pliki, usługi i rastry w jednej kolejności; przeciąganie myszą i palcem, strzałki, krycie |
| Jedna tabela | zrobione: wspólna rama (`TableFrame`) i siatka (`DataTable`) dla punktów, plików i usług; osobne zostają tylko kolumny i narzędzia właściwe dla rodzaju danych |
| Punkty i usługi jako warstwy | zrobione w drzewie i na mapie; stan nadal w osobnych listach (`ui.layers`, `gml.layers`, `rasters.layers`) |
| Plik projektu w wersji 2 | zrobione: drzewo, usługi z warunkami, podkład, ścieżki rastrów, widok; wersja 1 otwiera się jak dotąd |
| Słowniki polski i angielski | zrobione: ok. 1650 tekstów interfejsu i ok. 230 komunikatów rdzenia; kompletność interfejsu pilnuje `npm run i18n` w CI |
| Podział `App.svelte` i `map.ts` | zrobiony: 1230 → 466 i 1150 → 325 linii; praca na mapie w `workspace`, `mapsync`, `MapPane`, `TableDock`, mapa w `mapapi`, `mapstack`, `maptools` |
| `pikieta-pl` wydzielone | zrobione: kod w `app/src/lib/pl/`, wyłącznik „Polska” na wstążce; bez modułu podkład OpenStreetMap, wyszukiwarka Nominatim i żadnych zapytań do polskich serwerów |

Drzewo (`tree.svelte.ts`) trzyma tylko odnośniki do warstw; listy warstw są sortowane według niego. Warstwy z plików rysuje
jedno płótno WebGL, więc gdy między nimi leży usługa albo raster, niższe ciągi dostają kopię obrazu. Etykiety
i zaznaczenia są zawsze na wierzchu. Podkład zostaje osobno, pod wszystkim. Plik projektu z przeglądarki nie zawiera rastrów
(tylko ich ścieżki na komputerze) ani usług, których adres nie zaczyna się od `http`.

Kluczem słownika jest polski tekst w `T('…')`, więc kod czyta się jak dotąd, a wersja polska nie pobiera słownika. Zmiana języka
wczytuje program od nowa. Komunikaty rdzenia w Rust zostają polskie i są tłumaczone po stronie interfejsu (`coreText`);
nowy komunikat w Rust trzeba dopisać do `en-core.json` ręcznie. Wiersz poleceń i serwer MCP są tylko po polsku.

Moduł układów (1,9 MB) pobiera się dopiero przy pierwszym układzie spoza polskich. Polskie układy na mapie rysuje nadal
proj4, a liczy `pikieta-crs`. Układy w stopach i stopniach nie mogą być układem projektu, bo obliczenia zakładają metry.

### Etap 4 (zrobiony 23.12.2026)

| Zadanie | Stan |
|---|---|
| Wyrażenia | `pikieta-expr`: składnia QGIS (pola, działania, `CASE`, `IN`, `LIKE`, 27 funkcji, `$area`, `$length`); jeden język w filtrze, stylu, etykietach i kalkulatorze |
| Styl | automatyczny, jeden symbol, kategorie, przedziały (naturalne przerwy, równa liczba, równe, okrągłe), reguły; legenda w drzewie warstw |
| Etykiety | z wyrażenia, z otoczką, od podanej skali, bez zachodzenia na siebie |
| Kalkulator pól | nowe albo istniejące pole, wszystkie albo zaznaczone obiekty, jeden krok cofania; w GeoPackage pole powstaje przy zapisie |
| QML i SLD | symbole proste, kategorie, przedziały, reguły, etykiety; lista uproszczeń w panelu |
| Znaki mapy zasadniczej | zostają stylem automatycznym; można do nich dodać własny filtr i etykietę |

Styl liczy silnik (`look.rs`): interfejs dostaje numer klasy każdego obiektu i sam przypisuje kolory, więc zmiana koloru nie wymaga
liczenia. Na GeoPackage z milionem obiektów przydział trwa 0,3 s, a wycinek mapy 0,03 s.

Różnice wobec QGIS: obiekt pasujący do kilku reguł dostaje symbol pierwszej, a nie wszystkich naraz. Symbole z wielu warstw,
szrafy, własne wzory kresek i symbole graficzne są upraszczane. `$area` jest liczone na płaszczyźnie układu projektu, a nie na elipsoidzie.

### Etap 5 (zrobiony 23.12.2026, poza punktami niżej)

| Zadanie | Stan |
|---|---|
| Odczyt oknami | GeoTIFF i COG z dysku, z przeglądarki i z adresu (tylko potrzebne kawałki); mapa dostaje kafle w układzie projektu |
| Style rastra | trzy kanały, rozciągnięcie, palety, cieniowanie, rzeźba w kolorach, paleta z pliku |
| Operacje | spadki, ekspozycja, TRI, TPI, szorstkość, cieniowanie, warstwice, przycięcie, przeliczenie układu, kalkulator, połączenie |
| LAS i LAZ | podgląd z filtrem klas i czterema sposobami kolorowania, model wysokościowy z punktów; COPC czytany kawałkami |
| Wysokości | profil, H punktów i H pod kursorem z nowego silnika; własny czytnik `pikieta-raster` usunięty |

Wyniki operacji porównane z GDAL 3.12 (`crates/pikieta-grid/tests`). Nowy moduł przeglądarki pobiera się przy pierwszym rastrze.

Kryterium 10 GB: silnik rysuje cały ekran w 0,4–0,7 s i zajmuje do 96 MB (`POMIARY.md`). Bez piramidy pierwsze otwarcie trwa ok. 22 s. Płynność w oknie programu jest do sprawdzenia.

### Etap 6 (zrobiony 23.12.2026, poza punktami niżej)

| Zadanie | Stan |
|---|---|
| Rejestr narzędzi | `pikieta-tools`: 26 narzędzi z opisem parametrów; z tego samego opisu powstaje formularz (`tools.json`), pomoc wiersza poleceń i schemat MCP |
| Historia i ponowienie | 50 ostatnich analiz na tym urządzeniu, także nieudanych; ponowienie jednym kliknięciem albo ze zmienionymi parametrami |
| Wektor | bufor (także z pola), przycięcie, część wspólna, suma, różnice, rozpuszczenie, naprawa, uproszczenie (także ze wspólnymi granicami), otoczka, centroidy, rozbicie, wierzchołki, powierzchnia i długość |
| Złączenia | po polu, po położeniu (pierwszy, największy, każdy, podsumowanie), wybór po położeniu, najbliższy obiekt |
| Raster | statystyki strefowe, próbkowanie, wektoryzacja, rasteryzacja, warstwice, analiza terenu, kalkulator |
| SQL | `SELECT` z wczytanych warstw, tylko do odczytu |
| CLI i MCP | `pikieta narzedzia`, `pikieta narzedzie <nazwa>` i narzędzia MCP `gis_…` na plikach |
| Zgodność | wyniki porównane z QGIS i GDAL (`crates/pikieta-tools/tests/zgodnosc.rs`) |

Kryterium etapu (działki w strefie 50 m od gazociągu z powierzchnią) jest testem w programie i w wierszu poleceń; liczba
działek jest taka sama jak w QGIS.

Narzędzia liczą w układzie projektu, na płaszczyźnie. Dostają warstwę z niezapisanymi zmianami i filtrem, na życzenie tylko
zaznaczone obiekty; źródeł nie zmieniają, a wynik jest nową warstwą. Obiekty z błędną geometrią są naprawiane na czas obliczeń,
z uwagą w wyniku. Na komputerze dane nie opuszczają silnika; w przeglądarce przechodzą między modułami jako FlatGeobuf.

**Ograniczenia:**
- SQL to podzbiór z biblioteki terrio: `JOIN` tylko po polu. Złączenie po położeniu jest osobnym narzędziem.
- Rozpuszczanie granic działa na wielobokach, nie na liniach.
- FlatGeobuf nie zna daty bez godziny, więc takie pole w wyniku ma typ daty z godziną.
- Przerwać można obliczenia w wersji na komputer, i to między obiektami; pojedyncza operacja biblioteki liczy się do końca.
- Historia jest na urządzeniu, a nie w pliku projektu.

### Etap 7 (zrobiony 23.12.2026)

| Zadanie | Stan |
|---|---|
| Kompozycja wydruku | edytor arkuszy: mapa w skali z siatką, legenda, podziałka, strzałka północy, tabelka, teksty ze zmiennymi, logo |
| PDF | `pikieta-print` (krilla): linie, teksty i siatka wektorowe, krój pisma osadzony, prawdziwy rozmiar strony; mapa jako obraz 100–300 dpi |
| Seria arkuszy | podział obszaru z zakładką albo osobny arkusz dla każdego obiektu, z jego polami w tekstach |
| Raport i wykaz punktów | elementy arkusza; długie przechodzą na następne strony |
| Wzory | mapa z legendą, sama mapa, wykaz, raport; polskie: do celów projektowych, ewidencyjna, karta działki, szkic tyczenia |
| Zestawy danych dla jednostki | cztery zestawy usług po kodzie TERYT, ze strefą PL-2000 w pustym projekcie |
| Układ 1965 | wzory z G-1.10 i siatka PL-grid-001 w `pikieta-geo` (`pl1965.rs`); zgodność z TRANSPOL 2.06 do 1 mm na 8 punktach kontrolnych, rastry do 2 cm. Siatkę wskazuje użytkownik |

Podgląd i PDF powstają z tego samego SVG w milimetrach. Mapę na arkusz rysuje druga, niewidoczna mapa z tymi samymi warstwami,
w skali i rozdzielczości wydruku. Dużą warstwę silnik wycina osobno dla każdego arkusza.

**Dlaczego siatki 1965 nie ma w programie:** regulamin TRANSPOL-u 2.06 pozwala na użytek niekomercyjny i zakazuje rozpowszechniania
programu w całości i we fragmentach, a siatka jest tylko w nim (modele GUGiK na licencji CC BY 4.0 jej nie obejmują). Użytkownik
wskazuje więc `PL_grid_001.bin` ze swojego egzemplarza, a w repozytorium i testach jest siatka sztuczna. Dołączenie prawdziwej
wymaga zgody GUGiK. Bez siatki zostaje przeliczenie EPSG, a program mówi o jego dokładności.

**Ograniczenia:** mapa nie obraca się na arkuszu; legenda usług to sama nazwa; bok obrazu mapy ma najwyżej 8192 piksele, więc na
arkuszu A0 rozdzielczość spada do ok. 175 dpi. W przeglądarce usługi bez zgody na odczyt (CORS) nie trafią na wydruk, o czym
mówi komunikat.

### Etap 8 (zrobiony 23.12.2026, poza podpisami)

| Zadanie | Stan |
|---|---|
| GDAL | `pikieta-gdal`: wykrycie w systemie (także z QGIS), zamiana w osobnym procesie na GeoPackage albo GeoTIFF we wskazanym miejscu, postęp i przerwanie; geobaza Esri, DGN, DWG, OSM, S-57, IMG, JP2, NetCDF, GRIB |
| PostGIS | tylko odczyt, tylko komputer: lista tabel i kopia tabeli (całej, z widoku mapy albo z warunkiem) do GeoPackage przez sterownik PostgreSQL z GDAL; transakcje tylko do odczytu, hasło w systemowym magazynie haseł, test na prawdziwej bazie w CI |
| Instalatory | Windows (NSIS, MSI), Linux (deb, rpm, AppImage); pliki `.pikieta` otwierają się dwuklikiem |
| Wydanie | przepływ na znacznik `v*`: szkic wydania z sumami kontrolnymi, publikowany ręcznie |
| Dokumentacja | podręcznik po polsku i angielsku (`docs/`), przycisk w programie |
| Przykłady | dwa projekty na ekranie startowym |

**Ograniczenia PostGIS:** warstwa jest kopią z chwili wczytania, bez odświeżania; bez tuneli SSH; tabele bez geometrii się nie pokazują.

**Co zostało:** podpisanie instalatorów (wymaga certyfikatu) i APK podpisany kluczem
wydawcy; CI buduje APK tylko do testów.

### Etap 9 (zrobiony 23.12.2026)

| Zadanie | Stan |
|---|---|
| Narzędzia | 30 nowych, razem 56: łączenie warstw, podział liniami, strefy wielokrotne, siatka, losowe punkty, Voronoi, Delaunay, punkty wzdłuż linii, podział i łączenie linii, linie ↔ wieloboki, punkty na linię, zagęszczenie, prostokąt, otwory, przesunięcie z obrotem i skalą, wygładzenie, przecięcia, zebranie, wybór i kalkulator wyrażeniem, powtórzenia, zmiana układu, topologia, a z rastrów: interpolacja, przycięcie, połączenie, układ, wypełnienie luk |
| Porównanie z QGIS | wyniki wzorcowe w `wzor.json` dla 16 z nich, pozostałe mają własne testy |
| Wiele warstw naraz | w programie na wczytanych warstwach, w wierszu poleceń i MCP na plikach (`{nazwa}` w nazwie wyniku) |
| Modele | `pikieta-tools/src/model.rs`: kroki z historii jako jedno narzędzie w pliku JSON; ten sam kod w programie, wierszu poleceń i MCP |

**Ograniczenia:** wynikiem modelu jest tylko ostatni krok; model nie może zawierać innego modelu; w programie „osobno dla kilku warstw”
dotyczy pierwszej warstwy narzędzia; interpolacja, podobnie jak inne operacje na rastrach, trzyma wynik w pamięci.

### Etap 10. Trzeci wymiar i nowe warstwy (zrobiony 23.12.2026)

Kolejność ustalona 23.12.2026: po etapie 9.

| Zadanie | Stan |
|---|---|
| Formaty | odczyt CityGML 1–3 (najwyższy LOD, atrybuty także ogólne), CityJSON, OBJ, 3DFACE i siatki ścian z DXF; zapis OBJ i DXF z wysokościami; bryła to wielobok wieloczęściowy ze ścianami, więc przechodzi też przez GeoPackage, FlatGeobuf, CSV i GeoParquet |
| Widok 3D | `app/src/lib/scene` (three.js, 162 kB po kompresji, pobierany przy pierwszym otwarciu): teren z rastrów albo z warstwy TIN, na nim mapa 2D jako obraz, bryły, bryły z obrysów, linie, punkty i chmury; zaznaczanie, pomiar, PNG i GLB |
| Nowe warstwy | okno z geometrią, polami, wysokościami i formatem; obiekty trafiają do dziennika zmian (`add`), więc działa cofanie, projekt i powrót po uruchomieniu |
| Rysowanie w 3D | wierzchołki na terenie i na bryłach; w 2D wysokość z rastra albo stała |
| Narzędzia | „Wysokości wierzchołków” (rzut na raster albo warstwę 3D z wierzchołkami na jej krawędziach), model TIN z liniami nieciągłości, bryły z obrysów, pomiary przestrzenne, objętość mas ziemnych |

**Ograniczenia:** scena obejmuje widok mapy z chwili otwarcia (najwyżej 768 węzłów terenu na bok), bez doczytywania przy oddalaniu;
bryły nie mają tekstur ani rozróżnienia dachów i ścian; wierzchołków istniejących obiektów nie przesuwa się w 3D; TIN i bryły nie są sprawdzane pod kątem szczelności.

### Etap 11. Nowy układ okna na komputerze (zrobiony 23.12.2026)

Wstążka przeszła z góry na prawą stronę, a mapa sięga góry okna. Właściwości warstwy, atrybuty klikniętego obiektu, odpowiedzi usług
są pod drzewem warstw (`SidePanel.svelte`, `LayerDoc.svelte`), a tabela pod mapą (`ui.tableMode`). Narzędzia i obliczenia otwierają się jako bąbelki
(`Bubbles.svelte`, stan `ui.bubbles`), kilka naraz; warstwa nie zamyka już otwartego narzędzia. Telefon ma dotychczasowy układ.

### Etap 12. Wyrównanie ścisłe sieci (zrobiony 23.12.2026)

| Zadanie | Stan |
|---|---|
| Rdzeń | `pikieta-calc/src/network.rs`: sieć pozioma (kierunki z orientacją serii, kąty, długości) i niwelacyjna; współrzędne przybliżone liczone same; sieć nawiązana i swobodna; błędy średnie, elipsy, części nadliczbowe, poprawki standaryzowane, przedział dla m₀ |
| Program | zadania „Wyrównanie sieci” i „Sieć niwelacyjna” z raportem, wyłączaniem obserwacji i elipsami na mapie |
| Agenci AI | `wyrownanie_sieci` (także kąty) i `wyrownanie_niwelacji` w serwerze MCP, na tym samym kodzie |
| Sprawdzenie | wyniki zgodne z osobnym wyrównaniem w numpy (`tests/data/siec.py`), nawiązanym i swobodnym |

**Ograniczenia:** punkty nawiązania są bezbłędne; najwyżej 2000 niewiadomych; bez sieci 3D; błąd centrowania i redukcja długości na poziom
odniesienia nie są liczone; długości skośnych nie da się podać.

### Etap 13. Modele z teksturami, skany i LandXML (zrobiony 23.12.2026)

| Zadanie | Stan |
|---|---|
| Chmury | E57 i PLY obok LAS, LAZ i COPC; chmura bez barw i klas jest kolorowana wysokością |
| Modele 3D | `pikieta-grid/src/{model_read,model}.rs`: OBJ z MTL, glTF 2, GLB, PLY ze ścianami, ZIP; położenie z pliku obok albo ustawiane ręcznie; trzeci rodzaj dokumentu w silniku rastrów |
| Model na mapie | widok z góry jako kafle, wysokości z powierzchni, tekstury w widoku 3D, model wysokościowy i ortofotomapa do GeoTIFF |
| LandXML | odczyt powierzchni TIN, linii nieciągłości, punktów i linii; zapis powierzchni, punktów i linii |

Wydajność w przeglądarce: OBJ z 2 mln trójkątów (108 MB) i teksturą 4096 px wczytuje się w ok. 2 s, a scena 3D powstaje w ok. 4 s.

**Ograniczenia:** bez kompresji Draco i meshopt, bez STL, IFC i 3D Tiles; WebP widać tylko w 3D; tekstury powyżej 8192 px są w 3D pomniejszane;
model w całości jest w pamięci; z LandXML nie są czytane trasy, działki i przekroje;
E57 powyżej 15 mln punktów otwiera tylko wersja na komputer.

### Etap 14. Ustawianie i wpasowanie skanów (zrobiony 23.12.2026)

| Zadanie | Stan |
|---|---|
| Położenie | `pikieta-grid/src/place.rs`: przesunięcie, obrót, pochylenie, skala i oś pionowa, wspólne dla chmur i modeli; działa na mapie, w 3D, w modelu wysokościowym i w COPC |
| Wpasowanie | `pikieta-calc/src/place.rs`: płaskie (od 2 punktów, wysokość osobno) i przestrzenne (od 3 punktów), z ustaloną albo wyznaczaną skalą; odchyłki, błąd średni i odległość każdego punktu od wpasowania na pozostałe |
| Program | lista ze skanera łączona z punktami po numerach, wskazywanie punktu chmury na mapie i w 3D |
| Zapis | cała chmura do LAZ w nowym położeniu, także E57 i PLY; na komputerze kawałkami, bez trzymania całości w pamięci |

**Ograniczenia:** każdy skan wpasowuje się osobno, bez łączenia skanów po wspólnych powierzchniach; tarcz program sam nie rozpoznaje; pary do wpasowania nie są zapisywane
w projekcie (położenie jest); na mapie wskazuje się punkt z podglądu, czyli z próbki, gdy chmura jest większa niż 2 mln punktów (na komputerze 6 mln);
w przeglądarce zapis do 15 mln punktów; wpasowania nie ma w serwerze MCP.

### Etap 15. Edycja topologiczna (zrobiony 24.12.2026)

Zmiana wierzchołka przechodzi na obiekty, które mają go wspólnego: w tej samej warstwie albo we wszystkich widocznych. `pikieta-engine/src/topology.rs` porównuje geometrię
przed zmianą i po niej (przesunięcia, dodane i usunięte wierzchołki) i zwraca nowe geometrie sąsiadów (polecenie `shared`), tak samo dla GML i pozostałych formatów. Interfejs zapisuje je razem i
cofa jednym krokiem.

**Ograniczenia:** wierzchołek sąsiada w środku boku, bez pary w edytowanym obiekcie, nie idzie za bokiem; łuki zmienianych sąsiadów w GML stają się łamanymi (program o tym mówi); rysowanie nowego
obiektu i zmiana liczby pierścieni nie zmieniają sąsiadów.

### Etap 16. GML z wysokościami (zrobiony 24.12.2026)

| Zadanie | Stan |
|---|---|
| Geometria 3D | odczyt trzeciej współrzędnej (`Feature::z`), zachowanie przy edycji (`srsDimension="3"`), eksport do formatów wymiany |
| GESUT | `pikieta-gml/src/heights.rs`: wysokości przewodów z `GES_Rzedna` (odwołanie w pliku albo położenie na przewodzie, między rzędnymi liniowo), urządzenia z rzędną góry i dołu jako pionowe odcinki |
| Widok 3D | własny bufor GML (`solid`), krycie terenu odsłaniające obiekty pod ziemią, poprawione barwy linii i symboli |

**Ograniczenia:** nazwy elementu z powiązaniem rzędnej i przewodu nie sprawdzono w schemacie XSD, więc program bierze każde odwołanie `xlink:href`; wysokości z rzędnych są tylko w widoku 3D, a eksport zawiera wysokości z geometrii;
same zera w trzeciej współrzędnej są traktowane jako brak wysokości; przewody nie mają średnicy (są liniami); obiekty EGiB i BDOT500 z wysokością w atrybutach zostają płaskie.

### Etap 17. GNSS w wyrównaniu sieci (zrobiony 24.12.2026)

| Zadanie | Stan |
|---|---|
| Rdzeń | wektory geocentryczne z pełną kowariancją (przyrosty płaskie jako obserwacje skorelowane), pozycje RTK i RTN, wyznaczany obrót i skala wektorów, ocena obserwacji skorelowanych |
| Układy | `pikieta-crs`: współrzędne geocentryczne i `Crs::vector`, porównane z PROJ |
| Program i MCP | część „Pomiary GNSS” w zadaniu „Wyrównanie sieci”, `wektory` i `pozycje` w narzędziu `wyrownanie_sieci` |
| Sprawdzenie | zgodność z osobnym wyrównaniem w numpy z geometrią z PROJ (`tests/data/siec.py`), z obrotem i skalą oraz bez nich |

**Ograniczenia:** tylko położenie poziome, bez wysokości z GNSS; odstęp quasi-geoidy jest jedną liczbą dla całej sieci; korelacje między wektorami jednej sesji nie są uwzględniane; wektory wkleja się jako tekst,
bez odczytu plików programów producentów; różnica między ITRF a ETRF nie jest poprawiana.

### Etap 18–20. Uwagi z pierwszego użycia: okna, identyfikacja, pasek edycji (zrobione 24.12.2026)

| Zadanie | Stan |
|---|---|
| Okna | narzędzie poszerza się na mapę i tabelę (`ui.wide`); EZiUDP, pobieranie, debuger i wyrównanie sieci domyślnie szerokie |
| Układ | plakietka układu na wstążce zmienia układ projektu |
| 3D | przycisk **3D** na pasku narzędzi mapy |
| Identyfikacja | zakres: wierzchni obiekt, wszystkie widoczne, wszystkie wczytane, bieżąca warstwa; lista obiektów według warstw (`GmlMapLayers::pickAll`), wartości rastrów, **Pokaż** |
| Edycja | poziomy pasek `EditBar.svelte`: wierzchołki, usuwanie wierzchołków, przesuwanie obiektu (`Translate`), przyciąganie, wspólne wierzchołki, cofanie, usuwanie obiektu |

### Etap 21–24. EZiUDP, lokalizator, pobieranie GUGiK, EVR (zrobione 24.12.2026)

| Zadanie | Stan |
|---|---|
| EZiUDP | dwie kolumny jak w Power EZiUDP: lista z filtrem, rodzajem usługi i sortowaniem, szczegóły z usługami według kategorii |
| Lokalizator | `pl/locate.svelte.ts` jak w GK2: UUG (warianty zapisu adresu, najbliższy adres), ULDK (działka, budynek, obręb, gmina, powiat, województwo; gmina i powiat po miejscowości), „co tu jest?”, pole w PL-2000, punkt wewnątrz obiektu, historia |
| Pobieranie | wynik do warstwy w programie albo do GeoPackage, FlatGeobuf, GeoParquet, GeoJSON, Shapefile, GML; paczki opendata: BDOT10k (GPKG, SHP), BDOO, EGiB, budynki 3D LoD1 i LoD2 |
| EVR | `pikieta-grid/src/evr.rs`: piramida kafli JPEG 128 px z EWMAPY, czytana kawałkami (komputer: z dysku, przeglądarka: zakresy pliku), puste kafle i czarne tło przezroczyste, układ rozpoznany po współrzędnych |

**Ograniczenia:** EVR tylko do oglądania (bez operacji, przeliczeń i zapisu do GeoTIFF); format odczytany z budowy plików, bez opisu producenta, sprawdzony na jednym pliku; paczki ZIP trzeba
rozpakować i wczytać samemu; lokalizator nie przyciąga punktu do granicy działki (SnapToPoint z GK2).

### Etap 25. Rysunki DWG, także 3D (zrobiony 24.12.2026)

| Zadanie | Stan |
|---|---|
| Odczyt | `pikieta-io/src/dwg_read.rs` (cecha `dwg`) przez `acadrust` 0.6.9 (czysty Rust, MPL-2.0, kod DWG z ACadSharp); ten sam model obiektów co DXF, więc warstwy, pola i zapis bez zmian |
| Obiekty | punkty, odcinki, okręgi, łuki, elipsy, polilinie (lekkie, 2D z łukami, 3D), ściany 3D, SOLID, siatki (polyface, prostokątne, MESH), kreskowania, krzywe sklejane, teksty, atrybuty; bloki rozkładane z punktem bazowym, obrotem i skalą (do 8 poziomów) |
| Bryły ACIS | cecha `dwg-solids` (moduł rysujący acadrust), tylko na komputerze: trójkąty z dokładnością 1 cm w jednostkach rysunku, jedna bryła = wielobok wieloczęściowy; w przeglądarce pominięte z uwagą |
| Pliki z `test_formaty` | BUDYNKI3D: 369 brył, 9 510 trójkątów, 0,1 s; MDCP: 174 635 ścian 3D, 0,5 s; LOD300: 153 618 obiektów, bryły 109 254 trójkątów, 1 s (domyślna dokładność biblioteki dawała 6,2 mln); NMT_AMST_TIN: powierzchnia Civil 3D, komunikat z prośbą o LandXML |

**Ograniczenia:** powierzchnie Civil 3D (AECC_TIN_SURFACE) nieczytane (biblioteka nie odczytuje ich z AC1032); układ OCS obiektów
2D z normalną inną niż pionowa nie jest uwzględniany; krzywe sklejane przybliżone punktami dopasowania albo wielobokiem kontrolnym;
wymiary, multilinie, odnośniki i obrazy pominięte (liczone w uwagach); bez zapisu do DWG.

### Etap 26. Kolory przezroczyste i maski rastrów (zrobiony 24.12.2026)

| Zadanie | Stan |
|---|---|
| Kolory przezroczyste | lista kolorów z tolerancją na składową; kolor wskazany na mapie (kafel 1 × 1 px w stylu warstwy), szybkie „biały” i „czarny” |
| Maski | wieloboki narysowane (wielobok, prostokąt) albo z obiektów zaznaczonych w dowolnych warstwach; ukrywają wnętrze albo wszystko poza; włączane osobno |
| Rysowanie | `rasterfx.ts`: na gotowym kaflu (mapa i wydruk), płótno z `destination-in` / `destination-out`, wieloboki z otworami (evenodd), przeliczane raz na układ mapy; moduł ładowany dopiero przy pierwszej masce |
| Zapis | kolory i maski w ustawieniach i pliku projektu (pole `clear`, `masks` warstwy rastra) |

**Ograniczenia:** tylko widok (nie zmienia pliku ani wyników operacji, nie działa w widoku 3D na teren); wartości w punkcie z identyfikacji
pomijają maskę; maski z obiektów nakładek WFS jeszcze nie.

### Etap 27. Płynne animacje (zrobiony 24.12.2026)

| Krok | Stan |
|---|---|
| Zasady | `app.css` (`--motion-fast/base/slow` 120/180/240 ms, `--ease-out`, `--ease-in-out`) i `lib/motion.ts` (przejścia Svelte); systemowe „ogranicz ruch” i ustawienie w programie dają 0 ms |
| Panele i okna | panel boczny wysuwany z lewej, okno narzędzia z lekkim powiększeniem (także przy zmianie dokumentu), szerokie/wąskie przez `left`, tabela od dołu |
| Drobne elementy | tło wybranej karty przesuwa się (`use:segmented`: wstążka, panel boczny, pasek telefonu), dialogi, menu, komunikaty (`animate:flip`), `<details>` (`::details-content`), grupy drzewa warstw |
| Mapa i 3D | krycie przy włączaniu warstw (rastry, usługi, GML w WebGL), przenikanie podkładów i stylów rastra bez mignięcia, płynne kafle, puls wskazanego obiektu; 3D: start z góry i przechył, płynne „Z góry”/„Z boku” |
| Telefon | panel wjeżdża i wyjeżdża, krzywa jak arkusze systemowe, łagodna zmiana treści |
| Płynność | pomiar odstępów klatek (Chromium bez karty graficznej): wszystkie przejścia ok. 60 kl./s, najwyżej jedna wolniejsza klatka przy poszerzaniu okna; ustawienie **Projekt → Wygląd → Animacje**: płynne, bez rozmycia tła, wyłączone |

**Ograniczenia:** zmiana szerokości okna, wysokości arkusza i sekcji to animacje układu (nie samej transformacji), przy bardzo ciężkiej
treści mogą gubić klatki; zamykanie dialogów bez animacji; View Transitions API nie użyte (WebKitGTK na Linuksie). Naprawione przy okazji:
Esc, a zaraz Ctrl+K zamykało świeżo otwarte okno wyboru zadania.

### Etap 28. Uwagi z testów: EVR, DWG w 3D, właściwości obiektów (zrobiony 25.12.2026)

| Krok | Stan |
|---|---|
| EVR | wielobok wycinający z `0xf0` (mozaiki o nieregularnym kształcie), bit „bez przezroczystości” (arkusze Geoportalu nie tracą cieni), kafle widoku czytane naraz (w przeglądarce jedno dociągnięcie zamiast setek), próbkowanie dwuliniowe; układ odgadnięty z pliku nie jest już zastępowany domyślnym PL-1992 (to on chował raster); zmiana stylu nie zostawia starej warstwy, która psuła krycie; zapis EVR → GeoTIFF (kafle JPEG bez zmian, piramida, maska) i raster → EVR |
| DWG/GESUT w 3D | scena z GESUT budowała się minutami (natywnie 418 s): bufor 3D liczył układ pliku od nowa dla każdego obiektu, a dopasowanie rzędnych szukało liniowo; teraz 0,23 s; napis, którą warstwę scena buduje |
| Właściwości | karty **Obiekt / Warstwa / Styl / Kontrola**; zaznaczenie przełącza na „Obiekt”; kilka obiektów pod kliknięciem: lista do wyboru, jeden: od razu właściwości; zakres „pod kursorem” zamiast „wierzchni” |
| Dodaj plik | panel warstw: **Dodaj plik** (format rozpoznawany po rozszerzeniu: warstwa, raster, chmura, model; kilka różnych naraz), **Utwórz plik**, **Usługa**, **Nowa grupa** zamiast siedmiu przycisków; „Wczytaj warstwę” na wstążce przyjmuje to samo |
| Cięcie rastra | siatka kwadratów o zadanym boku jako warstwa na mapie (do 5000), usuwanie kafli, zmniejszanie zaznaczonych (dalej kwadraty), zapis każdego jako GeoTIFF (folder na komputerze, ZIP w przeglądarce) |
| Narzędzia CAD | pasek rysowania: polilinia, linia (2 punkty), łuk przez 3 punkty, okrąg; w wielobokach prostokąt i okrąg; karta „Obiekt”: rozbij (odcinki, części) i połącz (linie stykające się końcami) |
| CAD, część 2 | odsuń (linia, wielobok z otworami; pętle na ciasnych załamaniach wycinane), przytnij, wydłuż, zaokrąglij (narożnik albo dwie linie, promień 0: ostry); wielobok i prostokąt w warstwie linii; cała operacja to jeden krok cofania (`grouped`); geometria w `cad.ts`, klikanie w `cadops.ts` |
| Siatka TIN | narzędzie „Siatka trójkątów (TIN)” z przyciskiem przy warstwach punktowych i na wstążce; opcjonalne linie nieciągłości także bez wysokości (z punktów) i przecinające się (podział), najdłuższy bok trójkąta; punkty projektu z wysokością H |
| Wykaz GUGiK | karta „Wykaz GUGiK” w oknie usług: 419 usług w 68 grupach z `gpsr/katalog*` (`scripts/gugik.mjs` → `pl/register.json`, osobny plik pobierany przy otwarciu), szukanie i filtr rodzaju, wybór prowadzi do warstw usługi; odświeżanie w aplikacji na komputer; nowy układ usług ETRS89 (EPSG:4258). OpenLS pominięte (trasy, nie warstwy) |

### Etap 29. To, co przydatne z QGIS (rozpoczęty 25.12.2026)

Kolejność uzgodniona 25.12.2026: skany, chmury punktów, spływ wody, czyszczenie pokrycia, pozycja GPS; potem przekrój przez wszystkie
dane, style, formularze, adnotacje, zapis do PostGIS, CAD (fazowanie, szyk), mapa offline, wydruk (obrót, wykresy).

| Krok | Stan |
|---|---|
| Kalibracja skanu | `pikieta-calc/georef.rs` (Helmert, afiniczne, rzutowe, wielomiany 2 i 3, funkcje sklejane, kontrola „bez punktu”), `pikieta-grid/scan.rs` (PNG, JPEG, TIFF także 1-bitowy i CCITT; podgląd w pikselach, wynik GeoTIFF z przezroczystością i piramidą), okno „Kalibracja skanu” z podglądem i wskazywaniem na mapie, PDF przez PDF.js (pobierany przy pierwszym pliku), pliki `.points` QGIS i WLD; obraz z JGW/PGW/WLD od razu jest rastrem |
| Chmury punktów | `pikieta-grid/cloud_ops.rs`: grunt (SMRF, CSF), szum (odległość od sąsiadów, promień) i wysokość nad gruntem z filtrów terrio (jak PDAL); porównanie dwóch pomiarów M3C2 z progiem istotności 95% (`change.rs`); style „wysokość nad gruntem” i „zmiana”; 4,8 mln punktów w 8–15 s |
| Spływ wody | grupa narzędzi „Woda i widoczność” (`pikieta-tools/hydro.rs`): cieki z rzędem Strahlera, zlewnie punktów i cząstkowe, raster spływu, kierunku i zagłębień (Priority-Flood i D8, 36 mln komórek w 12 s), widoczność z punktów (terrio) |
| Czyszczenie pokrycia | narzędzie „Usunięcie nakładek i luk” (terrio, algorytm z GEOS): wybór właściciela nakładki, największa szerokość luki, pole ze zmianą powierzchni |
| Pozycja GPS | `gps.svelte.ts`: położenie z przeglądarki albo WebView Androida (uprawnienia dopisuje `scripts/android.mjs`), uśrednianie, zapis punktu z notatką i zdjęciem w IndexedDB, eksport ZIP, prowadzenie do punktu, ślad jako warstwa |
| Przekrój | okno „Przekrój” (`section/`): teren z każdego rastra, chmury w pasie, przewody z rzędnymi, cięte bryły, działki w tabelce; skale poziom i pion, PDF i SVG w skali; położenie kursora także na mapie |
| Style | szraf (kreski, krata, kropki) i kreski w poprzek linii liczone w WebGL, obwódka, własny wzór kresek, 8 gotowych wzorów, etykiety wzdłuż linii; odczyt z QML (LinePatternFill, HashLine, MarkerLine, customdash, pędzle) i SLD; próbki w legendzie i na wydruku; narzędzie „Mapa cieplna”; raster z wynikiem analizy nie jest terenem |
| Formularze | atrybuty obiektu do edycji na karcie „Obiekt”; zasady pól (`forms.ts`): lista z opisami, wymagane, zakres, podpis, wartość początkowa; kontrola obiektów, odczyt z QML; zapis w projekcie |
| Adnotacje | `notes.ts`, `mapnotes.ts`: opis ze strzałką, strzałka, linia, obszar, wymiar z długością; przeciąganie na mapie, cofanie razem z projektem, wydruk; wspólne rysowanie dla okien (`mapdraw.svelte.ts`) |
| Zapis do PostGIS | kopia tabeli pamięta stan z chwili wczytania (`pikieta-data/origin.rs`); do bazy idą same różnice jednym blokiem `DO` (wszystko albo nic) z kontrolą, czy ktoś nie zmienił tych samych wartości; nowa tabela z dowolnej warstwy; test na prawdziwej bazie (lokalnie i w CI) |
| CAD, część 3 | ścięcie narożnika, domknięcie luki między końcami linii, szyk zaznaczonych obiektów (także punktów) wzdłuż linii albo obok niej, z obrotem |
| Mapa offline | okno „Mapa offline”: usługi rysowane poza ekranem blokami, kafle JPEG z piramidą zapisywane do GeoTIFF we własnym zapisie (`offline.ts`), do 400 mln pikseli; w przeglądarce i na telefonie mapa zostaje w IndexedDB i wraca po uruchomieniu; blokada dla serwera OSM |
| Wydruk, część 2 | obrót mapy na arkuszu (treść, siatka z opisami, strzałka północy, serie), element „Wykres” (słupki albo koło: liczba, powierzchnia, długość, suma pola; suma liczona w silniku), element „Przekrój” w skali |

### Etap 30. Zaznaczanie, dokładne rysowanie, redakcja, widoki, złączenia (25–26.12.2026, zrobiony)

Kolejność uzgodniona 25.12.2026 po porównaniu z QGIS i ArcGIS; doszło zaznaczanie w tabelach.

| Krok | Stan |
|---|---|
| Zaznaczanie | wspólne przyciski tabel (`SelectButtons.svelte`): odwrócenie, warunki albo wyrażenie (`selection.ts`, polecenie silnika `matching`), położenie względem warstwy (narzędzie „wybierz” z `pick`, numery z polecenia `numbers`), obszar na mapie także dla punktów |
| Dokładne rysowanie | `precise.ts` (geometria) i `snapping.ts` (zamiast `Snap` z OpenLayers): przecięcia, środki, prostopadłe, krawędzie; wymuszona długość, kąt, krok kierunku, współrzędne i przyrosty; pasek „Następny wierzchołek” |
| Redakcja mapy | znaki z biblioteki i z plików SVG/PNG (`symbolart.ts`, tekstury w `glrender.ts`), wielkości w metrach, właściwości z danych (`vars` w `look.rs`, grupowanie po wartościach, obrót w buforze punktów), przesuwanie etykiet z linią do obiektu (`labelmove.svelte.ts`, przesunięcia w stylu); odczyt z QML; znaki w legendzie wydruku |
| Widoki i kompozycje | nazwane widoki w projekcie (`views.ts`, `views.svelte.ts`, `ViewsPanel.svelte`): miejsce, warstwy ze stylem albo oba; kompozycja osobno dla każdej mapy i legendy na wydruku (style liczone obok ekranowych: `look` z `aside`, `window` z `looks`) |
| Złączenia i relacje | powiązanie warstw po wspólnej wartości (`links.ts`, `links.svelte.ts`, `LinksDesign.svelte`, `Related.svelte`): lista powiązanych w formularzu w obie strony, dołączone pola liczone na bieżąco w silniku (`join.rs`, polecenia `lookup` i `join`), bez nowej warstwy |

### Etap 31. Teren, usługi, sieci i automatyzacja (zrobiony 26.12.2026)

Kolejność uzgodniona 26.12.2026: odbiornik RTK, MBTiles i WFS-T, trasy i kriging, skrypty.

| Krok | Stan |
|---|---|
| Odbiornik RTK | `nmea.ts` (GGA, GST, GSA, RMC, VTG), `receiver.svelte.ts` i `ReceiverPanel.svelte`: Web Serial w Chrome i Edge, w aplikacji `receiver.rs` (port szeregowy, TCP, klient NTRIP 1 i 2 z odsyłaniem GGA); wysokości normalne z siatek GUGiK, antena, tylko fixed, kontrola na punkcie, średnia z pomiarów, dziennik do raportu |
| MBTiles i WFS-T | odczyt MBTiles i PMTiles przez terrio (`Raster::archive`, `from_tiles`), własny zapis MBTiles (`pikieta-grid/mbtiles.rs`: SQLite składany bez silnika SQL, piramida z kafli mapy), kafle wektorowe w eksporcie; `wfst.ts` (schemat, GML 2/3.1/3.2, Transaction 1.0–2.0) i `wfst.svelte.ts` (pobranie do warstwy, różnice względem kopii, kontrola cudzych zmian, logowanie) |
| Trasy i kriging | `pikieta-tools/network.rs`: trasa (także najkrótsza kolejność), najbliższe cele, zasięg z podziałem między punkty, spójność; koszt z długości albo czasu, jednokierunkowe (wzorzec z QGIS); `kriging.rs`: kriging zwyczajny w sąsiedztwie, automatyczny wariogram, błąd średni, kontrola krzyżowa |
| Skrypty | okno „Skrypty” (`ScriptsView.svelte`, `scripts.svelte.ts`, `scriptdocs.json`): JavaScript w wątku roboczym w ramce bez pochodzenia i sieci (`scriptbox.ts`), polecenia na warstwach, punktach, narzędziach, plikach i raporcie, pytania do użytkownika, jeden krok cofania |

### Etap 32. Kilka arkuszy NMT i lżejszy program (26.12.2026)

| Krok | Stan |
|---|---|
| Wysokości z kilku rastrów | narzędzia „Wysokości wierzchołków”, „Bryły z obrysów”, „Objętość mas ziemnych” i „Wartości rastra w punktach” biorą listę rastrów (`Raster::values_across`): na styku interpolacja między arkuszami, na zakładce wygrywa zaznaczony wcześniej |
| Strona startowa | 899 → 788 kB: własne odwzorowanie Gaussa-Krügera (`tmerc.ts`) zamiast proj4 (zgodne do 0,3 µm), formularze obliczeń (`calcs/views.ts`), raport i właściwości warstw pobierane przy otwarciu |
| Moduł danych | jeden `pikieta-data-wasm` dla warstw, rastrów i analiz (7,3 MB po kompresji zamiast 5,5 + 6,1 MB); `pikieta-grid-wasm` usunięty; dwa wątki robocze zostają |
| Profile kompilacji | aplikacja i program wiersza poleceń pod szybkość (`release`), moduły przeglądarki pod rozmiar (`wasm`, `scripts/wasm.mjs`) |
| CI | moduły WASM buduje jedno zadanie, reszta bierze gotowe; instalatory do prób z lżejszą optymalizacją; strona wychodzi po testach w przeglądarce (`pages.yml` włączone do `ci.yml`) |
| Atrybuty | przewijana lista w panelu bocznym, adresy stron jako odnośniki (`weblinks.ts`, `LinkText.svelte`) |
| Tabela na tablecie | nazwa warstwy tylko na karcie, wybór klasy przy kilku klasach, kosz, menu „Zaznaczanie” w wąskim pasku; pasek mapy w dwóch kolumnach na niskiej mapie |
| Wybór pod kursorem | także obiekty usług wektorowych wczytane na mapie (`overlaysAt`) |
| Karty zależne od kontekstu | `ribbontabs.svelte.ts`: karta „Edycja” (`EditTools.svelte`) pod stałymi, gdy jest warstwa do edycji; na mapie nic (podpowiedź, zakończenie i wymiary na karcie, `EditNow.svelte`); telefon i 3D bez zmian. Karta „Adnotacje” zamiast okna na mapie |
| Menu podręczne | `menu.svelte.ts`, `ContextMenu.svelte`, `mapmenu.ts`: mapa, obiekty, rysowanie, drzewo warstw i tabele; prawy przycisk albo przytrzymanie palca |
| Aktualizacja strony | `update.svelte.ts`: komunikat o nowej wersji zamiast pustych okien, osobny przy braku zasięgu |
| Przycisk północy | zawsze widoczny (`NorthButton.svelte`), kłódka na obracanie zapamiętana w ustawieniach |
| Podkłady WMTS | kafle GUGiK zamiast WMS (0,2–0,9 s zamiast 1–17 s na widok), WMS jako zapas, `span` i `beyond` dla pustych skal |
| Format GetFeatureInfo | wybór z formatów usługi dla każdej warstwy WMS, odczyt XML GUGiK i ArcGIS (`infoformat.ts`) |
| Ikony narzędzi analizy | `toolicons.ts`: wstążka, lista i bąbelki |
| Wiersz poleceń i MCP | rodzaj wyniku w spływie, krigingu i zasięgu w sieci: `rodzaj_wyniku` (`wynik` to plik) |

### Etap 33. Czas, godła i drobne dodatki (zrobiony 26.12.2026)

Wybrane po przeglądzie mojgeoportal.pl. Dane wyłącznie z usług GUGiK i z urządzenia, bez serwerów tamtego serwisu.

| Krok | Zakres | Stan |
|---|---|---|
| 1. Ortofotomapa w czasie | wymiar `time` usług WMS (odczyt z GetCapabilities), suwak daty przy warstwie, `ORTO/WMS/StandardResolutionTime` w katalogu (1995–2026, CORS sprawdzony, trzy daty dały różne obrazy); data w projekcie, widokach, odnośniku i na wydruku | zrobione: `wmstime.ts`, `TimeSlider.svelte`, podkład `orto-czas`; serwer oddaje najnowsze zdjęcie zrobione do podanej daty, a na pytanie o obiekt zawsze to samo, więc identyfikacja jest dla niego wyłączona |
| 2. Porównanie map | przesuwana linia między dwoma zestawami warstw albo dwiema datami, pionowo i poziomo, także palcem | zrobione: `CompareMap.svelte`, druga mapa OpenLayers ze wspólnym widokiem (`follow`), przycięta w CSS |
| 3. Godła arkuszy | sekcje 1992, 2000 i 1965 liczone w programie, bez sieci: wyszukanie po godle, także z wklejonej listy albo nazw plików; siatka sekcji w wybranej skali dla obszaru jako warstwa; godło klikniętego miejsca | zrobione: `pl/sheets.ts` (zgodne z usługami PUWG1992, PUWG2000 i PUWG1965 w 130 losowych miejscach), `SheetsView.svelte`, wyszukiwarka i menu mapy |
| 4. Chmura ze wskazanego miejsca | najpierw próba: pliki GUGiK to zwykły LAZ (sprawdzony arkusz 447 MB), serwer oddaje kawałki pliku, ale nie wysłał zgody CORS. Jeśli kawałków nie da się wybrać po położeniu: pobranie arkusza na komputerze, wycinek i pamięć podręczna | zrobione, wycinek tylko na komputerze: próba się udała, bo LAZ ma kawałki po 50 000 punktów. `pikieta-grid/lazcut.rs` wybiera je po próbce z początku każdego; 100 × 100 m z arkusza 447 MB to 44 MB i ok. 70 s. **Ograniczenie:** z arkuszy powyżej 40 MB może ubyć trochę punktów (średnio 0,04%, najgorzej 3,5%) |
| 5. Cień w 3D | położenie słońca dla daty i godziny, cienie terenu, brył i modeli, suwak godziny | zrobione: `scene/sun.ts` (wzory NOAA, zbieżność południków), mapa cieni w `stage.ts` liczona tylko po zmianie treści albo słońca |
| 6. GeoPDF | georeferencja mapy w PDF z wydruku; odczyt położenia z takiego pliku bez kalibracji | zrobione: `geopdf.ts` (ISO 32000-2, zapis sprawdzony w GDAL 3.12). Zapisu LGIDict nie czyta |
| 7. Street View w menu mapy | osobna pozycja obok „Otwórz w…”, które otwiera tylko ostatnio wybrany portal | zrobione |

Odnośnik do widoku mapy (miejsce, podkład, usługi) już jest: **Mapa → Odnośnik** (`viewlink.svelte.ts`).

### Etap 34. Obliczenia geodezyjne (zrobiony 26.12.2026)

Zaległości z PLAN.md („Obliczenia do uzupełnienia”). Rdzeń w `pikieta-calc`, te same funkcje na JSON w programie (moduł układów, pobierany przy użyciu) i w serwerze MCP.

| Krok | Stan |
|---|---|
| Dziennik pomiarów | `fieldbook.rs`: średnia z dwóch położeń lunety i serii (także z przestawionym kołem), kolimacja, błąd indeksu, błąd kierunku; pliki Leica GSI-8/16, Sokkia SDR2x/33 i tabele; przekazanie do tachimetrii i wyrównania sieci |
| Średnie i porównanie zbiorów | `repeat.rs`: błędy średnie, tolerancja, pary po numerze albo położeniu, różnice kodów |
| Punkt ukryty | `hidden.rs`: tyczka z dwoma lustrami z kontrolą odległości, przesunięcia od celu |
| Kronsztadt 86 ↔ EVRF2007 | `heightshift.ts` i `kron-evrf.bin` (180 kB, z modeli PL-geoid-2011): w pięciu miejscach zgodne z usługą GUGiK do 0,5 mm |
| Wykaz zmian danych ewidencyjnych | `pikieta-gml/register.rs`: działki z klasoużytkami prosto z elementów XML, zmiany atrybutów i granic, podziały i połączenia po położeniu, kontrola sum; dwa pliki albo ten sam przed edycją i po niej. Na pliku z 9899 działkami porównanie trwa 0,2 s |

**Ograniczenia:** formaty GSI i SDR napisane z opisu, bez plików z prawdziwych instrumentów; bez Trimble i Topcon; w GSI numer stanowiska musi być w bloku ze współrzędnymi (84–86) albo wysokością instrumentu (88).

### Etap 35. Widok 3D do pracy, a nie tylko do oglądania (zrobiony 26.12.2026, bez sprawdzenia na tablecie)

**Co jest nie tak.** Pomiar 26.12.2026: 4000 budynków jako bryły, NMT 2400 × 2400, Chrome na laptopie z Intel UHD 630. Tablet nie był mierzony.

| Objaw | Pomiar i przyczyna |
|---|---|
| Wejście w 3D szarpie | przelot kamery zaczyna się po 0,3 s, gdy jest sam teren w barwach wysokości; obraz mapy dochodzi 1,2 s później (z usługami sieciowymi dłużej), więc mapa znika i wraca w połowie ruchu |
| Obracanie | 60 klatek/s (17 ms), więc sama scena nie jest za ciężka dla komputera |
| Scena się kończy | jeden kwadrat terenu z chwili otwarcia; dalej trzeba wrócić do 2D albo kliknąć „Obszar z mapy” |
| Rysowanie w ciemno | nie ma linii do kursora, długości, kąta ani przyciągania; karta „Edycja” w 3D znika, więc nie ma też kształtów ani poprawiania wierzchołków |
| Narysowany budynek się nie pojawia | w warstwie z wysokością z pola nowy obiekt ma puste pole, więc zamiast bryły zostaje sam obrys |
| Mało miejsca | ustawienia i pasek rysowania zasłaniają około połowy sceny |

**Kroki.** Każdy osobno do wydania; kolejność od tego, co najbardziej przeszkadza.

| Krok | Zakres | Gotowe, gdy | Rozmiar |
|---|---|---|---|
| 1. Płynne wejście i powrót (zrobiony 26.12.2026: ruch po 0,32–0,37 s, przelot 60 klatek/s) | na start obraz z mapy 2D, która już jest na ekranie, a ostry podmieniany w tle; przelot dopiero, gdy teren i obraz są gotowe; powrót do 2D tą samą drogą, do miejsca oglądanego w 3D | mapa nie znika ani na klatkę; ruch zaczyna się do 0,5 s od kliknięcia; test porównuje kolejne klatki | S |
| 2. Sterowanie jak na mapie (zrobiony 26.12.2026) | przeciąganie przesuwa, prawy przycisk albo dwa palce obracają i pochylają, bezwładność, przybliżanie do kursora, przycisk północy, klawisze; pasek ustawień jako karta wstążki | te same gesty co w 2D, na tablecie da się pracować jedną ręką | M |
| 3. Rysowanie (zrobiony 26.12.2026; odsuwanie, przycinanie i inne zmiany obiektów zostają na mapie 2D) | karta „Edycja” w 3D; linia do kursora z długością, kierunkiem i ΔH; przyciąganie do wierzchołków, krawędzi, punktów projektu i chmury; wpisywanie wartości; blokada na poziomie, w pionie i wzdłuż kierunku | działkę i dach narysujesz z tą samą dokładnością co w 2D; wierzchołek przyciągnięty ma dokładnie współrzędne celu | L |
| 4. Bryły (zrobiony 26.12.2026) | obrys, a potem wyciągnięcie wysokości myszą albo wpisaniem; wysokość trafia do pola warstwy; nowy obiekt od razu widoczny | budynek z obrysu i wysokości w trzech czynnościach, z cofaniem | M |
| 5. Poprawianie (zrobiony 26.12.2026) | przeciąganie wierzchołków w planie i osobnym uchwytem w pionie, dodawanie i usuwanie, przesuwanie obiektu; te same polecenia silnika i historia co w 2D | zmiana wierzchołka dachu nie rusza pozostałych, Ctrl+Z ją cofa | M |
| 6. Teren bez końca (zrobiony 26.12.2026 dwoma poziomami: dokładny obszar przenoszony pod kamerę i rzadki horyzont, bez osobnego systemu kafli) | kafle terenu i obrazu doczytywane przy ruchu, gęste blisko i rzadkie daleko | przejazd przez kilka kilometrów bez „Obszar z mapy”, pamięć bez wzrostu | XL |
| 7. Tablet (zrobiony 26.12.2026 bez pomiaru na tablecie; przy procesorze spowolnionym czterokrotnie i 4000 brył: obracanie 60 klatek/s, rysowanie z przyciąganiem 34–50, po zmianie obiektu przebudowa jednego kawałka warstwy) | pomiar na Twoim tablecie, rozdzielczość dobierana do szybkości, przebudowa samego zmienionego obiektu zamiast całej warstwy, szybkie trafianie w bryły (drzewo BVH) | 30 klatek/s na tablecie z 4000 budynków | M |

**Zostaje three.js i dane z silnika.** Zmienia się sterowanie, rysowanie i sposób doczytywania, a nie biblioteka: pomiar nie wskazuje jej jako przyczyny.

**Decyzja:** przeciąganie przesuwa, prawy przycisk albo dwa palce obracają, bo w 2D ten sam ruch przesuwa mapę.

**Ryzyka:** przyciąganie do chmury wymaga szukania najbliższego punktu w milionach punktów (indeks w silniku, nie w przeglądarce); krok 6 to osobny system kafli i może przesunąć się za krok 7.

### Etap 36. Weryfikacja i pierwsze wydanie (rozpoczęty 27.12.2026)

Kolejność ustalona przez autora: weryfikacja, poprawki, potem Google Play i instalatory na GitHubie, a Microsoft Store opcjonalnie.

| Krok | Kto | Zakres | Gotowe, gdy |
|---|---|---|---|
| 1. Weryfikacja | autor | [WERYFIKACJA.md](WERYFIKACJA.md), najpierw punkty z ★ | każdy punkt z ★ ma odpowiedź |
| 2. Poprawki | Claude | błędy i wnioski z kroku 1 | punkty z ★ działają |
| 3. Instalatory | Claude | naprawa kompilacji na Windows, ikony i nazwy, szkic wydania ze znacznika `v…`: `.exe`, `.msi`, `.deb`, `.rpm`, `.AppImage`, podpisany APK | instalatory uruchomione na czystym Windows i Linuksie |
| 4. Google Play | obaj | niżej | wydanie produkcyjne przyjęte |
| 5. Microsoft Store (opcja) | obaj | niżej | pakiet MSIX przyjęty |

**Zmiana z 1.01.2027 (decyzja autora): wydanie poczeka na resztę planu.** Kolejność prac: etap 41 (kontrola GML), kroki 4–7 etapu 37 (usługi OGC), etap 42 (funkcje z porównania z RustGIS), etap 40 (moduł GML 2021), a na końcu ten etap: weryfikacja całości i wydanie.

**Google Play.** Stan wymagań na 27.12.2026:

- Konto autora istnieje od 2018 r. i ma już dwie publiczne aplikacje, więc obowiązkowy test zamknięty (12 osób przez 14 dni) go nie dotyczy: wymóg obejmuje
  konta osobiste założone po 13.11.2023 ([Google](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en)). Przed wydaniem i tak warto wgrać program na ścieżkę testów wewnętrznych.
- Program musi być przeznaczony dla Androida 16 (API 36) ([Google](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en)) i działać ze stronami pamięci 16 KB
  ([Android](https://developer.android.com/guide/practices/page-sizes?hl=en)): biblioteki z NDK r28 albo nowszego, do sprawdzenia `zipalign -P 16`.
- Do sklepu idzie podpisany plik AAB; pierwszy wgrywa się ręcznie ([Tauri](https://v2.tauri.app/distribute/google-play/)). Klucz tworzy i przechowuje autor, poza repozytorium.
- Identyfikator: `io.github.rzezimioszek.pikieta` (zmieniony 27.12.2026 z `org.pikieta.pikieta`, bo domena pikieta.org nie należy do autora). Po publikacji nie da się go zmienić.
- Do przygotowania: polityka prywatności (położenie, aparat, usługi mapowe), formularz bezpieczeństwa danych, opisy PL i EN, ikona 512 px, grafika 1024 × 500, zrzuty z telefonu i tabletu.

**Microsoft Store.** Dwie drogi:

- **MSIX (zalecane):** sklep sam podpisuje pakiet, bez opłat i certyfikatu; Microsoft opisuje pakowanie programów Tauri
  ([instrukcja](https://learn.microsoft.com/en-us/windows/apps/dev-tools/winapp-cli/guides/tauri), [podpisy](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options)). Rejestracja osoby prywatnej jest bezpłatna
  ([Microsoft](https://blogs.windows.com/windowsdeveloper/2025/09/10/free-developer-registration-for-individual-developers-on-microsoft-store/)). Do sprawdzenia: GDAL i pliki obok wskazanego pliku w pakiecie MSIX, skojarzenie `.pikieta`.
- **Zwykły instalator `.exe` albo `.msi`:** musi być podpisany płatnym certyfikatem i zawierać WebView2 ([Tauri](https://v2.tauri.app/distribute/microsoft-store/)).

Instalator na GitHubie bez podpisu pokaże ostrzeżenie SmartScreen. Dla projektów open source podpis bywa darmowy (SignPath Foundation, trzeba złożyć wniosek); certyfikat kosztuje 150–300 USD rocznie.

### Etap 37. Usługi OGC: co jest pod adresem i zapisane adresy (zrobiony 1.01.2027)

Wzór: wtyczka autora [Power OGC](https://github.com/Rzezimioszek/Power-OGC) (GPL-3.0, wersja z 16.12.2026). Porównanie kodu wtyczki i Pikiety:

| Możliwość | Power OGC | Pikieta dziś |
|---|---|---|
| Rozpoznanie rodzaju usługi, wszystkie próby naraz | jest | jest |
| Lista warstw z układami, liczbą obiektów i pól | jest (bez liczby obiektów) | jest |
| **Co usługa potrafi** (karta „Service”: stronicowanie, filtry, sortowanie, informacja o obiekcie, edycja, limity, formaty, operacje, dostawca, opłaty, INSPIRE, klasy zgodności OGC API) | jest | brak: z opisu czytane są tylko dane potrzebne do dodania warstwy |
| **Zapis adresu** bez dodawania warstwy | połączenia QGIS: lista, zapis, edycja, usuwanie | brak: pamiętana jest tylko warstwa dodana na mapę |
| Szczegóły warstwy: opis, słowa kluczowe, zasięg, przybliżenie przed dodaniem | jest | brak opisu i przybliżenia |
| Ta sama warstwa w kilku usługach (WMS i WFS) jako jeden wpis | jest | osobne listy |
| Sprawdzenie dostępu z przeglądarki (CORS, także POST i HTTPS) | jest | wynik widać dopiero przy warstwie |
| Kopiowanie adresu, nazwy i opisu usługi, otwarcie dokumentu źródłowego | jest | brak |
| Logowanie do usługi | przez QGIS | tylko przy edycji WFS-T |
| Styl kafli wektorowych (`style.json`, ArcGIS VectorTileServer) | jest | jeden kolor, bez stylu |
| Własne ustawienia: rozmiar strony, limit obiektów, czas oczekiwania, zły adres GetMap | jest | wartości stałe; kolejność osi jest |
| WCS, ATOM, CSW z doczytywaniem, PostGIS | jest | jest |

**Kroki:**

| Krok | Zakres | Gotowe, gdy | Rozmiar |
|---|---|---|---|
| 1. Co jest w usłudze (zrobiony 27.12.2026; 10 usług zgodnych z wtyczką wiersz po wierszu) | karta **O usłudze** po sprawdzeniu adresu i w ustawieniach warstwy: co działa (tak, nie, uwaga, nie podano), limity, formaty, układy, operacje z parametrami, dostawca, opłaty i ograniczenia, INSPIRE. WMS, WMTS, WFS, WCS, CSW z GetCapabilities; OGC API z `/conformance` i OpenAPI. **Kopiuj opis**, **Pokaż dokument źródłowy** | dla zapisanych odpowiedzi prawdziwych serwerów (GUGiK, GDOŚ, powiat, pygeoapi, ldproxy) karta zgadza się z tym, co pokazuje wtyczka | M |
| 2. Zapisane adresy (zrobiony 27.12.2026) | lista **Moje usługi**: zapis sprawdzonego adresu bez dodawania warstwy, nazwa, grupa, notatka, edycja, usuwanie, wyszukiwanie, ponowne otwarcie jednym kliknięciem; eksport i import listy do pliku, także z połączeń QGIS (plik XML). Adres z hasłem albo kluczem: ostrzeżenie, zapis bez hasła | lista przetrwa ponowne uruchomienie i przeniesienie na inne urządzenie | M |
| 3. Warstwa przed dodaniem (zrobiony 27.12.2026; sprawdzony też na żywych usługach GUGiK, GDOŚ, ldproxy, pygeoapi i OpenFreeMap) | opis, słowa kluczowe, zasięg z przyciskiem **Przybliż**, zakres skal, legenda z serwera, podgląd; pola warstwy WFS i OGC API z typami; kopiowanie nazwy i gotowego adresu zapytania | z listy widać, co się doda, bez dodawania | M |
| 4. Jedna lista z kilku usług (zrobiony 1.01.2027; na żywo: GDOŚ 10 i 23 warstwy na liście 24, granice GUGiK 52 pary spod adresu WMS) | warstwy WMS, WMTS, WFS i OGC API o tej samej nazwie jako jeden wpis z wyborem „obraz albo obiekty” | adres powiatu z WMS i WFS daje jedną listę | S |
| 5. Dostęp z przeglądarki (zrobiony 1.01.2027) | wynik sprawdzenia CORS na karcie i podpowiedź „zadziała w wersji na komputer”. Strona widzi tylko, czy odczyt się udał; nagłówki i zapytanie OPTIONS czyta wersja na komputer | komunikat odróżnia brak zgody serwera od braku odpowiedzi | S |
| 6. Ustawienia pobierania i logowanie (zrobiony 1.01.2027; adres GetMap z opisu program pomija zawsze, więc nie ma takiej opcji) | dla usługi: rozmiar strony, limit obiektów, czas oczekiwania, pomijanie adresu GetMap z opisu, użytkownik i hasło (komputer: systemowy magazyn haseł) | powiatowy WFS z limitem 1000 wczytuje się w całości albo program mówi, ile brakuje | M |
| 7. Style kafli wektorowych (zrobiony 1.01.2027: własny odczyt stylu bez nowych bibliotek, `mapexpr.ts`, `mapstyle.ts`, `styledtiles.ts`; na żywo OpenFreeMap Liberty, 111 warstw, i ArcGIS World Basemap, 916 warstw; przesuwanie 39 tys. obiektów w 61 klatkach/s; bez brył 3D, rastrów w stylu i znaków SDF) | `style.json` i ArcGIS VectorTileServer: barwy, linie, opisy w zakresie, który umie renderer | mapa OpenFreeMap wygląda jak u źródła, a uwagi mówią, czego brakuje | L |

Kroki 1 i 2 to życzenie autora i idą pierwsze. Etap nie zależy od weryfikacji (etap 36), więc można go robić równolegle; do pierwszego wydania wystarczą kroki 1–3.

**Nie przenosimy:** wyboru dostawcy danych QGIS, wbudowanej przeglądarki połączeń QGIS i pobierania ATOM do stałego katalogu w przeglądarce.

### Etap 38. Uwagi z pierwszych testów programu na komputer (rozpoczęty 28.12.2026)

| Krok | Zakres | Stan |
|---|---|---|
| 1. Poprawki | przeciąganie plików na okno (warstwy, rastry, modele, skany, punkty, projekt); postęp pobierania z GUGiK, WCS i ATOM: ilość danych, szybkość, czas, przerwanie; karty właściwości przypięte nad listą atrybutów | zrobione 28.12.2026 |
| 2. Powiązania w GML | odwołania między obiektami w obie strony, dane powiązanego obiektu rozwijane w atrybucie, przejście do obiektu i powrót | zrobione 28.12.2026; 155 990 obiektów: powiązania w 0,5 s |
| 3. GML do GeoPackage | każda klasa jako osobna warstwa, przycisk na wierzchu, także w przeglądarce | zrobione 28.12.2026; plik 206 MB zapisany w 2,3 s, liczba obiektów zgodna. Klasy bez geometrii są warstwami z pustą geometrią, a nie tabelami `attributes` |
| 4. Tabela jako formularz | lista według wybranej kolumny i duży formularz obiektu, jak w QGIS | zrobione 28.12.2026 |
| 5. Wypis z wyrysem | dla działki z EGiB: użytki, jednostka rejestrowa, podmioty, budynki i lokale, rysunek w skali; wydruk informacyjny, nie dokument urzędowy | zrobione 28.12.2026; sprawdzone na zmyślonym pliku i na działce z 22 lokalami |
| 6. Podkład BDOT10k z ortofotomapą | nowy podkład do wyboru: do skali 1:10 000 mapa BDOT10k, a po przybliżeniu (np. 1:5000) ortofotomapa standardowa; granica według skali pokazanej na dole okna. Podstawa już jest: `span` i `beyond` w `app/src/lib/pl/catalog.ts` przełączają BDOT10k na mapę podkładową po oddaleniu, trzeba dodać drugą granicę. Do sprawdzenia: opis źródła zgodny z widoczną mapą, wydruk, podkład bez sieci, PL-1992 i PL-2000 | zrobione 1.01.2027: podkład **BDOT10k, z bliska ortofotomapa** (`near` w `services.ts`), do 1:10 000 mapa, dalej ortofotomapa; obraz i opis źródła sprawdzone w PL-1992, obraz także w PL-2000 i na serwerach GUGiK |

**Naprawione po przeglądzie kodu (28.12.2026):**

- przerwanie zadania na komputerze zatrzymuje tylko to zadanie: wszystkie mają wspólną numerację (`app/src/lib/jobs.ts`);
- GML w Windows-1250 zapisuje się w swoim kodowaniu; wcześniej treść była w UTF-8, a deklaracja mówiła co innego. Gdy zmiany mają znak spoza tej strony kodowej, cały plik jest w UTF-8 razem z deklaracją;
- GeoParquet ma pełny opis każdego układu; wcześniej poza PL-2000 i PL-1992 był to sam identyfikator, który PROJ odrzuca;
- błąd w jednym z wątków przy porównaniu chmur punktów i przy zapisie skanu w układzie mapy przerywa zadanie, zamiast dać niepełny wynik;
- nieudane przywrócenie obiektu GML nie gubi go;
- `tools/anonimizuj_gml.py` nie pozwala nadpisać pliku źródłowego ani wyniku słownikiem zamian.

**Po weryfikacji na Windows (29.12.2026):** karta **Projekt** pokazuje, czy na komputerze jest GDAL (wersja, katalog, obsługa PostGIS), a gdy go nie ma, że wymaga osobnej instalacji i skąd go wziąć. To samo mówią przycisk **Geobaza** i okno PostGIS.

**Duże GML w przeglądarce (30.12.2026):** pliki 300 i 800 MB zamykały stronę z braku pamięci, a po odświeżeniu program wczytywał je od nowa i zamykał się w kółko.

| Pomiar | Wynik |
|---|---|
| Pamięć silnika na plik EGiB | 206 MB: 846 MB; 412 MB: 1691 MB, czyli ok. 4,1 raza tyle co plik; moduł WASM ma najwyżej 4 GB |
| Szczyt pamięci strony | 206 MB: 2,0 GB; 412 MB: 3,8 GB |
| Największy tekst w przeglądarce | ok. 512 mln znaków; dlatego jeden plik do 500 MB |

- Limit łączny dla wczytanych GML: 700 MB przy 8 GB pamięci i więcej, 350 MB przy 4 GB, 500 MB, gdy przeglądarka nie podaje pamięci, 250 MB na telefonie. Ponad limit program podaje powód i pliku nie wczytuje (`app/src/lib/loadguard.ts`).
- Warstwa, której wczytywanie zamknęło program, po powrocie zostaje na liście bez wczytywania. Działa to także w wersji na komputer.
- Sprawdzone na prawdziwej awarii strony przy pliku 206 MB oraz na 412 i 206 MB wczytanych razem.
- Sprawdzone przez autora 30.12.2026: poprawka działa. W wersji na Windows po wczytaniu warstwa ma 1056 MB, a cały program zajmuje 2360 MB pamięci.
- Możliwe później: oszczędniejsze drzewo XML albo osobny wątek na każdy duży plik, żeby podnieść limit. Rastry i chmury punktów nie mają jeszcze ochrony po awarii.

**Zawieszanie się mapy z małym rastrem (30.12.2026):** po oddaleniu do setek kilometrów strona stawała, bo OpenLayers przygotowywał kafle dla całego widoku zamiast dla zasięgu rastra. Wystarczyło `wrapX: false` w źródle rastra (`mapstack.ts`); test w `rastry.spec.ts`.

**GeoPackage i Shapefile (30.12.2026):** okno warstw GeoPackage ma **Zaznacz wszystkie**, a długie nazwy się w nim zawijają. Po wskazaniu samego `.shp` (albo `.tab`, `.mif`) w przeglądarce program pyta o folder i dobiera z niego resztę plików (`app/src/lib/sides.svelte.ts`). Wersja na komputer bierze je sama.

**Wolne przybliżanie z dużym Shapefile (30.12.2026):** zgłoszone przy 300 MB obrębów, odtworzone na sztucznym pliku (54 000 wieloboków po 350 wierzchołków).

| Pomiar przy widoku całej warstwy | Przed | Po |
|---|---|---|
| Wycinek z silnika na komputerze | 3,0 s, 113 MB | ok. 1 s, 18 MB (jeszcze bez usuwania punktów na prostej) |
| Pierwszy wycinek w przeglądarce | 5,3 s | 1,3 s |
| Zatrzymanie mapy na przygotowanie rysunku | 2,6 s | 0,1 s |

- Wycinek pomija wierzchołki gęstsze niż pół piksela i leżące prawie na prostej (`Geom::thinned`). Zachowane nie zmieniają położenia; edycja, pomiary i zapis biorą pełną geometrię.
- Wycinkami rysuje się też warstwa, która ma ponad 2 mln wierzchołków, choć mniej niż 50 000 obiektów (`WINDOWED_VERTICES`).
- Nowy wycinek jednej warstwy nie buduje już od nowa pozostałych na karcie graficznej ani nie pobiera od nowa tabeli.
- GML rysuje się nadal w całości. Jeśli przy bardzo dużych plikach okaże się za wolny, następny krok to te same wycinki dla GML.

**Pobieranie danych GUGiK i prawy panel (31.12.2026):**

- Limit 100 000 obiektów brał się stąd, że cały wynik leżał w pamięci. Na komputerze wynik GeoPackage zapisuje się teraz porcjami prosto do pliku (`gpkg_part`, `pikieta_data::gpkg::append`) i nie ma limitu; po anulowaniu albo błędzie pobrana część zostaje. Pozostałe wyniki i przeglądarka zachowują limit.
- Pobrane obiekty widać na mapie w trakcie. Obszar ponad 25 km² dzieli się na części, pobierane po 4 naraz, bo usługa oddaje najwyżej 1000 obiektów na stronę, a dalekie strony są coraz wolniejsze.
- Sprawdzone na żywej usłudze (76 km²): 11 224 działki w 6–10 s, tyle samo co przy pobieraniu strona po stronie, bez powtórzeń. Zapis porcjami na komputerze sprawdzają testy w Ruście i test z podstawionym Tauri; prawdziwy przebieg na Windows to punkt 4.17 weryfikacji.
- Gotowe paczki: **Cała Polska** przy działkach, budynkach i transakcjach, do tego BDOT10k, granice i adresy PRG. Na komputerze plik trafia prosto na dysk i wznawia się po zerwaniu (`app/src-tauri/src/download.rs`), a GeoPackage wczytuje się sam.
- Możliwe później: zamiana GeoParquet na GeoPackage częściami, żeby paczki krajowe otwierały się w Pikiecie.
- Prawy panel ma zmienną szerokość, od 1.01.2027 jedną dla listy poleceń i otwartego narzędzia (osobne szerokości poszerzały panel przy otwarciu narzędzia).

**Usługi WFS bez przeładowań, limity na komputerze, karta graficzna (31.12.2026):**

- Limit 50 000 obiektów w widoku był w programie, nie na serwerze. Serwer GUGiK oddaje najwyżej 1000 obiektów na odpowiedź, a program pyta stronami.
- Obszar dzieli się na pola (`areacells.ts`, `areawalk.ts`), pobierane po 4 naraz i zapamiętywane. Gęste pole dzieli się na cztery, więc komplet dają też serwery, które nie stronicują.
- Liczba z `hits`: dla widoku przy każdym pobieraniu (0,4 s w usłudze zbiorczej), dla całej usługi na życzenie (dla działek w Polsce 31 s: 39 160 151).
- Cała usługa: na mapę albo na komputerze do GeoPackage porcjami (`servicefile.ts`).
- OpenLayers budował bufory karty od nowa po każdym ruchu mapy; teraz tylko po zmianie obiektów albo dużej zmianie widoku.

| Pomiar (zintegrowana karta Intel UHD 630) | Wynik |
|---|---|
| 67 600 obiektów, serwer testowy | 3,7 s; bez karty graficznej 26,6 s |
| 250 000 obiektów, serwer testowy | 11,8 s; przesuwanie ok. 14 klatek/s; 852 MB pamięci |
| Działki z usługi zbiorczej GUGiK, 14 202 | 6,7 s; przesuwanie 60 klatek/s |

- Pozostałe limity na komputerze są wyższe (`limits.ts`): zaznaczanie 500 000, GeoJSON i inne wyniki GUGiK 400 000, edycja WFS 50 000, chmura w 3D i przekroju 6 mln punktów, arkusz 1 048 576 wierszy, wycinek wysokości 64 mln komórek. Nie zmierzono jeszcze działania przy samych granicach.
- Zostaje limit pamięci okna (4 GB): 600 000 obiektów usługi na mapie. Możliwe później: warstwy usług w silniku Rust z wycinkami, jak Shapefile, bez tej granicy.
- Karta graficzna: w przeglądarce pytanie przy pierwszym uruchomieniu, na Windows wybierana jest mocniejsza z dwóch kart (`tauri.windows.conf.json`).

**Pobieranie całej usługi WFS i opcje przy dodawaniu (31.12.2026):**

- Przyczyna zatrzymania („Cannot read properties of null”): polskie układy nie miały zasięgu, więc „cała usługa” pomijała podział na pola i wywracała się na pierwszej stronie. Zasięg jest teraz w `servicearea.ts`.
- Błąd jednego pola nie przerywa reszty: pole wraca do kolejki, a po kilku próbach jest odkładane. Brakujące obiekty (zły zasięg w opisie usługi) dobiera przejście przez wszystkie strony.
- Okno dodawania: zakres, stronicowanie i rozmiar strony, wersja WFS z GetCapabilities (domyślnie najnowsza).
- Zapis całej usługi także do FlatGeobuf i GeoParquet. Błąd programu nie odsyła już do debugera usług.

**Składowe WMS, style SLD, przeliczanie układu, EZiUDP (31.12.2026):**

- Nakładka WMS ma listę składowych (`WmsParts.svelte`, `wmsparts.ts`): widoczność, informacje o obiektach, styl. Zmiana wysyła nowe zapytanie bez budowania warstwy od nowa. Można też dodać każdą warstwę osobno albo rozdzielić nakładkę później.
- Własny styl idzie jako `SLD_BODY`. Sprawdzone na usłudze powiatu kolskiego (MapServer 7.2.2): styl jednej składowej nie zmienia pozostałych. Kolory początkowe z `GetStyles`; dla warstw z samymi opisami ten serwer zwraca pusty styl.
- Usługa bez CORS w innym układzie: na komputerze obraz pobiera aplikacja, a przelicza go mapa. GDAL nie jest potrzebny. Przeglądarka nie może tego zrobić bez zgody serwera.
- Zmiana nazwy każdej warstwy na liście; raster zachowuje rozszerzenie, bo mówi ono, jak czytać plik.
- EZiUDP w wąskim panelu: usługi pod wybranym zbiorem, rzadsze pola zwinięte pod „Więcej parametrów wyszukiwania”, także w szerokim oknie.
- Pobieranie danych GUGiK: domyślnie warstwa bez pliku, także na komputerze.
- Kolor przewodni Windows jako kolor programu, z kontrastem co najmniej 4,5:1 (`accent.svelte.ts`).

### Etap 39. Ćwiczenia z ArcGIS i znak programu (28.12.2026)

Ćwiczenia autora ze studiów (dane i wyniki z ArcGIS, poza repozytorium) przeliczone w Pikiecie.

| Sprawdzenie | Wynik |
|---|---|
| Część wspólna działek i konturów (7512 obiektów) | wcześniej błąd biblioteki; teraz 13 741 466 m², GEOS 13 741 473 m² (różnica to okruchy) |
| Prostokąt ograniczający, wskaźniki kształtu działek | 2064 prostokąty jak w ArcGIS |
| Ekspozycja dominująca działki | 2481 z 3280 w granicy 2° |
| Zalesienie działek z chmury LAS (3,7 mln punktów): dwa modele, różnica, próg, statystyki strefowe | cała droga w programie poniżej 10 s; porównanie niżej |

Mapa z ArcGIS dzieli powierzchnię zalesioną przez całą działkę, także tę część, która wystaje poza arkusz. Po takim samym dzieleniu 130 ze 146 działek jest w tej samej klasie (próg 4 m), a 16 różni się o jedną. Procent zalesienia działki odbiega od niezależnego rachunku z pliku LAS o 0,12 punktu procentowego (mediana).

**Dodane:** funkcje kątowe i `$azimuth` w wyrażeniach, azymut w narzędziu Prostokąt ograniczający, siatka trójkątów, potęga `^` w kalkulatorze rastrów.

**Naprawione:** część wspólna warstw o prawie równych granicach; LAS z układem „geograficznym” i współrzędnymi w metrach (tak zapisuje CloudCompare) jest traktowany jak plik bez układu; puste statystyki strefowe dają komunikat; dwa wyniki o tej samej nazwie dostają numer; komunikat o nieznanej literze w kalkulatorze jest po polsku.

**Znak programu:** tyczka z okrągłym lustrem w kolorach interfejsu, wybrana przez autora. Jeden rysunek (`app/src/lib/mark.ts`) daje favicon, ikonę strony na telefonie, ikony Windows, Linux i Androida oraz znak przy nazwie w programie: `node scripts/ikony.mjs`.

### Etap 41. Kontrola plików GML przed oddaniem (zrobiony 1.01.2027)

Nie wymaga schematów XSD ani modułu do kartowania, a jej reguły przejmie potem krok 8 etapu 40.

**Źródło:** cykl „GML dla geodetów – porady praktyczne” (Waldemar Izdebski, Geoforum.pl), odcinki [01](https://geoforum.pl/news/37585/), [04](https://geoforum.pl/news/37625/) i [05](https://geoforum.pl/news/37633/). To porady jednego autora: każdą regułę przed wdrożeniem trzeba sprawdzić w rozporządzeniu.

| Krok | Zakres | Gotowe, gdy | Rozmiar |
|---|---|---|---|
| 1. Łuki i okręgi | wykrywanie w EGiB, GESUT i BDOT500; zamiana na łamaną z ustawioną dokładnością, dla obiektu albo całego pliku. Dziś łuk zamienia się tylko przy zmianie geometrii obiektu | po zamianie plik nie ma łuków, odchyłka mieści się w zadanej, a nietknięte obiekty zostają bez zmian | M |
| 2. Rzędne bez obiektu, **tylko GESUT** | `GES_Rzedna`, na którą nie wskazuje żaden obiekt (`rzednaObiektu`): przejście do rzędnej i powiązanie z obiektem. Odwołanie z opisu na mapie (`obiektPrzedstawiany`) nie jest takim powiązaniem | wynik zgodny z liczbami poniżej, a rzędne BDOT500 nie są zgłaszane | M |
| 3. Pole powierzchni zabudowy | `powZabudowy` w `EGB_Budynek` porównane z polem konturu, z propozycją wartości; ostrzeżenie, nie błąd, bo filary i nawisy ocenia geodeta | różnica pokazana przy budynku, a wartość zmienia tylko użytkownik | S |

**Rzędne terenu w BDOT500 (`OT_Rzedna`) nie podlegają kontroli z kroku 2.** Opisują wysokość gruntu i mogą istnieć samodzielnie, w miejscu, gdzie nie ma żadnego obiektu.

Stan w posiadanych plikach (29.12.2026), do sprawdzenia wyników:

| Sprawdzenie | Wynik |
|---|---|
| Łuki | plik 182 MB: 186 łuków (`ArcString`) i 1595 okręgów (`CircleByCenterPoint`); trzy małe pliki: 11, 3 i 3 łuki |
| `GES_Rzedna` bez obiektu | 4 z 28 492 i 114 z 8376 |
| Pole zabudowy inne niż kontur o ponad 1 m² i 2% | 507 z 3340 budynków |

Wyniki warto porównać z walidatorem GUGiK (wtyczka QGIS), który według odcinka 01 zgłasza łuki.

**Wynik (1.01.2027).** Karta **Kontrola** warstwy GML, przycisk **Sprawdź plik**; liczy rdzeń (`pikieta-gml/src/control.rs`, polecenie `control`), a poprawki są operacjami na obiekcie z cofaniem i odtworzeniem po wczytaniu.

- Liczby zgadzają się z tabelą powyżej. Dodatkowo 216 budynków z 3556 ma puste `powZabudowy`; też są zgłaszane.
- Plik 182 MB: kontrola 0,7 s, zamiana 1781 łuków 0,05 s, a cofnięcie daje plik identyczny znak w znak.
- Przepisy: schematy z rozporządzeń używają ogólnych typów geometrii GML i nie zabraniają łuków, a `rzednaObiektu` jest nieobowiązkowa (od 0 do wielu). Dlatego to ostrzeżenia, a nie błędy. Wersje archiwalne obiektów są pomijane przy rzędnych i polach.
- Porównanie z walidatorem GUGiK zostało dla człowieka (WERYFIKACJA 4.25).

### Etap 42. Funkcje z porównania z RustGIS (zaplanowany 1.01.2027)

Źródło: opis i dokumentacja [RustGIS](https://github.com/opengeos/RustGIS) 0.14 porównane z kodem Pikiety; programu nie uruchamiano. Bierzemy pomysły, nie kod.

| Krok | Zakres | Gotowe, gdy | Rozmiar |
|---|---|---|---|
| 1. Projekty QGIS ✔ 1.01.2027 | otwieranie `.qgz` i `.qgs`: warstwy z plików i usług, kolejność, grupy, widoczność, układ, zasięg, style, które czyta już import QML; lista tego, czego nie przeniesiono. Bez zapisu do QGIS | projekt z warstwami GeoPackage, Shapefile, WMS i WFS wygląda podobnie, a różnice są wypisane | L |
| 2. Zdjęcia z GPS ✔ 1.01.2027 | JPEG z położeniem w EXIF jako warstwa punktów: miniatura, data, kierunek, wysokość; podgląd zdjęcia z obiektu | zdjęcia z telefonu i drona trafiają w miejsca zgodne z EXIF | M |
| 3. Formularz w terenie ✔ 1.01.2027 | punkt, linia i wielobok zbierane pozycją albo krzyżem na środku mapy do wybranej warstwy, z jej formularzem i zasadami pól, ze zdjęciem przy obiekcie | na telefonie powstaje obiekt każdego rodzaju z atrybutami i zdjęciem, także bez sieci | L |
| 4. Paczka terenowa ✔ 1.01.2027 | jeden plik z projektem, danymi, mapą offline i zdjęciami; powrót na komputer: lista zmian, ostrzeżenie, gdy zmieniono to samo z obu stron, zastosowanie wybranych | zmiany z telefonu wracają do projektu bez gubienia i nadpisywania pracy z komputera | L |
| 5. Adresy z tabeli ✔ 1.01.2027 | wykaz adresów (CSV, XLSX) na punkty przez usługę GUGiK: wybór kolumn, postęp, przerwanie, lista nieznalezionych i niejednoznacznych do poprawy | wykaz 100 adresów daje punkty i listę reszty | M |
| 6. Mapa jako plik HTML ✔ 1.01.2027 | widoczne warstwy, style, legenda i okno z atrybutami w jednym pliku, otwieranym bez programu i serwera; wybór pól, które wolno pokazać; ostrzeżenie o danych osobowych | plik otwiera się w przeglądarce na komputerze i telefonie | M |
| 7. Wykresy na obiektach ✔ 1.01.2027 | koło albo słupki z kilku pól liczbowych, wielkość stała albo według sumy, legenda; mapa i wydruk | wykres zgadza się z tabelą, także na wydruku | M |

Kolejność: 1, 2, 5, 7, 6, 3, 4 (krok 4 korzysta z 3).

Krok 1 zrobiony: `qgisproject.ts` (odczyt), `qgisload.svelte.ts` (wczytanie), `QgisDialog.svelte`. Sprawdzony na projekcie zapisanym przez QGIS 4.4 i na prawdziwym projekcie z 43 tys. budynków, obok obrazu z samego QGIS. Przy okazji naprawiony FlatGeobuf z typami MultiSurface i CurvePolygon (tak GDAL zapisuje warstwy z GML): wczytywał się bez geometrii.

Krok 4 zrobiony: `src/lib/fieldpack/` (`zip.ts`, `merge.ts` – porównanie trzech stanów bez stanu programu, `pack.svelte.ts` – pakowanie, otwarcie i odesłanie, `review.svelte.ts` – lista zmian). Plik `.pikteren` to ZIP; z telefonu wraca oryginał warstw i dziennik zmian. Pola zmienione tylko po jednej stronie schodzą się same, konflikt zostaje odznaczony. Nowych obiektów GML paczka jeszcze nie przenosi (wymaga etapu 40).

### Etap 40. Moduł GML 2021: kartowanie EGiB, GESUT i BDOT500 (zaplanowany 28.12.2026, przed wydaniem od 1.01.2027)

Zaczyna się po etapach 41, 37 i 42. Kroki 4 i 6 wymagają materiałów od autora (lista „Do ustalenia przed startem”).

**Cel:** kto potrzebuje, włącza moduł i tworzy nowe obiekty EGiB, GESUT i BDOT500 zgodnie ze standardem z 2021 r., ze znakami z rozporządzenia, a potem zapisuje GML ze zmianami, także z usunięciami. Kto go nie włączy, nie widzi żadnej różnicy.

**Podstawa** (stan sprawdzony 28.12.2026 w [API Sejmu](https://api.sejm.gov.pl/eli.html); wszystkie trzy obowiązują):

| Baza | Rozporządzenie | Późniejsze zmiany |
|---|---|---|
| BDOT500 i mapa zasadnicza | [Dz.U. 2021 poz. 1385](https://dziennikustaw.gov.pl/DU/2021/1385) | brak |
| GESUT | [Dz.U. 2021 poz. 1374](https://dziennikustaw.gov.pl/DU/2021/1374) | brak |
| EGiB | [Dz.U. 2021 poz. 1390](https://dziennikustaw.gov.pl/DU/2021/1390), tekst jednolity [2024 poz. 219](https://dziennikustaw.gov.pl/DU/2024/219) | 2021 poz. 1781, 2023 poz. 745, 2024 poz. 1954, [2026 poz. 1094](https://dziennikustaw.gov.pl/DU/2026/1094) (ostatnia dotyczy rejestru cen nieruchomości) |

**Co już jest:** odczyt i zapis GML bez zmiany nietkniętych obiektów, edycja atrybutów i geometrii, kopiowanie i usuwanie obiektów, powiązania między obiektami, wykaz zmian działek, kolory i linie z załącznika nr 4 do rozporządzenia o BDOT500.

**Czego brakuje:** tworzenia obiektu od zera, formularzy ze słownikami, kontroli według schematu, identyfikatorów i wersji obiektów, pliku z samymi zmianami oraz pełnych znaków (skarpy, szrafy i symbole punktowe są dziś uproszczone).

| Krok | Zakres | Gotowe, gdy | Rozmiar |
|---|---|---|---|
| 1. Moduł do włączenia ✔ 1.01.2027 | przełącznik **GML 2021** przy przełączniku **Polska**, domyślnie wyłączony; kod i dane modułu wczytują się dopiero po włączeniu | wyłączony nie zmienia ani wyglądu, ani rozmiaru startowego programu | S |
| 2. Opis standardu ✔ 1.01.2027 | klasy, atrybuty, słowniki, krotności i relacje trzech baz odczytane ze schematów i rozporządzeń do jednego pliku danych, z numerem wersji standardu | opis obejmuje każdą klasę i atrybut z rozporządzeń, a wszystkie posiadane pliki przechodzą kontrolę albo różnica jest wyjaśniona | L |
| 3. Kartowanie ✔ 2.01.2027 | wybór bazy, klasy i rodzaju (z wyszukiwarką kodu), rysowanie znanymi narzędziami albo z punktów pomiaru i ich kodów; formularz z polami obowiązkowymi i słownikami | nowy obiekt każdej klasy zapisuje się i przechodzi kontrolę | L |
| 4. Identyfikatory i wersje ✔ 2.01.2027 | `idIIP`, daty utworzenia i wersji, zamknięcie starej wersji przy zmianie, dane operatu ustawiane raz dla całej pracy | zmieniony obiekt ma historię zgodną z rozporządzeniem | M |
| 5. Relacje i topologia ✔ 2.01.2027 | działka z punktami granicznymi, przewód z urządzeniami, budynek z blokami; wspólne wierzchołki; ostrzeżenie przy usuwaniu obiektu, do którego coś się odwołuje | plik nie zawiera pustych odwołań ani szczelin między działkami | L |
| 6. Plik ze zmianami ✔ 2.01.2027 (do sprawdzenia w EWMAPA i C-GEO) | nowy GML oraz plik z samymi zmianami: obiekty dodane, zmienione i usunięte; przed zapisem lista zmian do sprawdzenia i cofnięcia | EWMAPA i C-GEO przyjmują plik (sprawdza autor) | L |
| 7. Znaki umowne ✔ 2.01.2027 (wydruk do porównania przez autora) | pełne znaki z załącznika nr 4 dla 1:500, 1:1000, 1:2000 i 1:5000: symbole, skarpy, szrafy, opisy i ich przesuwanie (`PrezentacjaGraficzna`); te same na mapie i w wydruku | wydruk każdego znaku zgadza się z rysunkiem w rozporządzeniu | L |
| 8. Kontrola przed oddaniem | raport błędów z przejściem do obiektu: schemat, słowniki, geometria, relacje, dokładności | wykrywa wszystkie celowo wprowadzone błędy z plików testowych | M |

Kroki 1 i 2 zrobione: `app/scripts/gml2021.py` przepisuje schematy GUGiK z `isap/` (BDOT500 1.3 i GESUT 1.3 z 4.03.2022, EGiB 1.11 z 10.03.2025) do `app/src/lib/gml2021/standard.json`; kontrolę liczy `crates/pikieta-gml/src/schema.rs`. Sprawdzone na sześciu prawdziwych plikach: dwa duże pliki GESUT (260 tys. obiektów) mają tylko puste pola nieobowiązkowe, trzy małe BDOT500 puste pole i dwa odwołania poza plik. Plik EGiB powstał w starszej wersji schematu: podmiot wpisany w element klasy nadrzędnej, osobne klasy adresów i brak pól dodanych później, a część pól jest pusta po usunięciu danych osobowych. Zgodność opisu z treścią samych rozporządzeń (a nie tylko schematów) nie była porównywana.

Krok 3 zrobiony: `src/lib/gml2021/build.ts` (rodzaje, kody znaków i XML, bez stanu programu), `make.svelte.ts`, karta **Kartowanie** (`MakePanel.svelte`) i formularz obiektu (`StandardFields.svelte`); wstawianie i zamianę pól robi `crates/pikieta-gml/src/make.rs`, z przedrostkami dopasowanymi do pliku. Test tworzy obiekt każdej klasy i rodzaju trzech baz i przepuszcza go przez kontrolę. Opisy na mapie (`PrezentacjaGraficzna`) są w kroku 7, a powiązanie nowej rzędnej GESUT z obiektem w kroku 5. Przyjęcie pliku przez program ośrodka nie było sprawdzane (WERYFIKACJA 4.34).

Kroki 4 i 6 zrobione razem: `crates/pikieta-gml/src/history.rs` pamięta obiekt sprzed pierwszej zmiany, a wersje i daty nadaje dopiero zapis (**Cały plik z historią**, **Same zmiany**), więc cofanie działa jak dotąd. Zależności dat według ograniczeń klasy `EGB_ObiektOgolny` (Dz.U. 2024 poz. 219, s. 41–42); rozporządzenia o GESUT i BDOT500 ich nie opisują. Obecna wersja zachowuje `gml:id`, żeby odwołania innych obiektów działały, a poprzednia dostaje przyrostek `_do_<chwila>`. Podział obiektu jest w kroku 5. Przyjęcie przez EWMAPA i C-GEO sprawdza autor (WERYFIKACJA 4.35).

Krok 5: cięcie liczy `gml2021/cutgeom.ts`, przepinanie odwołań `gml2021/relations.svelte.ts`, zapytania o relacje `crates/pikieta-gml/src/relate.rs`. Wspólne wierzchołki działały już wcześniej; podział korzysta z tego samego mechanizmu. Nowy obiekt dostaje przy zapisie z historią początek równy chwili zmiany, więc część podzielonego zaczyna się dokładnie wtedy, gdy kończy się pierwotny.

Krok 7: jeden moduł `gml2021/signs.ts` zamienia obiekt na kreski, wypełnienia i teksty w jednostkach terenu, a `gml2021/signmap.ts` maluje je na mapie i na wydruku, więc oba mają ten sam rysunek. Atrybuty, polilinie kierunkowe i opisy z pliku daje `crates/pikieta-gml/src/signs.rs`, a opisy zapisuje `gml2021/labels.ts`. Arkusz wszystkich rodzajów (394 rysunki) sprawdzony na ekranie według tabel i rysunków z rozporządzenia. Odstęp kwadratów kolei linowej (OTKL) jest wzięty z rysunku (20 mm), bo tabela podaje 2 mm. Mapa HTML i legenda mają nadal znaki uproszczone.

**Zasady pracy na obiektach** (ten sam cykl, dopisane 29.12.2026; do potwierdzenia w rozporządzeniach):

| Operacja | Zasada | Krok |
|---|---|---|
| Podział obiektu ([02](https://geoforum.pl/news/37591/)) | obiekt pierwotny dostaje `koniecWersjaObiekt` i `koniecObiekt`; każda część nowy identyfikator, `startObiekt` równy chwili zakończenia pierwotnego, skopiowane atrybuty i numer bieżącego operatu; odwołania do pierwotnego przepięte na właściwe części | 4 i 5 |
| Usunięcie ([03](https://geoforum.pl/news/37617/)) | obiekt, którego nie ma w terenie, usuwa się w pliku z ośrodka jako informację dla ośrodka: pozycja na liście zmian z powodem; w pliku zostaje z datą końca | 4 i 6 |
| Rzędne ([04](https://geoforum.pl/news/37625/)) | rzędna GESUT powstaje zawsze przy obiekcie; rzędna terenu BDOT500 może być samodzielna | 3 i 5 |
| Projektowany po wybudowaniu ([08](https://geoforum.pl/news/37659/)) | ten sam identyfikator, nowa wersja, geometria i atrybuty z inwentaryzacji, status „istniejący”; ostrzeżenie, gdy zmienia się sam status. Budowa etapami wymaga decyzji użytkownika, bo nie jest zamianą jeden do jednego | 4 |
| Korekta przyjętej pracy ([06](https://geoforum.pl/news/37637/)) | przyjętego operatu się nie poprawia: korekta to nowa praca z nowym numerem operatu | 4 i 8 |
| Mapa porównania z terenem ([07](https://geoforum.pl/news/37655/)) | wydruk z listy zmian: na czerwono elementy do usunięcia i do pomiaru; obowiązkowa przy mapie do celów projektowych | 6 i 7 |

Podział, usunięcie i inwentaryzacja obiektu projektowanego to osobne narzędzia: zwykłe kopiowanie i usuwanie nie zachowuje historii.

Kolejność baz: BDOT500 i GESUT (prostsze, bez części opisowej), potem EGiB. Zmiany podmiotów i udziałów w EGiB zostają poza pierwszą wersją modułu.

**Do ustalenia przed startem:**

- ~~jaki plik ze zmianami przyjmują ośrodki~~: **ustalone 2.01.2027**, prawdziwego pliku nie ma, więc podstawą są schematy GUGiK, a wynik autor sprawdza w EWMAPA i C-GEO;
- ~~jak zapisać usunięcie obiektu~~: **ustalone 2.01.2027**, ośrodek przyjmuje usunięcie z datą końca, więc obiekt zostaje w pliku z `koniecWersjaObiekt` i `koniecObiekt`;
- ~~z którym programem autor może sprawdzić wczytanie~~: **ustalone 2.01.2027**, EWMAPA i C-GEO;
- czy i kiedy standard się zmieni: przed startem sprawdzić stan prawny od nowa. Sprawdzone 2.01.2027 w API Sejmu: bez zmian od 28.12.2026.
