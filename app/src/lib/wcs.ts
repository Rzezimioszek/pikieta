// WCS 2.0 (usługa danych rastrowych): opis usługi, opis pokrycia i pobranie wycinka do pliku.
// Pikieta nie wyświetla rastrów, więc wynik (GeoTIFF, siatka ASCII) trafia tylko na dysk.
import { T } from './i18n'
import { transformExtent } from 'ol/proj'
import { baseUrl } from './ogc'
import { crsCode } from './services'
import { request, type RequestOptions } from './net.svelte'

export interface Coverage {
  id: string
  title: string
  /** Zasięg w WGS 84 `[zachód, południe, wschód, północ]`. */
  bbox?: number[]
}

export interface WcsService {
  url: string
  title: string
  coverages: Coverage[]
  formats: string[]
}

export interface CoverageInfo {
  /** Układ pokrycia, np. `EPSG:2180`; `null`, gdy spoza znanych układów. */
  crs: string | null
  /** Etykiety osi do parametru SUBSET, w kolejności: oś wschodnia, oś północna. */
  east: string
  north: string
  /** Wielkość komórki w jednostkach układu (z `offsetVector`). */
  cell: number | null
  formats: string[]
}

const kids = (el: Element, name: string) => [...el.children].filter((c) => c.localName === name)
const kid = (el: Element | undefined, name: string) => (el ? kids(el, name)[0] : undefined)
const txt = (el: Element | undefined, name: string) => kid(el, name)?.textContent?.trim() ?? ''
const all = (doc: Document | Element, name: string) => [...doc.getElementsByTagNameNS('*', name)]

function withParams(url: string, params: Record<string, string>, extra: [string, string][] = []): string {
  const u = new URL(url)
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  for (const [k, v] of extra) u.searchParams.append(k, v)
  return u.toString()
}

function xml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  if (doc.querySelector('parsererror')) throw new Error(T('Odpowiedź serwera nie jest poprawnym dokumentem XML.'))
  const ex = all(doc, 'ExceptionText')[0]
  if (ex) throw new Error(T('Serwer zgłosił błąd: {0}', ex.textContent?.trim()))
  return doc
}

/** Rozpoznaje WCS 2.0 po opisie usługi. Rzuca wyjątek, gdy to nie WCS. */
export async function probeWcs(url: string, signal?: AbortSignal): Promise<WcsService> {
  const clean = baseUrl(url)
  const res = await request(withParams(clean, { SERVICE: 'WCS', REQUEST: 'GetCapabilities' }), { kind: 'capabilities', signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const doc = xml(res.text)
  const root = doc.documentElement
  if (root.localName !== 'Capabilities' || !/wcs/i.test(root.namespaceURI ?? '')) throw new Error(T('To nie jest opis usługi WCS.'))
  const coverages = all(doc, 'CoverageSummary').map((c) => {
    const box = kid(c, 'WGS84BoundingBox')
    const lo = txt(box, 'LowerCorner').split(/\s+/).map(Number)
    const up = txt(box, 'UpperCorner').split(/\s+/).map(Number)
    const bbox = box && [...lo, ...up].length === 4 && [...lo, ...up].every(Number.isFinite) ? [lo[0], lo[1], up[0], up[1]] : undefined
    const id = txt(c, 'CoverageId') || txt(c, 'Identifier')
    return { id, title: txt(c, 'Title') || id, bbox }
  })
  if (!coverages.length) throw new Error(T('Usługa WCS nie udostępnia żadnego pokrycia.'))
  const formats = all(doc, 'formatSupported').map((f) => f.textContent?.trim() ?? '').filter(Boolean)
  const ident = all(doc, 'ServiceIdentification')[0]
  return { url: clean, title: txt(ident, 'Title') || T('Usługa WCS'), coverages, formats }
}

const EAST = /^(x|e|east|easting|lon|long|longitude)$/i
const NORTH = /^(y|n|north|northing|lat|latitude)$/i

/** DescribeCoverage: układ, etykiety osi i wielkość komórki. */
export async function describeCoverage(url: string, id: string, signal?: AbortSignal): Promise<CoverageInfo> {
  const res = await request(withParams(url, { SERVICE: 'WCS', VERSION: '2.0.1', REQUEST: 'DescribeCoverage', COVERAGEID: id }), {
    kind: 'capabilities',
    signal,
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const doc = xml(res.text)
  const env = all(doc, 'Envelope')[0]
  const srs = env?.getAttribute('srsName') ?? ''
  const labels = (env?.getAttribute('axisLabels') ?? '').split(/\s+/).filter(Boolean)
  const crs = crsCode(srs)
  // Etykiety z opisu; bez nich zakładamy x (wschód) i y (północ), jak w MapServerze.
  const east = labels.find((l) => EAST.test(l)) ?? 'x'
  const north = labels.find((l) => NORTH.test(l)) ?? 'y'
  const steps = all(doc, 'offsetVector')
    .flatMap((v) => (v.textContent ?? '').trim().split(/\s+/).map(Number))
    .map(Math.abs)
    .filter((n) => n > 0)
  const formats = all(doc, 'nativeFormat').map((f) => f.textContent?.trim() ?? '').filter(Boolean)
  return { crs, east, north, cell: steps.length ? Math.min(...steps) : null, formats }
}

/** Zasięg `[minE, minN, maxE, maxN]` z układu `from` w układzie pokrycia. */
export const toCoverageCrs = (extent: number[], from: string, to: string) =>
  from === to ? extent : transformExtent(extent, from, to)

/** Adres GetCoverage dla wycinka w układzie pokrycia (`extent` jako wschód, północ). */
export function coverageUrl(url: string, id: string, info: CoverageInfo, extent: number[], format: string): string {
  const r = (v: number) => String(Math.round(v * 100) / 100)
  return withParams(url, { SERVICE: 'WCS', VERSION: '2.0.1', REQUEST: 'GetCoverage', COVERAGEID: id, FORMAT: format }, [
    ['SUBSET', `${info.east}(${r(extent[0])},${r(extent[2])})`],
    ['SUBSET', `${info.north}(${r(extent[1])},${r(extent[3])})`],
  ])
}

/** Liczba komórek wycinka (do ostrzeżenia przed dużym plikiem). */
export const cellCount = (extent: number[], cell: number | null) =>
  cell ? Math.round(((extent[2] - extent[0]) / cell) * ((extent[3] - extent[1]) / cell)) : null

/** Rozszerzenie pliku dla formatu WCS. */
export function extensionOf(format: string): string {
  const f = format.toLowerCase()
  if (f.includes('tiff')) return 'tif'
  if (f.includes('aaigrid') || f.includes('ascii')) return 'asc'
  if (f.includes('png')) return 'png'
  if (f.includes('jpeg')) return 'jpg'
  if (f.includes('netcdf')) return 'nc'
  return 'dat'
}

/**
 * Część z danymi z odpowiedzi `multipart/*` (MapServer dokłada tak plik `.prj` do siatki ASCII):
 * pierwsza część z typem formatu, a bez niego pierwsza nie-XML.
 */
export function multipartData(data: Uint8Array, contentType: string, format: string): Uint8Array {
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1]
  // Bajty jako tekst 1:1 (latin1), żeby szukać granic i nagłówków bez psucia danych binarnych.
  const s = Array.from(data.subarray(0, Math.min(data.length, 4096)), (b) => String.fromCharCode(b)).join('')
  const mark = boundary ? `--${boundary}` : /^\s*(--\S+)/.exec(s)?.[1]
  if (!mark) return data
  const full = new TextDecoder('latin1').decode(data)
  const parts = full.split(mark).slice(1)
  let offset = full.indexOf(mark) + mark.length
  const found: { type: string; start: number; end: number }[] = []
  for (const p of parts) {
    const headEnd = p.search(/\r?\n\r?\n/)
    if (headEnd > 0) {
      const head = p.slice(0, headEnd)
      const sep = /\r?\n\r?\n/.exec(p.slice(headEnd))![0].length
      const type = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1]?.trim() ?? ''
      const body = p.slice(headEnd + sep).replace(/\r?\n$/, '')
      found.push({ type, start: offset + headEnd + sep, end: offset + headEnd + sep + body.length })
    }
    offset += p.length + mark.length
  }
  const pick = found.find((f) => f.type.toLowerCase() === format.toLowerCase()) ?? found.find((f) => !/xml/i.test(f.type))
  return pick ? data.subarray(pick.start, pick.end) : data
}

/** Pobiera wycinek pokrycia jako bajty pliku. Rzuca wyjątek z wyjaśnieniem. */
export async function fetchCoverage(url: string, service: string, format: string, signal?: AbortSignal, onprogress?: RequestOptions['onprogress']): Promise<Uint8Array> {
  const res = await request(url, { kind: 'other', service, signal, binary: true, onprogress })
  if (!res.ok) throw new Error(T('Usługa odpowiedziała błędem HTTP {0}. Szczegóły w debugerze usług.', res.status))
  if (/xml/i.test(res.contentType)) {
    const ex = /<(?:\w+:)?ExceptionText>([\s\S]*?)<\//.exec(res.text)?.[1]?.trim()
    throw new Error(ex ? T('Usługa zgłosiła błąd: {0}', ex) : T('Usługa zwróciła XML zamiast danych. Szczegóły w debugerze usług.'))
  }
  const data = res.data ?? new Uint8Array()
  return /multipart/i.test(res.contentType) ? multipartData(data, res.contentType, format) : data
}
