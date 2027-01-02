# Do weryfikacji

Lista przed pierwszym wydaniem, ułożona na nowo 27.12.2026. Zawiera tylko to, czego nie sprawdzą testy, a co może zepsuć
komuś dane, dać zły wynik albo zatrzymać wydanie. Reszta starej listy jest w [docs/weryfikacja-szczegoly.md](docs/weryfikacja-szczegoly.md).

**Jak odpowiadać:** wystarczy numer i jedno słowo, np. „1.3 działa, 2.2 źle: m₀ inne niż w C-Geo”. Przy błędzie przydaje się zrzut
ekranu i plik. Nie masz danych do punktu? Napisz „brak danych” i idź dalej.

Kolejność części jest kolejnością ważności. **★** oznacza punkt, bez którego nie wydajemy.

## 1. Pliki i codzienna praca (komputer)

Zapis zawsze **na kopii pliku**.

- [ ] **1.1 ★ Zapis zmian do pliku** (program na komputer). W GeoPackage zmień atrybut i wierzchołek, dodaj pole kalkulatorem, wybierz **Zapisz zmiany w pliku** i otwórz w QGIS. Potem zmień ten sam plik w QGIS, gdy jest otwarty w Pikiecie: zapis ma odmówić z komunikatem.
- [ ] **1.2 ★ Projekt.** Zapisz projekt z NMT, warstwą z dysku, usługą i obliczeniem. Zacznij nowy, otwórz zapisany: wszystko wraca na swoje miejsce.
- [ ] **1.3 ★ EGiB.** W prawdziwym pliku przesuń punkt graniczny: mają się zmienić działki, użytki i kontury wokół niego. Zapisz GML i otwórz go w programie, którego używasz, albo w walidatorze GUGiK.
- [ ] **1.4 ★ DXF.** Zapisz punkty i warstwę EGiB do DXF i otwórz w AutoCAD albo C-Geo: położenie, polskie litery, teksty, warstwy.
- [ ] **1.5 Wygląd mapy zasadniczej** (EGiB i GESUT): grubości, barwy i opisy takie, do jakich przywykłeś. Dziś doszło: z daleka, gdzie znaki się nie rysują, widać uproszczony zarys zamiast pustej mapy.
- [ ] **1.6 ★ Wydruk w skali.** Wydrukuj arkusz PDF w 100% i **zmierz linijką** krzyże siatki (co 10 cm) i podziałkę. W programie na komputer sprawdź też druk raportu.
- [ ] **1.7 Pobieranie z GUGiK.** Działki obrębu `120907_4.0001` i NMT 1 m dla tego obrębu (NMT tylko w programie na komputer).
- [x] **1.8 EZiUDP.** Kod TERYT Twojego powiatu, potem dodanie usługi WMS i WFS na mapę.
- [x] **1.8a Opis usługi i Moje usługi** (nowe). Sprawdź adres usługi swojego powiatu, zajrzyj na kartę **O usłudze** i porównaj z Power OGC. Zapisz adres, potem wczytaj połączenia wyeksportowane z Twojego QGIS.
- [x] **1.8b Szczegóły warstwy przed dodaniem** (nowe). Na usłudze swojego powiatu rozwiń kilka warstw ikoną informacji. Czy podgląd, skale i pola zgadzają się z tym, co widać po dodaniu?
- [ ] **1.9 Zrozumiałość.** Wybierz trzy narzędzia analizy, których jeszcze nie używałeś. Czy bez podręcznika wiadomo, co zrobią i co wpisać?
- [ ] **1.10 Obrys skanu.** Skan mapy z białym tłem jako kolorem przezroczystym, **Utwórz warstwę z obrysem**, zapis do DXF.

## 2. Liczby zgodne z Twoim programem

Najważniejsza część dla zaufania do programu: testy porównują wyniki z niezależnym rachunkiem, ale prawie wszystkie dane są wymyślone.
Porównuj z C-Geo, WinKalk albo programem instrumentu.

- [ ] **2.1 ★ Dziennik pomiarów.** Prawdziwy plik GSI (Leica) albo SDR (Sokkia): numery, kąty, odległości, wysokość lustra. Odczyt powstał z opisu formatu, więc tu błąd jest najbardziej prawdopodobny.
- [ ] **2.2 ★ Osnowa.** Ciąg poligonowy i wyrównanie sieci z Twojej roboty: współrzędne, błędy średnie, m₀. Jeśli masz niwelację, to także wysokości. Sprawdź z redukcją odwzorowawczą i bez niej.
- [ ] **2.3 ★ Tachimetria i jedno wcięcie:** współrzędne i wysokości pikiet.
- [ ] **2.4 Średnie z RTK**, porównanie z pomiarem kontrolnym, punkt ukryty.
- [ ] **2.5 Wykaz zmian** z dwóch plików EGiB, przed podziałem i po nim.
- [ ] **2.6 Układ 1965** z siatką z TRANSPOL-u: kilka punktów osnowy przeliczonych na PL-2000.
- [ ] **2.7 Objętość** z własnego pomiaru (TIN).
- [ ] **2.8 Wysokość z NMT** pod kursorem taka jak w QGIS w tym samym miejscu.
- [ ] **2.9 Analiza** na prawdziwych danych, np. działki w strefie od gazociągu, porównana z QGIS.

## 3. Tablet i telefon

Tego testy nie zastąpią: udają dotyk, ale nie mierzą wygody ani szybkości. Od tej części zależy wydanie w Google Play.

- [x] **3.1 ★ Telefon w Chrome:** dolny pasek programu nie chowa się pod paskiem przeglądarki, nic nie jest ucięte po obróceniu ekranu.
- [x] **3.2 ★ Mapa palcami:** przesuwanie, szczypanie i obrót są płynne i nie otwierają przypadkiem informacji o obiekcie. Kłódka na przycisku północy trzyma kierunek.
- [x] **3.3 ★ Klawiatura ekranowa** nie zasłania pola, w które piszesz (obliczenie, tabela punktów).
- [x] **3.4 Panel z narzędziem na tablecie**, w poziomie i w pionie: zostaje dość mapy, formularz jest czytelny.
- [ ] **3.5 Pasek współrzędnych:** niczego nie zasłania, a wklejone współrzędne z Geoportalu, Google Maps i QGIS są dobrze rozpoznane.
- [x] **3.6 Rysowanie i edycja palcem:** karta **Edycja**, przeciągnięcie wierzchołka, menu po przytrzymaniu palca.
- [x] **3.6a ★ Tablet po poprawkach** (zgłoszone 27.12.2026). Klawiatura ekranowa zostaje otwarta w każdym polu (poziomo i pionowo). Pionowo mapa zajmuje całą szerokość, a panele wysuwają się od dołu; po obrocie wraca układ z panelami po bokach. Budynki 3D powiatu 1208 leżą pod Miechowem.
- [x] **3.6b ★ Rysowanie na telefonie po poprawce** (zgłoszone 27.12.2026). Pasek mieści się na ekranie i zostawia mapę. Narysuj wielobok, wpisz jeden wymiar w **Wymiary**, zmień wierzchołek istniejącego obiektu. Sprawdź też telefon trzymany poziomo.
- [x] **3.7 ★ Widok 3D na tablecie:** jeden palec przesuwa, dwa obracają. Uchwyty dają się złapać, **Postaw tu wierzchołek** trafia w celownik. Przy kilku tysiącach budynków ruch się nie zacina (jeśli tak, podaj model tabletu).
- [x] **3.8 ★ GPS w terenie:** pytanie o zgodę, położenie, zapis punktu ze zdjęciem, ślad.
- [ ] **3.9 Archiwalna ortofotomapa i porównanie map:** suwak daty i przesuwana linia działają palcem.
- [x] **3.10 Podkłady przez sieć komórkową:** czas wczytywania i ostrość w PL-2000.

## 4. Program na komputer

Potrzebny instalator. Na Windows program był uruchomiony ostatnio 29.11.2026, przed przebudową, a sam instalator nigdy, więc to największa niewiadoma.

Od 27.12.2026 program ma nowy identyfikator, więc nowa wersja zaczyna z pustymi ustawieniami, a na telefonie instaluje się obok starej. Zapisz wcześniej projekt do pliku.

- [x] **4.1 ★ Instalacja na Windows i na Linuksie:** program się uruchamia, dwuklik na pliku `.pikieta` otwiera projekt, a po ponownym uruchomieniu warstwy wracają.
- [x] **4.2 ★ Okna systemowe:** otwieranie i zapis plików, menu pod prawym przyciskiem, wygląd przy skalowaniu ekranu 125% i 150%.
- [x] **4.3 ★ Widok 3D i płynność mapy** w oknie programu (inny silnik niż Chrome).
- [x] **4.4 Usługi bez zgody na przeglądarkę:** „Uzbrojenie terenu” rysuje się w PL-2000, a odnośniki otwierają się w przeglądarce systemowej.
- [ ] **4.5 Duże pliki:** ortofotomapa kilka GB i rysunki `BUDYNKI3D.dwg` i `MODEL_LOD300.dwg` z bryłami. Pamięć nie rośnie do rozmiaru pliku.
- [x] **4.6 GDAL na Windows** znajduje się sam, gdy zainstalowany jest tylko QGIS.
- [x] **4.8 ★ Poprawki z 28.12.2026.** Przeciągnij na okno plik GML, raster i projekt (najlepiej po jednym i kilka naraz). Pobierz duży zestaw z **Pobierz dane GUGiK**: pasek ma się ruszać, a **Anuluj** przerywać. Kliknij obiekt z długą listą atrybutów i przewiń: karty Obiekt, Warstwa, Styl i Kontrola zostają na górze.
- [ ] **4.9 ★ Powiązania w EGiB.** W dużym pliku GML kliknij działkę i na karcie **Obiekt** rozwiń jednostkę rejestrową, udział i osobę. Przejdź strzałką do osoby i wróć. Czy opisy są zrozumiałe i czegoś w nich nie brakuje?
- [ ] **4.10 ★ Wypis z pliku.** Porównaj wypis kilku działek z wypisem z C-Geo dla tego samego pliku: użytki, udziały (także małżeństwa i władanie), lokale. Wydrukuj z programu na komputerze i zmierz na papierze podziałkę przy rysunku.
- [ ] **4.11 GML do GeoPackage.** Zapisz duży plik EGiB przyciskiem **GeoPackage** i otwórz w QGIS: każda klasa osobno, polskie znaki w porządku.
- [ ] **4.12 Tabela jako formularz.** Włącz widok formularza, zmień **Lista według** i przejdź strzałkami po obiektach. Czy podział miejsca jest wygodny na Twoim ekranie?
- [ ] **4.13 Nowa ikona programu.** Zobacz ją w menu systemu i na pasku zadań (Linux, Windows), na ekranie głównym telefonu i tabletu oraz w zakładce przeglądarki. Stara ikona może zostać w pamięci systemu do ponownego uruchomienia. Na Androidzie 13 i nowszych sprawdź też ikonę w kolorach motywu.
- [ ] **4.14 GML w Windows-1250** (jeśli masz taki plik). Zmień na kopii atrybut z polskimi literami, zapisz i otwórz w innym programie: litery mają być w porządku.
- [x] **4.15 ★ Duży GML w przeglądarce.** Otwórz stronę z projektem, w którym jest plik 800 MB: ma się otworzyć, a warstwa zostać na liście z powodem. Potem wczytaj ten sam plik w wersji na komputer i sprawdź, ile pamięci zajmuje program.
- [ ] **4.16 ★ Duży Shapefile i GeoPackage.** Wczytaj obręby (300 MB) i przybliżaj oraz oddalaj mapę, także razem z dużym GML. W przeglądarce wskaż sam `.shp`, a potem folder. W oknie GeoPackage użyj **Zaznacz wszystkie**.
- [ ] **4.17 ★ Pobierz dane na Windows.** Narysuj ten sam duży prostokąt (ok. 4000 km²), wynik **GeoPackage**: obiekty pojawiają się na mapie w trakcie, licznik mija 100 000, a po **Anuluj** warstwa zostaje. Potem wpisz kod powiatu i pobierz paczkę z działkami: powinna się sama wczytać. Jeśli masz miejsce i czas, także **Cała Polska** (działki 4,6 GB).
- [ ] **4.18 Szerokość prawego panelu.** Przeciągnij jego lewą krawędź, potem otwórz narzędzie w panelu: szerokość ma zostać ta sama.
- [ ] **4.19 ★ Usługi WFS na Windows.** Dodaj działki i budynki z usługi i przesuwaj mapę: pobrane obiekty zostają, a pod warstwą widać „X z Y”. W ustawieniach warstwy sprawdź liczbę obiektów i na mniejszej usłudze użyj **Wczytaj całą usługę** oraz **Pobierz całą do GeoPackage**.
- [ ] **4.20 Karta graficzna i kolor Windows.** W Projekt → Wygląd powinna być nazwa mocniejszej karty komputera. Zmień kolor przewodni w ustawieniach Windows i wróć do programu: przyciski mają zmienić kolor. Na stronie przy pierwszym wejściu pojawia się pytanie o kartę.
- [ ] **4.21 ★ WMS powiatu kolskiego.** Dodaj EGiB jako jedną nakładkę: rozwiń ją, ukryj jedną składową, zmień styl budynków na własny, wyłącz informacje o obiektach dla opisów. Potem zmień układ projektu na strefę 7: mapa ma zostać na miejscu. Dodaj też warstwy osobno i zmień nazwę jednej z nich.
- [ ] **4.22 EZiUDP w wąskim panelu.** Wyszukaj 3009 i klikaj zbiory: usługi mają się otwierać tuż pod nimi.
- [ ] **4.23 ★ Cała usługa WFS Wrocławia.** Dodaj działki (WFS) i w oknie dodawania wybierz „Wszystkie obiekty”: licznik ma dojść do 112 413 bez zatrzymania. Potem w ustawieniach warstwy pobierz całość do FlatGeobuf albo GeoParquet i otwórz plik w QGIS. Serwer Wrocławia nie odpowiadał podczas prac, więc poprawka była sprawdzana na usłudze zastępczej.
- [ ] **4.24 Podkład BDOT10k z ortofotomapą.** Wybierz **BDOT10k, z bliska ortofotomapa** i przybliżaj: do 1:10 000 ma być mapa, dalej ortofotomapa. Sprawdź też wydruk w skali 1:10 000 i 1:5000.
- [ ] **4.25 Kontrola GML przed oddaniem.** Na pliku GESUT: karta **Kontrola** → **Sprawdź plik**, zamień łuki na łamane, powiąż rzędną, zapisz GML i sprawdź go w walidatorze GUGiK (wtyczka QGIS) oraz w programie, z którego korzystasz.
- [ ] **4.26 Hasło do usługi na komputerze.** Dodaj usługę, która wymaga logowania, z zaznaczonym **Zapamiętaj w systemowym magazynie haseł**, zamknij program i otwórz go ponownie: warstwa ma się wczytać bez pytania. Na Windows hasło widać w Menedżerze poświadczeń. W **O usłudze** sprawdź wiersz **Zapytanie OPTIONS**.
- [ ] **4.27 Projekt QGIS na komputerze.** **Projekt → Otwórz**, wskaż własny `.qgz` z danymi obok: pliki mają się znaleźć same, a mapa wyglądać podobnie jak w QGIS. Sprawdź listę różnic po wczytaniu. Dobrze mieć w projekcie grupy, filtr warstwy i usługę.
- [ ] **4.28 Zdjęcia z telefonu i drona.** **Projekt → Zdjęcia**, wskaż kilka własnych plików JPEG: punkty mają stanąć tam, gdzie zdjęcia zrobiono, a trójkąt pokazywać kierunek aparatu. Sprawdź też na tablecie, z aparatu i z galerii (Android potrafi usunąć położenie przy wybieraniu z galerii).
- [ ] **4.29 Adresy z tabeli.** **Usługi sieciowe → Adresy z tabeli** na prawdziwym wykazie kilkudziesięciu adresów: czy trafienia automatyczne stoją przy właściwych budynkach i czy lista reszty jest wygodna.
- [ ] **4.30 Mapa jako plik HTML.** **Mapa → Mapa HTML** na własnych warstwach: otwórz plik na komputerze i na telefonie (wysłany np. pocztą) i sprawdź, czy mapa wygląda jak w programie, a w atrybutach nie ma pól, których nie chcesz pokazać.
- [ ] **4.31 Zbieranie w terenie.** Na telefonie, na zewnątrz: **GPS → Zbieraj obiekty do warstwy**. Zbierz punkt, linię i wielobok, raz z GPS, raz krzyżem, zrób zdjęcie, a część pracy wykonaj w trybie samolotowym. Sprawdź, czy przyciski są wygodne jedną ręką i czy obiekty leżą we właściwym miejscu.
- [ ] **4.32 Paczka terenowa.** Na komputerze **Projekt → Paczka w teren**: spakuj własny projekt z warstwą, mapą offline i zdjęciami. Prześlij plik na telefon i otwórz go w Pikiecie (**Projekt → Otwórz**; sprawdź, czy Android pozwala wybrać plik `.pikteren`). W trybie samolotowym zmień atrybut, przesuń, dodaj i usuń obiekt, zrób zdjęcie, potem **Paczka w teren → Zapisz zmiany do odesłania**. W tym czasie zmień na komputerze jeden z tych samych obiektów. Otwórz odesłany plik na komputerze i sprawdź listę zmian, konflikt i zdjęcia.
- [ ] **4.33 Zgodność ze standardem 2021.** Włącz **GML 2021** (obok przełącznika **Polska**) i na własnych plikach EGiB, GESUT i BDOT500 użyj **Kontrola → Sprawdź według schematu**. Porównaj wynik z kontrolą w swoim programie albo w ośrodku: czy coś zgłasza niesłusznie i czy czegoś nie pomija.
- [ ] **4.34 Kartowanie według standardu 2021.** Włącz **GML 2021**, utwórz plik przez **Warstwy → Utwórz plik → GML 2021** i na karcie **Kartowanie** narysuj kilka obiektów GESUT i BDOT500, a kilka zrób z kodów punktów. Zapisz plik i otwórz go w EWMAPA i C-GEO: czy przyjmują obiekty, identyfikatory i geometrię. Powiedz też, czy sposób kodowania („SUWP 1”, „SUWP 2”) pasuje do Twojej pracy w terenie.
- [ ] **4.35 Plik ze zmianami.** Wczytaj prawdziwy wycinek GESUT albo BDOT500, zmień kilka obiektów, kilka usuń i kilka dodaj. Na karcie **Kartowanie** zapisz **Same zmiany** i **Cały plik z historią** i wczytaj je do EWMAPA i C-GEO. Sprawdź: czy zmieniony obiekt jest nową wersją tego samego obiektu, czy usunięty trafia do archiwum i czy poprzednie wersje przeszkadzają (wtedy zapisz bez nich).
- [ ] **4.36 Podział obiektu.** W prawdziwym wycinku EGiB podziel działkę z budynkiem, popraw numery i pola, zapisz **Cały plik z historią** i wczytaj do EWMAPA i C-GEO. Sprawdź: czy pierwotna działka jest w archiwum, czy obie części mają właściwe punkty graniczne i czy budynek wskazuje na właściwą działkę.
- [ ] **4.37 Znaki umowne.** Włącz **GML 2021**, wczytaj prawdziwy GESUT i BDOT500 i wydrukuj fragment w 1:500. Porównaj linijką kilka znaków z załącznikiem nr 4 (Dz.U. 2021 poz. 1385) i z wydrukiem z EWMAPY. Sprawdź szczególnie: kolej linową (OTKL, kwadraty co 20 mm według rysunku, a tabela mówi 2 mm), groty linii napowietrznych, skarpy i schody. Przesuń i obróć kilka opisów, zapisz plik i sprawdź w EWMAPA i C-GEO, czy opisy stoją w tych samych miejscach i pod tym samym kątem.
- [ ] **4.7 Chmura punktów stąd:** wycinek z serwera GUGiK zapisuje się i staje we właściwym miejscu.

## Sprawdzone 27.12.2026 na Twoich plikach

Program w Chrome, pliki z `test_formaty` i `test_gml`. Wszystko lokalnie.

| Plik | Wynik |
|---|---|
| EGiB 206 MB | 155 990 obiektów po 6 s, 9899 działek jak w pliku |
| GESUT 88 MB | 73 230 obiektów po 6 s; przewody i urządzenia z wysokościami stoją w 3D (13 160) |
| DXF: działki, elektro, zakres; SHP; KML | liczby obiektów takie same jak w GDAL, układ rozpoznany |
| DWG: NMT 3D i model LOD300 | 174 635 i 152 003 obiekty, scena 3D po około 2 s |
| DWG z samymi bryłami i z powierzchnią Civil 3D | program mówi, czego nie wczytał i dlaczego |
| EVR i GeoTIFF; GeoPackage | obrazy widać; GeoPackage pokazuje listę pięciu warstw do wyboru |
| Pola działek EGiB | 9899 działek: różnica z GDAL poniżej 0,0001 m²; od pola ewidencyjnego średnio 4 m² |
| Topologia działek EGiB | 12 s, jedna luka i 27 wierzchołków bez pary (nie sprawdzone w terenie ani w innym programie) |

**Znalezione i naprawione przy okazji:**

- Po wczytaniu GESUT-u albo rozrzuconych budynków mapa była pusta, bo znaki mapy zasadniczej mają limit skali. Teraz widać zarys warstwy.
- Raster spoza widoku nie przesuwał mapy, więc wyglądało to na nieudane wczytanie. Teraz mapa do niego przechodzi.
- Warstwy z polem `fid` (zwykłe po eksporcie z QGIS) nie dało się zapisać do GeoPackage. Teraz pole dostaje nazwę `fid_1`.
- Archiwum ZIP z chmurą PLY dawało komunikat „0 obiektów, bez błędów”. Teraz program mówi, żeby je rozpakować.

## Co wypadło i co poczeka

Ze starej listy (296 punktów):

| Co się stało | Punktów |
|---|---|
| połączone w 36 punktów powyżej (część dodana teraz) | 54 |
| wypadły: dotyczyły rzeczy przebudowanych, naprawionych albo pilnowanych testami | 31 |
| zamknięte dziś na Twoich plikach | 4 |
| poczekają do czasu po wydaniu | 207 |

Powód przy każdym punkcie, który wypadł, jest w [docs/weryfikacja-szczegoly.md](docs/weryfikacja-szczegoly.md).

Po wydaniu, według wagi:

1. **Zapis poza Pikietę:** PostGIS, WFS-T na prawdziwym serwerze, GeoPDF w Acrobacie, EVR w EWMAPIE. Wymagają cudzych systemów.
2. **Praca w terenie:** odbiornik RTK, poprawki NTRIP, tyczenie, mapa offline w trybie samolotowym.
3. **Skany, chmury i modele:** E57, LAZ, modele z drona, LandXML, wpasowanie na tarcze.
4. **Narzędzia specjalne:** spływ wody, kriging, trasy, wzory linii i style QML, powiązania tabel, skrypty.
5. **Usługi rzadkie:** kafle wektorowe, OGC API Tiles i Maps, CSW, ATOM, układy poza Polską.
