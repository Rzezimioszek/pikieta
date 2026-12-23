// Rastry i chmury punktów na mapie. Plik czyta silnik (`grid-engine.ts`), kawałkami, a mapa dostaje kafle
// w układzie projektu. Warstwy z dysku (komputer) i z adresu wracają po ponownym uruchomieniu; plik
// wskazany w przeglądarce działa do zamknięcia strony.
import { LOCALE, T } from './i18n'
import { isTauri } from '@tauri-apps/api/core'
import { epsgOf } from './core'
import { engine as layerEngine } from './gml-engine'
import { grids, type GridInfo, type GridSource } from './grid-engine'
import { note1965 } from './crs'
import { notify, project, ui } from './project.svelte'
import { RAMPS } from './style'
import { convert, gdalInfo, gdalMissing, needsGdal } from './gdal.svelte'
import { groupOn } from './tree.svelte'

export type RasterMode = 'rgb' | 'ramp' | 'palette' | 'shade' | 'relief'
/** Styl rastra (`Paint` w `pikieta-grid`). */
export interface RasterStyle {
  mode: RasterMode
  bands: number[]
  range?: [number, number][]
  colors?: string[]
  exaggeration?: number
  azimuth?: number
  altitude?: number
  nodata?: number | null
}
/** Styl chmury punktów. */
export interface CloudStyle {
  by: 'class' | 'height' | 'intensity' | 'rgb'
  /** Pokazywane klasy; pusta lista: wszystkie. */
  classes: number[]
  size: number
  range?: [number, number][]
  colors?: string[]
}

export class RasterLayer {
  readonly id: string
  name = $state('')
  /** Układ pliku (`EPSG:…`). Siatka ASCII i część plików LAS go nie zapisuje, wtedy można go zmienić. */
  crs = $state('EPSG:2180')
  visible = $state(true)
  opacity = $state(1)
  style = $state.raw<RasterStyle | CloudStyle>({ mode: 'ramp', bands: [1] })
  info: GridInfo
  /** Dokument w silniku. */
  readonly doc: string
  readonly source: GridSource
  /** Zmienia się, gdy kafle trzeba narysować od nowa. */
  rev = $state(0)

  constructor(name: string, doc: string, info: GridInfo, crs: string, source: GridSource, id?: string) {
    this.id = id ?? `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    this.name = name
    this.doc = doc
    this.info = info
    this.crs = crs
    this.source = source
  }

  get extent() {
    return this.info.extent
  }
  /** Plik na dysku (komputer). */
  get path() {
    return 'path' in this.source ? this.source.path : undefined
  }

  /** Widoczny na mapie: włączony razem ze wszystkimi grupami nad nim. */
  get on() {
    return this.visible && groupOn(`r:${this.id}`)
  }

  /** Raster z wysokościami: jeden kanał, który nie jest zdjęciem ani mapą klas. */
  get heights() {
    const i = this.info
    return i.kind === 'raster' && !i.palette && i.bands.length - (i.alpha ? 1 : 0) < 3 && i.bands[0]?.type !== 'uint8'
  }
}

/** Warstwy od spodu (ostatnia na wierzchu). */
export const rasters = $state<{ layers: RasterLayer[]; loading: string }>({ layers: [], loading: '' })

/** Wpis zapamiętany w ustawieniach i w pliku projektu. */
export interface SavedRaster {
  /** Stały identyfikator: miejsce w drzewie warstw. */
  id?: string
  path?: string
  url?: string
  name: string
  crs: string
  visible: boolean
  opacity: number
  style?: RasterStyle | CloudStyle
}

/** Rastry, które da się otworzyć ponownie: z dysku i z adresu. */
export const savedRasters = (): SavedRaster[] =>
  rasters.layers
    .filter((l) => !('blob' in l.source))
    .map((l) => ({
      id: l.id,
      ...('path' in l.source ? { path: l.source.path } : 'url' in l.source ? { url: l.source.url } : {}),
      name: l.name,
      crs: l.crs,
      visible: l.visible,
      opacity: l.opacity,
      style: l.style,
    }))

function remember() {
  ui.rasters = savedRasters()
}
/** Zapis zmian widoczności, krycia, stylu i układu. */
export const persistRaster = () => remember()

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * Otwiera raster albo chmurę punktów. `crs` przyjmowany, gdy plik go nie podaje; domyślnie układ projektu,
 * a dla siatek i plików LAS w module „Polska” PL-1992 (układ danych GUGiK).
 */
export async function addRaster(name: string, source: GridSource, o: { crs?: string; quiet?: boolean; saved?: SavedRaster } = {}): Promise<RasterLayer | null> {
  const crs = o.saved?.crs ?? o.crs ?? 'EPSG:2180'
  rasters.loading = name
  let doc = ''
  try {
    doc = await grids.open(name, source, epsgOf(crs))
    const info = await grids.info(doc)
    if (info.assumed && info.epsg !== epsgOf(crs)) await grids.setEpsg(doc, epsgOf(crs))
    const layer = new RasterLayer(name, doc, info, info.epsg ? `EPSG:${info.epsg}` : crs, source, o.saved?.id)
    layer.style = o.saved?.style ?? (info.kind === 'raster' ? ((await grids.paint(doc)) as RasterStyle) : cloudStyle(info.rgb))
    if (o.saved) {
      layer.visible = o.saved.visible
      layer.opacity = o.saved.opacity
    }
    rasters.layers.push(layer)
    remember()
    if (!o.quiet) notify(`${name}: ${describe(layer)}.`)
    const note = o.quiet ? '' : note1965(layer.crs, project.crs)
    if (note) notify(note)
    return layer
  } catch (e) {
    if (doc) grids.close(doc)
    notify(T('Nie udało się wczytać {0}: {1}', name, message(e)), 'error')
    return null
  } finally {
    rasters.loading = ''
  }
}

export const cloudStyle = (rgb: boolean): CloudStyle => ({ by: rgb ? 'rgb' : 'class', classes: [], size: 2 })

const n = (v: number, d = 0) => v.toLocaleString(LOCALE, { maximumFractionDigits: d })
/** Krótki opis do panelu i komunikatu. */
export function describe(l: RasterLayer): string {
  const i = l.info
  if (i.kind === 'cloud') return T('{0} punktów, {1} pkt/m², H {2}–{3} m', n(i.count), n(i.density, 1), n(i.z[0], 1), n(i.z[1], 1))
  return T('{0} × {1}, komórka {2}, kanały: {3}', n(i.width), n(i.height), n(i.cell[0], 6), i.bands.length)
}

export function removeRaster(layer: RasterLayer) {
  rasters.layers = rasters.layers.filter((l) => l !== layer)
  if (ui.active?.kind === 'raster' && ui.active.id === layer.id) ui.active = null
  grids.close(layer.doc)
  remember()
}

/** Zmienia układ warstwy, której plik go nie podaje. */
export async function setRasterCrs(layer: RasterLayer, crs: string) {
  try {
    await grids.setEpsg(layer.doc, epsgOf(crs))
    layer.crs = crs
    layer.rev++
    remember()
  } catch (e) {
    notify(message(e), 'error')
  }
}

export function setRasterStyle(layer: RasterLayer, style: RasterStyle | CloudStyle) {
  layer.style = style
  layer.rev++
  remember()
}

/** Kolory wyniku analizy terenu; inne operacje zostają przy stylu domyślnym. */
export async function showTerrain(l: RasterLayer, op: string) {
  const paint = (colors: string[], range: [number, number]) => setRasterStyle(l, { mode: 'ramp', bands: [1], range: [range], colors })
  if (op === 'aspect') paint(['#d7191c', '#ffffbf', '#2b83ba', '#abdda4', '#d7191c'], [0, 360])
  if (['slope', 'tri', 'roughness', 'tpi'].includes(op)) {
    const s = await grids.stats(l.doc, 1)
    paint(RAMPS.heat, [s.low, s.high])
  }
}

// --- Wysokości ---

export interface Height {
  h: number
  layer: RasterLayer
}

/** Wysokości w punktach (x północ, y wschód) układu projektu, z najwyższego widocznego rastra z danymi. */
export async function heightsAt(points: { x: number; y: number }[]): Promise<(Height | null)[]> {
  const out: (Height | null)[] = points.map(() => null)
  const epsg = epsgOf(project.crs)
  for (let k = rasters.layers.length - 1; k >= 0; k--) {
    const l = rasters.layers[k]
    if (!l.on || !l.heights) continue
    const left = out.flatMap((v, i) => (v ? [] : [i]))
    if (!left.length) break
    const v = await grids.values(l.doc, 1, left.flatMap((i) => [points[i].y, points[i].x]), epsg)
    left.forEach((i, j) => Number.isFinite(v[j]) && (out[i] = { h: v[j], layer: l }))
  }
  return out
}
/** Czy jest widoczny raster z wysokościami. */
export const hasHeights = () => rasters.layers.some((l) => l.on && l.heights)

// --- Wczytywanie ---

const RASTER_EXT = ['tif', 'tiff', 'asc', 'las', 'laz']
export const isGridFile = (name: string) => new RegExp(`\\.(${RASTER_EXT.join('|')})$`, 'i').test(name)
export const baseOf = (path: string) => decodeURIComponent(path.split(/[?#]/)[0].split(/[\\/]/).pop() ?? path)

/** Okno wyboru rastrów i chmur punktów. */
export async function importRaster() {
  let last: RasterLayer | null = null
  if (isTauri() && layerEngine.native) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const gdal = await gdalInfo()
    const filters = [{ name: T('Rastry i chmury punktów (GeoTIFF, siatka ASCII, LAS, LAZ)'), extensions: RASTER_EXT }]
    if (gdal) filters.push({ name: T('Inne, przez GDAL (IMG, JP2, NetCDF, GRIB)'), extensions: gdal.raster })
    const picked = await open({ multiple: true, filters })
    for (const path of Array.isArray(picked) ? picked : picked ? [picked] : []) {
      const file = needsGdal(path) ? (await convert(path))?.path : path
      if (file) last = (await addRaster(baseOf(file), { path: file })) ?? last
    }
    if (last) show(last)
    return
  }
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.accept = RASTER_EXT.map((e) => `.${e}`).join(',')
  input.onchange = async () => {
    for (const f of input.files ?? []) {
      if (needsGdal(f.name)) notify(gdalMissing(f.name), 'error')
      else last = (await addRaster(f.name, { blob: f })) ?? last
    }
    if (last) show(last)
  }
  input.click()
}

/** Raster z dysku (komputer), np. po zamianie z innego formatu. */
export async function openRasterPath(path: string) {
  const l = await addRaster(baseOf(path), { path })
  if (l) show(l)
}

/** Raster albo COPC pod adresem: czytane są tylko potrzebne kawałki pliku. */
export async function addRasterUrl(url: string): Promise<boolean> {
  const l = await addRaster(baseOf(url), { url })
  if (l) show(l)
  return !!l
}

function show(l: RasterLayer) {
  // Profil czeka właśnie na ten raster, więc jego formularz zostaje na ekranie.
  const a = ui.active
  if (a?.kind === 'calc' && project.calcs.find((c) => c.id === a.id)?.type === 'profile') return
  ui.active = { kind: 'raster', id: l.id }
}

/** Przywraca rastry zapamiętane w ustawieniach. */
export async function restoreRasters() {
  if (ui.rasters?.length) await loadRasters($state.snapshot(ui.rasters) as SavedRaster[])
}

/** Wczytuje zapamiętane rastry; z dysku tylko na komputerze. */
export async function loadRasters(saved: SavedRaster[]) {
  for (const s of saved) {
    const source: GridSource | null = s.path ? (isTauri() && layerEngine.native ? { path: s.path } : null) : s.url ? { url: s.url } : null
    if (source) await addRaster(s.name, source, { quiet: true, saved: s })
  }
  remember()
}
