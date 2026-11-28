# Wstążka i menedżer danych — notatka na później

Odłożone z koncepcji menedżera danych po przeglądzie EGM ([consolidated_review_report.md](consolidated_review_report.md)). Do oceny po wdrożeniu zwalniania warstw z pamięci ([koncepcja_menedzer_danych.md](koncepcja_menedzer_danych.md)). Nie poprawiać tej notatki, dopóki nie zapadnie decyzja, że te części są potrzebne.

## Pomysł

- **Wstążka:** karty Projekt, Obliczenia, Mapa, **GML**, **Usługi sieciowe**.
  - Karta GML: wczytaj, akcje dla jednej wybranej warstwy, wymiana punktów z projektem.
  - Karta Usługi sieciowe: dodaj z katalogu i z adresu, moje usługi, odśwież.
- **Okno menedżera danych** z kartami „Pliki GML” i „Usługi”: źródło, rozmiar, stan, akcje dla wielu warstw naraz, „Pokaż w folderze”, „Zastąp plikiem…”, zmiana nazwy i koloru usługi, „Sprawdź ponownie”.
- **Lista podkładu na karcie Mapa.**

## Co trzeba rozstrzygnąć przed powrotem do tematu

- **Rozproszenie obsługi GML.** Wstążka i menedżer to dodatkowe miejsca obsługi GML (dziś są cztery). Potrzebna jest macierz „akcja × miejsce” z jednym miejscem głównym dla każdej akcji, i trzeba ustalić, co znika z panelu warstw i z GmlView.
- **Wybór warstwy.** Lista „Aktywna warstwa” byłaby drugim stanem wyboru obok `ui.active`, którego używa też otwarte obliczenie (App.svelte, kliknięcie na mapie). Trzeba wskazać jedno źródło stanu.
- **Pokrywanie się z istniejącymi oknami.** Część o usługach powiela LayerCatalog („Dodane przez Ciebie”) i LayersPanel (stan, krycie, kolejność). Zostaje tylko to, czego tam brak: zmiana nazwy i koloru, „Sprawdź ponownie” (`probe()` z ogc.ts), „Kopiuj adres”.
- **„Odśwież” usług** wymaga nowej metody w `MapHandle` oraz unieważnienia pamięci podręcznych capabilities (maplayers.ts) i WMTS (ogc.ts). Wartość tej funkcji jest wątpliwa, bo WFS i OGC API pobierają obiekty po każdym ruchu mapy.
- **Przełącznik „Po kliknięciu” odrzucony.** Przesłanka była błędna: przy dodawaniu punktów kliknięcie i tak nie odpytuje nakładek. Wraca tylko, jeśli zostanie opisany inny przeszkadzający przypadek.
- **Zależności Tauri.**
  - „Pokaż w folderze” wymaga `tauri-plugin-opener` (`revealItemInDir`).
  - „Zastąp plikiem…” musi przechodzić przez porównanie odcisku źródła.
- **Lista podkładu na karcie Mapa** dubluje pasmo Podkład w panelu warstw. Jeśli ma powstać, to jako wspólny komponent oparty na `basemapChoices()`.
- **Postać okna:** wzorzec `<dialog>` jak w LayerCatalog, ze stanem `manager.tab` w layers.svelte.ts.
- **Zmiana nazwy usług z katalogu** wymaga mechanizmu nadpisań, bo `OVERLAYS` i `BASEMAPS` to stałe.
