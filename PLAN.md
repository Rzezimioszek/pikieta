# Plan projektu Pikieta

> **Przebudowa w toku:** kierunek „uniwersalny GIS”, architekturę i etapy opisuje [PLAN_PRZEBUDOWY.md](PLAN_PRZEBUDOWY.md) (zaakceptowany 22.12.2026). Sekcje „Decyzje”, „Architektura” i „Etapy” poniżej są historyczne.

Kalkulator geodezyjny z mapą w Ruście: połączenie zadań obliczeniowych w stylu WinKalk i C-Geo z lekką przeglądarką mapową. Wczytuje i eksportuje GML. Działa na Windows, Linux, Androidzie i w przeglądarce. Open source.

## Decyzje

| Temat | Decyzja |
|---|---|
| Nazwa | Pikieta (pierwotnie „GeoRust", odrzucone przez kolizję z organizacją github.com/georust) |
| Licencja rdzenia (`crates/`) | MIT OR Apache-2.0 |
| Licencja aplikacji (`app/`) | GPL-3.0-or-later |
| Frontend | TypeScript + Svelte + OpenLayers |
| Powłoka natywna | Tauri 2 (desktop i Android) |
| „Przez sieć" | wersja przeglądarkowa bez serwera; dane zostają u użytkownika |
| Pierwszy profil GML | EGiB |

## Architektura

Cała logika jest w czystym Ruście bez zależności od C, więc ten sam kod kompiluje się natywnie i do `wasm32`. Interfejs jest jedną aplikacją webową, która woła rdzeń przez WebAssembly na każdej platformie. Tauri tylko ją opakowuje i daje dostęp do plików oraz (później) GNSS.

Crate'y rdzenia:

- `pikieta-core`: typy punktów, kąty w gradach i stopniach, reguły zaokrągleń, tolerancje.
- `pikieta-crs`: PL-2000 (EPSG:2176–2179), PL-1992, PL-UTM, ETRF2000 na własnej implementacji Gaussa-Krügera. Układ 1965 i wysokości (Kronsztad86 ↔ EVRF2007, geoida) później, bo wymagają siatek.
- `pikieta-calc`: azymut i długość, biegunowe, domiary, rzutowanie na prostą, wcięcia i przecięcia, pole ze współrzędnych z poprawką odwzorowawczą, transformacja Helmerta i afiniczna, ciągi poligonowe, niwelacja, tachimetria, tyczenie, podział działek; później wyrównanie metodą najmniejszych kwadratów, NMT i trasy (pełna lista w „Obliczenia do uzupełnienia”).
- `pikieta-gml`: odczyt i zapis na `quick-xml`.
- `pikieta-io` (do dodania): TXT/CSV, DXF, GeoJSON; później formaty instrumentów.
- `pikieta-project` (do dodania): model projektu, warstwy, undo/redo, indeks przestrzenny, wersjonowany plik projektu.
- `pikieta-report` (do dodania): raporty obliczeń do operatu (HTML/PDF).
- `pikieta-wasm`: cienkie wiązania dla frontendu.

## Zakres GML

Pełny GML jest nierealny, więc obsługa idzie profilami:

1. Geometria GML 3.2: punkty, linie, poligony, łuki, multi-geometrie, `srsName`.
2. EGiB: działki, punkty graniczne, budynki, kontury, z powiązaniami `xlink:href`.
3. GESUT i BDOT500.

Nieznane atrybuty muszą przetrwać cykl import → eksport bez strat. Walidacja jest własna, regułowa.

## Etapy

Rozmiary to zgrubny szacunek dla jednej osoby na pełny etat.

| # | Etap | Kryterium ukończenia | Rozmiar |
|---|---|---|---|
| 0 | Fundament i prototypy ryzyka | CI buduje 4 cele; na każdym działa mapa z ortofotomapą w PL-2000 i pole liczbowe | 2–3 tyg. |
| 1 | `pikieta-crs` + podstawowe `pikieta-calc` + CLI | wyniki zgodne co do mm z punktami kontrolnymi GUGiK/PROJ oraz z C-Geo/WinKalk | 4–6 tyg. |
| 2 | MVP desktop + web | tabela punktów, import/eksport TXT, punkty na mapie, 5–6 zadań z raportem | 6–8 tyg. |
| 3 | GML | plik EGiB wczytany na mapę i wyeksportowany bez strat | 6–8 tyg. |
| 4a | Obliczenia terenowe + DXF | ciągi, tachimetria, tyczenie, wcięcia, transformacje płaskie, podziały, wyrównanie pól, rysowanie ze snappingiem | 8+ tyg. |
| 4b | Wysokości, wyrównanie, instrumenty | niwelacja, transformacje wysokości i 3D, wyrównanie MNK, dzienniki pomiarów | 8+ tyg. |
| 5 | Android | interfejs terenowy, GNSS z telefonu, praca offline; później odbiorniki RTK po Bluetooth | 4–6 tyg. |
| 6 | Wydanie | instalator Windows, AppImage/deb, APK, PWA, dokumentacja PL/EN | 2–3 tyg. |
| 7 | NMT i obliczenia specjalistyczne | model TIN, objętości, warstwice, trasy, przekroje, suwnice | 8+ tyg. |

## Stan etapu 0

Zrobione:

- workspace Cargo z crate'ami rdzenia i pierwszym zadaniem (azymut i długość) z testami;
- frontend z mapą OpenLayers i rdzeniem wołanym przez WASM;
- powłoka Tauri 2;
- workflowy GitHub Actions: testy rdzenia, build web, desktop (Windows, Linux), APK debug, deploy na GitHub Pages; pierwsze uruchomienie przeszło dla wszystkich czterech celów;
- wersja przeglądarkowa jest opublikowana pod https://rzezimioszek.github.io/pikieta/.

Ustalenia z prototypów:

- WMS ortofotomapy Geoportalu (`PZGIK/ORTO/WMS/StandardResolution`) podaje obraz w EPSG:2176–2180 i wysyła `Access-Control-Allow-Origin: *`, więc wersja przeglądarkowa nie potrzebuje proxy.
- Zapytania idą w WMS 1.1.1, żeby uniknąć odwróconej kolejności osi z 1.3.0.

Do zamknięcia etapu:

- sprawdzić klawiaturę numeryczną i mapę na fizycznym telefonie;
- zebrać zestaw testów porównawczych z C-Geo/WinKalk na etap 1.

## Stan etapu 1: zamknięty

Etap zamknięty 15.11.2026 decyzją autora projektu, na podstawie zgodności z PROJ. Porównanie z C-Geo/WinKalk nie zostało wykonane.

Zrobione:

- `pikieta-crs`: odwzorowanie Gaussa-Krügera szeregami Krügera (do n⁴) na GRS80; układy PL-2000 (EPSG:2176–2179), PL-1992 (EPSG:2180) i UTM 33–35 (EPSG:25833–25835); przeliczenia płaskie ↔ geodezyjne i między układami;
- testy względem programu `proj` (PROJ): 24 punkty kontrolne, zgodność do 0,02 mm, także 9° od południka osiowego;
- `pikieta-calc`: azymut i długość, metoda biegunowa, domiary prostokątne w obie strony, przecięcie prostych i kierunków (wcięcie kątowe w przód), wcięcie liniowe, pole ze współrzędnych;
- skala odwzorowania i zbieżność południków w punkcie (zgodne z `proj -V` do 1e-8 i 1e-7°), średnia skala odcinka wzorem Simpsona, długość i pole zredukowane na elipsoidę (pole: skala w środku ciężkości, przybliżenie dla działek i obrębów);
- `pikieta-cli`: polecenie `pikieta` (transformuj, xy, bl, azymut, pole, skala, redukcja, pole-elipsoida);
- interfejs: zmiana układu przelicza wpisane punkty, pod kursorem widać B i L.

Przeniesione na później:

- porównanie wyników z C-Geo/WinKalk i punktami kontrolnymi GUGiK, gdy będą dostępne dane (testy do dopisania w dowolnym momencie);
- reguły zaokrągleń i formatowania wyników w `pikieta-core`: etap 2, razem z raportami;
- redukcja długości na poziom terenu: etap 4, razem z wysokościami.

Poza zakresem etapu 1 były od początku: układ 1965, wysokości, wcięcie wstecz, transformacje Helmerta, ciągi.

## Stan etapu 2: zamknięty

Zrobione:

- `pikieta-io`: odczyt i zapis tekstowych wykazów współrzędnych (numer, X, Y, opcjonalnie H i kod; kolejność XY albo YX; separatory: spacje, tabulatory, średniki, przecinki; przecinek dziesiętny; nagłówek i komentarze);
- tabela punktów: import i eksport TXT (także pliki w Windows-1250), ręczne dodawanie, dodawanie kliknięciem na mapie, wyszukiwanie, usuwanie;
- punkty na mapie z numerami, wskazywanie punktów kliknięciem, przeliczanie całego projektu przy zmianie układu;
- siedem zadań na punktach z projektu: azymut i długość, metoda biegunowa, rzutowanie na linię, punkt z domiarów, wcięcie liniowe, przecięcie prostych, pole ze współrzędnych;
- raport obliczeń z eksportem do TXT;
- projekt (układ, punkty, obliczenia, raport) zapamiętywany w pamięci przeglądarki.

Układ interfejsu (przebudowa 21.11.2026):

- wstążka u góry z kartami Projekt, Obliczenia, Mapa, Widok; zwijana;
- lista obliczeń po lewej jak lista rozmów w czacie: „Nowe obliczenie”, otwarte, historia pogrupowana po dniach, wyszukiwanie, zmiana nazwy, zamykanie i usuwanie;
- panel otwartego narzędzia obok mapy; przełącznik w rogu zmienia tryb: mapa z panelem, podział 50/50, obliczenia na pełnym ekranie; na telefonie podział jest pionowy, a lista wysuwa się jako szuflada;
- tabela punktów zadokowana pod mapą jak tabela atrybutów w QGIS: sortowanie, zmiana szerokości kolumn, zaznaczanie (Ctrl, Shift) wspólne z mapą, tryb edycji komórek, filtr zaznaczonych, przybliżanie, przewijanie wirtualne dużych zbiorów, zmiana wysokości panelu;
- obliczenia wsadowe w tabelach (azymuty, biegunowe, rzutowanie, domiary, wierzchołki pola) z nawigacją Enter/strzałki i wskazywaniem punktów kliknięciem na mapie; szkic obliczenia na mapie.

Domknięcie etapu (21.11.2026):

- zaokrąglanie w `pikieta-core` regułą „do parzystej” na zapisie dziesiętnym (12,345 → 12,34; 12,355 → 12,36); dokładność współrzędnych, długości, kątów i pól ustawiana w projekcie; hektary zawsze 0,0001 ha; ten sam sposób zaokrąglania w interfejsie, raporcie i eksporcie TXT;
- crate `pikieta-report`: raport jako dane (parametry, tabela, wyniki, uwagi) składany w Ruście do TXT i do HTML przygotowanego do druku na A4; w aplikacji podgląd, zapis TXT/HTML i druk z zapisem do PDF; stare wpisy raportu przechodzą jako tekst;
- zapis i odczyt projektu do pliku `.pikieta` (JSON: układ, punkty, obliczenia, raport, dokładność), skróty Ctrl+S i Ctrl+O;
- okna systemowe: w Tauri wtyczki `dialog` i `fs` z dostępem tylko do plików wskazanych w oknie; w przeglądarkach Chromium okno zapisu File System Access; w pozostałych pobieranie;
- zmiana kolejności wierszy w tabelach obliczeń przeciąganiem za kolumnę numerów (mysz i dotyk) oraz Alt+↑/↓;
- ostrzeżenie o samoprzecinającym się wieloboku w obliczeniu pola i w raporcie;
- okno Tauri na Windows sprawdzone przez zdalne debugowanie WebView2: interfejs i rdzeń działają, odczyt pliku spoza wskazanych jest blokowany.

Niesprawdzone, przeniesione na etap 5 (Android): systemowe okna zapisu i odczytu na Androidzie oraz w ręcznie obsługiwanym oknie Tauri (testy zrobione skryptem nie klikają w natywne okna), układ na fizycznym telefonie.

## Stan etapu 3

Zrobione (21.11.2026):

- `pikieta-gml`, bezstratne drzewo XML: zachowuje dokładny tekst znaczników, białe znaki, komentarze, CDATA i deklaracje; eksport bez zmian jest identyczny bajt w bajt z plikiem źródłowym, a edycja atrybutu zmienia tylko jego element;
- geometria GML 3.2: Point, LineString, LinearRing, Curve (LineStringSegment, Arc, ArcString, Circle zagęszczane do łamanej), Ring z curveMember, CompositeCurve, OrientableCurve, Polygon, Surface/PolygonPatch, Multi*, MultiGeometry; `posList` 2D i 3D, seria `pos`, `coordinates` z GML 2; przestrzeń nazw GML rozpoznawana z deklaracji `xmlns`;
- obiekty i atrybuty: kolekcje z `featureMember`/`featureMembers`/`member`, atrybuty proste, odwołania `xlink:href`, atrybuty zagnieżdżone spłaszczane do ścieżek (np. `idIIP.lokalnyId`); etykiety EGiB z identyfikatorów (numer działki, punktu, budynku);
- walidacja: powtórzone `gml:id`, odwołania lokalne bez celu, brak lub różne `srsName`, pierścienie niezamknięte, za krótkie i samoprzecinające się, wymagana geometria i `idDzialki`, powtórzone działki, punkty graniczne poza wierzchołkami działki (tolerancja 1 cm);
- zapis punktów projektu do GML 3.2 (schemat `urn:pikieta:punkty:1.0`);
- aplikacja: warstwy GML na mapie ze stylami klas EGiB i przeliczeniem do układu projektu, zaznaczanie kliknięciem, tabela obiektów jak tabela atrybutów (wybór klasy, wyszukiwanie, edycja prostych atrybutów), panel warstwy z klasami, widocznością i listą uwag walidacji (kliknięcie wskazuje obiekt), punkty graniczne do punktów projektu, warstwy zapamiętywane w IndexedDB i w pliku projektu.

Sprawdzone na syntetycznym pliku EGiB (`crates/pikieta-gml/tests/data/egib-przyklad.gml`, dane wymyślone).

Wydajność dużych plików (21.11.2026), po zgłoszeniu, że plik 150 MB blokował mapę:

- rdzeń: nazwy i białe znaki w drzewie XML współdzielone, znaczniki kanoniczne nieprzechowywane, atrybuty obiektów liczone na żądanie; wczytanie 150 MB (157 tys. obiektów) natywnie 5,0 s → 2,9 s, zapis dalej bajt w bajt;
- do mapy trafia jeden bufor binarny z geometrią już w układzie projektu (11 MB, 0,45 s), zamiast JSON z zagnieżdżonymi tablicami; do interfejsu lekki indeks (3 MB), a atrybuty tylko dla pokazanej klasy albo zaznaczonego obiektu;
- przeglądarka: dokument w Web Workerze z WASM, interfejs płynny w trakcie wczytywania (150 MB w 9,7 s, ponowne wczytanie z IndexedDB 3,7 s);
- aplikacja desktopowa: plik czyta i przetwarza natywny Rust (komendy Tauri), bufor geometrii przez binarną odpowiedź IPC; 150 MB w 3,9 s; rdzeń kompilowany z optymalizacją także w `tauri dev`;
- mapa: geometria GML rysowana przez WebGL (w WebView2 na sprzętowym GPU przez Direct3D 11), etykiety i zaznaczenie w lekkich warstwach canvas, wybór kliknięciem przez indeks przestrzenny; punkty graniczne rysowane dopiero poniżej 1,5 m/px;
- edycje atrybutów zapisywane jako dziennik i odtwarzane po ponownym wczytaniu źródła (plik w IndexedDB albo ścieżka na dysku).

Pomiary płynności przesuwania mapy z 157 tys. obiektów: przy przybliżeniu ok. 60 klatek/s; z całą warstwą w widoku mediana 17 ms na klatkę, ale pojedyncze klatki 100–300 ms przy przebudowie buforów WebGL.

Druga runda (21.11.2026), po uwagach z testu na prawdziwym pliku (127 tys. obiektów):

- własny renderer WebGL2 (`glrender.ts`) zamiast warstwy wektorowej OpenLayers: bufory budowane raz po wczytaniu, przy przesuwaniu i przybliżaniu zmienia się tylko macierz; linie jako instancjonowane prostokąty (grubość, przerywanie, biała obwódka), punkty jako koła w shaderze, wypełnienia z triangulacji `earcut`;
- style EGiB, GESUT i BDOT500 według katalogu znaków umownych mapy zasadniczej (D20211385, zał. 4): rdzeń wylicza kod znaku z klasy i atrybutu rodzaju (np. `EGDE`, `SUKS`, `OTKJ`, pierwszeństwo ma `kodObiektu` z pliku), mapa bierze z katalogu kolor RGB, grubość linii w mm (1 mm = 96/25,4 px, co najmniej 1 px), przerywanie (także kreska z kropką) i kolejność prezentacji; warianty: punkt graniczny stabilizowany (okrąg) lub nie (kropka), budynek podziemny przerywany, przewód nadziemny i projektowany (3 mm na 1 mm);
- opisy jak w katalogu: budynek (rodzaj KŚT i kondygnacje), użytek (OFU), kontur (OZU+OZK), przewód (sieć, typ, średnica, „proj.”, „niecz.”; nadziemne elektroenergetyczne i telekomunikacyjne bez opisu), pikieta (wysokość); znaki złożone (kreski skarp, szrafy, symbole drzew i urządzeń) uproszczone do linii, przerywania i koła, biała obwódka 0,5 px dla czytelności na ortofotomapie;
- etykiety tworzone partiami w tle, style z pamięci podręcznej na klasę i wariant, indeks przestrzenny bez obiektów pośrednich (0,46 s → 0,3 s), atrybuty tabeli pobierane po geometrii (pierwsza klasa 2,5–3 s → ok. 1 s);
- interfejs: aktywne zakładki z pełną ramką, tabela punktów z wierszem wpisu na końcu (Enter dodaje punkt, przejście do kolejnego wiersza), edycja włączona domyślnie;
- pomiary włączane przez `localStorage['pikieta.debug'] = '1'` (konsola).

Znane ograniczenia: pamięć procesu desktopowego to ok. 0,9 GB na dokument 150 MB (drzewo XML w pamięci); duże warstwy nie trafiają do pliku projektu w przeglądarce (powyżej 30 MB), na desktopie zapisuje się ścieżka; na Androidzie działa wątek roboczy z WASM (niesprawdzone na urządzeniu).

Test na prawdziwych plikach (22.11.2026; pliki lokalnie w `test_gml/`, poza repozytorium): EGiB 206 MB (156 tys. obiektów, zanonimizowany), GESUT 88 MB i 183 MB (eksport EWMAPA), trzy małe pliki BDOT500 z łukami i okręgami:

- wszystkie pliki: odczyt bez błędów i zapis bajt w bajt; natywnie 206 MB w 3,2–3,7 s, 183 MB w 3,4–3,9 s; w przeglądarce 206 MB w ok. 9 s, najdłuższa blokada interfejsu 0,3 s;
- dodane po teście: okrąg `gml:CircleByCenterPoint` (studzienki i komory z EWMAPA, wcześniej 1595 błędów geometrii), atrybut `RodzajObiektu` pisany wielką literą (OT_SportIRekreacja), budynek podziemny tylko przy kondygnacjach podziemnych bez nadziemnych (0 i 0 to brak danych), opisy rzędnych GESUT i adresów nieruchomości;
- teksty kartograficzne z `PrezentacjaGraficzna` (21–64 tys. na plik): treść, położenie, justyfikacja i obrót z pliku zamiast automatycznych etykiet; same obiekty prezentacji nie są rysowane jako symbole; gdy brak `tekst`, treść z `nazwaAtrybutu` albo etykiety obiektu opisywanego;
- obrót tekstów: radiany przeciwnie do ruchu wskazówek zegara od osi wschodniej, sprawdzone na danych (97% numerów adresowych równoległych do krawędzi budynku z dokładnością 5°); justyfikacja przyjęta jak na klawiaturze numerycznej (7 lewy górny, 3 prawy dolny), do potwierdzenia w dokumentacji;
- narzędzia: `tools/anonimizuj_gml.py` (dane osobowe na zastępniki, reszta pliku bez zmian) i `cargo run --release -p pikieta-gml --example gml_check -- plik.gml` (czasy, zapis bajt w bajt, klasy, kody znaków, teksty, uwagi walidacji).

Planowanie przestrzenne (23.11.2026), przykłady GML APP 1.0 i 2.0 w `isap/` (plan miejscowy, studium, plan województwa, plan ogólny gminy):

- odczyt wszystkich przykładów bez błędów i zapis bajt w bajt (test `isap_samples`); obiekty w `wfs:member`, układ z `http://www.opengis.net/def/crs/EPSG/0/…`;
- kody `APP-AKT` (zasięg aktu) i `APP-<symbol>` (strefy SW…SK, obszary OZS, OUZ, OSD), etykiety: tytuł aktu i oznaczenie wydzielenia (np. „1SJ”);
- style: kolory wypełnienia stref planu ogólnego i obrys 83,83,83 z legendy usługi WMS Rejestru Urbanistycznego; obszary OZS/OUZ/OSD jako obrys (w legendzie szrafy); zasięg aktu grubą czarną linią (wybór własny);
- kontrola samoprzecięć pierścieni na siatce zamiast O(n²): granica województwa (24 tys. wierzchołków) 0,94 s → 0,01 s;
- przykłady planu miejscowego, studium i planu województwa mają tylko zasięg i odnośnik do rysunku rastrowego; rysunku (GeoTIFF z georeferencją) jeszcze nie wczytujemy.

Do zamknięcia etapu:

- potwierdzić znaczenie justyfikacji 1–9 i reguły „kontroli typu geometrii” z pliku testowego BDOT500 (obiekty z `gml:ArcString` oznaczone jako błędne, te same punkty w `LineStringSegment` jako poprawne);
- test w aplikacji desktopowej (exe) na tych samych plikach;
- walidacja względem schematów XSD tylko w zakresie reguł, bez pełnego walidatora.

## Stan etapu 4a

Etap 3 pozostaje otwarty do sprawdzenia na prawdziwych plikach EGiB, GESUT i BDOT500.

Zrobione (22.11.2026):

- ciąg poligonowy w `pikieta-calc`: dwustronnie nawiązany, zamknięty i wiszący, kąty lewe lub prawe; odchyłka kątowa i odchyłki przyrostów, wyrównanie przybliżone (poprawki kątów po równo, przyrostów proporcjonalnie do długości boków); testy na danych bez błędów, z błędem kąta i boku, kątach prawych, ciągu zamkniętym i wiszącym;
- zadanie „Ciąg” w grupie Osnowa: wiersze od punktu początkowego (kąt na punkcie, bok do następnego), opcjonalna redukcja odwzorowawcza długości (skala boku z położenia przybliżonego, drugi przebieg), odchyłka kątowa dopuszczalna 2·mα·√n i względna liniowa 1 : N wpisywane przez użytkownika, nowe punkty do projektu, raport z poprawkami i przyrostami.

- tachimetria (24.11.2026): orientacja stanowiska na jedno lub więcej nawiązań (stała jako średnia ważona długościami celowych, odchyłki w cc), pikiety z kierunku, kąta zenitalnego, odległości skośnej, wysokości instrumentu i celu; poprawka na krzywiznę i refrakcję (k = 0,13), opcjonalne redukcje odległości na elipsoidę i odwzorowawcza; pusta wysokość celu przejmowana z wiersza wyżej; punkty z kodami i wysokościami do projektu, raport.

- tyczenie (24.11.2026): elementy biegunowe ze stanowiska zorientowanego na nawiązanie z dowolnym odczytem koła: odczyt Hz do ustawienia, kąt od nawiązania, azymut, długość ze współrzędnych i opcjonalnie w terenie (odwrócenie redukcji odwzorowawczej i na elipsoidę), ΔH dla punktów z wysokością; wstawianie zaznaczonych punktów, raport; test, że wytyczony punkt zmierzony tachimetrycznie trafia w punkt projektowany.

- wcięcie wstecz (24.11.2026): z trzech kierunków rozwiązanie ścisłe jako drugie przecięcie dwóch okręgów (działa wewnątrz i na zewnątrz trójkąta, bez punktu startowego), z czterech i więcej wyrównanie metodą najmniejszych kwadratów (X, Y, stała orientacji) z odchyłkami, m₀ i mx, my; ostrzeżenie przy stanowisku blisko okręgu niebezpiecznego; zadanie w grupie Wcięcia, raport.

- wcięcie kątowe w przód z kątów pomierzonych (24.11.2026): kąty wewnętrzne α, β przy punktach znanych, wybór strony prostej A→B, kąt γ przy punkcie i długości boków, ostrzeżenie przy słabo wyznaczonym wcięciu; test zgodności ze wzorem z kotangensami.

- wcięcie z wyrównaniem (24.11.2026): dowolny zestaw kątów (na punkcie znanym od nawiązania do punktu) i długości z punktów znanych, czyli wcięcia kątowe, liniowe, kombinowane i biegunowe; wyrównanie MNK z wagami z błędów średnich kąta i długości, poprawki w cc i mm, m₀, mx, my; punkt startowy z przecięć par obserwacji; bez obserwacji nadliczbowych lista rozwiązań ścisłych do wyboru.

- konstrukcje (24.11.2026): przecięcie prostej z okręgiem, prosta równoległa (odsunięcie w lewo lub prawo) przecięta drugą prostą, podział odcinka na części lub co krok, spodek prostopadłej; numeracja wyników od pierwszego numeru (K1, K2, …).

- transformacje płaskie (27.11.2026): Helmerta (przez podobieństwo) i afiniczna metodą najmniejszych kwadratów na środkach ciężkości, korekta Hausbrandta (odchyłki ważone 1/d², punkty dostosowania dostają współrzędne wtórne), odchyłki vX, vY, v w mm, m₀, skale i kąty obrotu, kontrola punktów testem „bez punktu” (studentyzowana odchyłka, F(2, r) na poziomie 1%, od 4 punktów Helmerta i 5 afinicznej; poprzedni próg v > 3·√2·m₀ nie mógł zadziałać poniżej 12 punktów), flaga „Użyj” wyłączająca punkt z dopasowania; współrzędne jednego z układów mogą pochodzić z projektu, wklejanie list, przeliczenie zaznaczonych lub wszystkich punktów projektu z przedrostkiem numerów.

- podział działki i wyrównanie pól (27.11.2026): podział prostymi równoległymi do boku albo z wierzchołka (wachlarz) na części o zadanych polach ewidencyjnych lub równe, przeliczenie pól na układ współczynnikiem z pola działki, numeracja nowych punktów, ostrzeżenie przy działce wklęsłej; wyrównanie pól użytków lub części do pola działki proporcjonalnie, zaokrąglenie do 1, 0,1 albo 0,01 m² z zachowaniem sumy (metoda największych reszt), opcjonalna odchyłka dopuszczalna.

Następne w etapie 4a: uśrednianie i porównanie zbiorów punktów; w tachimetrii średnia z dwóch położeń lunety i import z rejestratorów.

## Usługi mapowe

Zrobione (23.11.2026), katalog w `app/src/lib/services.ts`, wszystkie przez WMS 1.1.1 w układzie projektu:

- podkłady: ortofotomapa standardowa, wysokiej rozdzielczości i prawdziwa, BDOT10k, BDOO, mapa topograficzna, OpenStreetMap, cieniowanie i hipsometria NMT;
- nakładki (panel „Nakładki” na karcie Mapa, wybór zapamiętywany): KIEG (działki, numery, budynki; użytki i kontury; obręby), KIUT, KIBDOT, osnowa szczegółowa (KISOG), podstawowa osnowa pozioma, stacje ASG-EUPOS, granice PRG, ulice i punkty adresowe, miejscowe plany (KIMP), formy ochrony przyrody (GDOŚ), działki LPIS, różnice wysokości Kronsztadt86–EVRF2007, sekcje map 2000/1992/1965, strefy układu 2000;
- usługi obsługujące tylko PL-1992 (ortofotomapa HD i prawdziwa, BDOO, KIMP) są pobierane w PL-1992 i przeliczane do układu projektu, gdy usługa zezwala na CORS; usługi bez CORS i bez strefy projektu (sekcje, strefy) są w panelu nieaktywne z opisem;
- usługi integracyjne (KIEG, KIUT, KIBDOT, KISOG) przekierowują do serwerów powiatów bez nagłówków CORS, więc obraz pobierany jest bez CORS (działa we wszystkich strefach);
- sprawdzone zapytaniami GetMap dla strefy 6 i 7: wszystkie usługi zwracają obraz; podstawowa osnowa wysokościowa nie odpowiadała, więc jej nie ma; osnowa pozioma odpowiada bardzo wolno.

Do zrobienia: przezroczystość nakładek, legenda (GetLegendGraphic), informacja o obiekcie (GetFeatureInfo), dowolna usługa po adresie URL, WMTS dla szybszych podkładów.

## Łatwość obsługi

Na podstawie przeglądu w `concepts_brief.md` (27.11.2026). Cel: nowa osoba bez pomocy liczy tachimetrię do raportu z rysunkiem i transformację.

Zrobione:

- kontrola punktów w transformacji testem „bez punktu” i flaga „Użyj” (27.11.2026);
- jedno okno wyboru zadania (27.11.2026). Otwierają je przycisk „Nowe obliczenie”, karta „Obliczenia” na wstążce (całe okno, okno zawężone do grupy albo jedno z czterech ostatnio używanych zadań jednym kliknięciem) i Ctrl+K. Okno ma wyszukiwanie po nazwie, opisie, grupie i słowach kluczowych bez polskich znaków, zawsze widoczne opisy, Enter otwiera pierwsze trafienie, a na telefonie zajmuje cały ekran. Usunięte zostały lista rozwijana w panelu obliczeń, osobny launcher w pustym panelu zadania i krótkie nazwy przycisków.

- podgląd importu wykazu współrzędnych (27.11.2026):
  - kolejność kolumn Nr X Y albo Nr Y X wykrywana z tego, przy której punkty leżą w Polsce w układzie projektu;
  - ostrzeżenie przy złej kolejności i wskazanie innej strefy układu 2000 (z cyfry milionów Y);
  - pierwsze wiersze z opisami „X (północ)” i „Y (wschód)”;
  - lista numerów już w projekcie z przesunięciem i wybór: zastąp albo pomiń;
  - pełna lista pominiętych wierszy;
  - wybrana kolejność zapamiętana dla eksportu.

- zmiana układu projektu z punktami (27.11.2026):
  - okno z dwiema akcjami: „Przelicz punkty do nowego układu” (punkty zostają w tym samym miejscu w terenie) albo „Zmień układ bez przeliczania” (dla punktów wczytanych w złym układzie);
  - zalecana akcja wynika z tego, czy punkty leżą w Polsce w obecnym układzie, czy dopiero po samej zmianie oznaczenia;
  - lista układów wraca do obecnego, dopóki nie zapadnie decyzja;
  - komunikat po zmianie.

- jedna historia obliczeń i słownik pojęć (27.11.2026):
  - zamiast osobnych „Otwartych” i historii jest jedna lista od najnowszego, w grupach według daty, z zaznaczonym bieżącym obliczeniem;
  - zamknięcie obliczenia zostawia pusty panel;
  - zmiana nazwy i usunięcie są widoczne zawsze na ekranach dotykowych;
  - usunięta karta „Widok”, bo dublowała przełącznik widoku, przycisk historii i przycisk tabeli;
  - nazwy według słownika poniżej.

Słownik pojęć interfejsu (te słowa i tylko w tym znaczeniu):

| Pojęcie | Znaczenie |
|---|---|
| Zadanie | rodzaj obliczenia (np. Tachimetria), wybierany w oknie „Nowe obliczenie” |
| Obliczenie | jedno użycie zadania z danymi; ma nazwę i jest w historii |
| Historia obliczeń | lista obliczeń po lewej, otwierana przyciskiem ☰ |
| Raport | wyniki zapisane do wydruku i pliku |
| Wykaz współrzędnych | plik TXT z punktami: „Wczytaj” i „Zapisz” |
| Warstwa GML | plik GML na mapie: „Wczytaj warstwę” |
| Układ współrzędnych | układ projektu; zmiana z przeliczeniem albo bez |
| Widok | „Mapa”, „Mapa i obliczenie obok siebie”, „Obliczenie na pełnym ekranie” |
| Miejsca po przecinku | dokładność wyświetlania wyników, nie dokładność pomiaru |
| Zwolnij z pamięci | warstwa GML znika z mapy i zwalnia pamięć, ale zostaje na liście z ustawieniami i zmianami atrybutów |
| Wczytaj do pamięci | ponowne wczytanie zwolnionej warstwy z jej źródła |
| Źródło warstwy | na komputerze plik na dysku, w przeglądarce i na Androidzie kopia pliku zapisana w programie |
| Zmiany atrybutów | edycje wartości obiektów GML, zapisane od razu w programie i w pliku projektu |
| Zmiany niewyeksportowane | zmiany atrybutów jeszcze niezapisane do pliku GML przez „Eksportuj GML” |

- pasek startowy (27.11.2026): w panelu bez otwartego obliczenia trzy kroki „Punkty → Obliczenie → Raport” z przyciskami (wczytaj wykaz, dodawaj na mapie, wybierz zadanie, pokaż raport), odhaczane w miarę postępu, z wyróżnionym następnym krokiem; dopóki w projekcie nie ma obliczenia, panel jest widoczny także w widoku mapy, więc nowa osoba widzi go od pierwszego uruchomienia.

- czytelniejsze kolory (27.11.2026): panele mają pełne, jednolite tła bez gradientu i mocniejszy kontrast tekstu i obrysów; szkło zostaje tylko na elementach nad mapą.
- panel warstw (27.11.2026): jeden panel nad mapą (przycisk „Warstwy” w rogu mapy i na karcie Mapa) ze stałymi pasmami od wierzchu: punkty i szkic, warstwy GML, nakładki z usług, podkład. Kolejność zmienia się strzałkami w obrębie pasma (GML zawsze nad nakładkami, bo rysuje je osobny moduł GPU). Nakładki mają widoczność, krycie i stan (wczytywanie, błąd, „przybliż”, powód braku w danym układzie). Lista GML przeniesiona z historii obliczeń do panelu. Naprawione: przy 10 i więcej nakładkach nakładka rysowała się nad GML.
- usługi z adresu (27.11.2026): okno „Dodaj warstwę” z katalogiem i kartą „Usługa z adresu”: WMS, WMTS, WFS, OGC API Features i kafle XYZ. Rodzaj rozpoznawany z adresu, opis usługi (GetCapabilities, /collections) daje listę warstw z układami; obraz w innym układzie jest przeliczany, gdy serwer ma CORS. WFS i OGC API pobierają obiekty dla widoku od skali ok. 1:150 000, do 2000 naraz, z wykrywaniem zamienionej kolejności osi. WMS bez CORS można dodać, wpisując nazwy warstw. Usługi i kolejność warstw są zapisywane na urządzeniu (stare ustawienia nakładek przenoszą się same).
- obiekty z usług (27.11.2026): WFS i OGC API Features pobierane tylko dla bieżącego zasięgu mapy (z zapasem 10 %), po przesunięciu poprzednie zapytanie jest przerywane, a obiekty zastępowane; stronicowanie (WFS: STARTINDEX + COUNT, z automatycznym ponowieniem z SORTBY, gdy serwer bez klucza głównego go wymaga; OGC API: link „next”), do 50 000 obiektów w widoku przez GPU (WebGL) albo 5 000 bez niego; panel pokazuje liczbę obiektów w widoku i „GPU”.
- zwalnianie warstw GML z pamięci (28.11.2026): w panelu warstw i w widoku warstwy „Zwolnij z pamięci” / „Wczytaj do pamięci”; zwolniona warstwa zostaje na liście (przerywana ramka, rozmiar pliku) z ukrytymi klasami, kolejnością i zmianami atrybutów, nie wczytuje się przy starcie i trafia do pliku projektu (w przeglądarce oryginał z kopii w programie i osobno zmiany). W przeglądarce zwolnienie jest możliwe tylko przy zapisanej kopii pliku. Odcisk źródła (rozmiar i data zmiany pliku, na komputerze z silnika natywnego) chroni zmiany atrybutów: gdy plik zmienił się od czasu zmian, nie są nakładane, a widok warstwy daje wybór „Odrzuć zmiany” albo „Nałóż mimo to”. Przy błędzie wczytania (np. brak pliku) jest „Wskaż plik…”. Widok warstwy pokazuje źródło i rozmiar. Odłożone: wstążka GML i Usługi sieciowe oraz okno menedżera danych (koncepcja_wstazka_pozniej.md), edycje po gml:id.
- optymalizacja (28.11.2026, koncepcja_optymalizacji.md po przeglądzie EGM). Pomiar: `vite build` + `vite preview`, Chromium w panelu przeglądarki aplikacji Claude (ok. 30 klatek/s), Windows 11, 20 tys. punktów z generatora o stałym ziarnie (procedura niżej). Czasy „praca” to czas zajęcia wątku interfejsu po zmianie; aplikacji desktopowej w trybie release nie mierzono.

  | Pomiar | Przed | Po |
  |---|---|---|
  | zmiana pola punktu (20 tys.) | 96 ms (prawie cały czas to zapis stanu, 95 ms) | ok. 1 ms dla pól bez współrzędnych; zapis 400 ms po ostatniej zmianie, najpóźniej po 2 s (zmiana X/Y: zob. sprawdzenie desktopu niżej) |
  | zaznaczenie punktu (20 tys.) | 157 ms (przebudowa wszystkich punktów mapy) | ok. 1 ms |
  | podmiana całej listy (import, przeliczenie układu) | 481 ms | 254 ms |
  | wczytanie GML 206 MB w przeglądarce | 4,5 s (dekodowanie 0,38 s, parser 3,85 s, indeks 0,2 s) | bez zmian |
  | wczytanie GML 88 MB w przeglądarce | 2,4 s | bez zmian |
  | JS przy starcie (gzip) | 309,6 kB | 266,7 kB (246,5 + wspólny kawałek 20,2 kB) |
  | WASM (gzip) | 183,7 kB | 183,7 kB |

  - zapis stanu odroczony (400 ms bez zmian, najpóźniej 2 s), natychmiast przy zamknięciu lub ukryciu strony (`pagehide`, `visibilitychange`; w WebView2 przy zamknięciu okna niesprawdzone); punkty śledzone licznikiem zmian zgłaszanym z tabeli, `addPoints` i `renamePoint`, bo śledzenie każdego pola 20 tys. punktów kosztowało prawie tyle co zapis;
  - brak miejsca na zapis (ok. 5 MB localStorage, czyli ok. 60–70 tys. punktów) daje komunikat „Projekt jest za duży…” zamiast cichej utraty zapisu;
  - zaznaczenie na mapie zmienia tylko punkty, które weszły do zaznaczenia albo z niego wyszły (`setSelection`);
  - warstwy wektorowe usług (WebGL i formaty WFS/GML z OpenLayers, 40 kB gzip) i identyfikacja ładowane przy pierwszym użyciu; OpenLayers to ok. 53 % głównego skryptu, proj4 12 %, Svelte 5 %;
  - dekodowanie pliku GML (UTF-8 albo Windows-1250, BOM zostaje) w rdzeniu (`decode_bytes`, `parse_bytes`), z własną tablicą Windows-1250 zamiast `encoding_rs`, które w WASM dokładało 128 kB gzip; aplikacja desktopowa korzysta z rdzenia;
  - przekazanie bajtów do WASM w przeglądarce sprawdzone i odrzucone: 88 MB wczytywało się 3,2–6 s zamiast 2,2 s (inny układ pamięci alokatora WASM), więc przeglądarka zostaje przy napisie;
  - procedura pomiaru: `localStorage['pikieta.debug'] = '1'`, przeładowanie; w konsoli `pikieta.project`, `pikieta.selection`, `pikieta.addPoints`, `pikieta.pointsChanged`, `pikieta.addLayer`; czasy wczytania GML z podziałem na etapy i pamięcią WASM, czasy zapisu i edycji wypisywane w konsoli.
- sprawdzenie aplikacji desktopowej (29.11.2026): `tauri build --no-bundle`, osobna instancja z portem debugowania WebView2 (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=…`), dane aplikacji (`%LOCALAPPDATA%\org.pikieta.pikieta`) skopiowane przed testami i przywrócone po nich. WebView2 158, 4 warstwy GML użytkownika (127, 73, 109 i 109 tys. obiektów) i 20 tys. punktów.

  | Pomiar | Przed | Po |
  |---|---|---|
  | przeliczenie warstwy GML przy wczytaniu | 2 razy na warstwę (wczytanie i efekt zmiany układu naraz), ok. 0,9 s każde | raz, 0,3–0,45 s |
  | komendy GML w Rust | synchroniczne, czyli w wątku głównym okna; jedna blokada na wszystkie dokumenty | w puli wątków, blokada na dokument; najdłuższy brak odpowiedzi okna przy starcie z 4 warstwami 67 ms (`SendMessageTimeout`); odczyt atrybutów innego dokumentu w trakcie przeliczania 11 ms |
  | zamknięcie dokumentu GML | zwolnienie pamięci w wątku głównym | w tle; pamięć procesu po zamknięciu wszystkich dokumentów wraca do 33 MB |
  | zmiana X/Y punktu (20 tys.), aktualizacja mapy | 127–144 ms (budowa wszystkich obiektów od nowa) | 41–50 ms (przesuwany tylko zmieniony punkt) |
  | rysowanie klatki mapy z 20 tys. podpisanych punktów w widoku | ok. 125 ms (połowa to rozmieszczanie podpisów, `declutter`) | bez zmian, do decyzji |

  - zapis przy zamknięciu okna działa: zmiana układu i od razu zamknięcie okna (`CloseMainWindow`), po ponownym uruchomieniu zmiana jest zapisana;
  - wczytanie GML 206 MB: 3,7 s (sam rdzeń poza aplikacją 3,6 s, w przeglądarce 4,5 s); pierwsze otwarcie po zimnym odczycie z dysku 6,2 s; indeks 20 MB, `JSON.parse` 63 ms;
  - komendy GML: tabela działek (9899 wierszy) 0,58 s, zmiana atrybutu i odczyt, zapis do pliku 0,8 s, odrzucenie rozszerzenia innego niż .gml/.xml, błąd dla nieistniejącego dokumentu;
  - pamięć: ok. 1,1 GB na wczytany plik 206 MB (ok. 5,4 × rozmiar pliku), 4 warstwy użytkownika razem 2,8 GB;
  - nie sprawdzono: okien wyboru plików (natywne okna systemu), instalatora (`bundle`).
- informacje o obiektach (27.11.2026): kliknięcie na mapie pyta wszystkie widoczne nakładki: WMS przez GetFeatureInfo (JSON, GML, tekst albo HTML; bez CORS odpowiedź HTML w ramce, np. KIEG), WFS i OGC API z obiektów na mapie, a przy małej skali przez GetFeature w małym obszarze wokół kliknięcia. Wynik w panelu po prawej z tabelą atrybutów, znalezione obiekty obrysowane na mapie.
- do zrobienia przy warstwach: GetFeatureInfo dla WMTS, OGC API Tiles i Maps, warstwy zapisywane w pliku projektu, przeciąganie zamiast strzałek, usługi bez CORS w wersji desktop (wtyczka HTTP Tauri).

- rysunek w raporcie (07.12.2026, B2 z `concepts_brief.md`): „Zapisz w raporcie” dołącza szkic otwartego obliczenia (łamane, wielobok, punkty wyznaczone) we współrzędnych projektu, wierzchołki opisane numerami punktów projektu o tych samych współrzędnych; `pikieta-report` rysuje go w HTML i PDF jako SVG w milimetrach: szerokość 170 mm, wysokość 60–120 mm, skala z szeregu 1:100, 1:200, 1:250, 1:500, 1:1000… dobrana do zasięgu, strzałka północy siatki, podziałka, punkty wyznaczone na czerwono, podpis ze skalą i układem; w TXT tylko adnotacja. Bez podkładu z usług (CORS). Do decyzji: wyłączenie rysunku dla pojedynczej pozycji, rozsuwanie nachodzących opisów.

- debuger usług sieciowych i wspólna warstwa sieciowa (07.12.2026, moduł 1 z `koncepcja_uslugi_sieciowe.md`): wszystkie zapytania tekstowe (opisy usług, WFS i OGC API, GetFeatureInfo) idą przez `net.svelte.ts`; w aplikacji desktopowej i na Androidzie wysyła je Rust (`tauri-plugin-http`, dozwolone `http(s)://*`), więc CORS ich nie dotyczy, a obsługa CORS dla obrazów jest ustalana z nagłówka odpowiedzi; obrazy WMS i kafle WMTS/XYZ trafiają do dziennika ze zdarzeń OpenLayers (kafle zbiorczo na usługę, błędne osobno). Nowa karta wstążki „Usługi sieciowe” z przyciskiem „Debuger” (licznik błędów) i panel z listą ostatnich 500 zapytań: filtr usługi, rodzaju i błędów, szczegóły z rozbiciem parametrów, nagłówkami, treścią (XML z wcięciami, JSON) i podglądem obrazu, diagnoza słowami (wyjątki OGC z kodem, HTTP 401/403/404/5xx, HTML zamiast odpowiedzi, brak CORS albo połączenia), „Sprawdź odpowiedź”/„Powtórz zapytanie”, zapis dziennika do JSON; klucze w adresach ukryte. Z panelu warstw przy nakładce z błędem link „Szczegóły w debugerze”. Niesprawdzone w oknie desktopowym (natywne zapytania), tylko kompilacja.
- „Pokaż w portalu” (08.12.2026, moduł 2, jak wtyczka Power Pin): na karcie „Usługi sieciowe” wybór jednego z 18 portali (Geoportal krajowy i GiK, Geoportal2, C-Geoportal, e-mapa, Geoportal360, mapa geologiczna PIG, internet.gov.pl, Google Maps, StreetView, Earth, OpenStreetMap, UMP, Bing, Bing Streetside, Lookmap, Apple, Yandex; szablony adresów z `portals.json` wtyczki) i przycisk „Wskaż”: kliknięcie na mapie otwiera miejsce w portalu, przeciągnięcie wyznacza kierunek patrzenia (StreetView, Streetside, Lookmap); współrzędne, zasięg widoku, zoom (wzór wtyczki) i skala przeliczane z układu projektu do EPSG:4326, 2180 albo 3857; Esc anuluje, „Kopiuj link” kopiuje ostatni adres, wybrany portal zapamiętany na urządzeniu. W desktopie adres otwiera przeglądarka systemowa (`tauri-plugin-opener`). Sprawdzone adresy dla Pałacu Kultury (PL-1992, kierunek, zoom); nie zrobione: wskazanie z menu punktu w tabeli.
- „Pobierz dane GUGiK” (08.12.2026, moduł 3, jak wtyczka „Pobierz dane GUGiK”): panel na karcie „Usługi sieciowe”; dane: działki i budynki EGiB (usługa zbiorcza), transakcje RCN (działki, budynki, lokale), granice PRG (województwa, powiaty, gminy, jednostki, obręby); obszar: jednostka po kodzie TERYT (granica z PRG, filtr BBOX i opcjonalnie identyfikator zaczynający się od TERYT), bieżący widok mapy albo lista identyfikatorów (z „*”); strony po 1000 obiektów z SORTBY po identyfikatorze (bez tego MapServer stronicuje niestabilnie: w próbie na RCN 82 obiekty na dwóch stronach i tyle samo brakujących) i pomijaniem powtórzonych `gml:id`; wynik łączony w jeden `wfs:FeatureCollection`, zapisywany do pliku `.gml` i wczytywany jako warstwa; limit 100 000 obiektów, anulowanie, błędy z odsyłaczem do debugera. Rdzeń nadaje klasom `dzialki` i `budynki` z usługi zbiorczej style i opisy EGiB (EGDE z numerem działki, EGBU z rodzajem i kondygnacjami). W przeglądarce tylko RCN z widoku mapy (EGiB i PRG bez CORS). Sprawdzone: RCN 5654 lokale z 6 stron w panelu przeglądarki (dwa przebiegi, wszystkie unikalne), EGiB obręb 120907_4.0001 zapytaniami jak w kodzie przez curl (1,6 s na stronę, tylko działki obrębu); nie sprawdzone w oknie desktopowym. Pominięte na razie: adresy KIN (usługa bez opisu), PRNG, BDOT10k, skorowidze, prostokąt rysowany na mapie, paczki GeoParquet.
- „Usługi powiatów i gmin” (08.12.2026, moduł 4, jak wtyczka Power EZiUDP): panel EZiUDP na karcie „Usługi sieciowe”; wyszukiwanie po TERYT, rodzaju jednostki, temacie INSPIRE, organie, nazwie zbioru i rodzaju usługi; TERYT z mapy (gmina w punkcie z PRG, `Intersects` z punktem, bo MapServer odrzuca `Envelope`) z wyborem województwa, powiatu albo gminy; wyniki z tabeli EZiUDP (kolumny `data-col`): „+ WMS/WMTS/WFS” otwiera „Usługę z adresu” z adresem i od razu ją sprawdza, „Geoportal” (podgląd WMS), „Walidator” (adres jak we wtyczce, `dane` ze skrótu zbioru), „Karta EZiUDP”, odnośniki ATOM; kopia całej listy na urządzeniu (IndexedDB, 12 011 zbiorów, odczyt 0,9 s, ok. 6 MB) używana, gdy EZiUDP nie odpowiada. W przeglądarce EZiUDP i PRG blokuje CORS (działa tylko kopia, której nie da się tam pobrać). Sprawdzone na zapisanych odpowiedziach EZiUDP (powiat 1209: 38 zbiorów online i w kopii) i dodanie WMS EMUiA; zapytanie PRG w punkcie przez curl; nie sprawdzone w oknie desktopowym.
- rozszerzenia „Usługi z adresu” (08.12.2026, moduł 5, jak Power OGC): tryb Auto (domyślny) sprawdza adres naraz jako WMS, WMTS, WFS, OGC API Features, ATOM i CSW, a przy parametrze SERVICE albo szablonie kafli tylko ten rodzaj; znalezione źródła jako pigułki do wyboru, rodzaje bez odpowiedzi w jednej pigułce z odsyłaczem do debugera. ATOM: kanał usługi i kanały zbiorów (powrót wstecz, filtr wpisów), pliki GML wczytywane jako warstwa, inne do pobrania w przeglądarce systemowej. CSW: wyszukiwanie GetRecords (ISO 19139, potem Dublin Core, potem bez filtra rodzaju; kolejny wariant także po pustym wyniku, bo katalog Geoportalu zwraca 0 dla `gmd:MD_Metadata` i dla połączenia tekstu z rodzajem), odnośniki do usług otwierają się w tym samym oknie, „Pokaż kolejne”; odnośniki do tego samego adresu scalane z pierwszeństwem rozpoznanej usługi, `serviceType` podpowiada WMS albo WFS. Sprawdzone w panelu przeglądarki: Auto na PRG (WMS i WFS, 52 warstwy), CSW Geoportalu (4392 usługi) i GeoNetwork podgik (trafne usługi MPZP i EMUiA), kanał ATOM igeomap (1212 gmin, plik GML) na zapisanych odpowiedziach, bo serwer wysyła nagłówek CORS dwa razy i przeglądarki go odrzucają (w desktopie bez znaczenia). Uwaga: `AnyText` w katalogu Geoportalu zwraca wyniki nietrafne (np. obręby EGiB dla „ortofotomapa”), to zachowanie serwera.
- panel warstw w panelu bocznym i przybliżanie (08.12.2026, po teście w oknie desktopowym): panel warstw nie leży już nad mapą, tylko w panelu bocznym jako karta „Warstwy” obok „Historii” (przycisk „Warstwy” na mapie i na karcie Mapa otwiera tę kartę, burger pokazuje albo chowa panel). Nakładki z usług mają „Przybliż do warstwy”: zasięg w WGS 84 z opisu usługi (WMS `EX_GeographicBoundingBox`/`LatLonBoundingBox` z dziedziczeniem, WFS `WGS84BoundingBox`, WMTS, OGC API `extent.spatial`) zapisany przy dodaniu, a dla usług wbudowanych i dodanych wcześniej odczytany z opisu przy pierwszym użyciu. EZiUDP: „Przybliż” obok pola TERYT i „Na mapie” przy każdym zbiorze (prostokąt jednostki z PRG). Sprawdzone w przeglądarce: GDOŚ (zasięg z opisu, cała Polska), przybliżenie do prostokąta w EPSG:4326 i 2180; zapytanie PRG tylko w desktopie (CORS).
- „Pobierz dane GUGiK”, uzupełnienie (08.12.2026): nazwy geograficzne PRNG (M1, M2, O1–O3; rdzeń opisuje je nazwą główną), skorowidze arkuszy ortofotomapy, prawdziwej ortofotomapy, NMT, NMPT i LIDAR (EVRF2007 i Kronsztad 86) z rokiem z opisu usługi i opcją „najnowszy z arkuszami w obszarze” (cofa się po rocznikach), po pobraniu lista arkuszy z rozmiarem, „Pobierz” (przeglądarka systemowa), „Kopiuj adresy”, „Lista .txt”; rdzeń opisuje arkusze godłem. Obszar „Prostokąt na mapie” (przeciągnięcie, przerywana ramka widoczna przy otwartym panelu) i „Tylko geometria i identyfikator” (PROPERTYNAME). Pominięte: adresy KIN (serwer ma wyłączone WFS), BDOT10k (pusta warstwa, we wtyczce też wyłączona). Sprawdzone: LIDAR EVRF2007 dla prostokąta w Krakowie w przeglądarce (lata z opisu, 35 arkuszy z 2025, 2026 pusty), odczyt PRNG i skorowidza NMT przez `gml_check`. Rzeczy do sprawdzenia przez autora zbiera WERYFIKACJA.md.
- WCS (08.12.2026, moduł 5): `wcs.ts` (GetCapabilities 2.0, DescribeCoverage z układem, etykietami osi i komórką z `offsetVector`, GetCoverage z `SUBSET` w układzie pokrycia, wycinanie danych z odpowiedzi `multipart/related`, którą MapServer zwraca dla siatki ASCII z plikiem `.prj`); zapytania mogą czytać bajty (`binary`), zapis binarny `saveBytes` (desktop `writeFile`, przeglądarka okno zapisu albo pobranie). W „Pobierz dane GUGiK” grupa modeli wysokościowych: NMT 1 m KRON86 (GeoTIFF float32), NMT 1 m EVRF2007, NMPT 0,5 m EVRF2007 i KRON86 (siatka ASCII, bo GeoTIFF z tych usług to 8-bitowy obraz RGB), obszar jednostka, widok albo prostokąt, limit 16 mln komórek. WCS w trybie Auto i jako rodzaj w „Usłudze z adresu” (`WcsView`: pokrycie, format, obszar, zapis), odnośniki WCS z CSW otwierają się w tym samym oknie. Sprawdzone: GetCoverage curl (Kraków, 200 × 100 komórek, średnio 203 m, georeferencja zgodna), wycinanie multipart na prawdziwej odpowiedzi (node), odczyt opisów w przeglądarce na zapisanych odpowiedziach.
- kafle wektorowe i OGC API Tiles (08.12.2026, moduł 5): nowy rodzaj usługi `mvt`. OpenLayers nie przelicza warstw kafli wektorowych między układami, więc kafle Web Mercatora są pobierane dla widoku (najwyżej 36 kafli, poziom dobrany do szerokości widoku, po 6 naraz), odczytywane formatem MVT jako zwykłe obiekty, przeliczane do układu mapy i rysowane w istniejącej warstwie wektorowej (GPU, jeden kolor, bez limitu skali). Rozpoznawanie (`probeTiles`): szablon `…/{z}/{x}/{y}.pbf`, TileJSON (warstwy z `vector_layers`, `maxzoom`, `bounds`), OGC API Tiles ze strony startowej, `/tiles`, `/map/tiles` albo kolekcji (zestaw WebMercatorQuad, najpierw wektorowy; szablon `{tileMatrix}/{tileRow}/{tileCol}` z listy albo z opisu zestawu); zestaw obrazowy staje się kaflami XYZ. W trybie Auto i jako rodzaj „Kafle wektorowe / OGC API Tiles”. Sprawdzone w przeglądarce: OpenFreeMap (TileJSON, 16 warstw, budynki i drogi Krakowa w PL-2000 zgodne z ortofotomapą), ldproxy Daraa (strona startowa, `/tiles` i kolekcja; kafle pod szablonem odpowiadają). Nie zrobione: style serwera i opisy w kaflach wektorowych.
- OGC API Maps (08.12.2026, moduł 5): rodzaj `oapim`; kolekcje z odnośnikiem `…/map` ze strony startowej albo kolekcji, każda jako osobna nakładka albo podkład; obraz dla widoku (zapas 20 %, najwyżej 4096 px) zamawiany w Web Mercatorze albo CRS84 (kolejność osi wschód, północ, bez niejasności osi w EPSG:2180) i przeliczany do układu mapy jak WMS; obrazy w debugerze. Sprawdzone w przeglądarce na demo pygeoapi: Auto znajduje Features i Maps, dodanie przez okno, mapa świata nad Polską w PL-2000.
- drobne uzupełnienia (08.12.2026): w „Pobierz dane GUGiK” prostokąt z zaznaczonych obiektów GML (zasięg z indeksu warstwy, zapas 1 m); w tabeli punktów „Pokaż w portalu” dla jednego zaznaczonego punktu (widok 400 × 300 m, ok. 1:2000, w portalu wybranym na karcie Usługi sieciowe). Sprawdzone adresy portali dla PKiN skryptem.
- rysunek w raporcie, dopracowanie (08.12.2026): opisy punktów rozmieszczane bez kolizji (osiem miejsc wokół znaku w kolejności prawo-góra, lewo-góra, prawo-dół…, pierwsze bez nałożenia na wcześniejsze opisy, znaki punktów i brzeg rysunku, inaczej najmniejsze nałożenie; test w `pikieta-report`), przełącznik „rysunek” przy każdej pozycji raportu (`noDrawing`: szkic zostaje zapisany, raport go pomija). Sprawdzone w podglądzie raportu: trzy punkty w odległości poniżej 1 m bez nałożeń, przełącznik usuwa i przywraca rysunek.
- gotowe paczki opendata (08.12.2026, moduł 3): w „Pobierz dane GUGiK” przy jednostce TERYT dla EGiB i RCN odnośniki do GeoPackage powiatu (`eziudp_wfs/GPKG/{powiat}.gpkg.zip`, `rcn_transakcje_ceny/GPKG/{powiat}_transakcje_ceny.gpkg.zip`) i GeoParquet województwa (`…/PARQUET/{woj}_{warstwa}.parquet`), jak we wtyczce; w desktopie rozmiar i data z zapytania HEAD; plik pobiera przeglądarka systemowa (Pikieta nie czyta GPKG ani Parquet). Odpowiedzi zawierają teraz nagłówki (`headers`). Sprawdzone adresy curlem (od 15 MB do 755 MB).
- cofanie i ponawianie (09.12.2026, pomysł z RustGIS, `koncepcja_rustgis.md` p. 9): `history.svelte.ts` ze wspólnym stosem kroków (najwyżej 100 kroków albo ok. 40 mln znaków). Krok projektu powstaje przy odroczonym zapisie: projekt jest serializowany po częściach (układ, dokładność, punkty, obliczenia, raport), niezmienione części dzielą napisy z poprzednią migawką (pamięć tylko na zmiany), a zapis do pamięci przeglądarki składa gotowe części (bez drugiej serializacji). Samo otwarcie i zamknięcie karty obliczenia nie jest krokiem (porównanie bez `open` i `updated`), a cofnięcie zostawia otwarte karty otwarte. Zmiana atrybutu GML jest osobnym krokiem (stara wartość z silnika), cofnięcie zapisuje odwrotną zmianę i odświeża tabelę i widok (`attrRev`); po usunięciu warstwy komunikat. Przyciski obok nazwy programu z opisem kroku, Ctrl+Z, Ctrl+Y i Ctrl+Shift+Z poza polami tekstowymi. Sprawdzone skryptem i klawiszami w przeglądarce.
- rastry wysokościowe (09.12.2026, `koncepcja_rustgis.md` p. 1): nowy crate `pikieta-raster` (crate `tiff` w czystym Ruście, także w WASM): GeoTIFF z jednym kanałem (punkt dowiązania i skala piksela albo macierz bez obrotu, układ z kluczy GeoTIFF, piksel jako punkt, brak danych z tagu GDAL i ≤ −9999), siatka ASCII (`xllcorner`/`xllcenter`, `cellsize` albo `dx`/`dy`, `NODATA_value`), limit 36 mln komórek, obraz RGB odrzucany z wyjaśnieniem; wysokość w punkcie dwuliniowo między środkami komórek (przy braku danych wartość komórki), profil wzdłuż odcinka, cieniowanie rzeźby (Horn, światło 315°/45°, przewyższenie 3×, kolor hipsometryczny według percentyli 2–98 %, najdłuższy bok 2048 px); 7 testów i przykład `raster_check`. WASM: klasa `Raster`. Aplikacja: `raster.svelte.ts`, pasmo „Rastry wysokościowe” w panelu warstw (widoczność, krycie, kolejność, układ dla siatki ASCII, przybliżenie, usuwanie, wczytanie z pliku), obraz na mapie nad podkładem i pod nakładkami (przeliczany do układu mapy), H pod kursorem, przycisk H z NMT w tabeli punktów (z cofaniem), NMT pobrany przez WCS od razu na mapie; desktop pamięta pliki (polecenie `raster_read` czyta tylko .tif/.tiff/.asc). Sprawdzone: odczyt GeoTIFF i ASC z WCS GUGiK zgodny z GDAL (203,620 m), w przeglądarce Kraków 1500 × 1000 w 0,4 s, H punktu 203,96 m jak w GDAL. 
- profil terenu (09.12.2026): obliczenie „Profil terenu” (grupa Wysokości) z rastra wysokościowego: linia łamana przez punkty projektu, krok (najwyżej 20 tys. próbek, przy dłuższej linii krok rośnie), wysokości z najwyższego widocznego rastra z danymi, tabela wierzchołków (miara bieżąca, H, spadek do następnego), wykres SVG z przerwami poza rastrem, wyniki (najniżej, najwyżej, różnica, spadek średni, największy między próbkami), raport z próbkami (najwyżej 200) i rysunkiem. Sprawdzone w przeglądarce na NMT Krakowa.
- eksport DXF (09.12.2026, `koncepcja_rustgis.md` p. 2): `pikieta-io::dxf` (R12 AC1009 z tabelą warstw, `$INSUNITS` metry, `$DWGCODEPAGE ANSI_1250`, tekst w Windows-1250, bo GDAL nie rozumie `\U+XXXX` w R12; POINT, TEXT z wyrównaniem 1–9 jak klawiatura numeryczna, POLYLINE 2D/3D z zamknięciem; nazwy warstw do 31 znaków bez polskich liter); tablica Windows-1250 przeniesiona do `pikieta-core::cp1250` (dekodowanie GML i kodowanie DXF). Punkty: warstwy PUNKTY, NUMERY, WYSOKOSCI, KODY, Z z wysokości. GML: `GmlDocument::to_dxf` (klasy na osobnych warstwach z kolorami, wieloboki jako zamknięte linie, etykiety na warstwach `_OPIS` gdy obiekt nie ma tekstu kartograficznego, teksty `PrezentacjaGraficzna` z obrotem i wyrównaniem na warstwie OPISY, ukryte klasy pominięte, przeliczenie do układu projektu), w WASM, wątku roboczym i Tauri (`gml_dxf`), przykład `gml_dxf`. Interfejs: grupa DXF na karcie Projekt (punkty, warstwa GML, skala opisów 1:250–1:5000), przycisk DXF w widoku warstwy. Sprawdzone: GDAL czyta punkty, polskie litery i 1000 działek z WFS; przeliczenie w przeglądarce.
- import DXF (09.12.2026): `pikieta-io::dxf_read::dxf_to_gml` zamienia DXF tekstowy (każda wersja; UTF-8 albo Windows-1250; binarny odrzucany z wyjaśnieniem) na GML 3.2 w układzie projektu, który wczytuje się jak każda warstwa GML (mapa, tabela, identyfikacja, eksport). Obiekty: POINT, LINE, LWPOLYLINE i POLYLINE (łuki z `bulge` odcinkami co 5°, zamknięte jako wieloboki), CIRCLE, ARC, TEXT, MTEXT (formatowanie usunięte, `\U+XXXX`, `%%c/%%d/%%p`), INSERT (punkt z nazwą bloku, bez zawartości bloku), HATCH (obrysy z linii łamanych, odcinków i łuków, otwory); pozostałe typy liczone w podsumowaniu. Klasa = warstwa DXF, atrybuty warstwa, typ, tekst, z, kąt; `tekst` jest kluczem etykiety. W WASM (`dxf_to_gml` z opisem po polsku), w desktopie bajty przez `raster_read` (dopuszcza `.dxf`); okna wyboru plików GML przyjmują DXF. Przykład `dxf_gml`. Sprawdzone: 1000 działek z DXF zapisanego przez GDAL (HATCH) w 0,12 s, obieg eksport → import punktów z polskimi literami.
- arkusze kalkulacyjne (09.12.2026, `koncepcja_rustgis.md` p. 4): import wykazu z .xlsx i .ods. `calamine` w WASM sprawdzony i wycofany (moduł z 0,65 do 1,42 MB przez tablice stron kodowych), zamiast tego `sheets.ts`: archiwum ZIP rozpakowywane przez `DecompressionStream` przeglądarki, XLSX (skoroszyt, relacje, wspólne napisy, komórki z adresami) i ODS (`content.xml`, powtórzenia kolumn i wierszy z limitem) jako tekst z tabulatorami, dalej zwykły odczyt wykazu i podgląd. Stary .xls i .xlsb odrzucane z wyjaśnieniem. Sprawdzone w przeglądarce na plikach z LibreOffice.
- Shapefile (09.12.2026, `koncepcja_rustgis.md` p. 3): `pikieta-io::shp::shp_to_gml` (własny odczyt SHP: punkty, wielopunkty, linie, wieloboki, warianty Z i M, wieloboki grupowane po kierunku pierścieni z otworami, limity dla uszkodzonych plików; DBF z typami i stroną kodową z CPG, inaczej UTF-8 albo Windows-1250; układ z PRJ: kod EPSG, parametry PL-1992, PL-2000 stref 5–8, UTM 33–35, WGS 84, inaczej układ projektu) → GML 3.2 jako warstwa. Etykieta obiektu bez znanego klucza: pierwsze pole zaczynające się od `numer`, `nazwa`, `nr_`, `name` (np. `NUMER_DZIA` z DBF). Import warstw przyjmuje wiele plików naraz: GML, DXF, SHP (w przeglądarce z .dbf/.prj/.cpg wybranymi razem, w desktopie dociągane obok), ZIP (każdy SHP, GML i DXF w środku jako warstwa; rozpakowanie `unzipBytes` przeglądarki). Przykład `shp_gml`. Sprawdzone: Shapefile z GDAL w UTF-8/PL-1992 i Windows-1250/PL-2000 (także z ZIP) w przeglądarce, 1000 działek bez błędów, etykiety z numeru działki.
- serwer MCP (09.12.2026, `koncepcja_rustgis.md` p. 11): `pikieta mcp` (moduł `mcp.rs` w `pikieta-cli`, JSON-RPC 2.0 w wierszach przez stdin/stdout, protokół z klienta albo 2025-06-18). Narzędzia: przelicz_uklad, na_geodezyjne, na_plaskie, azymut_dlugosc (ze skalą i długością na elipsoidzie), pole (z polem na elipsoidzie), biegunowe, ciag_poligonowy (odchyłki kątowa, liniowa, względna), transformacja (Helmert, afiniczna, m0, odchyłki, Hausbrandt), wciecie_liniowe, przeciecie_prostych, czytaj_wykaz. Błędy obliczeń jako wynik z `isError` (model może poprawić dane), wynik także w `structuredContent`. Instrukcja w README. Sprawdzone testami i sesją przez stdin. Rejestr poleceń w interfejsie (p. 10) odłożony: serwer MCP woła rdzeń bezpośrednio.
- wczytywanie formatów wymiany (09.12.2026): nowy crate `pikieta-formats` (wspólny model obiektów, zapis jako GML w układzie projektu, przeliczenie z WGS 84 albo innego układu PL); GeoJSON (kolejność atrybutów z pliku, dawne pole `crs`), KML (foldery jako klasy, ExtendedData/SchemaData), KMZ (rozpakowanie w przeglądarce), GPX (wpt, rte, trk z segmentami), CSV z kolumną WKT (WKT 2D/Z/M, także CURVEPOLYGON, MULTISURFACE, MULTICURVE z odcinkami; zapis WKT do eksportu). `pikieta_crs::guess_epsg`: układ z wielkości współrzędnych (PL-2000 ze strefą, PL-1992, WGS 84 w granicach Polski) dla CSV, DXF i Shapefile bez PRJ. Etykieta: pola `numer…` przed `nazwa…`. Import przyjmuje te formaty także z ZIP; desktop czyta je przez `raster_read`. WASM 744 KB. Sprawdzone: pliki GDAL w każdym formacie w rdzeniu i w przeglądarce (KMZ, GPX ze śladami).
- GeoPackage (09.12.2026): `pikieta-formats::wkb` (WKB OGC/ISO/EWKB z Z/M/SRID, krzywe CircularString, CompoundCurve, CurvePolygon, MultiCurve, MultiSurface z łukami zamienianymi na odcinki co 5°, zapis WKB, blob GeoPackage z nagłówkiem i zasięgiem) i `gpkg` (cecha `gpkg`, `rusqlite` z SQLite w C, tylko natywnie): lista warstw z `gpkg_geometry_columns`/`gpkg_contents`/`gpkg_spatial_ref_sys`, odczyt z filtrem prostokąta przez R-tree (bez indeksu po wierzchołkach), limit 1 mln obiektów. Tauri: `gpkg_layers`, `gpkg_convert` (GML do katalogu podręcznego aplikacji, otwierany jak plik GML). Interfejs: `GpkgDialog` (warstwy, obszar: widok mapy albo całość, ostrzeżenie przy dużych). Sprawdzone w rdzeniu: GPKG z GDAL (krzywe), paczka opendata powiatu 1209. GeoParquet odłożony (pliki województw po kilkaset MB, wymaga osobnego odczytu z filtrem).
- eksport warstw, rdzeń (09.12.2026, w toku): `pikieta-formats::from_gml` (warstwa GML → model w układzie docelowym, z WGS 84, bez ukrytych klas), `export` (GeoJSON, KML z folderami klas, GPX, CSV z WKT, Shapefile w ZIP z podziałem na punkty/linie/wieloboki, PRJ, CPG UTF-8, własny zapis ZIP z CRC32), `export_layer`. Testy przez ponowny odczyt. Do zrobienia: wiązania WASM/Tauri, okno wyboru formatu w widoku warstwy, zapis GeoPackage (desktop), potem edycja geometrii GML.
- jednostki TERYT z ULDK (09.12.2026): `findUnit` (przybliżanie w EZiUDP, obszar „jednostka” w „Pobierz dane GUGiK”) i jednostki w punkcie („Z mapy” w EZiUDP, `unitsAtPoint`) korzystają z ULDK (`GetVoivodeshipById`, `GetCountyById`, `GetCommuneById`, `GetRegionById`, `GetCommuneByXY`, zasięg `geom_extent` w EPSG:2180) zamiast WFS PRG: ULDK ma CORS, więc działa też w przeglądarce, i odpowiada szybciej. Wcześniej wybrano WFS PRG za wtyczką bez sprawdzenia CORS ULDK. WFS PRG zostaje tylko do pobierania granic jako danych. Jednostka ewidencyjna: ULDK zwraca całą gminę (prostokąt większy, dane i tak zawęża filtr identyfikatora). Sprawdzone w przeglądarce dla wszystkich poziomów.
- wyszukiwarka nad mapą (21.12.2026, `koncepcja_eksplorerwfs.md` p. 1): `search.svelte.ts` rozpoznaje zapytanie: pełny identyfikator działki (ULDK `GetParcelById` z obrysem WKT), „obręb numer” (`GetParcelByIdOrNr`, do 10 działek z obrysami) razem z adresami, TERYT (`findUnit`), adres i miejscowość (UUG `GetAddress`, punkt w PL-1992). `SearchBox` obok przycisku Warstwy, wynik przybliżany i wyróżniany warstwą mapy (`showSearch`, WKT z EPSG:2180), adres jako punkt projektu. Sprawdzone w przeglądarce.
- OGC API GUGiK (21.12.2026, `koncepcja_eksplorerwfs.md` p. 2–3): w „Pobierz dane GUGiK” zbiory `ogc` (prg_ad: PunktAdresowy, Ulica; PRG: granice od województw do obrębów; PRNG: NazwaGeograficznaRP) pobierane w CRS84 (serwer nie przyjmuje `crs`/`bbox-crs` 2180, zwraca najwyżej 100 na stronę), strony przez `offset` po 6 naraz (odnośniki `next` wskazują `ogcapitest`), bez powtórzeń po `id`, zamiana na GML w układzie projektu (`convert_layer`); działa w przeglądarce (CORS). W katalogu: punkty adresowe i ulice (OGC API), RCN WMS, K-GESUT WMS. `oapifQuery` przepina odnośnik `next` z obcym hostem na host zapytania. Zastępuje pominięte adresy KIN.
- osie WFS i statystyki warstw (21.12.2026, p. 3 i 6): `WmsService.axis` (`auto`, `en`, `ne`) dla dodanych usług WFS: ręczne ustawienie wyłącza zgadywanie (zamiana BBOX i współrzędnych), wybór w panelu warstw, klucz przebudowy nakładki obejmuje osie. `offerStats` (WFS: `RESULTTYPE=hits` i DescribeFeatureType; OGC API: `numberMatched` i atrybuty pierwszego obiektu) w oknie „Usługa z adresu” przy warstwach, w tle po 4, do 40 warstw, razem z układami.

Następne według briefu: „Zapisz wynik”, wklejanie obserwacji w tachimetrii. Następne z usług sieciowych (`koncepcja_uslugi_sieciowe.md`): OGC API Tiles i Maps, kafle wektorowe, WCS (pobranie pliku); sprawdzenie modułów 1–5 w oknie desktopowym.
- tabela atrybutów nakładek i zaznaczanie obszarem (21.12.2026, `koncepcja_eksplorerwfs.md` p. 7–8): `OverlayTable.svelte` jako karta `ov:<id>` w dolnym panelu; `MapHandle.overlayRows/setOverlaySelection/zoomToOverlay/overlayExport` (identyfikator obiektu to `getUid` OpenLayers), `setShapeTool` (OL Draw: prostokąt, wielobok, okrąg → wielobok 96 boków) z testem dotykania w `shapehit.ts` (wierzchołki, zawieranie, przecięcia krawędzi) dla nakładek i GML (`GmlMapLayers.keysIn`). `OverlayEntry.where` (warunki) trafia do `WmsService.where`: WFS `FILTER` (FES 2.0 / Filter 1.1, BBOX w filtrze), OGC API parametry pól z powrotem bez nich po 400; zawsze także filtr po pobraniu (`matches`). Stronicowanie liczy obiekty przed filtrem.
- kontrola działek i eksport warstwy (21.12.2026, `koncepcja_eksplorerwfs.md` p. 13–14): `pikieta-formats::quality` (wzorzec i powtórzenia identyfikatora, kompletność pól, poprawność OGC: liczba wierzchołków, zerowa powierzchnia, samoprzecięcia, otwory poza obrysem; duplikaty geometrii po wierzchołkach do tolerancji; nakładanie: przecięcia krawędzi wewnątrz obu albo punkt brzegu jednego głęboko w drugim, przegląd par po osi wschodniej; luki: krawędzie po podziale w wierzchołkach sąsiadów, znoszone parami przeciwnych kierunków, składane w pierścienie z najostrzejszym skrętem w prawo, pierścień zgodny z ruchem wskazówek zegara to luka), `neighbours`. `GmlDoc.export/quality_json/neighbours` w WASM, `gml_export/gml_quality/gml_neighbours` w Tauri, `engine.exportAs/quality/neighbours`; `QualityCheck.svelte` w panelu warstwy, znaczniki `showMarks`, „Zapisz jako…” (`exportLayerAs`). WASM 744 → 890 KB (kod eksportu).
- pomiar, druk, odnośnik (21.12.2026, `koncepcja_eksplorerwfs.md` p. 4, 9, 10): `measure.svelte.ts` (opis z `lineReduction`/`polygonArea` rdzenia), `MapHandle.setMeasureTool` (OL Draw z opisem tekstowym, warstwa z 42), podziałka `ScaleLine`; `print.svelte.ts`: klasa `printing` na `body` ustawia mapę na 277×190 mm (`refreshSize` czeka na `rendercomplete`), nagłówek `.printhead`, `@media print` ukrywa resztę, powrót po `afterprint` albo pierwszej czynności; `viewlink.svelte.ts`: `?widok=E,N,rozdzielczość,EPSG&podklad=&warstwy=&uslugi=` (usługi z adresu jako JSON w base64url), odczyt przy starcie i z wyszukiwarki, `setViewState`.
- formaty GIS (21.12.2026): `fb.rs` (najprostsze FlatBuffers: odczyt tabel i zapis od przodu z vtable przed tabelą), `fgb.rs` (FlatGeobuf: odczyt z drzewem R albo bez, krzywe zagęszczane, typy kolumn; zapis bez indeksu, typy pól z wartości, zera wiodące jako tekst), `codec.rs` (Snappy w obie strony, GZIP i zlib przez `miniz_oxide`, ZSTD przez `ruzstd`, LZ4 surowe), `parquet.rs` (Thrift kompaktowy, strony v1 i v2, PLAIN, słownik, RLE, DELTA_*, BYTE_STREAM_SPLIT, typy logiczne: data, znacznik czasu, liczba dziesiętna; metadane `geo` z PROJJSON; zapis: PLAIN, Snappy, kolumny opcjonalne, grupy po 100 000 wierszy, pełny PROJJSON dla PL-2000 i PL-1992), `gpkg::write` (SQLite do pliku tymczasowego, nagłówek GP z prostokątem). `convert` rozpoznaje `.fgb`, `.parquet`; `export_layer`: `fgb`, `parquet`, `gpkg` (z cechą `gpkg`). WASM 890 → 1094 KB.
- edycja geometrii GML (21.12.2026): `pikieta-gml::edit`: `geometry_geojson` (GeoJSON w układzie mapy, wschód-północ), `set_geometry_geojson` (nowy element geometrii z przedrostkiem i `gml:id`/`srsName` dawnego, liczba miejsc po przecinku jak w pliku, przeliczenie odwrotne `Reproject`), `delete_feature`/`restore_feature` (węzeł zastąpiony pustym tekstem, numery obiektów stałe, `deleted` w indeksie), `copy_feature` (klon elementu member z przyrostkiem `_k<n>` w `gml:id`, przesunięcie ścieżek). WASM `GmlDoc.geometry_geojson/set_geometry/delete_feature/restore_feature/copy_feature`, Tauri `gml_geometry/gml_set_geometry/gml_feature_op/gml_index`. Dziennik zmian warstwy (`Edit`) obejmuje atrybuty, geometrię i operacje na obiektach, odtwarzany po kolei przy wczytaniu. `geomedit.svelte.ts` (stan), `MapHandle.setGeometryEdit` (Modify + Snap) i `setDrawTool` (Draw + Snap), przyciski w `GmlView`.
- układ na telefon (22.12.2026): `env.phone/landscape/touch` z `matchMedia` (szerokość do 700 px albo dotyk i wysokość do 500 px; nie sama orientacja, bo klawiatura skraca okno) i klasy na `html`. `PhoneShell.svelte`: dolny pasek i panel (`phone.sheet`, `phone.full`), poziomo z lewej; te same komponenty co na komputerze przez snippety w `App.svelte`, element mapy zostaje przy zmianie układu. `modes.svelte.ts` + `ModeBar.svelte`: jeden opis trybów mapy dla podpowiedzi i przycisków dotykowych, na czas trybu panel się chowa. `MapHandle.setPadding/ensureVisible/finishDrawing/undoVertex/setVertexRemoval`. Wstążka na telefonie jako siatka w „Więcej”.
- narzędzia mapy (22.12.2026): `ui.mapTool` = `pan`/`select`/`info` (domyślnie `info`, zapisywane) i `MapTools.svelte`; `selectAt` w `App.svelte`, `MapHandle.pickOverlay`. Poprawione gesty: OpenLayers domyślnie przesuwa mapę dopiero z fokusem (`onFocusOnly`), a `ol.css` ma `touch-action: pan-x pan-y`, więc przeglądarka przejmowała gest i `pointercancel` wyglądał jak kliknięcie (GFI przy przesuwaniu). Teraz `onFocusOnly: false`, `touch-action: none`, próg ruchu 5 px na dotyku i pomijanie kliknięcia po `pointercancel`.
- usługa zbiorcza EGiB w przeglądarce (22.12.2026): GUGiK dodał nagłówek CORS, więc działki i budynki mają `cors: true`. Bez CORS nadal: PRG i PRNG (WFS) oraz skorowidze orto, NMT i NMPT; WCS nie sprawdzano ponownie.
- EZiUDP przez API (22.12.2026): `eziudp/api.php` (JSON, `Access-Control-Allow-Origin: *`) zamiast czytania tabeli HTML z `index.php`, więc wyszukiwanie i kopia listy działają też w przeglądarce. Te same parametry i zbiory (12 025, porównane z HTML); adresy usług mają w API przedrostek rodzaju (`WMS=…`), a `service` i `request` dopisuje `serviceLink`.
- dół strony pod paskiem Chrome (22.12.2026): bez `viewport-fit=cover`; `PhoneShell` liczy `gap` (układ minus `visualViewport` albo `100svh`, do 160 px, większa różnica to klawiatura) i podnosi o niego dolny pasek, panel i skalę.

## Eksport wyników (wątek na później)

Dziś wyniki wychodzą tylko jako TXT (punkty, raport) i GML (plik źródłowy po edycji). Potrzebny eksport punktów, linii i poligonów z obliczeń (podziały, konstrukcje, pikiety) do formatów GIS i CAD:

- Shapefile (SHP z DBF i PRJ, kodowanie atrybutów),
- GeoPackage (GPKG),
- CAD: DXF (warstwy, numery i wysokości punktów jako tekst),
- GML (nowe obiekty, nie tylko zmiany pliku źródłowego).

Zgłoszone przy przeglądzie łatwości obsługi (27.11.2026), poza jego zakresem.

## Obliczenia do uzupełnienia

Porównanie z zakresem obliczeń C-Geo (instrukcja użytkownika, tomy I i II, oraz wykaz zmian 2013–2022; pliki są tylko lokalnie, w folderze `inspiracje/` wyłączonym z repozytorium). Pikieta ma dziś: azymut i długość, metodę biegunową, rzutowanie na prostą i punkty z domiarów, wcięcie liniowe, przecięcie prostych i kierunków, pole ze współrzędnych z redukcją na elipsoidę oraz przeliczenia PL-2000/1992/UTM.

Etap 4a, obliczenia terenowe (kolejność według potrzeb w codziennej pracy):

- ciąg poligonowy: dwustronnie nawiązany, zamknięty, wiszący; odchyłki kątowa i liniowa z dopuszczalnymi, wyrównanie przybliżone, redukcje odwzorowawcze długości;
- tachimetria: stanowisko z orientacją na jeden lub kilka punktów, XYH pikiet, redukcje (odwzorowawcza, na poziom odniesienia, krzywizna i refrakcja), średnia z dwóch położeń lunety;
- tyczenie: elementy biegunowe (kąt lub azymut i odległość) ze stanowiska z orientacją, także dla wielu punktów naraz, z raportem;
- wcięcia: wstecz (z trzech punktów), kątowe w przód z kątów pomierzonych na stanowiskach, kombinowane, wcięcie z wyrównaniem przy nadliczbowych obserwacjach, przestrzenne wcięcie w przód (XYH);
- konstrukcje: prosta prostopadła, równoległa, pod zadanym kątem lub azymutem, przecięcie prostej z okręgiem, punkt ukryty (pomiar mimośrodowy), punkty na łuku kołowym (ze spadkiem), podział odcinka;
- transformacje płaskie: Helmerta (podobieństwa), afiniczna, z korektą Hausbrandta, raport odchyłek na punktach dostosowania;
- pola: wyrównanie pól (działka i użytki, rozrzucenie odchyłki), wykaz zmian danych ewidencyjnych na podstawie GML EGiB;
- podział działki na zadaną powierzchnię: równolegle do boku, z punktu, na równe części, z powtarzaniem kryterium;
- uśrednianie współrzędnych i porównanie dwóch zbiorów punktów (odchyłki, także z weryfikacją atrybutów, np. kodu);
- redukcja długości: odwzorowawcza i na poziom terenu jako osobne zadanie (rdzeń już to liczy).

Etap 4b, wysokości, wyrównanie i dane z instrumentów:

- niwelacja techniczna: ciąg nawiązany i zamknięty, punkty pośrednie, odchyłka dopuszczalna; później niwelacja precyzyjna (łaty, poprawki temperaturowe);
- transformacje wysokości (Kronsztadt86 ↔ EVRF2007, geoida PL-geoid) i przestrzenna 3D (7 parametrów, PL-2000 ↔ XYZ ETRF); wymagają siatek, razem z układem 1965;
- wyrównanie ścisłe metodą najmniejszych kwadratów: sieci poziome, wysokościowe i 3D/GNSS, wyrównanie swobodne, błędy średnie, elipsy błędów, wykrywanie błędów grubych;
- dziennik kątów i boków: obserwacje z instrumentów (średnie z serii, redukcje), import do ciągów, tachimetrii i wyrównania;
- dziennik pomiarów RTK/RTN: uśrednianie powtórzeń, przyrosty, kontrola na punktach osnowy, dopasowanie do osnowy lokalnej.

Etap 7, numeryczny model terenu i zastosowania specjalistyczne (po wydaniu 1.0):

- model TIN z punktów XYH i linii nieciągłości, pole powierzchni 3D, objętości (mas ziemnych, między dwoma modelami, do płaszczyzny), warstwice, przekrój pionowy, rzutowanie punktów na model, mapa spadków;
- trasy: proste, łuki kołowe, klotoidy, łuki koszowe, łuki pionowe, kilometraż, punkty dodatkowe i kontrolowane, przekroje poprzeczne;
- rzutowanie pomiarów liniowych na dane projektowe (kontrola realizacji, inwentaryzacja);
- pomiary torów suwnicowych (wpasowanie, odchyłki, wykresy);
- kalibracja (wpasowanie) rastra na mapie.

Poza zakresem obliczeń, ale z tych samych instrukcji: kontrola spójności i topologii mapy, transformacja całej mapy, przecięcie warstw.

## Ryzyka

- **Zakres GML**: rozrośnie się bez twardych profili i prawdziwych plików testowych z ośrodków.
- **Wiarygodność wyników**: geodeta musi dostać to samo co w uznanym programie, stąd testy porównawcze od początku.
- **Inne usługi WMS/WMTS** (KIEG, GESUT): nagłówki CORS trzeba sprawdzić osobno dla każdej.
