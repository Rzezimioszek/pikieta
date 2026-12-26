// Karty wstążki zależne od tego, co jest otwarte: pojawiają się pod stałymi, gdy są potrzebne, i znikają razem
// z tym, czego dotyczą. Otwartej karty się nie zapamiętuje: po jej zniknięciu wraca ostatnia stała.
import { findLayer, type GmlLayer } from './gml.svelte'
import { editing } from './geomedit.svelte'
import { docKey, env, isWide, layerDoc, project, ui } from './project.svelte'
import { view3d } from './view3d.svelte'

export type ContextTab = 'edit' | 'notes' | 'scene' | 'tool'
export const context = $state<{ open: ContextTab | null }>({ open: null })

/** Warstwa, której dotyczy karta „Edycja”: edytowana, a bez edycji otwarta w panelu. Telefon ma własny pasek. */
export function editable(): GmlLayer | undefined {
  if (env.phone) return undefined
  const doc = layerDoc()
  const l = editing.layer ? findLayer(editing.layer) : doc?.kind === 'gml' ? findLayer(doc.id) : undefined
  return l && l.status === 'ready' && !l.released ? l : undefined
}
/** Otwarte narzędzie albo obliczenie jest w panelu bocznym; poszerzone ma okno nad mapą, a telefon własny panel. */
export const docked = () => !env.phone && !!ui.active && !isWide(docKey(ui.active))
/** Czy otwarte narzędzie naprawdę widać. */
export const toolShown = () => !!ui.active && (!docked() || (contextTab() === 'tool' && !ui.ribbonCollapsed))
/** Karty zależne do pokazania. „Adnotacje”: otwarte z karty „Mapa” albo gdy projekt już jakieś ma. */
export function contextTabs(): ContextTab[] {
  const out: ContextTab[] = []
  if (docked()) out.push('tool')
  if (editable()) out.push('edit')
  if (!env.phone && view3d.open) out.push('scene')
  if (!env.phone && !view3d.open && (context.open === 'notes' || project.notes.length)) out.push('notes')
  return out
}
/** Otwarta karta zależna, o ile nadal ma czego dotyczyć. */
export const contextTab = (): ContextTab | null => (context.open && contextTabs().includes(context.open) ? context.open : null)

export function openContext(tab: ContextTab) {
  context.open = tab
  ui.ribbonCollapsed = false
}
