// Wyszukiwarka nad mapą: działka (ULDK, po identyfikatorze albo „obręb numer”), jednostka (TERYT, ULDK),
// adres albo miejscowość (UUG GUGiK). Wszystkie usługi wysyłają nagłówki CORS, więc działa też
// w przeglądarce. Geometria wyników w EPSG:2180 jako WKT (wschód, północ).
import { T } from './i18n'
import { findUnit } from './pl/gugik.svelte'
import { POLAND } from './poland'
import { request } from './net.svelte'

export interface SearchHit {
  kind: 'działka' | 'jednostka' | 'adres' | 'miejscowość' | 'arkusz' | 'miejsce'
  title: string
  detail: string
  /** WKT w EPSG:2180 (obrys działki albo punkt adresu); `null` dla jednostki. */
  wkt: string | null
  /** Zasięg `[minE, minN, maxE, maxN]` w EPSG:2180. */
  extent: number[]
  /** Punkt (wschód, północ) w EPSG:2180, gdy wynik jest punktem. */
  point?: [number, number]
  /** Układ geometrii wyniku. */
  crs?: string
  /** Identyfikator, np. numer działki albo adresu (dla punktu projektu). */
  id: string
}

const ULDK = 'https://uldk.gugik.gov.pl/'
const UUG = 'https://services.gugik.gov.pl/uug/'

const withQuery = (base: string, params: Record<string, string>) => {
  const u = new URL(base)
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  return u.toString()
}

/** Wiersze odpowiedzi ULDK po wierszu stanu (`0`, liczba wyników albo `-1 opis`). */
async function uldkLines(params: Record<string, string>, signal?: AbortSignal): Promise<string[]> {
  const res = await request(withQuery(ULDK, params), { kind: 'features', service: T('ULDK: wyszukiwanie'), signal })
  if (!res.ok) throw new Error(`ULDK: HTTP ${res.status}`)
  const lines = res.text.trim().split(/\r?\n/)
  if (lines[0].trim().startsWith('-1')) return []
  return lines.slice(1).filter((l) => l.trim())
}

/** Zasięg z WKT (wszystkie pary liczb). */
function wktExtent(wkt: string): number[] {
  const nums = (wkt.replace(/^SRID=\d+;/, '').match(/-?\d+(\.\d+)?/g) ?? []).map(Number)
  const e = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i + 1 < nums.length; i += 2) {
    e[0] = Math.min(e[0], nums[i])
    e[1] = Math.min(e[1], nums[i + 1])
    e[2] = Math.max(e[2], nums[i])
    e[3] = Math.max(e[3], nums[i + 1])
  }
  return e
}

/** Działka po pełnym identyfikatorze (z obrysem). */
async function parcelById(id: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const lines = await uldkLines({ request: 'GetParcelById', id, result: 'geom_wkt,teryt,commune,region,parcel', srid: '2180' }, signal)
  return lines.map((l) => {
    const [wkt, teryt, commune, region, parcel] = l.split('|')
    return { kind: 'działka', title: T('Działka {0}', parcel || teryt), detail: T('obręb {0}, {1} · {2}', region, commune, teryt), wkt, extent: wktExtent(wkt), id: parcel || teryt }
  })
}

/** Działki po „obręb numer” (np. „Sułkowice 374/3”); obrysy doczytywane po identyfikatorze. */
async function parcelsByName(q: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const lines = await uldkLines({ request: 'GetParcelByIdOrNr', id: q, result: 'teryt', srid: '2180' }, signal)
  const ids = lines.map((l) => l.split('|')[0]).slice(0, 10)
  return (await Promise.all(ids.map((id) => parcelById(id, signal).catch(() => [])))).flat()
}

/** Adresy i miejscowości z UUG (punkt w EPSG:2180). */
async function addresses(q: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const res = await request(withQuery(UUG, { request: 'GetAddress', address: q }), { kind: 'features', service: T('UUG: geokodowanie'), signal })
  if (!res.ok) return []
  let doc: { type?: string; results?: Record<string, Record<string, string | null>> | null }
  try {
    doc = JSON.parse(res.text)
  } catch {
    return []
  }
  return Object.values(doc.results ?? {}).map((r) => {
    const e = Number(r.x)
    const n = Number(r.y)
    const city = doc.type === 'city'
    const street = [r.street, r.number].filter(Boolean).join(' ')
    const title = city ? String(r.city) : street || String(r.city)
    const where = city ? [r.commune && T('gm. {0}', r.commune), r.county && T('pow. {0}', r.county), r.voivodeship].filter(Boolean).join(', ') : [r.code, r.city].filter(Boolean).join(' ')
    const d = city ? 1500 : 60
    return {
      kind: city ? 'miejscowość' : 'adres',
      title,
      detail: where,
      wkt: `POINT(${e} ${n})`,
      extent: [e - d, n - d, e + d, n + d],
      point: [e, n] as [number, number],
      id: r.number ? `${r.street ?? r.city} ${r.number}` : String(r.city ?? ''),
    }
  })
}

/** Dowolne miejsce na świecie (Nominatim, OpenStreetMap): jedno zapytanie na zatwierdzone wyszukiwanie. */
async function worldwide(q: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const url = withQuery('https://nominatim.openstreetmap.org/search', { format: 'jsonv2', limit: '10', q })
  const res = await request(url, { kind: 'features', service: 'Nominatim (OpenStreetMap)', signal })
  if (!res.ok) throw new Error(`Nominatim: HTTP ${res.status}`)
  const list = JSON.parse(res.text) as { display_name: string; name?: string; lat: string; lon: string; boundingbox: string[] }[]
  return list.map((r) => {
    const [s, n, w, e] = r.boundingbox.map(Number)
    const at: [number, number] = [Number(r.lon), Number(r.lat)]
    const title = r.name || r.display_name.split(',')[0]
    return { kind: 'miejscowość', title, detail: r.display_name, wkt: `POINT(${at[0]} ${at[1]})`, extent: [w, s, e, n], point: at, crs: 'EPSG:4326', id: title }
  })
}

const TERYT = /^(\d{2}|\d{4}|\d{7}|\d{6}_\d|\d{6}_\d\.\d{4})$/
/** Początek godła arkusza mapy; pełną budowę sprawdza `parseSheet`. */
const SHEET = /^([MN][\s-]+3[3-5]([\s-]|$)|[1-8](\d\d)?\.\d{3}(\.|$))/i
const PARCEL_ID = /^\d{6}_\d\.\d{4}\.\S+$/

/** Wyniki wyszukiwania; rodzaj zapytania rozpoznany po zapisie. */
export async function search(query: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const q = query.trim()
  if (!q) return []
  if (!POLAND) return worldwide(q, signal)
  if (SHEET.test(q)) {
    const h = await (await import('./pl/sheetlayer')).sheetHit(q)
    if (h) return [h]
  }
  if (PARCEL_ID.test(q)) return parcelById(q, signal)
  if (TERYT.test(q)) {
    const u = await findUnit(q, signal)
    const [n0, e0, n1, e1] = u.bbox
    return [{ kind: 'jednostka', title: `${u.name || u.kind}`, detail: `${u.kind} · ${u.teryt}`, wkt: null, extent: [e0, n0, e1, n1], id: u.teryt }]
  }
  // „obręb numer”: numer działki na końcu (cyfry, opcjonalnie z ukośnikiem).
  if (/\s\d+(\/\d+)?$/.test(q) && !/,/.test(q)) {
    const [parcels, addr] = await Promise.all([parcelsByName(q, signal).catch(() => []), addresses(q, signal)])
    return [...parcels, ...addr]
  }
  return addresses(q, signal)
}

/** Stan wyszukiwarki (wynik pokazany na mapie). */
export const searchState = $state<{ hit: SearchHit | null }>({ hit: null })
