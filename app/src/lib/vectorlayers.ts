// Warstwy wektorowe z usług WFS i OGC API Features. Obiekty są pobierane tylko dla bieżącego zasięgu
// mapy, stronami, a po przesunięciu widoku zastępowane nowymi (pamięć nie rośnie). Gdy przeglądarka
// ma WebGL, warstwa jest rysowana przez GPU, co pozwala pokazać dziesiątki tysięcy obiektów płynnie.
import { LOCALE, T } from './i18n'
import Feature from 'ol/Feature'
import MVT from 'ol/format/MVT'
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
import { matches, type Condition, type WmsService } from './services'
import type { LayerStatus, StatusFn } from './maplayers'
import { countText, NORTH_FIRST, VECTOR_MAX_RES } from './vectorshared'
import { request } from './net.svelte'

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
  /** Serwer podał północ przed wschodem (współrzędne są już zamienione). */
  swapped?: boolean
  next?: () => Promise<Page>
}

/** Zapytanie o obiekty w zasięgu (w układzie mapy), z rozmiarem strony. */
export type Query = (extent: Extent, size: number, signal: AbortSignal) => Promise<Page>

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
function fixAxes(features: Feature[], asked: Extent): boolean {
  const ext = featuresExtent(features)
  if (!ext || intersects(ext, asked)) return false
  if (!intersects([ext[1], ext[0], ext[3], ext[2]], asked)) return false
  for (const f of features) f.getGeometry()?.applyTransform(swapXY)
  return true
}

async function fetchText(url: string, signal: AbortSignal, service: string, headers?: Record<string, string>): Promise<string> {
  const res = await request(url, { kind: 'features', service, signal, headers })
  if (!res.ok) throw new Error(T('Serwer odpowiedział błędem HTTP {0}.', res.status))
  return res.text
}

/** Zapytanie trzeba powtórzyć od początku (np. serwer wymaga sortowania przy stronicowaniu). */
export class RetryError extends Error {}

/** Atrybut do SORTBY: najlepiej identyfikator, inaczej pierwszy atrybut nie będący geometrią. */
function sortKey(features: Feature[]): string | null {
  const keys = Object.keys(features[0]?.getProperties() ?? {}).filter((k) => k !== features[0].getGeometryName())
  return keys.find((k) => /^(id|gid|fid|objectid|ogc_fid|inspire_?id)$/i.test(k)) ?? keys[0] ?? null
}

const xmlText = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * Filtr WFS: BBOX i warunki na atrybuty połączone przez `And` (FES 2.0 dla WFS 2.0, Filter 1.1 dla
 * starszych). BBOX bez nazwy pola geometrii: serwer bierze domyślną geometrię typu.
 */
export function wfsFilter(where: Condition[], bbox: number[], crs: string, v2: boolean): string {
  const ns = v2 ? 'fes' : 'ogc'
  const prop = v2 ? 'ValueReference' : 'PropertyName'
  const gml = v2 ? 'http://www.opengis.net/gml/3.2' : 'http://www.opengis.net/gml'
  const xmlns = v2 ? 'http://www.opengis.net/fes/2.0' : 'http://www.opengis.net/ogc'
  const ops: Record<Condition['op'], string> = {
    '=': 'PropertyIsEqualTo',
    '!=': 'PropertyIsNotEqualTo',
    '<': 'PropertyIsLessThan',
    '>': 'PropertyIsGreaterThan',
    '~': 'PropertyIsLike',
  }
  const cond = (c: Condition) => {
    const el = ops[c.op]
    const pr = `<${ns}:${prop}>${xmlText(c.field)}</${ns}:${prop}>`
    if (c.op === '~') {
      const pat = c.value.includes('*') ? c.value : `*${c.value}*`
      const esc = v2 ? 'escapeChar' : 'escape'
      return `<${ns}:${el} wildCard="*" singleChar="?" ${esc}="!" matchCase="false">${pr}<${ns}:Literal>${xmlText(pat)}</${ns}:Literal></${ns}:${el}>`
    }
    return `<${ns}:${el}${c.op === '=' || c.op === '!=' ? ' matchCase="true"' : ''}>${pr}<${ns}:Literal>${xmlText(c.value)}</${ns}:Literal></${ns}:${el}>`
  }
  const box =
    `<${ns}:BBOX><gml:Envelope srsName="${crs}"><gml:lowerCorner>${bbox[0]} ${bbox[1]}</gml:lowerCorner>` +
    `<gml:upperCorner>${bbox[2]} ${bbox[3]}</gml:upperCorner></gml:Envelope></${ns}:BBOX>`
  return `<${ns}:Filter xmlns:${ns}="${xmlns}" xmlns:gml="${gml}"><${ns}:And>${box}${where.map(cond).join('')}</${ns}:And></${ns}:Filter>`
}

/** Obiekty spełniające wszystkie warunki (na wypadek serwera, który filtr pominął). */
function keep(features: Feature[], where: Condition[] | undefined): Feature[] {
  if (!where?.length) return features
  return features.filter((f) => {
    const p = f.getProperties()
    return where.every((c) => matches(p, c))
  })
}

/** Zapytanie WFS GetFeature: BBOX w układzie usługi, stronicowanie przez STARTINDEX (WFS 2.0 i GeoServer 1.1). */
export function wfsQuery(s: WmsService, crs: string, mapCrs: string, headers?: Record<string, string>): Query {
  const version = s.version ?? '2.0.0'
  const v2 = version.startsWith('2')
  const v100 = version === '1.0.0'
  const axis = s.axis ?? 'auto'
  let swapBbox = axis === 'ne'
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
      [v2 ? 'COUNT' : 'MAXFEATURES']: String(size),
    }
    // Z warunkami: BBOX w filtrze (parametry BBOX i FILTER wykluczają się).
    if (s.where?.length) params.FILTER = wfsFilter(s.where, b, crs, v2)
    else params.BBOX = v100 ? b.join(',') : `${b.join(',')},${crs}`
    if (start > 0) params.STARTINDEX = String(start)
    if (sortBy) params.SORTBY = sortBy
    if (s.outputFormat) params.OUTPUTFORMAT = s.outputFormat
    const text = await fetchText(withParams(s.url, params), signal, s.label, headers)
    if (/ExceptionReport|ServiceException/.test(text.slice(0, 600))) {
      const msg = /<(?:ows:)?ExceptionText>([\s\S]*?)</.exec(text)?.[1] ?? T('Serwer zgłosił błąd zapytania.')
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
    return { features: keep(features, s.where), matched, raw: features.length }
  }
  const page = async (ext: Extent, asked: Extent, start: number, size: number, signal: AbortSignal): Promise<Page> => {
    let features: Feature[]
    let matched: number | undefined
    let raw: number
    try {
      ;({ features, matched, raw } = await get(ext, start, size, signal))
    } catch (e) {
      const key =
        start > 0 && !sortBy && /natural order|primary key|sort/i.test((e as Error).message) && sortKey(lastFirst)
      if (!key) throw e
      sortBy = key
      throw new RetryError(T('Stronicowanie wymaga sortowania (SORTBY={0}).', key))
    }
    if (start === 0) lastFirst = features
    // Część serwerów czyta BBOX w kolejności osi EPSG (północ, wschód): wtedy pusta odpowiedź.
    if (axis === 'auto' && start === 0 && !raw && !v100 && NORTH_FIRST.includes(crs) && !swapBbox) {
      swapBbox = true
      ;({ features, matched, raw } = await get(ext, start, size, signal))
      if (!raw) swapBbox = false
    }
    // Osie ustawione ręcznie: bez zgadywania; „północ, wschód” to zamiana współrzędnych obiektów.
    let swapped = axis === 'ne'
    if (axis === 'auto') swapped = fixAxes(features, asked)
    else if (axis === 'ne') for (const f of features) f.getGeometry()?.applyTransform(swapXY)
    if (crs !== mapCrs) for (const f of features) f.getGeometry()?.transform(crs, mapCrs)
    const more = raw >= size && (matched === undefined || start + raw < matched)
    return {
      features,
      matched,
      swapped,
      next: more ? () => page(ext, asked, start + raw, size, signal) : undefined,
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
    const json = JSON.parse(await fetchText(url, signal, s.label))
    const read = format.readFeatures(json, { dataProjection: 'EPSG:4326', featureProjection: mapCrs }) as Feature[]
    const features = keep(read, s.where)
    let next = (json.links ?? []).find((l: { rel: string; href: string }) => l.rel === 'next')?.href as
      string | undefined
    // Serwer podaje odnośnik z innym hostem (np. GUGiK: `ogcapitest`): ta sama ścieżka na hoście zapytania.
    if (next) {
      const n = new URL(next, url)
      const u = new URL(url)
      if (n.host !== u.host && n.pathname === u.pathname) n.host = u.host
      next = n.toString()
    }
    return {
      features,
      matched: typeof json.numberMatched === 'number' ? json.numberMatched : undefined,
      next: next && read.length ? () => page(next, signal) : undefined,
    }
  }
  // Równość przez parametry kolekcji (OGC API Features, część 1); pozostałe warunki po pobraniu.
  // Serwer, który parametrów nie zna (błąd 400), dostaje zapytanie bez nich: filtr po pobraniu.
  let eq = Object.fromEntries((s.where ?? []).filter((c) => c.op === '=').map((c) => [c.field, c.value]))
  const run = async (extent: Extent, size: number, signal: AbortSignal): Promise<Page> => {
    const bb = transformExtent(extent, mapCrs, 'EPSG:4326')
    const url = withParams(`${s.url}/collections/${encodeURIComponent(s.layers)}/items`, {
      f: 'json',
      limit: String(size),
      bbox: bb.map((v) => v.toFixed(7)).join(','),
      ...eq,
    })
    try {
      return await page(url, signal)
    } catch (e) {
      if (!Object.keys(eq).length || !/HTTP 400/.test((e as Error).message)) throw e
      eq = {}
      return run(extent, size, signal)
    }
  }
  return run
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
    private maxRes: number,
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
    if (res > this.maxRes) {
      this.abort()
      this.source.clear(true)
      this.done = null
      this.report({ state: 'zoom', text: T('Obiekty są pobierane dopiero po przybliżeniu (ok. 1:150 000).') })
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
        if (!page.next || (page.features.length && !fresh) || all.length >= this.max) break
        this.report({ state: 'loading', count: all.length, matched: page.matched })
        page = await page.next()
      }
      if (ctrl.signal.aborted) return
      const truncated = all.length >= this.max && (page.next !== undefined || (page.matched ?? 0) > all.length)
      this.done = truncated ? null : extent
      if (truncated) {
        const of = page.matched ? ` z ${page.matched.toLocaleString(LOCALE)}` : ''
        this.report({
          state: 'limit',
          count: all.length,
          matched: page.matched,
          text: T('Pokazano {0}{1} w widoku (limit). Przybliż, żeby zobaczyć wszystkie.', countText(all.length), of),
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
export function vectorLayer(s: WmsService, status: StatusFn, query: Query, maxRes = VECTOR_MAX_RES): BaseLayer {
  const source = new VectorSource({ wrapX: false })
  const color = s.color ?? '#e11d48'
  const [r, g, b] = rgb(color)
  const common = { source, maxResolution: maxRes }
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
  const loader = new ViewLoader(layer, source, query, status, hasGpu ? MAX_GPU : MAX_CPU, hasGpu, maxRes)
  layer.set('attach', (map: Map) => loader.attach(map))
  layer.set('query', query)
  layer.set('vector', true)
  return layer
}

// --- Kafle wektorowe (Mapbox Vector Tiles) w siatce Web Mercator ---

/** Połowa obwodu Ziemi w Web Mercatorze (zasięg siatki kafli). */
const WM = 20037508.342789244
/** Najwięcej kafli na jeden widok; przy większej liczbie bierzemy mniej szczegółowy poziom. */
const MAX_TILES = 36

/** Adres kafla z szablonu `{z}/{x}/{y}` (także `{-y}` w układzie TMS). */
export function tileUrl(template: string, z: number, x: number, y: number): string {
  return template
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{-y}', String(2 ** z - 1 - y))
    .replace('{y}', String(y))
}

/** Kafle (z, x, y) pokrywające zasięg w EPSG:3857; poziom tak dobrany, żeby było ich najwyżej `MAX_TILES`. */
export function tilesFor(e: Extent, maxZoom: number, minZoom = 0): { z: number; x: number; y: number }[] {
  const c = [Math.max(e[0], -WM), Math.max(e[1], -WM), Math.min(e[2], WM), Math.min(e[3], WM)]
  if (c[0] >= c[2] || c[1] >= c[3]) return []
  // Około trzech kafli na szerokość widoku (kafel 256 px przy ekranie ok. 800 px).
  let z = Math.min(maxZoom, Math.max(minZoom, Math.round(Math.log2((2 * WM * 3) / (c[2] - c[0])))))
  for (;;) {
    const size = (2 * WM) / 2 ** z
    const x0 = Math.floor((c[0] + WM) / size)
    const x1 = Math.floor((c[2] + WM) / size - 1e-9)
    const y0 = Math.floor((WM - c[3]) / size)
    const y1 = Math.floor((WM - c[1]) / size - 1e-9)
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= MAX_TILES || z <= minZoom) {
      const out: { z: number; x: number; y: number }[] = []
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z, x, y })
      return out
    }
    z--
  }
}

/**
 * Kafle wektorowe: dla widoku pobiera kafle Web Mercatora, odczytuje obiekty (MVT) i przelicza je
 * do układu mapy. OpenLayers nie przelicza warstw kafli wektorowych, stąd zwykła warstwa wektorowa.
 * `s.layers`: nazwy warstw źródłowych po przecinku (puste albo `*` to wszystkie).
 */
export function mvtQuery(s: WmsService, mapCrs: string): Query {
  const names = s.layers
    .split(',')
    .map((n) => n.trim())
    .filter((n) => n && n !== '*')
  const format = new MVT<Feature>({ featureClass: Feature, layers: names.length ? names : undefined })
  const maxZoom = s.maxZoom ?? 14
  return async (extent, _size, signal) => {
    const tiles = tilesFor(transformExtent(extent, mapCrs, 'EPSG:3857'), maxZoom)
    const features: Feature[] = []
    let failed = 0
    let lastError = ''
    // Po 6 kafli naraz (jak przeglądarka na jeden serwer).
    for (let i = 0; i < tiles.length; i += 6) {
      await Promise.all(
        tiles.slice(i, i + 6).map(async ({ z, x, y }) => {
          const res = await request(tileUrl(s.url, z, x, y), { kind: 'tile', service: s.label, signal, binary: true })
          // Brak kafla (poza zasięgiem danych) to nie błąd.
          if (res.status === 404 || res.status === 204 || !res.data?.length) return
          if (!res.ok) {
            failed++
            lastError = `HTTP ${res.status}`
            return
          }
          const size = (2 * WM) / 2 ** z
          const tileExtent = [-WM + x * size, WM - (y + 1) * size, -WM + (x + 1) * size, WM - y * size]
          try {
            const read = format.readFeatures(res.data.slice().buffer, {
              extent: tileExtent,
              featureProjection: 'EPSG:3857',
            })
            for (const f of read) {
              // Identyfikatory powtarzają się w sąsiednich kaflach; bez nich nie znikną fragmenty obiektów.
              f.setId(undefined)
              f.getGeometry()?.transform('EPSG:3857', mapCrs)
              features.push(f)
            }
          } catch (e) {
            failed++
            lastError = T('nieczytelny kafel ({0})', e instanceof Error ? e.message : String(e))
          }
        }),
      )
    }
    if (failed && !features.length) throw new Error(T('Nie udało się wczytać kafli: {0}.', lastError))
    return { features }
  }
}
