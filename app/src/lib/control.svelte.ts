// Kontrola pliku GML przed oddaniem: łuki, rzędne GESUT bez obiektu, pole powierzchni zabudowy.
// Liczy ją rdzeń (`pikieta-gml/src/control.rs`); tu są wyniki warstw i zmiany, każda jako krok cofania.
import { SvelteMap } from 'svelte/reactivity'
import { T } from './i18n'
import { engine, type GmlControl } from './gml-engine'
import { applyOps, type GmlLayer } from './gml.svelte'
import { notify } from './project.svelte'

/** Wyniki według warstwy; zostają po przejściu na inną kartę. */
export const controls = new SvelteMap<string, GmlControl>()

export async function runControl(layer: GmlLayer) {
  if (layer.released || layer.status !== 'ready') return notify(T('Warstwa nie jest wczytana do pamięci.'), 'error')
  try {
    controls.set(layer.id, await engine.control(layer.doc))
  } catch (e) {
    notify(T('Kontrola nie powiodła się: {0}', e instanceof Error ? e.message : String(e)), 'error')
  }
}

/** Zamienia łuki podanych obiektów na łamane o odchyłce najwyżej `tolerance` metrów. */
export async function straightenArcs(layer: GmlLayer, list: number[], tolerance: number) {
  const done = await applyOps(
    layer,
    list.map((f) => ({ f, op: 'straighten', tolerance })),
    T('łuki na łamane ({0})', layer.name),
  )
  if (done) notify(T('Zamieniono łuki na łamane w obiektach: {0} (Ctrl+Z cofa).', done))
}

/** Dopisuje obiektowi odwołanie do rzędnej. */
export async function linkHeight(layer: GmlLayer, height: number, object: number) {
  const done = await applyOps(layer, [{ f: height, op: 'link', to: object }], T('powiązanie rzędnej ({0})', layer.name))
  if (done) notify(T('Powiązano rzędną z obiektem {0} (Ctrl+Z cofa).', layer.index?.label[object] ?? ''))
}
