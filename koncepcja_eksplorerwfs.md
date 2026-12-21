# eksplorerwfs.pl: funkcje do wykorzystania w Pikiecie

Przegląd z 21.12.2026. eksplorerwfs.pl to przeglądarkowy eksplorator usług sieciowych (OpenLayers,
MapLibre do 3D) z rozbudowaną częścią kontroli usług powiatów i gmin (raporty walidatora GUGiK, monitoring,
rankingi). Poniżej to, co ma znaczenie dla Pikiety (narzędzie geodety z mapą), z oceną wartości i nakładu.

## Sprawdzone usługi z CORS (działają też w przeglądarce)

| Usługa | Adres | Do czego |
| --- | --- | --- |
| OGC API Features PRG, adresy | `https://ogcapi.geoportal.gov.pl/res/ims/maps/prg_ad/apiFeatures` | punkty adresowe i ulice (kolekcje `PunktAdresowy`, `Ulica`) |
| OGC API Features PRG, granice | `https://ogcapi.geoportal.gov.pl/res/ims/maps/PRG/apiFeatures` | 51 kolekcji: granice wszystkich poziomów, obręby, rejony statystyczne, sądy… |
| OGC API Features PRNG | `https://ogcapi.geoportal.gov.pl/res/ims/maps/PRNG/apiFeatures` | nazwy geograficzne |
| UUG (geokodowanie) | `https://services.gugik.gov.pl/uug/?request=GetAddress&address=…` | adres → punkt w PL-1992 (JSON) |
| ULDK | `https://uldk.gugik.gov.pl/?request=GetParcelByIdOrNr&id=Sułkowice 374/3` | działka po identyfikatorze albo „obręb numer” |

Uwaga: odnośniki `next` w OGC API GUGiK wskazują na host `ogcapitest.geoportal.gov.pl` (trzeba je podmieniać
albo stronicować przez `offset`).

## Propozycje

### A. Duża wartość, mały nakład

1. **Wyszukiwarka „Znajdź działkę lub adres”** nad mapą: działka po identyfikatorze albo „obręb numer”
   (ULDK `GetParcelByIdOrNr`), adres przez UUG, jednostka po TERYT albo nazwie. Wynik: przybliżenie, obrys
   działki, punkt adresu, opcja „dodaj jako punkt projektu”. Działa w przeglądarce (CORS).
2. **Adresy z OGC API zamiast KIN**: w „Pobierz dane GUGiK” punkty adresowe i ulice dla jednostki albo
   widoku (do tej pory pominięte, bo KIN ma wyłączone WFS). Także granice PRG z OGC API (z CORS, więc
   pobieranie granic zadziała w przeglądarce) i PRNG.
3. **Wpisy w katalogu usług**: trzy usługi OGC API Features GUGiK (PRG, adresy, PRNG) oraz brakujące usługi
   krajowej integracji (KIUT, K-GESUT, KISOG, KIBDOT, KIMP, KICN, KIEG, KIUG) jako gotowe nakładki.
4. **Odnośnik do widoku**: adres strony z usługą, warstwą, filtrem i położeniem mapy (`?wfs=…&layer=…&widok=…`),
   „Kopiuj odnośnik do tego widoku”. W Pikiecie: projekt jest lokalny, ale odnośnik do mapy z nakładkami i
   położeniem przydaje się do przekazania koledze.
5. **Kolejność osi WFS: automatycznie / X,Y / Y,X** w ustawieniach warstwy (eksplorer daje to wprost;
   serwery powiatowe często mylą osie w EPSG:2180).

### B. Duża wartość, średni nakład

6. **Lista warstw usługi z liczbą obiektów i polami** (przed wczytaniem): `resultType=hits`, liczba pól,
   obsługiwane układy, „aktualność”. Pomaga wybrać warstwę i ocenić rozmiar. W Pikiecie: w oknie „Usługa
   z adresu” przy warstwach WFS.
7. **Tabela atrybutów warstwy z usługi WFS** z filtrem po stronie serwera (warunki → FES, „Select By
   Attributes”), stronicowaniem, eksportem CSV i „kompletnością atrybutów” (ile obiektów ma wartość pola).
   Pikieta ma tabelę dla GML; dla nakładek WFS tabeli nie ma.
8. **Selekcja obszarem** (prostokąt, wielokąt, okrąg; Shift dokłada) i „pobierz zaznaczone” do pliku: GeoJSON,
   CSV, GeoPackage. Pikieta ma prostokąt w „Pobierz dane”; brakuje wielokąta/okręgu i pobrania z nakładki.
9. **Pomiar odległości i powierzchni na mapie** (narzędzie mapy, nie obliczenie): szybka miara bez zakładania
   punktów, z redukcją na elipsoidę z `pikieta-crs`.
10. **Druk / PDF widoku mapy** z podkładem i nakładkami WMS (osobna strona do wydruku, skala). Uzupełnia raport.
11. **Analiza usługi**: porównanie nazw warstw WMS i WFS z GetCapabilities, schematu (DescribeFeatureType)
    i odnośników: co jest ukryte, co nie działa. Rozszerzenie debugera usług Pikiety.
12. **Zapytania zapisane WFS 2.0 (Stored Queries)** i obiekt po identyfikatorze, np. `GetFeatureById`.

### C. Kontrola danych (pasuje do profilu geodety)

13. **Kontrola jakości działek** (strona „EGiB — jakość danych działek”): wklejone identyfikatory → pobranie
    z właściwego WFS (z EZiUDP, gmina albo powiat), kontrola wzorca identyfikatora, powtórzeń, braków
    atrybutów, poprawności geometrii OGC, nakładania i duplikatów, opcjonalnie luk; pomiary w EPSG:2180.
    Pikieta ma walidację GML i rdzeń w Ruście: do zrobienia nakładanie/luki między działkami (indeks
    przestrzenny) i raport błędów na mapie.
14. **„Pobierz sąsiedztwo”** działek: działki stykające się z listą (bufor) do kontroli granic.
15. **Pobieranie z właściwej usługi z EZiUDP** (gmina `_3` dla jednostek `_4`/`_5`, potem powiat), z ręcznym
    adresem WFS na zastępstwo. W Pikiecie „Pobierz dane GUGiK” używa tylko usługi zbiorczej.

### D. Informacje o usługach (mniejsza wartość dla geodety)

16. **Zasięgi usług EZiUDP na mapie**: kliknięcie miejsca → wszystkie usługi obejmujące punkt (z GetCapabilities
    i ATOM). Pikieta ma EZiUDP po TERYT; „usługi w tym miejscu” byłyby wygodne, ale wymagają zebranego
    wcześniej indeksu zasięgów (eksplorer skanuje 22 tys. usług na serwerze).
17. **Portale mapowe i e-usługi powiatowe**: kto ma portal, e-usługi, portal geodety, na jakiej platformie
    (z wykazów GUGiK). W Pikiecie: w karcie jednostki z EZiUDP odnośnik do portalu geodety powiatu.
18. Monitoring, rankingi, raporty okresowe, statystyki EZiUDP, macierz usług, zgodność ID IIP: narzędzia
    dla administracji, nie dla geodety. Pomijam.

### E. Rozwiązania techniczne

19. **Monitor diagnostyczny** z licznikami (żądania, błędy, mediana czasu, najdłuższe, obiekty, wierzchołki,
    pamięć, klatki na sekundę) i dziennikiem ostrzeżeń warstwy (limity, pominięte pola). Pikieta ma debuger
    żądań; liczniki i dziennik ostrzeżeń to małe rozszerzenie.
20. **Wyszukiwarka poleceń (Ctrl+K)** jak w Pikiecie (już jest dla zadań); u nich obejmuje wszystkie polecenia.
21. **Zapisane usługi z eksportem i importem, także połączeń z QGIS** (plik XML połączeń QGIS) oraz eksport
    projektu do QGIS (`.qlr`). Pikieta ma usługi dodane po adresie; brakuje importu i eksportu połączeń QGIS.
22. **Upuszczanie pliku na stronę** (przeciągnij i upuść): GeoJSON, KML, GPX, CSV, GML, SHP w ZIP, GeoPackage,
    FlatGeobuf. Pikieta wczytuje te formaty z okna; brakuje przeciągania i FlatGeobuf.
23. **Widok 3D (MapLibre)** z terenem i bryłami budynków; **FSR/upscaling GPU**: efektowne, poza profilem.

## Stan (21.12.2026)

Zrobione: 1 (wyszukiwarka), 2 i 3 (OGC API GUGiK w „Pobierz dane”, wpisy katalogu), 4 (odnośnik do widoku),
5 (osie WFS), 6 (liczba obiektów i pól na liście warstw), 7 (tabela atrybutów nakładki z warunkami na serwerze),
8 (zaznaczanie prostokątem, wielobokiem i okręgiem, zapis zaznaczonych), 9 (pomiar), 10 (druk widoku),
13 (kontrola działek bez pobierania z EZiUDP), 14 (sąsiedzi zaznaczonych w warstwie; pobranie otoczenia przez
„Pobierz dane” z obszarem zaznaczenia).

## Proponowana kolejność

1. Wyszukiwarka działek i adresów (1) i adresy z OGC API w „Pobierz dane” (2) z wpisami katalogu (3).
2. Kolejność osi WFS (5), lista warstw z liczbą obiektów (6), pomiar na mapie (9).
3. Tabela atrybutów nakładki WFS z filtrem serwerowym i selekcją obszarem (7, 8).
4. Kontrola jakości działek z nakładaniem i sąsiedztwem (13, 14).
5. Druk widoku (10), odnośnik do widoku (4), przeciąganie plików i połączenia QGIS (21, 22).
