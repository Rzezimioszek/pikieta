// Warstwy mapy w stałych pasmach (od wierzchu): punkty i szkic, warstwy GML, nakładki, podkład.
// Kolejność można zmieniać wewnątrz pasma. Usługi dodane po adresie są zapisywane na tym urządzeniu.
import { gml, persistLayer } from './gml.svelte'
import { SvelteSet } from 'svelte/reactivity'
import type { XY } from './core'
import type { ShapeKind } from './map'
import type { IdentifyItem } from './identify'
import type { LayerStatus } from './maplayers'
import { project, ui } from './project.svelte'
import { countText } from './vectorshared'
import { probe, unionBbox } from './ogc'
import { BASEMAPS, OVERLAYS, isRaster, unavailable, type WmsService, type ServiceKind } from './services'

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
export const catalog = $state<{ tab: 'catalog' | 'url' | null; prefill: { url: string; kind: ServiceKind } | null }>({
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

export const serviceOf = (id: string): WmsService | undefined =>
  ui.services.find((s) => s.id === id) ?? OVERLAYS.find((s) => s.id === id) ?? BASEMAPS.find((s) => s.id === id)

/** Usługi, które mogą być podkładem: katalog podkładów i dodane usługi obrazowe. */
export const basemapChoices = () => [...BASEMAPS, ...ui.services.filter((s) => isRaster(s.kind ?? 'wms'))]

export const whyUnavailable = (s: WmsService) => unavailable(s, project.crs)

export const isOverlay = (id: string) => ui.layers.some((l) => l.id === id)

/** Włącza nakładkę (na wierzchu pasma) albo pokazuje już dodaną. */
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

/** Przesuwa nakładkę: `+1` wyżej (bliżej wierzchu), `-1` niżej. */
export function moveOverlay(id: string, dir: 1 | -1) {
  const i = ui.layers.findIndex((l) => l.id === id)
  const j = i + dir
  if (i < 0 || j < 0 || j >= ui.layers.length) return
  const list = [...ui.layers]
  ;[list[i], list[j]] = [list[j], list[i]]
  ui.layers = list
}

/** Przesuwa warstwę GML: `+1` wyżej (rysowana później), `-1` niżej. */
export function moveGml(id: string, dir: 1 | -1) {
  const i = gml.layers.findIndex((l) => l.id === id)
  const j = i + dir
  if (i < 0 || j < 0 || j >= gml.layers.length) return
  const a = gml.layers[i]
  gml.layers[i] = gml.layers[j]
  gml.layers[j] = a
  for (const l of gml.layers) persistLayer(l)
}

const newId = () => `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`

/** Zapisuje usługę dodaną po adresie i włącza ją jako nakładkę albo podkład. */
export function addService(s: Omit<WmsService, 'id' | 'user'>, as: 'overlay' | 'basemap'): WmsService {
  const service: WmsService = { ...s, id: newId(), user: true }
  ui.services.push(service)
  if (as === 'basemap') ui.basemap = service.id
  else addOverlay(service.id)
  return service
}

/** Usuwa dodaną usługę z urządzenia (i z mapy). */
export function removeService(id: string) {
  ui.services = ui.services.filter((s) => s.id !== id)
  removeOverlay(id)
  if (ui.basemap === id) ui.basemap = 'orto'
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
    const of = st.matched ? ` z ${st.matched.toLocaleString('pl-PL')}` : ''
    return { text: st.count ? `wczytywanie… ${st.count.toLocaleString('pl-PL')}${of}` : 'wczytywanie…', tone: 'muted' }
  }
  if (st.state === 'error') return { text: st.text ?? 'błąd wczytywania', tone: 'error' }
  if (st.state === 'zoom' || st.state === 'limit') return { text: st.text ?? '', tone: 'muted' }
  if (st.count !== undefined) return { text: `${countText(st.count)} w widoku${st.gpu ? ' · GPU' : ''}`, tone: 'muted' }
  return null
}
