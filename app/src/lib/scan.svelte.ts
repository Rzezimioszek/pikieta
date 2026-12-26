// Kalibracja skanu: obraz bez georeferencji, punkty dostosowania i zapis w układzie mapy jako GeoTIFF.
// Przekształcenie liczy rdzeń (`pikieta_calc::georef`), a obraz przelicza silnik rastrów.
import { transform } from 'ol/proj'
import type { PdfMap } from './geopdf'
import { coreText, LOCALE, T } from './i18n'
import { epsgOf, transformXY } from './core'
import { crsLabel, ensureCrs, geoNow, loadGeo } from './crs'
import { openText, saveBytes, saveText } from './files.svelte'
import { grids, type GridSource, type ScanInfo } from './grid-engine'
import { fitTo } from './layers.svelte'
import type { PinPick } from './portals.svelte'
import { env, findPoint, notify, project, showScan } from './project.svelte'
import { scanMap, type ScanMark, type ScanPoint } from './scanmap.svelte'
import { addRaster, baseOf, rasters, removeRaster } from './raster.svelte'

export type GeorefKind = 'helmert' | 'affine' | 'projective' | 'poly2' | 'poly3' | 'spline'
export interface GeorefFit {
  m0: number | null
  /** Wielkość piksela skanu w terenie [m]. */
  piksel: number
  /** Obrót skanu w prawo [g]. */
  obrot: number
  /** Skan wychodzi w lustrzanym odbiciu: zwykle zamienione X i Y. */
  odbicie: boolean
  /** `v`: odchyłki (wschód, północ); `bez`: odległość od kalibracji na pozostałe punkty. */
  punkty: { v: [number, number]; bez: number | null }[]
  /** Obrys skanu [wschód, północ]. */
  ramka: number[][]
  /** `[E0, dE/kol, dE/wiersz, N0, dN/kol, dN/wiersz]`, gdy przekształcenie jest liniowe. */
  liniowe: [number, number, number, number, number, number] | null
}
/** Kalibracja skanu na punkty (moduł układów musi być wczytany) `[kolumna, wiersz, wschód, północ]`. Rzuca wyjątek z opisem błędu. */
export function georef(rodzaj: GeorefKind, punkty: number[][], rozmiar: [number, number]): GeorefFit {
  try {
    return JSON.parse(geoNow()!.georef(JSON.stringify({ rodzaj, punkty, rozmiar })))
  } catch (e) {
    throw new Error(coreText(e instanceof Error ? e.message : String(e)))
  }
}

export const KINDS: [GeorefKind, number][] = [
  ['helmert', 2],
  ['affine', 3],
  ['projective', 4],
  ['poly2', 6],
  ['poly3', 10],
  ['spline', 4],
]
export const kindName = (k: GeorefKind) =>
  ({
    helmert: T('Helmerta (obrót i jedna skala)'),
    affine: T('Afiniczne (skurcz papieru)'),
    projective: T('Rzutowe (zdjęcie kartki)'),
    poly2: T('Wielomian 2. stopnia'),
    poly3: T('Wielomian 3. stopnia'),
    spline: T('Funkcje sklejane (dokładnie przez punkty)'),
  })[k]

export const scan = $state<{
  doc: string
  name: string
  info: ScanInfo | null
  points: ScanPoint[]
  kind: GeorefKind
  crs: string
  /** Wielkość piksela wyniku; puste: jak na skanie. */
  cell: string
  sharp: boolean
  busy: string
  /** Warstwa z ostatniej kalibracji: kolejna ją zastępuje. */
  result: string
}>({ doc: '', name: '', info: null, points: [], kind: 'affine', crs: project.crs, cell: '', sharp: false, busy: '', result: '' })

/** PDF, w którym trzeba wybrać stronę i rozdzielczość. */
type OpenPdf = {
  name: string
  doc: Awaited<ReturnType<(typeof import('./pdf'))['openPdf']>>
  /** Mapy z zapisanym położeniem na kolejnych stronach. */
  maps: PdfMap[][]
}
class PdfNow {
  v = $state.raw<OpenPdf | null>(null)
}
const pdfNow = new PdfNow()
export const currentPdf = () => pdfNow.v

export const SCAN_EXT = ['png', 'jpg', 'jpeg', 'tif', 'tiff', 'pdf']
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const stem = (n: string) => n.replace(/\.\w+$/, '')

// --- Otwieranie ---

export async function openScan(name: string, source: GridSource) {
  showScan()
  scan.busy = T('Wczytywanie skanu…')
  try {
    const [doc] = await Promise.all([grids.openScan(name, source), loadGeo()])
    const info = await grids.scanInfo(doc)
    if (scan.doc) grids.close(scan.doc)
    Object.assign(scan, { doc, name, info, points: [], cell: '', crs: project.crs, result: '' })
    scanMap.picking = null
    pdfNow.v = null
    await recall()
  } catch (e) {
    notify(T('Nie udało się wczytać {0}: {1}', name, message(e)), 'error')
  } finally {
    scan.busy = ''
  }
}

export async function openPdfScan(name: string, source: { path: string } | { blob: Blob }) {
  showScan()
  scan.busy = T('Otwieranie PDF…')
  try {
    let data: Uint8Array
    if ('path' in source) data = await (await import('@tauri-apps/plugin-fs')).readFile(source.path)
    else data = new Uint8Array(await source.blob.arrayBuffer())
    // PDF.js przejmuje bufor, więc położenie map czytamy przed nim.
    const maps = await (await import('./geopdf')).readMaps(data).catch(() => [])
    pdfNow.v = { name, doc: await (await import('./pdf')).openPdf(data), maps }
  } catch (e) {
    notify(T('Nie udało się wczytać {0}: {1}', name, message(e)), 'error')
  } finally {
    scan.busy = ''
  }
}
export async function takePage(page: number, dpi: number) {
  const now = pdfNow.v
  if (!now) return
  scan.busy = T('Zamiana strony na obraz…')
  try {
    const blob = await (await import('./pdf')).pageImage(now.doc, page, dpi)
    await openScan(now.doc.numPages > 1 ? `${stem(now.name)}_${page}.png` : `${stem(now.name)}.png`, { blob })
    void now.doc.loadingTask.destroy()
  } catch (e) {
    notify(message(e), 'error')
  } finally {
    scan.busy = ''
  }
}
/** Mapa ze strony PDF z zapisanym położeniem: od razu warstwa, bez wskazywania punktów. */
export async function takeMap(page: number, dpi: number, m: PdfMap) {
  const now = pdfNow.v
  if (!now) return
  scan.busy = T('Zamiana strony na obraz…')
  try {
    const crs = m.epsg ? `EPSG:${m.epsg}` : project.crs
    const [[x0, y0, x1, y1], to] = [m.box, await ensureCrs(crs).then(() => crs, () => project.crs)]
    const { blob, at } = await (await import('./pdf')).mapImage(now.doc, page, dpi, m.box, m.points.map((p) => [x0 + p.at[0] * (x1 - x0), y0 + p.at[1] * (y1 - y0)]))
    await openScan(`${stem(now.name)}${now.doc.numPages > 1 ? `_${page}` : ''}.png`, { blob })
    if (!scan.doc) return
    scan.crs = to
    scan.kind = 'affine'
    scan.points = m.points.map((p, i) => {
      const [e, n] = transform([p.geo[1], p.geo[0]], 'EPSG:4326', to)
      return { col: at[i][0], row: at[i][1], target: `${f3(n)} ${f3(e)}`, use: true }
    })
    void now.doc.loadingTask.destroy()
    const c = calibrate()
    if (c) await run(c)
  } catch (e) {
    notify(message(e), 'error')
  } finally {
    scan.busy = ''
  }
}
export function closePdf() {
  void pdfNow.v?.doc.loadingTask.destroy()
  pdfNow.v = null
}

export async function pickScan() {
  if (grids.native) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const path = await open({ multiple: false, filters: [{ name: T('Skany (PNG, JPEG, TIFF, PDF)'), extensions: SCAN_EXT }] })
    if (path) await openAny(baseOf(path), { path })
    return
  }
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = SCAN_EXT.map((e) => `.${e}`).join(',')
  input.onchange = () => input.files?.[0] && void openAny(input.files[0].name, { blob: input.files[0] })
  input.click()
}
export const openAny = (name: string, source: { path: string } | { blob: Blob }) => (/\.pdf$/i.test(name) ? openPdfScan(name, source) : openScan(name, source))

// --- Pamięć punktów: ten sam skan po ponownym otwarciu ma swoje punkty ---

const MEMORY = 'pikieta.skany.v1'
type Memory = Record<string, { points: ScanPoint[]; kind: GeorefKind; crs: string }>
const keyOf = () => `${scan.name}|${scan.info?.width}x${scan.info?.height}`
function memory(): Memory {
  try {
    return JSON.parse(localStorage.getItem(MEMORY) ?? '{}') as Memory
  } catch {
    return {}
  }
}
/** Zapamiętuje punkty otwartego skanu (ostatnie 10 skanów). */
export function remember() {
  if (!scan.doc) return
  const all = memory()
  delete all[keyOf()]
  if (scan.points.length) all[keyOf()] = { points: $state.snapshot(scan.points), kind: scan.kind, crs: scan.crs }
  try {
    localStorage.setItem(MEMORY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-10))))
  } catch {
    // Brak miejsca: punkty zostają do zamknięcia programu.
  }
}
async function recall() {
  const old = memory()[keyOf()]
  if (!old?.points?.length) return
  try {
    await ensureCrs(old.crs)
  } catch {
    return
  }
  scan.points = old.points
  scan.kind = old.kind
  scan.crs = old.crs
  notify(T('Przywrócono {0} punktów tego skanu.', old.points.length))
}

// --- Punkty ---

/** Liczby wpisane w różnych zapisach: „5788450,12 7500850,3” albo z kropką i średnikiem. */
function numbers(text: string): number[] {
  return text
    .trim()
    .split(/[\s;]+/)
    .filter(Boolean)
    .map((t) => Number(t.replace(/,$/, '').replace(',', '.')))
}
/** Cel punktu w układzie skanu: [wschód, północ]; `null`, gdy tekstu nie da się zrozumieć. */
export function targetOf(text: string): [number, number] | null {
  const p = text.trim() ? findPoint(text.trim()) : undefined
  if (p) {
    const q = scan.crs === project.crs ? p : transformXY(epsgOf(project.crs), epsgOf(scan.crs), p)
    return q && [q.y, q.x]
  }
  const v = numbers(text)
  return v.length === 2 && v.every(Number.isFinite) ? [v[1], v[0]] : null
}
const f3 = (v: number) => v.toFixed(3)

export interface Calibration {
  fit: GeorefFit
  /** Punkty użyte w obliczeniu, w kolejności odchyłek. */
  used: ScanPoint[]
}
export const usable = () => scan.points.filter((p) => p.use && targetOf(p.target))
/** Kalibracja na wypełnione i włączone punkty; `null`, gdy jest ich za mało. Błąd danych jest wyjątkiem. */
export function calibrate(): Calibration | null {
  const used = usable()
  if (!scan.info || used.length < KINDS.find(([k]) => k === scan.kind)![1]) return null
  return { used, fit: georef(scan.kind, used.map((p) => [p.col, p.row, ...targetOf(p.target)!]), [scan.info.width, scan.info.height]) }
}

export function addScanPoint(col: number, row: number) {
  const r = (v: number) => Math.round(v * 100) / 100
  scan.points.push({ col: r(col), row: r(row), target: '', use: true })
  const p = scan.points[scan.points.length - 1]
  // Na telefonie panel zasłania mapę, więc wskazywanie włącza się dopiero przyciskiem.
  if (!env.phone) pickOnMap(p)
}

/** Włącza wskazywanie miejsca punktu na mapie. */
export function pickOnMap(p: ScanPoint) {
  Object.assign(scanMap, { picking: p, number: scan.points.indexOf(p) + 1, onpick: onScanPick })
}
/** Miejsce wskazane na mapie: bliski punkt projektu wpisuje się numerem, inne miejsce współrzędnymi. */
function onScanPick(pick: PinPick) {
  const point = scanMap.picking
  scanMap.picking = null
  scanMap.at = Date.now()
  if (!point) return
  const [e, n] = pick.p0
  const near = 8 * pick.resolution
  let best: { id: string; d: number } | null = null
  for (const p of project.points) {
    const d = Math.hypot(p.y - e, p.x - n)
    if (d <= near && (!best || d < best.d)) best = { id: p.id, d }
  }
  if (best) return void (point.target = best.id)
  const q = scan.crs === project.crs ? { x: n, y: e } : transformXY(epsgOf(project.crs), epsgOf(scan.crs), { x: n, y: e })
  if (!q) return notify(T('Tego miejsca nie da się przeliczyć do układu {0}.', crsLabel(scan.crs)), 'error')
  point.target = `${f3(q.x)} ${f3(q.y)}`
}

/** Cele punktów i ramka skanu na mapie. */
export function scanMarks(): ScanMark[] {
  if (!scan.doc || !env.core) return []
  const marks: ScanMark[] = usable().map((p) => ({ at: targetOf(p.target)!, ring: null, error: false, line: true }))
  try {
    const c = calibrate()
    if (marks.length && c) marks[0].ring = c.fit.ramka
  } catch {
    // Bez ramki: panel mówi, co jest nie tak.
  }
  return marks
}

export async function setScanCrs(crs: string) {
  try {
    await ensureCrs(crs)
    scan.crs = crs
  } catch (e) {
    notify(message(e), 'error')
  }
}

// --- Plik punktów (jak „.points” z QGIS) ---

const POINTS = { name: T('Punkty kalibracji (QGIS)'), extensions: ['points'], mime: 'text/plain' }
export async function savePoints() {
  const rows = scan.points.flatMap((p) => {
    const t = targetOf(p.target)
    return t ? [`${t[0]},${t[1]},${p.col},${-p.row},${p.use ? 1 : 0},0,0,0`] : []
  })
  if (!rows.length) return notify(T('Żaden punkt nie ma jeszcze współrzędnych.'), 'error')
  const text = [`#CRS: ${scan.crs}`, 'mapX,mapY,sourceX,sourceY,enable,dX,dY,residual', ...rows, ''].join('\n')
  const saved = await saveText(`${stem(scan.name)}.points`, text, POINTS)
  if (saved) notify(T('Zapisano {0}.', baseOf(saved)))
}
export function readPoints(text: string): ScanPoint[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'))
  const head = lines[0]?.split(',').map((h) => h.trim().toLowerCase()) ?? []
  const at = (...names: string[]) => head.findIndex((h) => names.includes(h))
  const cols = [at('mapx'), at('mapy'), at('sourcex', 'pixelx'), at('sourcey', 'pixely')]
  if (cols.includes(-1)) throw new Error(T('To nie jest plik punktów z georeferencera QGIS (.points).'))
  const on = at('enable')
  return lines.slice(1).flatMap((l) => {
    const v = l.split(',').map(Number)
    const [e, n, c, r] = cols.map((i) => v[i])
    return [e, n, c, r].every(Number.isFinite) ? [{ col: c, row: -r, target: `${f3(n)} ${f3(e)}`, use: on < 0 || v[on] !== 0 }] : []
  })
}
export async function loadPoints() {
  const file = await openText(POINTS)
  if (!file) return
  try {
    const points = readPoints(file.text)
    const crs = /#CRS:.*?(EPSG:\d+)/i.exec(file.text)?.[1] ?? /ID\["EPSG",(\d+)\]\]\s*$/m.exec(file.text)?.[1]
    if (crs) await setScanCrs(crs.toUpperCase().startsWith('EPSG') ? crs.toUpperCase() : `EPSG:${crs}`)
    scan.points = points
    notify(T('Wczytano {0} punktów z {1}.', points.length, file.name))
  } catch (e) {
    notify(message(e), 'error')
  }
}

// --- Wynik ---

export async function run(c: Calibration) {
  const cell = scan.cell.trim() ? Number(scan.cell.replace(',', '.')) : undefined
  if (cell !== undefined && !(cell > 0)) return notify(T('Rozmiar komórki musi być dodatni.'), 'error')
  const name = `${stem(scan.name)}_${epsgOf(scan.crs)}.tif`
  const args = { kind: scan.kind, points: c.used.map((p) => [p.col, p.row, ...targetOf(p.target)!]), epsg: epsgOf(scan.crs), cell, resampling: scan.sharp ? 'nearest' : 'bilinear' }
  let out: string | undefined
  if (grids.native) {
    const { save } = await import('@tauri-apps/plugin-dialog')
    out = (await save({ defaultPath: name, filters: [{ name: 'GeoTIFF', extensions: ['tif'] }] })) ?? undefined
    if (!out) return
  }
  scan.busy = T('Kalibracja…')
  try {
    // Poprzedni wynik schodzi z mapy przed zapisem: plik o tej samej nazwie byłby jeszcze otwarty.
    const old = rasters.layers.find((l) => l.id === scan.result || (out && l.path === out))
    if (old) removeRaster(old)
    const r = await grids.process(scan.doc, 'georef', args, out)
    const l = await addRaster(out ? baseOf(out) : name, out ? { path: out } : { blob: new Blob([r.bytes as BlobPart]) }, { quiet: true })
    if (!l) return
    scan.result = l.id
    if (!env.phone) fitTo(l.extent, l.crs)
    notify(T('{0}: skan jest na mapie{1}.', l.name, c.fit.m0 === null ? '' : T(', błąd średni {0} m', c.fit.m0.toLocaleString(LOCALE, { maximumFractionDigits: 3 }))))
  } catch (e) {
    notify(message(e), 'error')
  } finally {
    scan.busy = ''
  }
}

/** Plik WLD do oryginału: tylko dla przekształceń liniowych. */
export async function saveWorld(g: NonNullable<GeorefFit['liniowe']>) {
  const [e0, ec, er, n0, nc, nr] = g
  const text = [ec, nc, er, nr, e0 + (ec + er) / 2, n0 + (nc + nr) / 2].map((v) => String(v)).join('\n') + '\n'
  const ext = scan.name.split('.').pop()!.toLowerCase()
  const world = ext.length >= 3 ? `${ext[0]}${ext[ext.length - 1]}w` : 'wld'
  const saved = await saveBytes(`${stem(scan.name)}.${world}`, new TextEncoder().encode(text), { name: 'WLD', extensions: [world], mime: 'text/plain' })
  if (saved) notify(T('Zapisano {0}. Trzymaj go obok skanu, pod tą samą nazwą.', baseOf(saved)))
}
