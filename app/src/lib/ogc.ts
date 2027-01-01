// Odczyt opisu usług OGC (GetCapabilities, /collections) przy dodawaniu usługi po adresie.
// Wynik to lista warstw z układami, w których usługa je udostępnia.
import { T } from './i18n'
import WMTSCapabilities from 'ol/format/WMTSCapabilities'
import { crsCode, type ServiceKind } from './services'
import { request, type NetResponse } from './net.svelte'
import { fetchAtom, probeCsw, type AtomFeed } from './sources'
import { probeWcs, type WcsService } from './wcs'
import { twinUrl } from './joinoffers'
import { jsonSchemaFields, sampleFields, schemaFields, type OfferField } from './offerfields'

export interface Offer {
  /** Identyfikator warstwy w usłudze (WMS: Name, WMTS: Identifier, WFS: typeName, OGC API: id kolekcji). */
  name: string
  title: string
  /** Obsługiwane układy z listy znanych. */
  crs: string[]
  /** Zasięg w WGS 84 `[zachód, południe, wschód, północ]`, gdy usługa go podaje. */
  bbox?: number[]
  /** WMS: daty, dla których są obrazy, i data domyślna. */
  time?: string
  timeDefault?: string
  abstract?: string
  keywords?: string[]
  /** Mianowniki skali, w których serwer rysuje warstwę: `[najmniejszy, największy]`; bez granicy 0 albo Infinity. */
  scale?: [number, number]
  /** WMS: nazwane style warstwy. */
  styles?: { name: string; title: string }[]
  /** WMS: warstwa nie odpowiada na pytania o obiekty. */
  mute?: boolean
  /** Adres obrazu legendy. */
  legend?: string
  /** OGC API: dokumenty z listą pól (`/schema`, `/queryables`). */
  schemas?: string[]
  /** Pola znane już z opisu usługi (TileJSON). */
  fields?: OfferField[]
}

export interface Probe {
  kind: ServiceKind
  url: string
  title: string
  offers: Offer[]
  /** Serwer zezwala na odczyt z przeglądarki (CORS); bez tego opisu nie da się pobrać. */
  cors: boolean
  format?: 'image/png' | 'image/jpeg'
  version?: string
  outputFormat?: string
  /** WFS: wersje z opisu usługi od najnowszej, limit obiektów w odpowiedzi i czy serwer stronicuje. */
  versions?: string[]
  most?: number
  paging?: boolean
  infoFormats?: string[]
  /** WMS: serwer przyjmuje własny styl (SLD) w zapytaniu o obraz. */
  sld?: boolean
  /** Kafle: najwyższy poziom powiększenia. */
  maxZoom?: number
}

/** Rodzaj usługi zgadnięty z adresu. */
export function guessKind(url: string): ServiceKind {
  const u = url.toLowerCase()
  if (isVectorTiles(u)) return 'mvt'
  if (/\{z\}|\{x\}/.test(u)) return 'xyz'
  if (/wmts/.test(u)) return 'wmts'
  if (/wfs/.test(u)) return 'wfs'
  if (/\/collections|ogcapi|\/features/.test(u)) return 'oapif'
  return 'wms'
}

const OGC_PARAMS = new Set(['service', 'request', 'version', 'layers', 'typename', 'typenames', 'acceptversions', 'f', 'coverageid', 'subset', 'format'])

/** Adres usługi bez parametrów OGC (zostają np. `map=...` w MapServerze). */
export function baseUrl(url: string): string {
  try {
    const u = new URL(url.trim())
    for (const k of [...u.searchParams.keys()]) if (OGC_PARAMS.has(k.toLowerCase())) u.searchParams.delete(k)
    return u.toString().replace(/\?$/, '')
  } catch {
    return url.trim()
  }
}

export function withParams(url: string, params: Record<string, string>): string {
  const u = new URL(url)
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  return u.toString()
}

export class ProbeError extends Error {}

/** CORS serwera z ostatniego opisu usługi (po nazwie hosta): obrazy i kafle ładuje przeglądarka. */
const corsByHost = new Map<string, boolean>()
export const corsOf = (url: string) => {
  try {
    return corsByHost.get(new URL(url).host) ?? true
  } catch {
    return true
  }
}

/** Ostatnie opisy usług: karta „O usłudze” nie pobiera ich drugi raz. */
const texts = new Map<string, string>()

async function fetchText(url: string): Promise<string> {
  let res: NetResponse
  try {
    res = await request(url, { kind: 'capabilities' })
  } catch (e) {
    throw new ProbeError(T('Nie udało się pobrać opisu usługi. {0}', e instanceof Error ? e.message : '').trim())
  }
  if (!res.ok) throw new ProbeError(T('Serwer odpowiedział błędem HTTP {0}.', res.status))
  try {
    corsByHost.set(new URL(url).host, res.cors)
  } catch {
    /* adres względny */
  }
  texts.delete(url)
  texts.set(url, res.text)
  if (texts.size > 24) texts.delete(texts.keys().next().value!)
  return res.text
}
/** Treść opisu: zapamiętana z ostatniego sprawdzenia albo pobrana. */
export const getText = async (url: string) => texts.get(url) ?? fetchText(url)
/** Ponowne sprawdzenie usługi pyta serwer od nowa. */
export const forgetTexts = () => texts.clear()

function xml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  if (doc.querySelector('parsererror')) throw new ProbeError(T('Odpowiedź serwera nie jest poprawnym dokumentem XML.'))
  const ex = doc.getElementsByTagNameNS('*', 'ExceptionText')[0] ?? doc.getElementsByTagName('ServiceException')[0]
  if (ex) throw new ProbeError(T('Serwer zgłosił błąd: {0}', ex.textContent?.trim()))
  return doc
}

/** Dzieci elementu o danej nazwie lokalnej (bez względu na przestrzeń nazw). */
const kids = (el: Element, name: string) => [...el.children].filter((c) => c.localName === name)
const kid = (el: Element, name: string) => kids(el, name)[0]
const text = (el: Element | undefined, name: string) => (el ? (kid(el, name)?.textContent?.trim() ?? '') : '')
const known = (list: string[]) => [...new Set(list.map(crsCode).filter((c): c is string => !!c))]

/** Kolejność obsługiwanych układów: najpierw polskie, potem pozostałe. */
const sortCrs = (list: string[]) => [...list].sort()

/** Poprawny zasięg w stopniach albo `undefined`. */
function okBbox(b: number[]): number[] | undefined {
  const [w, s, e, n] = b
  return b.length === 4 && b.every(Number.isFinite) && w <= e && s <= n && w >= -180 && e <= 180 && s >= -90 && n <= 90
    ? b
    : undefined
}

/** Suma zasięgów (pomija brakujące). */
export function unionBbox(list: (number[] | undefined)[]): number[] | undefined {
  const ok = list.filter((b): b is number[] => !!b)
  if (!ok.length) return undefined
  return [Math.min(...ok.map((b) => b[0])), Math.min(...ok.map((b) => b[1])), Math.max(...ok.map((b) => b[2])), Math.max(...ok.map((b) => b[3]))]
}

/** WMS: `EX_GeographicBoundingBox` (1.3.0) albo `LatLonBoundingBox` (1.1). */
function wmsBbox(layer: Element): number[] | undefined {
  const ex = kid(layer, 'EX_GeographicBoundingBox')
  if (ex) {
    const v = (n: string) => Number(text(ex, n))
    return okBbox([v('westBoundLongitude'), v('southBoundLatitude'), v('eastBoundLongitude'), v('northBoundLatitude')])
  }
  const ll = kid(layer, 'LatLonBoundingBox')
  if (ll) return okBbox(['minx', 'miny', 'maxx', 'maxy'].map((a) => Number(ll.getAttribute(a))))
  return undefined
}

/** WFS: `ows:WGS84BoundingBox` (1.1, 2.0) albo `LatLongBoundingBox` (1.0). */
function wfsBbox(ft: Element): number[] | undefined {
  const box = kid(ft, 'WGS84BoundingBox')
  if (box) {
    const lo = text(box, 'LowerCorner').split(/\s+/).map(Number)
    const up = text(box, 'UpperCorner').split(/\s+/).map(Number)
    return okBbox([lo[0], lo[1], up[0], up[1]])
  }
  const ll = kid(ft, 'LatLongBoundingBox')
  if (ll) return okBbox(['minx', 'miny', 'maxx', 'maxy'].map((a) => Number(ll.getAttribute(a))))
  return undefined
}

/** Wymiar czasu warstwy: treść w `Dimension` (1.3.0) albo w `Extent` (1.1.1). */
function wmsTime(layer: Element): Pick<Offer, 'time' | 'timeDefault'> | undefined {
  const el = [...kids(layer, 'Dimension'), ...kids(layer, 'Extent')].find((d) => d.getAttribute('name')?.toLowerCase() === 'time' && d.textContent?.trim())
  if (!el) return undefined
  return { time: el.textContent!.replace(/\s+/g, ''), timeDefault: el.getAttribute('default') || undefined }
}

/** Opis bez zbędnych odstępów i pustych wierszy. */
const tidy = (t: unknown) =>
  typeof t === 'string'
    ? t
        .split('\n')
        .map((l) => l.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join('\n') || undefined
    : undefined

/** Słowa kluczowe: `KeywordList/Keyword` (WMS), `Keywords/Keyword` (OWS) albo tekst z przecinkami (WFS 1.0). */
function keywordsOf(el: Element): string[] | undefined {
  const lists = [...kids(el, 'KeywordList'), ...kids(el, 'Keywords')]
  const words = lists.flatMap((l) => (l.children.length ? kids(l, 'Keyword').map((k) => k.textContent ?? '') : (l.textContent ?? '').split(',')))
  const out = [...new Set(words.map((w) => w.replace(/\s+/g, ' ').trim()).filter(Boolean))]
  return out.length ? out : undefined
}

/** Zakres skal: mianowniki (1.3.0) albo `ScaleHint`, czyli przekątna piksela w metrach (1.1.1). */
function wmsScale(layer: Element): { min?: number; max?: number } {
  const num = (n: string) => {
    const v = Number(text(layer, n) || NaN)
    return Number.isFinite(v) ? v : undefined
  }
  const hint = kid(layer, 'ScaleHint')
  const old = (a: string) => {
    const v = Number(hint?.getAttribute(a) || NaN)
    return Number.isFinite(v) ? v / Math.SQRT2 / 0.00028 : undefined
  }
  return { min: num('MinScaleDenominator') ?? old('min'), max: num('MaxScaleDenominator') ?? old('max') }
}
const scaleRange = (s: { min?: number; max?: number }): [number, number] | undefined => {
  const out: [number, number] = [s.min ?? 0, s.max || Infinity]
  return out[0] > 0 || Number.isFinite(out[1]) ? out : undefined
}

/** Legenda pierwszego stylu. Geoportal podaje adres z `%26` zamiast `&`, a serwer pod https bywa opisany jako http. */
function legendUrl(href: string | null | undefined, from: string): string | undefined {
  if (!href?.trim()) return undefined
  try {
    const u = new URL(href.trim().replace(/%26(?=\w+=)/g, '&'), from)
    const base = new URL(from)
    if (u.protocol === 'http:' && base.protocol === 'https:' && u.hostname === base.hostname) u.protocol = 'https:'
    return /^https?:$/.test(u.protocol) ? u.toString() : undefined
  } catch {
    return undefined
  }
}
function wmsLegend(layer: Element, url: string): string | undefined {
  const res = kids(layer, 'Style').flatMap((s) => kids(s, 'LegendURL')).flatMap((l) => kids(l, 'OnlineResource'))[0]
  return legendUrl(res?.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? res?.getAttribute('xlink:href'), url)
}

function parseWms(doc: Document, url: string): Probe {
  const root = doc.documentElement
  const service = kid(root, 'Service')
  const cap = kid(root, 'Capability')
  if (!cap) throw new ProbeError(T('To nie jest opis usługi WMS.'))
  const offers: Offer[] = []
  const walk = (layer: Element, inherited: string[], parentBox: number[] | undefined, parentTime?: ReturnType<typeof wmsTime>, parentScale: ReturnType<typeof wmsScale> = {}) => {
    const own = [...kids(layer, 'CRS'), ...kids(layer, 'SRS')].flatMap((e) => (e.textContent ?? '').split(/\s+/))
    const crs = [...new Set([...inherited, ...known(own)])]
    const bbox = wmsBbox(layer) ?? parentBox
    const name = text(layer, 'Name')
    const time = wmsTime(layer) ?? parentTime
    const mine = wmsScale(layer)
    const scale = { min: mine.min ?? parentScale.min, max: mine.max ?? parentScale.max }
    if (name)
      offers.push({
        name,
        title: text(layer, 'Title') || name,
        crs: sortCrs(crs),
        bbox,
        ...time,
        abstract: tidy(text(layer, 'Abstract')),
        keywords: keywordsOf(layer),
        scale: scaleRange(scale),
        legend: wmsLegend(layer, url),
        styles: kids(layer, 'Style').map((s) => ({ name: text(s, 'Name'), title: text(s, 'Title') || text(s, 'Name') })).filter((s) => s.name),
        ...(layer.getAttribute('queryable') === '0' ? { mute: true } : {}),
      })
    for (const sub of kids(layer, 'Layer')) walk(sub, crs, bbox, time, scale)
  }
  for (const l of kids(cap, 'Layer')) walk(l, [], undefined)
  const getMap = kid(kid(cap, 'Request') ?? cap, 'GetMap')
  const formats = getMap ? kids(getMap, 'Format').map((f) => f.textContent?.trim()) : []
  const info = kid(kid(cap, 'Request') ?? cap, 'GetFeatureInfo')
  const infoFormats = info ? kids(info, 'Format').map((f) => f.textContent?.trim() ?? '') : []
  return {
    kind: 'wms',
    url,
    title: text(service, 'Title') || T('Usługa WMS'),
    offers,
    cors: corsOf(url),
    format: formats.includes('image/png') || !formats.includes('image/jpeg') ? 'image/png' : 'image/jpeg',
    infoFormats,
    sld: [...doc.getElementsByTagNameNS('*', 'UserDefinedSymbolization')].some((e) => /^(1|true)$/i.test(e.getAttribute('SupportSLD') ?? '')),
  }
}

// --- WMTS: opis jest potrzebny także przy rysowaniu (macierze kafli), więc jest zapamiętywany. ---

/** Wynik parsera OpenLayers; pola zgodne z nazwami elementów w GetCapabilities. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WmtsCaps = any
const wmtsCache = new Map<string, Promise<WmtsCaps>>()

export function wmtsCapabilities(url: string): Promise<WmtsCaps> {
  let p = wmtsCache.get(url)
  if (!p) {
    p = (async () => {
      const t = await getText(withParams(url, { SERVICE: 'WMTS', REQUEST: 'GetCapabilities', VERSION: '1.0.0' }))
      xml(t)
      const caps = new WMTSCapabilities().read(t)
      if (!caps?.Contents?.Layer) throw new ProbeError(T('To nie jest opis usługi WMTS.'))
      return caps
    })()
    p.catch(() => wmtsCache.delete(url))
    wmtsCache.set(url, p)
  }
  return p
}

/** Warstwa o tej nazwie, a w usłudze z jedną warstwą ta jedna: serwery GUGiK podają ją pod różnymi nazwami. */
export const wmtsLayerOf = (caps: WmtsCaps, name: string): WmtsCaps =>
  caps.Contents.Layer.find((x: WmtsCaps) => x.Identifier === name) ?? (caps.Contents.Layer.length === 1 ? caps.Contents.Layer[0] : undefined)

/** Zestawy macierzy kafli warstwy: kod EPSG → identyfikator zestawu. */
export function wmtsMatrixSets(caps: WmtsCaps, layer: string): Record<string, string> {
  const l = wmtsLayerOf(caps, layer)
  const out: Record<string, string> = {}
  for (const link of l?.TileMatrixSetLink ?? []) {
    const set = caps.Contents.TileMatrixSet.find((s: WmtsCaps) => s.Identifier === link.TileMatrixSet)
    const code = set && crsCode(String(set.SupportedCRS))
    if (code && !out[code]) out[code] = set.Identifier
  }
  return out
}

async function probeWmts(url: string): Promise<Probe> {
  const caps = await wmtsCapabilities(url)
  const offers: Offer[] = caps.Contents.Layer.map((l: WmtsCaps) => ({
    name: l.Identifier,
    title: l.Title || l.Identifier,
    crs: sortCrs(Object.keys(wmtsMatrixSets(caps, l.Identifier))),
    bbox: Array.isArray(l.WGS84BoundingBox) ? okBbox(l.WGS84BoundingBox.map(Number)) : undefined,
    abstract: tidy(l.Abstract),
    legend: legendUrl(l.Style?.find((s: WmtsCaps) => s.LegendURL?.length)?.LegendURL[0].href, url),
  }))
  return { kind: 'wmts', url, title: caps.ServiceIdentification?.Title || T('Usługa WMTS'), offers, cors: corsOf(url) }
}

/** Wersje WFS, które program obsługuje, z opisu usługi: od najnowszej. */
function wfsVersions(doc: Document, own: string): string[] {
  const listed = [...doc.getElementsByTagNameNS('*', 'ServiceTypeVersion')]
  const asked = [...doc.getElementsByTagNameNS('*', 'Parameter')].filter((p) => p.getAttribute('name') === 'AcceptVersions').flatMap((p) => [...p.getElementsByTagNameNS('*', 'Value')])
  const all = [own, ...[...listed, ...asked].map((e) => e.textContent?.trim() ?? '')]
  return [...new Set(all)].filter((v) => /^(1\.0\.0|1\.1\.\d|2\.0\.\d)$/.test(v)).sort().reverse()
}

/** Wartość ograniczenia z opisu WFS 2.0, np. `CountDefault`. */
function constraint(doc: Document, name: string): string | undefined {
  const c = [...doc.getElementsByTagNameNS('*', 'Constraint')].find((e) => e.getAttribute('name') === name)
  return c && (text(c, 'DefaultValue') || c.getElementsByTagNameNS('*', 'Value')[0]?.textContent?.trim() || undefined)
}

function parseWfs(doc: Document, url: string): Probe {
  const root = doc.documentElement
  const list = kid(root, 'FeatureTypeList')
  if (!list) throw new ProbeError(T('To nie jest opis usługi WFS.'))
  const offers = kids(list, 'FeatureType').map((ft) => {
    const crs = ['DefaultCRS', 'OtherCRS', 'DefaultSRS', 'OtherSRS', 'SRS'].flatMap((n) =>
      kids(ft, n).map((e) => e.textContent ?? ''),
    )
    const name = text(ft, 'Name')
    return { name, title: text(ft, 'Title') || name, crs: sortCrs(known(crs)), bbox: wfsBbox(ft), abstract: tidy(text(ft, 'Abstract')), keywords: keywordsOf(ft) }
  })
  // Format GeoJSON: parametr outputFormat operacji GetFeature albo lista formatów warstw.
  const values = [...doc.getElementsByTagNameNS('*', 'Value'), ...doc.getElementsByTagNameNS('*', 'Format')].map(
    (v) => v.textContent?.trim() ?? '',
  )
  const json = values.find((v) => /json/i.test(v))
  const ident = kid(root, 'ServiceIdentification') ?? kid(root, 'Service')
  const version = root.getAttribute('version') ?? '2.0.0'
  return {
    kind: 'wfs',
    url,
    title: text(ident, 'Title') || T('Usługa WFS'),
    offers,
    cors: true,
    version,
    versions: wfsVersions(doc, version),
    most: Number(constraint(doc, 'CountDefault')) || undefined,
    paging: !/^false$/i.test(constraint(doc, 'ImplementsResultPaging') ?? ''),
    outputFormat: json,
  }
}

interface Collection {
  id: string
  title?: string
  crs?: string[]
  description?: string
  keywords?: string[]
  links?: OgcLink[]
  extent?: { spatial?: { bbox?: number[][] } }
}

/** Zasięg kolekcji OGC API (także 3D: `[w, s, zmin, e, n, zmax]`). */
function colBbox(c: Collection): number[] | undefined {
  const b = c.extent?.spatial?.bbox?.[0]
  if (!Array.isArray(b)) return undefined
  return okBbox(b.length === 6 ? [b[0], b[1], b[3], b[4]] : b.slice(0, 4))
}

/** Opis, słowa kluczowe i adresy schematów kolekcji OGC API. */
function colInfo(c: Collection, base: string): Pick<Offer, 'abstract' | 'keywords' | 'schemas'> {
  const links = (c.links ?? []).filter((l) => /\/(schema|queryables)$/.test(l.rel) && !/html/.test(`${l.type} ${l.href}`))
  // Pełny schemat przed listą pól do filtrowania.
  links.sort((a, b) => Number(/schema$/.test(b.rel)) - Number(/schema$/.test(a.rel)))
  const schemas = [...new Set(links.map((l) => new URL(l.href, `${base}/`).toString()).map((u) => (/[?&]f=/.test(u) ? u : withParams(u, { f: 'json' }))))]
  return { abstract: tidy(c.description), keywords: Array.isArray(c.keywords) && c.keywords.length ? c.keywords.map(String) : undefined, schemas }
}

async function probeOapif(url: string): Promise<Probe> {
  const clean = url.replace(/\/items\/?$/, '').replace(/\/$/, '')
  const one = /\/collections\/[^/]+$/.test(clean)
  const json = async (u: string) => {
    try {
      return JSON.parse(await getText(withParams(u, { f: 'json' })))
    } catch (e) {
      if (e instanceof ProbeError) throw e
      throw new ProbeError(T('Odpowiedź serwera nie jest opisem OGC API Features (JSON).'))
    }
  }
  const base = one ? clean.replace(/\/collections\/[^/]+$/, '') : clean.replace(/\/collections$/, '')
  const cols: Collection[] = one ? [await json(clean)] : ((await json(`${base}/collections`)).collections ?? [])
  if (!cols.length || !cols[0].id) throw new ProbeError(T('Usługa nie udostępnia żadnej kolekcji obiektów.'))
  return {
    kind: 'oapif',
    url: base,
    title: one ? cols[0].title || cols[0].id : 'OGC API Features',
    // Obiekty pobieramy zawsze w WGS 84 (CRS84), więc każda kolekcja jest dostępna w każdym układzie.
    offers: cols.map((c) => ({ name: c.id, title: c.title || c.id, crs: ['EPSG:4326'], bbox: colBbox(c), ...colInfo(c, base) })),
    cors: true,
  }
}

async function probeXyz(url: string): Promise<Probe> {
  const tile = url
    .replace('{z}', '0')
    .replace('{x}', '0')
    .replace(/\{-?y\}/, '0')
    .replace(/\{[a-c](-[a-c])?\}/, 'a')
  let cors = true
  try {
    const res = await request(tile, { kind: 'tile', read: false })
    if (!res.ok) throw new ProbeError(T('Serwer kafli odpowiedział błędem HTTP {0}.', res.status))
    cors = res.cors
  } catch (e) {
    if (e instanceof ProbeError) throw e
    cors = false
  }
  return { kind: 'xyz', url: url.trim(), title: new URL(tile).hostname, offers: [], cors }
}

// --- Kafle: szablon {z}/{x}/{y}, TileJSON i OGC API Tiles (siatka Web Mercator) ---

/** Adres wskazuje kafle wektorowe (szablon .pbf/.mvt albo TileJSON). */
const isVectorTiles = (u: string) => (/\{z\}/i.test(u) && /\.(pbf|mvt)\b|f=mvt/i.test(u)) || /tilejson/i.test(u)

const WEB_MERCATOR_QUAD = /WebMercatorQuad$/i

interface OgcLink {
  rel: string
  type?: string
  href: string
  templated?: boolean
}

/** JSON pod adresem (z `f=json`, gdy adres go nie ma); `null`, gdy to nie JSON. */
async function getJson(url: string): Promise<{ data: Record<string, unknown>; url: string } | null> {
  const u = /[?&]f=/i.test(url) || /tilejson|\.json\b/i.test(url) ? url : withParams(url, { f: 'json' })
  try {
    return { data: JSON.parse(await getText(u)), url: u }
  } catch {
    return null
  }
}

/** Szablon OGC API Tiles `{tileMatrix}/{tileRow}/{tileCol}` jako `{z}/{y}/{x}` z adresem bezwzględnym. */
const ogcTemplate = (href: string, base: string) =>
  decodeURI(new URL(href, base).toString()).replace('{tileMatrix}', '{z}').replace('{tileRow}', '{y}').replace('{tileCol}', '{x}')

/** Kafle z TileJSON (`tiles`, `vector_layers`, `maxzoom`, `bounds`). */
function fromTileJson(j: Record<string, unknown>, url: string): Probe {
  const tiles = (j.tiles as string[])[0]
  const layers = (j.vector_layers as { id: string; description?: string; fields?: Record<string, string> }[] | undefined) ?? []
  const vector = layers.length > 0 || /\.(pbf|mvt)\b/i.test(tiles)
  const b = j.bounds as number[] | undefined
  const bbox = b && b.length === 4 && b.every(Number.isFinite) ? b : undefined
  return {
    kind: vector ? 'mvt' : 'xyz',
    url: new URL(tiles, url).toString().replace(/%7B/gi, '{').replace(/%7D/gi, '}'),
    title: (j.name as string) || new URL(url).hostname,
    offers: layers.map((l) => ({ name: l.id, title: l.description || l.id, crs: ['EPSG:3857'], bbox, fields: Object.entries(l.fields ?? {}).map(([name, type]) => ({ name, type: String(type) })) })),
    cors: corsOf(url),
    maxZoom: typeof j.maxzoom === 'number' ? j.maxzoom : undefined,
  }
}

/** Zestawy kafli OGC API (`tilesets`): zestaw w siatce WebMercatorQuad, najpierw wektorowy. */
async function fromTilesets(j: Record<string, unknown>, url: string, title: string): Promise<Probe | null> {
  const sets = ((j.tilesets as { dataType?: string; tileMatrixSetURI?: string; links: OgcLink[]; title?: string }[]) ?? []).filter(
    (t) => WEB_MERCATOR_QUAD.test(t.tileMatrixSetURI ?? '') || t.links.some((l) => WEB_MERCATOR_QUAD.test(l.href.split('?')[0])),
  )
  sets.sort((a, b) => Number(b.dataType === 'vector') - Number(a.dataType === 'vector'))
  for (const t of sets) {
    const vector = t.dataType === 'vector'
    const want = (l: OgcLink) => l.rel === 'item' && (vector ? /mvt|vector-tile/i.test(`${l.type} ${l.href}`) : /png|jpe?g|image/i.test(`${l.type} ${l.href}`))
    let item = t.links.find(want)
    let layers: { id: string; title?: string }[] = []
    let base = url
    // Lista zestawów bywa bez odnośników do kafli: wtedy opis zestawu.
    const self = t.links.find((l) => l.rel === 'self' && (!l.type || /json/.test(l.type)))
    if (self) {
      const d = await getJson(new URL(self.href, url).toString())
      if (d) {
        item ??= ((d.data.links as OgcLink[]) ?? []).find(want)
        layers = (d.data.layers as { id: string; title?: string }[]) ?? []
        base = d.url
      }
    }
    if (!item) continue
    return {
      kind: vector ? 'mvt' : 'xyz',
      url: ogcTemplate(item.href, item.href.startsWith('http') ? item.href : base),
      title: t.title || title,
      offers: layers.map((l) => ({ name: l.id, title: l.title || l.id, crs: ['EPSG:3857'] })),
      cors: corsOf(url),
    }
  }
  return null
}

/** Kafle wektorowe albo obrazowe z szablonu, TileJSON albo OGC API Tiles. */
async function probeTiles(raw: string): Promise<Probe> {
  const url = raw.trim()
  if (/\{z\}/i.test(url)) {
    return { kind: 'mvt', url, title: new URL(url.replace(/\{[^}]+\}/g, '0')).hostname, offers: [], cors: true }
  }
  const first = await getJson(url)
  if (first && Array.isArray(first.data.tiles)) return fromTileJson(first.data, first.url)
  const title = (first?.data.title as string) || 'OGC API Tiles'
  if (first && Array.isArray(first.data.tilesets)) {
    const p = await fromTilesets(first.data, first.url, title)
    if (p) return p
  }
  // Strona startowa albo kolekcja OGC API: kafle wektorowe pod /tiles, obrazowe pod /map/tiles.
  const base = baseUrl(url).replace(/\/(tiles|map\/tiles)\/?$/, '').replace(/\/$/, '')
  for (const path of ['tiles', 'map/tiles']) {
    const d = await getJson(`${base}/${path}`)
    if (d && Array.isArray(d.data.tilesets)) {
      const p = await fromTilesets(d.data, d.url, title)
      if (p) return p
    }
  }
  throw new ProbeError(T('Pod tym adresem nie ma kafli w siatce Web Mercator (TileJSON, OGC API Tiles ani szablonu {z}/{x}/{y}).'))
}

// --- OGC API Maps: kolekcje z odnośnikiem do mapy (`…/map`) ---

const hasMap = (links: OgcLink[] | undefined) => (links ?? []).some((l) => /\/map$/.test(l.rel) || /\/map(\?|$)/.test(l.href))

async function probeMaps(raw: string): Promise<Probe> {
  const url = baseUrl(raw.trim()).replace(/\/map\/?$/, '').replace(/\/$/, '')
  const one = /\/collections\/[^/]+$/.test(url)
  const base = one ? url.replace(/\/collections\/[^/]+$/, '') : url.replace(/\/collections$/, '')
  let cols: Collection[]
  if (one) {
    const d = await getJson(url)
    if (!d) throw new ProbeError(T('Odpowiedź serwera nie jest opisem kolekcji OGC API (JSON).'))
    cols = [d.data as unknown as Collection]
  } else {
    const d = await getJson(`${base}/collections`)
    if (!d) throw new ProbeError(T('Odpowiedź serwera nie jest opisem OGC API (JSON).'))
    cols = (d.data.collections as Collection[]) ?? []
  }
  const maps = cols.filter((c) => hasMap(c.links))
  if (!maps.length) throw new ProbeError(T('Usługa nie udostępnia map (OGC API Maps) dla żadnej kolekcji.'))
  return {
    kind: 'oapim',
    url: base,
    title: one ? maps[0].title || maps[0].id : 'OGC API Maps',
    // Obraz zamawiany w Web Mercatorze albo CRS84 i przeliczany do układu mapy.
    offers: maps.map((c) => ({ name: c.id, title: c.title || c.id, crs: ['EPSG:3857', 'EPSG:4326'], bbox: colBbox(c), ...colInfo(c, base) })),
    cors: corsOf(base),
    format: 'image/png',
  }
}

/** Pobiera i odczytuje opis usługi. Rzuca `ProbeError` z wyjaśnieniem po polsku. */
/** `version`: wersja WFS; bez niej najnowsza z tych, które wymienia usługa. */
export async function probe(kind: ServiceKind, raw: string, version?: string): Promise<Probe> {
  if (kind === 'mvt') return probeTiles(raw)
  if (kind === 'oapim') return probeMaps(raw)
  if (kind === 'xyz') {
    if (!/\{z\}/.test(raw) || !/\{x\}/.test(raw)) throw new ProbeError(T('Adres kafli musi zawierać {z}, {x} i {y}.'))
    return probeXyz(raw)
  }
  let url: string
  try {
    url = baseUrl(new URL(raw.trim()).toString())
  } catch {
    throw new ProbeError(T('To nie jest poprawny adres (np. https://…).'))
  }
  if (kind === 'wmts') return probeWmts(url)
  if (kind === 'oapif') return probeOapif(url)
  const service = kind === 'wms' ? 'WMS' : 'WFS'
  const params: Record<string, string> = { SERVICE: service, REQUEST: 'GetCapabilities' }
  if (kind === 'wms') params.VERSION = '1.3.0'
  const read = async (more: Record<string, string> = {}) => xml(await getText(withParams(url, { ...params, ...more })))
  if (kind === 'wms') return parseWms(await read(), url)
  const p = parseWfs(await read(version ? { VERSION: version } : {}), url)
  const newest = p.versions?.[0]
  if (version || !newest || newest === p.version) return p
  // Serwer bez wskazanej wersji odpowiedział starszą niż najnowsza, którą sam wymienia.
  const next = await read({ VERSION: newest }).then((d) => parseWfs(d, url), () => null)
  return next?.version === newest ? { ...next, versions: [...new Set([...next.versions!, ...p.versions!])].sort().reverse() } : p
}

// --- Tryb Auto (jak w Power OGC): jedno pole, wszystkie rodzaje sprawdzane równolegle ---

export type AutoKind = ServiceKind | 'atom' | 'csw' | 'wcs'

export const AUTO_LABEL: Record<AutoKind, string> = {
  wms: 'WMS',
  wmts: 'WMTS',
  xyz: T('Kafle XYZ'),
  wfs: 'WFS',
  oapif: 'OGC API Features',
  atom: 'ATOM',
  csw: T('Katalog CSW'),
  wcs: 'WCS',
  mvt: T('Kafle wektorowe / OGC API Tiles'),
  oapim: 'OGC API Maps',
}

export type AutoFound =
  | { kind: ServiceKind; probe: Probe }
  | { kind: 'atom'; feed: AtomFeed }
  | { kind: 'csw'; title: string; url: string }
  | { kind: 'wcs'; service: WcsService }

export interface AutoResult {
  found: AutoFound[]
  failed: { kind: AutoKind; error: string }[]
}

/** Rodzaj wskazany wprost w adresie (parametr SERVICE, szablon kafli albo kanał ATOM). */
function explicitKind(url: string): AutoKind | null {
  if (isVectorTiles(url)) return 'mvt'
  if (/\{z\}/i.test(url) && /\{x\}/i.test(url)) return 'xyz'
  const s = /[?&]service=(\w+)/i.exec(url)?.[1]?.toLowerCase()
  if (s === 'wms' || s === 'wmts' || s === 'wfs' || s === 'csw' || s === 'wcs') return s
  return null
}

const ORDER: AutoKind[] = ['wms', 'wmts', 'wfs', 'wcs', 'oapif', 'oapim', 'mvt', 'atom', 'csw']

/** Sprawdza adres jako każdy rodzaj źródła naraz; zwraca znalezione i powody braku pozostałych. */
export async function probeAuto(url: string): Promise<AutoResult> {
  const only = explicitKind(url)
  const kinds = only ? [only] : ORDER
  const settled = await Promise.allSettled(
    kinds.map(async (kind): Promise<AutoFound> => {
      if (kind === 'atom') return { kind, feed: await fetchAtom(url.trim()) }
      if (kind === 'csw') return { kind, title: await probeCsw(url), url: url.trim() }
      if (kind === 'wcs') return { kind, service: await probeWcs(url) }
      return { kind, probe: await probe(kind, url) }
    }),
  )
  const found: AutoFound[] = []
  const failed: AutoResult['failed'] = []
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') found.push(s.value)
    else failed.push({ kind: kinds[i], error: s.reason instanceof Error ? s.reason.message : String(s.reason) })
  })
  // Powiaty mają zwykle WMS i WFS obok siebie: pod tym samym adresem albo z `wfs` zamiast `wms` w nazwie.
  const has = (k: AutoKind) => found.some((f) => f.kind === k)
  const missing = has('wms') === has('wfs') ? null : has('wms') ? 'wfs' : 'wms'
  if (missing) {
    for (const u of [only ? url : null, twinUrl(url, missing)]) {
      const p = u && (await probe(missing, u).catch(() => null))
      if (!p) continue
      found.push({ kind: missing, probe: p })
      found.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
      const i = failed.findIndex((f) => f.kind === missing)
      if (i >= 0) failed.splice(i, 1)
      break
    }
  }
  return { found, failed }
}

// --- Liczba obiektów i pól warstwy (przed wczytaniem) ---

export interface OfferStats {
  /** Liczba obiektów w całej warstwie (WFS `resultType=hits`, OGC API `numberMatched`). */
  count?: number
  /** Liczba atrybutów (bez geometrii). */
  fields?: number
}

const schemaUrl = (p: Probe, o: Offer) => {
  const v = p.version ?? '2.0.0'
  return withParams(p.url, { SERVICE: 'WFS', VERSION: v, REQUEST: 'DescribeFeatureType', [v.startsWith('2') ? 'TYPENAMES' : 'TYPENAME']: o.name })
}
const sampleUrl = (p: Probe, o: Offer) => withParams(`${p.url}/collections/${o.name}/items`, { f: 'json', limit: '1' })

/** Pola warstwy z typami; pusta lista, gdy serwer ich nie podaje. */
export async function offerFields(p: Probe, o: Offer): Promise<OfferField[]> {
  if (o.fields) return o.fields
  if (p.kind === 'wfs') return schemaFields(await getText(schemaUrl(p, o)), o.name)
  if (p.kind !== 'oapif') return []
  for (const u of o.schemas ?? []) {
    try {
      const list = jsonSchemaFields(JSON.parse(await getText(u)))
      if (list.length) return list
    } catch {
      /* następny dokument albo przykładowy obiekt */
    }
  }
  return sampleFields(JSON.parse(await getText(sampleUrl(p, o))).features?.[0]?.properties ?? {})
}

/** Liczba obiektów i pól warstwy WFS albo kolekcji OGC API; puste pola, gdy serwer ich nie podaje. */
export async function offerStats(p: Probe, o: Offer): Promise<OfferStats> {
  if (p.kind === 'oapif') {
    const j = JSON.parse(await getText(sampleUrl(p, o)))
    return {
      count: typeof j.numberMatched === 'number' ? j.numberMatched : undefined,
      fields: j.features?.[0]?.properties ? Object.keys(j.features[0].properties).length : undefined,
    }
  }
  if (p.kind !== 'wfs') return {}
  const v = p.version ?? '2.0.0'
  const v2 = v.startsWith('2')
  const [hits, schema] = await Promise.allSettled([
    getText(withParams(p.url, { SERVICE: 'WFS', VERSION: v, REQUEST: 'GetFeature', [v2 ? 'TYPENAMES' : 'TYPENAME']: o.name, RESULTTYPE: 'hits' })),
    getText(schemaUrl(p, o)),
  ])
  const out: OfferStats = {}
  if (hits.status === 'fulfilled') {
    const m = /(?:numberMatched|numberOfFeatures)="(\d+)"/.exec(hits.value)
    if (m) out.count = Number(m[1])
  }
  if (schema.status === 'fulfilled') {
    out.fields = schemaFields(schema.value, o.name).filter((f) => !f.geometry).length || undefined
  }
  return out
}
