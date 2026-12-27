# Weryfikacja: pełna lista

Szczegółowa lista z czasu budowy programu (22–27.12.2026). To, co trzeba sprawdzić przed wydaniem, jest w [WERYFIKACJA.md](../WERYFIKACJA.md).

Oznaczenia: `[x]` sprawdzone, `[>]` przeniesione do bieżącej listy pod podanym numerem, `[-]` wypadło (powód w nawiasie), `[ ]` poczeka do
czasu po wydaniu. **[D]** tylko w programie na komputer, **[P]** da się też w przeglądarce.

## Warstwa sieciowa i debuger (moduł 1)

- [>] **(teraz: 4.4)** **[D]** Nakładka bez CORS, np. „Uzbrojenie terenu” z katalogu, w układzie innym niż jej własny: obraz
  powinien się przeliczać, a w debugerze (Usługi sieciowe → Debuger) zapytania mają stan, czas i treść.
- [ ] **[D]** Debuger: filtr błędów, „Powtórz zapytanie”, zapis dziennika do JSON (okno zapisu).

## Pokaż w portalu (moduł 2)

- [ ] **[D]** „Wskaż” i kliknięcie na mapie otwiera portal w przeglądarce systemowej (wtyczka opener).
- [ ] **[P]** StreetView: przeciągnięcie ustawia kierunek patrzenia.
- [ ] **[D]** Tabela punktów: zaznacz jeden punkt, przycisk ze szpilką otwiera go w wybranym portalu (skala ok. 1:2000).
  Adresy sprawdzone skryptem dla PKiN (Geoportal, Geoportal2, C-Geoportal).

## Pobierz dane GUGiK (moduł 3)

- [>] **(teraz: 1.7)** **[P]** Działki EGiB dla obrębu, np. `120907_4.0001`: postęp, okno zapisu `.gml`, warstwa ze stylem EGiB
  (opisy numerów działek). Usługa zbiorcza ma już CORS (22.12.2026): w przeglądarce pobrane 10 051 działek
  i 3366 budynków tego obrębu; okno zapisu pliku nie było klikane.
- [ ] **[P]** Budynki EGiB z widoku mapy; „Tylko geometria i identyfikator”: mniejszy plik, brak atrybutów.
- [ ] **[D]** Granice PRG (np. gminy w powiecie `1209`).
- [ ] **[P]** Lista identyfikatorów z `*`.
- [ ] **[D]** Nazwy PRNG (miejscowości, obiekty fizjograficzne): punkty z nazwą jako opisem.
- [ ] **[D]** Skorowidze: ortofotomapa, NMT, NMPT, LIDAR; lista lat z opisu usługi, opcja „najnowszy z arkuszami
  w obszarze”, lista arkuszy z rozmiarem, „Pobierz” otwiera plik w przeglądarce systemowej, „Kopiuj adresy”,
  „Lista .txt”. Siatka arkuszy na mapie z godłem jako opisem.
- [ ] **[P]** Prostokąt na mapie: „Narysuj na mapie”, przeciągnięcie, ramka zostaje, Esc anuluje rysowanie.
  W przeglądarce sprawdzone: LIDAR EVRF2007 dla prostokąta w Krakowie (35 arkuszy z 2025).
- [ ] **[D]** Obszar „Z zaznaczonych obiektów (N)”: zaznacz działki na warstwie GML (Ctrl+klik), w „Prostokąt na mapie”
  przycisk ustawia prostokąt otaczający (zapas 1 m), np. do pobrania budynków dla wybranych działek.
- [ ] **[D]** Gotowe paczki: dla działek/budynków EGiB i transakcji RCN przy jednostce TERYT przyciski
  „GeoPackage powiatu” i „GeoParquet województwa” z rozmiarem i datą (zapytanie HEAD tylko w desktopie);
  kliknięcie pobiera plik przeglądarką systemową. Adresy sprawdzone curlem (1209, 12).
- [ ] **[D]** Anulowanie długiego pobierania.
- [ ] **[D]** Modele wysokościowe (WCS): NMT 1 m KRON86 (GeoTIFF), NMT EVRF2007 i NMPT (siatka ASCII `.asc`) dla
  obrębu albo prostokąta; okno zapisu, plik otwiera się w QGIS w EPSG:2180 z wysokościami (Kraków ok. 200 m).
  Zapis binarny przez `tauri-plugin-fs` (`writeFile`, nowe uprawnienie `fs:allow-write-file`). Obszar ponad 16 mln
  komórek odrzucany z komunikatem.

## EZiUDP (moduł 4)

- [>] **(teraz: 1.8)** **[P]** Wyszukiwanie po TERYT (np. `1209`), „Z mapy” (gmina w klikniętym punkcie), filtry.
- [ ] **[P]** „Zapisz listę na urządzeniu”, potem wyszukiwanie bez sieci. Od 22.12.2026 dane z `api.php` (JSON,
  CORS) zamiast strony HTML; sprawdzić też w aplikacji na komputer.
- [ ] **[P]** „+ WMS/WFS” otwiera „Usługę z adresu” i od razu ją sprawdza; „Geoportal”, „Walidator”, „Karta EZiUDP”
  otwierają przeglądarkę systemową.
- [ ] **[P]** „Przybliż” przy polu TERYT i „Na mapie” przy zbiorze przybliżają do jednostki (zasięg z ULDK, działa
  też w przeglądarce). „Z mapy” (gmina w punkcie) też przez ULDK. Sprawdzone w przeglądarce: województwo, powiat,
  gmina, obręb, punkt w Krakowie.

## Usługi z adresu (moduł 5)

- [ ] **[P]** Tryb Auto na adresie z jednym rodzajem usługi i na adresie, który nie odpowiada (pigułka „Bez odpowiedzi”).
- [ ] **[D]** ATOM: kanał planów miejscowych igeomap (w przeglądarce podwójny nagłówek CORS), „Pliki zbioru”,
  „Wczytaj GML”.
- [ ] **[D]** WCS z adresu (Auto albo „WCS”), np.
  `https://mapy.geoportal.gov.pl/wss/service/PZGIK/NMT/GRID1/WCS/DigitalTerrainModel`: lista pokryć, opis (układ,
  komórka, osie), format, obszar z widoku mapy albo prostokąta z „Pobierz dane”, „Odśwież” po przesunięciu mapy,
  zapis pliku. W przeglądarce sprawdzone tylko odczyty opisów (zapisane odpowiedzi).
- [ ] **[P]** Kafle wektorowe: „Usługa z adresu” → Auto albo „Kafle wektorowe / OGC API Tiles” z adresem
  `https://tiles.openfreemap.org/planet` (TileJSON), wybór warstw (np. building, transportation), kolor; nakładka
  w układzie PL-2000/PL-1992 zgodna z ortofotomapą, licznik obiektów w panelu warstw, krycie, „Przybliż do warstwy”.
  W przeglądarce sprawdzone przez skrypt na Krakowie (3636 obiektów, zgodność z ortofotomapą); okno dodawania
  nie było klikane.
- [ ] **[P]** OGC API Tiles: `https://demo.ldproxy.net/daraa` (33 warstwy kafli wektorowych) i kolekcja
  `…/daraa/collections/AgricultureSrf`. Mapa w Syrii, więc tylko sprawdzenie, że rysuje.
- [ ] **[P]** OGC API Maps: `https://demo.pygeoapi.io/master` (Auto znajduje Features i Maps) albo kolekcja
  `…/collections/mapserver_world_map`; nakładka obrazowa przeliczana do układu mapy, „Ustaw jako podkład”.
  W przeglądarce sprawdzone: dodanie przez okno i obraz nad Polską w PL-2000.
- [ ] **[P]** CSW: katalog Geoportalu i `metadane.podgik.pl`, „tylko usługi”, otwarcie WMS/WFS z rekordu.

## Panel warstw i przybliżanie

- [-] **(wypadło: układ okna sprawdzają testy)** **[P]** Karty „Historia” i „Warstwy” w panelu bocznym; przycisk „Warstwy” na mapie i na karcie Mapa;
  na wąskim ekranie panel nad mapą i zamyka się po przybliżeniu.
- [ ] **[P]** „Przybliż do warstwy” przy nakładce dodanej z adresu (zasięg z opisu usługi) i przy nakładce
  z katalogu (pierwsze kliknięcie pobiera opis).
- [-] **(wypadło: dotyczyło przejścia ze starego układu)** Ustawienie z poprzedniej wersji: kto miał otwarty pływający panel warstw, powinien mieć kartę „Warstwy”.

## Raport

- [x] **(automat: rysunek w każdej pozycji raportu)** **[P]** Rysunek w raporcie: przy gęstych punktach opisy nie zachodzą na siebie ani na znaki (sprawdzone
  skryptem dla trzech punktów w odległości poniżej 1 m); przełącznik „rysunek” przy pozycji raportu usuwa rysunek
  z podglądu, wydruku i HTML i przywraca go po ponownym zaznaczeniu.
- [>] **(teraz: 1.6)** **[D]** Druk do PDF z rysunkiem w oknie desktopowym.

## Cofanie (Ctrl+Z, Ctrl+Y)

- [x] **(automat: punkty, atrybuty, geometria, skróty)** **[P]** Przyciski ze strzałkami obok nazwy programu i skróty Ctrl+Z, Ctrl+Y (Ctrl+Shift+Z): podpowiedź mówi,
  co zostanie cofnięte. Sprawdzić na: dodaniu i usunięciu punktów, edycji w tabeli punktów, zmianie układu
  z przeliczeniem, wpisywaniu danych w oknie obliczenia, dodaniu i usunięciu pozycji raportu, wczytaniu
  wykazu i otwarciu projektu z pliku. Krok powstaje po przerwie w pracy (0,4 s, najwyżej co 2 s), więc szybkie
  wpisywanie cofa się porcjami.
- [ ] **[P]** W polu tekstowym (wyszukiwanie, komórka tabeli w edycji, pole obliczenia) Ctrl+Z cofa tylko wpisany
  tekst, nie projekt.
- [ ] **[P]** Okno obliczenia po cofnięciu pokazuje przywrócone dane (nie stare wartości z pamięci komponentu).
- [x] **(automat: w przeglądarce)** **[D]** Zmiana atrybutu w tabeli GML, cofnięcie i ponowienie: wartość w tabeli, widoku obiektu i opis na
  mapie. Po usunięciu albo zwolnieniu warstwy cofnięcie kończy się komunikatem. Sprawdzone skryptem
  w przeglądarce (punkty, obliczenia, atrybut działki, opis na mapie, komunikat po usunięciu warstwy).

## Rastry wysokościowe (NMT)

- [>] **(teraz: 1.7)** **[D]** „Pobierz dane GUGiK” → NMT 1 m KRON86 (GeoTIFF) albo EVRF2007 (siatka ASCII) dla obrębu: po zapisie
  raster jest od razu na mapie (cieniowanie z kolorem wysokości), w panelu Warstwy.
- [ ] **[D]** Po ponownym uruchomieniu aplikacji raster z pliku wraca (ścieżka w ustawieniach); po usunięciu pliku komunikat i wpis znika z listy.
- [x] **(automat: GeoTIFF i siatka ASCII)** **[P]** Panel Warstwy → „Raster, LAS” (GeoTIFF, siatka ASCII, LAS); dla siatki ASCII wybór układu (PL-1992 domyślnie, PL-2000 strefy) przesuwa raster.
- [>] **(teraz: 2.8)** **[P]** Wysokość pod kursorem (H w pasku współrzędnych), zgodna z QGIS w tym samym miejscu.
- [x] **(automat: wysokości policzone niezależnie)** **[P]** Tabela punktów → przycisk z górą: H z NMT dla zaznaczonych (bez zaznaczenia dla wszystkich), punkty
  poza rastrem bez zmian, Ctrl+Z cofa. Sprawdzone w przeglądarce: Kraków 1500 × 1000 komórek wczytany w 0,4 s,
  H = 203,96 m jak w GDAL, cieniowanie widoczne (wały Wisły, Wawel).
- [ ] **[P]** Krycie, kolejność, „Przybliż do rastra”, usuwanie; raster w PL-1992 na mapie w PL-2000 (lekko obrócony).
- [ ] **[D]** WCS z adresu: zapisany GeoTIFF albo ASC też wczytuje się na mapę.
- [x] **(automat: wysokości wierzchołków i raport)** **[P]** Obliczenie „Profil terenu” (grupa Wysokości, Ctrl+K „profil”): wierzchołki z punktów, krok, tabela
  z H i spadkami, wykres z wierzchołkami, wyniki (najniżej, najwyżej, spadki), szkic na mapie, zapis w raporcie
  z próbkami (co któraś przy długim profilu). Sprawdzone w przeglądarce na profilu przez Wawel (793 m, 399 próbek,
  H wierzchołków zgodne z GDAL do interpolacji).

## Eksport DXF

- [>] **(teraz: 1.4)** **[P]** Karta Projekt → grupa DXF → „Punkty”: plik otwiera się w AutoCAD/BricsCAD, QGIS i C-Geo; warstwy
  PUNKTY, NUMERY, WYSOKOSCI, KODY; X rysunku to wschód, Y północ, Z wysokość; polskie litery w kodach poprawne
  (Windows-1250). Wysokość opisów według „Opisy 1:…” (2 mm na papierze). Sprawdzone: GDAL (ogrinfo) czyta punkty,
  opisy i polskie litery.
- [>] **(teraz: 1.4)** **[D]** Widok warstwy GML → „DXF” albo karta Projekt → „Warstwa GML”: każda klasa EGiB na osobnej warstwie,
  działki i budynki jako zamknięte linie, opisy (numery działek) na warstwach `…_OPIS`, teksty kartograficzne
  (`PrezentacjaGraficzna`) na warstwie OPISY z obrotem i wyrównaniem; ukryte klasy pominięte; układ projektu.
  Sprawdzone: 1000 działek z WFS GUGiK w GDAL, przeliczenie PL-1992 → PL-2000 w przeglądarce. Do sprawdzenia
  w AutoCAD: położenie i obrót tekstów kartograficznych na prawdziwym pliku z ośrodka.

## Import DXF

- [x] **(automat: działki z GDAL)** **[P]** Panel Warstwy → „Wczytaj GML albo DXF” albo karta Projekt → „Wczytaj warstwę” z plikiem `.dxf`:
  rysunek jako warstwa (klasa = warstwa DXF), tabela atrybutów (warstwa, typ, tekst, z, kąt), opisy z tekstów,
  układ projektu. Sprawdzić na prawdziwych rysunkach: mapa zasadnicza z ośrodka (bloki jako punkty z nazwą
  bloku), rysunek z AutoCAD 2018+ (UTF-8), z C-Geo albo Geo-Info (Windows-1250), łuki w polilinii, kreskowania.
  Sprawdzone: 1000 działek zapisanych przez GDAL jako HATCH (0,12 s, geometria jak w źródle), obieg eksport →
  import punktów z polskimi literami.
- [ ] **[D]** To samo w desktopie (odczyt pliku poleceniem `raster_read`, które teraz przyjmuje też `.dxf`).

## Arkusze kalkulacyjne

- [x] **(automat: TXT, XLSX i ODS)** **[P]** Karta Projekt → „Wczytaj” wykaz z pliku .xlsx (Excel) i .ods (LibreOffice): pierwszy niepusty arkusz,
  podgląd jak dla TXT (rozpoznanie kolumn, zamiana X/Y), komunikat z nazwą arkusza. Sprawdzić na arkuszu z Excela
  (z formułami: brana jest ostatnia obliczona wartość), z kilkoma arkuszami i z przecinkiem dziesiętnym jako
  tekstem. Stary .xls odrzucany z prośbą o zapis jako .xlsx. Sprawdzone: pliki z LibreOffice (xlsx i ods)
  z nagłówkiem, pustą wysokością i polskimi literami.

## Shapefile

- [x] **(automat: SHP w ZIP z GDAL)** **[P]** „Wczytaj GML, DXF, SHP”: w przeglądarce wybrać razem .shp, .dbf, .prj, .cpg (albo jeden .zip);
  warstwa z atrybutami, układ z PRJ (komunikat podaje EPSG), polskie litery (UTF-8 albo Windows-1250 z CPG,
  bez CPG zgadywane), etykiety z pól `NUMER…`/`NAZWA…`. Sprawdzone: 1000 działek z GDAL w UTF-8 (PL-1992) i
  w Windows-1250 (PL-2000 strefa 7, z ZIP), bez błędów geometrii.
- [ ] **[D]** W desktopie wybór samego .shp: pliki .dbf, .prj, .cpg obok są dociągane same; ZIP też.
- [ ] Shapefile z innych programów: ESRI (PRJ bez kodu EPSG), QGIS, z ośrodka (Windows-1250 bez CPG), punkty 3D
  (wysokość w atrybucie `z`), wieloboki z otworami i wieloczęściowe.

## Serwer MCP

- [ ] `cargo build --release -p pikieta-cli`, potem `claude mcp add pikieta -- <ścieżka>/target/release/pikieta mcp`
  i w Claude Code np. „przelicz punkt X 5788456.49 Y 7500833.51 z 2000/7 do 1992” albo „policz ciąg zamknięty…”:
  agent widzi 11 narzędzi Pikiety, wyniki zgodne z aplikacją. Sprawdzone: testy i sesja przez stdin (inicjalizacja,
  ciąg zamknięty, Helmert); nie sprawdzone z prawdziwym klientem MCP.

## Wczytywanie: GeoJSON, KML/KMZ, GPX, CSV z WKT

- [x] **(automat: GeoJSON, KML, GPX, CSV)** **[P]** „Wczytaj warstwę z pliku”: GeoJSON (WGS 84 i dawne pole `crs` z EPSG), KML i KMZ (foldery jako klasy,
  ExtendedData jako atrybuty), GPX (punkty, trasy, ślady), CSV z kolumną WKT (także CURVEPOLYGON/MULTISURFACE
  z GDAL). Współrzędne przeliczane do układu projektu; komunikat podaje układ źródła. Sprawdzone: pliki z GDAL
  (1000 działek) w każdym formacie, wierzchołki zgodne ze źródłem.
- [ ] **[P]** Rozpoznawanie układu po współrzędnych, gdy plik go nie podaje (CSV, DXF, Shapefile bez PRJ):
  PL-2000 (strefa z pierwszej cyfry Y), PL-1992; inaczej układ projektu. Sprawdzić na DXF z ośrodka i CSV z QGIS.

## Warstwy na wspólnym silniku (etapy 1 i 2 przebudowy)

- [x] **(automat, w oknie programu jednorazowo)** Otwarcie GML, SHP, DXF, GeoPackage z milionem obiektów i warstwy z treści;
  zmiana komórki i „Zapisz zmiany w pliku”, wynik odczytany przez GDAL.
- [x] **(automat)** Odczyt i zapis każdego formatu zgodny z GDAL: atrybuty, geometria, układ, polskie znaki.
- [x] **(automat)** Typ pola pilnuje wartości; zmiany wracają po ponownym otwarciu; usunięcie obiektu w pliku projektu.
- [ ] **[D]** „Przerwij” przy wczytywaniu bardzo dużej warstwy.
- [>] **(teraz: 1.1)** **[D]** Plik zmieniony w QGIS przy otwartej Pikiecie: zapis odmawia z komunikatem, a po ponownym wczytaniu
  „Nałóż mimo to” trafia w te same obiekty.
- [ ] **[D]** MapInfo TAB i MIF z innego programu.
- [-] **(wypadło: etap wczytywania pokazuje się w każdym układzie)** **[P]** Otwarcie na telefonie pliku innego niż GML: pierwszy raz pobiera się ok. 4 MB, widać etap.
- [ ] Wysokości: przesunięcie wierzchołka linii 3D w GeoPackage daje komunikat, że dostał wysokość sąsiada.

## Układ projektu poza Polską (etap 3)

- [x] **(automat)** Projekt w EPSG:25832 z GeoPackage i GML, przeładowanie; przeliczenie punktów do UTM 34 zgodne z PROJ
  i z powrotem; punkt spoza zasięgu blokuje zmianę zamiast zostać bez przeliczenia.
- [ ] **[P]** Karta Mapa → „Układ współrzędnych” → „Inny układ…”: wyszukiwanie, np. `UTM 32`, `27700`, `Czech`.
- [ ] **[P]** Podkład OSM i zagraniczny WMS w układzie projektu poza Polską: obraz na swoim miejscu (sprawdzone tylko warstwy
  z plików, nie obraz usług).
- [ ] **[D]** To samo w aplikacji na komputer.

## Drzewo warstw i projekt w wersji 2 (etap 3)

- [x] (automat) Usługa nad warstwą z pliku i między dwiema warstwami, grupy (przeciąganie myszą i palcem, wyłączanie, rozwiązanie),
  kolejność po przeładowaniu, projekt z grupą i usługą otwarty na czystym urządzeniu, projekt w wersji 1.
- [ ] **[P]** Panel „Warstwy” jest czytelny przy 10 i więcej warstwach; przyciski Wyżej, Niżej, Usuń i krycie są teraz pod ikoną suwaków.
- [>] **(teraz: 1.2)** **[D]** Projekt z rastrem NMT i warstwą z dysku: zapisz, zacznij nowy, otwórz. Raster wraca na swoje miejsce w drzewie.
- [ ] **[P]** Duży GML z usługą wsuniętą między dwie warstwy: przesuwanie mapy nadal płynne (obraz jest kopiowany w każdej klatce).
- [ ] **[P]** Druk mapy, gdy usługa leży nad warstwą z pliku.
- Adres usługi zapisuje się w projekcie i w odnośniku do widoku w całości. Jeśli zawiera klucz dostępu, trafi do odbiorcy pliku.

## Style i etykiety (etap 4)

- [x] (automat) Kategorie, przedziały, filtr, etykieta ze skalą, kalkulator z cofaniem, wczytanie QML i SLD zapisanych przez QGIS,
  kolory sprawdzone na pikselach mapy.
- [ ] **[P]** Twój własny styl QML z pracy: wygląd podobny jak w QGIS, a uwagi w panelu mówią, czego nie odtworzono.
- [>] **(teraz: 1.1)** **[D]** **Na kopii pliku:** kalkulator dodaje pole w GeoPackage, „Zapisz zmiany w pliku”, nowe pole widać w QGIS.
- [ ] **[P]** Etykiety przy dużej liczbie obiektów: przesuwanie mapy nadal płynne.
- [ ] **[P]** Własna etykieta i filtr na warstwie EGiB: znaki mapy zasadniczej zostają bez zmian.

## Rastry z silnika i chmury punktów (etap 5)

- [x] (automat) Kafle, style, spadki, warstwice, kalkulator, przycięcie, chmura LAS z modelem terenu, GeoTIFF spod adresu kawałkami.
- [-] **(wypadło: błąd naprawiony i pilnowany testem)** **[P]** Kierunek światła w cieniowaniu: dolina wygląda jak dolina. Do 23.12.2026 światło padało z południowego zachodu.
- [ ] **[D]** Prawdziwy plik LAZ z GUGiK (skorowidz LIDAR): podgląd, klasy, „Model wysokościowy z punktów” i porównanie z NMT z GUGiK.
- [>] **(teraz: 4.5)** **[D]** Ortofotomapa GeoTIFF kilka GB: przesuwanie płynne, pamięć programu nie rośnie do rozmiaru pliku.
- [ ] **[P]** COG spod adresu w internecie (panel „Z adresu”, wklej adres `.tif`). Serwer musi zezwalać na odczyt (CORS), w aplikacji na komputer nie musi.
- [ ] **[D]** Operacje pytają o plik wyniku; w przeglądarce wynik jest warstwą, a do pliku zapisuje „Zapisz plik”.
- [-] **(wypadło: zbyt ogólne, zastąpione przez 3.x)** **[P]** Kafle na telefonie.

## Analiza (etap 6)

- [x] (automat) Formularz, zaznaczone obiekty, błędy, historia z ponowieniem, SQL, punkty projektu z rastrem; wyniki jak w QGIS i GDAL.
- [>] **(teraz: 2.9)** **[P]** Twoje typowe zadanie na prawdziwych danych, np. działki EGiB i sieć GESUT: bufor, przycięcie, „Powierzchnia i długość”; wynik porównany z QGIS.
- [ ] **[D]** To samo na dużej warstwie z dysku; „Przerwij” zatrzymuje pracę.
- [ ] **[D]** Raster wynikowy: pytanie o plik, warstwa na mapie po zapisaniu.
- [-] **(wypadło: trafia do pytania ogólnego 1.9)** **[P]** Nazwy narzędzi i opisy parametrów są zrozumiałe bez instrukcji.
- [-] **(wypadło: karta „Analiza” przebudowana)** **[P]** Karta „Analiza” i formularze na telefonie.
- [ ] Serwer MCP: poproś agenta o bufor i przycięcie na plikach z dysku (`claude mcp add`, patrz README). Pliki zapisuje tam, gdzie mu wskażesz; istniejących bez zgody nie zastępuje.

## Wydruki (etap 7)

- [x] (automat) Skala i położenie warstw na arkuszu, rozmiar strony PDF, seria po obiektach i na siatce, wykaz na kilku stronach, usługi z CORS i bez.
- [>] **(teraz: 1.6)** **[P]** **Zmierz linijką** wydruk PDF w 100%: krzyże siatki co 10 cm i podziałka.
- [ ] **[P]** Ortofotomapa i działki KIEG na arkuszu A3 w 200 dpi: obraz ostry, serwery odpowiadają na tak duże zapytanie.
- [>] **(teraz: 1.6)** **[D]** „Drukuj” i „Zapisz PDF” w aplikacji na komputer; usługa bez CORS jest na wydruku.
- [ ] **[P]** Tabelki polskich wzorów: czy pola odpowiadają temu, czego wymaga Twój ośrodek.
- [ ] **[P]** Karty działek dla obrębu EGiB (seria po obiektach) z numerem i polami z ewidencji.
- [ ] **[P]** Zestaw danych dla Twojego powiatu: karta Usługi sieciowe, EZiUDP, kod TERYT, „Wczytaj zestaw”.

## GDAL i instalatory (etap 8)

- [x] (automat, tylko na komputerze z GDAL) Zamiana geobazy, DGN i IMG; błąd i przerwanie nie ruszają istniejących plików.
- [ ] **[D]** Projekt → Geobaza: prawdziwy katalog `.gdb` z urzędu; polskie nazwy pól i układ.
- [ ] **[D]** Plik DGN: warstwa w dobrym miejscu (format nie podaje układu).
- [>] **(teraz: 4.6)** **[D] Windows:** GDAL znajduje się sam, gdy jest zainstalowany tylko QGIS.
- [>] **(teraz: 4.1)** **[D]** Instalator na czystym Windows i Linux; dwuklik na pliku `.pikieta` otwiera projekt.
- [ ] Wydanie próbne: znacznik `v…` tworzy szkic wydania z kompletem plików.

## Tabele

- [-] **(wypadło: tabele zmieniły się od tego czasu kilka razy, działanie sprawdzają testy)** **[P]** Tabele punktów, warstw i usług wyglądają i działają jak dotąd (mają teraz wspólną ramę), także na telefonie.

## Bez modułu „Polska” (etap 3)

- [x] (automat) Wyłączenie chowa usługi GUGiK, polskie portale, katalog i układy; żadnych zapytań do polskich serwerów; wyszukiwanie miejsca
  trafia do punktów w EPSG:25832.
- [ ] **[P]** Podkład OpenStreetMap w EPSG:25832 i w układzie brytyjskim (EPSG:27700): obraz we właściwym miejscu, czytelne napisy.
- Wyszukiwarka bez modułu wysyła wpisany tekst do Nominatim (OpenStreetMap), jedno zapytanie po naciśnięciu Enter.

## Język angielski (etap 3)

- [x] (automat) Główne karty, katalog usług, wszystkie okna obliczeń i widok warstwy bez polskich napisów; przełącznik w obie strony
  nie zmienia projektu; komplet tłumaczeń interfejsu.
- [ ] **[P]** Terminy geodezyjne po angielsku przejrzane przez kogoś, kto ich używa, np. nawiązanie = backsight, domiar = offset,
  miara bieżąca = chainage, obręb = cadastral district, odchyłka = misclosure. Słownik: `app/src/lib/i18n/en.json`.
- [ ] **[D]** Przełączenie języka w oknie programu na komputerze i na Androidzie; systemowe okna plików.
- [-] **(wypadło: komplet widoków po angielsku sprawdzają testy)** **[P]** Szerokość wstążki i przycisków po angielsku na telefonie.
- Raport i nazwy grup zostają w języku, w którym powstały. Atrybuty i nazwy klas z plików nie są tłumaczone.

## GeoPackage (desktop)

- [ ] **[D]** „Wczytaj warstwę z pliku” → plik .gpkg: okno z listą warstw (rodzaj, liczba obiektów, EPSG), wybór
  warstw; każda jako osobna warstwa Pikiety, czytana z pliku (wyboru obszaru już nie ma, bo mapa sama pobiera
  widoczny fragment). Sprawdzić na paczce powiatu
  z opendata (link w „Pobierz dane GUGiK” → jednostka → GeoPackage powiatu). Sprawdzone w rdzeniu na paczce 1209
  (199 MB): 1831 działek z widoku 2 × 2 km w 0,08 s, 81 136 budynków w 0,76 s, bez błędów geometrii.
- [x] **(automat: jedna i dwie warstwy)** **[P]** W przeglądarce .gpkg otwiera się w całości w pamięci.

## Wyszukiwarka nad mapą

- [x] **(automat: identyfikator działki, zapisana odpowiedź)** **[P]** Pole „Działka, adres, miejscowość, TERYT” obok przycisku Warstwy: identyfikator działki
  (120907_4.0001.374/3), „obręb numer” (Sułkowice 374/3: działki z kilku obrębów o tej nazwie), adres
  („Kraków, Rynek Główny 1”), miejscowość, kod TERYT. Wybór wyniku przybliża i wyróżnia obrys albo punkt;
  przy adresie przycisk dodaje punkt projektu. Sprawdzone w przeglądarce (ULDK i UUG mają CORS).

## OGC API GUGiK i katalog

- [ ] **[P]** „Pobierz dane GUGiK” → grupa „Adresy, granice i nazwy (OGC API GUGiK)”: punkty adresowe, ulice,
  granice województw, powiatów, gmin, jednostek i obrębów, nazwy geograficzne; jednostka, widok albo prostokąt;
  działa w przeglądarce. Sprawdzone: obręb Sułkowice: 3096 punktów adresowych w 7,6 s (etykiety z numerów),
  8 obrębów. Serwer GUGiK odpowiada na granice obrębów bardzo wolno (jedna strona 150 s): komunikat w panelu.
- [ ] **[P]** Katalog: „Punkty adresowe” i „Ulice” (OGC API, obiekty z atrybutami), „Transakcje RCN” (WMS),
  „K-GESUT: hydranty, turbiny, wieże, stacje ładowania”. Sprawdzone: 1002 punkty adresowe w widoku Krakowa,
  RCN WMS.

## Osie WFS i lista warstw

- [ ] **[P]** Panel Warstwy → nakładka WFS dodana z adresu → „Osie”: automatycznie, wschód-północ, północ-wschód;
  zmiana przebudowuje nakładkę. Sprawdzić na powiatowym WFS, który myli osie.
- [ ] **[P]** „Usługa z adresu” (WFS, OGC API): przy warstwach liczba obiektów, liczba pól i układy, liczone
  w tle. Sprawdzone: RCN (lokale 4 950 030, jak w eksplorerwfs.pl), punkty adresowe OGC API (8,66 mln).
  Liczba pól z DescribeFeatureType bywa o 1–2 większa niż w innych narzędziach.

## Tabela atrybutów nakładek i zaznaczanie obszarem

- [ ] **[P]** Nakładka WFS, OGC API Features albo kafle wektorowe w panelu Warstwy → w dolnym panelu karta
  z nazwą nakładki: obiekty wczytane w widoku, wyszukiwanie, sortowanie, kompletność pól w nagłówku (procent
  obiektów z wartością), dwuklik przybliża. Sprawdzone: punkty adresowe OGC API.
- [ ] **[P]** Przyciski prostokąt / wielobok / okrąg: obszar na mapie zaznacza obiekty wszystkich widocznych
  nakładek wektorowych i warstw GML, które dotyka; Shift dokłada do zaznaczenia; Esc kończy. Zaznaczone
  pomarańczowe na mapie. Prostokąt i okrąg: dwa kliknięcia (początek, koniec), wielobok: dwuklik kończy.
- [ ] **[P]** „Warunki na serwerze” (WFS, OGC API): pole, warunek (=, ≠, <, >, zawiera z `*`), wartość; warunki
  zapisane przy nakładce, warstwa pobierana od nowa. WFS: filtr FES 2.0 (WFS 2.0) albo Filter 1.1 z BBOX
  (sprawdzone curl na PRG WFS MapServer). OGC API GUGiK nie przyjmuje parametrów pól (400): filtr po
  pobraniu (sprawdzone: 33 adresy z numerem 1 z 2289). Sprawdzić na GeoServerze powiatu i z WFS 1.1.
- [ ] **[P]** CSV (średnik, UTF-8 z BOM, kolumna WKT w układzie mapy), GeoJSON (WGS 84) i „warstwa” (GML
  projektu): zaznaczone, a bez zaznaczenia wszystkie widoczne w tabeli.

## Kontrola działek, sąsiedzi i eksport warstwy

- [ ] **[P]** Panel warstwy GML → „Kontrola działek” → „Sprawdź”: liczby według reguł (nakładanie, luki,
  duplikaty geometrii, powtórzone identyfikatory, wzorzec identyfikatora, poprawność geometrii), lista zgłoszeń
  (kliknięcie zaznacza działki i przybliża), znaczniki na mapie (czerwone błędy, pomarańczowe luki z obrysem),
  „Niepełne atrybuty”. W warstwie EGiB sprawdzane są tylko działki. Sprawdzone: 356 działek z WFS EGiB
  (usługa zbiorcza) w 0,2 s: bez nakładania, 3 luki przy brzegu pobranego prostokąta (działki spoza niego).
  Sprawdzić na danych z prawdziwymi błędami (nakładanie, duplikaty), dobór tolerancji.
- [ ] **[P]** „Sąsiedzi zaznaczonych”: dodaje do zaznaczenia obiekty tej samej klasy stykające się z zaznaczonymi
  (wspólny wierzchołek albo wierzchołek na krawędzi). Sprawdzone: działka 202/4 → 4 sąsiadów.
- [x] **(automat: zapis i ponowne wczytanie każdego formatu)** **[P]** Panel warstwy GML → „Zapisz jako…”: GeoJSON, KML, GPX (WGS 84), CSV z WKT, Shapefile w ZIP (układ
  projektu), bez ukrytych klas. Sprawdzone w przeglądarce: wszystkie pięć formatów się tworzy; otworzyć pliki
  w QGIS i Google Earth.
- [x] **(automat: zapis z warstwami klas)** **[P]** DXF w przeglądarce: wcześniej mógł nie działać (lista ukrytych klas ze stanu Svelte nie
  przechodziła do wątku roboczego); poprawione, sprawdzić zapis DXF w przeglądarce.

## Pomiar, druk i odnośnik do widoku

- [ ] **[P]** Wstążka Mapa → „Odległość” / „Powierzchnia”: klikanie wierzchołków, dwuklik kończy, Shift dokłada
  kolejny pomiar, Esc wyłącza. Opis przy kursorze: długość w układzie i na elipsoidzie, ostatni odcinek;
  powierzchnia w m² i ha (układ i elipsoida), obwód. Sprawdzone liczbowo w strefie 7 (600 m → 600,05 m na
  elipsoidzie, 1 ha → 1,0002 ha) i rysowanie w przeglądarce.
- [-] **(wypadło: sprawdzają testy, obok jest teraz skala liczbowa)** **[P]** Podziałka w lewym dolnym rogu mapy (stale).
- [ ] **[D]** „Drukuj”: mapa w rozmiarze A4 poziomo z nagłówkiem (tytuł z nazwy projektu, data, układ, skala,
  warstwy), okno drukowania (PDF przez „Zapisz jako PDF”); po zamknięciu okna widok wraca. Sprawdzone
  w przeglądarce bez okna drukowania (układ strony, skala); sprawdzić prawdziwy wydruk w Chrome, Firefox
  i w aplikacji desktopowej (WebKitGTK).
- [x] **(automat: otwarcie odnośnika)** **[P]** „Odnośnik”: kopiuje adres z położeniem, podkładem i widocznymi nakładkami (usługi dodane z adresu
  razem z warunkami). Otwarcie adresu w przeglądarce odtwarza widok; wklejenie odnośnika w wyszukiwarkę nad
  mapą też (także w aplikacji desktopowej, gdzie odnośnik to sama część po „?”, chyba że zbudowano ją
  z `VITE_WEB_URL`). Sprawdzone: zapis i odczyt odnośnika z nakładką z katalogu.

## GeoParquet, FlatGeobuf, GeoPackage (zapis)

- [x] **(automat: FlatGeobuf z GDAL)** **[P]** Wczytaj warstwę → plik `.fgb` (FlatGeobuf) albo `.parquet` (GeoParquet, geometria WKB), także
  w ZIP. Sprawdzone: FlatGeobuf z GDAL 3.12 (z indeksem przestrzennym, wieloboki z łukami EGiB jako
  CurvePolygon) i przykład GeoParquet z repozytorium OGC (zapisany przez Arrow 23, Snappy), w przeglądarce.
  Sprawdzić pliki z QGIS, DuckDB, GeoPandas, Overture Maps (ZSTD), duże pliki (setki MB: cały plik w pamięci).
  GeoParquet z geometrią GeoArrow (nie WKB) i kolumny zagnieżdżone nie są obsługiwane (komunikat).
- [x] **(automat: ponowne wczytanie)** **[P]** „Zapisz jako…” → FlatGeobuf, GeoParquet (układ projektu). Sprawdzone: GDAL czyta nasz FlatGeobuf
  (356 działek, typy pól, numery z zerami wiodącymi jako tekst); GeoParquet czytany z powrotem przez Pikietę
  (Snappy, 80 KB na 356 działek). Otworzyć nasz GeoParquet w QGIS (GDAL z Parquet), DuckDB albo GeoPandas:
  tu nie było czym sprawdzić (GDAL bez sterownika Parquet).
- [ ] **[D]** „Zapisz jako…” → GeoPackage (tylko aplikacja desktopowa). Sprawdzone: GDAL czyta plik (356
  wieloboków, EPSG:2180, pola). Sprawdzić w QGIS i zapis w Tauri.

## Edycja geometrii GML

- [x] **(automat: przeciągnięcie wierzchołka i cofnięcie)** **[P]** Panel warstwy GML → „Zaznaczony obiekt” → „Edytuj geometrię”: wierzchołki na mapie (fioletowe),
  przeciągnięcie wierzchołka przesuwa, przeciągnięcie krawędzi dodaje wierzchołek, Alt+klik usuwa;
  przyciąganie do punktów projektu i wierzchołków widocznych warstw GML; każda zmiana to krok Ctrl+Z
  (podgląd na mapie wraca razem z cofnięciem); Esc albo „Zakończ edycję”. Sprawdzone w przeglądarce:
  przesunięcie wierzchołka myszą, cofnięcie, ponowienie, przeliczenie PL-1992 ↔ PL-2000 bez zmiany
  nieruszanych współrzędnych.
- [ ] **[P]** „Nowy jak ten”: rysowanie obiektu tej samej klasy (punkt, linia albo wielobok jak zaznaczony),
  atrybuty skopiowane (identyfikatory gml:id z przyrostkiem `_k<numer>`), nowy obiekt zaznaczony; jeden krok
  cofania. Sprawdzone: wielobok narysowany myszą. Atrybuty kopii (np. idDzialki) trzeba poprawić w tabeli.
- [ ] **[P]** „Usuń” zaznaczone obiekty (Ctrl+Z przywraca); liczby klas bez usuniętych, tabela bez nich.
- [>] **(teraz: 1.1)** **[P]** Zmiany zapisane w programie i odtwarzane po ponownym uruchomieniu (sprawdzone po przeładowaniu
  strony), eksport GML z nowymi geometriami. Sprawdzić w aplikacji desktopowej (Tauri) i eksport do pliku
  źródłowego, otwarcie wyniku w QGIS/EWMAPA/walidatorze GUGiK.
- Ograniczenia: edytowana geometria jest zapisywana jako proste elementy GML 3.2 (Point, LineString,
  Polygon z LinearRing, Multi…): łuki stają się łamanymi, wysokości (srsDimension 3) znikają. Obiekt bez
  elementu geometrii nie da się edytować. Po każdej zmianie bufor mapy liczony jest od nowa (przy bardzo
  dużych plikach zmiana może trwać ok. sekundy).

## Układ na telefon

Sprawdzone tylko w emulacji telefonu w przeglądarce (375×812, 320×640, 740×360), klikaniem, nie na prawdziwym urządzeniu.

- [ ] **[P]** Telefon pionowo (Android Chrome, iPhone Safari): mapa na cały ekran, dolny pasek (Mapa, Tabele,
  Oblicz, Warstwy, Więcej), panel przeciągany za uchwyt (połowa, cały ekran, w dół zamyka). Układ wybiera się sam.
- [>] **(teraz: 3.1)** **[P]** Chrome na Androidzie z paskiem przeglądarki na dole: dolny pasek aplikacji, skala mapy i panele są nad
  nim, a nie pod nim (zgłoszone 22.12.2026; poprawione, sprawdzone tylko przez udawanie zasłoniętego dołu).
- [ ] **[P]** Obrót telefonu: pasek i panel z lewej; po obrocie z powrotem mapa zostaje w tym samym miejscu.
- [>] **(teraz: 3.3)** **[P]** Klawiatura ekranowa: na Androidzie pasek znika, a panel zajmuje resztę ekranu; na iPhonie pole
  nie może chować się pod klawiaturą, a strona powiększać po wejściu w pole.
- [x] **(automat: telefon z dotykiem)** **[P]** Pole punktu w obliczeniu → „Wskaż na mapie”: panel się chowa, kolejne dotknięte punkty trafiają do
  kolejnych pól, „Gotowe” wraca do obliczenia.
- [ ] **[P]** Pomiar, zaznaczanie obszarem, nowy obiekt GML: „Cofnij punkt” i „Zakończ” zamiast dwukliku i Esc.
  Edycja geometrii: przeciąganie wierzchołka palcem, „Usuwaj wierzchołki” zamiast Alt+klik.
- [ ] **[P]** Dotknięcie działki GML albo obiektu nakładki: panel z atrybutami, mapa odsłania dotknięte miejsce.
- [ ] **[P]** Tabele: dotknięcie wiersza dokłada go do zaznaczenia (bez Ctrl), dwa dotknięcia przybliżają.
- [x] **(automat: mysz)** **[P]** Komputer: wskazywanie punktu na mapie dla aktywnego pola obliczenia. Nie działało (kliknięcie mapy
  kasowało czekające pole), poprawione przy okazji; po poprawce sprawdzone tylko w układzie telefonu.

## Narzędzia mapy: Przesuń, Zaznacz, Atrybuty

Sprawdzone w emulacji telefonu sztucznymi zdarzeniami dotyku, nie palcem na prawdziwym ekranie.

- [>] **(teraz: 3.2)** **[P]** Ekran dotykowy: przeciągnięcie palcem zawsze przesuwa mapę, także pierwsze po dotknięciu przycisku
  albo panelu, i nigdy nie otwiera informacji o obiekcie (GFI). Szybkie i powolne ruchy, szczypanie dwoma palcami.
- [x] **(automat: mysz)** **[P]** „Przesuń”: dotknięcie mapy nic nie robi.
- [x] **(automat: punkty, mysz i dotyk)** **[P]** „Zaznacz”: punkt, obiekt GML, obiekt nakładki wektorowej (WFS, OGC API); palcem kolejne dotknięcia
  dokładają i odejmują, panel się nie otwiera, czerwony przycisk z liczbą czyści całe zaznaczenie. Myszą klik
  zastępuje zaznaczenie, Ctrl dokłada, klik w puste miejsce czyści.
- [ ] **[P]** „Atrybuty” (domyślne): jak dotąd, dane obiektu GML albo nakładek. Wybór narzędzia jest pamiętany.
- [ ] **[P]** Pomiar, rysowanie i wskazywanie punktu działają przy każdym narzędziu (przyciski wtedy znikają).
- [x] **(automat)** **[P]** Komputer: kółko myszy i przeciąganie działają bez wcześniejszego kliknięcia mapy.

## Układ 1965 (siatka TRANSPOL)

Automat sprawdza zgodność z ośmioma punktami z TRANSPOL-u (strefa 2, do 1 mm), ale tylko lokalnie, bo siatki nie wolno trzymać
w repozytorium. Strefy 1, 3, 4 i 5 mają te same wzory co PROJ (do 3 mm), a z siatką nie było ich z czym porównać.

- [ ] **[P]** Karta Mapa → Układ współrzędnych → „Inny układ…” → wpisz `1965`. Wskaż `PL_grid_001.bin` z katalogu `PROGRAMY`
  rozpakowanego TRANSPOL-u. Ma się pojawić „Włączona… ok. 2 cm”, także po ponownym uruchomieniu programu.
- [ ] **[D]** To samo w wersji na komputer (siatka trafia do silnika natywnego).
- [>] **(teraz: 2.6)** **[P]** Kilka punktów osnowy w Twojej strefie: współrzędne 1965 z katalogu przeliczone na PL-2000 i porównane z TRANSPOL-em.
- [ ] **[P]** Warstwa i skan mapy w układzie 1965 na tle ortofotomapy, z siatką i bez niej (przesunięcie do ok. 1 m).
- [ ] Jeśli Pikieta ma służyć do pracy zarobkowej: regulamin TRANSPOL-u dopuszcza tylko użytek niekomercyjny, więc trzeba zapytać
  GUGiK o zgodę (przy okazji o dołączenie siatki do programu).

## PostGIS

Odczyt z prawdziwej bazy sprawdza CI (lista tabel, kopia, warunek, zasięg, złe hasło, odmowa zapisu), a okno test w przeglądarce
z podstawionym Tauri. Nikt nie przeszedł jeszcze całej drogi w oknie aplikacji.

- [ ] **[D]** Karta Usługi sieciowe → PostGIS: połączenie z Twoją bazą, lista tabel, wczytanie tabeli „tylko z widocznej części mapy”.
- [ ] **[D]** „Zapamiętaj hasło”: po ponownym uruchomieniu połączenie z listy działa bez hasła. Hasło jest w Menedżerze
  poświadczeń (Windows) albo w pęku kluczy (Linux, np. „Hasła i klucze”) jako „Pikieta PostGIS”. Kosz przy połączeniu je usuwa.
- [ ] **[D]** Windows: czy GDAL z instalacji QGIS ma sterownik PostgreSQL i czy połączenie działa.
- [ ] **[D]** Duża tabela: postęp i „Przerwij”.

## Etap 9: nowe narzędzia, wiele warstw, modele

Sprawdzone automatycznie: zgodność z QGIS dla 16 narzędzi, testy pozostałych, model i wiele warstw w przeglądarce,
w wierszu poleceń i przez MCP (dane testowe, w układzie PL-1992).

- [ ] **[P]** Kontrola topologii na prawdziwych działkach: czy znalezione luki, nakładanie i wierzchołki bez pary są prawdziwymi
  błędami i czy tolerancja 0,05 m oraz 0,01 m² nie daje ich za dużo.
- [ ] **[P]** Podział liniami na prawdziwej działce, także z otworem i wieloczęściowej.
- [ ] **[P]** Interpolacja TIN z własnego pomiaru wysokościowego i warstwice z wyniku.
- [ ] **[P]** Duża warstwa (np. działki gminy): czas topologii, Voronoi i „Linie na wieloboki”.
- [-] **(wypadło: trafia do pytania ogólnego 1.9)** **[P]** Model z historii: czy tworzenie jest zrozumiałe bez instrukcji.
- [ ] **[D]** „Osobno dla kilku warstw” z wynikiem rastrowym: jedno pytanie o folder, istniejące pliki zostają (nowy dostaje `_2`).
- [ ] **[D]** Model z wynikiem rastrowym: pytanie o plik wyniku i zapis.
- [>] **(teraz: 4.2)** **[D]** Zapis i wczytanie modelu przez okna systemowe.

## Etap 11: nowy układ okna

Sprawdzone automatycznie: położenie paneli, zwijanie wstążki, trzy ustawienia tabeli, atrybuty pod warstwami, bąbelki (klik, krzyżyk, kosz, Delete),
powrót układu po przeładowaniu. Obejrzane na zrzutach 1366 × 768, 1600 × 900, 1920 × 1080 i 880 × 700, jasny i ciemny.

- [-] **(wypadło: używane od kilku dni bez uwag)** **[P]** Tabela pod mapą: czy równy podział jest dobry na start i czy przyciski są zrozumiałe.
- [-] **(wypadło: narzędzia są teraz w panelu bocznym)** **[P]** Okno narzędzia nad mapą: czy nie zasłania za dużo na Twoim ekranie.
- [-] **(wypadło: zamyka krzyżyk i „Zamknij wszystkie”, kosz sprawdzają testy)** **[P]** Przeciąganie bąbelka na kosz myszą i palcem (tablet).
- [>] **(teraz: 4.2)** **[D]** Układ w oknie aplikacji na Windows i Linux, także przy skalowaniu ekranu 125% i 150%.

## Etap 13: modele z teksturami, skany, LandXML

Sprawdzone automatycznie: barwy tekstur i wysokości na małych modelach, położenie i obrót, pliki uszkodzone, zapis i odczyt LandXML. Dane są wymyślone,
a plik E57 do testu zapisała ta sama biblioteka, która go czyta.

- [ ] **[P]** Prawdziwy model z drona (OBJ z MTL i zdjęciami): Pix4D, Metashape, RealityScan, OpenDroneMap. Czy położenie zgadza się z ortofotomapą.
- [ ] **[P]** Prawdziwy GLB albo glTF, także wyeksportowany z Blendera.
- [ ] **[P]** Prawdziwy skan E57 (Leica, FARO, Trimble) i PLY: położenie, barwy, intensywność, czas wczytania dużego pliku.
- [ ] **[P]** LandXML z Civil 3D, Bentley albo C-Geo: wczytanie; oraz nasz plik otwarty w tym programie.
- [ ] **[P]** Ortofotomapa i model wysokościowy z modelu porównane z tymi z programu fotogrametrycznego.
- [ ] **[D]** OBJ z dysku: czy materiały i zdjęcia z katalogu wczytują się same.
- [ ] **[P]** Model 3D na telefonie (pamięć).

## Etap 12: wyrównanie sieci

Sprawdzone automatycznie: sieć nawiązana i swobodna zgodna z osobnym wyrównaniem w numpy, niwelacja z rachunkiem ręcznym, wskazanie jednego
błędu grubego, dodanie i ponowne przeliczenie w programie. Dane są wymyślone.

- [>] **(teraz: 2.2)** **[P]** Prawdziwa sieć porównana z programem, którego używasz (C-Geo, WinKalk, GEONET): współrzędne, błędy średnie, m₀.
- [>] **(teraz: 2.2)** **[P]** Prawdziwa sieć niwelacyjna: wysokości i mH.
- [>] **(teraz: 2.2)** **[P]** Redukcja odwzorowawcza długości na prawdziwych danych (włączona i wyłączona).
- [ ] **[P]** Wklejanie obserwacji w układzie kolumn, którego używasz; czy brakuje importu z dziennika.
- [-] **(wypadło: narzędzia są teraz w panelu bocznym)** **[P]** Tabela obserwacji w wąskim oknie narzędzia: czy da się wygodnie pracować.
- [-] **(wypadło: zbyt ogólne, zastąpione przez 3.x)** **[P]** Zadania na telefonie.

## Etap 10: 3D i nowe warstwy

Sprawdzone automatycznie: wysokości i objętości ze wzorami dla prostych kształtów, ściany pionowe po zapisie i odczycie w sześciu
formatach, rysowanie, cofanie, widok 3D i rzut na TIN w przeglądarce. Dane testowe są zmyślone.

- [ ] **[P]** Prawdziwy plik CityGML budynków z Geoportalu (LOD1 i LOD2): położenie, wysokości, atrybuty. W PL-1992 kolejność osi
  bierze się z definicji układu, bo ze współrzędnych nie da się jej odgadnąć: budynki w złym miejscu to najpewniej to.
- [ ] **[P]** Teren z prawdziwego NMT z ortofotomapą: ostrość obrazu, płynność obracania.
- [ ] **[P]** Duża chmura LAS/LAZ i COPC w 3D.
- [-] **(wypadło: rysowanie w 3D napisane od nowa w etapie 35)** **[P]** Rysowanie linii i wieloboków w 3D na stoku i na dachu; pomiar.
- [>] **(teraz: 2.7)** **[P]** Objętość z własnego pomiaru porównana z programem, którego używasz.
- [ ] **[P]** TIN z liniami nieciągłości z prawdziwego pomiaru.
- [ ] **[P]** OBJ i DXF z wysokościami otwarte w AutoCAD, BricsCAD, Blenderze albo QGIS.
- [-] **(wypadło: gesty zmienione w etapie 35)** **[P]** Widok 3D na telefonie (dwa palce: przesunięcie i przybliżenie).
- [>] **(teraz: 4.3)** **[D]** Widok 3D w aplikacji na Windows i Linux (karta graficzna w WebView2 i WebKitGTK).
- [ ] **[D]** „Zapisz” nowej warstwy drugi raz do tego samego pliku, także po ponownym uruchomieniu.
- [ ] **[D]** Wczytanie CityGML z dysku.

## Etap 14: wpasowanie skanów

Sprawdzone automatycznie: skan 1272 punktów z listą tarcz, wykrycie punktu błędnego o 20 cm, wskazanie na mapie i w 3D, zapis do LAZ; kąty i skala na danych, dla których wynik jest znany.

- [ ] **[P]** Prawdziwy skan w układzie skanera z tarczami pomierzonymi tachimetrem: odchyłki takie jak w programie skanera (Cyclone, SCENE, CloudCompare).
- [ ] **[P]** Model ze zdjęć bez georeferencji: wpasowanie ze skalą i pochyleniem.
- [ ] **[P]** Zapisany LAZ otwarty w QGIS albo CloudCompare: położenie, barwy, układ współrzędnych.
- [ ] **[D]** Zapis dużej chmury (ponad 100 mln punktów) do LAZ: czas i zużycie pamięci.
- [ ] **[D]** Położenie chmury po zamknięciu i otwarciu programu oraz projektu.
- [ ] **[P]** Wpasowanie na telefonie: panel chowa się na czas wskazywania punktu.

## Etap 15: edycja topologiczna

Sprawdzone automatycznie: cztery działki wokół punktu i punkt w drugiej warstwie, nowy wierzchołek na wspólnym boku, cofanie; przykład EGiB w PL-2000 i PL-1992.

- [>] **(teraz: 1.3)** **[P]** Prawdziwy plik EGiB: przesunięcie punktu granicznego zmienia działki, kontury klasyfikacyjne, użytki i `PunktGraniczny`; po zapisie kontrola topologii nie pokazuje luk.
- [ ] **[D]** Duża warstwa GeoPackage (setki tysięcy działek): czas jednej zmiany.
- [ ] **[P]** Telefon: przesunięcie wspólnego wierzchołka palcem.

## Etap 16: GML z wysokościami

Sprawdzone automatycznie na małych, przygotowanych plikach: rzędne z odwołaniem i bez, skrzyżowanie przewodów, studnia, geometria 3D po edycji. Prawdziwego GESUT z rzędnymi nie miałem.

- [ ] **[P]** Prawdziwy plik GESUT: przewody w widoku 3D na wysokościach zgodnych z rzędnymi na mapie; ile przewodów nie dostało wysokości, choć ma rzędną obok.
- [ ] **[P]** Ten sam plik z NMT: przewody pod terenem widać po zmniejszeniu krycia terenu.
- [ ] **[P]** GML z geometrią 3D z innego programu: przesunięcie wierzchołka, zapis i odczyt w QGIS (wysokości zostają).

## Etap 17: GNSS w wyrównaniu sieci

Sprawdzone automatycznie: siedem wektorów z kowariancją, pozycja RTN i tachimetria, zgodnie z niezależnym wyrównaniem do 0,01 mm; błędny wektor (5 cm) jest wskazany.

- [ ] **[P]** Prawdziwe wektory z Leica Infinity, Trimble Business Center albo podobnego programu: znaki, kolejność punktów i jednostki błędów; wynik porównany z tym programem.
- [ ] **[P]** Pomiar RTN razem z tachimetrią na jednym obiekcie: czy domyślne 20 mm dla pozycji daje m₀ bliskie 1.
- [ ] **[P]** Wektory na punktach starej osnowy: obrót i skala o sensownej wielkości.

## Etap 18–20: okna, identyfikacja, pasek edycji (24.12.2026, po Twoich uwagach)

Sprawdzone automatycznie: zmiana układu z plakietki, przycisk 3D, poszerzanie okna, lista obiektów dwóch warstw w jednym miejscu, przesuwanie i usuwanie obiektu z paska edycji.

- [-] **(wypadło: decyzja zapadła przez używanie: lista została)** **[D]** Plakietka układu na dole wstążki: czy lista układów jest wygodna, czy wolisz okno wyszukiwania od razu.
- [ ] **[D]** Atrybuty z zakresem „wszystkie widoczne” na Twoim EGiB i GESUT (setki tysięcy obiektów): czas i czytelność listy.
- [-] **(wypadło: pasek zastąpiła karta „Edycja”, brakujące narzędzia doszły w etapie 30)** **[D]** Pasek edycji: czy brakuje narzędzi (np. obrót, wpisanie współrzędnych wierzchołka, podział obiektu).
- [-] **(wypadło: narzędzia są teraz w panelu bocznym)** **[D]** Szerokie okno EZiUDP i pobierania na Twoim ekranie.

## Etap 21–24: EZiUDP, lokalizator, pobieranie GUGiK, EVR

Sprawdzone automatycznie: EZiUDP w dwóch kolumnach z filtrem, lokalizator na zapisanych odpowiedziach ULDK i UUG (działka 844/34: 0,0256 ha jak w KW), pobranie do warstwy i do GeoJSON, paczka BDOT10k
w przeglądarce, EVR zbudowany w teście; `a20.evr` z `test_formaty`: 12 poziomów, kafel mapy w 6–19 ms (test ręczny, `--ignored`).

- [ ] **[D]** `a20.evr` w programie: położenie na ortofotomapie GUGiK, barwy, przezroczyste tło, płynność przy przybliżaniu.
- [ ] **[D]** Inne pliki EVR (starsze i nowsze wersje EWMAPY): czy się otwierają; jeśli nie, przyślij komunikat.
- [-] **(wypadło: narzędzia są teraz w panelu bocznym; dwie kolumny po poszerzeniu)** **[D]** EZiUDP w dwóch kolumnach na Twoim ekranie: czy przypomina Power EZiUDP na tyle, na ile chciałeś.
- [ ] **[P]** Lokalizator: adresy z numerem lokalu, gminy po nazwie, „co tu jest?” w terenie, nawigacja.
- [ ] **[D]** Pobieranie EGiB do GeoPackage: plik otwiera się w QGIS, warstwa wraca z pliku.
- [ ] **[D]** Paczki BDOT10k, BDOO i budynków 3D: zapis na dysk; LoD2 dla powiatu spoza 10 województw daje komunikat.

## Etap 25: rysunki DWG

Sprawdzone automatycznie: rysunek DWG zapisany w teście (odcinek, polilinia, ściana 3D, punkt, tekst na warstwach), działki
z `dzialki.dxf` zapisane jako DWG dają ten sam zasięg co DXF (także w przeglądarce), 200 uszkodzonych wersji pliku bez przerwania
programu; cztery pliki z `test_formaty` czytane w teście ręcznym (`--ignored`, liczby w PLAN_PRZEBUDOWY.md, etap 25).

- [>] **(teraz: 4.5)** **[D]** `BUDYNKI3D.dwg` i `20230630_MODEL_LOD300.dwg` w programie na komputerze: położenie, bryły w widoku 3D, płynność.
- [x] **(27.12.2026: 174 635 ścian na mapie i w 3D, scena po 2,3 s)** **[D]** `MDCP_numeryczny_model_terenu_(3D).dwg`: 174 635 ścian terenu na mapie i w 3D.
- [x] **(27.12.2026: komunikat o powierzchni Civil 3D się pokazuje)** **[D]** `NMT_AMST_TIN.dwg`: komunikat o powierzchni Civil 3D; jeśli masz eksport LandXML tej powierzchni, wczytaj go.
- [ ] **[D]** Twoje rysunki 2D z blokami (mapy zasadnicze, projekty): czy bloki, opisy i kreskowania są na miejscu.
- [x] **(27.12.2026: `MODEL_LOD300`: 152 003 obiekty wczytane, 1615 brył pominiętych z uwagą)** **[P]** DWG w przeglądarce: bryły pominięte z uwagą, reszta rysunku się wczytuje.

## Etap 26: kolory przezroczyste i maski rastrów

Sprawdzone automatycznie: kolor wskazany na zdjęciu znika z mapy i wraca po usunięciu; prostokątna maska „poza” zostawia środek,
„wnętrze” go ukrywa, a wyłączona nic nie zmienia.

- [ ] **[D]** Skan mapy z białym tłem: biały przezroczysty przy tolerancji ok. 10, czy krawędzie linii nie mają obwódek.
- [ ] **[D]** Maska z zaznaczonych działek EGiB na ortofotomapie (także EVR): „poza” zostawia tylko działki.
- [ ] **[D]** Wydruk z maską: na arkuszu raster przycięty tak samo jak na mapie.
- [ ] **[D]** Maski po zmianie układu projektu i po ponownym otwarciu projektu (raster z dysku).
- [ ] **[P]** Rysowanie maski palcem na telefonie.

## Etap 27: płynne animacje

Sprawdzone automatycznie: okno narzędzia ma animację, a przy „ogranicz ruch” i przy ustawieniu **wyłączone** nie; **bez rozmycia tła**
usuwa rozmycie; tło karty wstążki przesuwa się; panel telefonu wjeżdża; pomiar klatek w Chromium bez karty graficznej: ok. 60 kl./s.

- [>] **(teraz: 4.3)** **[D]** Okno programu na Linuksie (WebKitGTK): czy przejścia są płynne; czy przesuwanie mapy się nie zacina. Jeśli tak, sprawdź
  **Projekt → Wygląd → Animacje → płynne, bez rozmycia tła**.
- [-] **(wypadło: używane od kilku dni bez uwag)** **[D]** Czy czasy (0,12–0,24 s, kamera 3D 0,5 s) i styl są takie, jak chciałeś: nie za wolno, nie za szybko, nic nie „skacze”.
- [-] **(wypadło: narzędzia są teraz w panelu bocznym)** **[D]** Poszerzanie okna EZiUDP z długą listą i rozwijanie dużych sekcji: czy nie gubi klatek.
- [ ] **[D]** Włączanie i wyłączanie dużych warstw GML (EGiB, GESUT) i zmiana stylu ortofotomapy: przenikanie bez mignięcia.
- [-] **(wypadło: przejście napisane od nowa w etapie 35)** **[D]** Widok 3D: start z góry i przechył; przerwanie przelotu własnym ruchem myszy.
- [ ] **[P]** Telefon: wysuwanie i przeciąganie panelu, zmiana kart na dolnym pasku.

## Etap 28: uwagi z testów (EVR, DWG w 3D, właściwości)

Sprawdzone automatycznie: `orto_1_1`, `orto_1_2`, `geoportal_1` i `a20` widać z każdej odległości; zapis do GeoTIFF i z powrotem do EVR
daje czytelne pliki (GeoTIFF 455 MB z `a20` w 32 s); w przeglądarce `orto_1_1.evr` rysuje się od razu i nie znika przy oddalaniu;
krycie działa.

- [ ] **[D]** Twoje pliki `orto_*.evr` i `geoportal_*.evr` na komputerze: widoczne przy oddalaniu, krycie, brak czarnych/białych obwódek
  poza wielobokiem.
- [ ] **[D]** GeoTIFF zapisany z EVR otwiera się w QGIS w dobrym miejscu (układ, przezroczystość poza zdjęciem).
- [x] **(27.12.2026: GESUT 0,9 s, DWG 2,3 s)** **[D]** Widok 3D z GESUT i `MDCP_numeryczny_model_terenu_(3D).dwg`: buduje się w kilka sekund; DWG jako teren (Ustawienia → Teren).
- [ ] **[D]** Właściwości: czy podział na karty jest czytelny; kliknięcie w miejsce z kilkoma obiektami (np. działka i budynek) pokazuje listę,
  a w miejsce z jednym od razu właściwości.
- [ ] **[D]** **Dodaj plik** z kilkoma różnymi plikami naraz (np. GML, TIF, LAS, DWG). OBJ otwiera się jako model 3D; jako warstwę z bryłami
  tylko w ZIP (potwierdzone 25.12.2026).
- [ ] **[D]** Cięcie rastra na kafle na dużym GeoTIFF (np. z EVR): siatka, usuwanie i zmniejszanie kafli, zapis do folderu. Czy tak
  ma działać zmniejszanie (od lewego górnego rogu)?
- [ ] **[D]** Narzędzia CAD w warstwie DXF/DWG i nowej warstwie: łuk, linia, okrąg, wielobok, prostokąt; rozbij i połącz.
- [ ] **[D]** Wydruk z obrotem mapy na prawdziwych danych (mapa zasadnicza z GML i WMS): czy opisy mapy zasadniczej i redakcja wyglądają dobrze po obrocie; pomiar skali na papierze.
- [ ] **[D]** Wykres powierzchni użytków i przekrój na arkuszu A3: czytelność po wydruku.
- [ ] **[D]** Mapa offline z prawdziwego Geoportalu (orto 0,25 m i mapa zasadnicza 0,1 m, ok. 1 km²): czas, rozmiar, styki fragmentów, napisy przecięte na styku; ten sam plik w QGIS.
- [ ] **[A]** Mapa offline na telefonie: pobranie, zamknięcie programu, tryb samolotowy, otwarcie.
- [ ] **[D]** Zetnij, domknij lukę i szyk (słupy wzdłuż drogi, drzewa wzdłuż krawężnika) na prawdziwym rysunku: czy obrót i strona są takie, jakich oczekujesz.
- [ ] **[D]** Odsuń, przytnij, wydłuż, zaokrąglij na prawdziwym rysunku DXF/DWG: czy kolejność kliknięć jest taka jak w Twoim CAD.
- [ ] **[D]** Siatka TIN z Twoich pikiet z liniami skarp i bez: przebieg trójkątów, widok 3D (**Ustawienia → Teren**), zapis do LandXML i DXF.
- [ ] **[D]** **Usługa → Wykaz GUGiK**: szukanie, dodanie warstw kilku usług, **Odśwież wykaz**. 25.12.2026 przez formularz programu
  przeszły wszystkie 419: 395 otworzyło się z warstwami, 24 nie (głównie błędy serwerów: IMGW 503, CLC 403, część INSPIRE i WCS 400/401/500).
- [ ] **[D]** EVR zapisany z GeoTIFF otwiera się w EWMAPIE (nieznane pola nagłówka są skopiowane z Twoich plików).

## Etap 29: to, co przydatne z QGIS

- [ ] **[D]** Kalibracja prawdziwego skanu mapy (także w układzie 1965) i PDF: wygoda klikania, odchyłki, wynik na tle ortofotomapy.
  Sprawdzone: skan 29655 × 11107 px otwiera się w 4 s i kalibruje w 7 s.
- [ ] **[D]** Plik `.points` z QGIS wczytany w Pikiecie i odwrotnie; WLD zapisany z Pikiety otwarty w EWMAPIE albo QGIS.
- [ ] **[D]** Klasyfikacja gruntu, szum i wysokość nad gruntem na prawdziwym skaningu lotniczym (LAZ z Geoportalu) i na chmurze ze skanera.
- [ ] **[D]** Porównanie dwóch prawdziwych pomiarów (hałda, osiadanie) z wynikiem CloudCompare albo QGIS. Sprawdzone tylko na danych sztucznych.
- [ ] **[D]** Cieki i zlewnie z prawdziwego NMT (1 m, Geoportal) w znanym terenie: przebieg i powierzchnia zlewni do przepustu.
- [ ] **[D]** Usunięcie nakładek i luk na prawdziwej warstwie działek: które działki się zmieniły i o ile.
- [ ] **[D]** Przekrój przez GESUT z rzędnymi, NMT, budynki 3D i chmurę: czytelność opisów, układ tabelki jak w Twoich profilach podłużnych.
- [ ] **[D]** Wzory linii i szrafy w Twoich warstwach, na ekranie i na wydruku PDF; Twoje style QML z QGIS: szrafy, własne kreski, drogi z obwódką.
- [ ] **[D]** Formularz obiektu i zasady pól w Twojej warstwie; listy wartości z Twoich plików QML.
- [ ] **[D]** Adnotacje na mapie i na wydruku PDF: wielkość pisma i strzałek w skali arkusza.
- [ ] **[D]** PostGIS w oknie programu: wczytanie tabeli, zmiana, **Zapisz zmiany w bazie**, **Zapisz jako tabelę**. Sam zapis sprawdzony na prawdziwej bazie z testów, okno nie.
  Zacznij na kopii tabeli. Na Windows sprawdź, czy ponowne wczytanie podmienia plik.
- [>] **(teraz: 3.8)** **[P]** Pozycja GPS w terenie, w przeglądarce telefonu i w APK: pytanie o zgodę, okrąg dokładności, strzałka kierunku, zdjęcie z aparatu, ślad
  przy zgaszonym ekranie. Sprawdzone tylko z położeniem podstawionym w przeglądarce testowej.
- [ ] **[P]** Zapis ZIP ze zdjęciami na Androidzie.
- [ ] **[P]** Kalibracja na telefonie: dodawanie punktów palcem, wskazywanie na mapie przyciskiem pinezki.

## Etap 30: zaznaczanie, dokładne rysowanie, redakcja mapy, widoki, powiązania

- [ ] **[D]** Zaznaczanie po atrybutach i po położeniu na Twoich warstwach EGiB i GESUT (np. działki przecięte przez gazociąg): wynik i czas.
- [ ] **[D]** Zaznaczanie po atrybutach w tabeli usługi WFS (obiekty wczytane w widoku). Sprawdzone tylko dla punktów i warstw z plików.
- [ ] **[D]** Rysowanie z wpisywaną długością i kątem, współrzędnymi i przyrostami: wygoda w porównaniu z Twoim CAD, pasek na dole mapy.
- [ ] **[D]** Przyciąganie do przecięć, środków i prostopadle na gęstej mapie zasadniczej: czy łapie to, co trzeba, i czy kursor się nie zacina.
- [ ] **[P]** Wpisywanie wymiarów na telefonie.
- [ ] **[D]** Znaki z biblioteki i Twoje pliki SVG (np. z QGIS): wygląd na mapie i na wydruku PDF.
- [ ] **[D]** Grubość przewodów i obrót znaków z pól Twojej warstwy GESUT; szybkość przy dużej warstwie.
- [ ] **[D]** Przesuwanie etykiet na mapie zasadniczej i ich położenie na arkuszu w skali 1:500. Tekstów z pliku GML (PrezentacjaGraficzna) nie da się tak przesunąć.
- [ ] **[P]** Widoki w Twoim projekcie: zapis kompozycji (np. „EGiB”, „uzbrojenie”), przełączanie, zapis i ponowne otwarcie projektu.
- [ ] **[D]** Wydruk z dwiema mapami tego samego miejsca, każda z inną kompozycją i własną legendą; PDF przy dużych warstwach.
- [ ] **[D]** Powiązania na Twoich danych, np. działki EGiB (GML) z tabelą CSV: polskie numery działek, dopasowanie, styl i etykieta z dołączonego pola.
- [ ] **[D]** Powiązania przy dużej warstwie (ponad 100 000 obiektów): czas dołączenia pól i listy powiązanych po kliknięciu.

## Etap 31: teren, usługi, sieci, skrypty

- [ ] **[D]** Prawdziwy odbiornik RTK w aplikacji na komputer (USB albo Bluetooth): lista portów, rozwiązanie, wysokość na znanym reperze.
- [ ] **[D]** Poprawki NTRIP z Twojego konta (np. ASG-EUPOS): lista strumieni, przejście z float na fixed, powrót po zerwaniu internetu.
- [ ] **[P]** Odbiornik przez Bluetooth w Chrome na telefonie i przez Wi-Fi (TCP) w APK. Sprawdzone tylko z udawanym portem i serwerem.
- [ ] **[P]** MBTiles z ortofotomapy w Twoim programie terenowym (Locus Map, QField): położenie i jakość. Sprawdzone w GDAL.
- [ ] **[D]** WFS-T na prawdziwym serwerze (GeoServer albo QGIS Server): zmiana, nowy obiekt, usunięcie, logowanie. Sprawdzone tylko na serwerze udawanym w teście.
- [ ] **[D]** Trasy na prawdziwej sieci dróg (np. BDOT10k) i spójność sieci GESUT: czas liczenia i czy przerwy są tam, gdzie naprawdę są.
- [ ] **[D]** Kriging na Twoim pomiarze: porównanie z siatką TIN i z programem, którego używasz.
- [ ] **[D]** Skrypty w aplikacji na komputer (Linux i Windows): czy się uruchamiają i zatrzymują. Sprawdzone tylko w Chrome.
- [ ] **[D]** Skrypt do Twojej powtarzalnej pracy: czego brakuje w poleceniach.
- [ ] **[P]** Tyczenie z odbiornikiem: czy milimetry i różnica wysokości są czytelne w terenie.

### Etap 32

- [ ] **[P]** „Nadaj wysokości” z Twoich trzech arkuszy ASC: obiekt przechodzący przez styk nie ma uskoku ani braków.
- [-] **(wypadło: używane od kilku dni bez uwag)** **[P]** Strona po zmianach startu: obliczenia, raport i właściwości warstw otwierają się od razu także na słabszym zasięgu.
- [-] **(wypadło: naprawione po Twoim zdjęciu, pilnuje test)** **[P]** Tablet: atrybuty skorowidza NMT przewijają się palcem do końca, a adres pliku otwiera się w nowej karcie.
- [-] **(wypadło: naprawione po Twoim zgłoszeniu, pilnuje test)** **[P]** Tablet: kosz w tabeli usuwa zaznaczone punkty, strzałka cofania je przywraca; pasek tabeli i pasek na mapie nic nie ucinają.
- [-] **(wypadło: naprawione po Twoim zgłoszeniu, pilnuje test)** **[P]** Kliknięcie działki pod skorowidzem z usługi: lista z obiema warstwami, wybór skorowidza pokazuje jego atrybuty.
- [>] **(teraz: 3.6)** **[P]** Tablet: karta „Edycja” pod kartami wstążki; rysowanie i zmiana obiektów bez zasłaniania mapy, wygoda dotykiem.
- [ ] **[P]** Tablet: karta „Adnotacje” na wstążce; rysowanie, pisanie treści i przeciąganie na mapie.
- [>] **(teraz: 3.6)** **[P]** Tablet: przytrzymanie palca na mapie, warstwie i wierszu tabeli otwiera menu; zwykłe dotknięcie i przesuwanie działają jak dotąd.
- [>] **(teraz: 4.2)** **[D]** Prawy przycisk w aplikacji na komputerze: menu Pikiety zamiast systemowego.
- [>] **(teraz: 3.2)** **[P]** Przycisk północy: obrót dwoma palcami, powrót do północy, kłódka po przytrzymaniu.
- [>] **(teraz: 3.10)** **[P]** Podkłady z kafli WMTS: szybkość na telefonie i tablecie, ostrość opisów w PL-2000.
- [ ] **[D]** Wydruk ortofotomapy i BDOT10k w skali 1:500 i 1:1000: czy kafle są dość ostre.
- [ ] **[P]** Format GetFeatureInfo: KIEG, KIUT i usługi powiatów w różnych formatach.
- [-] **(wypadło: lista narzędzi przebudowana, ikony widać w kategoriach)** **[P]** Ikony narzędzi analizy w bąbelkach i na liście: czy są czytelne.
- [>] **(teraz: 4.4)** **[D]** Adres w atrybutach otwiera przeglądarkę systemową (aplikacja na komputerze i Android).
- [>] **(teraz: 4.1)** **[D]** Instalator z CI: narzędzia terenu i wczytywanie dużych plików na Twoim komputerze.

### Etap 33 i obliczenia (26.12.2026)

- [>] **(teraz: 3.9)** **[P]** Ortofotomapa archiwalna: suwak daty na tablecie, przeskok o rok, biała mapa tam, gdzie nie ma starszych zdjęć. (Na prawdziwej usłudze sprawdzone w Chrome na komputerze.)
- [>] **(teraz: 3.9)** **[P]** Porównanie map: przeciąganie linii palcem, płynność przesuwania dwóch map na tablecie, obrót dwoma palcami z włączonym porównaniem.
- [ ] **[P]** Godła: znany Ci arkusz 1965 (np. z ośrodka) ma na mapie właściwe miejsce. Podział sprawdzony z usługą GUGiK w 130 miejscach, ale nie z papierową mapą.
- [ ] **[P]** Street View z menu mapy otwiera właściwe miejsce (na tablecie w aplikacji Map Google albo w karcie).
- [>] **(teraz: 4.7)** **[D]** Chmura punktów stąd: wycinek w programie na komputer (okno zapisu, postęp, przerwanie, chmura we właściwym miejscu). Pobieranie sprawdzone testem na serwerze GUGiK, ale nie w oknie programu.
- [ ] **[P]** Cienie w 3D: suwak godziny na tablecie, cień znanego budynku zgodny ze zdjęciem albo z rzeczywistością.
- [ ] **[P]** GeoPDF z wydruku w QGIS i w Adobe Acrobat (narzędzie położenia geograficznego). W GDAL sprawdzony; Acrobata nie mam.
- [>] **(teraz: 2.1)** **[P]** Dziennik pomiarów: prawdziwy plik GSI albo SDR z Twojego instrumentu (numery, kąty, odległości, wysokość lustra). Mam tylko pliki ułożone z opisu formatu, więc to najważniejszy punkt.
- [>] **(teraz: 2.4)** **[P]** Średnie z RTK, porównanie z pomiarem kontrolnym i punkt ukryty na jednym Twoim przykładzie, zgodnie z C-Geo lub WinKalk.
- [>] **(teraz: 2.5)** **[P]** Wykaz zmian na dwóch prawdziwych plikach EGiB (przed i po podziale). Odczyt działek sprawdzony na pliku z 9899 działkami, a podziały tylko na danych wymyślonych.
- [-] **(wypadło: potrzebne przed etapem 35, który jest już zrobiony)** **[P]** Widok 3D na tablecie: ile trwa wejście i czy obracanie się zacina (potrzebne do etapu 35, kroku 7).
- [ ] **[P]** Porównanie z zapisanym widokiem, w którym warstwa z pliku ma inny styl.

## Błędy znalezione przez testy

- 26.12.2026 (Twoje zgłoszenie): w karcie otwartej podczas aktualizacji strony narzędzia (EZiUDP, Pobierz dane) otwierały się puste. Teraz program proponuje odświeżenie.
- 26.12.2026: atrybuty z usług GUGiK w formacie `text/xml` (`<Attribute Name=…>`, m.in. KIEG) były odczytywane jak pusta odpowiedź. Naprawione.
- 26.12.2026 (Twoje zdjęcie): na dotyku małe przyciski z napisem, np. „Wszystkie”, miały szerokość samej ikony i nachodziły na tekst. Naprawione.
- 26.12.2026 (Twoje zdjęcia): lista „Który obiekt?” pomijała obiekty usług, gdy pod kursorem był też obiekt z pliku. Naprawione.
- 26.12.2026 (Twoje zdjęcie): długa lista w „Informacjach o obiektach” w panelu bocznym była ucięta i nie dawała się przewinąć. Naprawione.
- 26.12.2026: w wierszu poleceń i MCP spływ, kriging i zasięg w sieci liczyły tylko domyślny rodzaj wyniku, bo parametr
  `wynik` nazywał się jak plik wyniku. Naprawione: `--rodzaj_wyniku`.
- 25.12.2026 (Twój zrzut): zapis ortofotomapy z Geoportalu do EVR kończył się błędem „TIFF: JPEG: no JPEG frame header”.
  Plik ma trzy sklejone komplety tablic JPEG w pełnej rozdzielczości, a biblioteka spodziewa się jednego. Ten sam błąd
  dotyczył mapy z bliska i operacji na rastrze. Naprawione, sprawdzone na sztucznym pliku o takiej budowie.
- [ ] **[P]** `64969_439682_7.174.22.13.tif`: mapa z bliska i „Zapisz jako EVR” na telefonie; gotowy plik otwiera się w EWMAPIE.
- 25.12.2026: styl QML z jednym symbolem wczytywał się, ale mapa zostawała przy wyglądzie automatycznym. Naprawione.
- 24.12.2026: po usunięciu ostatniego obiektu warstwy tabela dalej pokazywała jego wiersz. Naprawione.
- 24.12.2026 (Twoje zrzuty): okno aplikacji na komputerze działa; EGiB 126 991 i GESUT 187 163 obiektów się wczytują.
- 24.12.2026: część „Położenie” we właściwościach chmury zwijała się po każdej zmianie. Naprawione.
- 24.12.2026: linie w widoku 3D miały za jasne barwy, a linie warstw GML były białe. Naprawione.
- 23.12.2026: długie narzędzie wydłużało swoje okno poza ekran i przewijała się cała strona. Naprawione, okno przewija się w środku.
- 23.12.2026: na telefonie z szeroką czcionką karty menu „Więcej” nachodziły na siebie i „Analiza” nie reagowała na dotyk. Naprawione.
- 23.12.2026: cieniowanie rzeźby było oświetlone z południowego zachodu zamiast z północnego. Naprawione.
- 22.12.2026: opis źródła usługi trafiał na mapę jako HTML, więc spreparowany odnośnik do widoku mógł uruchomić skrypt. Naprawione.
- 22.12.2026: otwarcie projektu nie pytało o zgodę, gdy otwarte były tylko warstwy (bez punktów i obliczeń). Naprawione.

- 22.12.2026, naprawiony: „Zapisz jako…” Shapefile tworzyło uszkodzone archiwum ZIP (2 bajty za dużo w każdym
  wpisie katalogu), którego nie otwierał żaden program. Pliki SHP zapisane wcześniej trzeba zapisać jeszcze raz.
- 22.12.2026, naprawione: nazwa zapisywanego pliku miała podwójne rozszerzenie (`dzialki.geojson.zip`).
- 22.12.2026, naprawiony: zapisywane pliki FlatGeobuf miały źle wyrównane liczby. GDAL je czytał, ściślejsze programy nie;
  pliki dla innych programów niż QGIS warto zapisać jeszcze raz.
- 22.12.2026, naprawiony (znaleziony w kodzie, nie odtwarzany w starej wersji): silnik na komputerze przyjmował tylko
  ścieżkę do GML, więc Shapefile, DXF, GeoJSON i ZIP nie powinny się tam były wczytywać.

## Narzędzia w panelu bocznym (26.12.2026, po Twoich uwagach)

- [x] **(automat)** Przekrój, porównanie, analiza, usługi i obliczenia otwierają się jako karta panelu z prawej, a nie nad mapą; strzałki w nagłówku przenoszą je do szerokiego okna i z powrotem.
- [x] **(automat)** Przy wielu otwartych obliczeniach najnowsze zawsze ma bąbelek, starsze są pod „+N”. Wcześniej kolejne lądowały pod krawędzią ekranu. Enter w oknie „Nowe obliczenie” nie otwiera go drugi raz.
- [x] **(automat)** Karta **Analiza**: wyszukiwarka i 7 kategorii do rozwinięcia ze wszystkimi 72 narzędziami, bez klikania „Wszystkie”; rozwinięte kategorie zostają po ponownym uruchomieniu.
- [>] **(teraz: 3.4)** **[P]** Tablet, w poziomie i w pionie: panel szerokości 360 px zostawia dość mapy, a formularze są czytelne.

## Widok 3D do pracy (etap 35)

- [x] **(automat)** Pierwsza klatka 3D zgadza się z mapą 2D, powrót trafia w oglądane miejsce, prawy przycisk obraca, przycisk północy i kłódka działają.
- [>] **(teraz: 3.7)** **[P]** Tablet: jeden palec przesuwa, dwa obracają i pochylają, szczypanie przybliża; ruch jest płynny.
- [ ] **[P]** Wejście w 3D z włączoną ortofotomapą i kilkoma usługami: mapa nie znika, a po chwili robi się ostra.

- [x] **(automat)** Rysowanie w 3D: przyciąganie do narożnika ściany i wierzchołka działki, pion i poziom, wpisana długość, prostokąt, cofanie.
- [x] **(automat)** Bryła z obrysu i wysokości w warstwie 3D i w polu warstwy płaskiej; Ctrl+Z cofa ją jednym krokiem.
- [x] **(automat)** Poprawianie w 3D: wpisana wysokość, przeciąganie w planie i uchwytem wysokości, cofanie; narożnik wspólny dla ścian.
- [x] **(automat)** Teren bez końca: po przejechaniu poza scenę teren, wysokość i mapa są doczytane.
- [ ] **[P]** Przejazd kilku kilometrów z ortofotomapą: obraz dochodzi po zatrzymaniu w rozsądnym czasie (zależy od serwera), a horyzont nie razi.
- [>] **(teraz: 3.7)** **[P]** Tablet z kilkoma tysiącami budynków jako bryły: obracanie i rysowanie jest płynne. Jeśli nie, napisz model tabletu i co się zacina.
- [>] **(teraz: 3.7)** **[P]** Tablet: uchwyty dają się złapać palcem, a przeciąganie obok nich przesuwa scenę.
- [ ] **[P]** Narysowana bryła zapisana do GeoPackage i DXF otwiera się w QGIS i AutoCAD.
- [>] **(teraz: 3.7)** **[P]** Tablet: celownik na środku i **Postaw tu wierzchołek**; opis nad celownikiem jest czytelny.
- [ ] **[P]** Rysowanie po prawdziwej chmurze punktów: wierzchołek trafia w punkt chmury, a ruch kursora nie zacina się.

## Pasek współrzędnych i skali (27.12.2026, Twój pomysł)

- [x] **(automat)** Skala i środek widoku bez kursora, przejście do punktu w skali, do zasięgu ze schowka, wskazanie i kopia, obie kolejności.
- [>] **(teraz: 3.5)** **[P]** Tablet: pasek nie zasłania niczego ważnego, a menu i okno dają się obsłużyć palcem.
- [>] **(teraz: 3.5)** **[P]** Wklejenie współrzędnych z Geoportalu, Google Maps i QGIS (kopiowanie zasięgu): okno rozpoznaje je właściwie.

## Obrys widocznych pikseli rastra (27.12.2026, Twój pomysł)

- [x] **(automat)** Obrys z brakiem danych: otwory zostają, mała dziura się wypełnia, wynik ma pole w polu `pole_m2`. Raster 2400 × 2400 z kolorem przezroczystym: 2,2 s.
- [>] **(teraz: 1.10)** **[P]** Skan mapy z białym tłem jako kolorem przezroczystym: obrys pasuje do arkusza, a zapis do DXF otwiera się w AutoCAD albo C-Geo.

## Znane braki

- ULDK nie ma zapytania o jednostkę ewidencyjną: dla kodu `120907_4` zwraca całą gminę (`120907_3`), więc
  przybliżenie i prostokąt pobierania obejmują całą gminę (filtr identyfikatora w pobieraniu i tak zawęża dane). (nie do weryfikacji, tylko informacja)

- Adresy, ulice i place KIN (`wss/ext/KrajowaIntegracjaNumeracjiAdresowej`): serwer ma wyłączone WFS
  („WFS request not enabled”), działa tylko WMS. Pominięte.
- BDOT10k: usługa `PobieranieBDOT10k` zwraca pustą warstwę, we wtyczce też wyłączone. Pominięte.
