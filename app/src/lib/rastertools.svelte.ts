// Narzędzia ustawień rastra na mapie: kolor przezroczysty wskazany na rastrze, maska narysowana albo
// z zaznaczonych wieloboków warstw.
import { T } from './i18n'
import { epsgOf } from './crs'
import { engine } from './gml-engine'
import { findLayer, gmlSelection } from './gml.svelte'
import { grids } from './grid-engine'
import { shapeTool } from './layers.svelte'
import type { PinPick } from './portals.svelte'
import { notify, project } from './project.svelte'
import { setRasterClear, setRasterMasks, type RasterLayer, type RasterMask } from './raster.svelte'

export const rasterTools = $state<{ pickColor: RasterLayer | null; drawMask: RasterLayer | null; hide: RasterMask['hide'] }>({
  pickColor: null,
  drawMask: null,
  hide: 'outside',
})

const hexOf = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`

/** Domyślna tolerancja koloru: zdjęcia JPEG mają szum kompresji. */
export const DEFAULT_TOL = 8

/** Chwila wskazania koloru: kliknięcie, które je kończy, nie jest zwykłym kliknięciem mapy. */
export const colorPicked = { at: 0 }

const newId = () => `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`

/** Kolor rastra w klikniętym miejscu (tak, jak go widać, przed kolorami przezroczystymi) trafia na listę. */
export async function onColorPick(pick: PinPick) {
  const layer = rasterTools.pickColor
  rasterTools.pickColor = null
  colorPicked.at = Date.now()
  if (!layer) return
  const r = Math.max(pick.resolution ?? 1, 1e-6) / 2
  const [e, n] = pick.p0
  try {
    const img = await grids.tile(layer.doc, epsgOf(pick.crs), [e - r, n - r, e + r, n + r], 1, 1, layer.style)
    if (!img || !img.data[3]) return notify(T('W tym miejscu raster {0} nic nie pokazuje.', layer.name), 'error')
    const color = hexOf(img.data[0], img.data[1], img.data[2])
    if (layer.clear.some((c) => c.color === color)) return notify(T('Kolor {0} jest już przezroczysty.', color))
    setRasterClear(layer, [...layer.clear, { color, tol: DEFAULT_TOL }])
    notify(T('Kolor {0} będzie przezroczysty.', color))
  } catch (err) {
    notify(err instanceof Error ? err.message : String(err), 'error')
  }
}

/** Rysowanie maski wielobokiem albo prostokątem. */
export function startMaskDrawing(layer: RasterLayer, kind: 'polygon' | 'box') {
  rasterTools.pickColor = null
  rasterTools.drawMask = layer
  shapeTool.kind = kind
}

/** Narysowany obszar jako nowa maska; `true`, gdy narzędzie rysowało maskę. */
export function maskDrawn(ring: number[][], crs: string): boolean {
  const layer = rasterTools.drawMask
  if (!layer) return false
  rasterTools.drawMask = null
  shapeTool.kind = null
  if (ring.length < 4) return true
  addMask(layer, T('Narysowany obszar {0}', layer.masks.length + 1), crs, [[ring]])
  return true
}

function addMask(layer: RasterLayer, name: string, crs: string, polygons: number[][][][]) {
  setRasterMasks(layer, [...layer.masks, { id: newId(), name, hide: rasterTools.hide, on: true, crs, polygons }])
  notify(T('{0}: dodano maskę „{1}”.', layer.name, name))
}

/** Wieloboki z GeoJSON (Polygon, MultiPolygon, kolekcja); pozostałe geometrie pomija. */
function polygonsOf(g: { type: string; coordinates?: unknown; geometries?: unknown[] }): number[][][][] {
  if (g.type === 'Polygon') return [(g.coordinates as number[][][]).map((r) => r.map((p) => [p[0], p[1]]))]
  if (g.type === 'MultiPolygon') return (g.coordinates as number[][][][]).map((rings) => rings.map((r) => r.map((p) => [p[0], p[1]])))
  if (g.type === 'GeometryCollection') return (g.geometries as (typeof g)[]).flatMap(polygonsOf)
  return []
}

/** Maska z wieloboków zaznaczonych na mapie (wszystkie warstwy). */
export async function maskFromSelection(layer: RasterLayer) {
  const epsg = epsgOf(project.crs)
  const polygons: number[][][][] = []
  const names = new Set<string>()
  for (const key of gmlSelection) {
    const at = key.lastIndexOf(':')
    const l = findLayer(key.slice(0, at))
    if (!l) continue
    try {
      const got = polygonsOf(JSON.parse(await engine.geometry(l.doc, Number(key.slice(at + 1)), epsg)))
      if (got.length) names.add(l.name)
      polygons.push(...got)
    } catch {
      // Obiekt usunięty po zaznaczeniu: pomijany.
    }
  }
  if (!polygons.length) return notify(T('Zaznacz na mapie wieloboki warstwy (narzędzie zaznaczania), z których ma powstać maska.'), 'error')
  addMask(layer, T('{0} ({1} wieloboków)', [...names].join(', '), polygons.length), project.crs, polygons)
}
