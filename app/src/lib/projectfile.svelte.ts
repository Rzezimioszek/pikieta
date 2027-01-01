// Plik projektu `.pikieta` (JSON), wersja 2: punkty, obliczenia i raport jak w wersji 1, a do tego cała mapa:
// drzewo warstw z grupami, usługi z warunkami, podkład, rastry z dysku i położenie widoku.
// Pliki w wersji 1 przechodzą przez `upgrade` i otwierają się bez strat; zapis jest zawsze w wersji 2.
import { cleanNotes } from './notes'
import { cleanParts } from './wmsparts'
import { coreText, T } from './i18n'
import { tick } from 'svelte'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { ensureCrs } from './crs'
import { openProjectSource, PROJECT, projectFile, saveText } from './files.svelte'
import { isQgis, openQgis } from './qgisdraft.svelte'
import { decodeText } from './textdecode'
import { gml, layersForProject, replaceLayers, type ProjectLayer } from './gml.svelte'
import { basemapChoices, serviceOf } from './layers.svelte'
import type { Pt } from './core'
import {
  DEFAULT_PRECISION,
  notify,
  openCalc,
  project,
  selection,
  ui,
  type OverlayEntry,
  type Saved,
} from './project.svelte'
import { loadRasters, rasters, removeRaster, savedRasters, type SavedRaster } from './raster.svelte'
import { OVERLAYS, type WmsService } from './services'
import { cleanLayouts, relinkLayouts } from './print/layout'
import { cleanViews } from './views'
import { cleanTree, type TreeNode } from './tree.svelte'
import { currentView, showView } from './viewlink.svelte'

const FORMAT = 'pikieta-projekt'
const VERSION = 2

/** Część mapowa pliku (od wersji 2). */
interface MapPart {
  basemap: string
  pointsVisible: boolean
  /** Wybrane daty usług z wymiarem czasu. */
  times?: Record<string, string>
  /** Nakładki od spodu; `id` z katalogu albo z `services`. */
  layers: OverlayEntry[]
  /** Definicje usług dodanych po adresie, których używa projekt. */
  services: WmsService[]
  rasters: SavedRaster[]
  tree: TreeNode[]
  view?: { center: number[]; resolution: number; crs: string }
}
export type Doc = Partial<Saved> & { format?: string; version?: number; gml?: ProjectLayer[]; map?: Partial<MapPart> }

/** Projekt bez warstw z plików: punkty, obliczenia, raport, wydruki i mapa. */
export function projectDoc(): Doc {
  // Usługi z kompozycji też muszą trafić do pliku, choć mogło ich już nie być na mapie.
  const viewed = project.views.flatMap((v) => (v.layers ? [v.layers.basemap, ...Object.keys(v.layers.on).flatMap((r) => (r.startsWith('s:') ? [r.slice(2)] : []))] : []))
  const used = new Set([ui.basemap, ...ui.layers.map((l) => l.id), ...viewed])
  const map: MapPart = {
    basemap: ui.basemap,
    pointsVisible: ui.pointsVisible,
    times: Object.fromEntries(Object.entries(ui.times).filter(([id]) => used.has(id))),
    layers: ui.layers,
    services: ui.services.filter((s) => used.has(s.id)),
    rasters: savedRasters(),
    tree: ui.tree,
    view: currentView() ?? undefined,
  }
  return { format: FORMAT, version: VERSION, ...{ saved: new Date().toISOString() }, ...project, map }
}

export async function saveProjectFile() {
  const lost = rasters.layers.filter((l) => 'blob' in l.source || 'files' in l.source)
  if (lost.length) {
    notify(T('Rastry wczytane w przeglądarce nie trafią do pliku projektu ({0}); po otwarciu wczytaj je osobno.', lost.map((l) => l.name).join(', ')), 'error')
  }
  const { map, ...rest } = projectDoc()
  const doc = { ...rest, gml: await layersForProject(), map }
  const name = await saveText(projectFile.name || 'projekt.pikieta', JSON.stringify(doc, null, 1), PROJECT)
  if (!name) return
  projectFile.name = name
  notify(T('Zapisano projekt {0}.', name))
}

const isPack = (name: string) => /\.pikteren$/i.test(name)

/** Wersja 1 nie miała części mapowej: podkład i usługi na mapie zostają takie, jakie są. */
function upgrade(doc: Doc): Doc {
  return (doc.version ?? 1) < 2 ? { ...doc, map: undefined, version: VERSION } : doc
}

const isHttp = (s: unknown): s is WmsService =>
  !!s && typeof (s as WmsService).url === 'string' && typeof (s as WmsService).layers === 'string' && typeof (s as WmsService).id === 'string' && /^https?:/i.test((s as WmsService).url)

/** Usługi z pliku: ta sama usługa już dodana na tym urządzeniu jest używana ponownie. Zwraca nowe identyfikatory. */
function mergeServices(list: unknown): Map<string, string> {
  const ids = new Map<string, string>()
  for (const s of Array.isArray(list) ? list.filter(isHttp) : []) {
    const same = ui.services.find((x) => x.url === s.url && x.layers === s.layers && (x.kind ?? 'wms') === (s.kind ?? 'wms'))
    if (same) {
      ids.set(s.id, same.id)
      continue
    }
    const id = serviceOf(s.id) ? `${s.id}-${Math.random().toString(36).slice(2, 6)}` : s.id
    ui.services.push({ ...s, id, user: true })
    ids.set(s.id, id)
  }
  return ids
}

/** Odtwarza mapę z pliku; `files` to nowe identyfikatory warstw z plików. */
async function applyMap(map: Partial<MapPart>, files: Map<string, string>): Promise<Map<string, string>> {
  const user = mergeServices(map.services)
  const known = (id: unknown) =>
    typeof id !== 'string' ? undefined : (user.get(id) ?? (OVERLAYS.some((s) => s.id === id) ? id : undefined))
  const missing: string[] = []
  const layers: OverlayEntry[] = []
  for (const l of Array.isArray(map.layers) ? map.layers : []) {
    const id = known(l?.id)
    if (!id) missing.push(String(l?.id))
    else if (!layers.some((x) => x.id === id)) {
      layers.push({ id, visible: l.visible !== false, opacity: Number.isFinite(l.opacity) ? l.opacity : 1, ...(Array.isArray(l.where) ? { where: l.where } : {}), ...(typeof l.info === 'string' ? { info: l.info } : {}), ...(typeof l.name === 'string' ? { name: l.name } : {}), ...(l.noInfo === true ? { noInfo: true } : {}), ...(l.parts && typeof l.parts === 'object' ? { parts: cleanParts(l.parts) } : {}) })
    }
  }
  if (missing.length) notify(T('Projekt używa usług, których ta wersja nie zna: {0}.', missing.join(', ')), 'error')
  ui.layers = layers
  ui.pointsVisible = map.pointsVisible !== false
  if (map.times && typeof map.times === 'object') for (const [id, at] of Object.entries(map.times)) if (typeof at === 'string') ui.times[user.get(id) ?? id] = at
  const base = typeof map.basemap === 'string' ? (user.get(map.basemap) ?? map.basemap) : ''
  if (base === 'none' || basemapChoices().some((s) => s.id === base)) ui.basemap = base

  for (const r of [...rasters.layers]) removeRaster(r)
  const grids = (Array.isArray(map.rasters) ? map.rasters : []).filter((r) => typeof r?.path === 'string' || (typeof r?.url === 'string' && /^https?:/i.test(r.url)) || typeof r?.stored === 'string')
  const local = isTauri() ? [] : grids.filter((r) => r.path)
  if (local.length) notify(T('Rastry z dysku otworzy tylko wersja na komputer: {0}.', local.map((r) => r.name).join(', ')), 'error')
  await loadRasters(grids)

  ui.tree = cleanTree(map.tree, (ref) => {
    const id = ref.slice(2)
    const to = ref.startsWith('g:') ? files.get(id) : ref.startsWith('s:') ? known(id) : ref === 'p' ? '' : id
    return to === undefined ? undefined : ref === 'p' ? ref : ref.slice(0, 2) + to
  })
  return user
}

/**
 * Wczytuje projekt z pliku i zastępuje bieżący. Zwraca punkty, do których ma się przybliżyć mapa (pusta
 * lista, gdy plik ma zapisany widok), albo `null`, gdy nic nie otwarto.
 */
export async function openProjectFile(): Promise<Pt[] | null> {
  const file = await openProjectSource()
  if (!file) return null
  if (isQgis(file.name)) {
    openQgis({ ...file, files: [] })
    return null
  }
  if (isPack(file.name)) return (await import('./fieldpack/pack.svelte')).openPackFile(new Blob([file.data as BlobPart]))
  return openProjectText({ name: file.name, text: decodeText(file.data) })
}

/** Projekt podany przy uruchomieniu (dwuklik na pliku `.pikieta`), tylko w wersji na komputer. */
export async function openStartupProject(): Promise<Pt[] | null> {
  if (!isTauri()) return null
  const file = await invoke<{ name: string; text: string } | null>('startup_project').catch((e) => (notify(coreText(String(e)), 'error'), null))
  return file && openProjectText(file)
}

/** Przykładowe projekty dołączone do programu (dane zmyślone). */
export const EXAMPLES: [string, string, string][] = [
  ['dzialka', T('Pomiar działki'), T('Punkty, pole i azymut, wykaz współrzędnych i mapa do druku')],
  ['gazociag', T('Działki przy gazociągu'), T('Dwie warstwy ze stylem i karta działki; wypróbuj bufor i przycięcie na karcie „Analiza”')],
]
export async function openExample(id: string): Promise<Pt[] | null> {
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}przyklady/${id}.pikieta`)
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const pts = await openProjectText({ name: `${id}.pikieta`, text: await r.text() })
    if (pts && project.calcs.length) openCalc(project.calcs[0].id)
    return pts
  } catch (e) {
    notify(T('Nie udało się otworzyć przykładu: {0}', e instanceof Error ? e.message : String(e)), 'error')
    return null
  }
}

export async function openProjectText(file: { name: string; text: string }): Promise<Pt[] | null> {
  let doc: Doc
  try {
    doc = JSON.parse(file.text)
  } catch {
    notify(T('{0} nie jest plikiem projektu (błędny JSON).', file.name), 'error')
    return null
  }
  return openDoc(doc, file)
}

/** `quiet`: bez pytania o zastąpienie bieżącego projektu (pyta ten, kto otwiera). */
export async function openDoc(doc: Doc, file: { name: string }, quiet = false): Promise<Pt[] | null> {
  if (doc?.format !== FORMAT || !Array.isArray(doc.points)) {
    notify(T('{0} nie jest plikiem projektu Pikiety.', file.name), 'error')
    return null
  }
  if ((doc.version ?? 0) > VERSION) {
    notify(T('{0} pochodzi z nowszej wersji Pikiety; część danych może się nie wczytać.', file.name), 'error')
  }
  doc = upgrade(doc)
  const busy = project.points.length + project.calcs.length + project.report.length + gml.layers.length + (doc.map ? rasters.layers.length : 0) > 0
  if (busy && !quiet && !confirm(T('Otworzyć {0}? Bieżący projekt zostanie zastąpiony.', file.name))) return null

  // Otwarta paczka terenowa przestaje dotyczyć tego, co jest na ekranie (ustawia ją na nowo `fieldpack`).
  localStorage.removeItem('pikieta.paczka')
  const crs = typeof doc.crs === 'string' ? doc.crs : project.crs
  try {
    await ensureCrs(crs)
  } catch (e) {
    notify(T('Nie otwarto projektu {0}. Układ {1}: {2}', file.name, crs, e instanceof Error ? e.message : String(e)), 'error')
    return null
  }
  project.crs = crs
  project.points = doc.points!
  project.calcs = Array.isArray(doc.calcs) ? doc.calcs : []
  project.report = Array.isArray(doc.report) ? doc.report : []
  project.precision = { ...DEFAULT_PRECISION, ...doc.precision }
  project.layouts = cleanLayouts(doc.layouts)
  project.notes = cleanNotes(doc.notes)
  project.views = []
  const files = replaceLayers(Array.isArray(doc.gml) ? doc.gml : [])
  relinkLayouts(project.layouts, files)
  selection.clear()
  ui.active = null
  ui.layerDoc = null
  ui.bubbles = []
  projectFile.name = file.name
  const user = doc.map ? await applyMap(doc.map, files) : new Map<string, string>()
  project.views = cleanViews(doc.views, (ref) => {
    const [kind, id] = [ref.slice(0, 2), ref.slice(2)]
    const to = kind === 'g:' ? files.get(id) : kind === 'r:' ? id : (user.get(id) ?? id)
    return to && kind + to
  })
  notify(
    T('Otwarto projekt {0}: {1} pkt, {2} obliczeń', file.name, project.points.length, project.calcs.length) +
      (doc.gml?.length ? T(', {0} warstw.', doc.gml.length) : '.'),
  )
  const v = doc.map?.view
  if (v && Array.isArray(v.center) && v.center.length === 2 && [...v.center, v.resolution].every(Number.isFinite) && v.resolution > 0 && typeof v.crs === 'string') {
    // Mapa najpierw przechodzi na układ projektu.
    await tick()
    showView(v)
    return []
  }
  return project.points
}
