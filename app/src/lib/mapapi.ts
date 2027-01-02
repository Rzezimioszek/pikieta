// Kontrakt mapy z resztą programu: typy i metody `MapHandle`. Rysuje ją `map.ts` (widok, punkty, szkic),
// `mapstack.ts` (podkład, usługi, rastry i kolejność warstw) i `maptools.ts` (rysowanie, pomiar, edycja).
import type { SignText } from './gml2021/signmap'
import type { Sheet } from './gml2021/signs'
import type { Outline } from './pl/gugik.svelte'
import type { GmlLayerData } from './gmlmap'
import type { IdentifyItem, InfoFeature } from './identify'
import type { LayerStatus } from './maplayers'
import type { PinPick } from './portals.svelte'
import type { WmsService } from './services'

/** Punkt w konwencji geodezyjnej: x na północ, y na wschód. */
export interface GeoPoint {
  x: number
  y: number
}

export type BasemapId = string

export interface MapPoint extends GeoPoint {
  id: string
}

/** Szkic bieżącego zadania: łamane przez punkty wejściowe i ewentualny punkt wynikowy. */
export interface Sketch {
  paths: GeoPoint[][]
  /** Pierwsza łamana jest wielobokiem. */
  closed?: boolean
  /** Linie bez punktów na wierzchołkach (elipsy błędów). */
  outlines?: GeoPoint[][]
  /** Punkty wynikowe, jeszcze nie dodane do projektu. */
  results?: (GeoPoint & { label?: string })[]
}

/** Warstwa w stosie rysowania; `on` i `opacity` dotyczą warstw z plików (reszta ma własne metody). */
export interface StackItem {
  ref: string
  on: boolean
  opacity: number
}
/** Nakładka do narysowania: usługa, widoczność i krycie. */
export interface OverlaySpec {
  service: WmsService
  visible: boolean
  opacity: number
  whole?: { total?: number; bbox?: number[]; again?: number }
}

/** Obiekt nakładki wektorowej wczytany w widoku: identyfikator na mapie i atrybuty jako tekst. */
export interface OverlayRow {
  id: string
  props: Record<string, string>
  /** Rodzaj geometrii (Point, LineString, Polygon…). */
  geom: string
}

/** Kształt zaznaczenia obszarem. */
export type ShapeKind = 'box' | 'polygon' | 'circle'

/** Wybrane obiekty nakładki do zapisu: GeoJSON w WGS 84 albo wiersze z WKT w układzie mapy. */
export interface OverlayExport {
  geojson: string
  rows: { props: Record<string, string>; wkt: string }[]
}

/** Mapa do wydruku: bez kontrolek i gestów, z podaną liczbą pikseli obrazu na piksel CSS. */
export interface MapOptions {
  still?: boolean
  pixelRatio?: number
  /** Wspólny widok z inną mapą tej samej wielkości: środek, skala, obrót i układ. */
  follow?: MapHandle
}

export interface MapHandle {
  setCrs(code: string): void
  /** Odrzuca obietnicę, gdy podkładu nie da się wczytać; poprzedni podkład zostaje. `null`: bez podkładu. */
  setBasemap(service: WmsService | null): Promise<void>
  /** Nakładki w kolejności rysowania (od spodniej). */
  setOverlays(list: OverlaySpec[]): void
  setPointsVisible(visible: boolean): void
  /** Kolejność wszystkich warstw, od spodu. */
  setStack(items: StackItem[]): void
  setPoints(points: MapPoint[]): void
  /** Zaznaczone punkty: zmienia tylko punkty, które weszły do zaznaczenia albo z niego wyszły. */
  setSelection(ids: ReadonlySet<string>): void
  setSketch(sketch: Sketch): void
  zoomTo(points: GeoPoint[]): void
  setGmlLayer(id: string, data: GmlLayerData, visible: boolean, hidden: string[]): void
  setGmlVisibility(id: string, visible: boolean, hidden: string[]): void
  setGmlLabel(id: string, i: number, label: string): void
  keepGmlLayers(ids: string[]): void
  setGmlSelection(keys: Iterable<string>): void
  /** Zasięg obiektów GML (klucze `warstwa:numer`) w układzie mapy; `null`, gdy żaden nie ma geometrii. */
  gmlExtent(keys: string[]): number[] | null
  /** Przybliża do obiektów GML (klucze `warstwa:numer`) albo całej warstwy. */
  zoomToGml(target: string[] | { layer: string }): void
  /**
   * Narzędzie „Pokaż w portalu”: kliknięcie albo przeciągnięcie (kierunek) wywołuje `onPick`;
   * w tym czasie przeciąganie nie przesuwa mapy. `null` wyłącza narzędzie.
   */
  setPinTool(onPick: ((pick: PinPick) => void) | null): void
  /** Przybliża do zasięgu `[minX, minY, maxX, maxY]` (oś wschód, północ) w układzie `crs`. */
  fitExtent(extent: number[], crs: string): void
  /**
   * Rysowanie prostokąta przeciągnięciem: `onDone` dostaje zasięg `[minE, minN, maxE, maxN]`
   * w układzie mapy; w tym czasie przeciąganie nie przesuwa mapy. `null` wyłącza narzędzie.
   */
  setRectTool(onDone: ((extent: number[], crs: string) => void) | null): void
  /** Pokazuje obszar (zasięg w układzie `crs`, oś wschód, północ) albo go chowa. */
  showArea(extent: number[] | null, crs: string): void
  /** Podgląd trwającego pobierania: obrysy obiektów z kolejnych stron; pusta lista czyści. */
  setOutlines(list: Outline[]): void
  /** Wynik wyszukiwania (WKT w układzie `crs`, domyślnie EPSG:2180) wyróżniony na mapie; `null` czyści. */
  showSearch(wkt: string | null, crs?: string): void
  /** Znaczniki kontroli jakości (punkty i obrysy luk, wschód, północ w układzie `crs`); pusta lista czyści. */
  showMarks(marks: { at: number[]; ring: number[][] | null; error: boolean; /** Sam obrys, bez wypełnienia. */ line?: boolean }[], crs: string): void
  /** Adnotacje; `onchange` włącza przeciąganie ich wierzchołków. */
  setNotes(list: import('./notes').MapNote[], onchange: ((id: string, at: [number, number][]) => void) | null): Promise<void>
  /** Pozycja z GPS: kropka, okrąg dokładności i kierunek ruchu; `null` chowa. */
  setPosition(fix: import('./position.svelte').Fix | null): void
  /** Obiekty nakładki wektorowej wczytane w widoku (`null`, gdy nakładka nie jest wektorowa). */
  overlayRows(id: string): OverlayRow[] | null
  /** Wyróżnia zaznaczone obiekty nakładki (identyfikatory z `overlayRows`). */
  setOverlaySelection(id: string, ids: Iterable<string>): void
  zoomToOverlay(id: string, ids: string[]): void
  /** Wierzchni obiekt widocznej nakładki wektorowej w tym miejscu (jak w `overlayRows`) albo `null`. */
  pickOverlay(p: GeoPoint, touch: boolean): { layer: string; id: string } | null
  /** Obiekty nakładki (albo wszystkie wczytane, gdy `ids` jest `null`) do zapisu. */
  overlayExport(id: string, ids: string[] | null): OverlayExport
  /**
   * Zaznaczanie obszarem: prostokąt, wielobok (dwuklik kończy) albo okrąg. `onDone` dostaje
   * identyfikatory obiektów każdej widocznej nakładki wektorowej, które obszar dotyka, i klucze GML.
   * `null` wyłącza narzędzie.
   */
  setShapeTool(
    kind: ShapeKind | null,
    /** `shape`: pierścień obszaru w układzie mapy (domknięty), `crs`: ten układ. */
    onDone: (hits: { overlays: Record<string, string[]>; gml: string[]; shape: number[][]; crs: string }, additive: boolean) => void,
  ): void
  /**
   * Edycja geometrii (GeoJSON w układzie mapy): przeciąganie wierzchołków, przeciągnięcie krawędzi
   * dodaje wierzchołek, Alt+klik usuwa; przyciąganie do punktów projektu i wierzchołków GML.
   * `onChange` dostaje nową geometrię po każdej zmianie. `null` kończy edycję.
   */
  setGeometryEdit(geojson: string | null, onChange: (geojson: string) => void): void
  /** Rysowanie nowej geometrii (z przyciąganiem); `onDone` dostaje GeoJSON w układzie mapy. `null` wyłącza. */
  setDrawTool(kind: 'Point' | 'LineString' | 'Polygon' | null, onDone: (geojson: string) => void, shape?: import('./maptools').CadShape): void
  /** Rastry i chmury punktów od spodu. */
  setRasters(list: RasterSpec[]): void
  /**
   * Obszar mapy zasłonięty panelami (piksele: góra, prawo, dół, lewo): środek i przybliżanie liczone
   * są dla widocznej części.
   */
  setPadding(padding: [number, number, number, number]): void
  /** Przesuwa mapę, gdy miejsce jest zasłonięte (margines z `setPadding`) albo poza widokiem. */
  ensureVisible(p: GeoPoint): void
  /** Miejsce na mapie pod punktem ekranu. */
  pointAt(clientX: number, clientY: number): GeoPoint
  /** Numer punktu projektu w tym miejscu. */
  pickPoint(p: GeoPoint, touch: boolean): string | null
  /** Zaczyna rysowanie (pomiar) od tego miejsca. */
  startAt(p: GeoPoint): void
  /** Kończy rysowanie bez dwukliku; `false`, gdy wierzchołków jest za mało. */
  finishDrawing(): boolean
  /** Usuwa ostatni narysowany wierzchołek. */
  undoVertex(): void
  /** Warstwy się zmieniły w trakcie edycji: przyciąganie do nowych wierzchołków. */
  refreshSnap(): void
  /** Edycja geometrii: dotknięcie wierzchołka usuwa go (zamiast Alt+klik). */
  setVertexRemoval(on: boolean): void
  /** Narzędzie edycji (wierzchołki, usuwanie wierzchołków, przesuwanie obiektu) i przyciąganie. */
  setEditOptions(o: { mode: 'vertex' | 'delete' | 'move'; snap: import('./precise').SnapKind[] }): void
  /** Przeciąganie etykiet warstw z plików; `onMove` dostaje klucz obiektu i przesunięcie [m] (`null`: z powrotem na miejsce). */
  setLabelTool(onMove: ((key: string, by: [number, number] | null) => void) | null): void
  /** Wymuszona długość, kąt albo współrzędne następnego wierzchołka; obowiązują do jego dodania. */
  setGuide(g: import('./precise').Guide): void
  /** Dodaje wierzchołek w miejscu z `setGuide` (bez kliknięcia). */
  placeVertex(): boolean
  /** `live`: położenie następnego wierzchołka po każdym ruchu; `used`: wierzchołek dodano. */
  watchDrawing(w: { live: (v: import('./precise').Live | null) => void; used: () => void } | null): void
  /** Zasięg widoku `[minE, minN, maxE, maxN]` i układ mapy. */
  viewExtent(): { extent: number[]; crs: string }
  /** Dopasowuje mapę do nowego rozmiaru kontenera i czeka na narysowanie (najwyżej `timeout` ms). */
  refreshSize(timeout?: number): Promise<void>
  /** Środek widoku (wschód, północ), rozdzielczość (m na piksel) i układ mapy. */
  viewState(): { center: number[]; resolution: number; crs: string }
  /** Ustawia środek (w układzie `crs`) i rozdzielczość widoku. */
  /** Obrót mapy w prawo [rad] (wydruk). */
  setTurn(turn: number): void
  /** Bieżący obrót mapy w prawo [rad]. */
  turnNow(): number
  /** Obraca mapę północą do góry. */
  turnNorth(): void
  /** Blokuje obracanie mapy palcami i myszą; bieżący obrót zostaje. */
  lockTurn(on: boolean): void
  setViewState(center: number[], resolution: number, crs: string): void
  /**
   * Pomiar na mapie: łamana albo wielobok (dwuklik kończy, Esc przerywa). `label` dostaje wierzchołki
   * (wschód, północ w układzie mapy) i zwraca opis do pokazania przy kursorze i po zakończeniu.
   * `null` wyłącza narzędzie i czyści pomiary.
   */
  setMeasureTool(kind: 'line' | 'area' | null, label: (coords: number[][], crs: string) => string): void
  /**
   * Informacje o obiektach nakładek pod punktem (od wierzchniej). `onItem` jest wołane dla każdej
   * nakładki najpierw ze stanem „loading”, potem z wynikiem. Przerywa poprzednie zapytanie, chyba że pyta ponownie
   * tylko nakładki `only`. `formats`: wybrane formaty GetFeatureInfo według nakładki.
   */
  identify(p: GeoPoint, onItem: (item: IdentifyItem) => void, only?: string[] | null, formats?: Record<string, string>): number
  /** Obiekty widocznych usług wektorowych wczytane na mapie pod punktem, od wierzchniej usługi. */
  overlaysAt(p: GeoPoint, touch: boolean): { layer: string; label: string; ids: string[] }[]
  /** Tytuły i atrybuty obiektów usługi wczytanych na mapie. */
  overlayInfo(layer: string, ids: string[]): Promise<InfoFeature[]>
  /** Wyróżnia na mapie jeden obiekt usługi; `null` zdejmuje wyróżnienie. */
  markOverlay(at: { layer: string; id: string } | null): void
  /** Klucze wszystkich obiektów GML pod punktem; `layers`: tylko te warstwy, `hidden`: także wyłączone. */
  pickGml(p: GeoPoint, touch: boolean, layers: string[] | null, hidden: boolean): string[]
  /** Klucze widocznych obiektów warstw z plików, których prostokąt przecina `extent` [zachód, południe, wschód, północ]. */
  gmlIn(extent: number[]): string[]
  /** Zasięg widoku i metry na piksel. */
  viewNow(): { extent: number[]; res: number }
  clearIdentify(): void
  /** Atrybuty obiektów GML się zmieniły: pełne znaki do narysowania od nowa. */
  signsChanged(): void
  /** Automatyczne opisy obiektów warstwy GML na mapie w skali 1:`sheet`. */
  signTexts(id: string, sheet: Sheet, list: Set<number> | null): Promise<SignText[]>
  /** Czeka, aż wszystkie warstwy usług powstaną, a etykiety zostaną rozmieszczone (obrazy doczytują się dalej). */
  layersReady(): Promise<void>
  /** Mapa jako obraz, w rozdzielczości `pixelRatio`; błąd, gdy któraś usługa nie pozwala na odczyt obrazu. */
  snapshot(): HTMLCanvasElement
  destroy(): void
}

export interface RasterSpec {
  id: string
  /** `[zachód, południe, wschód, północ]` w układzie `crs`. */
  extent: number[]
  crs: string
  /** Zmienia się, gdy kafle trzeba narysować od nowa. */
  rev: number
  visible: boolean
  opacity: number
  /** Kafel `size` × `size` pikseli dla prostokąta w układzie mapy; `null` poza zasięgiem. */
  tile(crs: string, bbox: number[], size: number): Promise<ImageData | null>
}

export interface Callbacks {
  onPointer(p: GeoPoint | null): void
  /**
   * `pointId` to numer klikniętego punktu projektu, `gmlKey` klucz obiektu GML (gdy nie trafiono punktu);
   * `additive` to kliknięcie z Ctrl lub Shift, `touch` dotknięcie palcem.
   */
  onClick(p: GeoPoint, pointId: string | null, additive: boolean, gmlKey: string | null, touch: boolean): void
  /** Stan wczytywania warstwy usługi (identyfikator usługi). */
  onLayerStatus(id: string, status: LayerStatus): void
  /** Mapa zatrzymała się w nowym miejscu albo skali. */
  onMoveEnd(): void
  /** Obrót mapy w prawo [rad], na początku i po każdej zmianie. */
  onTurn?(turn: number): void
}

// OpenLayers trzyma współrzędne jako [wschód, północ].
export const toGeo = (c: number[]): GeoPoint => ({ x: c[1], y: c[0] })
export const toOl = (p: GeoPoint): number[] => [p.y, p.x]
