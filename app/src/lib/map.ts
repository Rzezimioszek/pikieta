import 'ol/ol.css'
import Feature from 'ol/Feature'
import Map from 'ol/Map'
import { defaults as defaultControls, ScaleLine } from 'ol/control'
import View from 'ol/View'
import { boundingExtent, buffer, containsCoordinate } from 'ol/extent'
import { defaults as defaultInteractions } from 'ol/interaction/defaults'
import Draw, { createBox } from 'ol/interaction/Draw'
import type Interaction from 'ol/interaction/Interaction'
import Modify from 'ol/interaction/Modify'
import Snap from 'ol/interaction/Snap'
import { altKeyOnly, singleClick } from 'ol/events/condition'
import PointerInteraction from 'ol/interaction/Pointer'
import { LineString, MultiPoint, Point, Polygon, type Geometry } from 'ol/geom'
import type SimpleGeometry from 'ol/geom/SimpleGeometry'
import { fromCircle } from 'ol/geom/Polygon'
import type Circle_ from 'ol/geom/Circle'
import GeoJSON from 'ol/format/GeoJSON'
import { getUid } from 'ol/util'
import type BaseLayer from 'ol/layer/Base'
import ImageLayer from 'ol/layer/Image'
import VectorLayer from 'ol/layer/Vector'
import { get as getProjection, transform, transformExtent } from 'ol/proj'
import { isPolish } from './crs'
import ImageSource from 'ol/source/Image'
import WKT from 'ol/format/WKT'
import ImageWMS from 'ol/source/ImageWMS'
import VectorSource from 'ol/source/Vector'
import { Circle, Fill, Stroke, Style, Text } from 'ol/style'
import { GmlMapLayers, type GmlRun, type GmlLayerData } from './gmlmap'
import { touches } from './shapehit'
import type { IdentifyItem } from './identify'
import { buildLayer, VECTOR_MAX_RES, type LayerStatus } from './maplayers'
import type { WmsService } from './services'
import type { PinPick } from './portals.svelte'

/** Punkt w konwencji geodezyjnej: x na północ, y na wschód. */
export interface GeoPoint {
  x: number
  y: number
}

export { BASEMAPS, OVERLAYS } from './services'
export type BasemapId = string

export interface MapPoint extends GeoPoint {
  id: string
}

/** Szkic bieżącego zadania: łamane przez punkty wejściowe i ewentualny punkt wynikowy. */
export interface Sketch {
  paths: GeoPoint[][]
  /** Pierwsza łamana jest wielobokiem. */
  closed?: boolean
  /** Punkty wynikowe, jeszcze nie dodane do projektu. */
  results?: (GeoPoint & { label?: string })[]
}

/** Nakładka do narysowania: usługa, widoczność i krycie. */
/** Warstwa w stosie rysowania; `on` i `opacity` dotyczą warstw z plików (reszta ma własne metody). */
export interface StackItem {
  ref: string
  on: boolean
  opacity: number
}
export interface OverlaySpec {
  service: WmsService
  visible: boolean
  opacity: number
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

export interface MapHandle {
  setCrs(code: string): void
  /** Odrzuca obietnicę, gdy podkładu nie da się wczytać; poprzedni podkład zostaje. `null`: bez podkładu. */
  setBasemap(service: WmsService | null): Promise<void>
  /** Nakładki w kolejności rysowania (od spodniej). */
  setOverlays(list: OverlaySpec[]): void
  setPointsVisible(visible: boolean): void
  /** Kolejność warstw GML (od spodniej). */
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
   * Informacje o obiektach nakładek pod punktem (od wierzchniej). `onItem` jest wołane dla każdej
   * nakładki najpierw ze stanem „loading”, potem z wynikiem. Przerywa poprzednie zapytanie.
   */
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
  /** Wynik wyszukiwania (WKT w EPSG:2180) wyróżniony na mapie; `null` czyści. */
  showSearch(wkt: string | null): void
  /** Znaczniki kontroli jakości (punkty i obrysy luk, wschód, północ w układzie `crs`); pusta lista czyści. */
  showMarks(marks: { at: number[]; ring: number[][] | null; error: boolean }[], crs: string): void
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
    onDone: (hits: { overlays: Record<string, string[]>; gml: string[] }, additive: boolean) => void,
  ): void
  /**
   * Edycja geometrii (GeoJSON w układzie mapy): przeciąganie wierzchołków, przeciągnięcie krawędzi
   * dodaje wierzchołek, Alt+klik usuwa; przyciąganie do punktów projektu i wierzchołków GML.
   * `onChange` dostaje nową geometrię po każdej zmianie. `null` kończy edycję.
   */
  setGeometryEdit(geojson: string | null, onChange: (geojson: string) => void): void
  /** Rysowanie nowej geometrii (z przyciąganiem); `onDone` dostaje GeoJSON w układzie mapy. `null` wyłącza. */
  setDrawTool(kind: 'Point' | 'LineString' | 'Polygon' | null, onDone: (geojson: string) => void): void
  /** Rastry wysokościowe (obraz cieniowania) od spodu; leżą nad podkładem, pod nakładkami. */
  setRasters(list: RasterSpec[]): void
  /**
   * Obszar mapy zasłonięty panelami (piksele: góra, prawo, dół, lewo): środek i przybliżanie liczone
   * są dla widocznej części.
   */
  setPadding(padding: [number, number, number, number]): void
  /** Przesuwa mapę, gdy miejsce jest zasłonięte (margines z `setPadding`) albo poza widokiem. */
  ensureVisible(p: GeoPoint): void
  /** Kończy rysowanie bez dwukliku; `false`, gdy wierzchołków jest za mało. */
  finishDrawing(): boolean
  /** Usuwa ostatni narysowany wierzchołek. */
  undoVertex(): void
  /** Edycja geometrii: dotknięcie wierzchołka usuwa go (zamiast Alt+klik). */
  setVertexRemoval(on: boolean): void
  /** Zasięg widoku `[minE, minN, maxE, maxN]` i układ mapy. */
  viewExtent(): { extent: number[]; crs: string }
  /** Dopasowuje mapę do nowego rozmiaru kontenera i czeka na narysowanie (najwyżej `timeout` ms). */
  refreshSize(timeout?: number): Promise<void>
  /** Środek widoku (wschód, północ), rozdzielczość (m na piksel) i układ mapy. */
  viewState(): { center: number[]; resolution: number; crs: string }
  /** Ustawia środek (w układzie `crs`) i rozdzielczość widoku. */
  setViewState(center: number[], resolution: number, crs: string): void
  /**
   * Pomiar na mapie: łamana albo wielobok (dwuklik kończy, Esc przerywa). `label` dostaje wierzchołki
   * (wschód, północ w układzie mapy) i zwraca opis do pokazania przy kursorze i po zakończeniu.
   * `null` wyłącza narzędzie i czyści pomiary.
   */
  setMeasureTool(kind: 'line' | 'area' | null, label: (coords: number[][], crs: string) => string): void
  identify(p: GeoPoint, onItem: (item: IdentifyItem) => void): number
  clearIdentify(): void
  destroy(): void
}

export interface RasterSpec {
  id: string
  canvas: HTMLCanvasElement
  /** `[zachód, południe, wschód, północ]` w układzie `crs`. */
  extent: number[]
  crs: string
  visible: boolean
  opacity: number
}

interface Callbacks {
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
}

// OpenLayers trzyma współrzędne jako [wschód, północ].
const toGeo = (c: number[]): GeoPoint => ({ x: c[1], y: c[0] })
const toOl = (p: GeoPoint): number[] => [p.y, p.x]

const HALO = new Stroke({ color: '#111', width: 3 })

function labelled(radius: number, color: string, font: string): Style {
  return new Style({
    image: new Circle({
      radius,
      fill: new Fill({ color }),
      stroke: new Stroke({ color: '#111', width: 2 }),
    }),
    text: new Text({
      offsetY: -(radius + 9),
      font,
      fill: new Fill({ color: '#fff' }),
      stroke: HALO,
    }),
  })
}

export function createMap(target: HTMLElement, crs: string, cb: Callbacks): MapHandle {
  // Kolejność rysowania: podkład 0, warstwy z drzewa od 1 do 10 (bez względu na ich liczbę), etykiety
  // i zaznaczenia 20–24, szkic 30, punkty 31 (niżej, gdy w drzewie coś leży nad nimi).
  let stack: StackItem[] = []
  let basemap: { layer: BaseLayer; service: WmsService } | null = null
  let wantedBase: WmsService | null = null
  let overlaySpecs: OverlaySpec[] = []
  interface Slot {
    layer: BaseLayer | null
    key: string
    /** Odłącza wczytywanie obiektów dla widoku (warstwy wektorowe). */
    detach?: () => void
  }
  const dropSlot = (slot: Slot) => {
    slot.detach?.()
    if (slot.layer) map.removeLayer(slot.layer)
  }
  const overlays = new globalThis.Map<string, Slot>()
  const crsNow = () => map.getView().getProjection().getCode()
  /** Klucz źródła: zmiana układu albo definicji usługi wymaga zbudowania warstwy od nowa. */
  const keyOf = (s: WmsService) => [crsNow(), s.kind ?? 'wms', s.url, s.layers, s.color ?? '', s.axis ?? 'auto', JSON.stringify(s.where ?? [])].join('|')
  const status = (id: string) => (st: LayerStatus) => cb.onLayerStatus(id, st)
  const zAt = (i: number) => 1 + (9 * i) / Math.max(1, stack.length)
  const zOf = (ref: string) => zAt(Math.max(0, stack.findIndex((s) => s.ref === ref)))

  async function applyBasemap() {
    const s = wantedBase
    if (!s) {
      if (basemap) map.removeLayer(basemap.layer)
      basemap = null
      return
    }
    const layer = await buildLayer(s, crsNow(), true, status(s.id))
    if (wantedBase !== s) return
    layer.setZIndex(0)
    if (basemap) map.removeLayer(basemap.layer)
    map.addLayer(layer)
    basemap = { layer, service: s }
  }

  function applyOverlays() {
    const ids = new Set(overlaySpecs.map((o) => o.service.id))
    for (const [id, slot] of overlays) {
      if (!ids.has(id)) {
        dropSlot(slot)
        overlays.delete(id)
      }
    }
    overlaySpecs.forEach((o) => {
      const id = o.service.id
      const key = keyOf(o.service)
      let slot = overlays.get(id)
      if (!slot || slot.key !== key) {
        if (slot) dropSlot(slot)
        const fresh: Slot = { layer: null, key }
        slot = fresh
        overlays.set(id, fresh)
        buildLayer(o.service, crsNow(), false, status(id)).then(
          (layer) => {
            if (overlays.get(id) !== fresh) return
            fresh.layer = layer
            // Stan mógł się zmienić w czasie pobierania opisu usługi.
            const at = overlaySpecs.findIndex((x) => x.service.id === id)
            const spec = overlaySpecs[at] ?? o
            layer.setZIndex(zOf(`s:${id}`))
            layer.setVisible(spec.visible)
            layer.setOpacity(spec.opacity)
            map.addLayer(layer)
            const attach = layer.get('attach') as ((m: Map) => () => void) | undefined
            fresh.detach = attach?.(map)
          },
          (e: Error) => cb.onLayerStatus(id, { state: 'error', text: e.message }),
        )
      }
      slot.layer?.setZIndex(zOf(`s:${id}`))
      slot.layer?.setVisible(o.visible)
      slot.layer?.setOpacity(o.opacity)
    })
  }

  // Jeden styl na warstwę, z podmienianą etykietą: tani nawet dla tysięcy punktów.
  const pointStyle = labelled(4.5, '#38bdf8', '12px sans-serif')
  const selectedStyle = labelled(7, '#fbbf24', 'bold 13px sans-serif')
  const resultStyle = labelled(6, '#f43f5e', 'bold 13px sans-serif')

  const pointSource = new VectorSource()
  let selectedPoints: ReadonlySet<string> = new Set()
  const pointLayer = new VectorLayer({
    source: pointSource,
    declutter: true,
    style: (f) => {
      const style = f.get('selected') ? selectedStyle : pointStyle
      style.getText()!.setText(f.get('pid') as string)
      return style
    },
  })
  const sketchSource = new VectorSource()
  const sketchLayer = new VectorLayer({
    source: sketchSource,
    style: (f) => {
      if (f.getGeometry()!.getType() === 'Point') {
        resultStyle.getText()!.setText((f.get('label') as string | undefined) ?? '')
        return resultStyle
      }
      return sketchStyle
    },
  })
  const sketchStyle = new Style({
    stroke: new Stroke({ color: '#fbbf24', width: 2.5, lineDash: [8, 5] }),
    fill: new Fill({ color: 'rgb(251 191 36 / 0.18)' }),
  })

  const pinSource = new VectorSource()
  const pinLayer = new VectorLayer({
    source: pinSource,
    zIndex: 40,
    style: new Style({
      stroke: new Stroke({ color: '#dc2626', width: 3 }),
      image: new Circle({ radius: 6, fill: new Fill({ color: '#dc2626' }), stroke: new Stroke({ color: '#fff', width: 2 }) }),
    }),
  })
  let pinTool: PointerInteraction | null = null
  // Obszar pobierania narysowany prostokątem (przerywana ramka).
  const areaSource = new VectorSource()
  const areaLayer = new VectorLayer({
    source: areaSource,
    zIndex: 39,
    style: new Style({
      stroke: new Stroke({ color: '#2563eb', width: 2, lineDash: [8, 6] }),
      fill: new Fill({ color: 'rgba(37, 99, 235, 0.08)' }),
    }),
  })
  let rectTool: PointerInteraction | null = null
  // Wynik wyszukiwania: obrys działki albo punkt adresu (żółty z ciemną obwódką).
  const searchSource = new VectorSource()
  const searchLayer = new VectorLayer({
    source: searchSource,
    zIndex: 41,
    style: [
      new Style({ stroke: new Stroke({ color: '#111', width: 5 }) }),
      new Style({
        stroke: new Stroke({ color: '#facc15', width: 3 }),
        fill: new Fill({ color: 'rgba(250, 204, 21, 0.15)' }),
        image: new Circle({ radius: 7, fill: new Fill({ color: '#facc15' }), stroke: new Stroke({ color: '#111', width: 2 }) }),
      }),
    ],
  })
  const rasterLayers = new globalThis.Map<string, { layer: ImageLayer<ImageSource>; canvas: HTMLCanvasElement; crs: string }>()

  const map = new Map({
    target,
    // Domyślnie OpenLayers przesuwa mapę z `tabindex` dopiero, gdy ma fokus, więc po dotknięciu
    // czegokolwiek obok pierwsze przeciągnięcie (i kółko myszy) nic nie robiło.
    interactions: defaultInteractions({ onFocusOnly: false }),
    // Palec zawsze trochę drga: dopiero wyraźny ruch jest przesuwaniem, a nie dotknięciem.
    moveTolerance: navigator.maxTouchPoints > 0 ? 5 : 1,
    layers: [sketchLayer, pointLayer, areaLayer, pinLayer, searchLayer],
    view: new View({
      projection: crs,
      center: transform([21.0122, 52.2297], 'EPSG:4326', crs),
      resolution: 2,
    }),
    controls: defaultControls().extend([new ScaleLine({ units: 'metric', bar: true, steps: 4, text: false, minWidth: 110 })]),
  })

  map.on('pointermove', (e) => cb.onPointer(toGeo(e.coordinate)))
  // Gest przerwany przez system (pointercancel) OpenLayers zgłasza jak kliknięcie; to nie jest wybór obiektu.
  let cancelledAt = 0
  target.addEventListener('pointercancel', () => (cancelledAt = Date.now()), true)
  map.on('singleclick', (e) => {
    if (Date.now() - cancelledAt < 500) return
    // Rysowanie obszaru zaznaczenia: kliknięcia to wierzchołki, nie wybór obiektów.
    if (shapeTool || measureTool || editTools.length) return
    const ev = e.originalEvent as PointerEvent
    const touch = ev.pointerType === 'touch'
    const hit = map.forEachFeatureAtPixel(e.pixel, (f) => f.get('pid') as string | undefined, {
      layerFilter: (l) => l === pointLayer,
      hitTolerance: touch ? 14 : 8,
    })
    const res = map.getView().getResolution()!
    const gmlHit = hit ? null : gmlLayers.pick(e.coordinate, (touch ? 10 : 5) * res, res)
    cb.onClick(toGeo(e.coordinate), hit ?? null, ev.ctrlKey || ev.metaKey || ev.shiftKey, gmlHit ?? null, touch)
  })
  target.addEventListener('pointerleave', () => cb.onPointer(null))
  const gmlLayers = new GmlMapLayers(map)
  map.on('moveend', () => cb.onMoveEnd())

  // Obiekty wskazane przy identyfikacji: wyraźny obrys nad nakładkami i GML.
  const highlightSource = new VectorSource()
  map.addLayer(
    new VectorLayer({
      source: highlightSource,
      zIndex: 22,
      style: new Style({
        stroke: new Stroke({ color: '#22d3ee', width: 3.5 }),
        fill: new Fill({ color: 'rgba(34, 211, 238, 0.18)' }),
        image: new Circle({ radius: 8, stroke: new Stroke({ color: '#22d3ee', width: 3 }) }),
      }),
    }),
  )
  // Obiekty nakładek zaznaczone w tabeli albo obszarem (pomarańczowe).
  const overlaySelSource = new VectorSource()
  map.addLayer(
    new VectorLayer({
      source: overlaySelSource,
      zIndex: 23,
      style: new Style({
        stroke: new Stroke({ color: '#f97316', width: 3 }),
        fill: new Fill({ color: 'rgba(249, 115, 22, 0.22)' }),
        image: new Circle({ radius: 7, fill: new Fill({ color: '#f97316' }), stroke: new Stroke({ color: '#111', width: 2 }) }),
      }),
    }),
  )
  const overlaySel = new globalThis.Map<string, Set<string>>()
  /** Obiekty nakładki wektorowej wczytane w widoku. */
  const overlayFeatures = (id: string): Feature[] | null => {
    const layer = overlays.get(id)?.layer
    if (!layer?.get('vector')) return null
    return ((layer as unknown as { getSource(): VectorSource | null }).getSource()?.getFeatures() ?? []) as Feature[]
  }
  const propsOf = (f: Feature): Record<string, string> => {
    const out: Record<string, string> = {}
    const gn = f.getGeometryName()
    for (const [k, v] of Object.entries(f.getProperties())) {
      if (k === gn || (v && typeof v === 'object' && 'getType' in (v as object))) continue
      out[k] = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
    }
    return out
  }
  const redrawOverlaySel = () => {
    overlaySelSource.clear(true)
    const out: Feature[] = []
    for (const [id, ids] of overlaySel) {
      if (!ids.size) continue
      for (const f of overlayFeatures(id) ?? []) {
        const g = f.getGeometry()
        if (g && ids.has(getUid(f))) out.push(new Feature(g.clone()))
      }
    }
    overlaySelSource.addFeatures(out)
  }
  // Zgłoszenia kontroli jakości: czerwone (błędy) i pomarańczowe (luki) znaczniki.
  const markSource = new VectorSource()
  const markStyles = (error: boolean) => [
    new Style({
      stroke: new Stroke({ color: error ? '#dc2626' : '#f59e0b', width: 2.5 }),
      fill: new Fill({ color: error ? 'rgba(220, 38, 38, 0.25)' : 'rgba(245, 158, 11, 0.35)' }),
      image: new Circle({ radius: 6, fill: new Fill({ color: error ? '#dc2626' : '#f59e0b' }), stroke: new Stroke({ color: '#fff', width: 2 }) }),
    }),
  ]
  const markStyle = { true: markStyles(true), false: markStyles(false) }
  map.addLayer(
    new VectorLayer({
      source: markSource,
      zIndex: 24,
      style: (f) => markStyle[f.get('error') ? 'true' : 'false'],
    }),
  )
  /** Trwające rysowanie (pomiar, zaznaczanie obszarem, nowy obiekt) i jego szkic. */
  let drawing: { tool: Draw; sketch: Feature | null } | null = null
  const track = (tool: Draw) => {
    const d: { tool: Draw; sketch: Feature | null } = { tool, sketch: null }
    drawing = d
    tool.on('drawstart', (e) => (d.sketch = e.feature))
    tool.on(['drawend', 'drawabort'], () => (d.sketch = null))
  }
  let removeVertex = false
  let viewPadding: [number, number, number, number] = [0, 0, 0, 0]
  let shapeTool: Draw | null = null
  // Edycja geometrii: obiekt na osobnej warstwie z wierzchołkami, przyciąganie do punktów i GML.
  const editSource = new VectorSource()
  const editLayer = new VectorLayer({
    source: editSource,
    zIndex: 43,
    style: [
      new Style({
        stroke: new Stroke({ color: '#a855f7', width: 3 }),
        fill: new Fill({ color: 'rgba(168, 85, 247, 0.12)' }),
        image: new Circle({ radius: 6, fill: new Fill({ color: '#a855f7' }), stroke: new Stroke({ color: '#fff', width: 2 }) }),
      }),
      new Style({
        image: new Circle({ radius: 4, fill: new Fill({ color: '#fff' }), stroke: new Stroke({ color: '#a855f7', width: 2 }) }),
        geometry: (f) => {
          const g = f.getGeometry() as SimpleGeometry | undefined
          if (!g || typeof g.getFlatCoordinates !== 'function') return undefined
          const flat = g.getFlatCoordinates()
          const st = g.getStride()
          const pts: number[][] = []
          for (let i = 0; i + 1 < flat.length; i += st) pts.push([flat[i], flat[i + 1]])
          return new MultiPoint(pts)
        },
      }),
    ],
  })
  map.addLayer(editLayer)
  const snapSource = new VectorSource()
  let editTools: Interaction[] = []
  const dropEditTools = () => {
    for (const t of editTools) map.removeInteraction(t)
    editTools = []
    editSource.clear()
    snapSource.clear()
  }
  /** Przyciąganie: punkty projektu i obiekty GML w widoku (z zapasem). */
  const fillSnap = () => {
    snapSource.clear()
    const ext = buffer(map.getView().calculateExtent(map.getSize()), 50)
    const fs: Feature[] = pointSource.getFeatures().map((f) => new Feature(f.getGeometry()?.clone()))
    for (const g of gmlLayers.geometriesIn(ext, 5000)) fs.push(new Feature(g))
    snapSource.addFeatures(fs)
  }
  const geojson = new GeoJSON()
  // Pomiary odległości i powierzchni (żółte z opisem).
  const measureSource = new VectorSource()
  const measureLayer = new VectorLayer({ source: measureSource, zIndex: 42 })
  map.addLayer(measureLayer)
  let measureTool: Draw | null = null
  let identifyCtrl: AbortController | null = null
  const highlight = (features: Feature[]) => {
    highlightSource.addFeatures(
      features.flatMap((f) => {
        const g = f.getGeometry()
        return g ? [new Feature(g.clone())] : []
      }),
    )
  }
  sketchLayer.setZIndex(30)
  pointLayer.setZIndex(31)
  // Panel obok mapy zmienia jej rozmiar (tryby widoku, tabela, lista obliczeń).
  const resize = new ResizeObserver(() => map.updateSize())
  resize.observe(target)

  return {
    setCrs(code) {
      const old = map.getView()
      const from = old.getProjection()
      if (from.getCode() === code) return
      const area = getProjection(code)?.getExtent()
      const center = transform(old.getCenter()!, from, code)
      map.setView(
        new View({
          projection: code,
          center: center.every(Number.isFinite) ? center : [0, 0],
          resolution: old.getResolution(),
          padding: viewPadding,
        }),
      )
      // Widok spoza obszaru układu (np. z Polski na układ brytyjski): pokazujemy obszar, dla którego układ jest.
      if (area && !isPolish(code) && !containsCoordinate(area, center)) map.getView().fit(area)
      applyBasemap().catch((e: Error) => {
        if (wantedBase) cb.onLayerStatus(wantedBase.id, { state: 'error', text: e.message })
      })
      applyOverlays()
    },
    async setBasemap(service) {
      wantedBase = service
      await applyBasemap()
    },
    setOverlays(list) {
      overlaySpecs = list.map((o) => ({ ...o }))
      applyOverlays()
    },
    setPointsVisible(visible) {
      pointLayer.setVisible(visible)
      sketchLayer.setVisible(visible)
    },
    setStack(items) {
      stack = items
      for (const [id, slot] of overlays) slot.layer?.setZIndex(zOf(`s:${id}`))
      for (const [id, r] of rasterLayers) r.layer.setZIndex(zOf(`r:${id}`))
      const top = stack.length === 0 || stack[stack.length - 1].ref === 'p'
      pointLayer.setZIndex(top ? 31 : zOf('p'))
      // Warstwy z plików rysuje jeden moduł GPU: sąsiednie razem, rozdzielone inną warstwą osobno.
      const runs: GmlRun[] = []
      let open: GmlRun | null = null
      stack.forEach((s, i) => {
        if (!s.ref.startsWith('g:')) {
          open = null
          return
        }
        if (!s.on) return
        const id = s.ref.slice(2)
        if (open && open.opacity === 1 && s.opacity === 1) open.ids.push(id)
        else runs.push((open = { ids: [id], z: zAt(i), opacity: s.opacity }))
      })
      gmlLayers.arrange(runs)
    },
    setPoints(points) {
      // Zmiana jednego punktu nie odbudowuje 20 tys. obiektów mapy: istniejące zostają,
      // przesuwane są tylko te o nowych współrzędnych, a usuwane i dodawane te, których ubyło lub przybyło.
      const ids = new Set(points.map((p) => p.id))
      const gone = pointSource.getFeatures().filter((f) => !ids.has(f.getId() as string))
      const fresh = (p: MapPoint) => {
        const f = new Feature(new Point(toOl(p)))
        f.setId(p.id)
        f.set('pid', p.id, true)
        f.set('selected', selectedPoints.has(p.id), true)
        return f
      }
      if (gone.length > 1000) {
        // Wymiana dużej części listy (np. inny projekt): szybciej zbudować źródło od nowa.
        pointSource.clear(true)
        pointSource.addFeatures(points.map(fresh))
        return
      }
      if (gone.length) pointSource.removeFeatures(gone)
      const added: Feature[] = []
      for (const p of points) {
        const f = pointSource.getFeatureById(p.id) as Feature<Point> | null
        if (!f) added.push(fresh(p))
        else {
          const g = f.getGeometry()!
          const [e, n] = g.getCoordinates()
          if (e !== p.y || n !== p.x) g.setCoordinates(toOl(p))
        }
      }
      if (added.length) pointSource.addFeatures(added)
    },
    setSelection(ids) {
      for (const id of selectedPoints) if (!ids.has(id)) pointSource.getFeatureById(id)?.set('selected', false)
      for (const id of ids) if (!selectedPoints.has(id)) pointSource.getFeatureById(id)?.set('selected', true)
      selectedPoints = new Set(ids)
    },
    setSketch({ paths, closed, results }) {
      sketchSource.clear(true)
      paths.forEach((path, i) => {
        const coords = path.map(toOl)
        if (closed && i === 0 && coords.length >= 3) {
          sketchSource.addFeature(new Feature(new Polygon([[...coords, coords[0]]])))
        } else if (coords.length >= 2) {
          sketchSource.addFeature(new Feature(new LineString(coords)))
        }
      })
      for (const r of results ?? []) {
        const f = new Feature(new Point(toOl(r)))
        f.set('label', r.label ?? '', true)
        sketchSource.addFeature(f)
      }
    },
    zoomTo(points) {
      if (points.length === 0) return
      const view = map.getView()
      const maxZoom = view.getZoomForResolution(0.25)
      view.fit(boundingExtent(points.map(toOl)), {
        padding: [60, 60, 60, 60],
        maxZoom,
        duration: 300,
      })
    },
    setGmlLayer: (id, data, visible, hidden) => gmlLayers.set(id, data, visible, hidden),
    setGmlVisibility: (id, visible, hidden) => gmlLayers.setVisibility(id, visible, hidden),
    setGmlLabel: (id, i, label) => gmlLayers.setLabel(id, i, label),
    keepGmlLayers: (ids) => gmlLayers.keep(ids),
    setGmlSelection: (keys) => gmlLayers.setSelection(keys),
    gmlExtent: (keys) => (keys.length ? gmlLayers.extent(keys) : null),
    zoomToGml(target) {
      const ext = gmlLayers.extent(target)
      if (!ext) return
      const view = map.getView()
      view.fit(ext, { padding: [60, 60, 60, 60], maxZoom: view.getZoomForResolution(0.1), duration: 300 })
    },
    fitExtent(extent, crs) {
      const view = map.getView()
      const ext = crs === crsNow() ? extent : transformExtent(extent, crs, crsNow())
      if (!ext.every(Number.isFinite)) return
      view.fit(ext, { padding: [40, 40, 40, 40], maxZoom: view.getZoomForResolution(0.25), duration: 300 })
    },
    setRasters(list) {
      const ids = new Set(list.map((r) => r.id))
      for (const [id, r] of rasterLayers) {
        if (!ids.has(id)) {
          map.removeLayer(r.layer)
          rasterLayers.delete(id)
        }
      }
      list.forEach((r) => {
        let have = rasterLayers.get(r.id)
        if (have && (have.canvas !== r.canvas || have.crs !== r.crs)) {
          map.removeLayer(have.layer)
          have = undefined
        }
        if (!have) {
          // Obraz w układzie rastra; OpenLayers przelicza go do układu mapy.
          const source = new ImageSource({
            projection: r.crs,
            loader: () => ({ image: r.canvas, extent: r.extent }),
          })
          have = { layer: new ImageLayer({ source }), canvas: r.canvas, crs: r.crs }
          rasterLayers.set(r.id, have)
          map.addLayer(have.layer)
        }
        have.layer.setZIndex(zOf(`r:${r.id}`))
        have.layer.setVisible(r.visible)
        have.layer.setOpacity(r.opacity)
      })
    },
    refreshSize(timeout = 4000) {
      return new Promise<void>((resolve) => {
        const t = setTimeout(resolve, timeout)
        map.once('rendercomplete', () => {
          clearTimeout(t)
          resolve()
        })
        map.updateSize()
        map.render()
      })
    },
    setPadding(padding) {
      viewPadding = padding
      map.getView().padding = padding
    },
    ensureVisible(p) {
      const c = toOl(p)
      const px = map.getPixelFromCoordinate(c)
      const size = map.getSize()
      if (!px || !size) return
      const [t, r, b, l] = viewPadding
      const m = 24
      if (px[0] >= l + m && px[0] <= size[0] - r - m && px[1] >= t + m && px[1] <= size[1] - b - m) return
      map.getView().animate({ center: c, duration: 250 })
    },
    finishDrawing() {
      const g = drawing?.sketch?.getGeometry()
      if (!drawing || !g) return false
      // Szkic ma dodatkowy wierzchołek pod kursorem, a pierścień także powtórzony pierwszy.
      const n = g instanceof Polygon ? g.getCoordinates()[0].length - 2 : g instanceof LineString ? g.getCoordinates().length - 1 : 9
      if (n < (g instanceof Polygon ? 3 : 2)) return false
      drawing.tool.finishDrawing()
      return true
    },
    undoVertex() {
      drawing?.tool.removeLastPoint()
    },
    setVertexRemoval(on) {
      removeVertex = on
    },
    viewState() {
      const v = map.getView()
      return { center: v.getCenter() ?? [0, 0], resolution: v.getResolution() ?? 1, crs: crsNow() }
    },
    setViewState(center, resolution, crs) {
      const v = map.getView()
      // Trwające przybliżanie (np. do świeżo wczytanej warstwy) zmieniłoby ustawiony widok.
      v.cancelAnimations()
      const c = crs === crsNow() ? center : transform(center, crs, crsNow())
      if (!c.every(Number.isFinite) || !(resolution > 0)) return
      v.setCenter(c)
      v.setResolution(resolution)
    },
    setGeometryEdit(text, onChange) {
      dropEditTools()
      if (!text) return
      const f = new Feature(geojson.readGeometry(text) ?? undefined)
      editSource.addFeature(f)
      fillSnap()
      const modify = new Modify({
        source: editSource,
        pixelTolerance: 10,
        deleteCondition: (e) => singleClick(e) && (removeVertex || altKeyOnly(e)),
        insertVertexCondition: () => !removeVertex,
      })
      modify.on('modifyend', () => {
        const g = f.getGeometry()
        if (g) onChange(geojson.writeGeometry(g, { decimals: 4 }))
      })
      const snap = new Snap({ source: snapSource, pixelTolerance: 10 })
      editTools = [modify, snap]
      editTools.forEach((t) => map.addInteraction(t))
    },
    setDrawTool(kind, onDone) {
      dropEditTools()
      if (!kind) return
      fillSnap()
      const draw = new Draw({ source: editSource, type: kind })
      track(draw)
      draw.on('drawend', (e) => {
        const g = e.feature.getGeometry()
        if (g) onDone(geojson.writeGeometry(g, { decimals: 4 }))
        setTimeout(() => editSource.clear())
      })
      const snap = new Snap({ source: snapSource, pixelTolerance: 10 })
      editTools = [draw, snap]
      editTools.forEach((t) => map.addInteraction(t))
    },
    setMeasureTool(kind, label) {
      if (measureTool) map.removeInteraction(measureTool)
      measureTool = null
      measureSource.clear()
      if (!kind) return
      const coordsOf = (g: Geometry): number[][] =>
        g.getType() === 'Polygon' ? (g as Polygon).getCoordinates()[0].slice(0, -1) : (g as LineString).getCoordinates()
      const text = (f: Feature) => {
        const g = f.getGeometry()
        if (!g) return ''
        const c = coordsOf(g)
        return c.length > 1 ? label(c, crsNow()) : ''
      }
      const styleOf = (f: Feature, sketch: boolean) => {
        const g = f.getGeometry()
        const t = text(f)
        const at = g?.getType() === 'Polygon' ? (g as Polygon).getInteriorPoint() : g?.getType() === 'LineString' ? new Point((g as LineString).getLastCoordinate()) : null
        return [
          new Style({
            stroke: new Stroke({ color: '#111', width: 5 }),
          }),
          new Style({
            stroke: new Stroke({ color: '#facc15', width: 2.5, lineDash: sketch ? [6, 6] : undefined }),
            fill: new Fill({ color: 'rgba(250, 204, 21, 0.15)' }),
            image: new Circle({ radius: 4, fill: new Fill({ color: '#facc15' }) }),
          }),
          ...(at && t
            ? [
                new Style({
                  geometry: at,
                  text: new Text({
                    text: t,
                    font: 'bold 13px sans-serif',
                    offsetY: -16,
                    fill: new Fill({ color: '#111' }),
                    backgroundFill: new Fill({ color: 'rgba(255, 255, 255, 0.92)' }),
                    padding: [3, 5, 3, 5],
                    overflow: true,
                  }),
                }),
              ]
            : []),
        ]
      }
      measureLayer.setStyle((f) => styleOf(f as Feature, false))
      const draw = new Draw({
        source: measureSource,
        type: kind === 'area' ? 'Polygon' : 'LineString',
        style: (f) => (f.getGeometry()?.getType() === 'Point' ? new Style({ image: new Circle({ radius: 4, fill: new Fill({ color: '#facc15' }) }) }) : styleOf(f as Feature, true)),
      })
      // Nowy pomiar zastępuje poprzedni, z Shift dokłada.
      draw.on('drawstart', (e) => {
        const ev = (e as unknown as { originalEvent?: MouseEvent }).originalEvent
        if (!ev?.shiftKey) measureSource.clear()
      })
      map.addInteraction(draw)
      measureTool = draw
      track(draw)
    },
    viewExtent() {
      return { extent: map.getView().calculateExtent(map.getSize()), crs: crsNow() }
    },
    setPinTool(onPick) {
      if (pinTool) map.removeInteraction(pinTool)
      pinTool = null
      pinSource.clear()
      const el = map.getTargetElement()
      if (el) el.style.cursor = onPick ? 'crosshair' : ''
      if (!onPick) return
      let p0: number[] | null = null
      let line: Feature<LineString> | null = null
      pinTool = new PointerInteraction({
        handleDownEvent(e) {
          p0 = e.coordinate
          line = new Feature(new LineString([p0, p0]))
          pinSource.clear()
          pinSource.addFeatures([new Feature(new Point(p0)), line])
          return true
        },
        handleDragEvent(e) {
          if (p0) line?.getGeometry()?.setCoordinates([p0, e.coordinate])
        },
        handleUpEvent(e) {
          if (!p0) return false
          const view = map.getView()
          onPick({
            p0,
            p1: e.coordinate,
            extent: view.calculateExtent(map.getSize()),
            resolution: view.getResolution() ?? 1,
            crs: crsNow(),
          })
          p0 = null
          setTimeout(() => pinSource.clear(), 800)
          return false
        },
      })
      map.addInteraction(pinTool)
    },
    setRectTool(onDone) {
      if (rectTool) map.removeInteraction(rectTool)
      rectTool = null
      const el = map.getTargetElement()
      if (el) el.style.cursor = onDone ? 'crosshair' : ''
      if (!onDone) return
      let p0: number[] | null = null
      let box: Feature<Polygon> | null = null
      const ring = (a: number[], b: number[]) => [[a, [b[0], a[1]], b, [a[0], b[1]], a]]
      rectTool = new PointerInteraction({
        handleDownEvent(e) {
          p0 = e.coordinate
          box = new Feature(new Polygon(ring(p0, p0)))
          areaSource.clear()
          areaSource.addFeature(box)
          return true
        },
        handleDragEvent(e) {
          if (p0) box?.getGeometry()?.setCoordinates(ring(p0, e.coordinate))
        },
        handleUpEvent(e) {
          if (!p0) return false
          const ext = boundingExtent([p0, e.coordinate])
          p0 = null
          // Kliknięcie bez przeciągnięcia nie jest obszarem.
          if (ext[2] - ext[0] > 0 && ext[3] - ext[1] > 0) onDone(ext, crsNow())
          else areaSource.clear()
          return false
        },
      })
      map.addInteraction(rectTool)
    },
    showMarks(marks, crs) {
      markSource.clear(true)
      const tr = (c: number[]) => (crs === crsNow() ? c : transform(c, crs, crsNow()))
      markSource.addFeatures(
        marks.flatMap((m) => {
          const out: Feature[] = [new Feature({ geometry: new Point(tr(m.at)), error: m.error })]
          if (m.ring) out.push(new Feature({ geometry: new Polygon([[...m.ring, m.ring[0]].map(tr)]), error: m.error }))
          return out
        }),
      )
    },
    overlayRows(id) {
      const fs = overlayFeatures(id)
      if (!fs) return null
      return fs.map((f) => ({ id: getUid(f), props: propsOf(f), geom: f.getGeometry()?.getType() ?? '' }))
    },
    setOverlaySelection(id, ids) {
      overlaySel.set(id, new Set(ids))
      redrawOverlaySel()
    },
    pickOverlay(p, touch) {
      const pixel = map.getPixelFromCoordinate(toOl(p))
      for (const spec of [...overlaySpecs].reverse()) {
        const layer = overlays.get(spec.service.id)?.layer
        if (!spec.visible || !layer?.get('vector')) continue
        const [f] = map.getFeaturesAtPixel(pixel, { layerFilter: (l) => l === layer, hitTolerance: touch ? 10 : 5 })
        if (f) return { layer: spec.service.id, id: getUid(f) }
      }
      return null
    },
    zoomToOverlay(id, ids) {
      const want = new Set(ids)
      let ext: number[] | null = null
      for (const f of overlayFeatures(id) ?? []) {
        const e = want.has(getUid(f)) ? f.getGeometry()?.getExtent() : undefined
        if (!e) continue
        ext = ext ? [Math.min(ext[0], e[0]), Math.min(ext[1], e[1]), Math.max(ext[2], e[2]), Math.max(ext[3], e[3])] : [...e]
      }
      if (!ext) return
      const pad = Math.max(ext[2] - ext[0], ext[3] - ext[1], 20) * 0.15
      map.getView().fit(buffer(ext, pad), { duration: 250, maxZoom: 22 })
    },
    overlayExport(id, ids) {
      const want = ids ? new Set(ids) : null
      const fs = (overlayFeatures(id) ?? []).filter((f) => !want || want.has(getUid(f)))
      const out = fs.map((f) => {
        const c = new Feature(f.getGeometry()?.clone())
        c.setProperties(propsOf(f))
        return c
      })
      const geojson = new GeoJSON().writeFeatures(out, { dataProjection: 'EPSG:4326', featureProjection: crsNow(), decimals: 8 })
      const wkt = new WKT()
      const rows = fs.map((f) => {
        const g = f.getGeometry()
        return { props: propsOf(f), wkt: g ? wkt.writeGeometry(g, { decimals: 3 }) : '' }
      })
      return { geojson, rows }
    },
    setShapeTool(kind, onDone) {
      if (shapeTool) map.removeInteraction(shapeTool)
      shapeTool = null
      if (!kind) return
      const draw = new Draw({
        source: areaSource,
        type: kind === 'polygon' ? 'Polygon' : 'Circle',
        geometryFunction: kind === 'box' ? createBox() : undefined,
        style: new Style({
          stroke: new Stroke({ color: '#f97316', width: 2, lineDash: [8, 6] }),
          fill: new Fill({ color: 'rgba(249, 115, 22, 0.08)' }),
          image: new Circle({ radius: 5, fill: new Fill({ color: '#f97316' }) }),
        }),
      })
      let additive = false
      draw.on('drawstart', (e) => {
        areaSource.clear()
        const ev = (e as unknown as { originalEvent?: MouseEvent }).originalEvent
        additive = !!ev && (ev.shiftKey || ev.ctrlKey || ev.metaKey)
      })
      draw.on('drawend', (e) => {
        const g = e.feature.getGeometry() as Geometry
        const shape = g.getType() === 'Circle' ? fromCircle(g as Circle_, 96) : (g as Polygon)
        e.feature.setGeometry(shape)
        // Obszar zostaje na mapie do następnego zaznaczenia.
        setTimeout(() => {
          areaSource.clear()
          areaSource.addFeature(new Feature(shape))
        })
        const test = (x: Geometry) => touches(shape, x)
        const hits: Record<string, string[]> = {}
        for (const spec of overlaySpecs) {
          if (!spec.visible) continue
          const fs = overlayFeatures(spec.service.id)
          if (!fs) continue
          hits[spec.service.id] = fs.filter((f) => {
            const fg = f.getGeometry()
            return !!fg && test(fg)
          }).map((f) => getUid(f))
        }
        const gml = gmlLayers.keysIn(shape.getExtent(), test)
        onDone({ overlays: hits, gml }, additive)
      })
      map.addInteraction(draw)
      shapeTool = draw
      track(draw)
    },
    showSearch(wkt) {
      searchSource.clear()
      if (!wkt) return
      try {
        const f = new WKT().readFeature(wkt.replace(/^SRID=\d+;/, ''), { dataProjection: 'EPSG:2180', featureProjection: crsNow() })
        if (f) searchSource.addFeature(f)
      } catch {
        /* nieczytelny WKT: bez wyróżnienia */
      }
    },
    showArea(extent, crs) {
      if (rectTool) return
      areaSource.clear()
      if (!extent) return
      const ext = crs === crsNow() ? extent : transformExtent(extent, crs, crsNow())
      const [a, b, c, d] = ext
      areaSource.addFeature(new Feature(new Polygon([[[a, b], [c, b], [c, d], [a, d], [a, b]]])))
    },
    identify(p, onItem) {
      identifyCtrl?.abort()
      highlightSource.clear()
      const ctrl = new AbortController()
      identifyCtrl = ctrl
      const signal = ctrl.signal
      const coord = toOl(p)
      const pixel = map.getPixelFromCoordinate(coord)
      const res = map.getView().getResolution() ?? 1
      const crs = crsNow()
      let n = 0
      for (const spec of [...overlaySpecs].reverse()) {
        const slot = overlays.get(spec.service.id)
        const layer = slot?.layer
        if (!spec.visible || !layer) continue
        const vector = !!layer.get('vector')
        const wms = layer instanceof ImageLayer && layer.getSource() instanceof ImageWMS
        if (!vector && !wms) continue
        n++
        const base = { id: spec.service.id, label: spec.service.label, features: [] }
        onItem({ ...base, state: 'loading' })
        const done = (r: Omit<IdentifyItem, 'id' | 'label'>, raw: Feature[] = []) => {
          if (signal.aborted) return
          highlight(raw)
          onItem({ ...base, ...r })
        }
        const fail = (e: Error) => !signal.aborted && onItem({ ...base, state: 'error', error: e.message })
        // Identyfikacja i zapytania o obiekty ładowane przy pierwszym kliknięciu.
        const info = import('./identify')
        if (vector) {
          const hits = map.getFeaturesAtPixel(pixel, { layerFilter: (l) => l === layer, hitTolerance: 5 }) as Feature[]
          const loaded = res <= VECTOR_MAX_RES && layer.getVisible()
          if (hits.length || loaded) {
            info.then(
              ({ toInfo }) =>
                done({ state: hits.length ? 'done' : 'empty', features: toInfo(hits), source: 'z mapy' }, hits),
              fail,
            )
          } else {
            // Przy małej skali obiekty nie są wczytane: pytamy serwer o mały obszar wokół kliknięcia.
            Promise.all([info, import('./vectorlayers')])
              .then(async ([{ toInfo }, { queryAt }]) => {
                const f = await queryAt(layer, buffer([...coord, ...coord], 5 * res), signal)
                done({ state: f.length ? 'done' : 'empty', features: toInfo(f), source: 'GetFeature' }, f)
              })
              .catch(fail)
          }
        } else {
          info
            .then(({ featureInfo }) =>
              featureInfo(spec.service, layer as ImageLayer<ImageWMS>, coord, res, crs, signal),
            )
            .then(({ raw, ...r }) => done(r, raw), fail)
        }
      }
      return n
    },
    clearIdentify() {
      identifyCtrl?.abort()
      identifyCtrl = null
      highlightSource.clear()
    },
    destroy() {
      identifyCtrl?.abort()
      for (const slot of overlays.values()) slot.detach?.()
      resize.disconnect()
      map.setTarget(undefined)
    },
  }
}
