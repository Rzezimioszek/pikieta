// Pozycja z GPS urządzenia albo z odbiornika GNSS i zapisy terenowe: punkt z uśrednionego pomiaru, notatka, zdjęcie, ślad.
// Zapisy leżą w bazie przeglądarki (IndexedDB), więc zdjęcia przetrwają zamknięcie programu bez zasięgu.
import { LOCALE, T } from './i18n'
import { azimuthDistance, epsgOf, transformXY, type XY } from './core'
import { ensureCrs, loadGeo } from './crs'
import type { Epoch, Solution } from './nmea'
import { position, type Fix, type Gnss } from './position.svelte'
import { addPoints, addReport, findPoint, nextId, notify, project, showGps } from './project.svelte'
import { connectReceiver, disconnectReceiver, heightOf, heightsName, prepareHeights, settings } from './receiver.svelte'
import { workspace } from './workspace.svelte'

// --- Pomiar ---

export const gps = $state<{
  error: string
  /** Mapa idzie za pozycją. */
  follow: boolean
  /** Trwa uśrednianie: ile sekund ma trwać i kiedy się zaczęło. */
  measuring: { seconds: number; start: number } | null
  samples: Fix[]
  /** Pominięte w pomiarze, bo bez rozwiązania fixed. */
  rejected: number
  track: Fix[] | null
  /** Punkt, do którego prowadzi strzałka. */
  target: string
  records: FieldRecord[]
}>({ error: '', follow: true, measuring: null, samples: [], rejected: 0, track: null, target: '', records: [] })

let watch: number | null = null
let lock: { release(): Promise<void> } | null = null

/** Układ punktów: projektu, chyba że nie da się do niego przeliczyć. */
function toFix(p: GeolocationPosition): Fix | null {
  const c = p.coords
  const q = transformXY(4326, epsgOf(project.crs), { x: c.latitude, y: c.longitude })
  if (!q) return null
  return { x: q.x, y: q.y, crs: project.crs, acc: c.accuracy, heading: c.heading !== null && Number.isFinite(c.heading) && (c.speed ?? 0) > 0.3 ? c.heading : null, time: p.timestamp }
}

/** Pozycja z odbiornika; wysokość jest zmniejszona o wysokość anteny, więc dotyczy punktu. */
function toPrecise(e: Epoch): Fix | null {
  const q = transformXY(4326, epsgOf(project.crs), { x: e.lat, y: e.lon })
  if (!q) return null
  const h = heightOf(e)
  const { solution, sats, pdop, age, station, accH, estimated } = e
  return { x: q.x, y: q.y, crs: project.crs, acc: e.acc, heading: e.heading, time: Date.now(), h: h === null ? null : h - antenna(), gnss: { solution, sats, pdop, age, station, accH, estimated } }
}
export const antenna = () => Number(settings.antenna.trim().replace(',', '.')) || 0

/** Czy pozycja nadaje się do pomiaru: z odbiornika tylko fixed, chyba że użytkownik zdecydował inaczej. */
export const good = (f: Fix) => !f.gnss || !settings.onlyFixed || f.gnss.solution === 'fixed'

function accept(fix: Fix | null) {
  if (!fix) return void (gps.error = T('Położenia nie da się przeliczyć do układu projektu.'))
  const first = !position.fix
  gps.error = ''
  position.fix = fix
  if (gps.measuring) good(fix) ? gps.samples.push(fix) : gps.rejected++
  if (gps.track && moved(gps.track.at(-1), fix)) gps.track.push(fix)
  if (gps.follow) first ? center() : workspace.map?.ensureVisible(fix)
}
const prepare = () => Promise.all([loadGeo(), ensureCrs(project.crs)])
async function awake() {
  // Ekran nie gaśnie w trakcie pracy: uśpione urządzenie przestaje podawać pozycję.
  lock = (await (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<typeof lock> } }).wakeLock?.request('screen').catch(() => null)) ?? null
}

/** Łączy z odbiornikiem; ustawienia są w `receiver.svelte.ts`. */
export async function startReceiver() {
  gps.error = ''
  // Połączenie rusza od razu: przeglądarka pokaże wybór portu tylko w odpowiedzi na kliknięcie.
  const connected = connectReceiver((e) => position.on && accept(toPrecise(e)), stopGps)
  let problem = ''
  try {
    await prepare()
    problem = await prepareHeights()
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e)
  }
  if (!(await connected)) return
  position.on = true
  gps.error = problem
  await awake()
}

/** Przycisk GPS na mapie: otwiera okno, a pozycję urządzenia od razu włącza. */
export async function startGps() {
  showGps()
  if (position.on || settings.from === 'receiver') return
  gps.error = ''
  if (!('geolocation' in navigator)) return void (gps.error = T('To urządzenie nie udostępnia programowi położenia.'))
  position.on = true
  try {
    // Stopnie na układ projektu przelicza moduł układów.
    await prepare()
  } catch (e) {
    gps.error = e instanceof Error ? e.message : String(e)
    position.on = false
    return
  }
  watch = navigator.geolocation.watchPosition(
    (p) => accept(toFix(p)),
    (e) => {
      gps.error =
        e.code === e.PERMISSION_DENIED
          ? T('Brak zgody na położenie. Włącz ją w ustawieniach przeglądarki albo systemu dla tego programu.')
          : e.code === e.TIMEOUT
            ? T('Jeszcze nie ma pozycji. Wyjdź na otwartą przestrzeń i poczekaj chwilę.')
            : T('Urządzenie nie podaje położenia: {0}', e.message)
      if (e.code === e.PERMISSION_DENIED) stopGps()
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 },
  )
  await awake()
}
export function stopGps() {
  if (watch !== null) navigator.geolocation.clearWatch(watch)
  watch = null
  if (settings.from === 'receiver') void disconnectReceiver()
  position.on = false
  position.fix = null
  gps.measuring = null
  void lock?.release()
  lock = null
}

/** Ustawia mapę na pozycji, z powiększeniem do otoczenia. */
export function center() {
  const f = position.fix
  if (!f) return
  const v = workspace.map?.viewState()
  workspace.map?.setViewState([f.y, f.x], Math.min(v?.resolution ?? 1, Math.max(f.gnss ? 0.05 : 0.2, f.acc / 40)), f.crs)
}

/** Nowy punkt śladu dopiero po ruchu większym niż drgania pozycji. */
const moved = (a: Fix | undefined, b: Fix) => !a || Math.hypot(a.x - b.x, a.y - b.y) > Math.max(b.gnss?.solution === 'fixed' ? 0.2 : 2, Math.min(b.acc, 10) / 2)

export interface Mean {
  x: number
  y: number
  /** Rozrzut pomiarów wokół średniej [m]. */
  spread: number
  acc: number
  n: number
  h: number | null
  gnss?: Quality
}
type Sample = Pick<Fix, 'x' | 'y' | 'acc' | 'h' | 'gnss'> & { time?: number }
/** Średnia ważona dokładnością; kolejne pozycje z telefonu są zależne, więc dokładność się od niej nie poprawia. */
export function mean(list: Sample[]): Mean | null {
  if (!list.length) return null
  let [w, x, y] = [0, 0, 0]
  const [x0, y0] = [list[0].x, list[0].y]
  for (const f of list) {
    const k = 1 / Math.max(f.acc, 0.01) ** 2
    w += k
    x += k * (f.x - x0)
    y += k * (f.y - y0)
  }
  const m = { x: x0 + x / w, y: y0 + y / w }
  const spread = Math.sqrt(list.reduce((s, f) => s + (f.x - m.x) ** 2 + (f.y - m.y) ** 2, 0) / list.length)
  const heights = list.map((f) => f.h ?? null)
  const h = heights.every((v) => v !== null) ? heights.reduce((s, v) => s + v, 0) / list.length : null
  return { ...m, h, spread, acc: Math.min(...list.map((f) => f.acc)), n: list.length, ...(list[0].gnss ? { gnss: summary(list) } : {}) }
}

/** Jakość całego pomiaru: najgorsza z epok. */
export interface Quality extends Gnss {
  heights: string
  antenna: number
  from: number
  to: number
}
const ORDER: Solution[] = ['fixed', 'float', 'dgps', 'single', 'other']
const worst = (v: (number | null)[]) => (v.some((x) => x !== null) ? Math.max(...v.filter((x) => x !== null)) : null)
function summary(list: Sample[]): Quality {
  const g = list.map((f) => f.gnss!)
  return {
    solution: g.map((q) => q.solution).sort((a, b) => ORDER.indexOf(b) - ORDER.indexOf(a))[0],
    sats: Math.min(...g.map((q) => q.sats)),
    pdop: worst(g.map((q) => q.pdop)),
    age: worst(g.map((q) => q.age)),
    station: g.at(-1)!.station,
    accH: worst(g.map((q) => q.accH)),
    estimated: g.some((q) => q.estimated),
    heights: heightsName(),
    antenna: antenna(),
    from: list[0].time ?? 0,
    to: list.at(-1)!.time ?? 0,
  }
}

/** Kierunek i odległość do punktu projektu. */
export function guide(to: string): { distance: number; azimuth: number; turn: number | null; dx: number; dy: number; dh: number | null } | null {
  const [f, p] = [position.fix, findPoint(to.trim())]
  if (!f || !p) return null
  const r = azimuthDistance(f, p)
  const dh = p.h !== null && f.h != null ? p.h - f.h : null
  if (!r) return { distance: 0, azimuth: 0, turn: null, dx: 0, dy: 0, dh }
  const turn = f.heading === null ? null : (((r.azimuth * 0.9 - f.heading) % 360) + 360) % 360
  return { ...r, turn, dx: p.x - f.x, dy: p.y - f.y, dh }
}

// --- Zapisy terenowe ---

export interface FieldRecord extends XY {
  id: string
  /** Numer punktu projektu. */
  point: string
  crs: string
  acc: number
  spread: number
  samples: number
  note: string
  time: number
  photo: Blob | null
  /** Pomiar odbiornikiem; starsze zapisy i pomiary telefonem tego nie mają. */
  h?: number | null
  gnss?: Quality
  /** Pomiar kontrolny: różnice względem punktu projektu (pomiar − punkt) [m]. */
  check?: Shift
}
export interface Shift {
  dx: number
  dy: number
  dh: number | null
}
/** Różnica pomiaru względem punktu o tym numerze. */
export function shiftOf(at: Mean, id: string): Shift | null {
  const p = findPoint(id.trim())
  return p ? { dx: at.x - p.x, dy: at.y - p.y, dh: at.h !== null && p.h !== null ? at.h - p.h : null } : null
}
/** Wcześniejsze pomiary tego punktu, z którymi można uśrednić nowy. */
export const earlier = (id: string) => gps.records.filter((r) => r.point === id.trim() && r.crs === project.crs && !r.check && (!r.gnss || r.gnss.heights === heightsName()))

function db(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open('pikieta-teren', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('zapisy', { keyPath: 'id' })
    r.onsuccess = () => ok(r.result)
    r.onerror = () => no(r.error)
  })
}
async function store<R>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<R>): Promise<R> {
  const d = await db()
  try {
    return await new Promise<R>((ok, no) => {
      const t = d.transaction('zapisy', mode)
      const r = work(t.objectStore('zapisy'))
      t.oncomplete = () => ok(r.result)
      t.onerror = t.onabort = () => no(t.error ?? new Error('IndexedDB'))
    })
  } finally {
    d.close()
  }
}
const failed = (e: unknown) => notify(T('Nie udało się zapisać w pamięci urządzenia: {0}', e instanceof Error ? e.message : String(e)), 'error')

export async function loadRecords() {
  try {
    gps.records = (await store('readonly', (s) => s.getAll() as IDBRequest<FieldRecord[]>)).sort((a, b) => b.time - a.time)
  } catch (e) {
    failed(e)
  }
}

/** Zdjęcie pomniejszone do 2000 px: czytelne, a sto zdjęć mieści się w pamięci przeglądarki. */
export async function shrink(file: Blob): Promise<Blob> {
  const img = await createImageBitmap(file)
  const k = Math.min(1, 2000 / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  c.width = Math.round(img.width * k)
  c.height = Math.round(img.height * k)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  img.close()
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error(T('Nie udało się odczytać zdjęcia.')))), 'image/jpeg', 0.85))
}

/**
 * Zapis terenowy z notatką i zdjęciem. `point` dodaje punkt do projektu, `check` tylko porównuje z istniejącym,
 * a `average` ustawia punkt na średniej ze wszystkich pomiarów tego numeru.
 */
export async function saveRecord(at: Mean, id: string, note: string, photo: Blob | null, kind: 'point' | 'check' | 'average' = 'point'): Promise<boolean> {
  const name = id.trim() || nextId()
  const before = kind === 'average' ? earlier(name) : []
  const shift = kind === 'check' ? shiftOf(at, name) : null
  if (kind === 'point' && findPoint(name) && !confirm(T('Punkt {0} już jest w projekcie. Zastąpić go nowym pomiarem?', name))) return false
  const r = (v: number) => Math.round(v * 1000) / 1000
  const rec: FieldRecord = {
    id: `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    point: name,
    x: r(at.x),
    y: r(at.y),
    crs: project.crs,
    acc: at.acc,
    spread: at.spread,
    samples: at.n,
    note: note.trim(),
    time: Date.now(),
    photo,
    ...(at.gnss ? { h: at.h === null ? null : r(at.h), gnss: at.gnss } : {}),
    ...(shift ? { check: { dx: r(shift.dx), dy: r(shift.dy), dh: shift.dh === null ? null : r(shift.dh) } } : {}),
  }
  try {
    await store('readwrite', (s) => s.put(rec))
  } catch (e) {
    failed(e)
    return false
  }
  gps.records.unshift(rec)
  if (shift) {
    notify(T('Zapisano pomiar kontrolny punktu {0}.', name))
    return true
  }
  const all = [rec, ...before]
  const avg = (f: (r: FieldRecord) => number) => r(all.reduce((s, x) => s + f(x), 0) / all.length)
  const old = findPoint(name)
  addPoints([{ id: name, x: avg((v) => v.x), y: avg((v) => v.y), h: all.every((v) => v.h != null) ? avg((v) => v.h!) : before.length ? (old?.h ?? null) : null, code: rec.note || (before.length ? (old?.code ?? '') : '') }])
  notify(before.length ? T('Punkt {0} jest średnią z {1} pomiarów.', name, all.length) : T('Zapisano punkt {0}.', name))
  return true
}
export async function removeRecord(rec: FieldRecord) {
  if (!confirm(T('Usunąć zapis punktu {0} razem ze zdjęciem? Punkt w projekcie zostanie.', rec.point))) return
  try {
    await store('readwrite', (s) => s.delete(rec.id))
    gps.records = gps.records.filter((r) => r.id !== rec.id)
  } catch (e) {
    failed(e)
  }
}

export const SOLUTION: Record<Solution, string> = { fixed: 'fixed', float: 'float', dgps: 'DGPS', single: T('autonomiczne'), other: T('inne') }

const cell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)
export const photoName = (r: FieldRecord) => `${r.point.replace(/[^\p{L}\p{N}_-]+/gu, '_')}_${new Date(r.time).toISOString().slice(0, 19).replace(/[:T-]/g, '')}.jpg`
const three = (v: number | null | undefined) => (v == null ? '' : v.toFixed(3))
export function recordsCsv(list: FieldRecord[]): string {
  const rows = list.map((r) => {
    const g = r.gnss
    const more = g
      ? [three(r.h), g.heights, three(g.accH), g.solution, String(g.sats), g.pdop === null ? '' : String(g.pdop), g.age === null ? '' : String(g.age), g.station, three(g.antenna), new Date(g.from).toISOString(), new Date(g.to).toISOString()]
      : Array(11).fill('')
    return [r.point, r.x.toFixed(3), r.y.toFixed(3), r.crs, r.acc.toFixed(g ? 3 : 1), String(r.samples), new Date(r.time).toISOString(), r.note, r.photo ? photoName(r) : '', ...more, three(r.check?.dx), three(r.check?.dy), three(r.check?.dh)].map(cell).join(';')
  })
  const head = 'nr;x;y;uklad;dokladnosc_m;pomiarow;czas_utc;notatka;zdjecie;h;uklad_wysokosci;blad_h_m;rozwiazanie;satelity;pdop;wiek_poprawek_s;stacja;antena_m;od_utc;do_utc;kontrola_dx;kontrola_dy;kontrola_dh'
  return [head, ...rows, ''].join('\r\n')
}
/** Dziennik pomiaru GNSS jako pozycja raportu, od najstarszego. */
export function reportRecords() {
  const list = gps.records.filter((r) => r.gnss).reverse()
  const n = (v: number | null | undefined, d = 3) => (v == null ? '' : v.toFixed(d))
  const when = (t: number) => new Date(t).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'medium' })
  const uniq = (f: (r: FieldRecord) => string) => [...new Set(list.map(f).filter(Boolean))].join(', ')
  const checks = list.filter((r) => r.check)
  const s = (v: number | null) => (v === null ? '' : `${v > 0 ? '+' : ''}${v.toFixed(3)}`)
  addReport({
    title: T('Dziennik pomiaru GNSS'),
    params: [
      [T('Układ współrzędnych'), uniq((r) => r.crs)],
      [T('Układ wysokości'), uniq((r) => r.gnss!.heights)],
      [T('Pomiarów'), String(list.length)],
    ],
    table: {
      head: [T('Nr'), 'X', 'Y', 'H', T('Rozw.'), 'mp', 'mh', T('Sat.'), 'PDOP', T('Epok'), T('Antena'), T('Czas')],
      rows: list.map((r) => [r.check ? T('{0} (kontrola)', r.point) : r.point, n(r.x), n(r.y), n(r.h), SOLUTION[r.gnss!.solution], n(r.acc), n(r.gnss!.accH), String(r.gnss!.sats), n(r.gnss!.pdop, 1), String(r.samples), n(r.gnss!.antenna), when(r.gnss!.from || r.time)]),
      right: [false, true, true, true, false, true, true, true, true, true, true, false],
    },
    ...(checks.length ? { results: checks.map((r): [string, string] => [T('Kontrola na punkcie {0}', r.point), `dX ${s(r.check!.dx)}  dY ${s(r.check!.dy)}${r.check!.dh === null ? '' : `  dH ${s(r.check!.dh)}`} m`]) } : {}),
    ...(list.some((r) => r.gnss!.estimated) ? { notes: [T('Część błędów oszacowano z rodzaju rozwiązania i HDOP, bo odbiornik nie podał własnych (GST).')] } : {}),
    // Bez rysunku: szkic z ostatniego obliczenia nie dotyczy tego dziennika.
    drawing: undefined,
  })
}
/** Archiwum z wykazem i zdjęciami. */
export async function exportRecords() {
  const list = [...gps.records].reverse()
  const files: [string, Uint8Array][] = [['zapisy.csv', new TextEncoder().encode('﻿' + recordsCsv(list))]]
  for (const r of list) if (r.photo) files.push([`zdjecia/${photoName(r)}`, new Uint8Array(await r.photo.arrayBuffer())])
  const [{ zipStore }, { saveBytes }] = await Promise.all([import('./rastertiles.svelte'), import('./files.svelte')])
  const saved = await saveBytes('teren.zip', zipStore(files), { name: 'ZIP', extensions: ['zip'], mime: 'application/zip' })
  if (saved) notify(T('Zapisano {0}.', saved.split(/[\\/]/).pop()!))
}

// --- Ślad ---

export async function finishTrack() {
  const track = gps.track ?? []
  gps.track = null
  if (track.length < 2) return notify(T('Ślad jest pusty: nie było ruchu.'), 'error')
  const at = track.map((f) => (f.crs === project.crs ? f : transformXY(epsgOf(f.crs), epsgOf(project.crs), f))).filter((f): f is Fix => !!f)
  const crs = { type: 'name', properties: { name: `urn:ogc:def:crs:EPSG::${epsgOf(project.crs)}` } }
  const day = new Date(track[0].time).toISOString().slice(0, 16).replace(/[:T]/g, '-')
  const line = { type: 'Feature', properties: { od: new Date(track[0].time).toISOString(), do: new Date(track.at(-1)!.time).toISOString() }, geometry: { type: 'LineString', coordinates: at.map((f) => [f.y, f.x]) } }
  const name = `slad_${day}.geojson`
  const { addLayer } = await import('./gml.svelte')
  await addLayer(name, { files: [{ name, file: new Blob([JSON.stringify({ type: 'FeatureCollection', crs, features: [line] })]) }] })
}
