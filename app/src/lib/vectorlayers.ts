// Warstwy wektorowe z usług WFS i OGC API Features. Obiekty są pobierane dla widoku mapy albo dla całej usługi,
// polami, po kilka naraz (`areawalk.ts`), i zostają na mapie: po przesunięciu widoku dochodzi tylko to, czego
// brakuje. Rysuje je karta graficzna, a na życzenie albo z konieczności procesor (`gpu.svelte.ts`).
import { LOCALE, T } from './i18n'
import Feature from 'ol/Feature'
import MVT from 'ol/format/MVT'
import type Map from 'ol/Map'
import { unByKey } from 'ol/Observable'
import { buffer, containsExtent, getCenter, intersects, isEmpty, type Extent } from 'ol/extent'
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
import { cellExtent, cellsOver } from './areacells'
import { AreaWalk, PAGE } from './areawalk'
import { gpuOn, keepLimit } from './gpu.svelte'
import { areaIn, worldIn } from './servicearea'
import { versionOf } from './wfst'

/** Jedna strona odpowiedzi; `next` pobiera kolejną, gdy serwer ma więcej obiektów. */
export interface Page {
  features: Feature[]
  /** Liczba wszystkich obiektów w zasięgu, gdy serwer ją podaje. */
  matched?: number
  /** Serwer podał północ przed wschodem (współrzędne są już zamienione). */
  swapped?: boolean
  /** Serwer uciął odpowiedź (albo tak to wygląda), a kolejnej strony nie będzie. */
  cut?: boolean
  next?: () => Promise<Page>
}

/** Zapytanie o obiekty w zasięgu (w układzie mapy; `null` to cała usługa), z rozmiarem strony. */
export interface Query {
  (extent: Extent | null, size: number, signal: AbortSignal): Promise<Page>
  /** Liczba obiektów w zasięgu albo w całej usłudze (`resultType=hits`), gdy serwer ją podaje. */
  total?: (extent: Extent | null, signal: AbortSignal) => Promise<number | undefined>
  /** Rozmiar strony; 0 wyłącza stronicowanie. */
  page?: number
}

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

async function fetchText(url: string, signal: AbortSignal, s: WmsService): Promise<string> {
  const res = await request(url, { kind: 'features', service: s.label, signal, timeout: s.timeout })
  if (res.status === 401) throw new Error(T('Usługa wymaga logowania: podaj użytkownika i hasło w ustawieniach warstwy.'))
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
export function wfsFilter(where: Condition[], bbox: number[] | null, crs: string, v2: boolean): string {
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
  const box = bbox &&
    `<${ns}:BBOX><gml:Envelope srsName="${crs}"><gml:lowerCorner>${bbox[0]} ${bbox[1]}</gml:lowerCorner>` +
    `<gml:upperCorner>${bbox[2]} ${bbox[3]}</gml:upperCorner></gml:Envelope></${ns}:BBOX>`
  const list = [...(box ? [box] : []), ...where.map(cond)]
  return `<${ns}:Filter xmlns:${ns}="${xmlns}" xmlns:gml="${gml}">${list.length > 1 ? `<${ns}:And>${list.join('')}</${ns}:And>` : list[0]}</${ns}:Filter>`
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
export function wfsQuery(s: WmsService, crs: string, mapCrs: string): Query {
  const version = s.version ?? '2.0.0'
  const v2 = version.startsWith('2')
  const v100 = version === '1.0.0'
  const axis = s.axis ?? 'auto'
  let swapBbox = axis === 'ne'
  /** Kolejność osi potwierdzona odpowiedzią z obiektami: puste miejsce mapy nie jest już powodem do zgadywania. */
  let sure = axis !== 'auto'
  /** Czy serwer podaje północ przed wschodem: ustalone na obiektach z zapytania o znany obszar. */
  let turned: boolean | undefined
  /** GeoServer bez klucza głównego stronicuje tylko z SORTBY; ustawiane po pierwszej odmowie. */
  let sortBy: string | null = null
  let lastFirst: Feature[] = []
  const ask = async (ext: Extent | null, more: Record<string, string>, signal: AbortSignal, swap: boolean) => {
    const b = ext && (swap ? [ext[1], ext[0], ext[3], ext[2]] : ext)
    const params: Record<string, string> = {
      SERVICE: 'WFS',
      VERSION: version,
      REQUEST: 'GetFeature',
      [v2 ? 'TYPENAMES' : 'TYPENAME']: s.layers,
      SRSNAME: crs,
      ...more,
    }
    // Z warunkami: BBOX w filtrze (parametry BBOX i FILTER wykluczają się).
    if (s.where?.length) params.FILTER = wfsFilter(s.where, b, crs, v2)
    else if (b) params.BBOX = v100 ? b.join(',') : `${b.join(',')},${crs}`
    const text = await fetchText(withParams(s.url, params), signal, s)
    if (/ExceptionReport|ServiceException/.test(text.slice(0, 600))) {
      const msg = /<(?:ows:)?ExceptionText>([\s\S]*?)</.exec(text)?.[1] ?? T('Serwer zgłosił błąd zapytania.')
      throw new Error(msg.trim())
    }
    return text
  }
  const get = async (ext: Extent | null, start: number, size: number, signal: AbortSignal, sort: string | null, swap: boolean) => {
    const more: Record<string, string> = size ? { [v2 ? 'COUNT' : 'MAXFEATURES']: String(size) } : {}
    if (start > 0) more.STARTINDEX = String(start)
    if (sort) more.SORTBY = sort
    if (s.outputFormat) more.OUTPUTFORMAT = s.outputFormat
    const text = await ask(ext, more, signal, swap)
    const opts = { dataProjection: crs, featureProjection: crs }
    let features: Feature[]
    let matched: number | undefined
    if (s.outputFormat) {
      const json = JSON.parse(text)
      features = new GeoJSON().readFeatures(json, opts) as Feature[]
      matched = Number(json.numberMatched ?? json.totalFeatures) || undefined
    } else {
      features = new WFS({ version: versionOf(version) }).readFeatures(text, opts) as Feature[]
      matched = Number(/numberMatched="(\d+)"/.exec(text.slice(0, 2000))?.[1]) || undefined
    }
    return { features: keep(features, s.where), matched, raw: features.length }
  }
  const page = async (ext: Extent | null, start: number, size: number, signal: AbortSignal): Promise<Page> => {
    let features: Feature[]
    let matched: number | undefined
    let raw: number
    const sort = sortBy
    try {
      ;({ features, matched, raw } = await get(ext, start, size, signal, sort, swapBbox))
    } catch (e) {
      const key = start > 0 && !sort && /natural order|primary key|sort/i.test((e as Error).message) && (sortBy ?? sortKey(lastFirst))
      if (!key) throw e
      sortBy = key
      throw new RetryError(T('Stronicowanie wymaga sortowania (SORTBY={0}).', key))
    }
    if (start === 0 && features.length) lastFirst = features
    // Część serwerów czyta BBOX w kolejności osi EPSG (północ, wschód): wtedy pusta odpowiedź.
    if (!sure && ext && start === 0 && !raw && !v100 && NORTH_FIRST.includes(crs) && !swapBbox) {
      const other = await get(ext, start, size, signal, sort, true)
      if (other.raw) {
        swapBbox = true
        ;({ features, matched, raw } = other)
      }
    }
    if (raw && ext) sure = true
    // Osie ustawione ręcznie: bez zgadywania; „północ, wschód” to zamiana współrzędnych obiektów.
    let swapped = axis === 'ne'
    if (axis === 'auto' && (ext || turned === undefined)) {
      const near = ext ?? areaIn(s.bbox, crs) ?? worldIn(crs)
      swapped = !!near && fixAxes(features, near)
      if (ext && raw) turned = swapped
    } else if (axis === 'ne' || turned) for (const f of features) f.getGeometry()?.applyTransform(swapXY)
    if (crs !== mapCrs) for (const f of features) f.getGeometry()?.transform(crs, mapCrs)
    // Serwer może mieć własny, mniejszy limit strony. Rozstrzyga liczba obiektów, a gdy serwer jej nie podaje,
    // okrągła liczba w odpowiedzi znaczy, że mógł ją uciąć.
    const more = raw > 0 && (matched !== undefined ? matched > raw && start + raw < matched : (size > 0 && raw >= size) || raw % 100 === 0)
    return { features, matched, swapped, cut: more, next: more && size ? () => page(ext, start + raw, size, signal) : undefined }
  }
  const asked = (extent: Extent | null) => extent && transformExtent(extent, mapCrs, crs)
  const query: Query = (extent, size, signal) => page(asked(extent), 0, size, signal)
  query.page = s.paging === false ? 0 : (s.page ?? PAGE)
  query.total = async (extent, signal) => {
    if (v100) return undefined
    const text = await ask(asked(extent), { RESULTTYPE: 'hits' }, signal, swapBbox)
    const n = /(?:numberMatched|numberOfFeatures)="(\d+)"/.exec(text.slice(0, 3000))?.[1]
    return n === undefined ? undefined : Number(n)
  }
  return query
}

/** Zapytanie OGC API Features: `items` z BBOX w WGS 84, kolejne strony z linku `next`. */
export function oapifQuery(s: WmsService, mapCrs: string): Query {
  const format = new GeoJSON()
  const page = async (url: string, signal: AbortSignal): Promise<Page> => {
    const json = JSON.parse(await fetchText(url, signal, s))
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
  const run: Query = async (extent, size, signal) => {
    const bb = extent && transformExtent(extent, mapCrs, 'EPSG:4326')
    const url = withParams(`${s.url}/collections/${encodeURIComponent(s.layers)}/items`, {
      f: 'json',
      limit: String(size),
      ...(bb ? { bbox: bb.map((v) => v.toFixed(7)).join(',') } : {}),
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
  run.page = s.page ?? PAGE
  // Warunków innych niż równość serwer nie liczy, więc jego liczba byłaby za duża.
  if (!s.where?.some((c) => c.op !== '=')) run.total = async (extent, signal) => (await run(extent, 1, signal)).matched
  return run
}

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Wspólne dla obu sposobów wczytywania: po zatrzymaniu mapy, z opóźnieniem, gdy warstwa jest widoczna. */
abstract class Loader {
  private timer = 0

  constructor(
    protected layer: BaseLayer,
    protected source: VectorSource,
    protected query: Query,
    private status: StatusFn,
    private gpu: boolean,
    protected maxRes: number,
    /** Limit obiektów ustawiony dla usługi. */
    protected most = Infinity,
  ) {}

  attach(map: Map): () => void {
    const run = () => {
      clearTimeout(this.timer)
      this.timer = window.setTimeout(() => {
        const size = map.getSize()
        if (size && this.layer.getVisible()) this.load(map.getView().calculateExtent(size), map.getView().getResolution() ?? Infinity)
      }, 250)
    }
    const keys = [map.on('moveend', run), this.layer.on('change:visible', run), this.layer.on('propertychange', (e) => e.key === 'whole' && run())]
    // Od razu, bo wydruk czeka tylko na warstwy, które zgłosiły wczytywanie.
    if (this.layer.getVisible()) this.report({ state: 'loading' })
    run()
    return () => {
      unByKey(keys as Parameters<typeof unByKey>[0])
      clearTimeout(this.timer)
      this.stop()
    }
  }
  protected abstract load(view: Extent, res: number): void
  protected abstract stop(): void
  protected report(s: LayerStatus) {
    this.status({ ...s, gpu: this.gpu })
  }
}

/** Kafle wektorowe: geometria zależy od powiększenia, więc nowy widok zastępuje poprzedni. */
class TileLoader extends Loader {
  private ctrl: AbortController | null = null
  private done: Extent | null = null

  protected stop() {
    this.ctrl?.abort()
    this.ctrl = null
  }
  protected async load(view: Extent) {
    if (this.done && containsExtent(this.done, view)) return
    // Zapas 10 % wokół widoku: drobne przesunięcia nie wymagają nowego zapytania.
    const extent = buffer(view, 0.1 * Math.max(view[2] - view[0], view[3] - view[1]))
    this.stop()
    const ctrl = (this.ctrl = new AbortController())
    this.report({ state: 'loading' })
    try {
      const { features } = await this.query(extent, 0, ctrl.signal)
      if (ctrl.signal.aborted) return
      this.source.clear(true)
      this.source.addFeatures(features)
      this.done = extent
      this.report({ state: 'ok', count: features.length })
    } catch (e) {
      if (!ctrl.signal.aborted) this.report({ state: 'error', text: (e as Error).message })
    }
  }
}

/**
 * Obiekty widoku albo całej usługi (właściwość warstwy `whole`). Pobrane zostają: powrót w to samo miejsce niczego
 * nie pobiera. Gdy jest ich bardzo dużo, znikają te daleko od widoku, a w przeglądarce, która ma mało pamięci,
 * wczytywanie widoku kończy się na `keep` obiektach.
 */
class AreaLoader extends Loader {
  private batch: Feature[] = []
  private loaded = 0
  private view: Extent = [0, 0, 0, 0]
  private viewTotal: number | undefined
  private hits: AbortController | null = null
  private all: AbortController | null = null
  private complete = false
  private wholeWalk: AreaWalk | null = null
  private flushed = 0
  private limit = Math.min(keepLimit(), this.most)
  private walk = new AreaWalk(this.query, {
    add: (fresh) => this.add(fresh),
    idle: () => this.finish(),
    error: (e) => {
      this.flush()
      this.fault(e)
    },
  })

  /** Błąd programu (a nie sieci albo serwera) nazwany po imieniu: w dzienniku zapytań nie ma po nim śladu. */
  private fault(e: Error) {
    const own = e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError
    this.report({ state: 'error', own, text: own ? T('Błąd programu przy odczycie odpowiedzi, a nie usługi: {0}', e.message) : e.message, loaded: this.loaded })
  }

  protected stop() {
    this.walk.stop()
    this.hits?.abort()
    this.all?.abort()
    this.all = null
  }

  private flush() {
    if (this.batch.length) this.source.addFeatures(this.batch)
    this.batch = []
    this.flushed = this.loaded
  }

  private add(fresh: Feature[]) {
    if (this.limit === this.most) fresh = fresh.slice(0, this.limit - this.loaded)
    this.batch.push(...fresh)
    this.loaded += fresh.length
    // Każde dołożenie przebudowuje całą warstwę, więc przy większej liczbie obiektów robi się to rzadziej.
    if (this.loaded - this.flushed >= Math.max(1, this.flushed / 3)) this.flush()
    if (this.loaded >= this.limit) {
      if (this.layer.get('whole') || this.evict() >= this.limit) {
        this.stop()
        this.flush()
        this.report({
          state: 'limit',
          ...this.counts(),
          text: this.limit === this.most
            ? T('Wczytano {0}: tyle wynosi limit ustawiony dla tej usługi.', countText(this.loaded))
            : T('Wczytano {0}: więcej nie zmieści się w pamięci. Przybliż mapę albo pobierz dane do GeoPackage w wersji na komputer.', countText(this.loaded)),
        })
        return
      }
    }
    this.report({ state: 'loading', ...this.counts() })
  }

  /** Usuwa obiekty poza widokiem; zwraca, ile zostało. */
  private evict(): number {
    this.flush()
    const near = this.near()
    const stay = this.source.getFeaturesInExtent(near)
    this.source.clear(true)
    this.source.addFeatures(stay)
    this.walk.forget(stay, near)
    return (this.loaded = this.flushed = stay.length)
  }
  /** Widok z zapasem. */
  private near = (): Extent => buffer(this.view, 0.1 * Math.max(this.view[2] - this.view[0], this.view[3] - this.view[1]))

  /** Ile jest w widoku i ile powinno być według serwera. */
  private counts(): Pick<LayerStatus, 'count' | 'matched' | 'loaded' | 'whole'> {
    if (this.layer.get('whole')) return { count: this.loaded, matched: this.layer.get('total') as number | undefined, loaded: this.loaded, whole: true }
    const count = this.source.getFeaturesInExtent(this.view).length
    return { count, matched: this.viewTotal, loaded: this.loaded }
  }

  private finish() {
    this.flush()
    this.report({ state: 'ok', ...this.counts() })
  }

  protected load(view: Extent, res: number) {
    this.view = view
    if (this.layer.get('whole')) return void this.loadAll()
    if (this.all) {
      this.all.abort()
      this.all = null
    }
    if (this.complete) return this.finish()
    if (res > this.maxRes) {
      this.stop()
      this.flush()
      this.report({ state: 'zoom', loaded: this.loaded, text: T('Obiekty są pobierane dopiero po przybliżeniu (ok. 1:150 000).') })
      return
    }
    const near = this.near()
    this.walk.wanted = (e) => intersects(e, near)
    this.viewTotal = undefined
    this.walk.go(cellsOver(view, 2).filter((c) => intersects(cellExtent(c), view)), getCenter(view))
    if (!this.walk.busy) return this.finish()
    this.report({ state: 'loading', ...this.counts() })
    // Liczba obiektów widoku według serwera, obok pobierania. Bez niej też się obejdzie.
    this.hits?.abort()
    const ctrl = (this.hits = new AbortController())
    this.query.total?.(view, ctrl.signal).then(
      (n) => {
        if (ctrl.signal.aborted) return
        this.viewTotal = n
        this.report({ state: this.walk.busy ? 'loading' : 'ok', ...this.counts() })
      },
      () => {},
    )
  }

  private async loadAll() {
    if (this.complete) return this.finish()
    if (this.all) return
    const ctrl = (this.all = new AbortController())
    this.walk.stop()
    this.hits?.abort()
    this.report({ state: 'loading', ...this.counts() })
    const total = this.layer.get('total') as number | undefined
    const extent = this.layer.get('area') as Extent | undefined
    try {
      // Po błędzie i ponowieniu pobrane pola zostają.
      this.wholeWalk ??= new AreaWalk(this.query, { ...this.walk.on }, this.walk.seen)
      await this.wholeWalk.all(extent, total, ctrl.signal, getCenter(this.view))
      if (ctrl.signal.aborted) return
      this.complete = true
      this.finish()
    } catch (e) {
      if (ctrl.signal.aborted) return
      this.flush()
      this.fault(e as Error)
    } finally {
      if (this.all === ctrl) this.all = null
    }
  }
}

/**
 * Warstwa rysowana przez kartę graficzną. OpenLayers buduje bufory od nowa po każdym ruchu mapy; tu dzieje się to
 * dopiero po zmianie obiektów albo dużej zmianie widoku (dokładność współrzędnych w buforze).
 */
class GpuLayer extends WebGLVectorLayer {
  createRenderer() {
    const r = super.createRenderer() as unknown as { previousExtent_: Extent; buffers_: unknown; prepareFrameInternal: (f: { extent: Extent | null }) => boolean }
    const prepare = r.prepareFrameInternal.bind(r)
    let built: Extent | null = null
    r.prepareFrameInternal = (f) => {
      const e = f.extent
      if (e && built && r.buffers_) {
        const [w, was] = [e[2] - e[0], built[2] - built[0]]
        if (w < 30 * was && was < 30 * w && Math.abs(e[0] - built[0]) < 20 * was && Math.abs(e[1] - built[1]) < 20 * was) r.previousExtent_ = e.slice()
      }
      const before = r.previousExtent_
      const ok = prepare(f)
      if (r.previousExtent_ !== before) built = r.previousExtent_
      return ok
    }
    return r as unknown as ReturnType<WebGLVectorLayer['createRenderer']>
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
export function vectorLayer(s: WmsService, status: StatusFn, query: Query, tiles = false): BaseLayer {
  const maxRes = tiles ? Infinity : VECTOR_MAX_RES
  const gpu = gpuOn()
  const source = new VectorSource({ wrapX: false })
  const color = s.color ?? '#e11d48'
  const [r, g, b] = rgb(color)
  const common = { source, maxResolution: maxRes }
  const layer: BaseLayer = gpu
    ? new GpuLayer({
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
  // Cała usługa jest na mapie w każdej skali.
  layer.on('propertychange', (e) => e.key === 'whole' && layer.setMaxResolution(layer.get('whole') ? Infinity : maxRes))
  const loader = new (tiles ? TileLoader : AreaLoader)(layer, source, query, status, gpu, maxRes, s.limit)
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
    const tiles = tilesFor(transformExtent(extent!, mapCrs, 'EPSG:3857'), maxZoom)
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
