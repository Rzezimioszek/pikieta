// Odczyt i zapis plików: okna systemowe w Tauri, File System Access w przeglądarkach
// Chromium, a w pozostałych przeglądarkach zwykłe pobieranie i wybór pliku.
import { T } from './i18n'
import { decodeText } from './textdecode'
import { isTauri } from '@tauri-apps/api/core'
import { parsePoints, pointsDxf, renderReport, writePoints, type Pt } from './core'
import { isSheet, sheetToText } from './sheets'
import {
  addPoints,
  downloadText,
  notify,
  project,
  reportData,
  ui,
} from './project.svelte'

export interface FileType {
  name: string
  extensions: string[]
  mime: string
}

export const TXT: FileType = { name: T('Plik tekstowy'), extensions: ['txt', 'csv', 'xyz'], mime: 'text/plain' }
/** Wykaz współrzędnych: tekst albo arkusz kalkulacyjny. */
export const POINTS_FILE: FileType = {
  name: T('Wykaz współrzędnych (TXT, CSV, Excel .xlsx, ODS)'),
  extensions: ['txt', 'csv', 'xyz', 'xlsx', 'ods'],
  mime: 'text/plain',
}

export const HTML: FileType = { name: T('Strona HTML'), extensions: ['html'], mime: 'text/html' }
export const PROJECT: FileType = { name: T('Projekt Pikiety'), extensions: ['pikieta'], mime: 'application/json' }

interface PickerWindow {
  showSaveFilePicker?: (o: object) => Promise<{
    name: string
    createWritable: () => Promise<{ write: (d: string) => Promise<void>; close: () => Promise<void> }>
  }>
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'
export const basename = (path: string) => path.split(/[\\/]/).pop() ?? path

/** Zapisuje tekst do pliku wskazanego przez użytkownika. Zwraca nazwę pliku albo `null` po anulowaniu. */
export async function saveText(suggested: string, text: string, type: FileType): Promise<string | null> {
  try {
    if (isTauri()) {
      const { save } = await import('@tauri-apps/plugin-dialog')
      const { writeTextFile } = await import('@tauri-apps/plugin-fs')
      const path = await save({ defaultPath: suggested, filters: [{ name: type.name, extensions: type.extensions }] })
      if (!path) return null
      await writeTextFile(path, text)
      return basename(path)
    }
    const picker = (window as PickerWindow).showSaveFilePicker
    if (picker) {
      const handle = await picker({
        suggestedName: suggested,
        types: [{ description: type.name, accept: { [type.mime]: type.extensions.map((e) => `.${e}`) } }],
      })
      const out = await handle.createWritable()
      await out.write(text)
      await out.close()
      return handle.name
    }
    downloadText(suggested, text)
    return suggested
  } catch (e) {
    if (isAbort(e)) return null
    notify(T('Nie udało się zapisać pliku: {0}', e instanceof Error ? e.message : String(e)), 'error')
    return null
  }
}

/** Zapisuje bajty (np. GeoTIFF) do pliku wskazanego przez użytkownika. Zwraca ścieżkę (desktop) albo nazwę; `null` po anulowaniu. */
export async function saveBytes(suggested: string, data: Uint8Array, type: FileType): Promise<string | null> {
  try {
    if (isTauri()) {
      const { save } = await import('@tauri-apps/plugin-dialog')
      const { writeFile } = await import('@tauri-apps/plugin-fs')
      const path = await save({ defaultPath: suggested, filters: [{ name: type.name, extensions: type.extensions }] })
      if (!path) return null
      await writeFile(path, data)
      return path
    }
    const blob = new Blob([data as BlobPart], { type: type.mime })
    const picker = (window as PickerWindow).showSaveFilePicker
    if (picker) {
      const handle = await picker({
        suggestedName: suggested,
        types: [{ description: type.name, accept: { [type.mime]: type.extensions.map((e) => `.${e}`) } }],
      })
      const out = await handle.createWritable()
      await (out.write as unknown as (d: Blob) => Promise<void>)(blob)
      await out.close()
      return handle.name
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = suggested
    a.click()
    URL.revokeObjectURL(url)
    return suggested
  } catch (e) {
    if (isAbort(e)) return null
    notify(T('Nie udało się zapisać pliku: {0}', e instanceof Error ? e.message : String(e)), 'error')
    return null
  }
}

function pickInBrowser(type: FileType): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    // Android nie zna własnych rozszerzeń programu i wyszarzyłby takie pliki.
    if (!/Android/i.test(navigator.userAgent)) input.accept = [...type.extensions.map((e) => `.${e}`), type.mime].join(',')
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.oncancel = () => resolve(null)
    input.click()
  })
}

/** Tekst pliku; arkusz kalkulacyjny jako tekst z tabulatorami (pierwszy niepusty arkusz). */
async function asText(name: string, data: ArrayBuffer | Uint8Array): Promise<string> {
  if (!isSheet(name)) return decodeText(data)
  const { text, sheet } = await sheetToText(name, data instanceof Uint8Array ? data : new Uint8Array(data))
  notify(T('{0}: arkusz „{1}”.', name, sheet))
  return text
}

/** Wczytuje plik tekstowy wybrany przez użytkownika; `null` po anulowaniu. */
export async function openText(type: FileType): Promise<{ name: string; text: string } | null> {
  try {
    if (isTauri()) {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const { readFile } = await import('@tauri-apps/plugin-fs')
      const path = await open({ multiple: false, filters: [{ name: type.name, extensions: type.extensions }] })
      if (!path) return null
      return { name: basename(path), text: await asText(basename(path), await readFile(path)) }
    }
    const file = await pickInBrowser(type)
    return file ? { name: file.name, text: await asText(file.name, await file.arrayBuffer()) } : null
  } catch (e) {
    notify(T('Nie udało się wczytać pliku: {0}', e instanceof Error ? e.message : String(e)), 'error')
    return null
  }
}

/** Plik projektu Pikiety albo QGIS: treść i ścieżka (komputer); `null` po anulowaniu. */
export async function openProjectSource(): Promise<{ name: string; data: Uint8Array; path?: string } | null> {
  const type: FileType = { name: T('Projekt Pikiety albo QGIS'), extensions: [...PROJECT.extensions, 'pikteren', 'qgz', 'qgs'], mime: PROJECT.mime }
  try {
    if (isTauri()) {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const { readFile } = await import('@tauri-apps/plugin-fs')
      const path = await open({ multiple: false, filters: [{ name: type.name, extensions: type.extensions }] })
      return path ? { name: basename(path), path, data: await readFile(path) } : null
    }
    const file = await pickInBrowser(type)
    return file && { name: file.name, data: new Uint8Array(await file.arrayBuffer()) }
  } catch (e) {
    notify(T('Nie udało się wczytać pliku: {0}', e instanceof Error ? e.message : String(e)), 'error')
    return null
  }
}

// --- Punkty ---

/** Wykaz czekający w oknie podglądu na potwierdzenie (punkty w kolejności Nr X Y, bez zamiany). */
export const importDraft = $state<{
  draft: { name: string; points: Pt[]; errors: string[] } | null
}>({ draft: null })
let settle: ((pts: Pt[]) => void) | null = null

/** Wybór pliku i okno podglądu; zwraca wczytane punkty (pusta lista po anulowaniu). */
export async function importPoints(): Promise<Pt[]> {
  const file = await openText(POINTS_FILE)
  return file ? previewPoints(file) : []
}

/** Wykaz współrzędnych z gotowej treści pliku (upuszczonego na okno). */
export const openPointFile = async (name: string, data: Uint8Array) => previewPoints({ name, text: await asText(name, data) })

function previewPoints(file: { name: string; text: string }): Promise<Pt[]> {
  const parsed = parsePoints(file.text, false)
  settle?.([])
  importDraft.draft = { name: file.name, ...parsed }
  return new Promise((resolve) => (settle = resolve))
}

/** Potwierdzenie z okna podglądu: dodaje punkty, istniejące numery zastępuje albo pomija. */
export function finishImport(points: Pt[] | null, replace: boolean) {
  const name = importDraft.draft?.name ?? ''
  importDraft.draft = null
  const done = settle
  settle = null
  if (!points) return done?.([])
  const existing = new Set(project.points.map((p) => p.id))
  const add = replace ? points : points.filter((p) => !existing.has(p.id))
  const replaced = addPoints(add)
  const skipped = points.length - add.length
  notify(
    T('{0}: wczytano {1} pkt', name, add.length) +
      (replaced ? T(', zastąpiono {0}', replaced) : '') +
      (skipped ? T(', pominięto {0} o istniejących numerach', skipped) : '') +
      '.',
  )
  done?.(add)
}

export async function exportPoints() {
  if (project.points.length === 0) return notify(T('Brak punktów do eksportu.'), 'error')
  const name = await saveText('punkty.txt', writePoints(project.points, ui.yx, project.precision.coord), TXT)
  if (name) notify(T('Zapisano {0} pkt do {1}.', project.points.length, name))
}

// --- DXF ---

export const DXF: FileType = { name: T('Rysunek DXF'), extensions: ['dxf'], mime: 'application/dxf' }

/** Wysokość opisów w metrach terenu dla skali opisów (2 mm na papierze). */
export const dxfTextHeight = () => (ui.dxfScale || 500) / 500

export async function exportPointsDxf() {
  if (project.points.length === 0) return notify(T('Brak punktów do eksportu.'), 'error')
  const withH = project.points.some((p) => p.h !== null)
  const withCodes = project.points.some((p) => p.code.trim() !== '')
  const bytes = pointsDxf(project.points, dxfTextHeight(), withH, withCodes)
  const saved = await saveBytes('punkty.dxf', bytes, DXF)
  if (saved) {
    const layers = ['PUNKTY', 'NUMERY', ...(withH ? ['WYSOKOSCI'] : []), ...(withCodes ? ['KODY'] : [])]
    notify(T('Zapisano {0} pkt do {1} (warstwy {2}; opisy dla skali 1:{3}).', project.points.length, saved.split(/[\\/]/).pop(), layers.join(', '), ui.dxfScale || 500))
  }
}

// --- Raport ---

export const reportHtml = (crsLabel: string) => renderReport(reportData(crsLabel), 'html')

export async function exportReport(crsLabel: string, format: 'txt' | 'html') {
  if (project.report.length === 0) return notify(T('Raport jest pusty.'), 'error')
  const text = renderReport(reportData(crsLabel), format)
  const name = await saveText(`raport.${format}`, text, format === 'txt' ? { ...TXT, extensions: ['txt'] } : HTML)
  if (name) notify(T('Zapisano raport do {0}.', name))
}

/** Drukuje raport; w oknie drukowania można wybrać zapis do PDF. */
export function printReport(crsLabel: string) {
  if (project.report.length === 0) return notify(T('Raport jest pusty.'), 'error')
  printHtml(reportHtml(crsLabel))
}

/** Drukuje gotową stronę HTML z ukrytej ramki. */
export function printHtml(html: string) {
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden'
  frame.srcdoc = html
  frame.onload = () => {
    frame.contentWindow?.focus()
    frame.contentWindow?.print()
    setTimeout(() => frame.remove(), 1000)
  }
  document.body.append(frame)
}

// --- Projekt (zapis i odczyt w `projectfile.svelte.ts`) ---

export const projectFile = $state({ name: '' })
