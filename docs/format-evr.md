# Format EVR (ortofotomapa EWMAPY)

Opis rastrowego formatu `.evr` programu EWMAPA (GEO-SYSTEM), w którym zapisywane są ortofotomapy. Producent nie publikuje
specyfikacji. Wszystko niżej wynika z analizy kilku plików (`a20.evr`, 474 MB, ortofotomapa 2,5 cm, PL-2000 strefa 7; `orto_1_*.evr` z wielobokiem; arkusze `geoportal_*.evr`) i jest
sprawdzone w Pikiecie: `crates/pikieta-grid/src/evr.rs`, testy w `crates/pikieta-grid/tests/evr.rs`.

Pola oznaczone jako **pewne** zostały zweryfikowane przez poprawne odczytanie całego obrazu. Pola **prawdopodobne** pasują do
danych, ale nie da się ich potwierdzić na jednym pliku. Pola **nieznane** nie są potrzebne do odczytu.

## W skrócie

- Plik to **piramida obrazów**: pełna rozdzielczość i kolejne poziomy pomniejszone dwukrotnie, aż do jednego kafla.
- Każdy poziom jest pocięty na **kafle 128 × 128 px**, każdy kafel to osobny, kompletny **plik JPEG** (JFIF, RGB).
- Kafle leżą **wierszami od góry**, w wierszu od lewej.
- Każdy poziom ma **tabelę przesunięć** (u32) wskazującą, gdzie zaczyna się każdy kafel.
- Georeferencja to sam **zasięg** (prostokąt) w metrach. **Układu współrzędnych plik nie zapisuje.**
- Wszystkie liczby są **little endian**. Przesunięcia są 32-bitowe, więc plik może mieć najwyżej 4 GB.

## Nagłówek pliku (pierwsze 0x100 bajtów)

| Przesunięcie | Typ | Znaczenie | Pewność | Wartość w `a20.evr` |
|---|---|---|---|---|
| `0x00` | 4 B | znacznik `EWC2` | pewne | `EWC2` |
| `0x04` | 3 B | nieznane; w bajcie `0x06` bit 8 jest ustawiony w plikach bez miejsc przezroczystych | prawdopodobne | `f5 00 03` (arkusze Geoportalu: `f5 00 0b`) |
| `0x07` | tekst zakończony zerem | nazwa obrazu | prawdopodobne | `a20lony` |
| `0x80` | u32 | szerokość pełnej rozdzielczości [px] | pewne | 62 644 |
| `0x84` | u32 | wysokość pełnej rozdzielczości [px] | pewne | 35 723 |
| `0x88` | u16 | nieznane | nieznane | 536 |
| `0x8a` | u16 | bok kafla [px] | prawdopodobne | 128 |
| `0x8c` | 4 × f64 | zasięg: wschód min, północ min, wschód max, północ max | pewne | 7461269,874; 5774496,484; 7462836,600; 5775389,916 |
| `0xac` | 4 × f64 | ten sam zasięg drugi raz | prawdopodobne (np. zasięg danych obok zasięgu arkusza) | jak wyżej |
| `0xcc` | 4 B | nieznane | nieznane | `00 00 01 00` |
| `0xd0` | u32 | czas Unix, chyba utworzenia | prawdopodobne | 1454002341 = 28.01.2016 17:32 UTC |
| `0xd4` | f64 | nieznane, może wartość „brak danych” | nieznane | −1,0 |
| `0xe4` | u32 | przesunięcie nagłówka pierwszego poziomu | pewne | `0x3f8` (1016) |
| `0xe8` | u32 | nieznane (taka sama liczba jak bajt `0x04`) | nieznane | 245 |
| `0xf0` | u32 | przesunięcie wieloboku wycinającego, 0: brak | pewne | 0 (w `orto_1_1.evr`: `0x3f8`) |
| `0xf4` | 4 B | nieznane, może liczba kanałów albo rodzaj kompresji | nieznane | `01 03 03 00` |

Reszta nagłówka to zera.

Uwaga na kolejność osi: zasięg jest zapisany jako **wschód, północ** (x, y matematycznie). Geodezyjne X (północ) to druga i
czwarta liczba.

Piksel wynika z zasięgu i rozmiaru: `(wschód_max − wschód_min) / szerokość`. W `a20.evr` daje to 0,0250099 m w obu osiach.

## Wielobok wycinający

Część plików (mozaiki o nieregularnym kształcie, np. `orto_1_1.evr`) ma pod adresem z `0xf0` wielobok, poza którym obrazu nie widać.
Leży między nagłówkiem a pierwszym poziomem (adres z `0xe4` jest wtedy odpowiednio dalej):

| Przesunięcie | Typ | Znaczenie |
|---|---|---|
| +0 | u32 | liczba punktów `n` |
| +4 | `n` × 2 × f64 | punkty: wschód, północ (pierścień bez powtórzonego pierwszego punktu) |

Wnętrze kafli poza wielobokiem jest czarne albo białe i bez wieloboku wyglądałoby jak obraz. Pikieta rysuje tylko wnętrze; w pliku z
wielobokiem nie usuwa ciemnych pikseli (tylko w plikach bez wieloboku i bez bitu „bez przezroczystości” traktuje je jako tło).

## Poziomy piramidy

Pod przesunięciem z `0xe4` leży nagłówek pierwszego poziomu. Każdy nagłówek ma **22 bajty**:

| Przesunięcie | Typ | Znaczenie |
|---|---|---|
| +0 | u16 | długość nagłówka, zawsze 22 |
| +2 | u32 | szerokość poziomu [px] |
| +6 | u32 | wysokość poziomu [px] |
| +10 | u32 | przesunięcie tabeli kafli (w pliku: zaraz za nagłówkiem, czyli nagłówek + 22) |
| +14 | u32 | przesunięcie początku danych kafli |
| +18 | u32 | koniec danych kafli = **przesunięcie nagłówka następnego poziomu**; **0 w ostatnim poziomie** |

Kolejne poziomy tworzą więc listę: czyta się nagłówek, a potem przechodzi pod adres z pola +18, aż trafi się 0.

Wymiary kolejnych poziomów to połowa poprzednich, zaokrąglona w górę: 62644 × 35723, 31322 × 17862, 15661 × 8931 …
aż do 31 × 18. `a20.evr` ma 12 poziomów.

### Tabela kafli

- Kafli w poziomie jest `kolumny × wiersze`, gdzie `kolumny = ceil(szerokość / 128)`, `wiersze = ceil(wysokość / 128)`.
- Tabela ma **o jeden wpis więcej niż kafli** (u32 każdy). Wpis `i` to przesunięcie kafla `i` liczone od początku danych
  (pole +14); pierwszy wpis to 0, ostatni to łączna długość danych.
- Kafel `i` zajmuje bajty `[początek_danych + tabela[i], początek_danych + tabela[i+1])`.
- Kafel w wierszu `r` i kolumnie `c` ma numer `i = r · kolumny + c` (wiersz 0 to **góra** obrazu).
- Sprawdzenie spójności: `początek_danych − przesunięcie_tabeli = 4 · (kafli + 1)`, a
  `początek_danych + tabela[kafli]` = koniec danych (pole +18).

### Kafle

- Każdy kafel to pełny JPEG (`FF D8 … FF D9`, JFIF), zawsze **128 × 128 px**, także na prawej i dolnej krawędzi. Część
  wystająca poza obraz jest wypełniona i trzeba ją obciąć do szerokości i wysokości poziomu.
- **Pusty kafel** (poza zdjęciem) to biały JPEG. W `a20.evr` wszystkie mają po **883 bajty** i są identyczne (70 722 z
  137 200 kafli pełnej rozdzielczości). Najprościej rozpoznać go jako najczęstszy kafel, który po zdekodowaniu jest cały biały,
  i porównywać bajty.
- **Tło mozaiki** w kaflach z obrazem jest czarne (wokół zdjęcia o nieregularnym kształcie). Pikieta traktuje jako przezroczyste
  piksele o sumie składowych ≤ 6; to kompromis, bo bardzo ciemne cienie też znikną.

## Układ współrzędnych

Pliku nie da się jednoznacznie przypisać do układu, bo go nie zapisuje. Pikieta zgaduje po środku zasięgu:

- wschód 5,3–8,8 mln i północ 4,9–6,1 mln: **PL-2000**, strefa z pierwszej cyfry wschodniej (5 → EPSG:2176, 6 → 2177,
  7 → 2178, 8 → 2179);
- wschód 100–1000 tys. i północ 100–900 tys.: **PL-1992** (EPSG:2180);
- inaczej: układ podany przez użytkownika albo projektu.

Układ 1965 i lokalne mają podobne zakresy liczb, więc w takich plikach użytkownik musi wskazać układ sam.

## Jak wczytać

1. Przeczytaj 0x100 bajtów, sprawdź `EWC2`, odczytaj rozmiar (`0x80`), zasięg (`0x8c`) i adres pierwszego poziomu (`0xe4`).
2. Idź po liście poziomów, dla każdego zapamiętaj wymiary, początek danych i tabelę (`kafli + 1` liczb u32).
3. Dla widoku o rozdzielczości `res` (metry na piksel ekranu) wybierz najgrubszy poziom, którego piksel jest nie większy niż
   `res`; gdy żaden nie jest, weź pełną rozdzielczość.
4. Dla każdego piksela wyniku policz punkt terenu, przelicz go do układu pliku i dalej na piksel poziomu:
   `kolumna = (x − wschód_min) / (wschód_max − wschód_min) · szerokość_poziomu`,
   `wiersz = (północ_max − y) / (północ_max − północ_min) · wysokość_poziomu`.
5. Z kolumny i wiersza weź kafel (`wiersz // 128 · kolumny + kolumna // 128`), zdekoduj go raz (pamięć podręczna kafli) i odczytaj
   piksel `(wiersz % 128, kolumna % 128)`.

Plik da się czytać **kawałkami** bez wczytywania całości: wystarczy nagłówek, tabele (ok. 0,7 MB dla 474 MB pliku) i potrzebne kafle.
W przeglądarce Pikieta czyta zakresy pliku (`Blob.slice`), na komputerze wprost z dysku. Kafel mapy 256 × 256 px powstaje w
6–19 ms (pomiar na `a20.evr`, wersja release).

### Przykład w Pythonie

Sprawdzony na `a20.evr`: składa wybrany poziom w jeden obraz PNG.

```python
import io, struct
from PIL import Image

def read_evr(path):
    f = open(path, 'rb')
    head = f.read(0x100)
    assert head[:4] == b'EWC2', 'to nie jest plik EVR'
    width, height = struct.unpack_from('<II', head, 0x80)
    extent = struct.unpack_from('<4d', head, 0x8c)          # wschód min, północ min, wschód max, północ max
    levels, at = [], struct.unpack_from('<I', head, 0xe4)[0]
    while at:
        f.seek(at)
        _, w, h, table, start, end = struct.unpack('<HIIIII', f.read(22))
        cols, rows = -(-w // 128), -(-h // 128)
        f.seek(table)
        offsets = struct.unpack('<%dI' % (cols * rows + 1), f.read(4 * (cols * rows + 1)))
        levels.append(dict(w=w, h=h, cols=cols, rows=rows, start=start, offsets=offsets))
        at = end
    return f, (width, height), extent, levels

def tile(f, lv, row, col):
    i = row * lv['cols'] + col
    a, b = lv['offsets'][i], lv['offsets'][i + 1]
    f.seek(lv['start'] + a)
    return Image.open(io.BytesIO(f.read(b - a))).convert('RGB')

def mosaic(path, k):
    """Poziom k (0 to pełna rozdzielczość) jako jeden obraz."""
    f, _, _, levels = read_evr(path)
    lv = levels[k]
    out = Image.new('RGB', (lv['cols'] * 128, lv['rows'] * 128))
    for r in range(lv['rows']):
        for c in range(lv['cols']):
            out.paste(tile(f, lv, r, c), (c * 128, r * 128))
    return out.crop((0, 0, lv['w'], lv['h']))

if __name__ == '__main__':
    f, size, extent, levels = read_evr('a20.evr')
    print(size, extent, [(l['w'], l['h']) for l in levels])
    mosaic('a20.evr', 7).save('podglad.png')                 # 490 × 280 px
```

Zapis do GeoTIFF dowolnego poziomu (np. przez GDAL albo rasterio) wymaga tylko transformacji z zasięgu:
`(wschód_min, piksel, 0, północ_max, 0, −piksel)` i układu wybranego jak wyżej.

## Zapis

Pikieta zapisuje EVR z rastra (np. GeoTIFF) tak samo zbudowany: kafle JPEG 128 × 128 (jakość 80, barwy próbkowane 2 × 2 jak w
plikach EWMAPY), poziomy aż do boku krótszego niż 32 px, puste kafle jako biały JPEG, bez wieloboku wycinającego. Bez sprawdzenia w
EWMAPIE nie wiadomo, czy program przyjmie taki plik (pola nieznane mają wartości jak w `a20.evr`).

Zapis EVR → GeoTIFF przenosi kafle JPEG bez dekodowania (TIFF z kompresją 7, poziomy jako obrazy pomniejszone) i dodaje maskę
przezroczystości w stylu GDAL (pusty kafel, wielobok, tło).

## Czego nie wiadomo

- Co oznaczają pola `0x04`, `0x88`, `0xcc`, `0xd4`, `0xe8` i `0xf4`, i czy w innych plikach przyjmują inne wartości.
- Czy istnieją pliki z kaflami innego rozmiaru, w odcieniach szarości albo z inną kompresją (nagłówek `EWC2` sugeruje, że są
  też inne wersje, np. `EWC1`).
- Czy drugi zasięg (`0xac`) może się różnić od pierwszego.
- Czy pliki większe niż 4 GB mają inny układ przesunięć.

Przy innym pliku warto zacząć od porównania nagłówków (`xxd -l 256 plik.evr`) i sprawdzenia, czy listę poziomów da się przejść
tak jak wyżej.
