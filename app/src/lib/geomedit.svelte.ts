// Stan edycji geometrii GML na mapie: edytowany obiekt (wierzchołki) albo rysowanie nowego obiektu
// na wzór zaznaczonego (ta sama klasa i atrybuty).
import { T } from './i18n'
import { heightsAt } from './raster.svelte'
import { addFeature, copyFeature, deleteFeatures, editGeometry, featureGeometry, featureKey, featureOp, findLayer, geomKind, gmlHooks, gmlSelection, setFeatureGeometry, type DrawKind, type GmlLayer } from './gml.svelte'
import { record } from './history.svelte'
import { notify, project } from './project.svelte'
import { epsgOf } from './crs'
import { engine } from './gml-engine'

/**
 * Obiekt zaznaczony, bo właśnie go narysowano: właściwości nie przełączają się na niego. `at`: chwila
 * zakończenia rysowania; kliknięcie, które je kończy, nie jest potem zwykłym kliknięciem mapy.
 */
export const drawnKey = { key: '', at: 0 }

export const editing = $state<{
  layer: string | null
  feature: number
  /** Geometria na początku edycji (GeoJSON w układzie projektu). */
  start: string
  /** Rysowanie nowego obiektu na wzór `feature`. */
  draw: DrawKind | null
  /** Klasa nowego obiektu; pusta: na wzór `feature`. */
  cls: string
}>({ layer: null, feature: -1, start: '', draw: null, cls: '' })

/** Kształt rysowany w warstwie liniowej albo wielobokowej (narzędzia CAD). */
export const cad = $state<{ shape: import('./maptools').CadShape }>({ shape: 'polyline' })

/** Narzędzie paska edycji i przyciąganie. */
export const editTools = $state<{ mode: 'vertex' | 'delete' | 'move'; snap: boolean }>({ mode: 'vertex', snap: true })

/** Wysokości wierzchołków rysowanych na mapie 2D: z rastra wysokościowego albo stała. */
export const drawHeight = $state<{ from: 'raster' | 'value'; value: number }>({ from: 'raster', value: 0 })

export function stopEditing() {
  editTools.mode = 'vertex'
  Object.assign(editing, { layer: null, feature: -1, start: '', draw: null, cls: '' })
}

export async function startGeometryEdit(layer: GmlLayer, i: number) {
  try {
    const start = await featureGeometry(layer, i)
    Object.assign(editing, { layer: layer.id, feature: i, start, draw: null, cls: '' })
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
  Object.assign(editing, { layer: layer.id, feature: template, start: '', draw: drawKindOf(layer, template), cls: '' })
}

/** Rodzaj obiektów warstwy: z opisu nowej warstwy albo z jej pierwszych obiektów. */
export function layerKind(layer: GmlLayer, cls: string): DrawKind {
  return layer.origin.made?.geometry ?? ((['Polygon', 'Point', 'LineString', 'Polygon'] as const)[geomKind(layer, cls)] ?? 'Polygon')
}
/** Czy nowe obiekty warstwy mają mieć wysokości. */
export const wantsZ = (layer: GmlLayer) => layer.origin.made?.z ?? !!layer.index?.z

/** Rysowanie nowego obiektu z pustymi atrybutami. */
export function startNew(layer: GmlLayer, cls: string, draw = layerKind(layer, cls)) {
  Object.assign(editing, { layer: layer.id, feature: -1, start: '', draw, cls })
}

type Xy = number[]
/** Dopisuje wysokości do wierzchołków GeoJSON-u; zwraca też, ilu wierzchołkom ich zabrakło. */
async function lift(geojson: string): Promise<{ text: string; missing: number }> {
  const g = JSON.parse(geojson) as { type: string; coordinates: unknown }
  const at: Xy[] = []
  const walk = (c: unknown) => {
    if (!Array.isArray(c)) return
    if (typeof c[0] === 'number') at.push(c as Xy)
    else c.forEach(walk)
  }
  walk(g.coordinates)
  const flat = at.filter((p) => p.length < 3)
  const h = drawHeight.from === 'raster' ? await heightsAt(flat.map((p) => ({ x: p[1], y: p[0] }))) : flat.map(() => ({ h: drawHeight.value }))
  let missing = 0
  flat.forEach((p, i) => {
    if (h[i]) p.push(Number(h[i]!.h.toFixed(3)))
    else missing++
  })
  // Obiekt ma wysokości we wszystkich wierzchołkach albo w żadnym.
  if (missing) flat.forEach((p) => (p.length = 2))
  return { text: JSON.stringify(g), missing }
}

/** GeoJSON bez wysokości: dla warstwy 2D rysowanej w widoku 3D. */
const flatten = (geojson: string) => {
  const cut = (c: unknown): unknown => (Array.isArray(c) ? (typeof c[0] === 'number' ? c.slice(0, 2) : c.map(cut)) : c)
  const g = JSON.parse(geojson) as { coordinates: unknown }
  return JSON.stringify({ ...g, coordinates: cut(g.coordinates) })
}

/** Nowy obiekt z narysowanej geometrii; zostaje zaznaczony. */
export async function addDrawn(layer: GmlLayer, cls: string, geojson: string): Promise<number | null> {
  drawnKey.at = Date.now()
  let text = geojson
  if (!wantsZ(layer)) text = flatten(geojson)
  else {
    const r = await lift(geojson)
    text = r.text
    if (r.missing) notify(T('Wierzchołki poza rastrem wysokościowym ({0}): obiekt nie ma wysokości.', r.missing), 'error')
  }
  const n = await addFeature(layer, cls, text)
  if (n === null) return null
  gmlSelection.clear()
  drawnKey.key = featureKey(layer.id, n)
  gmlSelection.add(drawnKey.key)
  return n
}

/** Zmiana geometrii z mapy. */
export function geometryChanged(geojson: string) {
  const layer = editing.layer ? findLayer(editing.layer) : undefined
  if (layer) void editGeometry(layer, editing.feature, geojson)
}

/** Narysowana geometria: kopia obiektu wzorcowego z nową geometrią (jeden krok cofania). */
export async function drawn(geojson: string) {
  const layer = editing.layer ? findLayer(editing.layer) : undefined
  if (!layer) return
  const [template, cls, kind] = [editing.feature, editing.cls, editing.draw!]
  if (cls) {
    // Rysowanie trwa dalej: kolejne obiekty bez klikania przycisku, Esc kończy.
    if ((await addDrawn(layer, cls, geojson)) === null) stopEditing()
    else if (editing.layer === layer.id && editing.draw) {
      editing.draw = null
      queueMicrotask(() => editing.layer === layer.id && (editing.draw = kind))
    }
    return
  }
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
  drawnKey.key = featureKey(layer.id, n)
  gmlSelection.add(drawnKey.key)
  notify(T('Dodano obiekt {0} na wzór zaznaczonego (atrybuty skopiowane, popraw je w tabeli).', layer.classOf(n)))
}

// Cofnięcie albo ponowienie zmiany edytowanego obiektu: geometria na mapie od nowa.
gmlHooks.geometry = (layer, i, geojson) => {
  if (editing.layer !== layer || editing.feature !== i || editing.draw) return
  // Ta sama geometria co na początku (nieudana zmiana): narzędzie i tak trzeba założyć od nowa.
  if (editing.start === geojson) editing.start = ''
  queueMicrotask(() => editing.layer === layer && editing.feature === i && (editing.start = geojson))
}

// --- Narzędzia CAD na zaznaczonych obiektach ---

/** Rozbija zaznaczone obiekty: polilinię na odcinki, wieloczęściowy na części (atrybuty zostają w każdej). */
export async function explodeFeatures(layer: GmlLayer, list: number[]) {
  const { explode } = await import('./cad')
  const epsg = epsgOf(project.crs)
  let made = 0
  for (const i of list) {
    const parts = explode(JSON.parse(await engine.geometry(layer.doc, i, epsg, true)))
    if (!parts) continue
    if (!(await setFeatureGeometry(layer, i, JSON.stringify(parts[0])))) continue
    for (const p of parts.slice(1)) {
      const n = await copyFeature(layer, i)
      if (n !== null && (await setFeatureGeometry(layer, n, JSON.stringify(p)))) made++
    }
    made++
  }
  notify(made ? T('Rozbito na {0} obiektów (każdy krok cofasz Ctrl+Z).', made) : T('Zaznaczone obiekty nie mają czego rozbić: potrzebna polilinia z co najmniej trzema wierzchołkami albo obiekt wieloczęściowy.'), made ? 'info' : 'error')
}

/** Łączy zaznaczone linie stykające się końcami w jedną (pierwsza zostaje z atrybutami, pozostałe znikają). */
export async function joinFeatures(layer: GmlLayer, list: number[]) {
  const { join } = await import('./cad')
  const epsg = epsgOf(project.crs)
  const lines: number[][][] = []
  for (const i of list) {
    const g = JSON.parse(await engine.geometry(layer.doc, i, epsg, true)) as { type: string; coordinates: number[][] }
    if (g.type !== 'LineString') return notify(T('Połączyć można tylko linie (bez wieloczęściowych).'), 'error')
    lines.push(g.coordinates)
  }
  const line = join(lines)
  if (!line) return notify(T('Zaznaczone linie nie tworzą ciągu: końce muszą się stykać (do 1 mm).'), 'error')
  const [first, ...rest] = list
  if (!(await setFeatureGeometry(layer, first, JSON.stringify({ type: 'LineString', coordinates: line })))) return
  await deleteFeatures(layer, rest)
  gmlSelection.clear()
  gmlSelection.add(featureKey(layer.id, first))
  notify(T('Połączono {0} linie w jedną.', list.length))
}
