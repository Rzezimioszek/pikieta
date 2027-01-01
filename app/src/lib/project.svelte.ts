// Stan projektu (punkty, obliczenia, raport) i interfejsu, zapisywany w pamięci przeglądarki.
import { isLandscape, isPhone, withoutKeyboard } from './device'
import type { SnapKind } from './precise'
import { cleanNotes, type MapNote } from './notes'
import { cleanViews, type SavedView } from './views'
import { coreText, LOCALE, T } from './i18n'
import { timed } from './perf'
import { history, record, redo, setHistoryFlush, undo } from './history.svelte'
import { SvelteSet } from 'svelte/reactivity'
import { CALCS, type CalcType } from './calcs'
import type { Pt } from './core'
import type { SavedRaster } from './raster.svelte'
import type { TreeNode } from './tree.svelte'
import type { BasemapId, Sketch } from './mapapi'
import { cleanLayouts, type Layout } from './print/layout'
import { POLAND } from './poland'
import { DEFAULT_BASEMAP, findService, type Condition, type WmsService } from './services'
import type { WmsParts } from './wmsparts'

/** Pozycja raportu; układ odpowiada `pikieta_report::Entry`. */
export interface ReportEntry {
  title: string
  params?: [string, string][]
  table?: { head: string[]; rows: string[][]; right: boolean[] }
  results?: [string, string][]
  notes?: string[]
  /** Wpisy z wcześniejszych wersji. */
  lines?: string[]
  /** Szkic obliczenia z chwili zapisu; układ odpowiada `pikieta_report::Drawing`. */
  drawing?: ReportDrawing
  /** Rysunek zapisany, ale pominięty w raporcie (można go przywrócić). */
  noDrawing?: boolean
}

/** Rysunek w raporcie: współrzędne `[x, y]` w układzie projektu z chwili zapisu. */
export interface ReportDrawing {
  paths: [number, number][][]
  closed: boolean
  points: { x: number; y: number; label: string; result: boolean }[]
  crs: string
}

export interface Precision {
  coord: number
  length: number
  angle: number
  area: number
}
export const DEFAULT_PRECISION: Precision = { coord: 2, length: 3, angle: 4, area: 2 }

/** Jedno obliczenie, widoczne na liście po lewej jak rozmowa w czacie. */
export interface CalcSession {
  id: string
  type: CalcType
  /** Nazwa nadana przez użytkownika; `null` oznacza nazwę automatyczną. */
  name: string | null
  open: boolean
  created: number
  updated: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
}

export interface Saved {
  crs: string
  points: Pt[]
  report: ReportEntry[]
  calcs: CalcSession[]
  precision: Precision
  /** Kompozycje wydruku. */
  layouts: Layout[]
  /** Adnotacje na mapie. */
  notes: MapNote[]
  /** Zapisane widoki: zakładki i kompozycje warstw. */
  views: SavedView[]
}

/** Nakładka na mapie: usługa z katalogu albo dodana po adresie. */
export interface OverlayEntry {
  id: string
  visible: boolean
  /** Krycie 0–1. */
  opacity: number
  /** WFS i OGC API Features: warunki na atrybuty stosowane na serwerze. */
  where?: Condition[]
  /** WMS: wybrany format odpowiedzi GetFeatureInfo; brak: najwygodniejszy z dostępnych. */
  info?: string
  /** Nazwa na liście nadana usłudze z katalogu; dodane usługi mają ją w definicji. */
  name?: string
  /** Kliknięcie narzędziem „Atrybuty” pomija tę warstwę. */
  noInfo?: boolean
  /** WMS: widoczność, informacje i style warstw składowych; `open`: lista rozwinięta. */
  parts?: WmsParts
  open?: boolean
  /** Wczytywana jest cała usługa, a nie widok: liczba obiektów i zasięg (WGS 84) z jej opisu. */
  whole?: { total?: number; bbox?: number[]; again?: number }
}

/** Tabela pod mapą: ukryta, obok mapy albo zamiast niej. */
export type TableMode = 'hidden' | 'half' | 'full'
export type RibbonTab = 'project' | 'calc' | 'map' | 'tools' | 'net'
export type ActiveDoc =
  | { kind: 'calc'; id: string }
  | { kind: 'report' }
  | { kind: 'gml'; id: string }
  | { kind: 'raster'; id: string }
  | { kind: 'net' }
  | { kind: 'tools'; tool?: string }
  | { kind: 'download' }
  | { kind: 'eziudp' }
  | { kind: 'locate' }
  | { kind: 'scan' }
  | { kind: 'gps' }
  | { kind: 'section' }
  | { kind: 'compare' }
  | { kind: 'sheets' }
  | { kind: 'cloud' }
  | { kind: 'notes' }
  | { kind: 'offline' }
  | { kind: 'scripts' }
  | null

/** `pan`: nic (tylko przesuwanie), `select`: zaznaczanie, `info`: zaznaczenie i atrybuty obiektu. */
export type MapTool = 'pan' | 'select' | 'info'

/** Warstwa z otwartymi właściwościami. */
export type LayerDoc = { kind: 'gml' | 'raster'; id: string }

interface Ui {
  sidebar: boolean
  /** Właściwości i informacje o obiekcie pod drzewem warstw. */
  props: boolean
  tableMode: TableMode
  /** Tabela warstwy jako lista obiektów i formularz wybranego. */
  tableForm: boolean
  /** Udział mapy w podziale z tabelą (0–1). */
  mapShare: number
  ribbonTab: RibbonTab
  ribbonCollapsed: boolean
  /** Otwarte narzędzie: okno przy bąbelkach; `null`, gdy wszystkie są zwinięte. Na telefonie także warstwa. */
  active: ActiveDoc
  /** Otwarte narzędzia (`docKey`), od najstarszego: bąbelki przy prawej krawędzi mapy. */
  bubbles: string[]
  /** Komputer: warstwa w panelu pod drzewem warstw. */
  layerDoc: LayerDoc | null
  /** Udział górnej części panelu bocznego (0–1) i jego szerokość [px]. */
  sideSplit: number
  sideWidth: number
  /** Szerokość wstążki z prawej [px]: z listą poleceń i z otwartym narzędziem. */
  ribbonWidth: number
  /** Kolejność kolumn w importowanych i eksportowanych plikach: Nr Y X. */
  yx: boolean
  /** Podkład: identyfikator usługi albo `none`. */
  basemap: BasemapId
  /** Nakładki w kolejności rysowania (od spodniej). */
  layers: OverlayEntry[]
  /** Wybrane daty usług z wymiarem czasu, według identyfikatora usługi. */
  times: Record<string, string>
  /** Usługi dodane po adresie (na tym urządzeniu). */
  services: WmsService[]
  pointsVisible: boolean
  /** Kolejność i grupy wszystkich warstw, od wierzchu (`tree.svelte.ts`). */
  tree: TreeNode[]
  /** Karta panelu bocznego: historia obliczeń albo warstwy mapy. */
  side: 'history' | 'layers'
  addByClick: boolean
  /** Co robi kliknięcie na mapie, gdy nie trwa rysowanie ani wskazywanie. */
  mapTool: MapTool
  /** Kłódka na przycisku północy: mapy nie da się obrócić. */
  northLock: boolean
  /** Co pokazuje kliknięcie narzędziem „Atrybuty”: wierzchni obiekt, wszystkie obiekty widocznych warstw, wszystkich warstw albo bieżącej. */
  identify: 'top' | 'visible' | 'all' | 'current'
  /** Karta dolnej tabeli: `points` albo identyfikator warstwy GML. */
  tableTab: string
  /** Rastry z plików na dysku (desktop), wczytywane przy starcie. */
  rasters: SavedRaster[]
  /** Skala opisów w eksporcie DXF (mianownik): wysokość tekstu 2 mm na papierze. */
  dxfScale: number
  /** Animacje: płynne, płynne bez rozmycia tła (słabsza grafika) albo wyłączone. */
  motion: 'full' | 'lite' | 'off'
  /** Kolor programu: przewodni systemu (Windows) albo własny. */
  accent: 'system' | 'own'
  /** Okna narzędzi poszerzone na mapę i tabelę (`docKey`): true albo false; brak to ustawienie domyślne narzędzia. */
  wide: Record<string, boolean>
  /** Które obiekty zmieniają się razem z edytowanym, gdy mają wspólne wierzchołki. */
  shared: 'off' | 'layer' | 'all'
  /** Do czego przyciąga rysowanie i edycja. */
  snaps: SnapKind[]
  /** Kolejność współrzędnych przy kopiowaniu i wklejaniu: X Y geodezyjnie albo E N jak w GIS. */
  coordOrder: 'xy' | 'en'
  /** Zapisane adresy usług. */
  addresses: import('./addresslist').SavedAddress[]
}

const PROJECT_KEY = 'pikieta.project.v1'
const UI_KEY = 'pikieta.ui.v1'
/** Najwięcej tylu obliczeń zostaje w historii; otwarte nie są usuwane. */
const MAX_CALCS = 100

function read<T>(key: string): Partial<T> {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as Partial<T>) : {}
  } catch {
    return {}
  }
}

/** Zapis projektu się nie udał z braku miejsca; komunikat pokazujemy raz, do udanego zapisu. */
let quotaWarned = false

function write(key: string, value: unknown) {
  writeRaw(key, JSON.stringify(value))
}

function writeRaw(key: string, text: string) {
  try {
    timed(`zapis stanu (${key})`, () => localStorage.setItem(key, text))
    if (key === PROJECT_KEY) quotaWarned = false
  } catch (e) {
    // Tryb prywatny: stan zostaje tylko w tej sesji. Brak miejsca w dużym projekcie: mówimy o tym.
    const quota = e instanceof DOMException && (e.name === 'QuotaExceededError' || e.code === 22)
    if (quota && key === PROJECT_KEY && !quotaWarned) {
      quotaWarned = true
      notify(T('Projekt jest za duży, żeby przeglądarka go zapamiętała. Zapisz go do pliku (Ctrl+S).'), 'error')
    }
  }
}

const saved = read<Saved>(PROJECT_KEY)
export const project = $state<Saved>({
  crs: typeof saved.crs === 'string' ? saved.crs : POLAND ? 'EPSG:2178' : 'EPSG:25832',
  points: Array.isArray(saved.points) ? saved.points : [],
  report: Array.isArray(saved.report) ? saved.report : [],
  calcs: Array.isArray(saved.calcs) ? saved.calcs.filter((s) => s.type in CALCS) : [],
  precision: { ...DEFAULT_PRECISION, ...saved.precision },
  layouts: cleanLayouts(saved.layouts),
  notes: cleanNotes(saved.notes),
  views: cleanViews(saved.views),
})

// Zapis projektu odroczony: po 400 ms bez zmian, najpóźniej 2 s po pierwszej niezapisanej
// zmianie. W trakcie ciągłej pracy (wpisywanie, klikanie) nie ma więc pełnej serializacji.
const SAVE_DELAY = 400
const SAVE_MAX_WAIT = 2000
let saveTimer: ReturnType<typeof setTimeout> | undefined
let dirtySince = 0

/** Odczytuje wszystkie pola (bez kopiowania), żeby efekt reagował na każdą zmianę. */
function touch(v: unknown) {
  if (v === null || typeof v !== 'object') return
  if (Array.isArray(v)) for (const x of v) touch(x)
  else for (const k in v) touch((v as Record<string, unknown>)[k])
}

/**
 * Licznik zmian pól punktów. Śledzenie każdego pola 20 tys. punktów kosztuje prawie tyle co zapis,
 * więc punkty śledzimy zgrubnie (lista i jej długość), a zmiany w miejscu zgłasza `pointsChanged()`.
 */
const pointsRev = $state({ n: 0 })
export const pointsChanged = () => void pointsRev.n++

/** Efekt: śledzi projekt i planuje zapis. */
export function trackProject() {
  touch(project.crs)
  touch(project.precision)
  touch(project.calcs)
  touch(project.report)
  touch(project.layouts)
  touch(project.notes)
  touch(project.views)
  void project.points.length
  void pointsRev.n
  scheduleProjectSave()
}

export function scheduleProjectSave() {
  const now = Date.now()
  if (!dirtySince) dirtySince = now
  clearTimeout(saveTimer)
  saveTimer = setTimeout(flushProjectSave, Math.min(SAVE_DELAY, Math.max(0, dirtySince + SAVE_MAX_WAIT - now)))
}

// --- Historia zmian (cofanie): migawki projektu z chwili zapisu ---

/**
 * Projekt jako JSON po częściach. Niezmienione części kolejnych migawek to te same napisy, więc
 * historia trzyma w pamięci tylko to, co się zmieniło. `calcsKey` pomija otwarcie i datę zmiany
 * obliczenia: samo otwarcie karty nie jest krokiem cofania.
 */
interface Parts {
  crs: string
  precision: string
  points: string
  calcs: string
  calcsKey: string
  report: string
  layouts: string
  notes: string
  views: string
}
const PART_LABEL: Record<Exclude<keyof Parts, 'calcs'>, string> = {
  crs: T('układ współrzędnych'),
  precision: T('dokładność'),
  points: T('punkty'),
  calcsKey: T('obliczenia'),
  report: T('raport'),
  layouts: T('wydruki'),
  notes: T('adnotacje'),
  views: T('widoki'),
}

function partsOf(prev: Parts | null): Parts {
  const s = (v: unknown) => JSON.stringify(v)
  const calcs = s(project.calcs)
  const p: Parts = {
    crs: s(project.crs),
    precision: s(project.precision),
    points: s(project.points),
    calcs,
    calcsKey: JSON.stringify(project.calcs, (k, v) => (k === 'open' || k === 'updated' ? undefined : v)),
    report: s(project.report),
    layouts: s(project.layouts),
    notes: s(project.notes),
    views: s(project.views),
  }
  // Te same napisy co w poprzedniej migawce: pamięć zajmują raz.
  if (prev) for (const k of Object.keys(p) as (keyof Parts)[]) if (p[k] === prev[k]) p[k] = prev[k]
  return p
}

const changedParts = (a: Parts, b: Parts) =>
  (Object.keys(PART_LABEL) as (keyof typeof PART_LABEL)[]).filter((k) => a[k] !== b[k])

/** Ostatnio zapisana migawka (punkt odniesienia dla kolejnego kroku). */
let lastParts: Parts | null = null

/** Przywraca projekt z migawki (cofanie, ponawianie); otwarte karty obliczeń zostają otwarte. */
function restoreParts(p: Parts) {
  const cur = lastParts
  if (!cur || cur.crs !== p.crs) project.crs = JSON.parse(p.crs)
  if (!cur || cur.precision !== p.precision) project.precision = JSON.parse(p.precision)
  if (!cur || cur.report !== p.report) project.report = JSON.parse(p.report)
  if (!cur || cur.layouts !== p.layouts) project.layouts = JSON.parse(p.layouts)
  if (!cur || cur.notes !== p.notes) project.notes = JSON.parse(p.notes)
  if (!cur || cur.views !== p.views) project.views = JSON.parse(p.views)
  if (!cur || cur.points !== p.points) {
    project.points = JSON.parse(p.points)
    const ids = new Set(project.points.map((x) => x.id))
    for (const id of [...selection]) if (!ids.has(id)) selection.delete(id)
  }
  if (!cur || cur.calcsKey !== p.calcsKey) {
    const open = new Set(project.calcs.filter((c) => c.open).map((c) => c.id))
    project.calcs = (JSON.parse(p.calcs) as CalcSession[]).map((c) => ({ ...c, open: open.has(c.id) }))
    if (ui.active?.kind === 'calc' && !findCalc(ui.active.id)) ui.active = null
    ui.bubbles = ui.bubbles.filter((k) => !k.startsWith('calc:') || findCalc(k.slice(5)))
  }
  // Następny zapis porównuje z przywróconą migawką, więc nie tworzy nowego kroku.
  lastParts = partsOf(p)
  scheduleProjectSave()
}

/** Zapisuje od razu, jeśli są niezapisane zmiany (zamknięcie strony, ukrycie karty). */
export function flushProjectSave() {
  if (!dirtySince) return
  clearTimeout(saveTimer)
  dirtySince = 0
  const prev = lastParts
  const parts = timed('migawka projektu', () => partsOf(prev))
  writeRaw(
    PROJECT_KEY,
    `{"crs":${parts.crs},"points":${parts.points},"report":${parts.report},"calcs":${parts.calcs},"precision":${parts.precision},"layouts":${parts.layouts},"notes":${parts.notes},"views":${parts.views}}`,
  )
  lastParts = parts
  const changed = prev ? changedParts(prev, parts) : []
  if (prev && changed.length) {
    record({
      label: changed.map((k) => PART_LABEL[k]).join(', '),
      size: changed.reduce((n, k) => n + prev[k].length + (k === 'calcsKey' ? prev.calcs.length : 0), 0),
      undo: () => restoreParts(prev),
      redo: () => restoreParts(parts),
    })
  }
}
setHistoryFlush(flushProjectSave)
lastParts = partsOf(null)

export const UI_DEFAULTS: Ui = {
  sidebar: true,
  props: true,
  tableMode: 'half',
  tableForm: false,
  mapShare: 0.5,
  ribbonTab: 'calc',
  ribbonCollapsed: false,
  active: null,
  bubbles: [],
  layerDoc: null,
  sideSplit: 0.45,
  sideWidth: 330,
  ribbonWidth: 320,
  yx: false,
  basemap: DEFAULT_BASEMAP,
  layers: [],
  times: {},
  services: [],
  pointsVisible: true,
  tree: [],
  side: 'layers',
  addByClick: false,
  mapTool: 'info',
  northLock: false,
  identify: 'top',
  tableTab: 'points',
  rasters: [],
  dxfScale: 500,
  motion: 'full',
  accent: 'system',
  wide: {},
  shared: 'layer',
  snaps: ['vertex', 'cross', 'edge'],
  coordOrder: 'xy',
  addresses: [],
}
const savedUi = read<Ui & { overlays?: unknown }>(UI_KEY)
// Starsza wersja zapisywała same identyfikatory włączonych nakładek.
if (!Array.isArray(savedUi.layers) && Array.isArray(savedUi.overlays)) {
  savedUi.layers = savedUi.overlays
    .filter((id): id is string => typeof id === 'string')
    .map((id) => ({ id, visible: true, opacity: findService(id)?.opacity ?? 1 }))
}
delete savedUi.overlays
// Starsza wersja miała pływający panel warstw na mapie.
if ((savedUi as { layersPanel?: boolean }).layersPanel) savedUi.side = 'layers'
delete (savedUi as { layersPanel?: boolean }).layersPanel
/** Otwiera panel boczny na karcie warstw albo go zamyka, gdy już ją pokazuje. */
export function toggleLayersSide() {
  if (env.phone) return openSheet(phone.sheet === 'layers' ? null : 'layers')
  if (ui.sidebar && ui.side === 'layers') ui.sidebar = false
  else {
    ui.side = 'layers'
    ui.sidebar = true
  }
}

export const ui = $state<Ui>({ ...UI_DEFAULTS, ...savedUi, addByClick: false })
if (!Array.isArray(ui.services)) ui.services = []
if (!Array.isArray(ui.addresses)) ui.addresses = []
if (!Array.isArray(ui.layers)) ui.layers = []
if (!ui.times || typeof ui.times !== 'object') ui.times = {}
if (!Array.isArray(ui.rasters)) ui.rasters = []
// Ustawienia zapisane przez starszą wersję mogą wskazywać kartę albo widok, których już nie ma.
if (!['project', 'calc', 'map', 'tools', 'net'].includes(ui.ribbonTab)) ui.ribbonTab = UI_DEFAULTS.ribbonTab
if (!['top', 'visible', 'all', 'current'].includes(ui.identify)) ui.identify = 'top'
if (!['full', 'lite', 'off'].includes(ui.motion)) ui.motion = 'full'
if (ui.accent !== 'own') ui.accent = 'system'
// Przed pierwszym rysowaniem, żeby wyłączone animacje nie mignęły przy starcie.
if (typeof document !== 'undefined') document.documentElement.dataset.motion = ui.motion
if (!ui.wide || typeof ui.wide !== 'object') ui.wide = {}
if (!['off', 'layer', 'all'].includes(ui.shared)) ui.shared = UI_DEFAULTS.shared
if (!['xy', 'en'].includes(ui.coordOrder)) ui.coordOrder = UI_DEFAULTS.coordOrder
if (!Array.isArray(ui.snaps)) ui.snaps = [...UI_DEFAULTS.snaps]
if (!['hidden', 'half', 'full'].includes(ui.tableMode)) ui.tableMode = UI_DEFAULTS.tableMode
if (!(ui.mapShare >= 0.15 && ui.mapShare <= 0.85)) ui.mapShare = UI_DEFAULTS.mapShare
if (!['pan', 'select', 'info'].includes(ui.mapTool)) ui.mapTool = UI_DEFAULTS.mapTool
if (ui.active?.kind === 'calc' && !project.calcs.some((s) => s.id === (ui.active as { id: string }).id)) {
  ui.active = null
}

if (!Array.isArray(ui.bubbles)) ui.bubbles = []
ui.bubbles = ui.bubbles.filter((k) => typeof k === 'string' && (!k.startsWith('calc:') || project.calcs.some((s) => `calc:${s.id}` === k)))
if (!(ui.sideSplit > 0.1 && ui.sideSplit < 0.9)) ui.sideSplit = UI_DEFAULTS.sideSplit
if (!(ui.sideWidth >= 240 && ui.sideWidth <= 1200)) ui.sideWidth = UI_DEFAULTS.sideWidth
// Starsza wersja miała osobną szerokość dla narzędzia (`toolWidth`): zostaje ta, którą użytkownik zmienił.
{
  const old = ui as Ui & { toolWidth?: number }
  if (old.toolWidth !== undefined) {
    if (ui.ribbonWidth === 248) ui.ribbonWidth = old.toolWidth === 360 ? UI_DEFAULTS.ribbonWidth : old.toolWidth
    delete old.toolWidth
  }
}
if (!(ui.ribbonWidth >= 230 && ui.ribbonWidth <= 1200)) ui.ribbonWidth = UI_DEFAULTS.ribbonWidth

export function saveUi() {
  write(UI_KEY, ui)
}

/** Stan zależny od urządzenia, nie zapisywany. */
export const env = $state({
  narrow: false,
  core: false,
  /** Telefon: mapa na cały ekran, dolny pasek i wysuwany panel zamiast wstążki i paneli obok siebie. */
  phone: false,
  /** Telefon trzymany poziomo: panel z lewej strony zamiast od dołu. */
  landscape: false,
  /** Ekran obsługiwany palcem: przyciski zamiast klawiszy (Esc, Shift, Alt) i dwukliku. */
  touch: false,
})

/**
 * Rozpoznanie urządzenia z cech ekranu (nie z nazwy przeglądarki), na bieżąco: obrót telefonu albo
 * zmiana szerokości okna przełącza układ. Telefon poziomo jest szeroki, więc decyduje mała wysokość
 * i dotyk. Klawiatura ekranowa skraca okno, ale układu nie zmienia (`device.ts`).
 */
function watchDevice() {
  const on = (query: string, set: (v: boolean) => void) => {
    const m = window.matchMedia(query)
    set(m.matches)
    m.addEventListener('change', () => set(m.matches))
  }
  const root = document.documentElement.classList
  on('(max-width: 900px)', (v) => (env.narrow = v))
  const page = document.documentElement
  const size = () => ({ w: page.clientWidth, h: page.clientHeight })
  const real = withoutKeyboard(size())
  const read = () => {
    const el = document.activeElement
    const typing = env.touch && el instanceof HTMLElement && (el.isContentEditable || el.matches('textarea, input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=color], [type=file])'))
    const { w, h } = real(size(), typing, window.screen.height)
    env.phone = isPhone(w, h, env.touch)
    env.landscape = isLandscape(w, h, env.touch)
    root.toggle('phone', env.phone)
    root.toggle('landscape', env.landscape)
  }
  on('(pointer: coarse)', (v) => {
    env.touch = v
    root.toggle('touch', v)
    read()
  })
  window.addEventListener('resize', read)
}
watchDevice()

/** Panel wysuwany na telefonie: tabele, lista obliczeń, otwarty dokument, warstwy, menu, informacje. */
export type Sheet = 'table' | 'calc' | 'doc' | 'layers' | 'menu' | 'info'
export const phone = $state<{ sheet: Sheet | null; full: boolean; picking: boolean }>({
  sheet: null,
  /** Panel na cały ekran (inaczej połowa, żeby było widać mapę). */
  full: false,
  /** Pole punktu czeka na wskazanie na mapie: panel jest schowany. */
  picking: false,
})
export function openSheet(sheet: Sheet | null) {
  phone.sheet = sheet
  if (!sheet) phone.full = false
}

/** Numery zaznaczonych punktów, wspólne dla tabeli i mapy. */
export const selection = new SvelteSet<string>()

/** Pole czekające na wskazanie punktu kliknięciem na mapie. */
export const picker = $state<{ fill: ((id: string) => void) | null; label: string }>({ fill: null, label: '' })

/** Wspólne okno wyboru zadania: otwierają je wstążka, „Nowe obliczenie” i Ctrl+K. `group` zawęża
 *  listę do jednej grupy zadań (pusta: wszystkie). */
export const taskPicker = $state({ open: false, group: '' })
export function openTaskPicker(group = '') {
  taskPicker.group = group
  taskPicker.open = true
}

/** Ostatnio używane rodzaje zadań, od najnowszego. */
export function recentTypes(n: number): CalcType[] {
  const seen = new Set<CalcType>()
  for (const s of [...project.calcs].sort((a, b) => b.updated - a.updated)) {
    seen.add(s.type)
    if (seen.size === n) break
  }
  return [...seen]
}

// --- Komunikaty ---

export interface Toast {
  id: number
  text: string
  kind: 'info' | 'error'
}
export const toasts = $state<Toast[]>([])
let toastSeq = 0

export function notify(text: string, kind: Toast['kind'] = 'info') {
  const id = ++toastSeq
  toasts.push({ id, text: coreText(text), kind })
  setTimeout(
    () => {
      const i = toasts.findIndex((t) => t.id === id)
      if (i >= 0) toasts.splice(i, 1)
    },
    kind === 'error' ? 8000 : 4500,
  )
}

// --- Punkty ---

class PointIndex {
  byId = $derived(new Map(project.points.map((p) => [p.id, p])))
}
const index = new PointIndex()

export function findPoint(id: string | undefined): Pt | undefined {
  const key = id?.trim() ?? ''
  return key === '' ? undefined : index.byId.get(key)
}

/** Kolejny wolny numer: o jeden większy od największego numeru liczbowego. */
export function nextId(): string {
  let max = 0
  for (const p of project.points) {
    const n = Number(p.id)
    if (Number.isInteger(n) && n > max) max = n
  }
  return String(max + 1)
}

/** Dodaje punkty; punkt o istniejącym numerze zastępuje stary. Zwraca liczbę zastąpionych. */
export function addPoints(points: Pt[]): number {
  const at = new Map(project.points.map((p, i) => [p.id, i]))
  let replaced = 0
  for (const p of points) {
    const i = at.get(p.id)
    if (i === undefined) {
      at.set(p.id, project.points.length)
      project.points.push(p)
    } else {
      project.points[i] = p
      replaced++
    }
  }
  if (replaced) pointsChanged()
  return replaced
}

/** Dodaje punkty wynikowe obliczeń; istniejących numerów nie nadpisuje. */
export function addNewPoints(points: Pt[]) {
  const added = points.filter((p) => !findPoint(p.id))
  const skipped = points.length - added.length
  addPoints(added)
  if (added.length === 0) {
    notify(T('Nie dodano punktów: wszystkie numery już istnieją.'), 'error')
    return
  }
  const ids = added.map((p) => p.id)
  notify(
    T('Dodano {0}', ids.length === 1 ? T('punkt {0}', ids[0]) : T('{0} pkt ({1}{2})', ids.length, ids.slice(0, 5).join(', '), ids.length > 5 ? '…' : '')) +
      (skipped ? T('; pominięto {0} istniejących.', skipped) : '.'),
  )
}

export function removePoints(ids: Iterable<string>) {
  const drop = new Set(ids)
  project.points = project.points.filter((p) => !drop.has(p.id))
  for (const id of drop) selection.delete(id)
}

export function renamePoint(from: string, to: string): boolean {
  const id = to.trim()
  if (id === from) return true
  if (id === '') {
    notify(T('Numer punktu nie może być pusty.'), 'error')
    return false
  }
  if (findPoint(id)) {
    notify(T('Punkt {0} już istnieje.', id), 'error')
    return false
  }
  const p = findPoint(from)
  if (!p) return false
  p.id = id
  pointsChanged()
  if (selection.delete(from)) selection.add(id)
  return true
}

// --- Obliczenia ---

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`

export function findCalc(id: string): CalcSession | undefined {
  return project.calcs.find((s) => s.id === id)
}

// --- Bąbelki: otwarte narzędzia ---

const isLayer = (d: ActiveDoc): d is LayerDoc => d?.kind === 'gml' || d?.kind === 'raster'

/** Klucz bąbelka: obliczenie, narzędzie analizy albo jedno z pozostałych okien. */
export const docKey = (d: ActiveDoc) => (!d || isLayer(d) ? '' : d.kind === 'calc' ? `calc:${d.id}` : d.kind === 'tools' ? `tools:${d.tool ?? ''}` : d.kind)

/** Narzędzia z szerokimi tabelami: domyślnie okno nad mapą i tabelą, reszta jest kartą panelu bocznego. */
const WIDE = new Set(['net'])
/** Czy narzędzie ma okno na całą szerokość obszaru roboczego zamiast karty w panelu bocznym. */
export const isWide = (key: string) => ui.wide[key] ?? (WIDE.has(key) || (key.startsWith('calc:') && ['network', 'fieldbook', 'changes'].includes(findCalc(key.slice(5))?.type ?? '')))

export function docOf(key: string): ActiveDoc {
  const [kind, ...rest] = key.split(':')
  const id = rest.join(':')
  if (kind === 'calc') return { kind, id }
  if (kind === 'tools') return { kind, tool: id }
  return { kind } as ActiveDoc
}

/** Zamyka narzędzie: znika bąbelek, a obliczenie zostaje w historii. */
export function closeBubble(key: string) {
  ui.bubbles = ui.bubbles.filter((k) => k !== key)
  if (docKey(ui.active) === key) ui.active = null
  if (key.startsWith('calc:')) {
    const s = findCalc(key.slice(5))
    if (s) s.open = false
  }
}

/** Okno narzędzia pokazuje teraz co innego (wybór z listy narzędzi): bąbelek zmienia się razem z nim. */
export function swapBubble(from: string, to: string) {
  const i = ui.bubbles.indexOf(from)
  if (i < 0 || from === to) return
  if (ui.bubbles.includes(to)) ui.bubbles.splice(i, 1)
  else ui.bubbles[i] = to
}

/** Właściwości warstwy: pod drzewem warstw, a na telefonie w wysuwanym panelu. */
export function openLayerDoc(kind: LayerDoc['kind'], id: string) {
  const doc = { kind, id }
  if (env.phone) return void (ui.active = doc)
  ui.layerDoc = doc
  showProps()
}
export const layerDoc = (): LayerDoc | null => (env.phone ? (isLayer(ui.active) ? ui.active : null) : ui.layerDoc)
export function closeLayerDoc(kind?: LayerDoc['kind'], id?: string) {
  const mine = (d: LayerDoc) => !kind || (d.kind === kind && d.id === id)
  if (ui.layerDoc && mine(ui.layerDoc)) ui.layerDoc = null
  if (isLayer(ui.active) && mine(ui.active)) ui.active = null
}
/** Odsłania właściwości pod drzewem warstw. */
export function showProps() {
  if (env.narrow && !ui.sidebar) return
  ui.props = true
  ui.sidebar = true
}
/** Ustawienia ze starszej wersji albo zmiana układu z telefonu: warstwa nie jest narzędziem. */
export function settleDocs() {
  if (env.phone || !ui.active) return
  if (isLayer(ui.active)) {
    ui.layerDoc = { kind: ui.active.kind, id: ui.active.id }
    ui.active = null
  } else if (!ui.bubbles.includes(docKey(ui.active))) ui.bubbles.push(docKey(ui.active))
}

/** Ile razy proszono o narzędzie: otwarte już, ale zasłonięte inną kartą, wraca na wierzch. */
export const asks = $state({ n: 0 })

export function show(doc: ActiveDoc) {
  ui.active = doc
  asks.n++
  const key = docKey(doc)
  if (key && !ui.bubbles.includes(key)) ui.bubbles.push(key)
  if (env.phone) openSheet('doc')
  else if (env.narrow) ui.sidebar = false
}

export function startCalc(type: CalcType) {
  const now = Date.now()
  project.calcs.unshift({
    id: newId(),
    type,
    name: null,
    open: true,
    created: now,
    updated: now,
    data: CALCS[type].init(),
  })
  const old = project.calcs.filter((s) => !s.open).slice(MAX_CALCS)
  if (old.length) project.calcs = project.calcs.filter((s) => !old.includes(s))
  show({ kind: 'calc', id: project.calcs[0].id })
}

/** Nowe obliczenie z danymi z innego. */
export function startCalcWith(type: CalcType, data: object) {
  startCalc(type)
  Object.assign(project.calcs[0].data, data)
}

export function openCalc(id: string) {
  const s = findCalc(id)
  if (!s) return
  s.open = true
  show({ kind: 'calc', id })
}

/** Zamknięcie aktywnego obliczenia zostawia pusty panel; inne obliczenia otwiera się z historii. */
function activateNext(closed: string) {
  ui.bubbles = ui.bubbles.filter((k) => k !== `calc:${closed}`)
  if (ui.active?.kind === 'calc' && ui.active.id === closed) ui.active = null
}

export function closeCalc(id: string) {
  const s = findCalc(id)
  if (s) s.open = false
  activateNext(id)
}

export function deleteCalc(id: string) {
  activateNext(id)
  project.calcs = project.calcs.filter((s) => s.id !== id)
}

export function showReport() {
  show({ kind: 'report' })
}

export function showNetLog() {
  show({ kind: 'net' })
}

export function showTools(tool = '') {
  show({ kind: 'tools', tool })
}

export function showDownload() {
  show({ kind: 'download' })
}

export function showEziudp() {
  show({ kind: 'eziudp' })
}

export function showLocate() {
  show({ kind: 'locate' })
}

export function showGps() {
  show({ kind: 'gps' })
}

export function showScripts() {
  show({ kind: 'scripts' })
}
export function showOffline() {
  show({ kind: 'offline' })
}

export function showNotes() {
  show({ kind: 'notes' })
}

export function showSection() {
  show({ kind: 'section' })
}

export function showCompare() {
  show({ kind: 'compare' })
}

export function showCloudHere() {
  show({ kind: 'cloud' })
}

export function showSheets() {
  show({ kind: 'sheets' })
}

export function showScan() {
  show({ kind: 'scan' })
}

/** Adnotacje: ukryte na mapie i przeciągane (przy otwartym oknie). */
export const notesState = $state({ hidden: false, editing: false })

/** Szkic otwartego obliczenia, dołączany do pozycji raportu przy zapisie. */
let reportSketch: { sketch: Sketch; crs: string } | null = null

export function setReportSketch(sketch: Sketch, crs: string) {
  reportSketch = { sketch, crs }
}

const mm = (v: number) => Math.round(v * 1000) / 1000

/** Szkic jako rysunek raportu. Wierzchołki opisane numerami punktów projektu o tych samych współrzędnych. */
function sketchDrawing(): ReportDrawing | undefined {
  if (!reportSketch) return undefined
  const { sketch, crs } = reportSketch
  const key = (p: { x: number; y: number }) => `${mm(p.x)} ${mm(p.y)}`
  const points = new Map<string, ReportDrawing['points'][number]>()
  for (const r of sketch.results ?? []) {
    points.set(key(r), { x: mm(r.x), y: mm(r.y), label: r.label ?? '', result: true })
  }
  const vertices = sketch.paths.flat().filter((c) => !points.has(key(c)))
  if (vertices.length) {
    const ids = new Map(project.points.map((p) => [key(p), p.id]))
    for (const c of vertices) {
      const k = key(c)
      if (!points.has(k)) points.set(k, { x: mm(c.x), y: mm(c.y), label: ids.get(k) ?? '', result: false })
    }
  }
  if (points.size === 0) return undefined
  return {
    paths: [...sketch.paths, ...(sketch.outlines ?? [])].map((path) => path.map((c): [number, number] => [mm(c.x), mm(c.y)])),
    closed: !!sketch.closed,
    points: [...points.values()],
    crs,
  }
}

export function addReport(entry: ReportEntry) {
  const drawing = 'drawing' in entry ? entry.drawing : sketchDrawing()
  project.report.push(drawing ? { ...entry, drawing } : entry)
  notify(T('Zapisano w raporcie jako pozycję {0}.', project.report.length))
}

// --- Pliki ---

export function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/** Dane raportu dla rdzenia (`pikieta_report::Report`). */
export function reportData(crsLabel: string) {
  return {
    title: T('Raport obliczeń'),
    date: new Date().toLocaleString(LOCALE),
    crs: crsLabel,
    notes: [T('Współrzędne i długości w metrach, kąty w gradach.'), T('Wyniki zaokrąglone regułą „do parzystej”.')],
    entries: project.report.map(({ noDrawing, ...e }) => (noDrawing ? { ...e, drawing: undefined } : e)),
  }
}

/** Cofa albo ponawia ostatnią zmianę i mówi, co zrobiono. */
export async function stepHistory(dir: 'undo' | 'redo') {
  try {
    const label = await (dir === 'undo' ? undo() : redo())
    if (label) notify(`${dir === 'undo' ? T('Cofnięto') : T('Ponowiono')}: ${label}.`)
    else notify(dir === 'undo' ? T('Nie ma czego cofnąć.') : T('Nie ma czego ponowić.'))
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  }
}
