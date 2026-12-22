// Rastry wysokościowe (NMT, NMPT) na mapie: wczytanie GeoTIFF albo siatki ASCII do rdzenia (WASM),
// cieniowanie rzeźby jako obraz, wysokość w punkcie i pod kursorem. W aplikacji desktopowej warstwy
// z plików wracają po ponownym uruchomieniu (ścieżka w ustawieniach); w przeglądarce tylko w tej sesji.
import { T } from './i18n'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { transform } from 'ol/proj'
import { epsgOf } from './core'
import { Raster } from './wasm/pikieta.js'
import { notify, ui } from './project.svelte'
import { KNOWN_CRS } from './services'
import { groupOn } from './tree.svelte'

/** Najdłuższy bok obrazu cieniowania (px): rozsądny kompromis między ostrością a pamięcią. */
const SHADE_SIDE = 2048

export class RasterLayer {
  readonly id: string
  name = $state('')
  /** Układ rastra (`EPSG:…`); siatka ASCII go nie zapisuje, więc można go zmienić w panelu. */
  crs = $state('EPSG:2180')
  visible = $state(true)
  opacity = $state(0.75)
  /** Plik na dysku (desktop): warstwa wraca po ponownym uruchomieniu. */
  path: string | undefined
  extent: number[] = []
  range: number[] = []
  cell = 0
  size: [number, number] = [0, 0]
  /** Rdzeń i obraz nie są reaktywne (duże, niezmienne). */
  core: Raster
  canvas: HTMLCanvasElement

  constructor(name: string, core: Raster, crs: string, path?: string, id?: string) {
    this.id = id ?? `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    this.name = name
    this.core = core
    this.crs = crs
    this.path = path
    this.extent = [...core.extent()]
    this.range = [...core.range()]
    this.cell = core.cell()
    this.size = [core.width(), core.height()]
    const [w, h] = core.shade_size(SHADE_SIDE)
    const rgba = core.hillshade(SHADE_SIDE)
    this.canvas = document.createElement('canvas')
    this.canvas.width = w
    this.canvas.height = h
    this.canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.length), w, h), 0, 0)
  }

  /** Widoczny na mapie: włączony razem ze wszystkimi grupami nad nim. */
  get on() {
    return this.visible && groupOn(`r:${this.id}`)
  }

  /** Wysokość w punkcie układu `crs` (wschód, północ); `NaN` poza rastrem. */
  heightAt(e: number, n: number, crs: string): number {
    const [re, rn] = crs === this.crs ? [e, n] : transform([e, n], crs, this.crs)
    return this.core.sample(new Float64Array([re, rn]))[0]
  }
}

/** Warstwy od spodu (ostatnia na wierzchu). */
export const rasters = $state<{ layers: RasterLayer[] }>({ layers: [] })

/** Wpis zapamiętany w ustawieniach (desktop). */
export interface SavedRaster {
  /** Stały identyfikator: miejsce w drzewie warstw. */
  id?: string
  path: string
  name: string
  crs: string
  visible: boolean
  opacity: number
}

/** Rastry z plików na dysku: do ustawień i do pliku projektu. */
export const savedRasters = (): SavedRaster[] =>
  rasters.layers
    .filter((l) => l.path)
    .map((l) => ({ id: l.id, path: l.path!, name: l.name, crs: l.crs, visible: l.visible, opacity: l.opacity }))

function remember() {
  ui.rasters = savedRasters()
}

/**
 * Dodaje raster z bajtów pliku. `crs` przyjmowany, gdy plik go nie podaje (siatka ASCII);
 * domyślnie PL-1992, układ modeli wysokościowych GUGiK.
 */
export function addRaster(name: string, bytes: Uint8Array, crs = 'EPSG:2180', path?: string, quiet = false, id?: string): RasterLayer | null {
  let core: Raster
  try {
    core = new Raster(bytes, epsgOf(crs) || 0)
  } catch (e) {
    notify(T('Nie udało się wczytać {0}: {1}', name, e instanceof Error ? e.message : String(e)), 'error')
    return null
  }
  const own = core.epsg() ? `EPSG:${core.epsg()}` : crs
  if (!KNOWN_CRS.includes(own)) {
    core.free()
    notify(T('{0}: układ {1} nie jest obsługiwany (PL-2000, PL-1992, WGS 84, Web Mercator).', name, own), 'error')
    return null
  }
  const layer = new RasterLayer(name, core, own, path, id)
  rasters.layers.push(layer)
  remember()
  if (!quiet) {
    const r = layer.range.length ? T(', wysokości {0}–{1} m', layer.range[0].toFixed(2), layer.range[1].toFixed(2)) : ''
    notify(T('{0}: {1} × {2} komórek {3} m{4}.', name, layer.size[0], layer.size[1], layer.cell, r))
  }
  return layer
}

export function removeRaster(layer: RasterLayer) {
  rasters.layers = rasters.layers.filter((l) => l !== layer)
  layer.core.free()
  remember()
}

/** Zapis zmian widoczności, krycia i układu (ustawienia desktopu). */
export const persistRaster = () => remember()

/** Wysokość z najwyższego widocznego rastra, który ma dane w punkcie. */
export function heightAt(e: number, n: number, crs: string): { h: number; layer: RasterLayer } | null {
  for (let i = rasters.layers.length - 1; i >= 0; i--) {
    const l = rasters.layers[i]
    if (!l.on) continue
    const h = l.heightAt(e, n, crs)
    if (Number.isFinite(h)) return { h, layer: l }
  }
  return null
}

const RASTER_EXT = ['tif', 'tiff', 'asc']

/** Bajty pliku z dysku (desktop) przez polecenie rdzenia: działa też dla ścieżek z poprzednich sesji. */
const readBytes = async (path: string) => new Uint8Array(await invoke<ArrayBuffer>('raster_read', { path }))

/** Okno wyboru pliku rastra i wczytanie (desktop: ścieżka zapamiętana). */
export async function importRaster() {
  if (isTauri()) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const picked = await open({ multiple: true, filters: [{ name: T('NMT (GeoTIFF, siatka ASCII)'), extensions: RASTER_EXT }] })
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : []
    for (const path of paths) {
      try {
        addRaster(path.split(/[\\/]/).pop() ?? path, await readBytes(path), 'EPSG:2180', path)
      } catch (e) {
        notify(T('Nie udało się odczytać {0}: {1}', path, e instanceof Error ? e.message : String(e)), 'error')
      }
    }
    return
  }
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.accept = RASTER_EXT.map((e) => `.${e}`).join(',')
  input.onchange = async () => {
    for (const f of input.files ?? []) addRaster(f.name, new Uint8Array(await f.arrayBuffer()))
  }
  input.click()
}

/** Przywraca rastry z plików zapamiętanych w ustawieniach (tylko desktop). */
export async function restoreRasters() {
  if (ui.rasters?.length && isTauri()) await loadRasters($state.snapshot(ui.rasters) as SavedRaster[])
}

/** Wczytuje rastry z dysku z zapamiętanymi ustawieniami (tylko desktop). */
export async function loadRasters(saved: SavedRaster[]) {
  for (const s of saved) {
    try {
      const l = addRaster(s.name, await readBytes(s.path), s.crs, s.path, true, s.id)
      if (l) {
        l.crs = s.crs
        l.visible = s.visible
        l.opacity = s.opacity
      }
    } catch {
      notify(T('Nie znaleziono pliku rastra {0}, więc nie ma go na liście.', s.path), 'error')
    }
  }
  remember()
}
