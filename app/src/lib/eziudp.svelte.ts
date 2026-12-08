// Usługi powiatów i gmin z ewidencji zbiorów i usług danych przestrzennych (EZiUDP),
// jak wtyczka QGIS Power EZiUDP: wyszukiwanie po TERYT, organie i zbiorze, TERYT z kliknięcia na mapie,
// kopia całej listy na urządzeniu do pracy bez sieci.
import { transform } from 'ol/proj'
import { nativeHttp, request } from './net.svelte'

export const EZIUDP = 'https://integracja.gugik.gov.pl/eziudp/index.php'
const PRG = 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/PRG/WFS/AdministrativeBoundaries'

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
  ['', 'wszystkie'],
  ['centralne', 'jednostki centralne'],
  ['wojewodztwa', 'województwa'],
  ['powiaty', 'powiaty'],
  ['gminy', 'gminy'],
]

export const TEMATY: [string, string][] = [
  ['1.4', 'Jednostki administracyjne'],
  ['1.5', 'Adresy'],
  ['1.6', 'Działki ewidencji gruntów'],
  ['1.7', 'Sieci transportowe'],
  ['1.8', 'Hydrografia'],
  ['1.9', 'Obszary chronione'],
  ['2.1', 'Ukształtowanie terenu'],
  ['2.2', 'Użytkowanie ziemi'],
  ['2.3', 'Ortoobrazy'],
  ['2.4', 'Geologia'],
  ['3.2', 'Budynki'],
  ['3.4', 'Zagospodarowanie przestrzenne'],
  ['3.6', 'Usługi użyteczności publicznej'],
  ['3.11', 'Strefy ograniczone i regulacyjne'],
  ['3.12', 'Strefy zagrożenia naturalnego'],
]

function linkKind(url: string): ServiceLink['kind'] {
  const s = /[?&]service=(\w+)/i.exec(url)?.[1]?.toLowerCase()
  if (s === 'wms' || s === 'wmts' || s === 'wfs' || s === 'csw') return s
  if (/wmts/i.test(url)) return 'wmts'
  if (/atom|\.xml$/i.test(url)) return 'atom'
  if (/wfs/i.test(url)) return 'wfs'
  if (/wms/i.test(url)) return 'wms'
  return 'other'
}

const links = (cell: Element | undefined): ServiceLink[] =>
  [...(cell?.querySelectorAll('a[href]') ?? [])]
    .map((a) => a.getAttribute('href')!.trim())
    .filter((u) => /^https?:\/\//i.test(u))
    .map((url) => ({ url, kind: linkKind(url) }))

/** Wiersze tabeli EZiUDP (kolumny oznaczone `data-col`). */
export function parseTable(html: string): Dataset[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const out: Dataset[] = []
  for (const tr of doc.querySelectorAll('tr')) {
    const cells = new Map<string, Element>()
    for (const td of tr.querySelectorAll('td[data-col]')) cells.set(td.getAttribute('data-col')!, td)
    if (!cells.size) continue
    const t = (k: string) => cells.get(k)?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    out.push({
      idiip: t('idiip'),
      organ: t('organ'),
      zbior: t('zbior'),
      teryt: t('teryt'),
      obszar: t('obszar'),
      temat: t('temat'),
      przegladania: links(cells.get('przegladania')),
      pobierania: links(cells.get('pobierania')),
      wyszukiwania: links(cells.get('wyszukiwania')),
    })
  }
  return out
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

/** Pobiera całą listę EZiUDP (ok. 26 MB HTML, 12 tys. zbiorów) i zapisuje ją na urządzeniu. */
export async function saveOffline(): Promise<number> {
  const res = await request(`${EZIUDP}?showall`, { kind: 'other', service: 'EZiUDP: cała lista' })
  if (!res.ok) throw new Error(`EZiUDP odpowiedział błędem HTTP ${res.status}.`)
  const list = parseTable(res.text)
  if (list.length === 0) throw new Error('Nie udało się odczytać listy EZiUDP (zmieniony układ strony?).')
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
    const res = await request(searchUrl(q), { kind: 'other', service: 'EZiUDP: wyszukiwanie', signal })
    if (res.ok) return { items: parseTable(res.text), offline: null }
    reason = `EZiUDP odpowiedział błędem HTTP ${res.status}.`
  } catch (e) {
    if (signal?.aborted) throw e
    reason = e instanceof Error ? e.message : String(e)
  }
  const copy = await offline()
  if (!copy) {
    throw new Error(
      nativeHttp
        ? `${reason} Zapisz listę na urządzeniu, żeby szukać bez sieci.`
        : `${reason} W przeglądarce EZiUDP może być niedostępny (brak CORS); użyj aplikacji na komputer.`,
    )
  }
  return { items: filterOffline(copy.list, q), offline: copy.saved, reason }
}

// --- TERYT z punktu (PRG) ---

export interface PlaceUnits {
  gmina: { teryt: string; name: string }
  powiat: string
  wojewodztwo: string
}

/** Gmina, powiat i województwo w punkcie mapy (OpenLayers `[wschód, północ]` w układzie `crs`). */
export async function unitsAt(coord: number[], crs: string, signal?: AbortSignal): Promise<PlaceUnits> {
  const [e, n] = transform(coord, crs, 'EPSG:2180')
  // MapServer nie przyjmuje `gml:Envelope` w `Intersects`; punkt tak (kolejność osi EPSG:2180: północ, wschód).
  const f =
    `<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:gml="http://www.opengis.net/gml/3.2">` +
    `<fes:Intersects><fes:ValueReference>msGeometry</fes:ValueReference>` +
    `<gml:Point gml:id="p" srsName="EPSG:2180"><gml:pos>${n.toFixed(2)} ${e.toFixed(2)}</gml:pos></gml:Point>` +
    `</fes:Intersects></fes:Filter>`
  const u = new URL(PRG)
  for (const [k, v] of Object.entries({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: 'ms:A03_Granice_gmin',
    PROPERTYNAME: 'JPT_KOD_JE,JPT_NAZWA_',
    COUNT: '5',
    FILTER: f,
  })) {
    u.searchParams.set(k, v)
  }
  const res = await request(u.toString(), { kind: 'features', service: 'PRG: gmina w punkcie', signal })
  if (!res.ok) throw new Error(`PRG odpowiedział błędem HTTP ${res.status}.`)
  const code = /<ms:JPT_KOD_JE>(\d{7})</.exec(res.text)?.[1]
  if (!code) throw new Error('W tym miejscu nie ma gminy (poza Polską?).')
  const name = /<ms:JPT_NAZWA_>([^<]*)</.exec(res.text)?.[1] ?? ''
  return {
    gmina: { teryt: `${code.slice(0, 6)}_${code[6]}`, name },
    powiat: code.slice(0, 4),
    wojewodztwo: code.slice(0, 2),
  }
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
