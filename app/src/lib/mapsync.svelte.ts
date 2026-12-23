// Stan programu → mapa: efekty, które przenoszą warstwy, punkty, zaznaczenia i narzędzia na `MapHandle`.
import { T } from './i18n'
import { untrack } from 'svelte'
import { eziudp } from './pl/eziudp.svelte'
import { drawn, editing, geometryChanged } from './geomedit.svelte'
import { gml, gmlHooks, gmlSelection, render as renderGml, viewChanged, type GmlLayer } from './gml.svelte'
import type { GmlLayerData } from './gmlmap'
import { bboxExtent, gugik, viewBbox } from './pl/gugik.svelte'
import { arrangeLayers, mapStack, overlayOn, overlaySelection, serviceOf, shapeTool } from './layers.svelte'
import type { OverlaySpec } from './mapapi'
import { measure, measureLabel } from './measure.svelte'
import { timed } from './perf'
import { pin } from './portals.svelte'
import { env, notify, project, selection, ui } from './project.svelte'
import { quality, qualityMarks } from './quality.svelte'
import { epsgOf } from './crs'
import { grids } from './grid-engine'
import { rasters } from './raster.svelte'
import { searchState } from './search.svelte'
import { DEFAULT_BASEMAP } from './services'
import { styler } from './style'
import { groupOn, POINTS } from './tree.svelte'
import { onPinPick, onUnitPick, tableOverlays, workspace, zoomToGml } from './workspace.svelte'

/** Styl użytkownika: przydział z silnika (cała warstwa albo ostatni wycinek) i zamiana na styl renderera. */
function lookOf(l: GmlLayer): GmlLayerData['look'] {
  const made = new Map(Object.entries(l.styles).map(([c, s]) => [c, styler(s)]))
  if (!made.size) return undefined
  const from = l.decoded?.info
  return {
    styler: (c) => made.get(c),
    style: (from ? from.style : l.look?.style) ?? [],
    labelled: new Set(Object.keys(l.styles).filter((c) => l.styles[c].label.on && l.styles[c].label.expr.trim())),
    labels: new Map((from ? from.labels : l.look?.labels) ?? []),
  }
}

/** Opis warstwy dla mapy: dla dużej warstwy z ostatniego wycinka, dla pozostałych z indeksu. */
function layerData(l: GmlLayer): GmlLayerData {
  const [decoded, x] = [l.decoded!, l.index!]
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
    look: lookOf(l),
  }
}

/** Zakłada efekty; wołane raz, przy tworzeniu komponentu mapy. */
export function syncMap() {
  // Zaznaczenie obiektów nakładek wyróżnione na mapie.
  $effect(() => {
    for (const l of tableOverlays()) workspace.map?.setOverlaySelection(l.id, [...overlaySelection(l.id)])
  })
  $effect(() => workspace.map?.setMeasureTool(measure.kind, measureLabel))
  // Edycja geometrii GML albo rysowanie nowego obiektu (jedno narzędzie naraz).
  $effect(() => {
    const [start, draw] = [editing.start, editing.draw]
    if (draw) workspace.map?.setDrawTool(draw, drawn)
    else workspace.map?.setGeometryEdit(start || null, geometryChanged)
  })
  // Zgłoszenia kontroli działek na mapie.
  $effect(() => workspace.map?.showMarks(qualityMarks(), quality.crs))
  // Zaznaczanie obszarem: obiekty nakładek i GML dotknięte obszarem.
  $effect(() => {
    const kind = shapeTool.kind
    workspace.map?.setShapeTool(kind, (hits, additive) => {
      for (const [id, ids] of Object.entries(hits.overlays)) {
        const sel = overlaySelection(id)
        if (!additive) sel.clear()
        for (const k of ids) sel.add(k)
      }
      if (!additive) gmlSelection.clear()
      for (const k of hits.gml) gmlSelection.add(k)
      const n = Object.values(hits.overlays).reduce((a, v) => a + v.length, 0)
      // Bez Esc: narzędzie kończy się po zaznaczeniu, a panel z tabelą wraca.
      if (env.touch || env.phone) shapeTool.kind = null
      notify(T('Zaznaczono obszarem: {0} obiektów nakładek{1}.', n, hits.gml.length ? T(', {0} obiektów warstw', hits.gml.length) : ''))
    })
  })

  // Geometria GML w układzie projektu: po zmianie układu silnik przelicza bufor.
  $effect(() => {
    void project.crs
    for (const l of gml.layers) if (l.status === 'ready') renderGml(l)
  })
  // Nowy bufor geometrii → warstwa WebGL na mapie (raz na warstwę i wersję).
  $effect(() => {
    const map = workspace.map
    if (!map) return
    // Zwolnione z pamięci znikają z mapy (i z pamięci karty graficznej).
    map.keepGmlLayers(gml.layers.filter((l) => !l.released).map((l) => l.id))
    for (const l of gml.layers) {
      if (!l.geomRev || !l.decoded || !l.index) continue
      untrack(() => {
        map.setGmlLayer(
          l.id,
          layerData(l),
          l.on,
          l.hidden,
        )
        if (l.zoomOnLoad) {
          l.zoomOnLoad = false
          zoomToGml({ layer: l.id })
        }
      })
    }
  })
  $effect(() => {
    for (const l of gml.layers) workspace.map?.setGmlVisibility(l.id, l.on, [...l.hidden])
  })
  $effect(() => workspace.map?.setGmlSelection([...gmlSelection]))
  gmlHooks.label = (layer, i, label) => workspace.map?.setGmlLabel(layer, i, label)

  $effect(() => void timed('mapa: punkty', () => workspace.map?.setPoints(project.points)))
  // Zaznaczenie osobno: zmienia wygląd kilku punktów zamiast budować wszystkie od nowa.
  $effect(() => workspace.map?.setSelection(new Set(selection)))
  $effect(() => workspace.map?.setSketch(ui.active?.kind === 'calc' ? workspace.sketch : { paths: [] }))
  $effect(() => workspace.map?.setCrs(project.crs))
  $effect(() => workspace.map?.setPinTool(pin.active ? onPinPick : eziudp.picking ? onUnitPick : null))
  // Obszar pobierania GUGiK: rysowanie prostokąta i jego ramka, gdy panel pobierania jest otwarty.
  $effect(() =>
    workspace.map?.setRectTool(
      gugik.drawing
        ? (ext, crs) => {
            gugik.rect = viewBbox(ext, crs)
            gugik.areaKind = 'rect'
            gugik.drawing = false
          }
        : null,
    ),
  )
  $effect(() => {
    void project.crs
    const r = ui.active?.kind === 'download' && gugik.areaKind === 'rect' && !gugik.drawing ? gugik.rect : null
    workspace.map?.showArea(r ? bboxExtent(r) : null, 'EPSG:2180')
  })
  $effect(() => {
    const id = ui.basemap
    const service = id === 'none' ? null : (serviceOf(id) ?? serviceOf(DEFAULT_BASEMAP)!)
    workspace.map?.setBasemap(service).catch((e: Error) => {
      if (ui.basemap !== id || !service) return
      notify(T('Nie udało się wczytać podkładu {0}. {1}', service.label, e.message), 'error')
      ui.basemap = id === DEFAULT_BASEMAP ? 'none' : DEFAULT_BASEMAP
    })
  })
  $effect(() => {
    const list: OverlaySpec[] = ui.layers.flatMap((l) => {
      const service = serviceOf(l.id)
      const where = $state.snapshot(l.where)
      return service ? [{ service: { ...$state.snapshot(service), ...(where?.length ? { where } : {}) }, visible: overlayOn(l), opacity: l.opacity }] : []
    })
    workspace.map?.setOverlays(list)
  })
  $effect(() => workspace.map?.setPointsVisible(ui.pointsVisible && groupOn(POINTS)))
  // Jedno drzewo warstw: kolejność na mapie i na listach.
  $effect(arrangeLayers)
  $effect(() => workspace.map?.setStack(mapStack()))
  // Duża warstwa włączona po ukryciu może mieć wycinek mapy z innego miejsca.
  $effect(() => {
    for (const l of gml.layers) void l.on
    untrack(viewChanged)
  })
  $effect(() => workspace.map?.showSearch(searchState.hit?.wkt ?? null, searchState.hit?.crs))
  $effect(() =>
    workspace.map?.setRasters(
      rasters.layers.map((l) => ({
        id: l.id,
        extent: l.extent,
        crs: l.crs,
        rev: l.rev,
        visible: l.on,
        opacity: l.opacity,
        tile: (crs: string, bbox: number[], size: number) => grids.tile(l.doc, epsgOf(crs), bbox, size, size, l.style),
      })),
    ),
  )
}
