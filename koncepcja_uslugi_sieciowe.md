# Funkcje wtyczek QGIS w Pikiecie — koncepcja

Wersja robocza z 07.12.2026, przed przeglądem. Źródło: kod wtyczek autora zainstalowanych w QGIS (Power EZiUDP 2.0.0, Power Pin PL 1.1, Pobierz dane GUGiK 1.2.9, Power OGC 1.0.0) oraz sprawdzenie nagłówków CORS usług GUGiK.

## Cel

Pikieta ma robić to, do czego dziś trzeba otwierać QGIS z czterema wtyczkami:

- **Power OGC:** wklejasz adres, program rozpoznaje usługę i dodaje warstwy;
- **Power EZiUDP:** wyszukujesz usługi WMS i WFS powiatów i gmin w ewidencji zbiorów i usług danych przestrzennych (EZiUDP), także klikając w mapę;
- **Pobierz dane GUGiK:** pobierasz działki, budynki, adresy, granice i skorowidze z usług zbiorczych GUGiK dla jednostki, listy działek albo zasięgu;
- **Power Pin:** wskazujesz miejsce na mapie i otwierasz je w Geoportalu, Google Maps, StreetView, e-mapie, C-Geo i innych portalach.

Do tego nowa funkcja, której nie ma w żadnej wtyczce: **debuger usług sieciowych**, czyli podgląd każdego zapytania do podłączonych usług (adres, odpowiedź, czas, błąd i jego przyczyna).

## Co Pikieta już ma

| Funkcja wtyczki | W Pikiecie | Brakuje |
|---|---|---|
| Power OGC: WMS, WMTS, WFS, OGC API Features, XYZ | okno „Dodaj warstwę”, karta „Usługa z adresu” (`ogc.ts`, `LayerCatalog.svelte`) | tryb Auto (równoległe sondowanie), WCS, OGC API Tiles i Maps, kafle wektorowe, ATOM, CSW, PostgreSQL |
| Power OGC: informacja o obiekcie | GetFeatureInfo dla WMS, obiekty WFS i OGC API (`identify.ts`) | WMTS i OGC API Tiles (już w PLAN.md) |
| Pobierz dane GUGiK | KIEG i inne usługi jako obraz WMS | pobieranie obiektów jako danych |
| Power EZiUDP | stały katalog kilkunastu usług krajowych (`services.ts`) | usługi powiatów i gmin z EZiUDP |
| Power Pin | nic | całość |
| Debuger | pomiary w konsoli (`pikieta.debug`) | całość |

## Główne ograniczenie: CORS

Wersja przeglądarkowa nie ma serwera („dane zostają u użytkownika”, PLAN.md), więc przeglądarka może czytać tylko odpowiedzi z nagłówkiem `Access-Control-Allow-Origin`. Sprawdzone 07.12.2026 (GET z nagłówkiem `Origin`):

| Usługa | CORS |
|---|---|
| EZiUDP `integracja.gugik.gov.pl/eziudp/index.php` (strona HTML) | brak |
| EGiB, usługa zbiorcza WFS `PZGIK/EGIB/WFS/UslugaZbiorcza` | brak |
| PRG, granice WFS `PZGIK/PRG/WFS/AdministrativeBoundaries` | brak |
| BDOT10k WFS `PZGIK/BDOT/WFS/PobieranieBDOT10k` | brak |
| skorowidze ortofotomapy WFS `PZGIK/ORTO/WFS/Skorowidze` | brak |
| RCN WFS `wss/service/rcn` | jest |
| adresy KIN `wss/ext/KrajowaIntegracjaNumeracjiAdresowej` | jest |
| walidator usług `walidator.gugik.gov.pl/service` | brak |

Wniosek: **pobieranie danych GUGiK i EZiUDP działa tylko w aplikacji desktopowej** (i na Androidzie), gdzie zapytanie wysyła Rust, a nie przeglądarka. W przeglądarce te funkcje są widoczne, ale wyłączone z objaśnieniem „wymaga aplikacji na komputer”, tak jak dziś usługi bez CORS w panelu nakładek. Pośrednik (proxy) na serwerze jest poza zakresem, bo łamie zasadę braku serwera.

Rozważany wyjątek (odrzucony, patrz Decyzje): katalog EZiUDP budowany raz w tygodniu przez GitHub Actions i publikowany na GitHub Pages.

## Fundament: wspólna warstwa sieciowa

Dziś zapytania wysyłają cztery pliki (`ogc.ts`, `maplayers.ts`, `vectorlayers.ts`, `identify.ts`), każdy przez własne `fetch`. Obie nowe potrzeby, czyli obejście CORS w desktopie i debuger, wymagają jednego miejsca, przez które przechodzi każde zapytanie:

- `net.ts`: `request(url, { kind, service, signal, body })` zwraca odpowiedź i zapisuje wpis w dzienniku;
- w Tauri zapytania tekstowe (capabilities, GetFeature, GetFeatureInfo, EZiUDP) idą przez `tauri-plugin-http` (Rust, bez CORS) z listą dozwolonych domen w `capabilities/`;
- obrazy WMS i kafle ładuje OpenLayers przez `<img>`; do dziennika trafiają z jego zdarzeń (`imageloadstart/end/error`, `tileloadstart/end/error`), bez zmiany sposobu ładowania;
- w desktopie obrazy usług bez CORS da się wtedy przeliczać do układu projektu (dziś niemożliwe), przez własny `imageLoadFunction` pobierający bajty natywnie. To osobna decyzja, bo zmienia drogę każdego obrazu.

## Moduły

### 1. Debuger usług sieciowych

Panel „Debuger usług” (karta „Usługi sieciowe” na wstążce i skrót z panelu warstw przy nakładce z błędem):

- lista zapytań od najnowszego: czas, usługa (nazwa warstwy), rodzaj (GetCapabilities, GetMap, kafel, GetFeature, GetFeatureInfo, EZiUDP), stan HTTP, czas odpowiedzi, rozmiar, typ treści;
- filtr po usłudze, rodzaju i „tylko błędy”; zbijanie powtórzeń kafli w jeden wiersz z licznikiem;
- szczegóły zapytania: pełny adres z rozbiciem parametrów (LAYERS, CRS, BBOX, STYLES, FORMAT), nagłówki odpowiedzi, treść (XML z wcięciami, JSON, podgląd obrazu);
- **diagnoza błędu słowami**: `ServiceException`/`ExceptionReport` z treści odpowiedzi (np. „nieznana warstwa”, „układ nieobsługiwany”), obraz-błąd zwrócony jako PNG z tekstem, brak CORS, przekroczony czas, odpowiedź HTML zamiast XML, odwrócona kolejność osi w WMS 1.3.0, BBOX poza zasięgiem warstwy z capabilities;
- akcje: kopiuj adres, otwórz w przeglądarce, powtórz zapytanie, zapisz dziennik do pliku (JSON) do zgłoszenia błędu;
- dziennik w pamięci, ostatnie 500 wpisów, nie trafia do projektu; parametry wyglądające na klucze (`apikey`, `token`, `key`) maskowane w widoku i w eksporcie.

### 2. Power Pin: „Pokaż w portalu”

- narzędzie na mapie: kliknięcie otwiera miejsce w wybranym portalu; przeciągnięcie wyznacza kierunek dla StreetView i podobnych (`requires_angle`);
- lista 18 portali z `portals.json` wtyczki (szablony `{x}`, `{y}`, `{xmin}`…`{ymax}`, `{zoom}`, `{scale}`, `{angle}` w EPSG:4326 albo 2180); przeliczenie z układu projektu robi już `pikieta-crs`;
- także z menu kontekstowego punktu w tabeli i z wyniku obliczenia;
- ostatnio używany portal na wierzchu, „Kopiuj link” obok „Otwórz”;
- w Tauri otwieranie przez `tauri-plugin-opener`, w przeglądarce nowa karta.

To najmniejszy moduł i nie zależy od CORS.

### 3. Pobierz dane GUGiK

Okno „Pobierz dane” (karta „Usługi sieciowe”), w desktopie:

- **co:** działki i budynki EGiB (usługa zbiorcza), działki, budynki i lokale RCN, adresy, ulice i place, granice PRG (A00–A06 i pozostałe), nazwy PRNG, BDOT10k, skorowidze (ortofotomapa, prawdziwa ortofotomapa, NMT, NMPT, LIDAR, zdjęcia lotnicze) z wyborem roku;
- **gdzie:** jednostka (województwo → powiat → gmina → obręb albo kod TERYT), lista identyfikatorów działek (wklejenie albo plik TXT), zasięg widoku, prostokąt narysowany na mapie, obiekt z warstwy GML;
- **wynik:** odpowiedź WFS to GML 3.2, zapisywana do pliku `.gml` na dysku i wczytywana do istniejącego silnika `pikieta-gml` jako warstwa GML: styl EGiB, tabela atrybutów, walidacja, eksport bez strat. Punkty graniczne działek można przenieść do punktów projektu (funkcja już jest);
- stronicowanie i dzielenie dużych zasięgów na części jak we wtyczce (`download_task.py`), pasek postępu, anulowanie;
- „tylko geometria (szybciej)” jak we wtyczce;
- gotowe paczki z `opendata.geoportal.gov.pl` (GeoParquet, GPKG): tylko pobranie pliku na dysk, bez wczytywania (Pikieta nie czyta tych formatów).

### 4. Power EZiUDP

Okno „Usługi powiatów i gmin” (karta „Usługi sieciowe”):

- wyszukiwanie po TERYT, rodzaju jednostki, organie, nazwie zbioru i adresie; TERYT także kliknięciem na mapie;
- jednostka z punktu: granice gmin, powiatów i województw z plików wtyczki (razem 4,3 MB GeoJSON) są za duże do paczki startowej; zamiast tego zapytanie do PRG WFS o obiekt w punkcie (desktop) (tylko desktop);
- wyniki: nazwa, organ, rodzaj, TERYT, przyciski „Dodaj WMS”, „Dodaj WFS” (otwierają okno „Usługa z adresu” z adresem), „Sprawdź w walidatorze GUGiK”, „Karta w EZiUDP”;
- katalog offline: cała lista zapisana w IndexedDB z datą aktualizacji; bez sieci szukanie w kopii;
- tylko w desktopie (patrz CORS).

### 5. Power OGC: rozszerzenie „Usługi z adresu”

- tryb Auto: jedno pole, równoległe sondowanie WMS, WMTS, WFS, OGC API, ATOM i CSW, usługi bez odpowiedzi zebrane w jedną pigułkę „Niedostępne” (ze wskazaniem do debugera);
- nowe rodzaje według wartości dla geodety: ATOM (lista plików, GML wczytywany jako warstwa), OGC API Tiles i Maps, kafle wektorowe (OpenLayers je obsługuje), CSW (wyszukiwanie w katalogu, wynik otwiera się w tym samym oknie), WCS (tylko pobranie pliku);
- poza zakresem: PostgreSQL (w przeglądarce niemożliwe, w desktopie wymaga sterownika i przechowywania haseł).

## Proponowana kolejność

1. Warstwa sieciowa `net.ts` i debuger (moduł 1): fundament dla pozostałych, a od razu pomaga przy istniejących nakładkach.
2. Power Pin (moduł 2): mały, niezależny, szybki efekt.
3. Pobierz dane GUGiK (moduł 3): największa wartość dla geodety; wymaga `tauri-plugin-http` z kroku 1.
4. Power EZiUDP (moduł 4).
5. Rozszerzenia Power OGC (moduł 5), po kolei: Auto, ATOM, CSW, reszta.

Każdy krok kończy się wpisem w PLAN.md i commitem, jak dotąd.

## Decyzje autora (07.12.2026)

- **CORS:** funkcje wymagające usług bez CORS (pobieranie danych GUGiK, EZiUDP, walidator) działają tylko w aplikacji desktopowej i na Androidzie; w przeglądarce są wyłączone z objaśnieniem. Bez katalogu EZiUDP na GitHub Pages i bez serwera pośredniczącego.
- **Kolejność:** zaczynamy od warstwy sieciowej i debugera (moduł 1).
- **Interfejs:** nowa karta wstążki „Usługi sieciowe”.
- **Pobrane dane GUGiK:** zapis do pliku `.gml` na dysku i wczytanie jak zwykłej warstwy GML.

Otwarte: obrazy WMS w desktopie natywnie (przeliczanie usług bez CORS), licencja kodu z repozytorium „Pobierz dane GUGiK”.

## Stan wdrożenia (08.12.2026)

- Moduł 1, debuger i warstwa sieciowa: zrobione.
- Moduł 2, „Pokaż w portalu”: zrobione.
- Moduł 3, „Pobierz dane GUGiK”: EGiB, RCN, PRG, PRNG, skorowidze (z rokiem i listą plików), prostokąt na mapie i „tylko geometria” zrobione. Adresy KIN i BDOT10k pominięte: serwer KIN ma wyłączone WFS, a usługa BDOT10k zwraca pustą warstwę (we wtyczce też wyłączona). Gotowe paczki GPKG i GeoParquet jako odnośniki do pobrania, obszar z zaznaczonych obiektów GML.
- Moduł 4, EZiUDP: zrobione.
- Moduł 5, Power OGC: Auto, ATOM, CSW, WCS (pobranie wycinka do pliku), kafle wektorowe (szablon, TileJSON), OGC API Tiles i OGC API Maps zrobione; bez PostgreSQL (poza zakresem).

Szczegóły i wyniki sprawdzeń w PLAN.md, rzeczy do sprawdzenia przez autora w WERYFIKACJA.md. Żaden moduł nie był jeszcze sprawdzony w oknie aplikacji desktopowej.
