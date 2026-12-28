// Przejścia między powiązanymi obiektami jednej warstwy, z drogą powrotną.
import { featureKey, gmlSelection, type GmlLayer } from './gml.svelte'
import { showGmlFeature } from './workspace.svelte'

interface Jump {
  layer: string
  from: number
  to: number
}
const MAX = 50
export const jumps = $state<{ trail: Jump[] }>({ trail: [] })

function show(layer: GmlLayer, n: number) {
  gmlSelection.clear()
  gmlSelection.add(featureKey(layer.id, n))
  // Osoby, udziały i jednostki rejestrowe nie mają miejsca na mapie.
  showGmlFeature(featureKey(layer.id, n), !!layer.index?.geom[n])
}

export function jumpTo(layer: GmlLayer, from: number, to: number) {
  jumps.trail = [...jumps.trail, { layer: layer.id, from, to }].slice(-MAX)
  show(layer, to)
}

/** Obiekt, z którego przyszło się do `n`; wybór innego obiektu przerywa drogę. */
export const cameFrom = (layer: GmlLayer, n: number) => {
  const last = jumps.trail.at(-1)
  return last?.layer === layer.id && last.to === n ? last.from : undefined
}

export function jumpBack(layer: GmlLayer) {
  const last = jumps.trail.at(-1)
  if (!last) return
  jumps.trail = jumps.trail.slice(0, -1)
  show(layer, last.from)
}
