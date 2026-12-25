// Pozycja z GPS urządzenia i zapisy terenowe: punkt z uśrednionego pomiaru, notatka, zdjęcie, ślad.
// Zapisy leżą w bazie przeglądarki (IndexedDB), więc zdjęcia przetrwają zamknięcie programu bez zasięgu.
import { T } from './i18n'
import { azimuthDistance, epsgOf, transformXY, type XY } from './core'
import { ensureCrs, loadGeo } from './crs'
import { position, type Fix } from './position.svelte'
import { addPoints, findPoint, nextId, notify, project, showGps } from './project.svelte'
import { workspace } from './workspace.svelte'

// --- Pomiar ---

export const gps = $state<{
  error: string
  /** Mapa idzie za pozycją. */
  follow: boolean
  /** Trwa uśrednianie: ile sekund ma trwać i kiedy się zaczęło. */
  measuring: { seconds: number; start: number } | null
  samples: Fix[]
  track: Fix[] | null
  /** Punkt, do którego prowadzi strzałka. */
  target: string
  records: FieldRecord[]
}>({ error: '', follow: true, measuring: null, samples: [], track: null, target: '', records: [] })

let watch: number | null = null
let lock: { release(): Promise<void> } | null = null

/** Układ punktów: projektu, chyba że nie da się do niego przeliczyć. */
function toFix(p: GeolocationPosition): Fix | null {
  const c = p.coords
  const q = transformXY(4326, epsgOf(project.crs), { x: c.latitude, y: c.longitude })
  if (!q) return null
  return { x: q.x, y: q.y, crs: project.crs, acc: c.accuracy, heading: c.heading !== null && Number.isFinite(c.heading) && (c.speed ?? 0) > 0.3 ? c.heading : null, time: p.timestamp }
}

export async function startGps() {
  showGps()
  if (position.on) return
  gps.error = ''
  if (!('geolocation' in navigator)) return void (gps.error = T('To urządzenie nie udostępnia programowi położenia.'))
  position.on = true
  try {
    // Stopnie na układ projektu przelicza moduł układów.
    await Promise.all([loadGeo(), ensureCrs(project.crs)])
  } catch (e) {
    gps.error = e instanceof Error ? e.message : String(e)
    position.on = false
    return
  }
  watch = navigator.geolocation.watchPosition(
    (p) => {
      const fix = toFix(p)
      if (!fix) return void (gps.error = T('Położenia nie da się przeliczyć do układu projektu.'))
      const first = !position.fix
      gps.error = ''
      position.fix = fix
      if (gps.measuring) gps.samples.push(fix)
      if (gps.track && moved(gps.track.at(-1), fix)) gps.track.push(fix)
      if (gps.follow) first ? center() : workspace.map?.ensureVisible(fix)
    },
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
  // Ekran nie gaśnie w trakcie pracy: uśpione urządzenie przestaje podawać pozycję.
  lock = await (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<typeof lock> } }).wakeLock?.request('screen').catch(() => null) ?? null
}
export function stopGps() {
  if (watch !== null) navigator.geolocation.clearWatch(watch)
  watch = null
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
  workspace.map?.setViewState([f.y, f.x], Math.min(v?.resolution ?? 1, Math.max(0.2, f.acc / 40)), f.crs)
}

/** Nowy punkt śladu dopiero po ruchu większym niż drgania pozycji. */
const moved = (a: Fix | undefined, b: Fix) => !a || Math.hypot(a.x - b.x, a.y - b.y) > Math.max(2, Math.min(b.acc, 10) / 2)

export interface Mean {
  x: number
  y: number
  /** Rozrzut pomiarów wokół średniej [m]. */
  spread: number
  acc: number
  n: number
}
/** Średnia ważona dokładnością; kolejne pozycje z telefonu są zależne, więc dokładność się od niej nie poprawia. */
export function mean(list: Pick<Fix, 'x' | 'y' | 'acc'>[]): Mean | null {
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
  return { ...m, spread, acc: Math.min(...list.map((f) => f.acc)), n: list.length }
}

/** Kierunek i odległość do punktu projektu. */
export function guide(to: string): { distance: number; azimuth: number; turn: number | null; dx: number; dy: number } | null {
  const [f, p] = [position.fix, findPoint(to.trim())]
  if (!f || !p) return null
  const r = azimuthDistance(f, p)
  if (!r) return { distance: 0, azimuth: 0, turn: null, dx: 0, dy: 0 }
  const turn = f.heading === null ? null : (((r.azimuth * 0.9 - f.heading) % 360) + 360) % 360
  return { ...r, turn, dx: p.x - f.x, dy: p.y - f.y }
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
}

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

/** Dodaje punkt do projektu i zapis terenowy z notatką i zdjęciem. */
export async function saveRecord(at: Mean, id: string, note: string, photo: Blob | null): Promise<boolean> {
  const name = id.trim() || nextId()
  if (findPoint(name) && !confirm(T('Punkt {0} już jest w projekcie. Zastąpić go nowym pomiarem?', name))) return false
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
  }
  try {
    await store('readwrite', (s) => s.put(rec))
  } catch (e) {
    failed(e)
    return false
  }
  gps.records.unshift(rec)
  addPoints([{ id: name, x: rec.x, y: rec.y, h: null, code: rec.note }])
  notify(T('Zapisano punkt {0}.', name))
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

const cell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)
export const photoName = (r: FieldRecord) => `${r.point.replace(/[^\p{L}\p{N}_-]+/gu, '_')}_${new Date(r.time).toISOString().slice(0, 19).replace(/[:T-]/g, '')}.jpg`
export function recordsCsv(list: FieldRecord[]): string {
  const rows = list.map((r) => [r.point, r.x.toFixed(3), r.y.toFixed(3), r.crs, r.acc.toFixed(1), String(r.samples), new Date(r.time).toISOString(), r.note, r.photo ? photoName(r) : ''].map(cell).join(';'))
  return ['nr;x;y;uklad;dokladnosc_m;pomiarow;czas_utc;notatka;zdjecie', ...rows, ''].join('\r\n')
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
