// Zewnętrzny odbiornik GNSS: połączenie (Web Serial w Chrome i Edge, w aplikacji port szeregowy albo TCP),
// zdania NMEA, poprawki RTK z serwera NTRIP (tylko aplikacja: przeglądarka nie otwiera zwykłych połączeń TCP)
// i wysokość normalna z geoidy GUGiK. Pomiar i zapisy są w `gps.svelte.ts`.
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { loadGeo } from './crs'
import { coreText, T } from './i18n'
import { NmeaReader, type Epoch } from './nmea'

interface SerialPortLike {
  readable: ReadableStream<Uint8Array> | null
  open(o: { baudRate: number }): Promise<void>
  close(): Promise<void>
}
const serial = () => (navigator as Navigator & { serial?: { requestPort(): Promise<SerialPortLike> } }).serial

export const NATIVE = isTauri()
export const android = NATIVE && /android/i.test(navigator.userAgent)
/** Czy to urządzenie umie połączyć się z odbiornikiem inaczej niż przez system. */
export const canConnect = () => NATIVE || !!serial()

export const HEIGHTS = [
  { id: '9651', name: 'PL-EVRF2007-NH', grid: new URL('../../../crates/pikieta-geo/grids/pl_gugik_geoid2021-PL-EVRF2007-NH.tif', import.meta.url).href, file: 'pl_gugik_geoid2021-PL-EVRF2007-NH.tif' },
  { id: '9650', name: 'PL-KRON86-NH', grid: new URL('../../../crates/pikieta-geo/grids/pl_gugik_geoid2011-PL-KRON86-NH.tif', import.meta.url).href, file: 'pl_gugik_geoid2011-PL-KRON86-NH.tif' },
] as const

export interface Settings {
  /** Skąd pozycja: urządzenie z programem albo osobny odbiornik. */
  from: 'device' | 'receiver'
  kind: 'serial' | 'tcp'
  path: string
  baud: number
  host: string
  port: number
  /** Kod układu wysokości, `own` (geoida odbiornika), `ellipsoid` albo `none`. */
  heights: string
  /** Wysokość anteny nad punktem [m]. */
  antenna: string
  onlyFixed: boolean
  ntrip: { host: string; port: number; user: string; mount: string }
}
const KEY = 'pikieta.receiver.v1'
const DEFAULTS: Settings = { from: 'device', kind: 'serial', path: '', baud: 115200, host: '', port: 9001, heights: '9651', antenna: '', onlyFixed: true, ntrip: { host: '', port: 2101, user: '', mount: '' } }
function read(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>
    return { ...DEFAULTS, ...s, ntrip: { ...DEFAULTS.ntrip, ...s.ntrip } }
  } catch {
    return { ...DEFAULTS, ntrip: { ...DEFAULTS.ntrip } }
  }
}
export const settings = $state<Settings>(read())
export function keepSettings() {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    // Brak miejsca: ustawienia działają do zamknięcia programu.
  }
}

export interface Stream {
  mount: string
  name: string
  format: string
  network: boolean
  lat: number | null
  lon: number | null
}
export const receiver = $state<{
  on: boolean
  busy: boolean
  /** Odbiornik nadaje poprawne zdania NMEA. */
  talks: boolean
  epoch: Epoch | null
  error: string
  ntrip: { on: boolean; connected: boolean; bytes: number; error: string }
}>({ on: false, busy: false, talks: false, epoch: null, error: '', ntrip: { on: false, connected: false, bytes: 0, error: '' } })

const text = (e: unknown) => coreText(e instanceof Error ? e.message : String(e))
let reader: NmeaReader | null = null
let endWeb: (() => Promise<void>) | null = null
let session = 0

/** Łączy z odbiornikiem; `got` dostaje każdą epokę z pozycją. Musi ruszyć z kliknięcia (wybór portu w przeglądarce). */
export async function connectReceiver(got: (e: Epoch) => void, ended: () => void): Promise<boolean> {
  if (receiver.busy) return false
  // Okno wyboru portu tylko w tym samym kroku co kliknięcie.
  const asked = NATIVE ? null : serial()?.requestPort()
  await disconnectReceiver()
  const mine = ++session
  Object.assign(receiver, { busy: true, error: '', talks: false, epoch: null })
  const r = new NmeaReader((e) => {
    if (mine !== session) return
    receiver.epoch = e
    if (e) got(e)
  })
  const push = (t: string) => {
    if (mine !== session) return
    r.push(t)
    if (!receiver.talks && r.sentences) receiver.talks = true
  }
  const lost = (why: string) => {
    if (mine !== session) return
    receiver.error = T('Utracono połączenie z odbiornikiem: {0}', why)
    void disconnectReceiver()
    ended()
  }
  try {
    if (NATIVE) {
      const events = new Channel<{ kind: 'data'; text: string } | { kind: 'closed'; error: string }>()
      events.onmessage = (e) => (e.kind === 'data' ? push(e.text) : lost(coreText(e.error)))
      const source = settings.kind === 'tcp' ? { kind: 'tcp', host: settings.host, port: Number(settings.port) } : { kind: 'serial', path: settings.path.trim(), baud: Number(settings.baud) }
      await invoke('receiver_open', { source, events })
    } else {
      if (!asked) throw new Error(T('Ta przeglądarka nie łączy się z odbiornikami. Użyj Chrome albo Edge, albo aplikacji.'))
      const port = await asked
      await port.open({ baudRate: Number(settings.baud) })
      endWeb = readWeb(port, push, lost)
    }
    reader = r
    receiver.on = true
    keepSettings()
    return true
  } catch (e) {
    // Zamknięte okno wyboru portu to rezygnacja, nie błąd.
    if (!(e instanceof DOMException && e.name === 'NotFoundError')) receiver.error = text(e)
    return false
  } finally {
    receiver.busy = false
  }
}

function readWeb(port: SerialPortLike, push: (t: string) => void, lost: (why: string) => void) {
  let ending = false
  let current: ReadableStreamDefaultReader<Uint8Array> | undefined
  const done = (async () => {
    const decoder = new TextDecoder('latin1')
    let why = T('odbiornik zamknął połączenie')
    // Po błędzie transmisji (np. przepełnienie) port daje nowy strumień; po odłączeniu już nie.
    while (port.readable && !ending) {
      current = port.readable.getReader()
      try {
        for (;;) {
          const { value, done } = await current.read()
          if (done) break
          push(decoder.decode(value, { stream: true }))
        }
        break
      } catch (e) {
        why = e instanceof Error ? e.message : String(e)
      } finally {
        current.releaseLock()
      }
    }
    await port.close().catch(() => {})
    if (!ending) lost(why)
  })()
  return async () => {
    ending = true
    await current?.cancel().catch(() => {})
    await done
  }
}

export async function disconnectReceiver() {
  session++
  reader?.stop()
  reader = null
  const end = endWeb
  endWeb = null
  Object.assign(receiver, { on: false, epoch: null, talks: false })
  Object.assign(receiver.ntrip, { on: false, connected: false, bytes: 0 })
  if (NATIVE) await invoke('receiver_close').catch(() => {})
  else await end?.()
}

export const listPorts = () => (NATIVE ? invoke<{ path: string; name: string }[]>('receiver_ports').catch(() => []) : Promise.resolve([]))

// --- Wysokości ---

const grids = new Map<string, Promise<void>>()
/** Wysokość anteny w wybranym układzie; `null`, gdy odbiornik jej nie podał albo nie da się przeliczyć. */
export async function prepareHeights(): Promise<string> {
  const h = HEIGHTS.find((h) => h.id === settings.heights)
  if (!h) return ''
  let p = grids.get(h.id)
  if (!p) {
    p = (async () => {
      const [m, r] = await Promise.all([loadGeo(), fetch(h.grid)])
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      m.geoid_grid(h.file, new Uint8Array(await r.arrayBuffer()))
      ready.set(h.id, m)
    })()
    grids.set(h.id, p)
  }
  try {
    await p
    return ''
  } catch (e) {
    grids.delete(h.id)
    return T('Nie udało się wczytać geoidy: {0}', text(e))
  }
}
const ready = new Map<string, Awaited<ReturnType<typeof loadGeo>>>()
export function heightOf(e: Epoch): number | null {
  if (settings.heights === 'own') return e.own
  if (settings.heights === 'ellipsoid') return e.ellipsoidal
  const m = ready.get(settings.heights)
  if (!m || e.ellipsoidal === null) return null
  try {
    return m.normal_height(Number(settings.heights), e.lon, e.lat, e.ellipsoidal)
  } catch {
    // Poza zasięgiem geoidy.
    return null
  }
}
export const heightsName = (id = settings.heights) => HEIGHTS.find((h) => h.id === id)?.name ?? (id === 'own' ? T('geoida odbiornika') : id === 'ellipsoid' ? T('elipsoidalna') : '')

// --- Poprawki ---

const caster = () => ({ host: settings.ntrip.host.trim(), port: Number(settings.ntrip.port), user: settings.ntrip.user.trim() })
export async function listStreams(password: string): Promise<Stream[]> {
  try {
    const list = await invoke<Stream[]>('ntrip_sources', { caster: caster(), password })
    keepSettings()
    return list
  } catch (e) {
    throw new Error(text(e))
  }
}
export async function startNtrip(password: string, remember: boolean) {
  const events = new Channel<{ kind: 'connected' } | { kind: 'bytes'; total: number } | { kind: 'problem'; error: string; retry: boolean }>()
  const n = receiver.ntrip
  events.onmessage = (e) => {
    if (e.kind === 'connected') Object.assign(n, { connected: true, error: '', bytes: 0 })
    else if (e.kind === 'bytes') n.bytes = e.total
    else Object.assign(n, { connected: false, error: coreText(e.error), on: e.retry && n.on })
  }
  Object.assign(n, { on: true, connected: false, bytes: 0, error: '' })
  keepSettings()
  try {
    await invoke('ntrip_start', { caster: caster(), password, remember, mount: settings.ntrip.mount.trim(), events })
  } catch (e) {
    Object.assign(n, { on: false, error: text(e) })
  }
}
export async function stopNtrip() {
  Object.assign(receiver.ntrip, { on: false, connected: false, bytes: 0, error: '' })
  await invoke('ntrip_stop').catch(() => {})
}
export async function forgetNtrip() {
  await invoke('ntrip_forget', { caster: caster() }).catch(() => {})
}
