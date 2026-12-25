// Warstwy programu w postaci dla mapy: wspólne dla mapy na ekranie (`mapsync`) i mapy na wydruku.
import { epsgOf } from './crs'
import type { GmlLayer } from './gml.svelte'
import type { Decoded } from './gmlbuf'
import type { GmlLayerData } from './gmlmap'
import { grids } from './grid-engine'
import { overlayOn, serviceOf } from './layers.svelte'
import type { OverlaySpec, RasterSpec } from './mapapi'
import { ui } from './project.svelte'
import { rasters, type RasterLayer } from './raster.svelte'
import { styler } from './style'

/** Styl użytkownika: przydział z silnika (cała warstwa albo ostatni wycinek) i zamiana na styl renderera. */
function lookOf(l: GmlLayer, d: Decoded): GmlLayerData['look'] {
  const made = new Map(Object.entries(l.styles).map(([c, s]) => [c, styler(s)]))
  if (!made.size) return undefined
  const from = d.info
  return {
    styler: (c) => made.get(c),
    style: (from ? from.style : l.look?.style) ?? [],
    labelled: new Set(Object.keys(l.styles).filter((c) => l.styles[c].label.on && l.styles[c].label.expr.trim())),
    labels: new Map((from ? from.labels : l.look?.labels) ?? []),
    vars: new Map((from ? from.vars : l.look?.vars) ?? []),
    moved: movedLabels(l, d),
  }
}

/** Przesunięcia etykiet według miejsca obiektu w buforze. */
function movedLabels(l: GmlLayer, d: Decoded): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>()
  const [ids, x] = [d.info?.id ?? l.index!.id, l.index!]
  for (const [c, s] of Object.entries(l.styles)) {
    const moved = s.label.moved
    if (!moved || !Object.keys(moved).length) continue
    for (let i = 0; i < d.count; i++) {
      const at = moved[ids[i]]
      if (at && x.classes[(d.info ?? x).cls[i]] === c) out.set(i, at)
    }
  }
  return out
}

/** Opis warstwy dla mapy: dla dużej warstwy z wycinka (ostatniego albo `part`), dla pozostałych z indeksu. */
export function layerData(l: GmlLayer, part?: Decoded): GmlLayerData {
  const [decoded, x] = [part ?? l.decoded!, l.index!]
  const from = decoded.info ?? x
  return {
    decoded,
    classes: x.classes,
    cls: from.cls,
    labels: from.label,
    variant: from.variant,
    codes: from.codes,
    code: from.code,
    texts: l.texts,
    extent: l.extent,
    plain: !l.isGml,
    look: lookOf(l, decoded),
  }
}

/** Usługi na mapie, od spodu, z warunkami. */
export const overlaySpecs = (): OverlaySpec[] =>
  ui.layers.flatMap((l) => {
    const service = serviceOf(l.id)
    const where = $state.snapshot(l.where)
    return service ? [{ service: { ...$state.snapshot(service), ...(where?.length ? { where } : {}) }, visible: overlayOn(l), opacity: l.opacity }] : []
  })

export const rasterSpecs = (): RasterSpec[] =>
  rasters.layers.map((l) => ({
    id: l.id,
    extent: l.extent,
    crs: l.crs,
    rev: l.rev,
    visible: l.on,
    opacity: l.opacity,
    tile: rasterTile(l),
  }))

/** Kafel rastra z kolorami przezroczystymi i maskami warstwy (stan z chwili utworzenia opisu). */
function rasterTile(l: RasterLayer) {
  const [style, clear, masks] = [l.style, l.clear, l.masks]
  return async (crs: string, bbox: number[], size: number) => {
    const img = await grids.tile(l.doc, epsgOf(crs), bbox, size, size, style)
    if (!clear.length && !masks.length) return img
    const { finishTile } = await import('./rasterfx')
    return finishTile(img, bbox, crs, clear, masks)
  }
}
