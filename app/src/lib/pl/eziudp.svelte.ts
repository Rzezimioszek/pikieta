// Usługi powiatów i gmin z ewidencji zbiorów i usług danych przestrzennych (EZiUDP),
// jak wtyczka QGIS Power EZiUDP: wyszukiwanie po TERYT, organie i zbiorze, TERYT z kliknięcia na mapie,
// kopia całej listy na urządzeniu do pracy bez sieci.
import { T } from '../i18n'
import { transform } from 'ol/proj'
import { unitsAtPoint } from './gugik.svelte'
import { request } from '../net.svelte'

/** Lista w JSON, z nagłówkiem CORS (strona `index.php` go nie ma). Bez parametrów zwraca wszystkie zbiory. */
export const EZIUDP = 'https://integracja.gugik.gov.pl/eziudp/api.php'

export interface ServiceLink {
  url: string
  /** Rodzaj z adresu (parametr SERVICE albo ścieżka). */
  kind: 'wms' | 'wmts' | 'wfs' | 'atom' | 'csw' | 'other'
}

export interface Dataset {
  idiip: string
  organ: string
  zbior: string
  teryt: string
  obszar: string
  temat: string
  przegladania: ServiceLink[]
  pobierania: ServiceLink[]
  wyszukiwania: ServiceLink[]
}

export interface Query {
  teryt: string
  rodzaj: '' | 'centralne' | 'wojewodztwa' | 'powiaty' | 'gminy'
  organ: string
  zbior: string
  temat: string
  usluga: '' | 'wyszukiwania' | 'przegladania' | 'pobierania' | 'przeksztalcania' | 'uruchamiania'
}

export const RODZAJE: [Query['rodzaj'], string][] = [
  ['', T('wszystkie')],
  ['centralne', T('jednostki centralne')],
  ['wojewodztwa', T('województwa')],
  ['powiaty', 'powiaty'],
  ['gminy', 'gminy'],
]

export const TEMATY: [string, string][] = [
  ['1.4', T('Jednostki administracyjne')],
  ['1.5', T('Adresy')],
  ['1.6', T('Działki ewidencji gruntów')],
  ['1.7', T('Sieci transportowe')],
  ['1.8', T('Hydrografia')],
  ['1.9', T('Obszary chronione')],
  ['2.1', T('Ukształtowanie terenu')],
  ['2.2', T('Użytkowanie ziemi')],
  ['2.3', T('Ortoobrazy')],
  ['2.4', T('Geologia')],
  ['3.2', T('Budynki')],
  ['3.4', T('Zagospodarowanie przestrzenne')],
  ['3.6', T('Usługi użyteczności publicznej')],
  ['3.11', T('Strefy ograniczone i regulacyjne')],
  ['3.12', T('Strefy zagrożenia naturalnego')],
]

/** Zbiór w odpowiedzi API (tylko używane pola). */
interface ApiItem {
  idiip: string
  teryt: string
  zbior: string
  organ: string
  obszar: string
  kody: string[]
  uslugi: Partial<Record<'przegladania' | 'pobierania' | 'wyszukiwania', string[]>>
}

const KINDS = ['wms', 'wmts', 'wfs', 'atom', 'csw'] as const

/**
 * Adres usługi z wpisu API: `WMS=https://…` albo sam adres, wtedy o rodzaju decyduje kategoria.
 * Brakujące SERVICE i REQUEST są dopisywane, tak jak w odnośnikach na stronie EZiUDP.
 */
function serviceLink(entry: string, fallback: 'WMS' | 'WFS' | 'CSW'): ServiceLink | null {
  const m = /^(?:(\w+)=)?(https?:\/\/.+)$/i.exec(entry.trim())
  if (!m) return null
  let url = m[2]
  const service = (m[1] ?? (/atom|\.xml$/i.test(url) ? 'ATOM' : fallback)).toUpperCase()
  const kind = KINDS.find((k) => k === service.toLowerCase()) ?? 'other'
  if (kind === 'atom') return { url, kind }
  const add = (name: string, value: string) => {
    if (new RegExp(`[?&]${name}=`, 'i').test(url)) return
    url += `${/[?&]$/.test(url) ? '' : url.includes('?') ? '&' : '?'}${name}=${value}`
  }
  add('service', service)
  add('request', 'GetCapabilities')
  return { url, kind }
}

const links = (list: string[] | undefined, fallback: 'WMS' | 'WFS' | 'CSW') =>
  (list ?? []).map((x) => serviceLink(x, fallback)).filter((x) => x !== null)

/** Zbiory z odpowiedzi API; wyjątek, gdy odpowiedź nie jest listą EZiUDP. */
export function parseList(text: string): Dataset[] {
  let data: ApiItem[] | undefined
  try {
    data = (JSON.parse(text) as { data?: ApiItem[] }).data
  } catch {
    /* nie JSON: komunikat niżej */
  }
  if (!Array.isArray(data)) throw new Error(T('EZiUDP odpowiedział w nieznanym formacie.'))
  return data.map((d) => ({
    idiip: d.idiip ?? '',
    organ: d.organ ?? '',
    zbior: d.zbior ?? '',
    teryt: d.teryt ?? '',
    obszar: d.obszar ?? '',
    temat: (d.kody ?? []).join(','),
    przegladania: links(d.uslugi?.przegladania, 'WMS'),
    pobierania: links(d.uslugi?.pobierania, 'WFS'),
    wyszukiwania: links(d.uslugi?.wyszukiwania, 'CSW'),
  }))
}

function searchUrl(q: Query): string {
  const u = new URL(EZIUDP)
  u.searchParams.set('teryt', q.teryt.trim())
  u.searchParams.set('rodzaj', q.rodzaj)
  u.searchParams.set('nazwa', q.organ.trim())
  u.searchParams.set('zbior', q.zbior.trim())
  u.searchParams.set('temat', q.temat)
  u.searchParams.set('usluga', q.usluga)
  u.searchParams.set('adres', '')
  return u.toString()
}

const TERYT_LEN: Record<Exclude<Query['rodzaj'], ''>, (t: string) => boolean> = {
  centralne: (t) => t === '' || t === '0' || /^[A-Za-z]/.test(t),
  wojewodztwa: (t) => t.length === 2,
  powiaty: (t) => t.length === 4,
  gminy: (t) => t.length === 8,
}
const fold = (s: string) => s.toLocaleLowerCase('pl').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l')

/** Filtr kopii offline tak jak w wyszukiwarce EZiUDP (TERYT od początku, teksty bez polskich znaków). */
export function filterOffline(list: Dataset[], q: Query): Dataset[] {
  const organ = fold(q.organ.trim())
  const zbior = fold(q.zbior.trim())
  const teryt = q.teryt.trim()
  return list.filter(
    (d) =>
      (!teryt || d.teryt.startsWith(teryt)) &&
      (!q.rodzaj || TERYT_LEN[q.rodzaj](d.teryt)) &&
      (!organ || fold(d.organ).includes(organ)) &&
      (!zbior || fold(d.zbior).includes(zbior)) &&
      (!q.temat || d.temat.split(',').includes(q.temat)) &&
      (!q.usluga || (q.usluga === 'przegladania' ? d.przegladania.length : q.usluga === 'pobierania' ? d.pobierania.length : q.usluga === 'wyszukiwania' ? d.wyszukiwania.length : true)),
  )
}

// --- Kopia na urządzeniu (IndexedDB) ---

const DB = 'pikieta-eziudp'
const STORE = 'lista'

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE)
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const r = db.transaction(STORE).objectStore(STORE).get(key)
    r.onsuccess = () => resolve(r.result as T | undefined)
    r.onerror = () => reject(r.error)
  })
}

async function idbPut(key: string, value: unknown): Promise<void> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(value, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

interface Offline {
  saved: number
  list: Dataset[]
}

let offlineCache: Offline | null = null

async function offline(): Promise<Offline | null> {
  if (!offlineCache) offlineCache = (await idbGet<Offline>('all').catch(() => undefined)) ?? null
  return offlineCache
}

/** Data zapisanej kopii (ms) albo `null`. */
export async function offlineDate(): Promise<number | null> {
  return (await offline())?.saved ?? null
}

/** Pobiera całą listę EZiUDP (ok. 9 MB JSON, 12 tys. zbiorów) i zapisuje ją na urządzeniu. */
export async function saveOffline(): Promise<number> {
  const res = await request(EZIUDP, { kind: 'other', service: T('EZiUDP: cała lista') })
  if (!res.ok) throw new Error(T('EZiUDP odpowiedział błędem HTTP {0}.', res.status))
  const list = parseList(res.text)
  if (list.length === 0) throw new Error(T('EZiUDP zwrócił pustą listę.'))
  offlineCache = { saved: Date.now(), list }
  await idbPut('all', offlineCache)
  return list.length
}

export interface SearchResult {
  items: Dataset[]
  /** Wynik z kopii na urządzeniu (data zapisu), bo EZiUDP nie odpowiedział. */
  offline: number | null
  /** Powód przejścia na kopię. */
  reason?: string
}

/** Szuka w EZiUDP; bez odpowiedzi serwera szuka w kopii na urządzeniu, jeśli jest. */
export async function search(q: Query, signal?: AbortSignal): Promise<SearchResult> {
  let reason: string
  try {
    const res = await request(searchUrl(q), { kind: 'other', service: T('EZiUDP: wyszukiwanie'), signal })
    if (res.ok) return { items: parseList(res.text), offline: null }
    reason = T('EZiUDP odpowiedział błędem HTTP {0}.', res.status)
  } catch (e) {
    if (signal?.aborted) throw e
    reason = e instanceof Error ? e.message : String(e)
  }
  const copy = await offline()
  if (!copy) {
    throw new Error(T('{0} Zapisz listę na urządzeniu, żeby szukać bez sieci.', reason))
  }
  return { items: filterOffline(copy.list, q), offline: copy.saved, reason }
}

// --- TERYT z punktu (ULDK) ---

export interface PlaceUnits {
  gmina: { teryt: string; name: string }
  powiat: string
  wojewodztwo: string
}

/** Gmina, powiat i województwo w punkcie mapy (OpenLayers `[wschód, północ]` w układzie `crs`). */
export async function unitsAt(coord: number[], crs: string, signal?: AbortSignal): Promise<PlaceUnits> {
  const [e, n] = transform(coord, crs, 'EPSG:2180')
  const u = await unitsAtPoint(e, n, signal)
  return { gmina: { teryt: u.gmina, name: u.name }, powiat: u.powiat, wojewodztwo: u.wojewodztwo }
}

// --- Odnośniki zewnętrzne ---

export const geoportalPreview = (wms: string) =>
  `https://mapy.geoportal.gov.pl/imap/Imgp_2.html?SRS=2180&resources=map:wms@${wms.split('?')[0]}`

/** Walidator usług GUGiK; `dane` to skrót zbioru z nawiasu w nazwie, np. „(EGiB)”. */
export function validatorUrl(url: string, kind: 'wms' | 'wfs', teryt: string, zbior: string): string {
  const dane = /\(([^)]+)\)/.exec(zbior)?.[1] ?? ''
  const u = new URL('https://walidator.gugik.gov.pl/service')
  u.searchParams.set('url', url.split('?')[0])
  u.searchParams.set('typ', kind)
  if (dane) u.searchParams.set('dane', dane)
  u.searchParams.set('teryt', teryt)
  return u.toString()
}

export const cardUrl = (idiip: string) => `${EZIUDP}?idiip=${encodeURIComponent(idiip)}`

/** Stan okna (żyje dłużej niż widok). */
export const eziudp = $state({
  /** Wybrany zbiór i rozwinięte parametry wyszukiwania. */
  picked: '',
  wider: false,
  query: { teryt: '', rodzaj: '', organ: '', zbior: '', temat: '', usluga: '' } as Query,
  results: [] as Dataset[],
  searched: false,
  offline: null as number | null,
  reason: '',
  busy: false,
  error: '',
  picking: false,
  place: null as PlaceUnits | null,
})
