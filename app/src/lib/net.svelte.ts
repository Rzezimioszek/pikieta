// Wspólna droga zapytań do usług sieciowych i dziennik debugera.
//
// Zapytania tekstowe (opisy usług, obiekty WFS, informacje o obiektach) idą przez `request`:
// w aplikacji desktopowej i na Androidzie wysyła je Rust (wtyczka HTTP Tauri), więc nie obowiązuje
// CORS; w przeglądarce zwykłe `fetch`. Obrazy i kafle ładuje OpenLayers; do dziennika trafiają
// z jego zdarzeń (`trackImages`, `trackTiles`).
import { T } from './i18n'
import { isTauri } from '@tauri-apps/api/core'
import { authFor } from './logins.svelte'
import type ImageSource from 'ol/source/Image'
import type TileSource from 'ol/source/Tile'

export type NetKind = 'capabilities' | 'map' | 'tile' | 'features' | 'info' | 'other'

export const NET_KIND_LABEL: Record<NetKind, string> = {
  capabilities: T('Opis usługi'),
  map: T('Obraz mapy'),
  tile: T('Kafle'),
  features: T('Obiekty'),
  info: T('Informacja o obiekcie'),
  other: T('Inne'),
}

export type NetState = 'pending' | 'ok' | 'error' | 'aborted'

export interface NetEntry {
  id: number
  /** Chwila wysłania (ms od epoki). */
  started: number
  service: string
  kind: NetKind
  url: string
  method: string
  state: NetState
  status?: number
  /** Czas odpowiedzi w ms. */
  ms?: number
  bytes?: number
  contentType?: string
  headers?: [string, string][]
  /** Treść odpowiedzi tekstowej (początek). */
  body?: string
  truncated?: boolean
  /** Komunikat błędu z przeglądarki albo z Rusta. */
  error?: string
  /** Wyjaśnienie błędu słowami. */
  diagnosis?: string
  /** Zapytanie wysłał Rust (bez CORS). */
  native: boolean
  /** Kafle: liczba wczytanych w tej grupie. */
  count?: number
  /** Kafle: liczba błędów w tej grupie. */
  failed?: number
}

/** Rust wysyła zapytania w aplikacji desktopowej i na Androidzie. */
export const nativeHttp = isTauri()

const MAX_ENTRIES = 500
const MAX_BODY = 200_000
/** Kafle z błędem zapisywane osobno, najwyżej tyle na usługę. */
const MAX_TILE_ERRORS = 30

let entries: NetEntry[] = []
let nextId = 1

/** Licznik zmian dziennika; widoki czytają go, żeby odświeżyć się po zmianie. */
export const netLog = $state({ rev: 0, paused: false, errors: 0, /** Filtr usługi w debugerze. */ service: '' })

let bumpPending = false
function bump() {
  if (bumpPending) return
  bumpPending = true
  requestAnimationFrame(() => {
    bumpPending = false
    netLog.errors = entries.reduce((n, e) => n + (e.state === 'error' ? 1 : 0), 0)
    netLog.rev++
  })
}

/** Wpisy od najnowszego. */
export function netEntries(): readonly NetEntry[] {
  return entries
}

export function clearNetLog() {
  entries = []
  tileGroups.clear()
  bump()
}

function add(e: Omit<NetEntry, 'id' | 'started'>): NetEntry {
  const entry: NetEntry = { id: nextId++, started: Date.now(), ...e }
  if (netLog.paused) return entry
  entries.unshift(entry)
  if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES
  bump()
  return entry
}

function update(entry: NetEntry, patch: Partial<NetEntry>) {
  Object.assign(entry, patch)
  if (entry.state === 'error' && !entry.diagnosis) entry.diagnosis = diagnose(entry)
  bump()
}

// --- Zapytania ---

export interface NetResponse {
  ok: boolean
  status: number
  contentType: string
  text: string
  /** Treść jako bajty (tylko z opcją `binary`). */
  data?: Uint8Array
  /** Nagłówki odpowiedzi (nazwy małymi literami). */
  headers?: Record<string, string>
  /**
   * Przeglądarka też odczytałaby tę odpowiedź (CORS). W przeglądarce zawsze prawda; w aplikacji
   * desktopowej według nagłówka `Access-Control-Allow-Origin`, bo obrazy nadal ładuje przeglądarka.
   */
  cors: boolean
}

export type Unread = 'cors' | 'mixed' | 'down'
/** Brak odpowiedzi serwera (sieć, CORS, przerwanie). Komunikat jest już wyjaśnieniem. */
export class NetError extends Error {
  constructor(
    message: string,
    readonly aborted = false,
    /** `cors`: serwer działa, ale nie zezwala na odczyt z przeglądarki; `mixed`: adres http na stronie https; `down`: brak odpowiedzi. */
    readonly reason?: Unread,
  ) {
    super(message)
  }
}

export interface RequestOptions {
  kind: NetKind
  /** Nazwa usługi lub warstwy w dzienniku; domyślnie nazwa serwera. */
  service?: string
  signal?: AbortSignal
  method?: string
  body?: string
  headers?: Record<string, string>
  /** Najdłuższy czas oczekiwania na całą odpowiedź [s]. */
  timeout?: number
  /** Czy czytać treść odpowiedzi (domyślnie tak). */
  read?: boolean
  /** Postęp odbioru treści: przyszły już nagłówki odpowiedzi (`got` 0) albo kolejna porcja danych. */
  onprogress?: (got: number, total: number | null) => void
  /** Odczyt bajtów (np. GeoTIFF); `text` jest wtedy wypełniony tylko dla odpowiedzi tekstowych (błędy). */
  binary?: boolean
}

/** Treść odpowiedzi porcjami, z postępem. Długość z nagłówka dotyczy danych spakowanych, więc przy kompresji jest nieznana. */
async function readBody(res: Response, onprogress: NonNullable<RequestOptions['onprogress']>): Promise<Uint8Array<ArrayBuffer>> {
  const packed = /gzip|br|deflate|zstd/i.test(res.headers.get('content-encoding') ?? '')
  const total = (!packed && Number(res.headers.get('content-length'))) || null
  onprogress(0, total)
  if (!res.body) return new Uint8Array(await res.arrayBuffer())
  const reader = res.body.getReader()
  const parts: Uint8Array<ArrayBuffer>[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    onprogress(got, total !== null && got <= total ? total : null)
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer())
}

let httpFetch: Promise<typeof fetch> | null = null
function nativeFetch(): Promise<typeof fetch> {
  httpFetch ??= import('@tauri-apps/plugin-http').then((m) => m.fetch as typeof fetch)
  return httpFetch
}

const host = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/** Sprawdzenia serwerów z ostatnich sekund: tryb Auto pyta ten sam serwer o kilka rodzajów usług. */
const reached = new Map<string, { at: number; answer: Promise<boolean> }>()
/**
 * Dlaczego przeglądarka nie odczytała odpowiedzi. Zapytanie `no-cors` nie pokazuje treści, ale udaje się,
 * gdy serwer w ogóle odpowiada: to odróżnia brak zgody (CORS) od braku odpowiedzi.
 */
async function whyUnread(url: string): Promise<Unread> {
  if (location.protocol === 'https:' && /^http:/i.test(url)) return 'mixed'
  const key = url.split('?')[0]
  let r = reached.get(key)
  if (!r || Date.now() - r.at > 10_000) {
    const stop = new AbortController()
    const t = setTimeout(() => stop.abort(), 8000)
    r = { at: Date.now(), answer: fetch(url, { mode: 'no-cors', credentials: 'omit', signal: stop.signal }).then(() => true, () => false).finally(() => clearTimeout(t)) }
    reached.set(key, r)
  }
  return (await r.answer) ? 'cors' : 'down'
}
const UNREAD: Record<Unread, string> = {
  cors: T('Serwer działa, ale nie zezwala na odczyt z przeglądarki (brak nagłówka CORS). Spróbuj w wersji na komputer, której to nie dotyczy.'),
  mixed: T('Przeglądarka blokuje adres bez szyfrowania (http) na stronie https. Spróbuj adresu https albo wersji na komputer.'),
  down: T('Serwer nie odpowiada: zły adres, brak sieci albo wyłączony serwer.'),
}

/** Zatrzymuje zapytanie po przerwaniu przez `signal` albo po `seconds`. */
function timed(signal: AbortSignal | undefined, seconds: number | undefined) {
  if (!seconds) return { signal, late: () => false, done: () => {} }
  const ctrl = new AbortController()
  let late = false
  const stop = () => ctrl.abort()
  const t = setTimeout(() => ((late = true), stop()), seconds * 1000)
  if (signal?.aborted) stop()
  signal?.addEventListener('abort', stop)
  return {
    signal: ctrl.signal,
    late: () => late && !signal?.aborted,
    done: () => {
      clearTimeout(t)
      signal?.removeEventListener('abort', stop)
    },
  }
}

/**
 * Wysyła zapytanie i zapisuje je w dzienniku. Odpowiedź z błędem HTTP nie rzuca wyjątku
 * (`ok` jest wtedy fałszywe); brak odpowiedzi rzuca `NetError` z wyjaśnieniem.
 */
export async function request(url: string, o: RequestOptions): Promise<NetResponse> {
  const clock = timed(o.signal, o.timeout)
  try {
    return await send(url, { ...o, signal: clock.signal }, clock.late)
  } finally {
    clock.done()
  }
}

async function send(url: string, o: RequestOptions, late: () => boolean): Promise<NetResponse> {
  const method = o.method ?? (o.body ? 'POST' : 'GET')
  const entry = add({
    service: o.service || host(url),
    kind: o.kind,
    url,
    method,
    state: 'pending',
    native: nativeHttp,
  })
  const t0 = performance.now()
  const tooLate = (): never => {
    const text = T('Serwer nie odpowiedział w ciągu {0} s (czas oczekiwania ustawiony dla usługi).', o.timeout ?? 0)
    update(entry, { state: 'error', ms: performance.now() - t0, error: text, diagnosis: text })
    throw new NetError(text)
  }
  let res: Response
  try {
    const f = nativeHttp ? await nativeFetch() : fetch
    const auth = o.headers?.Authorization ? undefined : await authFor(url)
    res = await f(url, { method, body: o.body, headers: auth ? { ...o.headers, Authorization: auth } : o.headers, signal: o.signal })
  } catch (e) {
    if (late()) return tooLate()
    const aborted = !!o.signal?.aborted
    const reason = !aborted && !nativeHttp && o.kind === 'capabilities' ? await whyUnread(url) : undefined
    if (reason) entry.diagnosis = UNREAD[reason]
    update(entry, {
      state: aborted ? 'aborted' : 'error',
      ms: performance.now() - t0,
      error: e instanceof Error ? e.message : String(e),
    })
    if (aborted) throw new NetError(T('Zapytanie przerwane.'), true)
    throw new NetError(entry.diagnosis!, false, reason)
  }
  const contentType = res.headers.get('content-type') ?? ''
  const headers = [...res.headers.entries()]
  let text = ''
  let data: Uint8Array | undefined
  const broken = (e: unknown): never => {
    if (late()) return tooLate()
    const aborted = !!o.signal?.aborted
    update(entry, { state: aborted ? 'aborted' : 'error', status: res.status, ms: performance.now() - t0, error: String(e) })
    throw new NetError(aborted ? T('Zapytanie przerwane.') : T('Połączenie przerwane w trakcie odbierania odpowiedzi.'), aborted)
  }
  const textual = /xml|json|text\/|html/i.test(contentType)
  if (o.binary) {
    try {
      data = o.onprogress ? await readBody(res, o.onprogress) : new Uint8Array(await res.arrayBuffer())
      if (textual) text = new TextDecoder().decode(data)
    } catch (e) {
      return broken(e)
    }
  } else if (o.read !== false && !/^image\//.test(contentType)) {
    try {
      text = o.onprogress ? new TextDecoder().decode(await readBody(res, o.onprogress)) : await res.text()
    } catch (e) {
      return broken(e)
    }
  }
  const bytes = Number(res.headers.get('content-length')) || data?.length || text.length || undefined
  const exception = serviceException(text)
  update(entry, {
    state: res.ok && !exception ? 'ok' : 'error',
    status: res.status,
    ms: performance.now() - t0,
    bytes,
    contentType,
    headers,
    body: text.length > MAX_BODY ? text.slice(0, MAX_BODY) : text || undefined,
    truncated: text.length > MAX_BODY,
  })
  const cors = !nativeHttp || res.headers.has('access-control-allow-origin')
  return { ok: res.ok, status: res.status, contentType, text, data, cors, headers: Object.fromEntries(headers) }
}

// --- Obrazy i kafle z OpenLayers ---

type Loadable = { getImage?: () => unknown }
const srcOf = (x: Loadable | undefined): string => {
  const img = x?.getImage?.()
  return img instanceof HTMLImageElement ? img.src : ''
}

/** Zapisuje w dzienniku każdy obraz źródła obrazowego (np. WMS GetMap). */
export function trackImages(source: ImageSource, service: string) {
  const open = new WeakMap<object, { entry: NetEntry; t0: number }>()
  source.on('imageloadstart', (e) => {
    const entry = add({ service, kind: 'map', url: srcOf(e.image as Loadable), method: 'GET', state: 'pending', native: false })
    open.set(e.image, { entry, t0: performance.now() })
  })
  const done = (ok: boolean) => (e: { image: object }) => {
    const o = open.get(e.image)
    if (!o) return
    open.delete(e.image)
    update(o.entry, {
      state: ok ? 'ok' : 'error',
      url: o.entry.url || srcOf(e.image as Loadable),
      ms: performance.now() - o.t0,
    })
  }
  source.on('imageloadend', done(true))
  source.on('imageloaderror', done(false))
}

const tileGroups = new Map<string, NetEntry>()

/** Kafle źródła: jeden zbiorczy wpis na usługę z licznikiem, błędne kafle osobno. */
export function trackTiles(source: TileSource, service: string) {
  let errors = 0
  const group = () => {
    let g = tileGroups.get(service)
    if (!g || !entries.includes(g)) {
      g = add({ service, kind: 'tile', url: '', method: 'GET', state: 'pending', native: false, count: 0, failed: 0 })
      tileGroups.set(service, g)
    }
    return g
  }
  source.on('tileloadend', (e) => {
    const g = group()
    update(g, { state: 'ok', count: (g.count ?? 0) + 1, url: srcOf(e.tile as Loadable) || g.url })
  })
  source.on('tileloaderror', (e) => {
    const g = group()
    const url = srcOf(e.tile as Loadable)
    update(g, { failed: (g.failed ?? 0) + 1, url: url || g.url, state: (g.count ?? 0) > 0 ? 'ok' : 'error' })
    if (errors++ < MAX_TILE_ERRORS) add({ service, kind: 'tile', url, method: 'GET', state: 'error', native: false, diagnosis: diagnoseImage() })
  })
}

// --- Diagnoza ---

/** Treść wyjątku usługi OGC (`ServiceException`, `ExceptionText`) z kodem, jeśli jest. */
export function serviceException(text: string): { code: string; text: string } | null {
  if (!text || !/Exception/.test(text.slice(0, 2000))) return null
  const code = /exceptionCode="([^"]+)"|code="([^"]+)"/.exec(text)
  const msg =
    /<(?:\w+:)?ExceptionText[^>]*>([\s\S]*?)<\/(?:\w+:)?ExceptionText>/.exec(text)?.[1] ??
    /<(?:\w+:)?ServiceException(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?ServiceException>/.exec(text)?.[1]
  if (msg === undefined && !code) return null
  return {
    code: code?.[1] ?? code?.[2] ?? '',
    text: (msg ?? '')
      .replace(/<!\[CDATA\[|\]\]>/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  }
}

const OGC_CODES: Record<string, string> = {
  LayerNotDefined: T('usługa nie ma warstwy o tej nazwie (parametr LAYERS albo TYPENAMES)'),
  InvalidSRS: T('usługa nie obsługuje tego układu współrzędnych'),
  InvalidCRS: T('usługa nie obsługuje tego układu współrzędnych'),
  InvalidFormat: T('usługa nie obsługuje tego formatu (parametr FORMAT albo INFO_FORMAT)'),
  StyleNotDefined: T('usługa nie ma takiego stylu (parametr STYLES)'),
  MissingParameterValue: T('w zapytaniu brakuje wymaganego parametru'),
  InvalidParameterValue: T('parametr zapytania ma niepoprawną wartość'),
  OperationNotSupported: T('usługa nie obsługuje tej operacji'),
  VersionNegotiationFailed: T('usługa nie obsługuje tej wersji protokołu'),
  LayerNotQueryable: T('warstwa nie odpowiada na pytania o obiekty (GetFeatureInfo)'),
  InvalidPoint: T('punkt zapytania leży poza obrazem'),
  TileOutOfRange: T('kafel poza zasięgiem warstwy'),
  NoApplicableCode: T('błąd po stronie serwera'),
}

function diagnoseImage(): string {
  return nativeHttp
    ? T('Serwer nie zwrócił obrazu. Użyj „Sprawdź odpowiedź”, żeby zobaczyć, co odesłał.')
    : T('Serwer nie zwrócił obrazu albo zwrócił komunikat błędu zamiast obrazu. Użyj „Sprawdź odpowiedź”, żeby go zobaczyć (w przeglądarce tylko przy usługach z CORS).')
}

/** Wyjaśnienie błędu słowami. */
export function diagnose(e: NetEntry): string {
  if (e.state === 'aborted') return T('Zapytanie przerwane, zwykle przez zmianę widoku mapy. To nie jest błąd usługi.')
  if (e.status === undefined && e.error !== undefined) {
    return e.native
      ? T('Brak połączenia z serwerem: zły adres, brak sieci, serwer wyłączony albo nieufny certyfikat ({0}).', e.error)
      : T('Brak odpowiedzi. Serwer jest niedostępny albo nie zezwala na odczyt z przeglądarki (brak nagłówka CORS). W aplikacji na komputer CORS nie obowiązuje.')
  }
  if (e.status === undefined) return diagnoseImage()
  const ex = serviceException(e.body ?? '')
  if (ex) {
    const known = OGC_CODES[ex.code]
    const what = known ? `${known[0].toUpperCase()}${known.slice(1)}` : T('Usługa zgłosiła błąd')
    return `${what}${ex.code ? ` (${ex.code})` : ''}${ex.text ? `: ${ex.text}` : '.'}`
  }
  const s = e.status
  if (s === 401) return T('Usługa wymaga zalogowania (HTTP 401).')
  if (s === 403) return T('Serwer odmówił dostępu (HTTP 403): usługa może wymagać klucza albo blokuje takie zapytania.')
  if (s === 404) return T('Pod tym adresem nic nie ma (HTTP 404). Sprawdź adres usługi.')
  if (s === 400) return T('Serwer uznał zapytanie za niepoprawne (HTTP 400). Sprawdź parametry w szczegółach.')
  if (s === 429) return T('Za dużo zapytań naraz (HTTP 429). Odczekaj chwilę.')
  if (s >= 500) return T('Błąd po stronie serwera (HTTP {0}). Usługa może być chwilowo niedostępna.', s)
  if (s >= 300 && s < 400) return T('Przekierowanie (HTTP {0}) bez dalszego adresu.', s)
  if (/text\/html/.test(e.contentType ?? '') && e.kind !== 'info') {
    return T('Serwer zwrócił stronę HTML zamiast odpowiedzi usługi: zły adres, przekierowanie na stronę logowania albo strona błędu.')
  }
  return T('Odpowiedź z błędem (HTTP {0}).', s)
}

// --- Prywatność ---

const SECRET = /^(api[_-]?key|key|token|access[_-]?token|auth|password|passwd|pass|secret|signature|sig)$/i

/** Adres z ukrytymi wartościami parametrów wyglądających na klucze. */
export function maskUrl(url: string): string {
  try {
    const u = new URL(url)
    let changed = false
    for (const k of [...u.searchParams.keys()]) {
      if (SECRET.test(k)) {
        u.searchParams.set(k, '***')
        changed = true
      }
    }
    if (u.password) {
      u.password = '***'
      changed = true
    }
    return changed ? u.toString() : url
  } catch {
    return url
  }
}

/** Dziennik do pliku (JSON) z ukrytymi kluczami. */
export function netLogJson(): string {
  const safe = entries.map((e) => ({ ...e, url: maskUrl(e.url), started: new Date(e.started).toISOString() }))
  return JSON.stringify({ generator: 'Pikieta', native: nativeHttp, entries: safe }, null, 2)
}
