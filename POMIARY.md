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
