// Rastry i chmury punktów na mapie. Plik czyta silnik (`grid-engine.ts`), kawałkami, a mapa dostaje kafle
// w układzie projektu. Warstwy z dysku (komputer) i z adresu wracają po ponownym uruchomieniu; plik
// wskazany w przeglądarce działa do zamknięcia strony.
import { coreText, LOCALE, T } from './i18n'
import { isTauri } from '@tauri-apps/api/core'
import { epsgOf } from './core'
import { engine as layerEngine } from './gml-engine'
import { grids, type CloudInfo, type GridInfo, type GridSource, type Place } from './grid-engine'
import { note1965 } from './crs'
import { closeLayerDoc, env, notify, openLayerDoc, project, ui } from './project.svelte'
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
  by: 'class' | 'height' | 'intensity' | 'rgb' | 'above' | 'change'
  /** Pokazywane klasy; pusta lista: wszystkie. */
  classes: number[]
  size: number
  range?: [number, number][]
  colors?: string[]
}

/** Kolor rysowany jako przezroczysty: każda składowa różni się od niego najwyżej o `tol` (0–255). */
export interface ClearColor {
  color: string
  tol: number
}
/** Maska rastra: wieloboki, wewnątrz których (`inside`) albo poza którymi (`outside`) rastra nie widać. */
export interface RasterMask {
  id: string
  name: string
  hide: 'inside' | 'outside'
  on: boolean
  /** Układ współrzędnych wieloboków. */
  crs: string
  /** Wieloboki → pierścienie (pierwszy zewnętrzny) → punkty [wschód, północ]. */
  polygons: number[][][][]
}

/** Para do wpasowania: numer punktu projektu i jego współrzędne „x y z” w pliku. */
export interface FitPair {
  id: string
  local: string
  use: boolean
}

export class RasterLayer {
  readonly id: string
  name = $state('')
  /** Układ pliku (`EPSG:…`). Siatka ASCII i część plików LAS go nie zapisuje, wtedy można go zmienić. */
  crs = $state('EPSG:2180')
  visible = $state(true)
  opacity = $state(1)
  style = $state.raw<RasterStyle | CloudStyle>({ mode: 'ramp', bands: [1] })
  info = $state.raw<GridInfo>({} as GridInfo)
  /** Położenie chmury albo modelu 3D. */
  place = $state.raw<Place>({ at: [0, 0, 0], turn: 0, scale: 1, yUp: false })
  pairs = $state<FitPair[]>([])
  /** Położenie zapisane w pliku. */
  filePlace: Place | null = null
  /** Dokument w silniku. */
  readonly doc: string
  readonly source: GridSource
  /** Zmienia się, gdy kafle trzeba narysować od nowa. */
  rev = $state(0)
  /** Kolory przezroczyste. */
  clear = $state.raw<ClearColor[]>([])
  /** Maski (kolejność bez znaczenia). */
  masks = $state.raw<RasterMask[]>([])
  /** Wartości to nie wysokości (spadki, zlewnie, gęstość), więc raster nie jest terenem. */
  plain = $state(false)
  /** Mapa offline w pamięci programu: jej numer w `offline.ts`. */
  stored: string | undefined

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

  /** Jeden kanał z liczbami: może być terenem. */
  get numeric() {
    const i = this.info
    return i.kind === 'raster' && !i.palette && i.bands.length - (i.alpha ? 1 : 0) < 3 && i.bands[0]?.type !== 'uint8'
  }

  /** Widoczny na mapie: włączony razem ze wszystkimi grupami nad nim. */
  get on() {
    return this.visible && groupOn(`r:${this.id}`)
  }

  /** Podaje wysokości: raster z jednym kanałem, który nie jest zdjęciem ani mapą klas, albo model 3D. */
  get heights() {
    const i = this.info
    if (i.kind === 'model') return true
    return !this.plain && i.kind === 'raster' && !i.palette && i.bands.length - (i.alpha ? 1 : 0) < 3 && i.bands[0]?.type !== 'uint8'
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
  /** Mapa offline w pamięci programu (`offline.ts`). */
  stored?: string
  name: string
  crs: string
  visible: boolean
  opacity: number
  /** Projekty sprzed pola `place` trzymały tu położenie modelu 3D. */
  style?: RasterStyle | CloudStyle | Place
  place?: Place
  clear?: ClearColor[]
  masks?: RasterMask[]
  plain?: boolean
}

/** Rastry, które da się otworzyć ponownie: z dysku i z adresu. */
export const savedRasters = (): SavedRaster[] =>
  rasters.layers
    .filter((l) => l.stored || !('blob' in l.source || 'files' in l.source))
    .map((l) => ({
      id: l.id,
      ...('path' in l.source ? { path: l.source.path } : 'url' in l.source ? { url: l.source.url } : {}),
      ...(l.stored ? { stored: l.stored } : {}),
      name: l.name,
      crs: l.crs,
      visible: l.visible,
      opacity: l.opacity,
      ...(l.info.kind === 'model' ? {} : { style: l.style }),
      ...(l.info.kind === 'raster' ? {} : { place: l.place }),
      ...(l.clear.length ? { clear: l.clear } : {}),
      ...(l.masks.length ? { masks: l.masks } : {}),
      ...(l.plain ? { plain: true } : {}),
    }))

function remember() {
  ui.rasters = savedRasters()
}
/** Zapis zmian widoczności, krycia, stylu i układu. */
export const persistRaster = () => remember()
/** Czy wartości rastra to wysokości. */
export function setHeights(layer: RasterLayer, on: boolean) {
  layer.plain = !on
  remember()
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Nazwa wyniku, której nie ma jeszcze żaden raster: w kalkulatorze dwa rastry o tej samej nazwie są nie do odróżnienia. */
export function freeRaster(name: string): string {
  const [, base, ext] = /^(.*?)(\.\w+)?$/.exec(name)!
  let out = name
  for (let k = 2; rasters.layers.some((l) => l.name === out); k++) out = `${base}_${k}${ext ?? ''}`
  return out
}

/**
 * Otwiera raster albo chmurę punktów. `crs` przyjmowany, gdy plik go nie podaje; domyślnie układ projektu,
 * a dla siatek i plików LAS w module „Polska” PL-1992 (układ danych GUGiK).
 */
export async function addRaster(given: string, source: GridSource, o: { crs?: string; quiet?: boolean; saved?: SavedRaster; stored?: string } = {}): Promise<RasterLayer | null> {
  const crs = o.saved?.crs ?? o.crs ?? (isModelFile(given) || isPicture(given) ? project.crs : 'EPSG:2180')
  const name = o.quiet && !o.saved ? freeRaster(given) : given
  rasters.loading = name
  let doc = ''
  try {
    doc = await grids.open(name, source, epsgOf(crs))
    let info = await grids.info(doc)
    // Układ odgadnięty po współrzędnych (EVR) zostaje; zmienia go tylko zapisany wybór użytkownika.
    if (info.assumed && info.epsg !== epsgOf(crs) && (!info.epsg || o.saved)) {
      await grids.setEpsg(doc, epsgOf(crs))
      info = await grids.info(doc)
    }
    const layer = new RasterLayer(name, doc, info, info.epsg ? `EPSG:${info.epsg}` : crs, source, o.saved?.id)
    layer.stored = o.stored ?? o.saved?.stored
    // Chmura ze skanera nie ma układu, więc przyjmuje układ projektu, w którym będzie ustawiana.
    if (info.kind === 'cloud' && info.local && !o.saved && layer.crs !== project.crs) {
      await grids.setEpsg(doc, epsgOf(project.crs))
      layer.crs = project.crs
    }
    if (info.kind !== 'raster') await placeLayer(layer, o.saved && (o.saved.place ?? (info.kind === 'model' ? (o.saved.style as Place) : info.place)))
    if (info.kind !== 'model') layer.style = (o.saved?.style as RasterStyle | CloudStyle | undefined) ?? (info.kind === 'raster' ? ((await grids.paint(doc)) as RasterStyle) : cloudStyle(layer.info as CloudInfo))
    if (o.saved) {
      layer.visible = o.saved.visible
      layer.opacity = o.saved.opacity
      layer.clear = o.saved.clear ?? []
      layer.masks = o.saved.masks ?? []
      layer.plain = !!o.saved.plain
    }
    rasters.layers.push(layer)
    remember()
    if (!o.quiet) {
      const extra = info.kind === 'raster' ? [] : [...(info.local ? [T('ma układ lokalny i stoi na środku mapy, położenie ustawisz w panelu')] : []), ...(info.kind === 'model' ? info.notes.map(coreText) : [])]
      notify([`${name}: ${describe(layer)}`, ...extra].join('; ') + '.')
    }
    const note = o.quiet ? '' : note1965(layer.crs, project.crs)
    if (note) notify(note)
    return layer
  } catch (e) {
    if (doc) grids.close(doc)
    // Obraz bez miejsca na mapie: zamiast błędu od razu kalibracja.
    if (!o.saved && /georef/i.test(message(e))) {
      void import('./scan.svelte').then((m) => m.openScan(name, source))
      notify(T('{0} nie ma georeferencji. Wskaż na nim punkty o znanych współrzędnych.', name))
      return null
    }
    // Kafle wektorowe to obiekty, a nie obraz: ten sam plik otwiera się jako warstwa.
    if (!o.saved && /kafle wektorowe/.test(message(e)) && !('url' in source)) {
      const src = 'blob' in source ? { files: [{ name, file: source.blob }] } : source
      void import('./gml.svelte').then((m) => m.importFiles([{ name, src }]))
      return null
    }
    notify(T('Nie udało się wczytać {0}: {1}', name, coreText(message(e))), 'error')
    return null
  } finally {
    rasters.loading = ''
  }
}

/** Chmura bez barw i klas (np. ze skanera) jest kolorowana wysokością. */
export const cloudStyle = (i: { rgb: boolean; classes: [number, number][]; heights: [number, number] | null; change: [number, number] | null }): CloudStyle =>
  i.change ? { by: 'change', classes: [], size: 2, range: [i.change], colors: RAMPS.diverging } :
  !i.rgb && !i.classes.length && i.heights
    ? { by: 'height', classes: [], size: 2, range: [i.heights], colors: RAMPS.viridis }
    : { by: i.rgb ? 'rgb' : 'class', classes: [], size: 2 }

/** Ustawia chmurę albo model w miejscu `place`; nowy plik w układzie lokalnym staje na środku mapy, dołem na terenie. */
async function placeLayer(layer: RasterLayer, place?: Place) {
  const i = layer.info
  if (i.kind === 'raster') return
  layer.filePlace ??= i.place
  let to = place ?? i.place
  if (!place && i.local) {
    const { mapView } = await import('./gml.svelte')
    const v = mapView.get?.()
    if (v?.extent.every(Number.isFinite)) {
      const mid = (e: number[]) => [(e[0] + e[2]) / 2, (e[1] + e[3]) / 2]
      const [m, c] = [mid(v.extent), mid(i.extent)]
      const [ground] = await heightsAt([{ x: m[1], y: m[0] }]).catch(() => [null])
      const r = (x: number) => Math.round(x * 100) / 100
      to = { ...to, at: [r(m[0] - c[0]), r(m[1] - c[1]), r(ground ? ground.h - i.z[0] : 0)] }
    }
  }
  if (to !== i.place) {
    await grids.place(layer.doc, to)
    // „Lokalny” opisuje plik, więc zostaje także po ustawieniu.
    layer.info = { ...((await grids.info(layer.doc)) as typeof i), local: i.local }
  }
  layer.place = to
}

/** Zmienia położenie chmury albo modelu 3D. */
export async function setPlace(layer: RasterLayer, place: Place) {
  try {
    await placeLayer(layer, place)
    const i = layer.info
    const s = layer.style as CloudStyle
    // Zakres barw wysokości idzie za chmurą.
    if (i.kind === 'cloud' && s.by === 'height' && i.heights) layer.style = { ...s, range: [i.heights] }
    layer.rev++
    remember()
  } catch (e) {
    notify(message(e), 'error')
  }
}

const n = (v: number, d = 0) => v.toLocaleString(LOCALE, { maximumFractionDigits: d })
/** Krótki opis do panelu i komunikatu. */
export function describe(l: RasterLayer): string {
  const i = l.info
  if (i.kind === 'model') return T('{0} trójkątów, tekstury: {1}, H {2}–{3} m', n(i.faces), i.textures, n(i.z[0], 1), n(i.z[1], 1))
  if (i.kind === 'cloud') return T('{0} punktów, {1} pkt/m², H {2}–{3} m', n(i.count), n(i.density, 1), n(i.z[0], 1), n(i.z[1], 1))
  return T('{0} × {1}, komórka {2}, kanały: {3}', n(i.width), n(i.height), n(i.cell[0], 6), i.bands.length)
}

export function removeRaster(layer: RasterLayer) {
  rasters.layers = rasters.layers.filter((l) => l !== layer)
  closeLayerDoc('raster', layer.id)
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

/** Kolory przezroczyste rastra. */
export function setRasterClear(layer: RasterLayer, clear: ClearColor[]) {
  layer.clear = clear
  layer.rev++
  remember()
}
/** Maski rastra. */
export function setRasterMasks(layer: RasterLayer, masks: RasterMask[]) {
  layer.masks = masks
  layer.rev++
  remember()
}

export function setRasterStyle(layer: RasterLayer, style: RasterStyle | CloudStyle) {
  layer.style = style
  layer.rev++
  remember()
}

/** Kolory wyniku analizy terenu; inne operacje zostają przy stylu domyślnym. */
export async function showTerrain(l: RasterLayer, op: string) {
  const paint = (colors: string[], range: [number, number]) => setRasterStyle(l, { mode: 'ramp', bands: [1], range: [range], colors })
  if (['aspect', 'slope', 'tri', 'roughness', 'tpi', 'gestosc', 'widocznosc', 'zlewnia', 'zaglebienia', 'kierunek', 'blad'].includes(op)) l.plain = true
  if (op === 'kierunek') return paint(['#d7191c', '#ffffbf', '#2b83ba', '#abdda4', '#d7191c'], [0, 360])
  if (['gestosc', 'widocznosc', 'zlewnia', 'zaglebienia'].includes(op)) {
    const s = await grids.stats(l.doc, 1)
    // Powierzchnia zlewni rośnie skokowo w ciekach: górna granica blisko środka rozkładu pokazuje też mniejsze.
    const top = op === 'zlewnia' ? s.high : s.max
    return paint(op === 'gestosc' ? RAMPS.heat : op === 'widocznosc' ? RAMPS.greens : RAMPS.blues, [op === 'widocznosc' ? 0 : s.min, top])
  }
  if (op === 'aspect') paint(['#d7191c', '#ffffbf', '#2b83ba', '#abdda4', '#d7191c'], [0, 360])
  if (['slope', 'tri', 'roughness', 'tpi', 'blad'].includes(op)) {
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

/** Obrazy: z plikiem WLD (JGW, PGW…) są rastrem, bez niego skanem do kalibracji. */
export const PICTURE_EXT = ['png', 'jpg', 'jpeg']
export const WORLD_EXT = ['wld', 'jgw', 'pgw', 'tfw', 'jpgw', 'pngw', 'tifw', 'jpegw', 'tiffw']
const isPicture = (name: string) => new RegExp(`\\.(${PICTURE_EXT.join('|')})$`, 'i').test(name)
export const RASTER_EXT = ['tif', 'tiff', 'asc', 'evr', 'mbtiles', 'pmtiles', 'las', 'laz', 'e57', 'ply']
export const MODEL_EXT = ['obj', 'gltf', 'glb', 'ply', 'zip']
/** Materiały, tekstury i przesunięcia obok modelu: w przeglądarce wybiera się je razem z nim. */
export const MODEL_SIDE = ['mtl', 'jpg', 'jpeg', 'png', 'webp', 'bin', 'xyz', 'xml']
const isModelFile = (name: string) => new RegExp(`\\.(${MODEL_EXT.join('|')})$`, 'i').test(name)
export const baseOf = (path: string) => decodeURIComponent(path.split(/[?#]/)[0].split(/[\\/]/).pop() ?? path)

/** Okno wyboru modelu 3D. */
export const importModel = () => importRaster(true)

/** Okno wyboru rastrów i chmur punktów albo (`model`) modeli 3D. */
export async function importRaster(model = false) {
  let last: RasterLayer | null = null
  if (isTauri() && layerEngine.native) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const gdal = model ? null : await gdalInfo()
    const filters = model
      ? [{ name: T('Modele 3D (OBJ, glTF, GLB, PLY, ZIP)'), extensions: MODEL_EXT }]
      : [{ name: T('Rastry i chmury punktów (GeoTIFF, siatka ASCII, EVR, MBTiles, LAS, LAZ, E57, PLY)'), extensions: RASTER_EXT }]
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
  input.accept = (model ? [...MODEL_EXT, ...MODEL_SIDE] : RASTER_EXT).map((e) => `.${e}`).join(',')
  input.onchange = async () => {
    const files = [...(input.files ?? [])]
    if (model) {
      const main = files.filter((f) => isModelFile(f.name))
      const side = files.filter((f) => !isModelFile(f.name)).map((file) => ({ name: file.name, file }))
      if (!main.length) return notify(T('Wśród wybranych plików nie ma modelu (OBJ, glTF, GLB, PLY, ZIP).'), 'error')
      for (const f of main) last = (await addRaster(f.name, { files: [{ name: f.name, file: f }, ...side] })) ?? last
      if (last) show(last)
      return
    }
    for (const f of files) {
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

export function show(l: RasterLayer) {
  // Profil czeka właśnie na ten raster, więc jego formularz zostaje na ekranie.
  const a = ui.active
  if (env.phone && a?.kind === 'calc' && project.calcs.find((c) => c.id === a.id)?.type === 'profile') return
  openLayerDoc('raster', l.id)
}

/** Przywraca rastry zapamiętane w ustawieniach. */
export async function restoreRasters() {
  if (ui.rasters?.length) await loadRasters($state.snapshot(ui.rasters) as SavedRaster[])
}

const fromStore = (id: string) =>
  import('./offline').then((m) => m.storedBlob(id)).then(
    (blob) => blob && { blob },
    () => null,
  )
/** Wczytuje zapamiętane rastry; z dysku tylko na komputerze. */
export async function loadRasters(saved: SavedRaster[]) {
  for (const s of saved) {
    const source: GridSource | null = s.path ? (isTauri() && layerEngine.native ? { path: s.path } : null) : s.url ? { url: s.url } : s.stored ? await fromStore(s.stored) : null
    if (source) await addRaster(s.name, source, { quiet: true, saved: s })
  }
  remember()
}
