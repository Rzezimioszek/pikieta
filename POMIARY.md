# Pomiar wyjściowy przed przebudową

22.12.2026, commit przed etapem 1. Komputer: 12 wątków, 15 GB pamięci, Linux. Chromium 161 bez okna i bez karty
graficznej (Playwright), aplikacja po `npm run build`. Te same pomiary powtarzamy po każdym etapie na tym samym komputerze.

| Pomiar | Wynik | Limit |
|---|---|---|
| Strona startowa, unikalne pliki po gzip | 818 kB (WASM 452, główny skrypt 303) | 900 kB, pilnuje `app/tests/start.spec.ts` |
| Start z 20 tys. punktów | 1,1 s | 1,5 s |
| Wczytanie GML EGiB 206 MB w przeglądarce | 15,0 s | nie dłużej |
| Wczytanie GML GESUT 88 MB w przeglądarce | 2,3 s | nie dłużej |
| Pamięć procesu na komputerze, plik 206 MB | ok. 1,1 GB (pomiar z 29.11.2026, Windows) | 300 MB po etapie 2 |

Uwaga: 206 MB wczytywało się 28.11.2026 w 4,5 s, ale na innym komputerze (Windows) i w przeglądarce z oknem, więc
tych liczb nie należy porównywać.

# Po etapach 1 i 2

22.12.2026, ten sam komputer.

| Pomiar | Przed | Po |
|---|---|---|
| Strona startowa po gzip | 818 kB | 736 kB |
| Moduł formatów (terrio), pobierany przy pierwszym pliku innym niż GML | nie było | 4,3 MB |
| GML EGiB 206 MB w przeglądarce | 15,0 s | 10,2 s |
| GML GESUT 88 MB w przeglądarce | 2,3 s | 2,4 s |
| Budowa wersji na komputer (12 wątków) | ok. 3 min | ok. 8,5 min |

GeoPackage z milionem działek (286 MB, zrobiony przez GDAL):

| Pomiar | Wynik |
|---|---|
| Otwarcie w silniku | 0,9 s, 33 MB pamięci |
| Otwarcie w oknie programu, z pierwszym rysunkiem | 1,0 s; proces 247 MB po wczytaniu sześciu warstw, bez procesu WebKit |
| Wycinek mapy: cały zasięg, 10%, 1% | 0,33 s, 0,15 s, 0,005 s |
| Szukanie tekstu i sortowanie miliona wierszy | 0,9 s i 3,0 s |

Pomiar silnika: `cargo run --release -p pikieta-data --features gpkg --example pomiar -- plik.gpkg warstwa`.

Rysowanie 60 tys. wieloboków bez karty graficznej (testy w Chromium) wyraźnie zacina interfejs: to koszt programowego
WebGL, a nie silnika.

# Po etapach 4 i 5

23.12.2026, ten sam komputer.

GeoPackage z milionem działek: styl z podziałem na klasy 0,32 s, filtr z etykietami 0,86 s, wycinek 2 km 0,03 s.

GeoTIFF 50 000 × 50 000, jeden kanał, 10 GB bez kompresji (silnik, 24 kafle 256 × 256 na ekran, plik w pamięci podręcznej systemu):

| Pomiar | Z piramidą | Bez piramidy |
|---|---|---|
| Otwarcie | 0,01 s | 0,01 s |
| Styl domyślny (zakres wartości) | 0,05 s | 21,6 s |
| Cały zasięg | 0,37 s | 12,5 s |
| Przybliżenie 4, 16, 64, 256 razy | 0,67, 0,60, 0,48, 0,39 s | 1,86, 0,40, 0,25, 0,24 s |
| Najwięcej pamięci | 96 MB | 301 MB |

Pomiar: `cargo run --release -p pikieta-grid --example kafle -- plik.tif`. Duży raster bez piramidy długo się otwiera;
pomaga `gdaladdo`.

| Przeglądarka | Po gzip |
|---|---|
| Strona startowa | 758 kB |
| Moduł rastrów i chmur, pobierany przy pierwszym takim pliku | 4,6 MB |

# Po etapie 6

23.12.2026, ten sam komputer. 102 400 działek i 300 linii w GeoPackage; czas całego polecenia `pikieta narzedzie`, razem
z odczytem i zapisem pliku. Pamięć do 440 MB.

| Narzędzie | Czas |
|---|---|
| Przycięcie do 300 stref | 2,3 s |
| Część wspólna z 300 strefami | 1,9 s |
| Różnica z 300 strefami | 6,7 s |
| Rozpuszczenie do 8 obrębów | 0,5 s |
| Wybór działek nie dalej niż 10 m od linii | 0,6 s |
| Złączenie warstwy z samą sobą po położeniu | 5,2 s |
| Najbliższa linia dla każdej działki | 1,6 s |
| Bufor −2 m | 0,9 s |
| Uproszczenie ze wspólnymi granicami | 1,3 s |

Moduł rastrów w przeglądarce urósł z 4,6 do 5,1 MB (po gzip), bo zawiera też narzędzia. Strona startowa: 761 kB.
