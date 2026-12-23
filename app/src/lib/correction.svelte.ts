// Siatka korekt układu 1965 z programu TRANSPOL (GUGiK). Regulamin nie pozwala jej rozpowszechniać, więc nie
// ma jej w programie: użytkownik wskazuje plik ze swojego egzemplarza, a program trzyma jego kopię na tym
// komputerze. Bez siatki przeliczenie układu 1965 ma dokładność ok. 1 m.
import { correctGeo, is1965 } from './crs'
import { engine } from './gml-engine'
import { gml, redraw } from './gml.svelte'
import { grids } from './grid-engine'
import { coreText } from './i18n'
import { project } from './project.svelte'
import { rasters } from './raster.svelte'

const KEY = 'pikieta.transpol.v1'
export const correction = $state({
  loaded: false,
  /** PL-2000 i PL-1992 w dawnym układzie odniesienia PL-ETRF89 zamiast PL-ETRF2000. */
  etrf89: false,
})
let file: Blob | null = null

function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('pikieta-siatki', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('pliki')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const t = open.result.transaction('pliki', mode)
      const r = run(t.objectStore('pliki'))
      t.oncomplete = () => {
        open.result.close()
        resolve(r.result)
      }
      t.onabort = () => {
        open.result.close()
        reject(t.error)
      }
    }
  })
}

/** Przekazuje siatkę wszystkim silnikom; błąd, gdy plik nie jest siatką TRANSPOL-u. */
async function apply(blob: Blob | null, etrf89: boolean) {
  await correctGeo(blob, etrf89)
  await Promise.all([engine.correct(blob, etrf89), grids.correct(blob, etrf89)])
}

/** Wczytuje siatkę i zapamiętuje ją na tym komputerze. Zwraca `false`, gdy kopii nie udało się zapisać. */
export async function setCorrection(blob: Blob | null, etrf89 = correction.etrf89): Promise<boolean> {
  try {
    await apply(blob, etrf89)
  } catch (e) {
    // Poprzednia siatka zostaje we wszystkich silnikach.
    await apply(file, correction.etrf89).catch(() => {})
    throw new Error(coreText(e instanceof Error ? e.message : String(e)))
  }
  const changed = blob !== file
  file = blob
  correction.loaded = !!blob
  correction.etrf89 = etrf89
  for (const l of gml.layers) if (is1965(l.epsg) || is1965(project.crs)) redraw(l)
  for (const l of rasters.layers) l.rev++
  try {
    if (changed) await (blob ? store('readwrite', (s) => s.put(blob, 'transpol')) : store('readwrite', (s) => s.delete('transpol')))
    if (blob) localStorage.setItem(KEY, JSON.stringify({ etrf89 }))
    else localStorage.removeItem(KEY)
    return true
  } catch {
    return false
  }
}

/** Zmienia układ odniesienia wyników przy tej samej siatce. */
export const setFrame = (etrf89: boolean) => setCorrection(file, etrf89)

/** Przy starcie, przed pierwszym przeliczeniem: siatka z poprzedniej pracy. */
export async function restoreCorrection() {
  try {
    const saved = localStorage.getItem(KEY)
    if (!saved) return
    const blob = await store<Blob | undefined>('readonly', (s) => s.get('transpol'))
    if (!blob) return
    const etrf89 = !!(JSON.parse(saved) as { etrf89?: boolean }).etrf89
    await apply(blob, etrf89)
    file = blob
    correction.loaded = true
    correction.etrf89 = etrf89
  } catch (e) {
    console.error(e)
  }
}
