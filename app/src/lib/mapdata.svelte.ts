// Warstwy programu w postaci dla mapy: wspólne dla mapy na ekranie (`mapsync`) i mapy na wydruku.
import { epsgOf } from './crs'
import type { GmlLayer } from './gml.svelte'
import type { Decoded } from './gmlbuf'
import type { GmlLayerData } from './gmlmap'
import { grids } from './grid-engine'
import { overlayOn, serviceOf } from './layers.svelte'
import type { OverlaySpec, RasterSpec } from './mapapi'
import { ui } from './project.svelte'
import { rasters } from './raster.svelte'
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
  }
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
    tile: (crs: string, bbox: number[], size: number) => grids.tile(l.doc, epsgOf(crs), bbox, size, size, l.style),
  }))
