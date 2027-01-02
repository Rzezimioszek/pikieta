// Stan programu → mapa: efekty, które przenoszą warstwy, punkty, zaznaczenia i narzędzia na `MapHandle`.
import { field } from './field.svelte'
import { T } from './i18n'
import { untrack } from 'svelte'
import { eziudp } from './pl/eziudp.svelte'
import { cad, drawn, editTools, editing, geometryChanged } from './geomedit.svelte'
import { gml, gmlHooks, gmlSelection, render as renderGml, viewChanged } from './gml.svelte'
import { bboxExtent, gugik, preview, viewBbox } from './pl/gugik.svelte'
import { maskDrawn, onColorPick, rasterTools } from './rastertools.svelte'
import { arrangeLayers, mapStack, overlaySelection, serviceOf, shapeTool, timedService } from './layers.svelte'
import { layerData, overlaySpecs, rasterSpecs, signsOf } from './mapdata.svelte'
import { measure, measureLabel } from './measure.svelte'
import { timed } from './perf'
import { onPlacePick, placing } from './placing.svelte'
import { pin } from './portals.svelte'
import { labelMove, labelMoved } from './labelmove.svelte'
import { finishMapDraw, mapDraw } from './mapdraw.svelte'
import { sectionLine } from './sectionline.svelte'
import { position } from './position.svelte'
import { scanMap } from './scanmap.svelte'
import type { MapNote } from './notes'
import { env, notesState, notify, project, selection, ui } from './project.svelte'
import { quality, qualityMarks } from './quality.svelte'
import { searchState } from './search.svelte'
import { DEFAULT_BASEMAP } from './services'
import { groupOn, POINTS } from './tree.svelte'
import { locate } from './pl/locate.svelte'
import { onLocatePick, onPinPick, onUnitPick, tableOverlays, workspace, zoomToGml } from './workspace.svelte'

const inRing = ([x, y]: number[], ring: number[][]) =>
  ring.slice(1).reduce((s, b, i) => (ring[i][1] > y !== b[1] > y && x < ((b[0] - ring[i][0]) * (y - ring[i][1])) / (b[1] - ring[i][1]) + ring[i][0] ? !s : s), false)

/** Zakłada efekty; wołane raz, przy tworzeniu komponentu mapy. */
export function syncMap() {
  // Zaznaczenie obiektów nakładek wyróżnione na mapie.
  $effect(() => {
    for (const l of tableOverlays()) workspace.map?.setOverlaySelection(l.id, [...overlaySelection(l.id)])
  })
  $effect(() => workspace.map?.setLabelTool(labelMove.on ? labelMoved : null))
  $effect(() => workspace.map?.setMeasureTool(measure.kind, measureLabel))
  $effect(() => workspace.map?.setEditOptions({ mode: editTools.mode, snap: editTools.snap ? [...ui.snaps] : [] }))
  // Edycja geometrii GML albo rysowanie nowego obiektu (jedno narzędzie naraz).
  $effect(() => {
    const [start, draw] = [editing.start, editing.draw]
    const [shape, op] = [cad.shape, cad.op]
    if (mapDraw.now) workspace.map?.setDrawTool(mapDraw.now.kind, finishMapDraw, mapDraw.now.shape)
    else if (draw && op) workspace.map?.setDrawTool(null, drawn)
    else if (draw) workspace.map?.setDrawTool(draw, drawn, shape)
    else workspace.map?.setGeometryEdit(start || null, geometryChanged)
  })
  // Zgłoszenia kontroli działek albo, przy otwartej kalibracji, punkty i ramka skanu.
  $effect(() => {
    void project.crs
    if (scanMap.marks) workspace.map?.showMarks(scanMap.marks, scanMap.crs)
    else workspace.map?.showMarks(qualityMarks(), quality.crs)
  })
  $effect(() => workspace.map?.setPosition(position.fix))
  $effect(() => {
    void project.crs
    const list = notesState.hidden ? [] : $state.snapshot(project.notes)
    const move = (id: string, at: [number, number][]) => {
      const n = project.notes.find((x) => x.id === id)
      if (n) n.at = at
    }
    void workspace.map?.setNotes(list as MapNote[], notesState.editing && !mapDraw.now ? move : null)
  })
  // Zaznaczanie obszarem: obiekty nakładek i GML dotknięte obszarem.
  $effect(() => {
    const kind = shapeTool.kind
    workspace.map?.setShapeTool(kind, (hits, additive) => {
      // Obszar maski nie zostaje na mapie (mapa dodaje go z opóźnieniem, więc i usunięcie czeka).
      if (maskDrawn(hits.shape, hits.crs)) return void setTimeout(() => workspace.map?.showArea(null, hits.crs))
      for (const [id, ids] of Object.entries(hits.overlays)) {
        const sel = overlaySelection(id)
        if (!additive) sel.clear()
        for (const k of ids) sel.add(k)
      }
      if (!additive) gmlSelection.clear()
      for (const k of hits.gml) gmlSelection.add(k)
      if (!additive) selection.clear()
      const inside = !(ui.pointsVisible && groupOn(POINTS)) ? [] : project.points.filter((p) => inRing([p.y, p.x], hits.shape))
      for (const p of inside) selection.add(p.id)
      const n = Object.values(hits.overlays).reduce((a, v) => a + v.length, 0)
      // Bez Esc: narzędzie kończy się po zaznaczeniu, a panel z tabelą wraca.
      if (env.touch || env.phone) shapeTool.kind = null
      notify(T('Zaznaczono obszarem: {0} obiektów nakładek{1}.', n, (hits.gml.length ? T(', {0} obiektów warstw', hits.gml.length) : '') + (inside.length ? T(', {0} punktów', inside.length) : '')))
    })
  })

  // Geometria GML w układzie projektu: po zmianie układu silnik przelicza bufor.
  $effect(() => {
    void project.crs
    for (const l of gml.layers) if (l.status === 'ready') renderGml(l)
  })
  // Nowy bufor geometrii → warstwa WebGL na mapie (raz na warstwę i wersję). Bez zapamiętania wersji nowy wycinek
  // jednej warstwy budowałby od nowa wszystkie, a przy dużych plikach to sekundy po każdym przybliżeniu.
  const sent = new Map<string, { map: unknown; rev: number; index: unknown; decoded: unknown; signs: string }>()
  $effect(() => {
    const map = workspace.map
    if (!map) return
    // Zwolnione z pamięci znikają z mapy (i z pamięci karty graficznej).
    map.keepGmlLayers(gml.layers.filter((l) => !l.released).map((l) => l.id))
    for (const l of gml.layers) {
      if (l.released) sent.delete(l.id)
      if (!l.geomRev || !l.decoded || !l.index) continue
      const last = sent.get(l.id)
      const sign = signsOf(l)
      const signs = sign ? `${sign.reach} ${sign.sheet}` : ''
      if (last?.map === map && last.rev === l.geomRev && last.index === l.index && last.decoded === l.decoded && last.signs === signs) continue
      sent.set(l.id, { map, rev: l.geomRev, index: l.index, decoded: l.decoded, signs })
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
    untrack(() => map.refreshSnap())
  })
  $effect(() => {
    for (const l of gml.layers) workspace.map?.setGmlVisibility(l.id, l.on, [...l.hidden])
  })
  // Znaki umowne zależą od atrybutów, więc zmiana atrybutu rysuje je od nowa bez budowania warstwy.
  $effect(() => {
    for (const l of gml.layers) void l.attrRev
    workspace.map?.signsChanged()
  })
  $effect(() => workspace.map?.setGmlSelection([...gmlSelection]))
  gmlHooks.label = (layer, i, label) => workspace.map?.setGmlLabel(layer, i, label)

  $effect(() => void timed('mapa: punkty', () => workspace.map?.setPoints(project.points)))
  // Zaznaczenie osobno: zmienia wygląd kilku punktów zamiast budować wszystkie od nowa.
  $effect(() => workspace.map?.setSelection(new Set(selection)))
  $effect(() => {
    const { axis, at } = sectionLine
    const geo = (p: number[]) => ({ x: p[1], y: p[0] })
    if (field.on) return void workspace.map?.setSketch({ paths: [$state.snapshot(field.at)], closed: field.kind === 'Polygon' && field.at.length > 2 })
    workspace.map?.setSketch(axis ? { paths: [], outlines: [axis.map(geo)], results: at ? [geo(at)] : [] } : ui.active?.kind === 'calc' ? workspace.sketch : { paths: [] })
  })
  $effect(() => workspace.map?.setCrs(project.crs))
  $effect(() =>
    workspace.map?.setPinTool(
      pin.active ? onPinPick : eziudp.picking ? onUnitPick : locate.picking ? onLocatePick : placing.pair ? onPlacePick : scanMap.picking ? scanMap.onpick : rasterTools.pickColor ? onColorPick : null,
    ),
  )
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
    void project.crs
    workspace.map?.setOutlines(preview.list)
  })
  $effect(() => {
    const id = ui.basemap
    const service = id === 'none' ? null : (serviceOf(id) ?? serviceOf(DEFAULT_BASEMAP)!)
    workspace.map?.setBasemap(service && timedService(service)).catch((e: Error) => {
      if (ui.basemap !== id || !service) return
      notify(T('Nie udało się wczytać podkładu {0}. {1}', service.label, e.message), 'error')
      ui.basemap = id === DEFAULT_BASEMAP ? 'none' : DEFAULT_BASEMAP
    })
  })
  $effect(() => {
    workspace.map?.setOverlays(overlaySpecs())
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
  $effect(() => workspace.map?.setRasters(rasterSpecs()))
}
