// Warstwy mapy: kolejność i grupy trzyma drzewo (`tree.svelte.ts`), podkład leży pod wszystkim. Usługi dodane po adresie są zapisywane na tym urządzeniu.
import { LOCALE, T } from './i18n'
import { gml } from './gml.svelte'
import { SvelteSet } from 'svelte/reactivity'
import type { XY } from './core'
import type { ShapeKind, StackItem } from './mapapi'
import type { IdentifyItem } from './identify'
import type { LayerStatus } from './maplayers'
import { project, ui, type OverlayEntry } from './project.svelte'
import { persistRaster, rasters } from './raster.svelte'
import { addGroup, dropNode, findNode, groupsOf, byTree, groupOn, POINTS, syncTree, treeOrder } from './tree.svelte'
import { partNames } from './wmsparts'
import { onIn, type LayerState } from './views'
import { countText } from './vectorshared'
import { timeSteps } from './wmstime'
import { probe, unionBbox, type AutoKind } from './ogc'
import { BASEMAPS, DEFAULT_BASEMAP, OVERLAYS, isRaster, unavailable, type WmsService, type ServiceKind } from './services'

/** Zaznaczone obiekty nakładek wektorowych (identyfikatory obiektów na mapie, nie zapisywane). */
const overlaySets = new globalThis.Map<string, SvelteSet<string>>()
export function overlaySelection(id: string): SvelteSet<string> {
  let s = overlaySets.get(id)
  if (!s) overlaySets.set(id, (s = new SvelteSet()))
  return s
}

/** Narzędzie zaznaczania obszarem (prostokąt, wielobok, okrąg) albo `null`. */
export const shapeTool = $state<{ kind: ShapeKind | null }>({ kind: null })

/** Nakładki z obiektami (WFS, OGC API Features, kafle wektorowe): mają tabelę atrybutów. */
export const hasTable = (s: WmsService | undefined) => !!s && ['wfs', 'oapif', 'mvt'].includes(s.kind ?? 'wms')

/** Stan wczytywania warstw usług (nie zapisywany). */
export const layerStatus = $state<Record<string, LayerStatus>>({})

/** Wynik identyfikacji obiektów pod kliknięciem; pusta lista zamyka panel. */
export const identify = $state<{ at: XY | null; items: IdentifyItem[] }>({ at: null, items: [] })

/** Okno dodawania warstw: karta katalogu albo adresu; `null` zamknięte. */
/** Okno „Dodaj warstwę”; `prefill` otwiera kartę adresu z gotowym adresem i od razu go sprawdza. */
export const catalog = $state<{ tab: 'catalog' | 'gugik' | 'url' | 'mine' | null; prefill: { url: string; kind: AutoKind | 'auto'; name?: string; /** Od razu karta „O usłudze”. */ about?: boolean } | null }>({
  tab: null,
  prefill: null,
})

/** Otwiera okno „Usługa z adresu” z adresem (np. z EZiUDP) i sprawdza usługę. */
export function addServiceFromUrl(url: string, kind: ServiceKind) {
  catalog.prefill = { url, kind }
  catalog.tab = 'url'
}

// --- Przybliżanie do zasięgu (nakładki, jednostki TERYT) ---

type FitFn = (extent: number[], crs: string) => void
let fitFn: FitFn | null = null
/** Mapa rejestruje tu przybliżanie do zasięgu `[minX, minY, maxX, maxY]` w danym układzie (oś wschód, północ). */
export const setFitTarget = (fn: FitFn | null) => (fitFn = fn)
export const fitTo: FitFn = (extent, crs) => fitFn?.(extent, crs)

/** Zasięgi usług ustalone z opisu (wbudowane usługi nie mają ich zapisanych). */
const extents = new Map<string, Promise<number[] | undefined>>()

/** Zasięg nakładki w WGS 84: zapisany przy dodaniu albo odczytany z opisu usługi. */
export function serviceExtent(s: WmsService): Promise<number[] | undefined> {
  if (s.bbox) return Promise.resolve(s.bbox)
  let p = extents.get(s.id)
  if (!p) {
    p = (async () => {
      const kind = s.kind ?? 'wms'
      if (kind === 'xyz') return undefined
      const r = await probe(kind, s.url)
      const names = new Set(s.layers.split(',').map((n) => n.trim()))
      const all = s.layers.trim() === '*' || !s.layers.trim()
      const box = unionBbox(r.offers.filter((o) => all || names.has(o.name)).map((o) => o.bbox))
      const user = ui.services.find((u) => u.id === s.id)
      if (user && box) user.bbox = box
      return box
    })()
    p.catch(() => extents.delete(s.id))
    extents.set(s.id, p)
  }
  return p
}

/** Przybliża mapę do nakładki; `false`, gdy usługa nie podaje zasięgu. */
export async function zoomToService(s: WmsService): Promise<boolean> {
  const box = await serviceExtent(s)
  if (!box) return false
  fitTo(box, 'EPSG:4326')
  return true
}

/** Numer wersji danych usługi: rośnie, gdy program coś w niej zapisał. */
export const serviceRev = $state<Record<string, number>>({})
export const refreshService = (id: string) => void (serviceRev[id] = (serviceRev[id] ?? 0) + 1)

export function serviceOf(id: string): WmsService | undefined {
  const own = ui.services.find((s) => s.id === id)
  if (own) return own
  const s = OVERLAYS.find((s) => s.id === id) ?? BASEMAPS.find((s) => s.id === id)
  const label = s && ui.layers.find((l) => l.id === id)?.name
  return label ? { ...s, label } : s
}

/** Zmienia nazwę usługi na liście; pusta przywraca nazwę z katalogu. */
export function renameService(id: string, value: string) {
  const name = value.trim()
  const own = ui.services.find((s) => s.id === id)
  const entry = ui.layers.find((l) => l.id === id)
  if (own) own.label = name || own.label
  else if (entry && name) entry.name = name
  else if (entry) delete entry.name
}

/** Data obrazu usługi z wymiarem czasu: wybrana, domyślna serwera albo najnowsza. */
export const timeOf = (s: WmsService, times: Record<string, string> = ui.times): string | undefined =>
  s.time ? (times[s.id] ?? s.timeDefault ?? timeSteps(s.time).at(-1)) : undefined
/** Usługa z wybraną datą. */
export const timedService = (s: WmsService, times?: Record<string, string>): WmsService => (s.time ? { ...s, at: timeOf(s, times ? { ...ui.times, ...times } : undefined) } : s)

/** Usługi, które mogą być podkładem: katalog podkładów i dodane usługi obrazowe. */
export const basemapChoices = () => [...BASEMAPS, ...ui.services.filter((s) => isRaster(s.kind ?? 'wms'))]

export const whyUnavailable = (s: WmsService) => unavailable(s, project.crs)

export const isOverlay = (id: string) => ui.layers.some((l) => l.id === id)

/** Włącza nakładkę (nad innymi usługami) albo pokazuje już dodaną. */
export function addOverlay(id: string) {
  const have = ui.layers.find((l) => l.id === id)
  if (have) {
    have.visible = true
    return
  }
  ui.layers.push({ id, visible: true, opacity: serviceOf(id)?.opacity ?? 1 })
}

export function removeOverlay(id: string) {
  ui.layers = ui.layers.filter((l) => l.id !== id)
  delete layerStatus[id]
}

/** Nakładka widoczna na mapie: włączona razem ze wszystkimi grupami nad nią. */
export const overlayOn = (l: OverlayEntry) => l.visible && groupOn(`s:${l.id}`)

/** Warstwy z poprzedniej sesji są już na listach: można usuwać z drzewa odnośniki do nieistniejących. */
export const restored = $state({ done: false })

/** Uzgadnia drzewo z warstwami i układa listy warstw w jego kolejności (efekt w `App.svelte`). */
export function arrangeLayers() {
  syncTree(
    [
      ...rasters.layers.map((l) => `r:${l.id}`),
      ...ui.layers.filter((l) => serviceOf(l.id)).map((l) => `s:${l.id}`),
      ...gml.layers.map((l) => `g:${l.id}`),
      POINTS,
    ],
    restored.done,
  )
  const files = byTree(gml.layers, (l) => `g:${l.id}`)
  if (files !== gml.layers) gml.layers = files
  const services = byTree(ui.layers, (l) => `s:${l.id}`)
  if (services !== ui.layers) ui.layers = services
  const grids = byTree(rasters.layers, (l) => `r:${l.id}`)
  if (grids !== rasters.layers) {
    rasters.layers = grids
    persistRaster()
  }
}

/** Stos warstw dla mapy, od spodu. */
export function mapStack(view?: LayerState): StackItem[] {
  const files = new Map(gml.layers.map((l) => [`g:${l.id}`, l]))
  return [...treeOrder()].reverse().map((ref) => {
    const l = files.get(ref)
    const on = view ? onIn(view, ref, groupsOf(ref) ?? []) : l?.on
    return { ref, on: l ? !!on && !l.released : true, opacity: view?.opacity[ref] ?? l?.opacity ?? 1 }
  })
}

export const fileNameOf = (path: string) => path.split(/[\\/]/).pop() ?? path

const newId = () => `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`

/** Zapisuje usługę dodaną po adresie i włącza ją jako nakładkę albo podkład. */
export function addService(s: Omit<WmsService, 'id' | 'user'>, as: 'overlay' | 'basemap'): WmsService {
  const service: WmsService = { ...s, id: newId(), user: true }
  ui.services.push(service)
  if (as === 'basemap') ui.basemap = service.id
  else addOverlay(service.id)
  return service
}

/** Zbiera nakładki w nowej grupie na wierzchu usług; `ids` od spodniej. */
export function groupServices(ids: string[], name: string) {
  arrangeLayers()
  const ref = addGroup(`s:${ids.at(-1)}`)
  const group = findNode(ref)
  if (group) group.name = name
  for (const id of ids.slice(0, -1).reverse()) {
    const last = findNode(ref)?.items?.at(-1)
    if (last) dropNode(`s:${id}`, last.ref, 'after')
  }
}

/** Zamienia nakładkę WMS z kilku warstw na osobne nakładki w grupie; style i widoczność zostają. */
export function splitService(entry: OverlayEntry, s: WmsService) {
  const names = partNames(s)
  if (names.length < 2) return
  const p = $state.snapshot(entry.parts) ?? {}
  const at = $state.snapshot(ui.times[s.id])
  const ids = names.map((n) => {
    const { id: _, user: __, titles, noInfo, ...rest } = $state.snapshot(s) as WmsService
    const one = addService({ ...rest, layers: n, label: titles?.[n] ?? n, ...(noInfo ? { noInfo } : {}) }, 'overlay')
    const l = ui.layers.find((x) => x.id === one.id)!
    l.visible = !p.off?.includes(n)
    l.opacity = entry.opacity
    if (entry.info) l.info = entry.info
    if (entry.noInfo || p.mute?.includes(n)) l.noInfo = true
    if (p.styles?.[n] || p.own?.[n]) l.parts = { ...(p.styles?.[n] ? { styles: { [n]: p.styles[n] } } : {}), ...(p.own?.[n] ? { own: { [n]: p.own[n] } } : {}) }
    if (at) ui.times[one.id] = at
    return one.id
  })
  groupServices(ids, s.label)
  if (s.user && ui.basemap !== s.id) removeService(s.id)
  else removeOverlay(entry.id)
}

/** Usuwa dodaną usługę z urządzenia (i z mapy). */
export function removeService(id: string) {
  ui.services = ui.services.filter((s) => s.id !== id)
  removeOverlay(id)
  if (ui.basemap === id) ui.basemap = DEFAULT_BASEMAP
}

/** Kolory kolejnych warstw wektorowych: dobrze widoczne na ortofotomapie i na mapie. */
const COLORS = ['#e11d48', '#2563eb', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777']
export const nextColor = () => COLORS[ui.services.filter((s) => !isRaster(s.kind ?? 'wms')).length % COLORS.length]

/** Tekst stanu warstwy do panelu; pusty, gdy wszystko w porządku. */
export function statusText(id: string): { text: string; tone: 'muted' | 'error' } | null {
  const s = serviceOf(id)
  if (s) {
    const why = whyUnavailable(s)
    if (why) return { text: why, tone: 'error' }
  }
  const st = layerStatus[id]
  if (!st) return null
  if (st.state === 'loading') {
    const n = (st.count ?? 0).toLocaleString(LOCALE)
    return { text: st.matched ? T('wczytywanie… {0} z {1}', n, st.matched.toLocaleString(LOCALE)) : st.count ? T('wczytywanie… {0}', n) : T('wczytywanie…'), tone: 'muted' }
  }
  if (st.state === 'error') return { text: st.text ?? T('błąd wczytywania'), tone: 'error' }
  if (st.state === 'zoom' || st.state === 'limit') return { text: st.text ?? '', tone: 'muted' }
  if (st.count !== undefined) {
    const less = st.matched !== undefined && st.matched > st.count
    const n = less ? T('{0} z {1}', st.count.toLocaleString(LOCALE), countText(st.matched!)) : countText(st.count)
    const more = !st.whole && (st.loaded ?? 0) > st.count ? ` · ${T('wczytane: {0}', st.loaded!.toLocaleString(LOCALE))}` : ''
    return { text: (st.whole ? T('Cała usługa: {0}', n) : T('{0} w widoku', n)) + more + (st.gpu ? ' · GPU' : ''), tone: 'muted' }
  }
  return null
}
