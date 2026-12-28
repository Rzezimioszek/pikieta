// Narzędzia analizy: opisy z rejestru w Rust (`pikieta-tools`, plik `tools.json`), wykonanie i historia.
import { isTauri } from '@tauri-apps/api/core'
import { epsgOf } from './crs'
import { engine } from './gml-engine'
import { addLayer, className, findLayer, geomKind, gml, gmlSelection, type GmlLayer } from './gml.svelte'
import { grids, type ToolCall } from './grid-engine'
import { coreText, T } from './i18n'
import { modelTool, models, type Model } from './models.svelte'
import { openLayerDoc, project, selection, ui } from './project.svelte'
import { addRaster, baseOf, freeRaster, rasters, showTerrain } from './raster.svelte'
import { openTool } from './toolpick.svelte'
import registry from './tools.json'

export type Shape = 'any' | 'polygon' | 'line' | 'point'
export type Kind =
  | { type: 'layer'; shape: Shape }
  | { type: 'layers' | 'raster' | 'rasters' | 'bool' | 'text' | 'crs' }
  | { type: 'number'; min: number | null; max: number | null }
  | { type: 'choice' | 'choices'; options: [string, string][] }
  | { type: 'field' | 'fields'; of: string; numeric: boolean }
  | { type: 'sql' | 'expr'; of: string }
export interface Param {
  name: string
  label: string
  kind: Kind
  default: unknown
  optional: boolean
  help?: string
  when?: [string, string[]]
}
export interface Tool {
  name: string
  group: string
  title: string
  about: string
  output: 'vector' | 'raster'
  params: Param[]
  /** Kroki, gdy to model użytkownika. */
  model?: Model
}

/** Opisy w języku programu; klucze i wartości wyboru zostają bez zmian. */
export const TOOLS: Tool[] = (registry as unknown as Tool[]).map((t) => ({
  ...t,
  group: coreText(t.group),
  title: coreText(t.title),
  about: coreText(t.about),
  params: t.params.map((p) => ({
    ...p,
    label: coreText(p.label),
    help: p.help && coreText(p.help),
    kind: 'options' in p.kind ? { ...p.kind, options: p.kind.options.map(([v, l]): [string, string] => [v, coreText(l)]) } : p.kind,
  })),
}))
export function findTool(name: string): Tool | undefined {
  if (!name.startsWith('model:')) return TOOLS.find((t) => t.name === name)
  const m = models.list.find((x) => `model:${x.id}` === name)
  return m && modelTool(m)
}

// --- Dane do wyboru ---

/** Warstwa wejściowa: klasa warstwy z pliku albo punkty projektu. */
export interface LayerRef {
  layer: string
  cls: string
  /** Tylko zaznaczone obiekty. */
  selected?: boolean
}
export const POINTS = 'punkty'

/** Klucz pozycji na liście wyboru. */
export const keyOf = (r: LayerRef) => `${r.layer}\n${r.cls}`
export const refOf = (key: string): LayerRef => {
  const [layer, cls = ''] = key.split('\n')
  return { layer, cls }
}

const stem = (name: string) => name.split(/[\\/]/).pop()!.replace(/\.\w+$/, '')
/** Nazwa rastra wynikowego, jak w `pikieta-tools`: to samo narzędzie na własnym wyniku nie wydłuża nazwy. */
function resultName(input: string, tool: string): string {
  const base = stem(input)
  const bare = base.replace(/[_\d]+$/, '')
  return bare.endsWith(`_${tool}`) ? bare : `${base}_${tool}`
}
const ready = (l: GmlLayer) => l.status === 'ready' && !l.released

export function nameOf(r: LayerRef): string {
  if (r.layer === POINTS) return T('punkty')
  const l = findLayer(r.layer)
  return l ? (l.classes.length > 1 ? `${stem(l.name)}_${className(r.cls)}` : stem(l.name)) : r.cls
}

/** Warstwy pasujące do parametru; `shape` odrzuca te, które na pewno mają inną geometrię. */
export function layerChoices(shape: Shape): { ref: LayerRef; label: string }[] {
  const out: { ref: LayerRef; label: string }[] = []
  for (const l of [...gml.layers].reverse().filter(ready)) {
    for (const [cls, n] of l.classes) {
      if (!n) continue
      const kind = geomKind(l, cls)
      if ((shape === 'polygon' && kind !== 3) || (shape === 'line' && kind !== 2) || (shape === 'point' && kind !== 1)) continue
      out.push({ ref: { layer: l.id, cls }, label: l.classes.length > 1 ? `${l.name}: ${className(cls)}` : l.name })
    }
  }
  if (project.points.length && (shape === 'any' || shape === 'point')) out.push({ ref: { layer: POINTS, cls: '' }, label: T('Punkty projektu') })
  return out
}
export const rasterChoices = () => [...rasters.layers].reverse().filter((l) => l.info.kind === 'raster')

/** Zaznaczone obiekty warstwy. */
export function selectedOf(id: string): number[] {
  const p = `${id}:`
  return [...gmlSelection].filter((k) => k.startsWith(p)).map((k) => Number(k.slice(p.length)))
}

const POINT_FIELDS = ['numer', 'kod', 'h']
/** Pola warstwy; liczbowe na żądanie (GML nie podaje typów, więc wszystkie). */
export async function fieldsOf(r: LayerRef, numeric: boolean): Promise<string[]> {
  if (r.layer === POINTS) return numeric ? ['numer', 'h'] : POINT_FIELDS
  const l = findLayer(r.layer)
  if (!l || !ready(l)) return []
  const f = await engine.fields(l.doc, r.cls)
  return f.keys.filter((_, i) => !numeric || l.isGml || f.kinds[i] === 'int' || f.kinds[i] === 'real')
}

/** Otwiera siatkę trójkątów z punktów warstwy; gdy geometria nie ma wysokości, proponuje pole z wysokością. */
export async function openTin(ref: LayerRef) {
  const l = findLayer(ref.layer)
  const fields = l && (!l.index?.z || l.isGml) ? await fieldsOf(ref, true).catch(() => []) : []
  const pole = fields.find((f) => /^(h|z|wys\w*|rzedna\w*|rz\u0119dna\w*|elev\w*|height)$/i.test(f))
  openTool('tin', { warstwa: ref, pole })
}

/** Nazwy warstw w zapytaniu SQL, jak `sql_names` w `pikieta-tools`. */
export function sqlNames(names: string[]): string[] {
  const out: string[] = []
  for (const n of names) {
    let s = [...n].map((c) => (/[\p{L}\p{N}]/u.test(c) ? c : '_')).join('').toLowerCase()
    if (!/^[\p{L}_]/u.test(s)) s = `_${s}`
    let free = s
    for (let k = 2; out.includes(free); k++) free = `${s}_${k}`
    out.push(free)
  }
  return out
}

/** Punkty ze współrzędnymi, w kolejności numerów w dokumencie `openPoints`. */
export const placedPoints = () => project.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
function pointsSelected(): number[] {
  const list = placedPoints().flatMap((p, i) => (selection.has(p.id) ? [i] : []))
  if (!list.length) throw new Error(T('{0}: nic nie jest zaznaczone.', T('Punkty projektu')))
  return list
}
/** Punkty projektu jako dokument silnika; po użyciu trzeba go zamknąć. */
export async function openPoints(epsg: number): Promise<{ doc: string; cls: string }> {
  const features = placedPoints()
    .map((p) => ({ type: 'Feature', properties: { numer: p.id, kod: p.code, h: p.h }, geometry: { type: 'Point', coordinates: p.h !== null && Number.isFinite(p.h) ? [p.y, p.x, p.h] : [p.y, p.x] } }))
  const text = JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: `EPSG:${epsg}` } }, features })
  const r = await engine.open({ files: [{ name: 'punkty.geojson', file: new Blob([text]) }] }, { epsg })
  return { doc: r.id, cls: r.index.classes[0] }
}

interface DocRef {
  doc: string
  cls: string
  list?: number[]
}
/** Dokument silnika dla warstwy wejściowej; otwarte na chwilę trafiają do `opened`. */
async function sourceOf(r: LayerRef, label: string, epsg: number, opened: string[]): Promise<DocRef> {
  if (r.layer === POINTS) {
    const from = await openPoints(epsg)
    opened.push(from.doc)
    return r.selected ? { ...from, list: pointsSelected() } : from
  }
  const l = findLayer(r.layer)
  if (!l) throw new Error(T('Warstwy {0} nie ma już w projekcie.', label))
  if (l.status === 'loading') throw new Error(T('Warstwa {0} jeszcze się wczytuje.', l.name))
  if (!ready(l)) throw new Error(T('Warstwa {0} nie jest wczytana do pamięci.', l.name))
  const list = r.selected ? selectedOf(l.id) : undefined
  if (list && !list.length) throw new Error(T('{0}: nic nie jest zaznaczone.', l.name))
  return { doc: l.doc, cls: r.cls, list }
}
/** Dokłada warstwę do wywołania narzędzia. */
async function give(call: ToolCall, files: Uint8Array[], param: string, name: string, from: DocRef) {
  // Na komputerze warstwa zostaje w silniku; w przeglądarce przechodzi między modułami jako plik.
  if (grids.native && engine.native) call.layers.push({ param, name, doc: from.doc, class: from.cls, list: from.list })
  else {
    files.push(await engine.features(from.doc, from.cls, call.epsg, from.list))
    call.layers.push({ param, name })
  }
}

/**
 * Numery obiektów klasy `cls` dokumentu `doc`, które leżą względem warstwy `other` tak, jak mówi `relacja`
 * (wartości narzędzia „Wybór po położeniu”). Niczego nie dodaje do projektu ani do historii.
 */
export async function matchPlace(doc: string, cls: string, other: LayerRef, params: { relacja: string; odleglosc?: number; odwroc?: boolean }): Promise<Uint32Array> {
  const epsg = epsgOf(project.crs)
  const call: ToolCall = { params, epsg, layers: [], rasters: [], pick: true }
  const files: Uint8Array[] = []
  const opened: string[] = []
  try {
    const numbers = await engine.numbers(doc, cls)
    await give(call, files, 'warstwa', cls, { doc, cls })
    await give(call, files, 'druga', nameOf(other), await sourceOf(other, nameOf(other), epsg, opened))
    const { bytes } = await grids.tool('wybierz', call, files)
    return new Uint32Array(bytes.slice().buffer).map((i) => numbers[i])
  } finally {
    opened.forEach((d) => engine.close(d))
  }
}

// --- Historia ---

export type Values = Record<string, unknown>
export interface Entry {
  id: string
  tool: string
  /** Nazwa modelu: zostaje w historii po jego usunięciu. */
  title?: string
  values: Values
  /** Nazwy warstw wejściowych. */
  inputs: string[]
  at: number
  ms: number
  /** Nazwa warstwy wyniku i liczba obiektów albo błąd. */
  result?: string
  layer?: string
  count?: number
  notes: string[]
  error?: string
}

const KEY = 'pikieta.tools.v1'
const MAX = 50
function stored(): Entry[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Entry[]
  } catch {
    return []
  }
}
export const history = $state<{ list: Entry[] }>({ list: stored() })
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(history.list))
  } catch {
    // Brak miejsca: historia działa do zamknięcia programu.
  }
}
export function forget(id?: string) {
  history.list = id ? history.list.filter((e) => e.id !== id) : []
  save()
}

// --- Wykonanie ---

/** Trwające narzędzie; `abort` tylko w aplikacji na komputer. */
export const running = $state<{ tool: string; stage: string; abort: AbortController | null }>({ tool: '', stage: '', abort: null })

/** Folder na wyniki rastrowe wielu warstw (komputer); w przeglądarce niepotrzebny. */
export async function pickFolder(): Promise<string | null | undefined> {
  if (!isTauri() || !grids.native) return undefined
  const { open } = await import('@tauri-apps/plugin-dialog')
  return open({ directory: true })
}

/**
 * Liczy narzędzie i dodaje wynik jako warstwę. Błąd trafia do historii i do wołającego. Z `folder` raster
 * zapisuje się tam pod wolną nazwą, bez okna wyboru pliku.
 */
export async function runTool(tool: Tool, values: Values, folder?: string): Promise<Entry> {
  if (running.tool) throw new Error(T('Poprzednie narzędzie jeszcze liczy.'))
  const entry: Entry = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, tool: tool.name, ...(tool.model ? { title: tool.title } : {}), values: $state.snapshot(values) as Values, inputs: [], at: Date.now(), ms: 0, notes: [] }
  running.tool = tool.name
  running.stage = ''
  running.abort = grids.native ? new AbortController() : null
  const opened: string[] = []
  try {
    const epsg = epsgOf(project.crs)
    const call: ToolCall = { params: {}, epsg, layers: [], rasters: [], ...(tool.model ? { model: $state.snapshot(tool.model) } : {}) }
    const files: Uint8Array[] = []
    for (const p of tool.params) {
      const v = values[p.name]
      if (p.kind.type === 'layer' || p.kind.type === 'layers') {
        const refs = (Array.isArray(v) ? v : v ? [v] : []) as LayerRef[]
        const names = p.kind.type === 'layers' ? sqlNames(refs.map(nameOf)) : refs.map(nameOf)
        for (const [i, r] of refs.entries()) {
          entry.inputs.push(names[i])
          const from = await sourceOf(r, names[i] || p.label, epsg, opened)
          await give(call, files, p.name, names[i], from)
        }
      } else if (p.kind.type === 'raster' || p.kind.type === 'rasters') {
        for (const id of (Array.isArray(v) ? v : v ? [v] : []) as string[]) {
          const l = rasters.layers.find((r) => r.id === id)
          if (!l) throw new Error(T('Rastra nie ma już w projekcie.'))
          entry.inputs.push(l.name)
          call.rasters.push({ param: p.name, name: l.name, id: l.doc })
        }
      } else if (v !== undefined && v !== null && v !== '') call.params[p.name] = v
    }
    if (tool.output === 'raster' && isTauri() && grids.native) {
      const name = freeRaster(resultName(entry.inputs[0] ?? 'raster', tool.model ? tool.title.replace(/[^\p{L}\p{N}]+/gu, '_') : tool.name) + '.tif')
      const { save: pick } = await import('@tauri-apps/plugin-dialog')
      const path = folder ? `${folder}${folder.includes('\\') ? '\\' : '/'}${name}` : await pick({ defaultPath: name, filters: [{ name: 'GeoTIFF', extensions: ['tif'] }] })
      if (!path) throw new Error(T('Nie wybrano pliku wyniku.'))
      call.out = path
      call.fresh = !!folder
    }
    const t0 = performance.now()
    const r = await grids.tool(tool.name, call, files, { signal: running.abort?.signal, onprogress: (_, __, stage) => (running.stage = stage) })
    entry.ms = Math.round(performance.now() - t0)
    entry.notes = r.notes
    if (r.ext === 'tif') {
      const path = r.path ?? call.out
      const l = await addRaster(path ? baseOf(path) : `${r.name}.tif`, path ? { path } : { blob: new Blob([r.bytes as BlobPart]) }, { quiet: true })
      if (!l) throw new Error(T('Wyniku nie udało się wczytać.'))
      if (['gestosc', 'widocznosc'].includes(tool.name)) await showTerrain(l, tool.name)
      if (tool.name === 'kriging' && call.params.wynik === 'blad') await showTerrain(l, 'blad')
      if (tool.name === 'splyw') await showTerrain(l, String(call.params.wynik ?? 'zlewnia'))
      if (tool.name === 'teren') await showTerrain(l, String(call.params.rodzaj ?? 'slope'))
      Object.assign(entry, { result: l.name, layer: `r:${l.id}` })
    } else {
      // Panel narzędzi zostaje otwarty: następne narzędzie często bierze ten wynik.
      const l = await addLayer(r.name, { files: [{ name: `${r.name}.fgb`, file: new Blob([r.bytes as BlobPart]) }] }, undefined, false)
      if (!l) throw new Error(T('Wyniku nie udało się wczytać.'))
      Object.assign(entry, { result: l.name, layer: `g:${l.id}`, count: r.count })
    }
    return entry
  } catch (e) {
    entry.error = e instanceof Error ? e.message : String(e)
    throw e instanceof Error ? e : new Error(entry.error)
  } finally {
    opened.forEach((d) => engine.close(d))
    history.list = [entry, ...history.list].slice(0, MAX)
    save()
    running.tool = ''
    running.abort = null
  }
}

/** Otwiera właściwości warstwy wyniku, jeśli jeszcze jest. */
export function openResult(e: Entry): boolean {
  const [kind, id] = [e.layer?.[0], e.layer?.slice(2)]
  if (kind === 'g' && findLayer(id!)) {
    openLayerDoc('gml', id!)
    ui.tableTab = id!
    return true
  }
  if (kind === 'r' && rasters.layers.some((l) => l.id === id)) {
    openLayerDoc('raster', id!)
    return true
  }
  return false
}
