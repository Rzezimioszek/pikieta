// Stan edycji geometrii GML na mapie: edytowany obiekt (wierzchołki) albo rysowanie nowego obiektu
// na wzór zaznaczonego (ta sama klasa i atrybuty).
import { T } from './i18n'
import { copyFeature, featureGeometry, featureKey, featureOp, findLayer, gmlHooks, gmlSelection, setFeatureGeometry, type GmlLayer } from './gml.svelte'
import { record } from './history.svelte'
import { notify } from './project.svelte'

export const editing = $state<{
  layer: string | null
  feature: number
  /** Geometria na początku edycji (GeoJSON w układzie projektu). */
  start: string
  /** Rysowanie nowego obiektu na wzór `feature`. */
  draw: 'Point' | 'LineString' | 'Polygon' | null
}>({ layer: null, feature: -1, start: '', draw: null })

export function stopEditing() {
  Object.assign(editing, { layer: null, feature: -1, start: '', draw: null })
}

export async function startGeometryEdit(layer: GmlLayer, i: number) {
  try {
    const start = await featureGeometry(layer, i)
    Object.assign(editing, { layer: layer.id, feature: i, start, draw: null })
  } catch (e) {
    notify(T('Tej geometrii nie można edytować: {0}', e instanceof Error ? e.message : String(e)), 'error')
  }
}

/** Rodzaj rysowania dla geometrii obiektu (z indeksu): punkt, linia, wielobok. */
export function drawKindOf(layer: GmlLayer, i: number): 'Point' | 'LineString' | 'Polygon' {
  const g = layer.index?.geom[i] ?? 3
  return g === 1 ? 'Point' : g === 2 ? 'LineString' : 'Polygon'
}

export function startDrawing(layer: GmlLayer, template: number) {
  Object.assign(editing, { layer: layer.id, feature: template, start: '', draw: drawKindOf(layer, template) })
}

/** Zmiana geometrii z mapy. */
export function geometryChanged(geojson: string) {
  const layer = editing.layer ? findLayer(editing.layer) : undefined
  if (layer) setFeatureGeometry(layer, editing.feature, geojson)
}

/** Narysowana geometria: kopia obiektu wzorcowego z nową geometrią (jeden krok cofania). */
export async function drawn(geojson: string) {
  const layer = editing.layer ? findLayer(editing.layer) : undefined
  if (!layer) return
  const template = editing.feature
  stopEditing()
  const n = await copyFeature(layer, template, false)
  if (n === null) return
  if (!(await setFeatureGeometry(layer, n, geojson, false))) return
  const id = layer.id
  const op = async (o: 'delete' | 'restore') => {
    const l = findLayer(id)
    if (!l || l.status !== 'ready' || l.released) throw new Error(T('Warstwa nie jest wczytana; tej zmiany nie da się cofnąć.'))
    if ((await featureOp(l, n, o)) === null) throw new Error(T('Nie udało się cofnąć zmiany obiektu.'))
  }
  record({ layer: id, label: T('nowy obiekt ({0})', layer.name), size: geojson.length + 128, undo: () => op('delete'), redo: () => op('restore') })
  gmlSelection.clear()
  gmlSelection.add(featureKey(layer.id, n))
  notify(T('Dodano obiekt {0} na wzór zaznaczonego (atrybuty skopiowane, popraw je w tabeli).', layer.classOf(n)))
}

// Cofnięcie albo ponowienie zmiany edytowanego obiektu: geometria na mapie od nowa.
gmlHooks.geometry = (layer, i, geojson) => {
  if (editing.layer === layer && editing.feature === i && !editing.draw) editing.start = geojson
}
