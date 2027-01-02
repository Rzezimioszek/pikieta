// Stan edycji geometrii GML na mapie: edytowany obiekt (wierzchołki) albo rysowanie nowego obiektu
// na wzór zaznaczonego (ta sama klasa i atrybuty).
import { T } from './i18n'
import { heightsAt } from './raster.svelte'
import type { CadShape } from './maptools'
import { addFeature, copyFeature, deleteFeatures, editGeometry, featureGeometry, featureKey, featureOp, findLayer, geomKind, gmlHooks, gmlSelection, setFeatureGeometry, setGmlProperty, type DrawKind, type GmlLayer } from './gml.svelte'
import { initialOf } from './forms'
import { grouped, record } from './history.svelte'
import { notify, project } from './project.svelte'
import { epsgOf } from './crs'
import { gml2021 } from './gml2021/module.svelte'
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
  /** Rysowana linia dzieli obiekt `feature`. */
  split: boolean
}>({ layer: null, feature: -1, start: '', draw: null, cls: '', split: false })

/** Zmiana istniejących linii i wieloboków wskazaniem na mapie. */
export type CadOp = 'offset' | 'trim' | 'extend' | 'fillet' | 'chamfer' | 'close' | 'array'
/**
 * Narzędzia CAD paska rysowania: rysowany kształt albo (`op`) zmiana obiektów warstwy. `distance` 0: odsunięcie
 * przechodzi przez kliknięte miejsce. `first`: pierwsza wskazana linia zaokrąglenia.
 */
export const cad = $state<{ shape: CadShape; op: CadOp | null; distance: number; radius: number; base: DrawKind | null; first: { feature: number; at: number[] } | null; busy: boolean; step: number; beside: boolean; turn: boolean }>({
  shape: 'polyline',
  op: null,
  distance: 0,
  radius: 1,
  /** Rodzaj geometrii, od którego zaczęło się rysowanie. */
  base: null,
  first: null,
  busy: false,
  /** Szyk wzdłuż linii: odstęp, kopie obok linii jak pierwowzór, obrót zgodnie z linią. */
  step: 5,
  beside: false,
  turn: true,
})
/** Rodzaj geometrii, który daje kształt. */
export const shapeKind = (s: CadShape): DrawKind => (['polygon', 'rectangle', 'disc'].includes(s) ? 'Polygon' : 'LineString')

/** Wybiera rysowany kształt (kończy zmienianie obiektów). */
export function pickShape(s: CadShape) {
  Object.assign(cad, { shape: s, op: null, first: null })
  editing.draw = shapeKind(s)
}
/** Wybiera zmianę obiektów; drugi raz ta sama wraca do rysowania. */
export function pickOp(op: CadOp) {
  Object.assign(cad, { op: cad.op === op ? null : op, first: null })
}
/** Zmiana obiektów warstwy z karty „Obiekt”: pasek rysowania z wybranym narzędziem. */
export function startOp(layer: GmlLayer, i: number, op: CadOp) {
  startNew(layer, layer.classOf(i), drawKindOf(layer, i))
  Object.assign(cad, { op, first: null })
}

/** Czy warstwa przyjmie w jednym pliku linie i wieloboki: Shapefile ma jeden rodzaj geometrii. */
export function takesMixed(layer: GmlLayer): boolean {
  const format = layer.origin.made?.format ?? ('path' in layer.origin ? layer.origin.path : (layer.origin.file ?? layer.name)).split('.').pop()?.toLowerCase()
  return !layer.isGml && format !== 'shp' && format !== 'zip'
}

/** Narzędzie paska edycji i przyciąganie. */
export const editTools = $state<{ mode: 'vertex' | 'delete' | 'move'; snap: boolean }>({ mode: 'vertex', snap: true })

/** Pasek wartości następnego wierzchołka: sposób podawania, kąt od poprzedniego punktu zamiast azymutu, stały krok kierunku [g]. */
export const precise = $state<{ mode: 'polar' | 'xy' | 'delta'; relative: boolean; step: number }>({ mode: 'polar', relative: false, step: 0 })

/** Wysokości wierzchołków rysowanych na mapie 2D: z rastra wysokościowego albo stała. */
export const drawHeight = $state<{ from: 'raster' | 'value'; value: number }>({ from: 'raster', value: 0 })

export function stopEditing() {
  editTools.mode = 'vertex'
  Object.assign(editing, { layer: null, feature: -1, start: '', draw: null, cls: '', split: false })
  Object.assign(cad, { op: null, first: null })
}

export async function startGeometryEdit(layer: GmlLayer, i: number) {
  try {
    const start = await featureGeometry(layer, i)
    Object.assign(editing, { layer: layer.id, feature: i, start, draw: null, cls: '', split: false })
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
  Object.assign(editing, { layer: layer.id, feature: template, start: '', draw: drawKindOf(layer, template), cls: '', split: false })
  cad.base = editing.draw
}
/** Rysowanie linii, która podzieli obiekt (moduł GML 2021). */
export function startSplit(layer: GmlLayer, i: number) {
  cad.op = null
  cad.shape = 'polyline'
  Object.assign(editing, { layer: layer.id, feature: i, start: '', draw: 'LineString', cls: '', split: true })
  cad.base = 'LineString'
}

/** Rodzaj obiektów warstwy: z opisu nowej warstwy albo z jej pierwszych obiektów. */
export function layerKind(layer: GmlLayer, cls: string): DrawKind {
  return layer.origin.made?.geometry ?? ((['Polygon', 'Point', 'LineString', 'Polygon'] as const)[geomKind(layer, cls)] ?? 'Polygon')
}
/** Czy nowe obiekty warstwy mają mieć wysokości. */
export const wantsZ = (layer: GmlLayer) => layer.origin.made?.z ?? (!!layer.index?.z && !layer.isGml)

/** Rysowanie nowego obiektu z pustymi atrybutami. */
export function startNew(layer: GmlLayer, cls: string, draw = layerKind(layer, cls)) {
  Object.assign(editing, { layer: layer.id, feature: -1, start: '', draw, cls, split: false })
  cad.base = draw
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
export async function addDrawn(layer: GmlLayer, cls: string, geojson: string, fields: [string, string][] = []): Promise<number | null> {
  drawnKey.at = Date.now()
  let text = geojson
  if (!wantsZ(layer)) text = flatten(geojson)
  else {
    const r = await lift(geojson)
    text = r.text
    if (r.missing) notify(T('Wierzchołki poza rastrem wysokościowym ({0}): obiekt nie ma wysokości.', r.missing), 'error')
  }
  const own = new Set(fields.map(([k]) => k))
  const first: [string, string][] = [...Object.entries(layer.forms[cls] ?? {}).filter(([k, r]) => r.initial && !own.has(k)).map(([k, r]): [string, string] => [k, initialOf(r)]), ...fields]
  const add = async () => {
    const n = await addFeature(layer, cls, text)
    if (n !== null) for (const [k, v] of first) await setGmlProperty(layer, n, k, v)
    return n
  }
  // Nowy obiekt z wartościami początkowymi to jeden krok cofania.
  const n = first.length ? await grouped(T('nowy obiekt ({0})', layer.name), add) : await add()
  if (n === null) return null
  if (first.length) layer.attrRev++
  gmlSelection.clear()
  drawnKey.key = featureKey(layer.id, n)
  gmlSelection.add(drawnKey.key)
  if (layer.isGml) await (await import('./gml2021/relations.svelte')).hostHeights(layer, [n])
  return n
}

/** Zmiana geometrii z mapy. */
export function geometryChanged(geojson: string) {
  const layer = editing.layer ? findLayer(editing.layer) : undefined
  if (layer) void editGeometry(layer, editing.feature, geojson)
}

/** Narysowana geometria: kopia obiektu wzorcowego z nową geometrią (jeden krok cofania). `fields`: wartości pól, np. wysokość bryły. */
export async function drawn(geojson: string, fields: [string, string][] = []) {
  const layer = editing.layer ? findLayer(editing.layer) : undefined
  if (!layer) return
  const [template, cls] = [editing.feature, editing.cls]
  if (editing.split) {
    drawnKey.at = Date.now()
    stopEditing()
    return void (await (await import('./gml2021/relations.svelte')).splitObject(layer, template, flatten(geojson)))
  }
  if (cls) {
    // Rysowanie trwa dalej: kolejne obiekty bez klikania przycisku, Esc kończy.
    if ((await addDrawn(layer, cls, geojson, fields)) === null) stopEditing()
    else if (editing.layer === layer.id && editing.draw) {
      const kind = editing.draw
      editing.draw = null
      queueMicrotask(() => editing.layer === layer.id && (editing.draw = kind))
    }
    return
  }
  stopEditing()
  // Obiekt standardu z 2021 r. dostaje własny identyfikator, a nie powielony.
  if (layer.isGml && gml2021.on && (layer.full || engine.native)) {
    try {
      const n = await (await import('./gml2021/relations.svelte')).addAlike(layer, template, flatten(geojson))
      if (n !== null) {
        drawnKey.key = featureKey(layer.id, n)
        drawnKey.at = Date.now()
        return notify(T('Dodano obiekt {0} na wzór zaznaczonego (atrybuty skopiowane, popraw je w tabeli).', layer.classOf(n)))
      }
    } catch (e) {
      return notify(T('Nie udało się dodać obiektu: {0}', e instanceof Error ? e.message : String(e)), 'error')
    }
  }
  const n = await copyFeature(layer, template, false)
  if (n === null) return
  if (!(await setFeatureGeometry(layer, n, geojson, false))) return
  const id = layer.id
  const op = async (o: 'delete' | 'restore') => {
    const l = findLayer(id)
    if (!l || l.status !== 'ready' || l.released) throw new Error(T('Warstwa nie jest wczytana; tej zmiany nie da się cofnąć.'))
    if ((await featureOp(l, n, o)) === null) throw new Error(T('Nie udało się cofnąć zmiany obiektu.'))
  }
  await grouped(T('nowy obiekt ({0})', layer.name), async () => {
    record({ layer: id, label: T('nowy obiekt ({0})', layer.name), size: geojson.length + 128, undo: () => op('delete'), redo: () => op('restore') })
    for (const [k, v] of fields) await setGmlProperty(layer, n, k, v)
  })
  if (fields.length) layer.attrRev++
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

/** Obiekt dostaje pierwszą geometrię, a każda następna to jego kopia z tymi samymi atrybutami. Zwraca liczbę zapisanych. */
export async function replaceWith(layer: GmlLayer, i: number, parts: object[]): Promise<number> {
  if (!parts.length || !(await setFeatureGeometry(layer, i, JSON.stringify(parts[0])))) return 0
  let made = 1
  for (const p of parts.slice(1)) if ((await copyWith(layer, i, p)) !== null) made++
  return made
}
/** Kopia obiektu (atrybuty) z inną geometrią. */
export async function copyWith(layer: GmlLayer, i: number, geometry: object): Promise<number | null> {
  const n = await copyFeature(layer, i)
  return n !== null && (await setFeatureGeometry(layer, n, JSON.stringify(geometry))) ? n : null
}

/** Rozbija zaznaczone obiekty: polilinię na odcinki, wieloczęściowy na części (atrybuty zostają w każdej). */
export async function explodeFeatures(layer: GmlLayer, list: number[]) {
  const { explode } = await import('./cad')
  const epsg = epsgOf(project.crs)
  let made = 0
  await grouped(T('rozbicie ({0})', layer.name), async () => {
    for (const i of list) {
      const parts = explode(JSON.parse(await engine.geometry(layer.doc, i, epsg, true)))
      if (parts) made += await replaceWith(layer, i, parts)
    }
  })
  notify(made ? T('Rozbito na {0} obiektów (Ctrl+Z cofa).', made) : T('Zaznaczone obiekty nie mają czego rozbić: potrzebna polilinia z co najmniej trzema wierzchołkami albo obiekt wieloczęściowy.'), made ? 'info' : 'error')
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
  const ok = await grouped(T('połączenie ({0})', layer.name), async () => {
    if (!(await setFeatureGeometry(layer, first, JSON.stringify({ type: 'LineString', coordinates: line })))) return false
    await deleteFeatures(layer, rest, true)
    return true
  })
  if (!ok) return
  gmlSelection.clear()
  gmlSelection.add(featureKey(layer.id, first))
  notify(T('Połączono {0} linie w jedną.', list.length))
}
