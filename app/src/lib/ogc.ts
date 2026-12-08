// Odczyt opisu usług OGC (GetCapabilities, /collections) przy dodawaniu usługi po adresie.
// Wynik to lista warstw z układami, w których usługa je udostępnia.
import WMTSCapabilities from 'ol/format/WMTSCapabilities'
import { crsCode, type ServiceKind } from './services'
import { request, type NetResponse } from './net.svelte'
import { fetchAtom, probeCsw, type AtomFeed } from './sources'

export interface Offer {
  /** Identyfikator warstwy w usłudze (WMS: Name, WMTS: Identifier, WFS: typeName, OGC API: id kolekcji). */
  name: string
  title: string
  /** Obsługiwane układy z listy znanych. */
  crs: string[]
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
  infoFormats?: string[]
}

/** Rodzaj usługi zgadnięty z adresu. */
export function guessKind(url: string): ServiceKind {
  const u = url.toLowerCase()
  if (/\{z\}|\{x\}/.test(u)) return 'xyz'
  if (/wmts/.test(u)) return 'wmts'
  if (/wfs/.test(u)) return 'wfs'
  if (/\/collections|ogcapi|\/features/.test(u)) return 'oapif'
  return 'wms'
}

const OGC_PARAMS = new Set(['service', 'request', 'version', 'layers', 'typename', 'typenames', 'acceptversions', 'f'])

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
const corsOf = (url: string) => {
  try {
    return corsByHost.get(new URL(url).host) ?? true
  } catch {
    return true
  }
}

async function getText(url: string): Promise<string> {
  let res: NetResponse
  try {
    res = await request(url, { kind: 'capabilities' })
  } catch (e) {
    throw new ProbeError(`Nie udało się pobrać opisu usługi. ${e instanceof Error ? e.message : ''}`.trim())
  }
  if (!res.ok) throw new ProbeError(`Serwer odpowiedział błędem HTTP ${res.status}.`)
  try {
    corsByHost.set(new URL(url).host, res.cors)
  } catch {
    /* adres względny */
  }
  return res.text
}

function xml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  if (doc.querySelector('parsererror')) throw new ProbeError('Odpowiedź serwera nie jest poprawnym dokumentem XML.')
  const ex = doc.getElementsByTagNameNS('*', 'ExceptionText')[0] ?? doc.getElementsByTagName('ServiceException')[0]
  if (ex) throw new ProbeError(`Serwer zgłosił błąd: ${ex.textContent?.trim()}`)
  return doc
}

/** Dzieci elementu o danej nazwie lokalnej (bez względu na przestrzeń nazw). */
const kids = (el: Element, name: string) => [...el.children].filter((c) => c.localName === name)
const kid = (el: Element, name: string) => kids(el, name)[0]
const text = (el: Element | undefined, name: string) => (el ? (kid(el, name)?.textContent?.trim() ?? '') : '')
const known = (list: string[]) => [...new Set(list.map(crsCode).filter((c): c is string => !!c))]

/** Kolejność obsługiwanych układów: najpierw polskie, potem pozostałe. */
const sortCrs = (list: string[]) => [...list].sort()

function parseWms(doc: Document, url: string): Probe {
  const root = doc.documentElement
  const service = kid(root, 'Service')
  const cap = kid(root, 'Capability')
  if (!cap) throw new ProbeError('To nie jest opis usługi WMS.')
  const offers: Offer[] = []
  const walk = (layer: Element, inherited: string[]) => {
    const own = [...kids(layer, 'CRS'), ...kids(layer, 'SRS')].flatMap((e) => (e.textContent ?? '').split(/\s+/))
    const crs = [...new Set([...inherited, ...known(own)])]
    const name = text(layer, 'Name')
    if (name) offers.push({ name, title: text(layer, 'Title') || name, crs: sortCrs(crs) })
    for (const sub of kids(layer, 'Layer')) walk(sub, crs)
  }
  for (const l of kids(cap, 'Layer')) walk(l, [])
  const getMap = kid(kid(cap, 'Request') ?? cap, 'GetMap')
  const formats = getMap ? kids(getMap, 'Format').map((f) => f.textContent?.trim()) : []
  const info = kid(kid(cap, 'Request') ?? cap, 'GetFeatureInfo')
  const infoFormats = info ? kids(info, 'Format').map((f) => f.textContent?.trim() ?? '') : []
  return {
    kind: 'wms',
    url,
    title: text(service, 'Title') || 'Usługa WMS',
    offers,
    cors: corsOf(url),
    format: formats.includes('image/png') || !formats.includes('image/jpeg') ? 'image/png' : 'image/jpeg',
    infoFormats,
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
      if (!caps?.Contents?.Layer) throw new ProbeError('To nie jest opis usługi WMTS.')
      return caps
    })()
    p.catch(() => wmtsCache.delete(url))
    wmtsCache.set(url, p)
  }
  return p
}

/** Zestawy macierzy kafli warstwy: kod EPSG → identyfikator zestawu. */
export function wmtsMatrixSets(caps: WmtsCaps, layer: string): Record<string, string> {
  const l = caps.Contents.Layer.find((x: WmtsCaps) => x.Identifier === layer)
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
  }))
  return { kind: 'wmts', url, title: caps.ServiceIdentification?.Title || 'Usługa WMTS', offers, cors: corsOf(url) }
}

function parseWfs(doc: Document, url: string): Probe {
  const root = doc.documentElement
  const list = kid(root, 'FeatureTypeList')
  if (!list) throw new ProbeError('To nie jest opis usługi WFS.')
  const offers = kids(list, 'FeatureType').map((ft) => {
    const crs = ['DefaultCRS', 'OtherCRS', 'DefaultSRS', 'OtherSRS', 'SRS'].flatMap((n) =>
      kids(ft, n).map((e) => e.textContent ?? ''),
    )
    const name = text(ft, 'Name')
    return { name, title: text(ft, 'Title') || name, crs: sortCrs(known(crs)) }
  })
  // Format GeoJSON: parametr outputFormat operacji GetFeature albo lista formatów warstw.
  const values = [...doc.getElementsByTagNameNS('*', 'Value'), ...doc.getElementsByTagNameNS('*', 'Format')].map(
    (v) => v.textContent?.trim() ?? '',
  )
  const json = values.find((v) => /json/i.test(v))
  const ident = kid(root, 'ServiceIdentification') ?? kid(root, 'Service')
  return {
    kind: 'wfs',
    url,
    title: text(ident, 'Title') || 'Usługa WFS',
    offers,
    cors: true,
    version: root.getAttribute('version') ?? '2.0.0',
    outputFormat: json,
  }
}

interface Collection {
  id: string
  title?: string
  crs?: string[]
}

async function probeOapif(url: string): Promise<Probe> {
  const clean = url.replace(/\/items\/?$/, '').replace(/\/$/, '')
  const one = /\/collections\/[^/]+$/.test(clean)
  const json = async (u: string) => {
    try {
      return JSON.parse(await getText(withParams(u, { f: 'json' })))
    } catch (e) {
      if (e instanceof ProbeError) throw e
      throw new ProbeError('Odpowiedź serwera nie jest opisem OGC API Features (JSON).')
    }
  }
  const base = one ? clean.replace(/\/collections\/[^/]+$/, '') : clean.replace(/\/collections$/, '')
  const cols: Collection[] = one ? [await json(clean)] : ((await json(`${base}/collections`)).collections ?? [])
  if (!cols.length || !cols[0].id) throw new ProbeError('Usługa nie udostępnia żadnej kolekcji obiektów.')
  return {
    kind: 'oapif',
    url: base,
    title: one ? cols[0].title || cols[0].id : 'OGC API Features',
    // Obiekty pobieramy zawsze w WGS 84 (CRS84), więc każda kolekcja jest dostępna w każdym układzie.
    offers: cols.map((c) => ({ name: c.id, title: c.title || c.id, crs: ['EPSG:4326'] })),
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
    if (!res.ok) throw new ProbeError(`Serwer kafli odpowiedział błędem HTTP ${res.status}.`)
    cors = res.cors
  } catch (e) {
    if (e instanceof ProbeError) throw e
    cors = false
  }
  return { kind: 'xyz', url: url.trim(), title: new URL(tile).hostname, offers: [], cors }
}

/** Pobiera i odczytuje opis usługi. Rzuca `ProbeError` z wyjaśnieniem po polsku. */
export async function probe(kind: ServiceKind, raw: string): Promise<Probe> {
  if (kind === 'xyz') {
    if (!/\{z\}/.test(raw) || !/\{x\}/.test(raw)) throw new ProbeError('Adres kafli musi zawierać {z}, {x} i {y}.')
    return probeXyz(raw)
  }
  let url: string
  try {
    url = baseUrl(new URL(raw.trim()).toString())
  } catch {
    throw new ProbeError('To nie jest poprawny adres (np. https://…).')
  }
  if (kind === 'wmts') return probeWmts(url)
  if (kind === 'oapif') return probeOapif(url)
  const service = kind === 'wms' ? 'WMS' : 'WFS'
  const params: Record<string, string> = { SERVICE: service, REQUEST: 'GetCapabilities' }
  if (kind === 'wms') params.VERSION = '1.3.0'
  const doc = xml(await getText(withParams(url, params)))
  return kind === 'wms' ? parseWms(doc, url) : parseWfs(doc, url)
}

// --- Tryb Auto (jak w Power OGC): jedno pole, wszystkie rodzaje sprawdzane równolegle ---

export type AutoKind = ServiceKind | 'atom' | 'csw'

export const AUTO_LABEL: Record<AutoKind, string> = {
  wms: 'WMS',
  wmts: 'WMTS',
  xyz: 'Kafle XYZ',
  wfs: 'WFS',
  oapif: 'OGC API Features',
  atom: 'ATOM',
  csw: 'Katalog CSW',
}

export type AutoFound =
  | { kind: ServiceKind; probe: Probe }
  | { kind: 'atom'; feed: AtomFeed }
  | { kind: 'csw'; title: string; url: string }

export interface AutoResult {
  found: AutoFound[]
  failed: { kind: AutoKind; error: string }[]
}

/** Rodzaj wskazany wprost w adresie (parametr SERVICE, szablon kafli albo kanał ATOM). */
function explicitKind(url: string): AutoKind | null {
  if (/\{z\}/i.test(url) && /\{x\}/i.test(url)) return 'xyz'
  const s = /[?&]service=(\w+)/i.exec(url)?.[1]?.toLowerCase()
  if (s === 'wms' || s === 'wmts' || s === 'wfs' || s === 'csw') return s
  return null
}

/** Sprawdza adres jako każdy rodzaj źródła naraz; zwraca znalezione i powody braku pozostałych. */
export async function probeAuto(url: string): Promise<AutoResult> {
  const only = explicitKind(url)
  const kinds: AutoKind[] = only ? [only] : ['wms', 'wmts', 'wfs', 'oapif', 'atom', 'csw']
  const settled = await Promise.allSettled(
    kinds.map(async (kind): Promise<AutoFound> => {
      if (kind === 'atom') return { kind, feed: await fetchAtom(url.trim()) }
      if (kind === 'csw') return { kind, title: await probeCsw(url), url: url.trim() }
      return { kind, probe: await probe(kind, url) }
    }),
  )
  const found: AutoFound[] = []
  const failed: AutoResult['failed'] = []
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') found.push(s.value)
    else failed.push({ kind: kinds[i], error: s.reason instanceof Error ? s.reason.message : String(s.reason) })
  })
  return { found, failed }
}
