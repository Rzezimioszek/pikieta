// Karty wstążki zależne od tego, co jest otwarte: pojawiają się pod stałymi, gdy są potrzebne, i znikają razem
// z tym, czego dotyczą. Otwartej karty się nie zapamiętuje: po jej zniknięciu wraca ostatnia stała.
import { findLayer, type GmlLayer } from './gml.svelte'
import { editing } from './geomedit.svelte'
import { env, layerDoc, ui } from './project.svelte'
import { view3d } from './view3d.svelte'

export type ContextTab = 'edit'
export const context = $state<{ open: ContextTab | null }>({ open: null })

/** Warstwa, której dotyczy karta „Edycja”: edytowana, a bez edycji otwarta w panelu. Telefon i 3D mają własne paski. */
export function editable(): GmlLayer | undefined {
  if (env.phone || view3d.open) return undefined
  const doc = layerDoc()
  const l = editing.layer ? findLayer(editing.layer) : doc?.kind === 'gml' ? findLayer(doc.id) : undefined
  return l && l.status === 'ready' && !l.released ? l : undefined
}
/** Otwarta karta zależna, o ile nadal ma czego dotyczyć. */
export const contextTab = (): ContextTab | null => (context.open === 'edit' && editable() ? 'edit' : null)

export function openContext(tab: ContextTab) {
  context.open = tab
  ui.ribbonCollapsed = false
}
