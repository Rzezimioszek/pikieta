// Ręczne ustawianie etykiet na mapie: przesunięcia są w stylu klasy obiektów, więc zapisują się razem z nim.
import { findLayer, persistLayer, setLayerStyle } from './gml.svelte'
import { record } from './history.svelte'
import { T } from './i18n'
import { newStyle } from './style'

export const labelMove = $state({ on: false })

function put(id: string, cls: string, feature: string, by: [number, number] | null, redraw: boolean) {
  const layer = findLayer(id)
  if (!layer) return
  const style = layer.styles[cls] ?? newStyle()
  const moved = { ...style.label.moved }
  if (by) moved[feature] = by
  else delete moved[feature]
  const next = { ...style, label: { ...style.label, moved: Object.keys(moved).length ? moved : undefined } }
  if (redraw) return void setLayerStyle(layer, cls, next)
  // Etykieta stoi już na miejscu: przeciągnęła ją mapa.
  layer.styles = { ...layer.styles, [cls]: next }
  persistLayer(layer)
}

/** Etykieta przeciągnięta na mapie; `null`: wróciła na miejsce automatyczne. */
export function labelMoved(key: string, by: [number, number] | null) {
  const at = key.lastIndexOf(':')
  const [id, i] = [key.slice(0, at), Number(key.slice(at + 1))]
  const layer = findLayer(id)
  const feature = layer?.index?.id[i]
  if (!layer || !feature) return
  const cls = layer.classOf(i)
  const before = layer.styles[cls]?.label.moved?.[feature] ?? null
  if (by) by = [Math.round(by[0] * 100) / 100, Math.round(by[1] * 100) / 100]
  put(id, cls, feature, by, false)
  record({ layer: id, label: T('położenie etykiety'), size: 128, undo: () => put(id, cls, feature, before, true), redo: () => put(id, cls, feature, by, true) })
}
