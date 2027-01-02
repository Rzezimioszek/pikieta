// Warstwy programu w postaci dla mapy: wspólne dla mapy na ekranie (`mapsync`) i mapy na wydruku.
import { gml2021, signing, signReach } from './gml2021/module.svelte'
import { engine } from './gml-engine'
import { gpu } from './gpu.svelte'
import { epsgOf } from './crs'
import type { GmlLayer } from './gml.svelte'
import type { Decoded } from './gmlbuf'
import type { GmlLayerData } from './gmlmap'
import { grids } from './grid-engine'
import { overlayOn, serviceOf, serviceRev, timedService } from './layers.svelte'
import type { OverlaySpec, RasterSpec } from './mapapi'
import { ui } from './project.svelte'
import { rasters, type RasterLayer } from './raster.svelte'
import type { WmsService } from './services'
import type { LookReply } from './gml-engine'
import { styler, type LayerStyle } from './style'
import { groupsOf } from './tree.svelte'
import { onIn, type LayerState } from './views'

/** Czy warstwa jest widoczna w kompozycji. */
export const shown = (view: LayerState, ref: string) => onIn(view, ref, groupsOf(ref) ?? [])

/** Inne style niż na ekranie i przydział policzony dla nich (kompozycja na wydruku). */
export interface OtherLook {
  styles: Record<string, LayerStyle>
  look: LookReply | null
}

/** Styl użytkownika: przydział z silnika (cała warstwa albo ostatni wycinek) i zamiana na styl renderera. */
function lookOf(l: GmlLayer, d: Decoded, o: OtherLook): GmlLayerData['look'] {
  const { styles, look } = o
  const made = new Map(Object.entries(styles).map(([c, s]) => [c, styler(s)]))
  if (!made.size) return undefined
  const from = d.info
  return {
    styler: (c) => made.get(c),
    style: (from ? from.style : look?.style) ?? [],
    labelled: new Set(Object.keys(styles).filter((c) => styles[c].label.on && styles[c].label.expr.trim())),
    labels: new Map((from ? from.labels : look?.labels) ?? []),
    vars: new Map((from ? from.vars : look?.vars) ?? []),
    moved: movedLabels(l, d, styles),
    charts: new Map(Object.entries(styles).flatMap(([c, s]) => (s.chart?.on && s.chart.parts.length ? [[c, s.chart] as const] : []))),
  }
}

/** Przesunięcia etykiet według miejsca obiektu w buforze. */
function movedLabels(l: GmlLayer, d: Decoded, styles: Record<string, LayerStyle>): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>()
  const [ids, x] = [d.info?.id ?? l.index!.id, l.index!]
  for (const [c, s] of Object.entries(styles)) {
    const moved = s.label.moved
    if (!moved || !Object.keys(moved).length) continue
    for (let i = 0; i < d.count; i++) {
      const at = moved[ids[i]]
      if (at && x.classes[(d.info ?? x).cls[i]] === c) out.set(i, at)
    }
  }
  return out
}

/** Pełne znaki umowne warstwy GML; potrzebują modułu danych, więc warstwa wczytana bez niego ma uproszczone. */
export const signsOf = (l: GmlLayer, print = false): GmlLayerData['signs'] => {
  const reach = print && gml2021.on && signing.on ? 7500 : signReach()
  return reach && l.isGml && (engine.native || l.full) ? { layer: l, reach, sheet: print ? 0 : signing.sheet, exact: print } : undefined
}

/** Opis warstwy dla mapy: dla dużej warstwy z wycinka (ostatniego albo `part`), dla pozostałych z indeksu. */
export function layerData(l: GmlLayer, part?: Decoded, other?: OtherLook, print = false): GmlLayerData {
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
    signs: signsOf(l, print),
    look: lookOf(l, decoded, other ?? l),
  }
}

/** Usługi na mapie, od spodu, z warunkami. */
export const overlaySpecs = (view?: LayerState): OverlaySpec[] =>
  ui.layers.flatMap((l) => {
    // Zmiana zgody na kartę graficzną buduje warstwy od nowa.
    void gpu.allowed
    const service = serviceOf(l.id)
    const where = $state.snapshot(l.where)
    const parts = $state.snapshot(l.parts)
    return service ? [{ service: { ...timedService($state.snapshot(service) as WmsService, view?.times), ...(where?.length ? { where } : {}), ...(parts ? { parts } : {}), ...(l.noInfo ? { noInfo: true } : {}), ...(serviceRev[l.id] ? { rev: serviceRev[l.id] } : {}) }, visible: view ? shown(view, `s:${l.id}`) : overlayOn(l), opacity: view?.opacity[`s:${l.id}`] ?? l.opacity, whole: $state.snapshot(l.whole) }] : []
  })

export const rasterSpecs = (view?: LayerState): RasterSpec[] =>
  rasters.layers.map((l) => ({
    id: l.id,
    extent: l.extent,
    crs: l.crs,
    rev: l.rev,
    visible: view ? shown(view, `r:${l.id}`) : l.on,
    opacity: view?.opacity[`r:${l.id}`] ?? l.opacity,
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
