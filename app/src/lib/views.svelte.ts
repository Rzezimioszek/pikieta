// Zapisywanie i przywracanie widoków: odczyt bieżącego stanu mapy i ustawianie go z kompozycji.
import { gml, persistLayer, setLayerStyles } from './gml.svelte'
import { record } from './history.svelte'
import { T } from './i18n'
import { addOverlay, basemapChoices, serviceOf, timeOf } from './layers.svelte'
import { flushProjectSave, project, ui } from './project.svelte'
import { persistRaster, rasters } from './raster.svelte'
import type { TreeNode } from './tree.svelte'
import { currentView, showView } from './viewlink.svelte'
import type { LayerState, SavedView } from './views'

const walk = (nodes: TreeNode[], f: (n: TreeNode) => void) => nodes.forEach((n) => (f(n), n.items && walk(n.items, f)))

/** Bieżący stan warstw. */
export function layerState(): LayerState {
  const s: LayerState = { basemap: ui.basemap, on: { p: ui.pointsVisible }, opacity: {}, hidden: {}, styles: {} }
  walk(ui.tree, (n) => n.items && (s.on[n.ref] = n.visible !== false))
  for (const l of gml.layers) {
    s.on[`g:${l.id}`] = l.visible
    s.opacity[`g:${l.id}`] = l.opacity
    if (l.hidden.length) s.hidden[l.id] = [...l.hidden]
    if (Object.keys(l.styles).length) s.styles[l.id] = l.styles
  }
  for (const l of ui.layers) [s.on[`s:${l.id}`], s.opacity[`s:${l.id}`]] = [l.visible, l.opacity]
  for (const l of rasters.layers) [s.on[`r:${l.id}`], s.opacity[`r:${l.id}`]] = [l.visible, l.opacity]
  const timed = [ui.basemap, ...ui.layers.map((l) => l.id)].flatMap((id) => { const x = serviceOf(id); const at = x && timeOf(x); return at ? [[id, at]] : [] })
  if (timed.length) s.times = Object.fromEntries(timed)
  return JSON.parse(JSON.stringify(s)) as LayerState
}

/** Ustawia warstwy na mapie jak w kompozycji; warstwy dodane później zostają wyłączone. */
async function setLayers(s: LayerState) {
  if (s.times) ui.times = { ...ui.times, ...s.times }
  if (s.basemap === 'none' || basemapChoices().some((b) => b.id === s.basemap)) ui.basemap = s.basemap
  ui.pointsVisible = s.on.p !== false
  walk(ui.tree, (n) => n.items && (n.visible = s.on[n.ref] !== false))
  // Usługa z kompozycji usunięta z mapy wraca.
  for (const [ref, on] of Object.entries(s.on)) if (on && ref.startsWith('s:') && serviceOf(ref.slice(2)) && !ui.layers.some((l) => l.id === ref.slice(2))) addOverlay(ref.slice(2))
  for (const l of ui.layers) [l.visible, l.opacity] = [s.on[`s:${l.id}`] === true, s.opacity[`s:${l.id}`] ?? l.opacity]
  for (const l of rasters.layers) [l.visible, l.opacity] = [s.on[`r:${l.id}`] === true, s.opacity[`r:${l.id}`] ?? l.opacity]
  if (rasters.layers.length) persistRaster()
  for (const l of [...gml.layers]) {
    const ref = `g:${l.id}`
    l.visible = s.on[ref] === true
    l.opacity = s.opacity[ref] ?? l.opacity
    l.hidden = [...(s.hidden[l.id] ?? [])]
    // Warstwa spoza kompozycji zachowuje swój styl.
    const styles = ref in s.on ? (s.styles[l.id] ?? {}) : l.styles
    if (JSON.stringify(styles) !== JSON.stringify(l.styles)) await setLayerStyles(l, styles)
    else persistLayer(l)
  }
}

export async function applyView(v: SavedView) {
  if (v.layers) {
    // Odroczony krok projektu (np. zapisanie tego widoku) ma być w historii przed wybraniem widoku.
    flushProjectSave()
    const [before, after] = [layerState(), $state.snapshot(v.layers) as LayerState]
    await setLayers(after)
    record({ label: T('widok {0}', v.name), size: JSON.stringify(before).length * 2, undo: () => setLayers(before), redo: () => setLayers(after) })
  }
  if (v.place) showView($state.snapshot(v.place) as NonNullable<SavedView['place']>)
}

/** Bieżące miejsce i warstwy, w częściach, które widok ma zapamiętać. */
export function capture(place: boolean, layers: boolean): Pick<SavedView, 'place' | 'layers'> {
  const v = currentView()
  return {
    ...(place && v ? { place: { center: [v.center[0], v.center[1]], resolution: v.resolution, crs: v.crs } } : {}),
    ...(layers ? { layers: layerState() } : {}),
  }
}

/** Kompozycja warstw o tym identyfikatorze; `undefined`, gdy jej nie ma (wtedy obowiązuje stan z ekranu). */
export const stateOf = (id: string | undefined): LayerState | undefined => (id ? project.views.find((v) => v.id === id)?.layers : undefined)
export const compositions = () => project.views.filter((v) => v.layers)
