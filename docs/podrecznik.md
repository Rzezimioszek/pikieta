# Podręcznik Pikiety

[English version](manual.md)

Pikieta to kalkulator geodezyjny z mapą i narzędziami GIS. Działa w przeglądarce, na Windows, Linux i Androidzie.

| | Przeglądarka | Komputer |
|---|---|---|
| Obliczenia, mapa, warstwy, analizy, wydruki do PDF | tak | tak |
| Duże pliki | wczytywane do pamięci; GML do ok. 500 MB | czytane z dysku |
| Zapis zmian wprost w GeoPackage i GML | nie, eksport do nowego pliku | tak |
| Geobazy Esri, DGN i inne formaty przez GDAL | nie | tak, gdy w systemie jest QGIS albo GDAL |
| Usługi, które nie zezwalają na dostęp ze stron | nie | tak |

Plik GML zajmuje w przeglądarce ok. 4 razy tyle pamięci, ile ma na dysku. Gdy się nie zmieści, sam albo razem z wczytanymi warstwami, program mówi o tym i go nie wczytuje.
Limit zależy od pamięci urządzenia, a na telefonie jest niższy. Gdyby program zamknął się mimo to w trakcie wczytywania, po ponownym otwarciu pominie tę warstwę: zostanie na liście z przyciskiem **Wczytaj do pamięci**.

Dane zostają na urządzeniu. Do sieci trafiają tylko zapytania do włączonych usług mapowych i wyszukiwarki.

## Pierwsze kroki

1. Na ekranie startowym otwórz przykład **Pomiar działki** albo wczytaj własny wykaz: karta **Projekt**, **Wczytaj**.
2. Wybierz układ współrzędnych na karcie **Mapa**. Na liście są układy polskie, a „Inny układ…” przeszukuje bazę EPSG.
3. Obliczenie otwiera **Ctrl+K**. Wynik dodasz do punktów albo do raportu.
4. Projekt zapisuje **Ctrl+S** do pliku `.pikieta`. Zmiany cofa **Ctrl+Z**.

W całym programie **X to północ, Y to wschód**, kąty są w gradach, a długości w metrach.

### Układ 1965

W wyszukiwarce układów wpisz `1965`. Bez dodatkowych danych przeliczenie ma dokładność ok. 1 m. Żeby uzyskać ok. 2 cm, pobierz
program TRANSPOL 2.06 ze [strony GUGiK](https://www.gov.pl/web/gugik/modele-danych), rozpakuj go i w tym samym oknie wskaż plik
`PL_grid_001.bin` z katalogu `PROGRAMY`. Plik zostaje na Twoim komputerze. Regulamin TRANSPOL-u dopuszcza użytek niekomercyjny.
Wyniki są w PL-ETRF2000; dla starych opracowań w PL-ETRF89 zmień układ odniesienia w tym oknie.

### Współrzędne i skala

Na telefonie i na tablecie trzymanym pionowo mapa zajmuje cały ekran, a panele wysuwają się od dołu. Tablet trzymany poziomo ma taki układ jak komputer.

W lewym dolnym rogu mapy są zawsze współrzędne kursora (bez kursora, np. na tablecie: środka widoku) i skala. Kliknięcie otwiera menu:

- **Wskaż na mapie i kopiuj współrzędne**: następne kliknięcie mapy kopiuje współrzędne tego miejsca, z wysokością, gdy wczytany jest raster wysokościowy.
- **Kopiuj współrzędne środka widoku** i **Kopiuj zasięg widoku (bbox)**.
- **Przejdź do współrzędnych albo zasięgu…**: dwie liczby to punkt (opcjonalnie w podanej skali), cztery to zasięg. Okno pokazuje, jak odczytało tekst. Stopnie z mapy internetowej (szerokość, długość) przelicza samo.
- **Przejdź do współrzędnych ze schowka**: to samo okno z tekstem ze schowka.
- **Kolejność**: X Y (północ, wschód, jak w geodezji) albo E N (wschód, północ, jak w GIS). Zasięg w kolejności E N kopiuje się z przecinkami, tak jak przyjmują go QGIS i GDAL.

## Warstwy

**Projekt → Wczytaj warstwę** otwiera GML (EGiB, GESUT, BDOT500), GeoPackage, Shapefile, GeoJSON, DXF, DWG, KML, GPX, FlatGeobuf, GeoParquet, MapInfo i CSV z WKT, także w archiwum ZIP. Shapefile składa się z kilku plików. Wersja na komputer sama bierze te, które leżą obok `.shp`. Przeglądarka widzi tylko wskazane pliki, więc gdy wybierzesz sam `.shp`, kliknij **Wskaż folder**, a program dobierze resztę. Gdy GeoPackage ma kilka warstw, program pyta, które wczytać; **Zaznacz wszystkie** wybiera całą listę.

Rysunki DWG (AutoCAD 2000–2018 i nowsze) otwierają się tak jak DXF: każda warstwa rysunku to klasa z polami typ, tekst,
wysokość i kąt. Bloki są rozkładane na ich zawartość, a ściany 3D, siatki i kreskowania stają się wielobokami z wysokościami.
Bryły ACIS (3DSOLID, REGION, BODY, SURFACE) czyta tylko wersja na komputer: zamienia je na trójkąty z dokładnością 1 cm i
pokazuje w widoku 3D. W przeglądarce takie bryły są pominięte z uwagą. Powierzchni Civil 3D (AECC_TIN_SURFACE) Pikieta nie
czyta: wyeksportuj ją w Civil 3D do LandXML i wczytaj plik XML.

Pliki możesz też **przeciągnąć na okno programu**, kilka naraz: warstwy, rastry, modele i skany wczytają się jak z przycisku **Dodaj plik**, wykaz współrzędnych (`txt`, `csv`, `xlsx`, `ods`) otworzy podgląd punktów, a `.pikieta` cały projekt.

**Zmień nazwę** (ołówek w ustawieniach warstwy albo prawy przycisk myszy) zmienia nazwę na liście: warstwy z pliku, usługi, rastra i grupy. Plik na dysku zostaje bez zmian.

Rastry (GeoTIFF, siatka ASCII, ortofotomapa EWMAPY `.evr`) i chmury punktów (LAS, LAZ, E57, PLY) wczytuje przycisk **Dodaj plik** w panelu **Warstwy**: ten sam dla warstw, rastrów, chmur i modeli 3D, bo program sam rozpoznaje format (można wskazać kilka plików różnych rodzajów naraz). GeoTIFF i COPC można też otworzyć spod adresu. Ortofotomapę EVR zapiszesz jako GeoTIFF (te same kafle, bez utraty jakości, z układem i maską przezroczystości), a zdjęcie GeoTIFF jako EVR: we właściwościach rastra, część **Zapis w innym formacie**. Operacje (przycięcie, przeliczenie układu) działają na GeoTIFF.

**Cięcie na kafle** (we właściwościach rastra): podaj bok kafla w metrach i kliknij **Pokaż siatkę**. Kwadraty pojawią się na mapie jako
warstwa: zbędne zaznacz (na mapie albo w tabeli) i usuń, a zaznaczone możesz zmniejszyć, zostają kwadratami od lewego górnego rogu.
**Tnij** zapisuje każdy kafel jako osobny GeoTIFF: na komputerze do wybranego folderu, w przeglądarce w archiwum ZIP.

We właściwościach rastra, w części **Kolory przezroczyste**, wybierzesz kolory, których nie widać, np. białe albo czarne
tło skanu. **Wskaż kolor na mapie** bierze kolor spod kliknięcia. Tolerancja (0–255) mówi, o ile każda składowa może się
różnić. Dla zdjęć JPEG zostaw kilka jednostek, bo kompresja zmienia barwy.

**Maski** ukrywają część rastra. Maska to wieloboki: narysowane (**Narysuj wielobok**, **Narysuj prostokąt**) albo wzięte z
obiektów zaznaczonych na mapie (**Z zaznaczonych wieloboków**). Każda maska ukrywa wnętrze wieloboków albo wszystko poza
nimi; przy kilku maskach „poza” widać to, co leży w którejkolwiek z nich. Maskę wyłączysz polem wyboru. Kolory i maski działają na
mapie i na wydruku i zapisują się z projektem. Nie zmieniają pliku, a operacje (spadki, przycięcie) liczą się z całego rastra.

**Obrys widocznych pikseli** (pod maskami) robi z pikseli, które nie są przezroczyste, nową warstwę wieloboków, np. do zapisu w DXF albo GeoPackage. Przezroczyste plamki w środku mniejsze niż podana wielkość wypełniają się, a takie same samotne wyspy pikseli znikają. **Dokładność** to bok piksela obrysu: większa daje mniej wierzchołków. Krawędzie idą po schodkach pikseli; gładsze da narzędzie **Uproszczenie**.

Kolejność warstw zmienisz, przeciągając je w panelu. Kliknięcie nazwy pokazuje właściwości: styl, filtr, etykiety i eksport. Styl wczytasz też z pliku QML albo SLD.

Symbol ma **gotowe wzory**: droga z obwódką, tory, ogrodzenie, skarpa z kreskami po jednej stronie, granica, szraf, krata i kropki. Każdy da się potem zmienić: własny wzór kresek
(kreska i odstęp w pikselach, np. `8 3 2 3`), obwódka, kreski w poprzek i szraf z kątem, odstępem i grubością. Kreski skarpy idą w prawo, patrząc zgodnie z kierunkiem linii;
stronę zmienisz w ustawieniach. Etykiety linii mogą biec wzdłuż nich. **Analiza → Mapa cieplna** robi z punktów raster ich gęstości.

**Znaki punktów** wybierzesz przy **Punkt**: kształty, biblioteka znaków (drzewo, hydrant, studzienka, słup, punkt osnowy, strzałka…) albo własny plik SVG lub PNG.
Kolory z symbolu działają na znaki z biblioteki i na pliki SVG z QGIS. Wielkość punktu i grubość linii może być w pikselach albo **w metrach w terenie**, np. korona drzewa.

**Właściwości z danych** (karta **Styl**) biorą wielkość, obrót, kolor i grubość z pola albo wyrażenia, osobno dla każdego obiektu: `"dn" / 100` pogrubia przewody według średnicy,
a pole z azymutem obraca strzałkę. Obrót jest w stopniach w prawo od północy; azymut w gradach pomnóż przez 0,9. Te ustawienia i znaki zapisane w pliku wczytują się też z QML.

**Wykres** (karta **Styl**) pokazuje na obiektach koło albo słupki z kilku pól liczbowych lub wyrażeń. Koło ma stałą wielkość albo pole proporcjonalne do sumy części, a słupki wspólną skalę w całej warstwie.
Puste wartości nie są rysowane, w kole także ujemne. Kolory i skala trafiają do legendy, również na wydruku. Koła i słupki z projektu QGIS i z pliku QML wczytują się ze stylem.

**Przesuwaj etykiety** pozwala przeciągać opisy na mapie. Przesunięta etykieta jest zawsze widoczna, a pozostałe ją omijają. Możesz włączyć linię od niej do obiektu.
Alt i kliknięcie albo **Przywróć położenia** wraca do miejsca automatycznego. Położenia zapisują się w projekcie i działają też na wydruku.

**Widoki** (na dole panelu warstw) zapamiętują pod nazwą miejsce i skalę, włączone warstwy z ich stylem albo jedno i drugie. Kliknięcie nazwy przywraca widok,
ikona dyskietki zapisuje w nim obecny stan mapy, a Ctrl+Z cofa zmianę. Widoki zapisują się w projekcie.
Widok z warstwami wybierzesz też w edytorze wydruku, w polu **Warstwy** mapy i legendy: na jednym arkuszu mogą być dwie mapy tego samego miejsca z różną treścią.

**Powiązania z innymi warstwami** (karta **Warstwa** we właściwościach) łączą obiekty dwóch warstw po wspólnej wartości, np. działki z tabelą właścicieli z CSV po numerze działki.
Zaznaczony obiekt pokazuje na karcie **Obiekt** wszystkie powiązane, w obie strony; kliknięcie przechodzi do obiektu, a **Zaznacz powiązane** zaznacza je wszystkie.
**Dołącz pola** dokłada wybrane pola drugiej warstwy: działają jak własne w tabeli, stylu, etykietach, filtrze, zaznaczaniu i kalkulatorze, ale zmienia się je w ich warstwie.
Zmiana w drugiej warstwie widoczna jest od razu. Gdy kilka obiektów ma tę samą wartość, dołączone pola pochodzą z pierwszego. Dołączonych pól nie ma w eksporcie ani w narzędziach analizy:
przepisz je kalkulatorem do własnego pola albo użyj narzędzia złączenia, które tworzy nową warstwę.

Raster z wynikiem analizy (spadki, gęstość, zlewnie) nie jest traktowany jak teren. Przełącza to pole **to wysokości terenu** we właściwościach rastra.

Zmiana w tabeli trafia do pliku źródłowego dopiero po **Zapisz zmiany w pliku** (komputer) albo po eksporcie.
GML w Windows-1250 zapisuje się w tym samym kodowaniu. Gdy wpiszesz znak, którego w nim nie ma (np. strzałkę), cały plik będzie w UTF-8.

### Projekty QGIS

**Projekt → Otwórz** przyjmuje też projekt QGIS (`.qgz`, `.qgs`); można go również upuścić na okno programu. Pikieta przenosi warstwy z plików i usług (WMS, WMTS, WFS, OGC API Features, kafle XYZ
i wektorowe), ich kolejność, grupy, widoczność i krycie, style, etykiety, filtry, zasady pól, układ i zasięg. Pliku QGIS nie zmienia i nie zapisuje.

- Na komputerze program sam znajduje dane obok projektu. Przeglądarka ich nie widzi: kliknij **Wskaż folder** albo **Wskaż pliki**, a pasujące dobierze po nazwie.
- Gdy masz już coś na mapie, wybierasz **Dodaj do bieżącego projektu** albo **Zastąp bieżący projekt**.
- Po wczytaniu widać listę różnic. Nie przechodzą: kompozycje wydruku, złączenia, relacje, motywy mapy, barwy rastrów, warstwy tymczasowe i tabele PostGIS. Obiekty z WFS dostają jeden kolor.

### Zdjęcia z telefonu i drona

**Projekt → Zdjęcia** dodaje pliki JPEG jako punkty tam, gdzie je zrobiono. Można je też upuścić na okno programu. Tabela warstwy ma datę, kierunek, wysokość i aparat, a trójkąt na mapie pokazuje, w którą stronę patrzył aparat.
Kliknij punkt, żeby zobaczyć zdjęcie we właściwościach obiektu; kliknięcie miniatury je powiększa.

- Zdjęcia bez zapisanego położenia program wymienia w komunikacie. Komunikatory i serwisy społecznościowe zwykle usuwają położenie, więc bierz pliki wprost z urządzenia.
- Położenie z telefonu ma dokładność kilku metrów, a wysokość bywa liczona od elipsoidy. `polnoc` mówi, czy kierunek liczono od północy geograficznej, czy magnetycznej.
- Program trzyma pomniejszone kopie (do 2000 pikseli) w swojej pamięci na tym urządzeniu. Plik projektu ich nie zawiera.

### GDAL (wersja na komputer)

Geobazy Esri, DGN, OSM, JPEG 2000 i kilka innych formatów otwiera GDAL, a także łączy on z bazami PostGIS. **Pikieta go nie zawiera, trzeba go zainstalować osobno**:
najprościej razem z bezpłatnym [QGIS](https://qgis.org/download/), a na Linuksie wystarczy pakiet `gdal-bin`. Czy program go znalazł, widać na karcie **Projekt**,
w grupie **Warstwy**: przycisk pokazuje wersję GDAL albo **Brak GDAL**, a po kliknięciu katalog i sposób instalacji.

### Baza PostGIS (wersja na komputer)

Karta **Usługi sieciowe**, przycisk **PostGIS**. Potrzebny jest GDAL ze sterownikiem PostgreSQL, na przykład z instalacji QGIS.
Podaj serwer, bazę, użytkownika i hasło, wybierz tabelę i wczytaj ją całą, tylko z widocznej części mapy albo z warunkiem SQL.
Tabela trafia do pliku GeoPackage we wskazanym miejscu i tam zostają zmiany, dopóki nie zapiszesz ich w bazie. Zapamiętane hasło trzyma
systemowy magazyn haseł, a nie plik projektu.

We właściwościach warstwy, w części **Baza PostGIS**:

- **Zapisz zmiany w bazie** pokazuje, ile obiektów jest zmienionych, nowych i usuniętych, i po potwierdzeniu wysyła same zmiany. Wchodzą wszystkie albo żadna. Gdy ktoś w
  międzyczasie zmienił te same wartości, program nic nie zapisze i poda numery obiektów. Potem tabela wczytuje się od nowa.
- **Wczytaj od nowa** pobiera tę samą część tabeli jeszcze raz.
- **Zapisz jako tabelę** robi z dowolnej warstwy nową tabelę w połączonej bazie. Istniejącej tabeli nie zmienia.

Zapis zmian wymaga klucza głównego z jednej liczby całkowitej. Pola dodane w warstwie nie powstaną w bazie. Kolumn liczonych przez bazę program nie rusza.

## Kafle: MBTiles i PMTiles

**Dodaj plik** otwiera MBTiles i PMTiles. Plik z obrazami staje się rastrem, a z kaflami wektorowymi warstwą obiektów (obiekty są przecięte na granicach kafli,
a z dużego pliku program bierze mniej dokładny poziom). W przeglądarce MBTiles wczytuje się do pamięci w całości, PMTiles z obrazami kawałkami.

- **Raster jako MBTiles**: właściwości rastra, **Zapis w innym formacie → Zapisz jako MBTiles**. Mapa jest w barwach obecnego stylu, z piramidą poziomów. Taki
  plik otworzysz w telefonie (np. Locus Map, QField) i w QGIS. Mapę z usług zapisz najpierw w oknie **Mapa offline**. Kolory przezroczyste i maski nie przechodzą do pliku.
- **Warstwa jako kafle wektorowe**: **Zapisz jako… → Kafle wektorowe MBTiles** albo **PMTiles**. Współrzędne są zaokrąglone (program podaje, do ilu metrów), więc to
  plik do oglądania, a nie do przekazywania danych.

## Edycja obiektów w usłudze WFS (WFS-T)

Usługę, która na to pozwala (np. GeoServer), możesz edytować jak zwykłą warstwę:

1. Przybliż mapę i otwórz tabelę usługi WFS. Przycisk z ołówkiem pobiera obiekty z widoku (najwyżej 5000, na komputerze 50 000) do nowej warstwy projektu.
2. Zmieniaj atrybuty i geometrię, dodawaj i usuwaj obiekty wszystkimi narzędziami.
3. We właściwościach warstwy, w części **Usługa WFS**, kliknij **Wyślij zmiany**. Jeśli usługa wymaga logowania, wpisz użytkownika i hasło.

Wysyłane są same różnice, w jednym zapytaniu. Przedtem program sprawdza, czy nikt nie zmienił w międzyczasie tych samych obiektów; jeśli zmienił, nic nie wysyła.
Po wysłaniu obiekty pobierają się od nowa, z numerami nadanymi przez serwer. Wysłanych zmian nie da się cofnąć z programu. W przeglądarce serwer musi zezwalać
na zapytania z innych stron (CORS), w aplikacji nie musi.

## Usługi w Polsce

Karta **Usługi sieciowe**:
- **Z katalogu**: ortofotomapa, działki, sieci uzbrojenia, plany miejscowe i inne usługi GUGiK.
- **Z katalogu → Wykaz GUGiK** (także przycisk **Usługa** w panelu warstw): pełny [wykaz usług Geoportalu Krajowego](https://www.geoportal.gov.pl/pl/usluga/wykaz-uslug/),
  ponad 400 usług WMS, WMTS, WFS, WCS, OGC API i ATOM, także geologia, lasy, środowisko, INSPIRE i dane archiwalne. Szukaj po nazwie, wybierz usługę, a potem jej warstwy.
  Wykaz jest wbudowany w program; w aplikacji na komputer odświeża go **Odśwież wykaz**. W przeglądarce część usług nie działa, bo ich serwery nie pozwalają na odczyt z innych stron.
- **Kilka usług pod jednym adresem** (np. WMS i WFS powiatu): **Razem** pokazuje ich warstwy na jednej liście, a przy każdej wybierasz **obraz** albo **obiekty**. Program sprawdza też bliźniaczy adres, w którym `wms` zamieniono na `wfs` i odwrotnie. Zaznaczone warstwy trafiają do wspólnej grupy.
- **Z adresu**: wklej adres dowolnej usługi (WMS, WMTS, WFS, WCS, OGC API, ATOM, CSW, kafle). Po sprawdzeniu **Co dodać** pokazuje warstwy, a **O usłudze** mówi, co usługa potrafi:
  stronicowanie, filtry, informacja o obiekcie, edycja, legenda, limity, formaty, układy, operacje z parametrami, dostawca, opłaty i ograniczenia. Znak ✓ oznacza, że działa, a „nie podano”, że serwer o tym milczy.
  Opis możesz skopiować albo otworzyć dokument źródłowy. Dla warstwy już na mapie ten sam opis jest w jej ustawieniach, pod ikoną informacji.
  Ikona informacji przy warstwie rozwija jej szczegóły, zanim ją dodasz: opis, zasięg, skale, w których serwer ją rysuje, podgląd obrazu i legendę, a dla WFS i OGC API pola z typami.
  Stamtąd **Przybliż** pokaże zasięg na mapie (wynik sprawdzenia czeka w oknie), a nazwę warstwy i gotowy adres zapytania skopiujesz. Pusty podgląd zwykle znaczy, że w tym miejscu nic nie ma.
- **Warstwy WFS i OGC API Features** pobierają się dla widoku mapy (od ok. 1:150 000) i zostają: po przesunięciu dochodzi tylko brakująca część. Pod nazwą warstwy widać, ile obiektów jest wczytanych i ile w widoku ma serwer.
  W ustawieniach warstwy **Sprawdź liczbę obiektów** pyta o całą usługę, **Wczytaj całą usługę** pobiera wszystko niezależnie od widoku, a na komputerze **Pobierz całą do pliku** zapisuje ją do GeoPackage, FlatGeobuf albo GeoParquet bez limitu obiektów (dwa ostatnie powstają na końcu z pliku roboczego, więc przy milionach obiektów wygodniejszy jest GeoPackage).
  Te same rzeczy wybierzesz od razu w oknie dodawania: **Tylko w zasięgu mapy** albo **Wszystkie obiekty**, stronicowanie z liczbą obiektów na stronie i wersję WFS (domyślnie najnowsza z opisu usługi). Gdy serwer nie odda jakiegoś fragmentu, reszta pobiera się dalej, a **Spróbuj dalej** dobiera tylko brakujące miejsca.
  Na mapie mieści się do 600 000 obiektów w wersji na komputer, 300 000 w przeglądarce z kartą graficzną i 50 000 bez niej: tyle pozwala pamięć jednego okna.
- **Warstwy WMS**: kilka zaznaczonych warstw dodasz jako jedną nakładkę albo **każdą osobno**, w grupie. Strzałka przy nakładce rozwija jej składowe: każdą możesz ukryć, wyłączyć dla niej informacje o obiektach
  i zmienić styl (ikona palety). Styl to jeden z nazwanych stylów serwera albo **własny**: kolor i grubość linii, wypełnienie, wielkość znaku. Własny działa, gdy serwer przyjmuje SLD (widać to w **O usłudze**), i jest jednakowy dla wszystkich obiektów warstwy.
  **Rozdziel na osobne warstwy** zamienia nakładkę na grupę. **Informacje o obiektach po kliknięciu** w ustawieniach wyłącza pytania o całą warstwę.
- **Kafle wektorowe z wyglądem autora**: wklej adres stylu (`style.json`, np. `https://tiles.openfreemap.org/styles/liberty`) albo usługi ArcGIS `…/VectorTileServer`. Mapa dostaje barwy, linie, znaki i opisy ze źródła, także w PL-2000 i na wydruku. W ustawieniach warstwy wyłączysz **Wygląd ze stylu źródła** albo samo **Tło stylu**, na przykład żeby widzieć opisy na ortofotomapie. **Czego nie odtworzono** wymienia braki (np. bryły budynków są płaskie).
- **Usługa z hasłem**: gdy serwer żąda logowania, przy adresie otwiera się **Logowanie do usługi**. To samo miejsce jest w ustawieniach warstwy. Hasło trafia tylko do tego serwera i nie ma go w pliku projektu. Na komputerze program może zapamiętać je w systemowym magazynie haseł, w przeglądarce działa do zamknięcia strony.
- **Limit obiektów** i **Czas oczekiwania** (WFS i OGC API Features, obok rozmiaru strony): ustawiasz je osobno dla każdej usługi. Puste pole znaczy brak ograniczenia.
- **Usługa nie działa w przeglądarce**: komunikat mówi, czy serwer nie odpowiada, czy działa, ale nie zezwala na odczyt ze stron internetowych (CORS). W drugim przypadku użyj wersji na komputer. Ona pokazuje w **O usłudze** także nagłówki serwera i odpowiedź na zapytanie OPTIONS.
- **Usługa w innym układzie niż mapa**: program przelicza obraz sam. Na komputerze działa to zawsze, w przeglądarce tylko wtedy, gdy serwer zezwala na odczyt z innych stron (CORS).
- **Moje usługi**: adresy zapisane przyciskiem **Zapisz adres**, bez dodawania warstwy. Mają nazwę, grupę i notatkę, a kliknięcie od razu sprawdza usługę. Listę przeniesiesz na inne urządzenie plikiem; wczytasz też połączenia
  wyeksportowane z QGIS (XML) i zwykłą listę adresów w wierszach. Nazwa użytkownika i hasło w adresie nie są zapisywane, a przy kluczu dostępu program ostrzega.
- **EZiUDP**: usługi powiatów i gmin, jak we wtyczce Power EZiUDP. Z lewej lista zbiorów z filtrem, rodzajem usługi i sortowaniem, z prawej usługi wybranego zbioru
  (dodaj, podgląd w Geoportalu, walidator, kopiuj adres). **Więcej parametrów wyszukiwania** rozwija pola organu, nazwy zbioru, tematu i rodzaju usługi. **Zestawy danych i praca bez sieci**: **Wczytaj zestaw** włącza gotową grupę usług dla jednostki, przybliża mapę i w pustym projekcie ustawia strefę PL-2000.
- **Lokalizator**: adres (UUG), działka, budynek, obręb, gmina, powiat albo województwo (ULDK); gminę i powiat znajdziesz też po nazwie miejscowości. **Co tu jest?** pokazuje
  wszystko w klikniętym miejscu. Dla wyniku: pole z geometrii (w PL-2000), współrzędne w kilku układach, punkt albo punkty załamania do projektu, obrys jako warstwa, kopiowanie
  i nawigacja w Google Maps. Ostatnie 20 wyszukiwań zostaje na liście.
- **Pobierz dane**: działki, budynki, transakcje i granice z usług zbiorczych. **Wynik** to warstwa w programie bez pliku (najszybciej) albo plik GeoPackage, FlatGeobuf, GeoParquet,
  GeoJSON, Shapefile lub oryginalny GML. Pobrane obiekty widać na mapie od razu, a większy obszar program pobiera częściami, po kilka naraz.
  Na komputerze **GeoPackage** nie ma limitu liczby obiektów: najpierw wskazujesz plik, a obiekty zapisują się w nim na bieżąco i po anulowaniu zostają. Pozostałe wyniki mieszczą najwyżej 100 000 obiektów (na komputerze 400 000).
  Dla dużego obszaru szybsza jest **gotowa paczka**. Przy działkach, budynkach i transakcjach zaznacz **Cała Polska (gotowa paczka)** albo wpisz kod powiatu lub województwa i wybierz paczkę z listy.
  Pozostałe są w grupie **Gotowe paczki** na liście danych: BDOT10k, BDOO, granice, adresy i modele 3D budynków LoD1 i LoD2.
  Na komputerze paczka trafia prosto na dysk, zerwane pobieranie wznawia się samo, a GeoPackage z działkami, budynkami albo transakcjami od razu się wczytuje. Paczki całego kraju mają od 0,4 do 17 GB
  (działki 4,6 GB): otwórz je w QGIS, bo Pikieta czyta GeoParquet w całości do pamięci. W przeglądarce paczkę pobiera przeglądarka.
  W czasie pobierania widać pasek, ilość odebranych danych, szybkość i czas, a **Anuluj** przerywa. Serwer nie zawsze
  podaje rozmiar odpowiedzi: wtedy pasek tylko się porusza, a o postępie mówi rosnąca liczba megabajtów.

Bez polskich usług działa po odznaczeniu **Polska** na dole wstążki.

### Adresy z tabeli

**Usługi sieciowe → Adresy z tabeli** zamienia wykaz adresów (CSV, Excel, ODS) na punkty. Wskaż, w których kolumnach są miejscowość, ulica, numer, kod i gmina, albo jedną kolumnę z całym adresem. Podgląd pokazuje, czego program będzie szukał.

- Pewne trafienia od razu dostają położenie. Resztę widać na liście: wybierz miejsce z podpowiedzi albo popraw adres i kliknij lupę. Kod pocztowy i gmina rozstrzygają między miejscowościami o tej samej nazwie, więc warto je mieć w tabeli.
- Gdy budynku nie ma w rejestrze, możesz wybrać **środek ulicy**. Kolumna `sposob` mówi, skąd wzięło się położenie każdego punktu.
- **Zapisz resztę (CSV)** zapisuje wiersze bez położenia z powodem. Wyszukiwanie można przerwać i dokończyć.
- Do usługi GUGiK trafiają same adresy, bez pozostałych kolumn.

### Godła arkuszy

**Usługi sieciowe → Arkusze** działa bez sieci, dla układów 1992, 2000 i 1965:
- **Znajdź po godle**: wpisz godło albo wklej całą listę, także tekst z odnośnikami lub nazwami plików (np. `77909_1385184_7.123.11.13.laz`). Program sam wyłuska godła, pokaże arkusz na mapie
  albo utworzy warstwę ze wszystkich. Pojedyncze godło możesz też wpisać w wyszukiwarkę nad mapą.
- **Siatka arkuszy dla obszaru**: sekcje w wybranej skali dla widoku mapy albo zaznaczonych obiektów, jako warstwa z godłami. Przyda się do listy arkuszy do zamówienia i do serii wydruków.
- **Arkusze wskazanego miejsca**: godła we wszystkich skalach dla miejsca z menu mapy (prawy przycisk → **Godła arkuszy**).

Strefa układu 1965 jest podpowiadana z położenia. Przy granicy stref sprawdź ją i w razie potrzeby wybierz ręcznie.

### Chmura punktów ze wskazanego miejsca

Kliknij mapę prawym przyciskiem (albo przytrzymaj palec) i wybierz **Chmura punktów stąd**. Program pokaże arkusze skaningu lotniczego GUGiK z tego miejsca, od najnowszego, z gęstością i układem wysokości.
- W wersji na komputer **Wczytaj wycinek** pobiera tylko kwadrat 50–500 m wokół miejsca, zapisuje go jako LAZ i od razu wczytuje. Zamiast np. 447 MB pobiera się kilkanaście do kilkudziesięciu MB.
- W przeglądarce serwer GUGiK nie pozwala czytać plików, więc możesz pobrać **cały arkusz** i wczytać go przez **Dodaj plik**.

Arkusz powyżej 40 MB jest czytany wybiórczo: program ocenia położenie kawałków pliku po ich początkach. W próbach brakowało średnio 0,04% punktów, a w najgorszym miejscu 3,5%.
Do dokładnych pomiarów, np. objętości, pobierz cały arkusz.

### Ortofotomapa z dawnych lat i porównanie map

- Podkład **Ortofotomapa archiwalna (wybór daty)** ma suwak od 1995 roku. Mapa pokazuje najnowsze zdjęcie zrobione do wybranej daty; biała oznacza, że starszego w tym miejscu nie ma.
  Strzałki przy suwaku przeskakują o rok. Taki sam suwak dostaje każda usługa WMS z wymiarem czasu dodana z adresu (w jej ustawieniach w drzewie warstw).
  Data trafia do projektu, zapisanych widoków, odnośnika i na wydruk.
- **Mapa → Porównanie** dzieli mapę linią, którą przeciągasz. Po drugiej stronie wybierasz inny podkład, tę samą ortofotomapę z innego roku albo zapisany widok.
  Linia może być pionowa albo pozioma, a obie mapy przesuwają się razem. Ustawienia są w panelu z prawej; ich zamknięcie kończy porównanie.

## Układ okna

- **Z lewej** są warstwy i historia obliczeń, a pod nimi **Właściwości**. Kliknięty na mapie obiekt pokazuje tam atrybuty. Szerokość panelu i podział zmienisz, przeciągając granice.
- **Pod mapą** jest tabela. Trzy przyciski nad nią: ukryj tabelę, mapa i tabela pół na pół, sama tabela. Granicę możesz też przeciągnąć. Ukrytą tabelę przywraca przycisk na mapie albo **Mapa → Tabela**.
- **Z prawej** jest wstążka z kartami. Strzałka u góry zwija ją do samych ikon. Szerokość zmienisz, przeciągając jej lewą krawędź (dwuklik przywraca domyślną); otwarte narzędzie zachowuje tę samą.
- Gdy otwarta jest warstwa z pliku, pod stałymi kartami pojawia się karta **Edycja**: rysowanie, wierzchołki, zmiana obiektów i przyciąganie. Rozpoczęcie rysowania otwiera ją samo,
  a na mapie nic wtedy nie leży: podpowiedź, zakończenie i wpisywanie wymiarów też są na karcie. Bez warstwy karta znika. Na telefonie te narzędzia są w pasku na mapie: przycisk z nazwą kształtu rozwija pozostałe kształty i zmiany obiektów, **Wymiary** wpisywanie długości i kierunku, a pinezka przyciąganie.
- Narzędzia i obliczenia otwierają się jako karta panelu z prawej, więc nie zasłaniają mapy. Strzałki w nagłówku przenoszą je do szerokiego okna nad mapą i tabelą, i z powrotem.
- Każde otwarte narzędzie ma **bąbelek** przy prawej krawędzi mapy. Kliknięcie otwiera je albo zwija. Gdy bąbelki się nie mieszczą, starsze są na liście pod **+N**, gdzie można też zamknąć wszystkie. Zamykasz je krzyżykiem albo przeciągnięciem bąbelka na kosz. Zamknięte obliczenie zostaje w historii.
- Okno narzędzia przesuniesz za nagłówek, gdy zasłania potrzebne miejsce; dwuklik odsyła je z powrotem. Przycisk ze strzałkami w nagłówku poszerza okno
  na całą mapę i tabelę (EZiUDP i pobieranie danych są szerokie od razu).
- **Układ współrzędnych** projektu zmienisz też, klikając jego nazwę na dole wstążki.
- Pasek z lewej strony mapy wybiera, co robi kliknięcie: **Przesuń**, **Zaznacz** albo **Atrybuty**. Przy **Atrybutach** wybierasz zakres: obiekty pod kursorem (gdy jest ich kilka, także z wczytanych usług, najpierw lista do wyboru, przy jednym od razu jego właściwości),
  wszystkie widoczne warstwy, wszystkie wczytane albo bieżąca warstwa. Przy szerszym zakresie okno **Informacje** pokazuje listę obiektów w klikniętym miejscu,
  pogrupowaną według warstw, z wartościami rastrów. Każdy obiekt rozwiniesz, a **Pokaż** zaznacza go i przybliża mapę. Przycisk **3D** otwiera widok 3D.
- Podkłady GUGiK to gotowe kafle (WMTS), więc wczytują się dużo szybciej niż WMS. Gdy kafle nie odpowiadają, program sam bierze WMS. **BDOT10k** po oddaleniu, a **BDOO** po przybliżeniu
  przechodzi w **Mapę podkładową**, bo ich kafle są tam puste. Do wydruku w dużej skali wybierz **BDOT10k (WMS, ostry w dużych skalach)**.
- Podkład **BDOT10k, z bliska ortofotomapa** pokazuje mapę BDOT10k do skali 1:10 000, a po większym przybliżeniu ortofotomapę standardową. Liczy się skala z paska współrzędnych; na wydruku skala mapy na arkuszu, a w mapie offline rozmiar piksela (od 2,65 m mapa, poniżej ortofotomapa).
- **Przycisk północy** w prawym dolnym rogu mapy pokazuje jej obrót (dwa palce albo Alt+Shift i przeciąganie). Kliknięcie ustawia mapę północą do góry, a przytrzymanie albo prawy przycisk myszy
  zakłada kłódkę: mapy nie da się wtedy obrócić. Tak samo ją zdejmiesz.
- Dla usługi WMS wybierzesz **format odpowiedzi** (GetFeatureInfo): w oknie informacji albo w ustawieniach warstwy, pole **Atrybuty jako**. Lista to formaty z opisu usługi, które da się pokazać: XML i GML
  jako tabela, HTML w oryginalnym wyglądzie, tekst. Wybór zapamiętuje się dla warstwy, a **Odpowiedź serwera** pokazuje surową treść.
- Adresy stron w atrybutach (np. plik do pobrania w skorowidzu) są odnośnikami: w oknie informacji, w tabeli i na karcie **Obiekt**. W polu, które można zmieniać, adres otwiera przycisk **Otwórz w przeglądarce** pod nim.
- Właściwości warstwy z pliku mają karty: **Obiekt** (atrybuty i edycja zaznaczonego obiektu; zaznaczenie przełącza na nią samo),
  **Warstwa** (zapis, układ, klasy, rysowanie), **Styl** i **Kontrola** (walidacja i kontrola jakości).
- **Kontrola przed oddaniem pliku** (warstwa GML, karta **Kontrola**, przycisk **Sprawdź plik**) pokazuje trzy rzeczy. Kliknięcie pozycji prowadzi do obiektu, a każdą poprawkę cofa Ctrl+Z:
  - **Łuki i okręgi** w EGiB, GESUT i BDOT500. Zamienisz je na łamane pojedynczo albo wszystkie naraz; **odchyłka** to największa odległość łamanej od łuku (domyślnie 1 cm). Punkty łuku z pliku zostają wierzchołkami, a pozostałe obiekty nie zmieniają się wcale.
  - **Rzędne bez obiektu**, tylko GESUT: na rzędną nie wskazuje `rzednaObiektu` żadnego obiektu. Wybierz obiekt (do 10 m, od najbliższego) i naciśnij **Powiąż**. Rzędne terenu BDOT500 nie są zgłaszane, bo mogą istnieć samodzielnie.
  - **Pole powierzchni zabudowy**: brak wartości albo różnica od pola konturu ponad 1 m² i 2%. Przycisk **Wpisz** wstawia pole konturu. Przy filarach i nawisach różnica bywa prawidłowa.
- **Zgodność ze standardem 2021** (EGiB, GESUT, BDOT500): włącz **GML 2021** obok przełącznika **Polska**, a na karcie **Kontrola** warstwy GML naciśnij **Sprawdź według schematu**. Program porówna plik ze schematami GUGiK: klasy, pola obowiązkowe i ich kolejność, słowniki, typy wartości, rodzaj geometrii i odwołania.
  - Błędy są zebrane według klasy i pola; rozwiń pozycję, żeby przejść do obiektu. Po poprawce wynik liczy się od nowa.
  - Puste pola nieobowiązkowe i odwołania do obiektów spoza pliku (częste w wycinku z ośrodka) są w **Uwagach**.
  - Wersje archiwalne obiektów są pomijane. Pliki w standardzie sprzed 2021 r. nie są sprawdzane.
- **Nowe obiekty EGiB, GESUT i BDOT500** (po włączeniu **GML 2021**): karta **Kartowanie** warstwy GML. Pusty plik utworzysz przyciskiem **Utwórz plik** w panelu **Warstwy**, z formatem **GML 2021**.
  - **Rodzaj**: wybierz bazę albo szukaj po nazwie lub kodzie znaku, np. `hydrant`, `OTKJ`. Lista pokazuje klasę i kod każdego rodzaju.
  - **Przestrzeń nazw** to początek identyfikatorów, np. `PL.PZGiK.1234.GESUT`. Program bierze ją z obiektów w pliku, a w pustym trzeba ją podać. Identyfikator i daty utworzenia nadaje sam.
  - **Pola nowych obiektów** obowiązują dla wszystkich tworzonych po kolei. Gwiazdka oznacza pole obowiązkowe; czego brakuje, można dopisać później na karcie **Obiekt**. Pole, które wskazuje na inny obiekt, wypełnia **Wskaż zaznaczony**.
  - **Rysuj na mapie** działa jak w innych warstwach: przyciąganie, współrzędne z klawiatury, kształty. Rysowanie trwa do **Zakończ rysowanie** albo Esc.
  - **Utwórz z zaznaczonych** bierze zaznaczone punkty projektu i obiekty innych warstw.
  - **Z kodów punktów**: pierwsze słowo kodu mówi, co to jest, reszta numeruje obiekty („SUWP 1”, „SUWP 2”). Kod znaku przypisuje się sam, do własnego przypisz wybrany rodzaj; program to zapamięta. Linia i wielobok powstają z punktów w kolejności z tabeli, a rzędna przejmuje wysokość punktu.
  - Karta **Obiekt** pokazuje każde pole klasy, także to, którego w pliku jeszcze nie ma, z wartościami ze słownika.
- **Zmiany do przekazania** (moduł **GML 2021**, karta **Kartowanie**): obiekty dodane, zmienione i usunięte od wczytania pliku. Kliknięcie prowadzi do obiektu, a przycisk obok odrzuca zmianę albo przywraca obiekt.
  - **Cały plik z historią** zapisuje wszystkie obiekty, a **Same zmiany** tylko te z listy. Chwila zapisu staje się początkiem nowej wersji (`startWersjaObiekt`, `wersjaId`) i końcem poprzedniej (`koniecWersjaObiekt`), a `startObiekt` się nie zmienia. Kilka poprawek tego samego obiektu to jedna nowa wersja.
  - Usunięty obiekt zostaje w pliku z datą końca wersji i obiektu. Powód usunięcia trafia do **Wykazu zmian** (CSV), nie do pliku GML.
  - **Numer operatu** wpisuje się raz: dostają go nowe obiekty i nowe wersje BDOT500 i GESUT. Nowa wersja nie ma daty przyjęcia do zasobu, bo dotyczyła poprzedniej.
  - Poprzednią wersję dołączysz albo pominiesz polem wyboru. Zależności dat są wzięte z rozporządzenia o EGiB; GESUT i BDOT500 mają te same pola, ale ich rozporządzenia nie opisują tych zależności.
  - **Eksportuj GML** i zapis w pliku źródłowym nie tworzą historii. Po zapisie w pliku źródłowym lista zaczyna się od nowa, więc plik ze zmianami zapisz wcześniej.
- **Znaki umowne** (moduł **GML 2021**, karta **Kartowanie**): obiekty EGiB, GESUT i BDOT500 mają na mapie i w wydruku znaki z załącznika nr 4 do rozporządzenia Dz.U. 2021 poz. 1385.
  - **Skala mapy** „jak widok” dobiera znaki i widoczność obiektów do skali na ekranie. Stała skala, np. 1:500, pokazuje rysunek w wielkości z arkusza. Obiekt, którego rozporządzenie nie przewiduje w danej skali (np. przewód w 1:5000), ma wtedy znak uproszczony, tak samo jak wszystkie przy większym oddaleniu. Przy stałej skali takich obiektów nie widać, jak na arkuszu. Wydruk zawsze używa skali arkusza.
  - **Przesuń opisy** i **Obróć opisy**: przeciągnij opis na mapie. Zapisuje się w pliku jako `PrezentacjaGraficzna`, Ctrl+Z cofa, a Alt+klik przywraca opis automatyczny.
  - **Zapisz opisy w pliku** zapisuje położenie automatycznych opisów zaznaczonych obiektów, a bez zaznaczenia całej warstwy.
  - Kreski skarpy wymagają punktów `poczatekGorySkarpy` i `koniecGorySkarpy`, a kierunek schodów pola `poliliniaKierunkowa`. Bez niej stopnie układają się według dłuższego boku.
  - Styl ustawiony przez Ciebie na karcie **Styl** ma pierwszeństwo przed znakiem. Mapa HTML i legenda pokazują znaki uproszczone. Osnów i granic administracyjnych nie ma w tych trzech bazach.
- **Relacje obiektów GML** (moduł **GML 2021**):
  - **Podziel** (karta **Edycja**): zaznacz działkę, przewód albo inny obiekt liniowy lub powierzchniowy i narysuj linię od granicy do granicy. Części dostają nowe identyfikatory i skopiowane atrybuty, a pierwotny obiekt kończy się w chwili zapisu pliku ze zmianami. Punkty graniczne i rzędne zostają przy części, na której leżą, a budynki i inne obiekty wskazują na właściwą część. Budynek stojący po obu stronach linii wskazuje na obie działki. Sąsiedzi dostają wierzchołki w miejscach podziału, o ile **Wspólne** nie jest wyłączone.
  - Po podziale popraw to, czego program nie wie: numery działek, pole ewidencyjne, użytki i nowe punkty graniczne na linii podziału. Obiektów wieloczęściowych i z łukami nie podzieli.
  - **Z położenia** przy polu odwołania wskazuje obiekty pasujące miejscem: punkty graniczne na wierzchołkach działki, działkę pod budynkiem, budynek bloku.
  - Nowa rzędna GESUT, która leży na obiekcie (do 5 cm), od razu się z nim wiąże. O pozostałych program mówi, a powiążesz je na karcie **Kontrola**.
  - Przed usunięciem obiektu, na który wskazują inne, program pyta. Odwołania bez celu są potem na liście w **Zmianach do przekazania**, z przyciskiem **Usuń puste odwołania**.
  - **Nowy jak zaznaczony** nadaje kopii własny identyfikator.
- Panele, okna, karty i warstwy pojawiają się i znikają płynnie, a widok 3D zaczyna się z góry, jak mapa, i przechyla.
  **Projekt → Wygląd → Karta graficzna** pokazuje, która karta rysuje mapę. W przeglądarce program pyta o zgodę przy pierwszym uruchomieniu. Przy **oszczędzaj** warstwy z usług rysuje procesor, a pliki i widok 3D karta w trybie oszczędnym (od następnego uruchomienia).
  Na Windows **Kolor programu** jest domyślnie kolorem przewodnim systemu, w razie potrzeby przyciemnionym albo rozjaśnionym, żeby napisy były czytelne. **Pikiety** przywraca kolor programu.
  **Projekt → Wygląd → Animacje** ma trzy ustawienia: **płynne**, **płynne, bez rozmycia tła** (gdy przesuwanie mapy się
  zacina, np. na słabszej grafice) i **wyłączone**. Systemowe „ogranicz ruch” też wyłącza animacje.

### Menu pod prawym przyciskiem

Na ekranie dotykowym otwiera je przytrzymanie palca. Pola tekstowe i odnośniki mają zwykłe menu przeglądarki.

- **Mapa**: kopiuj współrzędne, dodaj tu punkt, mierz odległość stąd, „co tu jest?”, godła arkuszy, otwórz miejsce w portalu i Street View.
- **Obiekt albo punkt**: dodatkowo atrybuty, zaznacz tylko ten, przybliż, edytuj geometrię i usuń. Gdy obiektów jest kilka, najpierw wybierasz jeden z listy.
- **W czasie rysowania i pomiaru** (mysz): zakończ obiekt, cofnij wierzchołek i koniec.
- **Drzewo warstw**: przybliż, tabela, rysowanie, styl, nowa grupa, zwolnienie z pamięci i usunięcie.
- **Tabela**: czynności na obiekcie wiersza oraz kopiowanie wartości i całego wiersza (do wklejenia w arkuszu).

## Zaznaczanie

Te same przyciski są w każdej tabeli: punktów, warstw z plików i obiektów z usług wczytanych w widoku. Na węższym ekranie zbiera je menu **Zaznaczanie**.

Zaznaczone obiekty warstwy z pliku usuwa **kosz** w pasku tabeli. Ctrl+Z albo strzałka cofania je przywraca.

- **Zaznacz wszystkie widoczne**, **Odwróć zaznaczenie** (obiekty pasujące do szukania: zaznaczone odznacza, resztę zaznacza) i **Odznacz wszystkie**.
- **Zaznacz po atrybutach**: jeden albo kilka warunków z listy (pole, porównanie, wartość z podpowiedzią), także na powierzchni, długości i współrzędnych. **Własne wyrażenie** pozwala wpisać warunek ręcznie, np. `"pole" > 1000 AND $area < 500`.
- **Zaznacz po położeniu**: obiekty, które przecinają inną warstwę, leżą w niej, zawierają ją albo są nie dalej niż podana odległość. Można porównywać tylko z jej zaznaczonymi obiektami albo odwrócić warunek.
- Prostokąt, wielobok i okrąg na mapie zaznaczają obiekty ze wszystkich widocznych warstw i punkty projektu.

Pole **Wynik** mówi, czy powstaje nowe zaznaczenie, czy obiekty są dodawane, odejmowane albo wybierane spośród już zaznaczonych. Okno zostaje otwarte, więc warunki można łączyć krokami.

## Analiza

Karta **Analiza** ma narzędzia na warstwach i rastrach. Wpisz nazwę w wyszukiwarce albo rozwiń kategorię (rozwinięte zostają). **Historia**, **Skrypty** i modele z pliku są pod listą. Wynik jest zawsze nową warstwą.

Przykład: działki w strefie 50 m od gazociągu z powierzchnią.
1. **Bufor**: warstwa gazociągu, odległość 50, „Połącz w jeden obszar”.
2. **Przycięcie**: warstwa działek, obszar z kroku 1.
3. **Powierzchnia i długość**: wynik kroku 2.

**Historia** pamięta wykonane analizy z parametrami. Narzędzia liczą na płaszczyźnie układu projektu.

**Kąty i azymuty.** W wyrażeniach działają `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2` (w radianach), `radians`, `degrees` i `pi()`. `$azimuth` to azymut w stopniach: dla linii od początku do końca, dla wieloboku kierunek dłuższego boku najmniejszego prostokąta wokół niego (0–180°). Narzędzie **Prostokąt ograniczający** zapisuje ten azymut w polach, w stopniach i gradach. W kalkulatorze rastrów potęgę zapiszesz jako `A^2` albo `A**2`.

**Wysokość drzew i zalesienie działek z chmury LAS.** We właściwościach chmury wykonaj dwa razy **Model wysokościowy z punktów**: z zaznaczonym **tylko grunt** (teren) i metodą **najwyższy punkt** bez tego pola (pokrycie). **Analiza → Kalkulator rastrów**: pokrycie minus teren to wysokość roślinności, a np. `where(A > 2, 100, 0)` oznacza komórki z drzewami. **Statystyki strefowe** tego rastra dają w polu średniej procent zalesienia każdej działki.

**Osobno dla kilku warstw** pod pierwszą warstwą wykonuje narzędzie dla każdej zaznaczonej. Błąd jednej nie zatrzymuje pozostałych.

**Model** to kilka narzędzi zapisanych jako jedno:
1. Wykonaj kroki po kolei na przykładowych danych.
2. W **Historii** kliknij **Utwórz model**, zaznacz kroki i **Dalej**.
3. Nazwij dane do podania i zaznacz ustawienia, o które model ma pytać.

Model jest potem na liście narzędzi, w grupie „Moje modele”. **Zapisz do pliku** daje plik `.json` dla innej osoby albo wiersza poleceń. Wynikiem modelu jest wynik ostatniego kroku.

### Skrypty

**Analiza → Skrypty** to miejsce na powtarzalną pracę zapisaną jako kilka poleceń w JavaScripcie: zmianę atrybutów według własnej reguły, serię narzędzi, wczytanie
pliku o nietypowym układzie, własny wykaz do raportu. Zacznij od listy **Nowy…**: są tam gotowe przykłady. Spis poleceń jest pod edytorem.

```js
const w = await warstwa('dzialki')
const b = await narzedzie('bufor', { warstwa: w, odleglosc: 10 })
for await (const o of b.kolejne({ geometria: false })) pisz(o.pola.numer)
```

- **Ctrl+Enter** uruchamia skrypt, **Zatrzymaj** go przerywa. Przy błędzie program podaje numer wiersza.
- Wszystkie zmiany atrybutów, geometrii i punktów z jednego uruchomienia cofa jedno **Ctrl+Z**. Nowe warstwy zostają, usuń je z listy warstw.
- Skrypt nie ma dostępu do internetu ani do dysku. Plik czyta albo zapisuje dopiero, gdy go wskażesz. Może jednak zmienić albo usunąć dane projektu, więc cudzy
  skrypt najpierw przeczytaj.
- Skrypty są zapisane w programie na tym komputerze. Przenosi je plik `.js`.

Do samego łączenia narzędzi po kolei wystarczy **model**, bez pisania kodu.

### Woda i widoczność

Narzędzia działają na modelu wysokościowym (NMT). Zagłębienia bez odpływu są na czas obliczeń wypełniane do poziomu przelania.

- **Cieki**: linie spływu z rzędem według Strahlera, spadkiem i powierzchnią zlewni. Próg w hektarach mówi, od jak dużej zlewni zaczyna się ciek.
- **Zlewnie**: obszar, z którego woda spływa do wskazanych punktów (przepust, wylot), z powierzchnią, wysokościami i najdłuższą drogą spływu. Punkt sam przesuwa
  się do najbliższego cieku. Uwaga „dochodzi do brzegu rastra” oznacza, że NMT nie obejmuje całej zlewni. Bez punktów powstaje podział na zlewnie cząstkowe.
- **Raster spływu**: powierzchnia zlewni każdej komórki, kierunek spływu, głębokość zagłębień (gdzie stanie woda) albo teren bez zagłębień.
- **Widoczność z punktów**: z ilu punktów widać każde miejsce, z krzywizną Ziemi i refrakcją.

Przepusty i mosty blokują wodę w NMT: przed obliczeniem obniż raster w tych miejscach albo podziel zlewnię sam.

### Sieci i trasy

Narzędzia działają na dowolnej warstwie linii: drogach, przewodach, ciekach. Punktami mogą być punkty projektu albo warstwa; każdy dołącza do najbliższego miejsca sieci,
a pole `poza_siecia` mówi, jak daleko od niej leży.

- **Najkrótsza trasa**: przez punkty w kolejności warstwy, w najkrótszej kolejności (np. objazd punktów osnowy, do 200 punktów) albo z pierwszego do każdego.
- **Najbliższy cel**: dla każdego punktu trasa do najbliższych celów, np. z budynków do hydrantów.
- **Zasięg w sieci**: dokąd da się dojść za podaną długość albo czas (izochrony), jako odcinki albo obszar.
- **Spójność sieci**: numeruje części, między którymi nie ma połączenia. Uruchom ją najpierw: pokazuje przerwy, przez które trasy nie przejdą.

Linie łączą się we wspólnych wierzchołkach i tam, gdzie koniec jednej leży na drugiej. Jeśli sieć nie ma węzłów na skrzyżowaniach, włącz **Połącz linie także
w przecięciach**. Liczyć można według długości albo czasu (prędkość jedna albo z pola), z ulicami jednokierunkowymi z pola.

### Kriging

**Analiza → Kriging** robi z punktów raster, a wagi punktów bierze ze zmienności samych danych. Model wariogramu dopasowuje się sam, a program podaje jego parametry
i kontrolę: każdy punkt policzony z pozostałych. **Wynik: błąd średni** pokazuje, gdzie pomiar jest za rzadki. Przy danych z wyraźnym spadkiem w jedną stronę
i przy skarpach lepsza jest siatka TIN z liniami nieciągłości.

### Nakładki i luki

**Geometria → Nakładki i luki** poprawia warstwę, która ma pokrywać teren, np. działki. Nakładka trafia do jednego obiektu, a luka nie szersza niż podana dołącza do sąsiada.
Pole `zmiana_m2` mówi, o ile zmieniła się powierzchnia. Oryginał zostaje bez zmian, a wynik jest nową warstwą. Najpierw sprawdź błędy narzędziem **Topologia**.
Narzędzie wyrównuje rysunek; o przebiegu granic w ewidencji decydują dokumenty.

## Dziennik, kontrola pomiaru i wysokości

Te zadania są w grupach **Pomiary** i **Wysokości** (karta **Obliczenia** albo Ctrl+K).

**Dziennik pomiarów** czyta plik z instrumentu: Leica GSI (8 i 16 znaków), Sokkia SDR albo tabelę z nagłówkiem (`st; seria; cel; hz; v; s; hi; hc; kod`). Odczyty możesz też wpisać.
- Kąt zenitalny do 200 g to pierwsze położenie lunety, powyżej drugie. Z obu położeń wychodzi średni kierunek i kąt, podwójna kolimacja **2c** i błąd indeksu **i**.
- Serie są sprowadzane do pierwszej po wspólnych celach, więc koło może być przestawione. Przy kilku seriach program podaje rozrzut i błąd średni kierunku.
- **Do tachimetrii** zakłada tachimetrię z jednego stanowiska: cele, które są w projekcie, stają się nawiązaniami, a pozostałe pikietami. **Do wyrównania sieci** przenosi wszystkie stanowiska.

**Średnie i porównanie** ma dwa tryby:
- *średnia*: pomiary o tym samym numerze (np. powtórzone RTK) dają jeden punkt z błędami średnimi, a pomiary dalej od średniej niż tolerancja są oznaczone,
- *porównanie*: różnice między pomiarem kontrolnym a punktami projektu albo drugą listą, według numeru albo najbliższego położenia, z błędem średnim i różnicami kodów.

**Punkt ukryty** liczy punkt z tyczki z dwoma lustrami albo z pomiaru obok punktu (dalej, w prawo, wyżej, patrząc ze stanowiska).

**Wykaz zmian** (grupa **Pola**) porównuje działki z dwóch plików GML EGiB albo z jednego: przed Twoimi zmianami i po nich. Obok siebie są numery, księgi wieczyste, pola i klasoużytki.
Podziały i połączenia program rozpoznaje po położeniu działek, sprawdza też sumy pól i klasoużytków. To zestawienie robocze, a nie gotowy druk do operatu.

**Zmiana układu wysokości** przelicza PL-KRON86-NH na PL-EVRF2007-NH i odwrotnie według modelu różnic GUGiK. **Zmień w projekcie** zastępuje wysokości punktów, a Ctrl+Z to cofa.

## Wyrównanie sieci

Zadania „Wyrównanie sieci” (Oblicz → Osnowa) i „Sieć niwelacyjna” (Oblicz → Wysokości) wyrównują pomiar ściśle, metodą najmniejszych kwadratów.

1. Wpisz albo wklej obserwacje: stanowisko, cel, odczyt kierunku i długość poziomą; w niwelacji punkty, różnicę wysokości i długość odcinka.
   Pomiary z tego samego stanowiska o innym zerze koła rozdziel numerem serii.
2. Punkty, które są w projekcie, są stałe. Odznacz „Stały” na liście punktów, żeby punkt był wyznaczany. Bez punktów stałych sieć jest
   wyrównana swobodnie: przesunięcia względem współrzędnych z projektu są najmniejsze.
3. Podaj błędy średnie pomiaru. Od nich zależą wagi.

Wynik to współrzędne albo wysokości, błędy średnie i elipsy (na mapie powiększone, skala jest podana). Błędy średnie są liczone z m₀ po
wyrównaniu. Obok m₀ jest przedział, w którym mieści się w 95% przypadków, gdy błędy założono dobrze.

`v / σᵥ` to poprawka podzielona przez swój błąd średni. Gdy największa przekracza 3,29, program wskazuje obserwację jako możliwy błąd gruby.
Popraw ją albo wyłącz i dopiero potem oceniaj następne, bo jeden błąd psuje poprawki sąsiadów. „Brak kontroli” znaczy, że błędu tej obserwacji nie
da się wykryć.

Współrzędne przybliżone nowych punktów program liczy sam. Gdy się nie da, poda, dla których punktów, i trzeba je wpisać do projektu.
Długości muszą być już poziome i, jeśli to potrzebne, zredukowane na poziom odniesienia; program dodaje tylko redukcję odwzorowawczą.

**Pomiary GNSS** (rozwijana część zadania „Wyrównanie sieci”) wyrównują się razem z tachimetrią:

- **Wektory:** numer początku i końca oraz ΔX, ΔY, ΔZ geocentryczne z programu do obróbki. Dokładność to trzy błędy średnie albo sześć kowariancji. Programy podają zwykle błędy
  zbyt małe, więc jest mnożnik. Wektory działają w PL-2000, PL-1992 i UTM. Punkt początkowy powinien mieć H, bo 100 m błędu wysokości zmienia wektor o 16 mm na kilometr.
- **Pozycje (RTK, RTN):** współrzędne z odbiornika jako obserwacja z błędem, a nie punkt stały. Dwie pozycje wystarczą, żeby nawiązać sieć.
- **Wyznacz obrót i skalę wektorów**, gdy punkty stałe są ze starszej osnowy i nie pasują do GNSS. Potrzebne są co najmniej dwa punkty nawiązania.

Wyrównanie jest poziome: z GNSS nie powstają wysokości.

## Nowa warstwa

**Mapa → Nowa** albo **Utwórz plik** w panelu warstw. Wybierz nazwę, rodzaj geometrii, pola i format zapisu, a potem rysuj.

- Narzędzia jak w CAD na karcie **Edycja**: w warstwie liniowej **Polilinia**, **Linia** (dwa punkty), **Łuk** (przez trzy punkty) i
  **Okrąg**, w wielobokowej **Wielobok**, **Prostokąt** i **Okrąg**. Zaznaczone obiekty: **Rozbij** (polilinię na
  odcinki, wieloczęściowy na części, atrybuty w każdej) i **Połącz** (linie stykające się końcami w jedną).
- W warstwie linii (rysunek DXF, DWG, GeoPackage…) narysujesz też **Wielobok** i **Prostokąt**. Wyjątkiem jest Shapefile, bo ma jeden
  rodzaj geometrii.
- Zmiana obiektów na tej samej karcie, każda cofa się jednym Ctrl+Z:
  - **Odsuń**: kliknij linię albo wielobok, potem stronę. Odległość 0 prowadzi kopię przez kliknięte miejsce.
  - **Przytnij**: kliknięta część linii znika do najbliższych krawędzi.
  - **Wydłuż**: koniec linii bliższy kliknięciu sięga do najbliższej krawędzi.
  - **Zaokrąglij**: kliknij narożnik polilinii albo wieloboku, albo po kolei dwie linie. Promień 0 daje ostry narożnik z dwóch linii.
  - **Zetnij**: to samo, ale narożnik ścina prosty odcinek w podanej odległości od wierzchołka.
  - **Domknij lukę**: kliknij między końcami dwóch linii. Koniec w edytowanej warstwie dochodzi do drugiego końca (także z innej widocznej warstwy).
  - **Szyk**: zaznacz obiekty, podaj odstęp i kliknij linię albo brzeg wieloboku w dowolnej warstwie. Kopie stają na linii od bliższego końca albo obok niej w tej samej odległości co pierwowzór; mogą obracać się razem z linią (na linii: obiekt narysowany poziomo ustawia się wzdłuż niej). Działa też dla punktów. Cały szyk cofa jeden Ctrl+Z.
  - Krawędzią jest każda linia i wielobok z widocznych warstw z plików.
- Dokładne wymiary wpisujesz w części **Następny wierzchołek** tej karty (na telefonie: na pasku rysowania):
  - **długość i kąt** (azymut albo kąt w prawo od poprzedniego punktu; 200 g to na wprost), **współrzędne** albo **przyrosty**;
  - Enter dodaje wierzchołek. Puste pole bierze wartość spod kursora, więc po wpisaniu samej długości kierunek wskazujesz kliknięciem;
  - cyfra wpisana na mapie trafia od razu do pierwszego pola, a szare liczby pokazują bieżące wartości;
  - **Kierunek co 100 g** rysuje pod kątem prostym do poprzedniego odcinka (pierwszy: od północy), **co 50 g** także po skosie.
- Enter bez wpisanych wartości kończy obiekt, Backspace cofa wierzchołek.
- Rysowanie trwa po każdym obiekcie, Esc je kończy. Do warstwy z pliku też można dorysować obiekty: **Rysuj obiekty**.
- Warstwa **z wysokościami** ma H w każdym wierzchołku: z rastra (NMT) albo stałe.
- **Zapisz** używa wybranego formatu. Do tego czasu warstwa jest w programie i w pliku projektu.

## Mapa offline

Karta **Usługi sieciowe**, przycisk **Mapa offline**: wycinek włączonego podkładu i nakładek w jednym pliku GeoTIFF, na wyjazd bez zasięgu.

- Obszar to widok z ekranu albo narysowany prostokąt. **Piksel w terenie** decyduje o szczegółowości: 0,25 m wystarcza do ortofotomapy,
  0,1 m do czytelnych opisów na mapie zasadniczej. Najwięcej to 400 mln pikseli (1 km² co 5 cm).
- Na komputerze wybierasz miejsce pliku. W przeglądarce i na telefonie mapa zostaje w pamięci programu i wraca po ponownym uruchomieniu;
  stamtąd zapiszesz ją też do pliku albo usuniesz.
- Mapa jest zwykłą warstwą rastrową, więc otworzy ją też QGIS i QField. Usługi możesz po pobraniu wyłączyć.
- Usługa, która nie odpowiedziała, jest wymieniona pod przyciskiem. OpenStreetMap w regulaminie zabrania pobierania na zapas, więc ten
  podkład jest zablokowany.

## Formularz i zasady pól

Atrybuty zaznaczonego obiektu zmienisz na karcie **Obiekt**. We właściwościach warstwy, w części **Formularz i zasady pól**, ustawisz dla każdego pola:

- **Listę wartości** (w wierszu `wartość; opis`), także z wartości, które już są w warstwie. W formularzu jest wtedy wybór, a w tabeli podpowiedzi.
- **Wymagane**, zakres **od–do** i **podpis** zamiast nazwy pola.
- **Wartość nowego obiektu**, np. `R` albo `$dzis`. Narysowany obiekt dostaje ją od razu.

Wartości niezgodnej z zasadami program nie przyjmie. Istniejące obiekty sprawdzi **Sprawdź obiekty** i zaznaczy niezgodne. **Z pliku QML** wczytuje listy, aliasy, zakresy
i pola wymagane ze stylu QGIS. Kalkulator pól zasad nie sprawdza. Zasady są w projekcie, a nie w pliku warstwy, i nie działają dla GML.

## Tabela atrybutów jako formularz

Przycisk **Widok formularza** nad tabelą dzieli ją na dwie części: z lewej wąska lista obiektów, z prawej duży formularz wybranego. **Lista według** wskazuje kolumnę listy, np. numer działki albo nazwisko.
Strzałki przechodzą do poprzedniego i następnego obiektu. Filtr, sortowanie i zaznaczenie działają tak samo jak w zwykłej tabeli, a program pamięta wybrany widok.

## Dane EGiB z pliku GML

**Powiązane obiekty.** W ewidencji działka wskazuje jednostkę rejestrową, udział osobę, a budynek działkę. Na karcie **Obiekt** takie odwołanie pokazuje opis zamiast identyfikatora:

- kliknięcie rozwija dane powiązanego obiektu na miejscu, także kolejne poziomy: działka → jednostka rejestrowa → udział → osoba,
- strzałka przechodzi do tego obiektu, a **Wróć do: …** wraca tam, skąd wyszło przejście,
- niżej są obiekty, które wskazują na wybrany, np. budynki i udziały. Całą grupę zaznaczysz jednym przyciskiem.

Odwołania działają też w innych plikach GML (GESUT, BDOT500). Program wymienia te, których w pliku nie ma.

**Zapis do GeoPackage.** Przycisk **GeoPackage** na karcie **Warstwa** zapisuje cały GML do jednego pliku, w którym każda klasa jest osobną warstwą. Klasy bez położenia (osoby, udziały, dokumenty) też tam są, tylko bez geometrii.
Ukryte klasy i opisy kartograficzne (`PrezentacjaGraficzna`) nie trafiają do pliku.

**Wypis z pliku.** Zaznacz działkę i wybierz **Wypis** na karcie **Obiekt** albo **Wypis z pliku** w menu pod prawym przyciskiem (tam dla wszystkich zaznaczonych działek, najwyżej 100). Dostaniesz dane działki, użytki i klasy,
jednostkę rejestrową z podmiotami i udziałami, budynki, lokale oraz rysunek w wybranej skali. Wydrukujesz go, zapiszesz jako PDF albo HTML.

- Wydruk jest informacyjny. Nie zastępuje wypisu ani wyrysu, które wydaje starosta.
- **Właściciele i księgi wieczyste** można wyłączyć. Numery PESEL są domyślnie pominięte. Dane osób z ewidencji podlegają ochronie, więc drukuj tylko to, co potrzebne.
- Zwykły, publiczny GML bez części opisowej nie zawiera osób ani udziałów. Wypis pokaże wtedy tylko to, co jest w pliku.

## Edycja wspólnych granic

Zaznacz obiekt i wybierz **Edytuj geometrię**. Na wstążce otwiera się karta **Edycja** (na telefonie: pasek na mapie):

- **Wierzchołki**: przeciągnij wierzchołek albo krawędź (nowy wierzchołek); Alt i kliknięcie usuwa wierzchołek;
- **Usuwanie**: kliknięty wierzchołek znika;
- **Przesuń obiekt**: przeciągasz cały obiekt;
- **Przyciąganie**, włączane i wyłączane; obok wybierasz do czego: wierzchołki i punkty, przecięcia, środki odcinków, prostopadle do krawędzi, krawędzie. Różowy znak pokazuje, co złapał kursor;
- **Usuń obiekt**; edycję kończy **Zakończ edycję** na górze karty albo Esc.

Ta sama karta służy do rysowania i ustawia wysokość wierzchołków warstwy 3D. Przyciski na jej górze cofają wtedy wierzchołek i kończą obiekt.

Pole **Wspólne** na karcie (i **Wspólne wierzchołki** w panelu warstwy) mówi, co się wtedy stanie z obiektami, które mają ten sam wierzchołek (z dokładnością do 2 mm):

- **w tej warstwie** (domyślnie): zmieniają się razem ze zmienianym obiektem, np. sąsiednie działki, kontury i punkty graniczne z jednego pliku EGiB;
- **we wszystkich widocznych warstwach**: także w innych plikach;
- **bez zmian u sąsiadów**: tylko edytowany obiekt.

Ctrl+Z cofa wszystkie te zmiany naraz. Obiekty ukryte (klasa wyłączona albo odfiltrowana) się nie zmieniają. Usunięty wierzchołek zostaje u sąsiada, jeśli łączy tam jeszcze inną
granicę; program o tym mówi. Wierzchołek sąsiada leżący na środku boku, bez pary w edytowanym obiekcie, nie idzie za tym bokiem: znajdziesz takie miejsca kontrolą topologii.

## Modele 3D z teksturami

Przycisk **Dodaj plik** w panelu **Warstwy** wczytuje jako model OBJ, glTF, GLB, PLY ze ścianami oraz ZIP z takim zestawem. Model jest jedną warstwą: ma tekstury, ale nie
ma tabeli obiektów. Bryły z atrybutami (CityGML, CityJSON, OBJ bez tekstur, LandXML) wczytasz tym samym przyciskiem; OBJ bez tekstur jako warstwę z bryłami wskaż w archiwum ZIP.

- **OBJ:** w przeglądarce zaznacz razem plik OBJ, MTL i zdjęcia. Na komputerze wystarczy OBJ, resztę program znajdzie w tym samym katalogu.
- **Położenie:** przesunięcie jest czytane z `offset.xyz` (Pix4D) albo `metadata.xml` obok modelu. Model w układzie lokalnym staje na środku mapy;
  współrzędne, obrót, pochylenie i skalę ustawisz w jego właściwościach albo wpasujesz model na punkty (niżej).
- Na mapie 2D model widać z góry. Wysokości punktów, rysowanie z wysokością i pomiar w widoku 3D działają na jego powierzchni.
- **Operacje:** model wysokościowy z góry i ortofotomapa, obie jako GeoTIFF.
- Modeli skompresowanych (Draco, meshopt) program nie czyta. Zapisz je bez kompresji albo jako OBJ.

## Wpasowanie chmury albo modelu na punkty

Skan bez georeferencji staje na środku mapy w układzie projektu. We właściwościach warstwy, w części **Położenie**, można go przesunąć i obrócić ręcznie albo
wpasować na punkty projektu:

1. Wczytaj do projektu współrzędne tarcz albo innych punktów dostosowania.
2. **Wklej listę** ze współrzędnymi tych punktów w układzie skanera (nr x y z). Pary tworzą się po numerach. Zamiast tego możesz użyć **Dodaj punkt** i
   wskazać miejsce w chmurze na mapie albo w widoku 3D.
3. Sprawdź odchyłki. Punkt najbardziej niezgodny z pozostałymi jest zaznaczony na czerwono; odznacz go, jeśli jest błędny.
4. **Wpasuj**.

- Bez dodatkowych opcji zmienia się przesunięcie i obrót wokół pionu: wystarczą 2 punkty, a wysokość jest średnią z punktów, które ją mają.
- **Dopasuj skalę** jest potrzebne przy modelach ze zdjęć. Skaner ma własną skalę, więc przy chmurach jest wyłączone.
- **Dopasuj pochylenie** służy do plików, których oś z nie jest pionowa. Potrzeba 3 punktów z wysokością, nie na jednej prostej.
- Plik się nie zmienia. **Zapis chmury do LAZ** w **Operacjach** zapisuje całą chmurę w nowym położeniu, z układem współrzędnych. Zamienia też E57 i PLY na LAZ.

## Obróbka chmury punktów

We właściwościach chmury, w części **Obróbka punktów**. Wynik to nowy plik LAZ, który od razu pojawia się na mapie.

- **Usunięcie szumu**: punkty daleko od sąsiadów dostają klasę 7 albo znikają z pliku. Zrób to przed klasyfikacją gruntu.
- **Klasyfikacja gruntu**: metodą SMRF albo CSF. Punkty gruntu dostają klasę 2. **Największy obiekt** ma być szerszy niż największy budynek, a **Spadek
  terenu** większy niż prawdziwy spadek. Z gruntu zrobisz model terenu: **Operacje → Model wysokościowy z punktów**, tylko klasa 2.
- **Wysokość nad gruntem**: wysokość drzew, budynków i przewodów bez wpływu terenu. Kolor: „wysokość nad gruntem”.
- **Porównanie z drugim pomiarem** (M3C2): zmiana między dwoma pomiarami, np. przyrost hałdy albo osiadanie. Otwórz właściwości **starszej** chmury i wskaż
  nowszą. Obie muszą mieć ten sam układ. Szare punkty to zmiany mniejsze niż dokładność; **Błąd wpasowania** podnosi ten próg.

Obróbka trzyma chmurę w pamięci: na komputerze do 25 mln punktów (porównanie: 2 × 12 mln), w przeglądarce do 6 mln (2 × 3 mln).

## Pozycja GPS i zapisy terenowe

Przycisk **GPS** na mapie (przeglądarka na telefonie i aplikacja na Androida) pokazuje, gdzie stoisz: kropka, okrąg dokładności i kierunek ruchu.

- **Zmierz tutaj** uśrednia pozycję przez wybrany czas. Potem wpisz numer i notatkę, dodaj zdjęcie i **Zapisz punkt**. Punkt trafia do projektu, a notatka do kolumny Kod.
- **Prowadź do punktu** podaje odległość i przesunięcie na północ i wschód do punktu projektu; w ruchu także strzałkę.
- **Zapisuj ślad** robi z przebytej drogi warstwę z linią.
- **Zapisz wykaz i zdjęcia (ZIP)**: plik CSV i folder ze zdjęciami. Zapisy leżą tylko w pamięci urządzenia, więc zrób to po powrocie.

Telefon sam z siebie ma dokładność kilku metrów. To pomoc w odnajdywaniu punktów i notatkach, a nie pomiar geodezyjny. Uśrednianie zmniejsza drgania, ale nie usuwa
błędu całej serii. Wysokości z telefonu program nie zapisuje, bo jest elipsoidalna. Pozycja GPS jest w WGS 84 i program przyjmuje ją jako ETRS89.

### Zbieranie obiektów do warstwy

**GPS → Zbieraj obiekty do warstwy** albo **Mapa → W terenie** dopisuje punkty, linie i wieloboki do wybranej warstwy (poza GML), razem z atrybutami i zdjęciem. Gdy nie ma warstwy, program założy nową z polami na opis, zdjęcie, czas i dokładność.

1. Wybierz warstwę, a jeśli przyjmuje różne obiekty, także rodzaj.
2. Wybierz źródło wierzchołków: **Moja pozycja** (GPS, na życzenie uśredniany) albo **Krzyż na mapie** (przesuń mapę tak, by miejsce było pod krzyżem). W jednym obiekcie możesz używać obu.
3. Stawiaj wierzchołki; widać odległość od ostatniego i długość albo pole. **Cofnij** usuwa ostatni.
4. Po **Zakończ obiekt** (przy punkcie od razu) otwiera się formularz z zasadami pól tej warstwy. Obiekt jest już wtedy zapisany. **Zdjęcie** robi zdjęcie i wpisuje je do pola.
5. **Gotowe** sprawdza pola i wraca do zbierania.

Niedokończony obiekt czeka, także po zamknięciu programu. Zbieranie działa bez sieci; w przeglądarce otwórz je przed wyjściem z zasięgu i nie zamykaj karty. Podkład na wyjazd zapisze **Mapa offline**.

### Paczka terenowa

Jeden plik przenosi projekt z komputera na telefon i z powrotem. Zmiany z terenu nie nadpisują pracy z biura: wybierasz je z listy.

1. Na komputerze: **Projekt → Paczka w teren**. Zaznacz warstwy, mapy offline i zdjęcia, a przy dużych danych **tylko obiekty z widoku na ekranie** (GML jedzie zawsze w całości). **Zapisz paczkę** tworzy plik `.pikteren`.
2. Prześlij plik na telefon i otwórz go w Pikiecie: **Projekt → Otwórz**. Pracuj jak w zwykłym projekcie, także bez sieci.
3. Na telefonie: **Projekt → Paczka w teren → Zapisz zmiany do odesłania**. Plik prześlij na komputer.
4. Na komputerze otwórz projekt, z którego jest paczka, a potem odesłany plik. Program pokaże obiekty nowe, zmienione i usunięte, a także punkty, adnotacje, obliczenia, nowe warstwy i zapisy GPS. **Przyjmij wybrane** wprowadza zaznaczone.

| Sytuacja | Co zrobi program |
|---|---|
| to samo pole lub kształt zmieniono po obu stronach | pokaże obie wersje i odznaczy pozycję; po zaznaczeniu wygrywa wersja z terenu |
| zmieniono różne pola tego samego obiektu | połączy je bez pytania |
| obiekt usunięto na komputerze, a zmieniono w terenie | odznaczy go; po zaznaczeniu doda go od nowa |
| odsyłasz tę samą paczkę drugi raz | pokaże tylko to, czego jeszcze nie przyjęto |

Zmiany przyjęte w warstwach cofa **Ctrl+Z**. Nowych obiektów w warstwach GML paczka jeszcze nie przenosi. Otwarcie innego projektu na telefonie kończy pracę z paczką, więc najpierw odeślij zmiany. Plik nie jest szyfrowany: z danymi osobowymi prześlij go bezpieczną drogą.

### Odbiornik RTK

W oknie GPS wybierz **Odbiornik GNSS (RTK)** (najpierw wyłącz GPS, jeśli działa) i połącz się:

| Gdzie | Jak |
|---|---|
| Aplikacja na komputer | port szeregowy (USB, Bluetooth sparowany w systemie) albo sieć (TCP) |
| Aplikacja na Androida | sieć (TCP), np. Wi-Fi odbiornika |
| Chrome albo Edge | port szeregowy albo Bluetooth; przeglądarka zapyta, z którym portem się połączyć |

Odbiornik musi nadawać zdania NMEA: **GGA** (pozycja), a najlepiej też **GST** (błędy), **GSA** (PDOP) i **RMC** (kierunek ruchu). Bez GST błędy są tylko szacowane.

- **Poprawki RTK (NTRIP)**, tylko w aplikacji: podaj serwer, port, użytkownika i strumień (listę pobierzesz przyciskiem), np. z ASG-EUPOS. Program wysyła
  poprawki do odbiornika, a serwerowi pozycję co 10 s. Zerwane połączenie wraca samo.
- **Wysokości**: normalne PL-EVRF2007-NH (PL-geoid-2021) albo PL-KRON86-NH (PL-geoid-2011) liczone z wysokości elipsoidalnej, albo wprost z geoidy odbiornika.
  Modele geoidy: © GUGiK, licencja CC BY 4.0. Wpisz **wysokość anteny** nad punktem, a program ją odejmie.
- **Mierz tylko z rozwiązaniem fixed** pomija epoki float i autonomiczne w trakcie uśredniania.
- **Zapisz jako kontrolę** porównuje pomiar z punktem projektu i zapisuje różnice, a punktu nie zmienia. **Uśrednij z poprzednim** ustawia punkt na średniej
  ze wszystkich jego pomiarów.
- **Prowadź do punktu** pokazuje milimetry i różnicę wysokości.
- **Dziennik GNSS do raportu** zapisuje w raporcie współrzędne, rozwiązanie, błędy, satelity, PDOP, liczbę epok, antenę, czas i wyniki kontroli.

Poprawki muszą być w układzie ETRF2000 (PL-ETRF2000), tak jak w ASG-EUPOS: program nie przelicza współrzędnych z innych realizacji układu.

## Przekrój

**Mapa → Przekrój** rysuje przekrój pionowy wzdłuż linii przez wszystkie widoczne warstwy. Linię narysuj na mapie albo weź z zaznaczonych punktów lub z zaznaczonej linii.

- **Teren**: każdy raster wysokościowy to osobna linia (np. NMT i NMPT). Bez rastra teren bierze się z siatki TIN.
- **Przewody**: kółko na rzędnej w miejscu przecięcia, z opisem. Przewód bez rzędnej ma puste kółko na terenie.
- **Budynki i bryły** z wysokościami są przecięte płaszczyzną, a **chmury punktów** pokazane w pasie po bokach linii.
- **Działki** i inne wieloboki bez wysokości trafiają do tabelki pod rysunkiem. Opisy to etykiety ustawione w stylu warstwy.

Skale pozioma i pionowa są dobrane albo wybrane z listy. **Zapisz PDF w skali** daje stronę, którą drukuje się w 100%. Kursor na rysunku pokazuje to samo miejsce na mapie.
Obliczenie **Profil terenu** zostaje do raportu ze spadkami między punktami.

## Adnotacje

**Mapa → Adnotacje**: opis ze strzałką, strzałka, linia, obszar i wymiar. Nie zmieniają warstw, zapisują się z projektem, drukują z mapą i cofają się Ctrl+Z. Otwierają się na karcie **Adnotacje** pod stałymi kartami wstążki (na telefonie w oknie). Gdy jest otwarta,
końce strzałek i opisy przeciągniesz na mapie. Rysowanie przyciąga do punktów projektu i wierzchołków warstw, więc wymiar między nimi jest dokładny. Wymiar to długość w układzie
mapy, bez redukcji.

## Kalibracja skanu

Skan mapy, szkic, wyrys albo zdjęcie dokumentu (PNG, JPEG, TIFF, PDF) ustawisz na mapie na punkty o znanych współrzędnych. Otwórz go przez
**Dodaj plik** albo **Projekt → Skan**. PDF pyta najpierw o stronę i rozdzielczość.

1. Wybierz **Układ skanu**, czyli ten, w którym są krzyże siatki na mapie. Nie musi być taki jak w projekcie; układ 1965 jest pod **Inny układ**.
2. Kliknij na skanie krzyż siatki, punkt osnowy albo narożnik. Pikselowe położenie poprawisz, przeciągając krzyżyk.
3. Podaj, gdzie to jest: kliknij to samo miejsce na mapie albo wpisz współrzędne **X Y** (północ, wschód) lub numer punktu projektu.
4. Gdy punktów jest dość, zobaczysz odchyłki, błąd średni i obrys skanu na mapie. Punkt, który nie pasuje do reszty, jest zaznaczony na czerwono.
5. **Kalibruj i dodaj do mapy** zapisuje GeoTIFF w układzie skanu i dodaje go jako raster. Kolejna kalibracja zastępuje poprzednią warstwę.

| Przekształcenie | Kiedy | Najmniej punktów |
|---|---|---|
| Helmerta | skan bez zniekształceń, tylko obrót i skala | 2 |
| Afiniczne | zwykła mapa papierowa: różny skurcz w obu kierunkach | 3 |
| Rzutowe | zdjęcie kartki zrobione pod kątem | 4 |
| Wielomian 2. i 3. stopnia | arkusz pofalowany albo rozciągnięty | 6 i 10 |
| Funkcje sklejane | miejscowe zniekształcenia, dużo punktów | 4 |

- Daj więcej punktów niż najmniej i rozłóż je po całym arkuszu. Tylko nadliczbowe punkty pokazują pomyłki.
- Funkcje sklejane przechodzą dokładnie przez punkty, więc odchyłki są zerowe. Patrz na odległość „bez tego punktu”.
- Komunikat o lustrzanym odbiciu oznacza zwykle zamienione X i Y.
- **Zapisz punkty** tworzy plik `.points`, który czyta też QGIS. Punkty ostatnich 10 skanów program pamięta sam.
- **Zapisz plik WLD** (przekształcenie Helmerta i afiniczne) zostawia skan bez zmian i zapisuje obok jego położenie.
- Obraz PNG albo JPEG z plikiem JGW, PGW lub WLD od razu jest rastrem. W przeglądarce wskaż oba pliki razem.

## Widok 3D

**Mapa → Widok 3D** albo przycisk **3D** na pasku z lewej strony mapy pokazuje obszar, który widać na mapie: mapa przechyla się i nabiera rzeźby. **Mapa 2D** wraca w miejsce, na które patrzysz.
Ustawienia terenu, światła i warstw są na karcie **Widok 3D** wstążki, a na telefonie pod przyciskiem **Ustawienia**.

- **Teren** pochodzi z widocznego rastra wysokościowego albo z warstwy TIN. Bez nich jest płaszczyzną.
- Mapa 2D (podkład, usługi, warstwy) leży na terenie jak obraz.
- Dla każdej warstwy wybierasz sposób pokazania: na terenie, z własnymi wysokościami albo jako bryły z obrysów o stałej wysokości lub z pola.
- Teren nie ma końca: gdy przesuniesz albo oddalisz widok, scena doczytuje w tle teren, mapę i bryły wokół nowego miejsca, a dalej widać uproszczony horyzont. Bryły stoją tylko w pobliżu kamery. Poza wczytanym NMT horyzont ma wysokość jego brzegu, więc nie jest to prawdziwy teren.
- Gesty są jak na mapie: przeciąganie przesuwa, prawy przycisk (na tablecie dwa palce) obraca i pochyla, kółko albo szczypanie przybliża do kursora. Kliknięcie zaznacza obiekt.
- Przycisk północy obraca widok północą do góry, a przytrzymany albo kliknięty prawym przyciskiem blokuje obracanie. Klawisze: strzałki przesuwają, z Shift obracają, plus i minus zmieniają odległość.
- **Rysowanie** jest na karcie **Edycja**, z tymi samymi kształtami i wpisywaniem wartości co na mapie. Wierzchołki trafiają na teren, dach albo inną bryłę.
  Przy kursorze widać długość, azymut i różnicę wysokości, a znacznik robi się pomarańczowy, gdy punkt przyciągnął się do wierzchołka, krawędzi, środka, punktu projektu albo punktu chmury.
  W warstwie z wysokościami lista **Rysuj** wybiera: **na powierzchni** (z podanym odstępem nad nią), **na poziomie** o stałej wysokości albo **w pionie** nad ostatnim wierzchołkiem.
  **Bryła**: po narysowaniu obrysu wskaż wysokość kursorem (przyciąga się np. do dachu sąsiada) albo ją wpisz. W warstwie z wysokościami powstają podłoga, ściany i dach.
  W warstwie płaskiej ustaw najpierw **Widok 3D → bryły z obrysów** i **Wysokość z pola**: wysokość zapisze się w tym polu. Obiekt z pustym polem leży na terenie. W Shapefile bryły nie da się zapisać.
  Na tablecie przesuń scenę pod celownik i dotknij **Postaw tu wierzchołek** albo po prostu dotknij miejsca.
- **Poprawianie**: zaznacz obiekt i na karcie **Edycja** wybierz **Wierzchołki**. Przeciągnięcie wierzchołka przesuwa go w planie i nie zmienia wysokości, a niebieski uchwyt nad wybranym wierzchołkiem zmienia samą wysokość. Środek krawędzi dodaje wierzchołek, Alt+klik albo **Usuwanie** usuwa, **Przesuń obiekt** rusza całością. Współrzędne wybranego wierzchołka można też wpisać. Narożnik wspólny dla ścian bryły zmienia się we wszystkich naraz.
- **Pomiar** podaje długość w przestrzeni, w poziomie i różnicę wysokości; przyciąga się tak samo jak rysowanie.
- **Ustawienia → Słońce i cienie** oświetla scenę jak o wybranej dacie i godzinie (czas urządzenia). Przesuwając suwak godziny, zobaczysz, kiedy budynek zacienia sąsiednią działkę.
  Cień rzucają teren, bryły i modele, a chmury punktów nie. Do analizy ustaw przewyższenie 1×. To podgląd, a nie obliczenie nasłonecznienia według przepisów.
- **PNG** zapisuje obraz, a **GLB** teren i bryły dla programów 3D.

**GML z wysokościami.** Jeśli geometria w pliku ma trzecią współrzędną, obiekty stoją w 3D na swojej wysokości, a edycja i eksport do innych formatów ją zachowują. W GESUT przewody są
zwykle płaskie, a wysokości podają obiekty `GES_Rzedna`. Program łączy je z przewodami (po odwołaniu w pliku albo po położeniu na przewodzie), a pomiędzy nimi liczy wysokość
liniowo. Urządzenie z rzędną góry i dołu, np. studnia, jest pionowym odcinkiem. Suwak **Krycie terenu** odsłania to, co pod ziemią. Obiekty bez wysokości zostają na obrazie mapy.

Obraz na terenie nie zmienia danych. Żeby warstwa 2D naprawdę dostała wysokości, użyj narzędzia **Wysokości wierzchołków**: rzutuje ją na raster albo na warstwę 3D (TIN, bryły). Rastrów można zaznaczyć kilka, np. sąsiednie arkusze NMT: na styku wysokość jest liczona z obu, a na zakładce liczy się arkusz zaznaczony wcześniej. Tak samo działają „Bryły z obrysów”, „Objętość mas ziemnych” i „Wartości rastra w punktach”.

Wczytasz bryły i powierzchnie z CityGML, CityJSON, OBJ, DXF, DWG i LandXML, a zapiszesz do OBJ, DXF, LandXML (powierzchnie TIN), GeoPackage i innych formatów z wysokościami. Pozostałe narzędzia są w grupie „Wysokości i 3D”: siatka trójkątów (TIN), bryły z obrysów, pomiary przestrzenne i objętość mas ziemnych.

**Siatka trójkątów (TIN)** z punktów: przycisk **Utwórz siatkę (TIN)…** we właściwościach warstwy punktowej (karta **Warstwa**) albo **Analiza → Wysokości i 3D → Siatka trójkątów (TIN)**, także dla punktów projektu. Wysokość bierze z geometrii albo z pola. **Linie nieciągłości** (skarpy, krawędzie, osie rowów) są opcjonalne: krawędzie trójkątów idą po nich i żaden trójkąt ich nie przecina. Linie bez wysokości dostają ją z sąsiednich punktów, a przecinające się są dzielone w miejscu przecięcia. **Najdłuższy bok trójkąta** usuwa długie trójkąty na brzegu.

## Wydruki

**Mapa → Wydruki**. Wybierz papier i wzór, a potem przesuwaj elementy myszą albo strzałkami (Shift: co 10 mm).

- **Skala** mapy jest dokładna w PDF. Przy druku ustaw w oknie drukarki 100%, bez dopasowania do strony.
- W tekstach i tabelce działają zmienne, np. `{skala}`, `{uklad}`, `{data}`.
- **Seria arkuszy** dzieli obszar na arkusze albo tworzy osobny arkusz dla każdego obiektu. Pola obiektu wstawiasz nazwą, np. `{numer}`.
- Wykaz punktów i raport same przechodzą na następne strony.
- **Obrót w prawo** ustawia mapę np. wzdłuż ulicy. Obracają się treść, siatka i strzałka północy, a etykiety zostają poziome. Seria arkuszy
  dzieli wtedy obszar w obróconych pasach.
- **Wykres** liczy obiekty warstwy, ich powierzchnię, długość albo sumę pola w grupach według wybranego pola: słupki albo koło. Koło pokazuje
  najwyżej sześć części, mniejsze grupy są razem jako „pozostałe”.
- **Przekrój**: narysuj linię w oknie **Mapa → Przekrój**, a potem dodaj element. Skala jest dokładna; za duży rysunek jest przycięty i edytor o tym mówi.

Wzory polskich map to punkt wyjścia. Pola tabelki sprawdź z wymaganiami ośrodka.

### PDF z położeniem mapy (GeoPDF)

PDF z **Wydruków** ma zapisane położenie każdej mapy, także obróconej i na arkuszach serii. QGIS otworzy go od razu we właściwym miejscu, a czytniki z obsługą GeoPDF pokażą współrzędne.

W drugą stronę: gdy przez **Dodaj plik** otworzysz PDF z zapisanym położeniem, w oknie kalibracji pojawi się przycisk **Wczytaj na mapę**. Program wytnie samą mapę ze strony i ustawi ją bez wskazywania punktów.
Starszy zapis położenia (LGIDict z dawnych plików TerraGo i ArcGIS) nie jest czytany; taki plik skalibrujesz na punkty.

## Mapa jako plik HTML

**Mapa → Mapa HTML** zapisuje widoczne warstwy w jednym pliku. Otwiera go każda nowsza przeglądarka na komputerze i telefonie, bez Pikiety, serwera i sieci. Odbiorca przesuwa i przybliża mapę,
włącza warstwy, widzi legendę, a po kliknięciu obiektu jego atrybuty i zdjęcia.

- **Pola** wybierasz osobno dla każdej warstwy. Kto dostanie plik, odczyta wszystkie wybrane pola, więc te, które wyglądają na dane osobowe (właściciel, adres, PESEL, numer KW…), są na początku wyłączone. Program poznaje je po nazwie, dlatego przejrzyj też pozostałe.
  Ostrzega również, gdy niewybrane pole i tak widać w opisach albo w legendzie.
- **Zakres**: całe warstwy albo tylko obiekty z widoku na ekranie. Duże warstwy lepiej zapisać widokiem.
- **Tło**: obraz podkładu, usług i rastrów zapisany w pliku (po dużym przybliżeniu nieostry) albo podkład pobierany z internetu, jeśli usługa działa w układzie projektu.

Plik nie zawiera adnotacji, widoku 3D ani tabeli.

## Wiersz poleceń i agenci AI

```bash
pikieta narzedzia
pikieta narzedzie bufor --warstwa gaz.gpkg --odleglosc 50 --polacz --wynik strefa.gpkg
pikieta narzedzie centroidy --warstwa dane/*.gpkg --wynik 'wyniki/{nazwa}.gpkg'
pikieta narzedzie model.json --gaz gaz.gpkg --dzialki dzialki.gpkg --wynik wynik.gpkg
```

Kilka plików po jednym parametrze daje osobny wynik dla każdego, a `{nazwa}` to nazwa pliku wejściowego. Zamiast nazwy narzędzia można podać plik modelu; jego parametry pokaże `pikieta narzedzia model.json`.

W narzędziach **Raster spływu**, **Kriging** i **Zasięg w sieci** pole **Wynik** z okna narzędzia to tutaj `--rodzaj_wyniku`, bo `--wynik` wskazuje plik:

```bash
pikieta narzedzie splyw --raster nmt.tif --rodzaj_wyniku kierunek --wynik kierunek.tif
```

`pikieta mcp` to serwer MCP: te same obliczenia i analizy dla Claude Code i innych agentów. Konfiguracja jest w [README](../README.pl.md).

Przeliczenie układu 1965 z siatką: `PIKIETA_TRANSPOL=/ścieżka/PL_grid_001.bin pikieta transformuj 2172 2178 X Y`.

## Gdy coś nie działa

- **Narzędzie otwiera się puste:** w międzyczasie ukazała się nowa wersja strony. Program pokaże wtedy przycisk **Odśwież**; projekt zostaje.
- **Usługa się nie wyświetla:** **Usługi sieciowe → Debuger** pokazuje zapytanie i odpowiedź serwera.
- **Warstwa jest w złym miejscu:** plik może nie podawać układu. Zmień go we właściwościach warstwy albo układ projektu.
- **Na wydruku brakuje usługi:** serwer nie pozwala na zapis obrazu z przeglądarki. Użyj wersji na komputer.
- **Błąd:** zgłoś go na [stronie projektu](https://github.com/Rzezimioszek/pikieta/issues) z opisem kroków. Nie dołączaj danych osobowych z ewidencji.
