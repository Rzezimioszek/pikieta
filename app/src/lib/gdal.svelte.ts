// Formaty otwierane przez GDAL zainstalowany w systemie (tylko komputer): plik jest zamieniany w osobnym
// procesie na GeoPackage albo GeoTIFF pod wskazaną ścieżką i stamtąd wczytywany jak każda warstwa.
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { engine } from './gml-engine'
import { coreText, T } from './i18n'
import { notify } from './project.svelte'
import { nextJob } from './jobs'

export interface GdalInfo {
  version: string
  /** Katalog z programami GDAL. */
  folder: string
  /** Czy ma sterownik PostgreSQL (bazy PostGIS). */
  postgres: boolean
  vector: string[]
  raster: string[]
}
/** Lista na wypadek braku GDAL i dla przeglądarki: tylko do komunikatu. */
const KNOWN = ['gdb', 'dgn', 'osm', 'pbf', '000', 'vfk', 'sqlite', 'img', 'ecw', 'sid', 'jp2', 'j2k', 'nc', 'grb', 'grb2', 'grib2', 'hgt', 'bil', 'dt2']

let found: Promise<GdalInfo | null> | null = null
/** GDAL w systemie; sprawdzany raz na uruchomienie, chyba że go nie było. */
export function gdalInfo(): Promise<GdalInfo | null> {
  if (!isTauri() || !engine.native) return Promise.resolve(null)
  found ??= invoke<GdalInfo | null>('gdal_info').catch(() => null)
  found.then((g) => {
    gdal.info = g
    if (!g) found = null
  })
  return found
}

/** Okno o GDAL i ostatni wynik sprawdzenia: `undefined`, dopóki trwa pierwsze. */
export const gdal = $state<{ open: boolean; info: GdalInfo | null | undefined }>({ open: false, info: undefined })

/** Sprawdza od nowa, np. po instalacji QGIS przy otwartym programie. */
export function recheckGdal() {
  found = null
  return gdalInfo()
}

export const extOf = (name: string) => name.replace(/[\\/]+$/, '').split('.').pop()?.toLowerCase() ?? ''
export const needsGdal = (name: string) => KNOWN.includes(extOf(name))

/** Dlaczego pliku nie da się tu otworzyć. */
export const gdalMissing = (name: string) =>
  engine.native
    ? T('{0}: ten format otwiera GDAL, którego nie ma na tym komputerze. Nie jest częścią Pikiety: zainstaluj osobno QGIS albo GDAL i spróbuj ponownie.', name)
    : T('{0}: ten format otworzysz w wersji na komputer.', name)

/** Trwająca zamiana, do paska postępu. */
export const converting = $state<{ name: string; percent: number; cancel: (() => void) | null }>({ name: '', percent: 0, cancel: null })

/** Zamienia plik i zwraca ścieżkę wyniku; `null`, gdy użytkownik zrezygnował albo się nie udało. */
export async function convert(path: string): Promise<{ path: string; raster: boolean } | null> {
  const name = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? path
  const g = await gdalInfo()
  if (!g) {
    notify(gdalMissing(name), 'error')
    return null
  }
  if (converting.name) {
    notify(T('Poprzednia zamiana jeszcze trwa.'), 'error')
    return null
  }
  const raster = g.raster.includes(extOf(name))
  const { save } = await import('@tauri-apps/plugin-dialog')
  const kind = raster ? { name: 'GeoTIFF', extensions: ['tif'] } : { name: 'GeoPackage', extensions: ['gpkg'] }
  notify(T('Wskaż, gdzie zapisać {0} jako {1}.', name, kind.name))
  const out = await save({ defaultPath: path.replace(/[\\/]+$/, '').replace(/\.[^.\\/]+$/, `.${kind.extensions[0]}`), filters: [kind] })
  if (!out) return null
  const job = nextJob()
  converting.name = name
  converting.percent = 0
  converting.cancel = () => void invoke('engine_cancel', { job })
  const progress = new Channel<[number, number, string]>()
  progress.onmessage = ([p]) => (converting.percent = p)
  try {
    const notes = await invoke<string[]>('gdal_convert', { path, out, job, progress })
    if (notes.length) notify(T('{0}: GDAL zgłosił uwagi: {1}', name, notes.slice(0, 3).join(' ')), 'info')
    return { path: out, raster }
  } catch (e) {
    notify(`${name}: ${coreText(String(e))}`, 'error')
    return null
  } finally {
    converting.name = ''
    converting.cancel = null
  }
}

/** Okno wyboru geobazy Esri: to katalog, więc nie widać go w oknie plików. */
export async function pickGeodatabase(): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const dir = await open({ directory: true, title: T('Wskaż katalog geobazy (.gdb)') })
  if (typeof dir !== 'string') return null
  if (extOf(dir) === 'gdb') return dir
  notify(T('To nie jest geobaza: katalog musi mieć nazwę zakończoną na .gdb.'), 'error')
  return null
}
