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
