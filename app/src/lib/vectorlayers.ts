// Warstwy wektorowe z usług WFS i OGC API Features. Obiekty są pobierane tylko dla bieżącego zasięgu
// mapy, stronami, a po przesunięciu widoku zastępowane nowymi (pamięć nie rośnie). Gdy przeglądarka
// ma WebGL, warstwa jest rysowana przez GPU, co pozwala pokazać dziesiątki tysięcy obiektów płynnie.
import type Feature from 'ol/Feature'
import type Map from 'ol/Map'
import { unByKey } from 'ol/Observable'
import { buffer, containsExtent, intersects, isEmpty, type Extent } from 'ol/extent'
import GeoJSON from 'ol/format/GeoJSON'
import WFS from 'ol/format/WFS'
import type BaseLayer from 'ol/layer/Base'
import VectorLayer from 'ol/layer/Vector'
import WebGLVectorLayer from 'ol/layer/WebGLVector'
import { transformExtent } from 'ol/proj'
import VectorSource from 'ol/source/Vector'
import { Circle, Fill, Stroke, Style } from 'ol/style'
import { withParams } from './ogc'
import type { WmsService } from './services'
import type { LayerStatus, StatusFn } from './maplayers'

/** Obiekty są pobierane dopiero od tej skali (m na piksel, ok. 1:150 000). */
export const VECTOR_MAX_RES = 40
/** Rozmiar strony w zapytaniu WFS i OGC API. */
const PAGE = 1000
/** Najwięcej obiektów w widoku: przez GPU i bez niego. */
export const MAX_GPU = 50_000
export const MAX_CPU = 5_000

/** Czy przeglądarka udostępnia WebGL (rysowanie przez kartę graficzną). */
export const hasGpu = (() => {
  try {
    return !!document.createElement('canvas').getContext('webgl')
  } catch {
    return false
  }
})()

/** Jedna strona odpowiedzi; `next` pobiera kolejną, gdy serwer ma więcej obiektów. */
export interface Page {
  features: Feature[]
  /** Liczba wszystkich obiektów w zasięgu, gdy serwer ją podaje. */
  matched?: number
  next?: () => Promise<Page>
}

/** Zapytanie o obiekty w zasięgu (w układzie mapy), z rozmiarem strony. */
export type Query = (extent: Extent, size: number, signal: AbortSignal) => Promise<Page>

const plural = (n: number) =>
  n === 1 ? 'obiekt' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'obiekty' : 'obiektów'
export const countText = (n: number) => `${n.toLocaleString('pl-PL')} ${plural(n)}`

/** Zamienia kolejność współrzędnych (dla serwerów, które podają północ przed wschodem). */
function swapXY(input: number[], output?: number[], dim = 2): number[] {
  const out = output ?? new Array<number>(input.length)
  for (let i = 0; i < input.length; i += dim) {
    const x = input[i]
    out[i] = input[i + 1]
    out[i + 1] = x
    for (let k = 2; k < dim; k++) out[i + k] = input[i + k]
  }
  return out
}

function featuresExtent(features: Feature[]): Extent | null {
  let ext: Extent | null = null
  for (const f of features) {
    const e = f.getGeometry()?.getExtent()
    if (!e || isEmpty(e)) continue
    ext = ext
      ? [Math.min(ext[0], e[0]), Math.min(ext[1], e[1]), Math.max(ext[2], e[2]), Math.max(ext[3], e[3])]
      : [...e]
  }
  return ext
}

/** Obiekty poza zapytanym zasięgiem, a po zamianie osi w nim: serwer podał północ przed wschodem. */
function fixAxes(features: Feature[], asked: Extent) {
  const ext = featuresExtent(features)
  if (!ext || intersects(ext, asked)) return
  if (!intersects([ext[1], ext[0], ext[3], ext[2]], asked)) return
  for (const f of features) f.getGeometry()?.applyTransform(swapXY)
}

async function fetchText(url: string, signal: AbortSignal): Promise<string> {
  let res: Response
  try {
    res = await fetch(url, { signal })
  } catch (e) {
    if (signal.aborted) throw e
    throw new Error('Brak połączenia z serwerem albo serwer nie zezwala na odczyt z przeglądarki (CORS).')
  }
  if (!res.ok) throw new Error(`Serwer odpowiedział błędem HTTP ${res.status}.`)
  return res.text()
}

/** Zapytanie trzeba powtórzyć od początku (np. serwer wymaga sortowania przy stronicowaniu). */
export class RetryError extends Error {}

/** Atrybut do SORTBY: najlepiej identyfikator, inaczej pierwszy atrybut nie będący geometrią. */
function sortKey(features: Feature[]): string | null {
  const keys = Object.keys(features[0]?.getProperties() ?? {}).filter((k) => k !== features[0].getGeometryName())
  return keys.find((k) => /^(id|gid|fid|objectid|ogc_fid|inspire_?id)$/i.test(k)) ?? keys[0] ?? null
}

/** Układy, w których EPSG podaje najpierw północ. */
export const NORTH_FIRST = ['EPSG:2176', 'EPSG:2177', 'EPSG:2178', 'EPSG:2179', 'EPSG:2180', 'EPSG:4326']

/** Zapytanie WFS GetFeature: BBOX w układzie usługi, stronicowanie przez STARTINDEX (WFS 2.0 i GeoServer 1.1). */
export function wfsQuery(s: WmsService, crs: string, mapCrs: string): Query {
  const version = s.version ?? '2.0.0'
  const v2 = version.startsWith('2')
  const v100 = version === '1.0.0'
  let swapBbox = false
  /** GeoServer bez klucza głównego stronicuje tylko z SORTBY; ustawiane po pierwszej odmowie. */
  let sortBy: string | null = null
  let lastFirst: Feature[] = []
  const get = async (ext: Extent, start: number, size: number, signal: AbortSignal) => {
    const b = swapBbox ? [ext[1], ext[0], ext[3], ext[2]] : ext
    const params: Record<string, string> = {
      SERVICE: 'WFS',
      VERSION: version,
      REQUEST: 'GetFeature',
      [v2 ? 'TYPENAMES' : 'TYPENAME']: s.layers,
      SRSNAME: crs,
      BBOX: v100 ? b.join(',') : `${b.join(',')},${crs}`,
      [v2 ? 'COUNT' : 'MAXFEATURES']: String(size),
    }
    if (start > 0) params.STARTINDEX = String(start)
    if (sortBy) params.SORTBY = sortBy
    if (s.outputFormat) params.OUTPUTFORMAT = s.outputFormat
    const text = await fetchText(withParams(s.url, params), signal)
    if (/ExceptionReport|ServiceException/.test(text.slice(0, 600))) {
      const msg = /<(?:ows:)?ExceptionText>([\s\S]*?)</.exec(text)?.[1] ?? 'Serwer zgłosił błąd zapytania.'
      throw new Error(msg.trim())
    }
    const opts = { dataProjection: crs, featureProjection: crs }
    let features: Feature[]
    let matched: number | undefined
    if (s.outputFormat) {
      const json = JSON.parse(text)
      features = new GeoJSON().readFeatures(json, opts) as Feature[]
      matched = Number(json.numberMatched ?? json.totalFeatures) || undefined
    } else {
      features = new WFS({ version }).readFeatures(text, opts) as Feature[]
      matched = Number(/numberMatched="(\d+)"/.exec(text.slice(0, 2000))?.[1]) || undefined
    }
    return { features, matched }
  }
  const page = async (ext: Extent, asked: Extent, start: number, size: number, signal: AbortSignal): Promise<Page> => {
    let features: Feature[]
    let matched: number | undefined
    try {
      ;({ features, matched } = await get(ext, start, size, signal))
    } catch (e) {
      const key =
        start > 0 && !sortBy && /natural order|primary key|sort/i.test((e as Error).message) && sortKey(lastFirst)
      if (!key) throw e
      sortBy = key
      throw new RetryError(`Stronicowanie wymaga sortowania (SORTBY=${key}).`)
    }
    if (start === 0) lastFirst = features
    // Część serwerów czyta BBOX w kolejności osi EPSG (północ, wschód): wtedy pusta odpowiedź.
    if (start === 0 && !features.length && !v100 && NORTH_FIRST.includes(crs) && !swapBbox) {
      swapBbox = true
      ;({ features, matched } = await get(ext, start, size, signal))
      if (!features.length) swapBbox = false
    }
    fixAxes(features, asked)
    if (crs !== mapCrs) for (const f of features) f.getGeometry()?.transform(crs, mapCrs)
    const more = features.length >= size && (matched === undefined || start + features.length < matched)
    return {
      features,
      matched,
      next: more ? () => page(ext, asked, start + features.length, size, signal) : undefined,
    }
  }
  return (extent, size, signal) => {
    const asked = transformExtent(extent, mapCrs, crs)
    return page(asked, asked, 0, size, signal)
  }
}

/** Zapytanie OGC API Features: `items` z BBOX w WGS 84, kolejne strony z linku `next`. */
export function oapifQuery(s: WmsService, mapCrs: string): Query {
  const format = new GeoJSON()
  const page = async (url: string, signal: AbortSignal): Promise<Page> => {
    const json = JSON.parse(await fetchText(url, signal))
    const features = format.readFeatures(json, { dataProjection: 'EPSG:4326', featureProjection: mapCrs }) as Feature[]
    const next = (json.links ?? []).find((l: { rel: string; href: string }) => l.rel === 'next')?.href as
      string | undefined
    return {
      features,
      matched: typeof json.numberMatched === 'number' ? json.numberMatched : undefined,
      next: next && features.length ? () => page(next, signal) : undefined,
    }
  }
  return (extent, size, signal) => {
    const bb = transformExtent(extent, mapCrs, 'EPSG:4326')
    const url = withParams(`${s.url}/collections/${encodeURIComponent(s.layers)}/items`, {
      f: 'json',
      limit: String(size),
      bbox: bb.map((v) => v.toFixed(7)).join(','),
    })
    return page(url, signal)
  }
}

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/**
 * Wczytuje obiekty dla widoku: po każdym przesunięciu (z opóźnieniem 250 ms) przerywa poprzednie
 * zapytanie, pobiera kolejne strony aż do limitu i zastępuje obiekty w źródle. Zasięg pobrany w całości
 * nie jest pobierany ponownie, dopóki widok mieści się w nim.
 */
class ViewLoader {
  private ctrl: AbortController | null = null
  private done: Extent | null = null
  private timer = 0

  constructor(
    private layer: BaseLayer,
    private source: VectorSource,
    private query: Query,
    private status: StatusFn,
    private max: number,
    private gpu: boolean,
  ) {}

  attach(map: Map): () => void {
    const run = () => this.schedule(map)
    const keys = [map.on('moveend', run), this.layer.on('change:visible', run)]
    run()
    return () => {
      unByKey(keys)
      clearTimeout(this.timer)
      this.abort()
    }
  }

  private schedule(map: Map) {
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => this.load(map), 250)
  }

  private abort() {
    this.ctrl?.abort()
    this.ctrl = null
  }

  private report(s: LayerStatus) {
    this.status({ ...s, gpu: this.gpu })
  }

  private async load(map: Map, retried = false): Promise<void> {
    if (!this.layer.getVisible()) return
    const view = map.getView()
    const size = map.getSize()
    const res = view.getResolution() ?? Infinity
    if (!size) return
    if (res > VECTOR_MAX_RES) {
      this.abort()
      this.source.clear(true)
      this.done = null
      this.report({ state: 'zoom', text: 'Obiekty są pobierane dopiero po przybliżeniu (ok. 1:150 000).' })
      return
    }
    // Zapas 10 % wokół widoku: drobne przesunięcia nie wymagają nowego zapytania.
    const view0 = view.calculateExtent(size)
    if (!retried && this.done && containsExtent(this.done, view0)) return
    const extent = buffer(view0, 0.1 * Math.max(view0[2] - view0[0], view0[3] - view0[1]))
    this.abort()
    const ctrl = new AbortController()
    this.ctrl = ctrl
    this.report({ state: 'loading' })
    try {
      let page = await this.query(extent, PAGE, ctrl.signal)
      const seen = new Set<string | number>()
      const all: Feature[] = []
      for (;;) {
        let fresh = 0
        for (const f of page.features) {
          const id = f.getId()
          if (id !== undefined) {
            if (seen.has(id)) continue
            seen.add(id)
          }
          all.push(f)
          fresh++
        }
        // Pierwsza strona od razu na mapie, kolejne dokładane w miarę wczytywania.
        if (all.length === fresh) {
          this.source.clear(true)
          this.source.addFeatures(all)
        } else this.source.addFeatures(all.slice(all.length - fresh))
        // Serwer, który nie obsługuje stronicowania, zwraca w kółko tę samą stronę.
        if (!page.next || !fresh || all.length >= this.max) break
        this.report({ state: 'loading', count: all.length, matched: page.matched })
        page = await page.next()
      }
      if (ctrl.signal.aborted) return
      const truncated = all.length >= this.max && (page.next !== undefined || (page.matched ?? 0) > all.length)
      this.done = truncated ? null : extent
      if (truncated) {
        const of = page.matched ? ` z ${page.matched.toLocaleString('pl-PL')}` : ''
        this.report({
          state: 'limit',
          count: all.length,
          matched: page.matched,
          text: `Pokazano ${countText(all.length)}${of} w widoku (limit). Przybliż, żeby zobaczyć wszystkie.`,
        })
      } else this.report({ state: 'ok', count: all.length })
    } catch (e) {
      if (ctrl.signal.aborted) return
      // Serwer wymaga innego zapytania (np. z sortowaniem): od nowa, raz.
      if (e instanceof RetryError && !retried) return this.load(map, true)
      this.report({ state: 'error', text: (e as Error).message })
    }
  }
}

/** Obiekty pod kliknięciem pobrane z serwera (gdy w widoku nic nie wczytano, np. przy małej skali). */
export async function queryAt(layer: BaseLayer, extent: Extent, signal: AbortSignal): Promise<Feature[]> {
  const q = layer.get('query') as Query | undefined
  if (!q) return []
  // Serwery często filtrują po prostokącie otaczającym obiektu: zostają tylko te, których geometria
  // naprawdę dotyka obszaru wokół kliknięcia.
  return (await q(extent, 50, signal)).features.filter((f) => f.getGeometry()?.intersectsExtent(extent)).slice(0, 10)
}

/** Warstwa wektorowa: GPU, gdy jest dostępne, w przeciwnym razie zwykłe rysowanie. */
export function vectorLayer(s: WmsService, status: StatusFn, query: Query): BaseLayer {
  const source = new VectorSource({ wrapX: false })
  const color = s.color ?? '#e11d48'
  const [r, g, b] = rgb(color)
  const common = { source, maxResolution: VECTOR_MAX_RES }
  const layer: BaseLayer = hasGpu
    ? new WebGLVectorLayer({
        ...common,
        style: {
          'fill-color': [r, g, b, 0.2],
          'stroke-color': [r, g, b, 1],
          'stroke-width': 2,
          'circle-radius': 5,
          'circle-fill-color': [r, g, b, 1],
          'circle-stroke-color': [17, 17, 17, 1],
          'circle-stroke-width': 1,
        },
      })
    : new VectorLayer({
        ...common,
        style: new Style({
          stroke: new Stroke({ color, width: 2 }),
          fill: new Fill({ color: `rgba(${r},${g},${b},0.2)` }),
          image: new Circle({ radius: 5, fill: new Fill({ color }), stroke: new Stroke({ color: '#111', width: 1 }) }),
        }),
      })
  const loader = new ViewLoader(layer, source, query, status, hasGpu ? MAX_GPU : MAX_CPU, hasGpu)
  layer.set('attach', (map: Map) => loader.attach(map))
  layer.set('query', query)
  layer.set('vector', true)
  return layer
}
