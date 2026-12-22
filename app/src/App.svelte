<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { rovingKeys } from './lib/a11y'
  import CalcList from './lib/CalcList.svelte'
  import Icon from './lib/Icon.svelte'
  import IdentifyPanel from './lib/IdentifyPanel.svelte'
  import ImportPreview from './lib/ImportPreview.svelte'
  import LayerCatalog from './lib/LayerCatalog.svelte'
  import LayersPanel from './lib/LayersPanel.svelte'
  import GpkgDialog from './lib/GpkgDialog.svelte'
  import SearchBox from './lib/SearchBox.svelte'
  import { searchState } from './lib/search.svelte'
  import GmlTable from './lib/GmlTable.svelte'
  import OverlayTable from './lib/OverlayTable.svelte'
  import { quality, qualityMarks } from './lib/quality.svelte'
  import { measure, measureLabel } from './lib/measure.svelte'
  import { drawn, editing, geometryChanged } from './lib/geomedit.svelte'
  import { printing, setPrintMap } from './lib/print.svelte'
  import { openViewLink, setViewTarget } from './lib/viewlink.svelte'
  import MapTools from './lib/MapTools.svelte'
  import ModeBar from './lib/ModeBar.svelte'
  import PhoneShell from './lib/PhoneShell.svelte'
  import { stopModes } from './lib/modes.svelte'
  import { history } from './lib/history.svelte'
  import PointTable from './lib/PointTable.svelte'
  import Ribbon from './lib/Ribbon.svelte'
  import TaskPicker from './lib/TaskPicker.svelte'
  import ToolPanel from './lib/ToolPanel.svelte'
  import ViewSwitch from './lib/ViewSwitch.svelte'
  import { crsLabel as labelOf } from './lib/crs'
  import { coreReady, epsgOf, toGeodetic, transformXY, type XY } from './lib/core'
  import { openProjectFile, saveProjectFile } from './lib/projectfile.svelte'
  import { perfEnabled, timed, untilFrame } from './lib/perf'
  import {
    addLayer,
    featureKey,
    findLayer,
    gml,
    gmlHooks,
    gmlSelection,
    gmlTableClass,
    mapView,
    render as renderGml,
    restoreLayers,
    viewChanged,
    type GmlLayer,
  } from './lib/gml.svelte'
  import { engine } from './lib/gml-engine'
  import type { GmlLayerData } from './lib/gmlmap'
  import { arrangeLayers, hasTable, identify, layerStatus, mapStack, overlayOn, overlaySelection, restored, serviceOf, setFitTarget, shapeTool } from './lib/layers.svelte'
  import { createMap, type MapHandle, type OverlaySpec, type Sketch } from './lib/map'
  import { currentPortal, openExternal, pin, portalUrl, type PinPick } from './lib/portals.svelte'
  import { groupOn, isAbove, POINTS } from './lib/tree.svelte'
  import { heightAt, rasters, restoreRasters } from './lib/raster.svelte'
  import { bboxExtent, gugik, setSelectionSource, setViewSource, viewBbox } from './lib/gugik.svelte'
  import { eziudp, unitsAt } from './lib/eziudp.svelte'
  import {
    addPoints,
    env,
    nextId,
    notify,
    openSheet,
    openTaskPicker,
    phone,
    picker,
    project,
    flushProjectSave,
    pointsChanged,
    trackProject,
    saveUi,
    selection,
    setReportSketch,
    toasts,
    ui,
    stepHistory,
    toggleLayersSide,
    type Sheet,
  } from './lib/project.svelte'

  let mapEl = $state<HTMLDivElement>()
  let pointTable = $state<ReturnType<typeof PointTable>>()
  let gmlTable = $state<ReturnType<typeof GmlTable>>()
  let handle = $state.raw<MapHandle>()
  let coreVersion = $state('')
  let cursor = $state<XY | null>(null)
  let sketch = $state.raw<Sketch>({ paths: [] })

  const crsLabel = $derived(labelOf(project.crs))
  const epsg = $derived(epsgOf(project.crs))
  const cursorGeo = $derived(coreVersion && cursor ? toGeodetic(epsg, cursor) : null)
  /** Wysokość pod kursorem z rastra wysokościowego (gdy jest wczytany). */
  const cursorH = $derived(cursor && rasters.layers.length ? heightAt(cursor.y, cursor.x, project.crs) : null)
  /** Panel narzędzia: zawsze w podziale i pełnym ekranie, w trybie mapy z otwartym dokumentem albo
   *  z paskiem startowym, dopóki w projekcie nie ma żadnego obliczenia. */
  const toolVisible = $derived(ui.view !== 'map' || ui.active !== null || project.calcs.length === 0)

  /** Zmiana układu projektu: z przeliczeniem punktów (zostają w tym samym miejscu w terenie) albo bez
   *  (liczby bez zmian, np. gdy punkty wczytano w złym układzie). */
  function changeCrs(code: string, reproject: boolean) {
    const [from, to] = [epsg, epsgOf(code)]
    const n = project.points.length
    if (reproject && n) {
      if (!coreVersion) return notify('Rdzeń jeszcze się wczytuje. Spróbuj za chwilę.', 'error')
      // Wszystkie albo żaden: punkt pozostawiony bez przeliczenia trafiłby po cichu w inne miejsce.
      const moved = project.points.map((p) => transformXY(from, to, p))
      const bad = project.points.filter((_, i) => !moved[i])
      if (bad.length)
        return notify(`Nie zmieniono układu: ${bad.length} pkt nie da się przeliczyć (np. ${bad[0].id}), bo leżą poza jego zasięgiem.`, 'error')
      project.points = project.points.map((p, i) => ({ ...p, ...moved[i]! }))
    }
    project.crs = code
    if (n) notify(reproject ? `Przeliczono ${n} pkt do układu ${crsLabel}.` : `Zmieniono układ na ${crsLabel} bez przeliczania ${n} pkt.`)
  }

  /** Część mapy zasłonięta przez panel i pasek telefonu. */
  let cover = $state.raw<[number, number, number, number]>([0, 0, 0, 0])
  /** Dotknięte miejsce, które otwierany panel mógłby zasłonić. */
  let tapped: XY | null = null
  $effect(() => {
    handle?.setPadding(env.phone ? cover : [0, 0, 0, 0])
    if (tapped && phone.sheet) {
      handle?.ensureVisible(tapped)
      tapped = null
    }
  })
  // Na telefonie wynik identyfikacji to osobny panel, a zamknięty dokument wraca do listy obliczeń.
  $effect(() => {
    if (!env.phone) return
    if (identify.items.length) untrack(() => openSheet('info'))
    else if (untrack(() => phone.sheet) === 'info') openSheet(null)
  })
  $effect(() => {
    if (env.phone && phone.sheet === 'doc' && !ui.active) openSheet('calc')
  })

  const closeTable = () => (env.phone ? openSheet(null) : (ui.table = false))

  /** Odsłania mapę przed przybliżeniem: panel na cały ekran wraca do połowy, menu się zamyka. */
  function showMap() {
    if (ui.view === 'calc') ui.view = 'split'
    if (phone.sheet === 'menu') openSheet(null)
    phone.full = false
  }

  function zoomTo(points: XY[]) {
    showMap()
    handle?.zoomTo(points)
  }

  /** Pole, w którym Ctrl+Z cofa wpisany tekst, a nie zmianę projektu. */
  const editable = (t: EventTarget | null) =>
    t instanceof HTMLElement && (t.isContentEditable || (t instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'button'].includes(t.type)) || t instanceof HTMLTextAreaElement)

  /** Kliknięcie kończące wskazanie w portalu nie jest zwykłym kliknięciem na mapie. */
  let pinPickedAt = 0

  function onPinPick(pick: PinPick) {
    const portal = currentPortal()
    const url = portalUrl(portal, pick)
    pin.lastUrl = url
    pin.active = false
    pinPickedAt = Date.now()
    openExternal(url).then(
      () => notify(`Otwieram miejsce w: ${portal.name}.`),
      (e: Error) => notify(`Nie udało się otworzyć adresu: ${e.message}`, 'error'),
    )
  }

  /** EZiUDP: jednostki we wskazanym miejscu i wyszukiwanie dla jednostki pasującej do rodzaju. */
  function onUnitPick(pick: PinPick) {
    eziudp.picking = false
    pinPickedAt = Date.now()
    unitsAt(pick.p0, pick.crs).then(
      (place) => {
        eziudp.place = place
        const r = eziudp.query.rodzaj
        eziudp.query.teryt = r === 'wojewodztwa' ? place.wojewodztwo : r === 'gminy' ? place.gmina.teryt : place.powiat
        notify(`Gmina ${place.gmina.name} (${place.gmina.teryt}), powiat ${place.powiat}. Kliknij „Szukaj”.`)
      },
      (e: Error) => notify(`Nie udało się ustalić jednostki: ${e.message}`, 'error'),
    )
  }

  function onMapClick(p: XY, pointId: string | null, additive: boolean, gmlKey: string | null, touch: boolean) {
    if (pin.active || eziudp.picking || Date.now() - pinPickedAt < 800) return
    tapped = null
    if (picker.fill && pointId !== null) return picker.fill(pointId)
    // Telefon, wskazywanie punktu: chybione dotknięcie niczego nie zaznacza ani nie otwiera.
    if (picker.fill && phone.picking) return
    if (!ui.addByClick) {
      if (ui.mapTool === 'pan') return
      if (ui.mapTool === 'select') return selectAt(p, pointId, additive, gmlKey, touch)
    }
    tapped = phone.sheet ? null : p
    if (pointId !== null) {
      untilFrame('zaznaczenie punktu')
      if (!additive) selection.clear()
      if (!selection.delete(pointId) || !additive) selection.add(pointId)
      ui.tableTab = 'points'
      pointTable?.reveal(pointId)
      return
    }
    if (ui.addByClick) {
      const id = nextId()
      addPoints([{ id, x: p.x, y: p.y, h: null, code: '' }])
      selection.clear()
      selection.add(id)
      ui.tableTab = 'points'
      pointTable?.reveal(id)
      return
    }
    if (!additive) {
      selection.clear()
      gmlSelection.clear()
    }
    if (gmlKey) {
      if (!gmlSelection.delete(gmlKey) || !additive) gmlSelection.add(gmlKey)
      showGmlFeature(gmlKey, false)
      closeIdentify()
    } else if (!additive) runIdentify(p)
  }

  /**
   * Narzędzie „Zaznacz”: punkt, obiekt GML albo nakładki, bez otwierania paneli. Palcem kolejne dotknięcia
   * dokładają i odejmują obiekty (nie ma Ctrl), a dotknięcie pustego miejsca nic nie zmienia.
   */
  function selectAt(p: XY, pointId: string | null, additive: boolean, gmlKey: string | null, touch: boolean) {
    const add = additive || touch
    let over = pointId === null ? handle?.pickOverlay(p, touch) : null
    // Pod kursorem obiekt z pliku i z usługi: wybiera się ten, który leży wyżej w drzewie.
    if (over && gmlKey) {
      if (isAbove(`s:${over.layer}`, `g:${gmlKey.split(':')[0]}`)) gmlKey = null
      else over = null
    }
    if (!add) clearSelection()
    const toggle = (set: { has(k: string): boolean; add(k: string): unknown; delete(k: string): boolean }, k: string) => {
      if (!set.delete(k)) set.add(k)
      return set.has(k)
    }
    if (pointId !== null) {
      ui.tableTab = 'points'
      if (toggle(selection, pointId)) pointTable?.reveal(pointId)
    } else if (gmlKey) {
      if (toggle(gmlSelection, gmlKey)) revealGml(gmlKey)
    } else if (over) {
      if (tableOverlays.some((l) => l.id === over.layer)) ui.tableTab = `ov:${over.layer}`
      toggle(overlaySelection(over.layer), over.id)
    }
  }

  function clearSelection() {
    selection.clear()
    gmlSelection.clear()
    for (const l of tableOverlays) overlaySelection(l.id).clear()
  }

  /** Informacje o obiektach nakładek w klikniętym miejscu (GetFeatureInfo, WFS, OGC API). */
  function runIdentify(p: XY) {
    if (!handle) return
    identify.items = []
    identify.at = p
    const n = handle.identify(p, (item) => {
      const i = identify.items.findIndex((x) => x.id === item.id)
      if (i < 0) identify.items.push(item)
      else identify.items[i] = item
    })
    if (!n) closeIdentify()
  }

  function closeIdentify() {
    identify.items = []
    identify.at = null
    handle?.clearIdentify()
  }

  /** Obiekt GML w tabeli: karta warstwy, właściwa klasa i wiersz. */
  function revealGml(key: string) {
    const [layerId, index] = key.split(':')
    const layer = findLayer(layerId)
    if (!layer?.index) return
    ui.tableTab = layer.id
    gmlTableClass[layer.id] = layer.classOf(Number(index))
    // Tabela klasy wczytuje się asynchronicznie; przewijamy, gdy już jest.
    setTimeout(() => gmlTable?.reveal(key), 300)
  }

  /** Pokazuje obiekt GML w tabeli i w panelu warstwy. */
  function showGmlFeature(key: string, zoom: boolean) {
    const layer = findLayer(key.split(':')[0])
    if (!layer?.index) return
    revealGml(key)
    // Telefon: obiekt otwiera widok warstwy z jego atrybutami, chyba że widać właśnie obliczenie.
    if (ui.active?.kind !== 'calc' || (env.phone && phone.sheet !== 'doc')) {
      ui.active = { kind: 'gml', id: layer.id }
      if (env.phone && phone.sheet !== 'table') openSheet('doc')
    }
    if (zoom) zoomToGml([key])
  }

  async function zoomToGml(target: string[] | { layer: string }) {
    showMap()
    // Obiekty dużej warstwy mogą leżeć poza pobranym wycinkiem: zasięg podaje silnik.
    if (Array.isArray(target)) {
      const layer = findLayer(target[0]?.split(':')[0] ?? '')
      if (layer?.index?.windowed) {
        const list = target.slice(0, 5000).map((k) => Number(k.split(':')[1]))
        const ext = await engine.extent(layer.doc, epsgOf(project.crs), list).catch(() => null)
        if (ext) handle?.fitExtent(ext, project.crs)
        return
      }
    }
    handle?.zoomToGml(target)
  }

  function focusGml(layer: GmlLayer, feature: number) {
    const key = featureKey(layer.id, feature)
    gmlSelection.clear()
    gmlSelection.add(key)
    showGmlFeature(key, true)
  }

  const tableLayer = $derived(ui.tableTab === 'points' ? undefined : findLayer(ui.tableTab))
  /** Nakładki z tabelą atrybutów (karty `ov:<id>`). */
  const tableOverlays = $derived(ui.layers.filter((l) => hasTable(serviceOf(l.id))))
  /** Liczba zaznaczonych: punkty, obiekty GML i nakładek. */
  const selectedCount = $derived(selection.size + gmlSelection.size + tableOverlays.reduce((n, l) => n + overlaySelection(l.id).size, 0))
  const tableOverlay = $derived(ui.tableTab.startsWith('ov:') ? tableOverlays.find((l) => `ov:${l.id}` === ui.tableTab) : undefined)
  // Zaznaczenie obiektów nakładek wyróżnione na mapie.
  $effect(() => {
    for (const l of tableOverlays) handle?.setOverlaySelection(l.id, [...overlaySelection(l.id)])
  })
  $effect(() => handle?.setMeasureTool(measure.kind, measureLabel))
  // Edycja geometrii GML albo rysowanie nowego obiektu (jedno narzędzie naraz).
  $effect(() => {
    const [start, draw] = [editing.start, editing.draw]
    if (draw) handle?.setDrawTool(draw, drawn)
    else handle?.setGeometryEdit(start || null, geometryChanged)
  })
  // Zgłoszenia kontroli działek na mapie.
  $effect(() => handle?.showMarks(qualityMarks(), quality.crs))
  // Zaznaczanie obszarem: obiekty nakładek i GML dotknięte obszarem.
  $effect(() => {
    const kind = shapeTool.kind
    handle?.setShapeTool(kind, (hits, additive) => {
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
      notify(`Zaznaczono obszarem: ${n} obiektów nakładek${hits.gml.length ? `, ${hits.gml.length} obiektów warstw` : ''}.`)
    })
  })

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
    }
  }

  // Geometria GML w układzie projektu: po zmianie układu silnik przelicza bufor.
  $effect(() => {
    void project.crs
    for (const l of gml.layers) if (l.status === 'ready') renderGml(l)
  })
  // Nowy bufor geometrii → warstwa WebGL na mapie (raz na warstwę i wersję).
  $effect(() => {
    if (!handle) return
    // Zwolnione z pamięci znikają z mapy (i z pamięci karty graficznej).
    handle.keepGmlLayers(gml.layers.filter((l) => !l.released).map((l) => l.id))
    for (const l of gml.layers) {
      if (!l.geomRev || !l.decoded || !l.index) continue
      untrack(() => {
        handle!.setGmlLayer(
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
    for (const l of gml.layers) handle?.setGmlVisibility(l.id, l.on, [...l.hidden])
  })
  $effect(() => handle?.setGmlSelection([...gmlSelection]))
  gmlHooks.label = (layer, i, label) => handle?.setGmlLabel(layer, i, label)

  const tableMax = () => Math.round(window.innerHeight * 0.7)
  /** Wysokość tabeli z klawiatury: strzałki co 24 px, PageUp/PageDown co 120 px, Home/End skrajne. */
  function resizeTableByKey(e: KeyboardEvent) {
    const step = { ArrowUp: 24, ArrowDown: -24, PageUp: 120, PageDown: -120 }[e.key]
    let h = ui.tableHeight
    if (step !== undefined) h += step
    else if (e.key === 'Home') h = 120
    else if (e.key === 'End') h = tableMax()
    else return
    e.preventDefault()
    ui.tableHeight = Math.min(tableMax(), Math.max(120, h))
  }

  function startTableResize(e: PointerEvent) {
    const [y0, h0] = [e.clientY, ui.tableHeight]
    const move = (ev: PointerEvent) => {
      const h = h0 - (ev.clientY - y0)
      ui.tableHeight = Math.round(Math.min(window.innerHeight * 0.7, Math.max(120, h)))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true })
  }

  $effect(() => void timed('mapa: punkty', () => handle?.setPoints(project.points)))
  // Zaznaczenie osobno: zmienia wygląd kilku punktów zamiast budować wszystkie od nowa.
  $effect(() => handle?.setSelection(new Set(selection)))
  $effect(() => handle?.setSketch(ui.active?.kind === 'calc' ? sketch : { paths: [] }))
  $effect(() => handle?.setCrs(project.crs))
  $effect(() => handle?.setPinTool(pin.active ? onPinPick : eziudp.picking ? onUnitPick : null))
  // Obszar pobierania GUGiK: rysowanie prostokąta i jego ramka, gdy panel pobierania jest otwarty.
  $effect(() =>
    handle?.setRectTool(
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
    handle?.showArea(r ? bboxExtent(r) : null, 'EPSG:2180')
  })
  $effect(() => {
    const id = ui.basemap
    const service = id === 'none' ? null : (serviceOf(id) ?? serviceOf('orto')!)
    handle?.setBasemap(service).catch((e: Error) => {
      if (ui.basemap !== id || !service) return
      notify(`Nie udało się wczytać podkładu ${service.label}. ${e.message}`, 'error')
      ui.basemap = 'orto'
    })
  })
  $effect(() => {
    const list: OverlaySpec[] = ui.layers.flatMap((l) => {
      const service = serviceOf(l.id)
      const where = $state.snapshot(l.where)
      return service ? [{ service: { ...$state.snapshot(service), ...(where?.length ? { where } : {}) }, visible: overlayOn(l), opacity: l.opacity }] : []
    })
    handle?.setOverlays(list)
  })
  $effect(() => handle?.setPointsVisible(ui.pointsVisible && groupOn(POINTS)))
  // Jedno drzewo warstw: kolejność na mapie i na listach.
  $effect(arrangeLayers)
  $effect(() => handle?.setStack(mapStack()))
  // Duża warstwa włączona po ukryciu może mieć wycinek mapy z innego miejsca.
  $effect(() => {
    for (const l of gml.layers) void l.on
    untrack(viewChanged)
  })
  $effect(trackProject)
  $effect(() => handle?.showSearch(searchState.hit?.wkt ?? null))
  $effect(() =>
    handle?.setRasters(
      rasters.layers.map((l) => ({ id: l.id, canvas: l.canvas, extent: l.extent, crs: l.crs, visible: l.on, opacity: l.opacity })),
    ),
  )
  $effect(saveUi)

  onMount(() => {
    // Narzędzia pomiarowe w konsoli (tylko z włączonymi pomiarami): `pikieta.project` itd.
    if (perfEnabled) Object.assign(window, { pikieta: { project, selection, addPoints, pointsChanged, gml, addLayer } })
    coreReady.then((v) => {
      coreVersion = v
      Promise.all([restoreLayers(), restoreRasters()]).finally(() => (restored.done = true))
    })

    if (env.narrow && !env.phone) ui.sidebar = false

    // Zapis odroczony: przy zamknięciu albo ukryciu strony zapisujemy od razu.
    const flushHidden = () => document.visibilityState === 'hidden' && flushProjectSave()
    window.addEventListener('pagehide', flushProjectSave)
    document.addEventListener('visibilitychange', flushHidden)

    // Pole czeka na punkt z mapy tylko, dopóki ostatnio aktywne było pole punktu.
    const onFocus = (e: FocusEvent) => {
      // Mapa przyjmuje fokus przy kliknięciu, a właśnie na niej wskazuje się punkt.
      if (!(e.target as HTMLElement).closest?.('[data-pick], .map')) picker.fill = null
    }
    const onKey = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey
      if (ctrl && e.key.toLowerCase() === 's') {
        e.preventDefault()
        saveProjectFile()
      } else if (ctrl && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase()) && !editable(e.target)) {
        // W polu tekstowym działa cofanie przeglądarki (tekst pola); poza nim cofanie projektu.
        e.preventDefault()
        stepHistory(e.key.toLowerCase() === 'y' || e.shiftKey ? 'redo' : 'undo')
      } else if (ctrl && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        openTaskPicker()
      } else if (ctrl && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        openProjectFile().then((pts) => pts?.length && zoomTo(pts))
      } else if (e.key === 'Escape') {
        stopModes()
      }
    }
    document.addEventListener('focusin', onFocus)
    window.addEventListener('keydown', onKey)

    const h = createMap(mapEl!, project.crs, {
      onPointer: (p) => (cursor = p),
      onClick: onMapClick,
      onMoveEnd: viewChanged,
      onLayerStatus: (id, st) => (layerStatus[id] = st),
    })
    handle = h
    setViewSource(() => h.viewExtent())
    mapView.get = () => ({ extent: h.viewExtent().extent, res: h.viewState().resolution })
    setSelectionSource(() => {
      const ext = h.gmlExtent([...gmlSelection])
      return ext ? { extent: ext, crs: h.viewExtent().crs } : null
    })
    setFitTarget((ext, crs) => {
      showMap()
      if (env.narrow) ui.sidebar = false
      h.fitExtent(ext, crs)
    })
    if (project.points.length) setTimeout(() => h.zoomTo(project.points))
    setPrintMap(h)
    setViewTarget(
      (c, r, crs) => {
        showMap()
        h.setViewState(c, r, crs)
      },
      () => h.viewState(),
    )
    // Odnośnik do widoku w adresie strony: po przybliżeniu do punktów, żeby go nie nadpisało.
    if (new URLSearchParams(location.search).has('widok')) {
      const q = location.search
      setTimeout(() => openViewLink(q), 50)
      window.history.replaceState(null, '', location.pathname + location.hash)
    }

    return () => {
      setFitTarget(null)
      setPrintMap(null)
      h.destroy()
      window.removeEventListener('pagehide', flushProjectSave)
      document.removeEventListener('visibilitychange', flushHidden)
      document.removeEventListener('focusin', onFocus)
      window.removeEventListener('keydown', onKey)
    }
  })
</script>

<datalist id="point-ids">
  {#each project.points.slice(0, 2000) as p (p.id)}<option value={p.id}></option>{/each}
</datalist>

<a class="skip-link" href="#workspace">Przejdź do obszaru roboczego</a>

<TaskPicker />
<ImportPreview {crsLabel} />
<LayerCatalog />
<GpkgDialog />

{#snippet tables()}
          {#if gml.layers.length || tableOverlays.length}
            <div class="docktabs" role="tablist" aria-label="Tabele" use:rovingKeys>
              <button role="tab" aria-selected={!tableLayer && !tableOverlay} tabindex={tableLayer || tableOverlay ? -1 : 0} class:on={!tableLayer && !tableOverlay} onclick={() => (ui.tableTab = 'points')}>
                <Icon name="table" size={15} /> Punkty
              </button>
              {#each gml.layers.filter((l) => !l.released) as l (l.id)}
                <button role="tab" aria-selected={tableLayer === l} tabindex={tableLayer === l ? 0 : -1} class:on={tableLayer === l} onclick={() => (ui.tableTab = l.id)}>
                  <Icon name="layers" size={15} /> {l.name}
                </button>
              {/each}
              {#each tableOverlays as l (l.id)}
                <button role="tab" aria-selected={tableOverlay === l} tabindex={tableOverlay === l ? 0 : -1} class:on={tableOverlay === l} onclick={() => (ui.tableTab = `ov:${l.id}`)}>
                  <Icon name="globe" size={15} /> {serviceOf(l.id)?.label ?? l.id}
                </button>
              {/each}
            </div>
          {/if}
          {#if tableOverlay}
            {#key tableOverlay.id}
              <OverlayTable entry={tableOverlay} map={handle} onclose={closeTable} />
            {/key}
          {:else if tableLayer}
            {#key tableLayer.id}
              <GmlTable bind:this={gmlTable} layer={tableLayer} onzoom={zoomToGml} onclose={closeTable} />
            {/key}
          {:else}
            <PointTable bind:this={pointTable} onzoom={zoomTo} onclose={closeTable} />
          {/if}
{/snippet}

{#snippet docPane()}
          <ToolPanel
            ready={!!coreVersion}
            {epsg}
            {crsLabel}
            onsketch={(s) => {
              sketch = s
              setReportSketch(s, crsLabel)
            }}
            onzoomgml={zoomToGml}
            onfocusgml={focusGml}
            onzoom={zoomTo}
          />
{/snippet}

{#snippet sheet(kind: Sheet)}
  {#if kind === 'table'}
    <div class="tabledock">{@render tables()}</div>
  {:else if kind === 'layers'}
    <div class="sheetpad"><LayersPanel onzoomgml={zoomToGml} /></div>
  {:else if kind === 'calc' && project.calcs.length}
    <div class="sheetpad"><CalcList {coreVersion} /></div>
  {:else if kind === 'menu'}
    <Ribbon {crsLabel} onzoom={zoomTo} onchangecrs={changeCrs} />
  {:else if kind === 'info'}
    <IdentifyPanel onclose={() => openSheet(null)} />
  {:else}
    {@render docPane()}
  {/if}
{/snippet}

<div class="app" class:phone={env.phone} style:--cover-bottom={`${cover[2]}px`} style:--cover-left={`${cover[3]}px`}>
  {#if !env.phone}<Ribbon {crsLabel} onzoom={zoomTo} onchangecrs={changeCrs} />{/if}

  <div class="main" class:with-sidebar={ui.sidebar && !env.phone}>
    {#if ui.sidebar && !env.phone}
      {#if env.narrow}<button class="scrim" aria-label="Zamknij panel boczny" onclick={() => (ui.sidebar = false)}></button>{/if}
      <aside class="sidebar surface" aria-label={ui.side === 'layers' ? 'Warstwy mapy' : 'Historia obliczeń'}>
        <div class="sidetabs" role="tablist" aria-label="Panel boczny" use:rovingKeys>
          <button role="tab" aria-selected={ui.side === 'history'} tabindex={ui.side === 'history' ? 0 : -1} class:on={ui.side === 'history'} onclick={() => (ui.side = 'history')}>
            <Icon name="menu" size={15} /> Historia
          </button>
          <button role="tab" aria-selected={ui.side === 'layers'} tabindex={ui.side === 'layers' ? 0 : -1} class:on={ui.side === 'layers'} onclick={() => (ui.side = 'layers')}>
            <Icon name="layers" size={15} /> Warstwy
          </button>
        </div>
        {#if ui.side === 'layers'}
          <LayersPanel onzoomgml={zoomToGml} />
        {:else}
          <CalcList {coreVersion} />
        {/if}
      </aside>
    {/if}

    <main
      id="workspace"
      tabindex="-1"
      class="workspace"
      class:with-table={ui.table && !env.phone}
      style:--table-h={`${ui.tableHeight}px`}
    >
      <div class="top view-{env.phone ? 'map' : ui.view}" class:has-tool={toolVisible && !env.phone}>
        <div class="mapcard surface">
          <div
            class="map"
            class:pan={ui.mapTool === 'pan'}
            class:picking={picker.fill !== null || ui.addByClick || gugik.drawing || !!measure.kind}
            role="application"
            aria-label="Mapa. Strzałki przesuwają widok, plus i minus zmieniają skalę. Punkty są też w tabeli punktów."
            tabindex="0"
            bind:this={mapEl}
          ></div>
          {#if printing.active}
            <header class="printhead">
              <strong>{printing.title}</strong>
              <span>{printing.date}</span>
              <span>{printing.crs}</span>
              <span>skala {printing.scale}</span>
              <small>{printing.layers}</small>
            </header>
          {/if}

          {#if !toolVisible && !env.phone}<div class="corner"><ViewSwitch /></div>{/if}

          {#if identify.items.length && !env.phone}
            <div class="tr" class:below={!toolVisible}><IdentifyPanel onclose={closeIdentify} /></div>
          {/if}

          <div class="tl">
            <div class="tlrow">
              {#if !env.phone && !(ui.sidebar && ui.side === 'layers')}
                <button class="layersbtn" title="Warstwy mapy w panelu bocznym: kolejność, widoczność, usługi" onclick={toggleLayersSide}>
                  <Icon name="layers" size={18} /> Warstwy
                </button>
              {/if}
              <SearchBox />
              {#if env.phone}
                <div class="undo">
                  <button aria-label={history.undo ? `Cofnij: ${history.undo}` : 'Cofnij'} disabled={!history.undo || history.busy} onclick={() => stepHistory('undo')}><Icon name="undo" size={20} /></button>
                  <button aria-label={history.redo ? `Ponów: ${history.redo}` : 'Ponów'} disabled={!history.redo || history.busy} onclick={() => stepHistory('redo')}><Icon name="redo" size={20} /></button>
                </div>
              {/if}
            </div>
          </div>

          <MapTools selected={selectedCount} onclear={clearSelection} />
          <ModeBar map={handle} />

          {#if cursor && !env.phone}
            <div class="pill cursor" aria-hidden="true">
              <span>X {cursor.x.toFixed(2)}</span>
              <span>Y {cursor.y.toFixed(2)}</span>
              {#if cursorH}<span title={`Wysokość z ${cursorH.layer.name}`}>H {cursorH.h.toFixed(2)}</span>{/if}
              {#if cursorGeo}
                <span class="sep"></span>
                <span>B {cursorGeo.lat.toFixed(6)}°</span>
                <span>L {cursorGeo.lon.toFixed(6)}°</span>
              {/if}
            </div>
          {/if}
        </div>

        {#if toolVisible && !env.phone}
          {@render docPane()}
        {/if}
      </div>

      {#if env.phone}
        <!-- Tabele są w wysuwanym panelu. -->
      {:else if ui.table}
        <div
          class="splitter"
          role="separator"
          tabindex="0"
          aria-orientation="horizontal"
          aria-label="Wysokość tabeli"
          aria-valuemin={120}
          aria-valuemax={tableMax()}
          aria-valuenow={ui.tableHeight}
          onpointerdown={startTableResize}
          onkeydown={resizeTableByKey}
        ></div>
        <div class="tabledock surface">
          {@render tables()}
        </div>
      {:else}
        <button class="reopen" onclick={() => (ui.table = true)}><Icon name="table" size={16} /> Tabela punktów ({project.points.length})</button>
      {/if}
    </main>
  </div>

  {#if env.phone}<PhoneShell content={sheet} oncover={(p) => (cover = p)} onclosed={(s) => s === 'info' && closeIdentify()} />{/if}

  <div class="toasts" role="status" aria-live="polite">
    {#each toasts as t (t.id)}
      <div class="toast surface" class:error={t.kind === 'error'}>
        {#if t.kind === 'error'}<span class="sr-only">Błąd: </span>{/if}{t.text}
      </div>
    {/each}
  </div>
</div>

<style>
  .app {
    display: grid;
    grid-template-rows: auto 1fr;
    gap: 8px;
    height: 100dvh;
    padding: 8px;
    overflow: hidden;
  }
  .main {
    position: relative;
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px;
    min-height: 0;
  }
  .main.with-sidebar {
    grid-template-columns: 300px 1fr;
  }
  .sidebar {
    display: grid;
    grid-template-rows: auto 1fr;
    gap: 10px;
    min-height: 0;
    padding: 10px 12px 12px;
  }
  .sidetabs {
    display: flex;
    gap: 4px;
    padding: 3px;
    border-radius: 12px;
    background: var(--field-bg);
    border: 1px solid var(--field-edge);
  }
  .sidetabs button {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 5px 8px;
    border: none;
    border-radius: 9px;
    background: none;
    font-size: 0.85rem;
    font-weight: 500;
  }
  .sidetabs button.on {
    background: var(--surface);
    box-shadow: 0 1px 3px rgb(15 23 42 / 0.15);
    font-weight: 650;
  }
  .sidetabs button.on :global(svg) {
    color: var(--accent);
  }
  .workspace {
    display: grid;
    grid-template-rows: 1fr auto;
    min-width: 0;
    min-height: 0;
  }
  .workspace.with-table {
    grid-template-rows: 1fr 8px var(--table-h);
  }
  .top {
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px;
    min-height: 0;
  }
  .top.view-map.has-tool {
    grid-template-columns: 1fr minmax(360px, 34%);
  }
  .top.view-split {
    grid-template-columns: 1fr 1fr;
  }
  .top.view-calc .mapcard {
    display: none;
  }

  .mapcard {
    position: relative;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    padding: 0;
  }
  .map {
    position: absolute;
    inset: 0;
  }
  /* Bez tego przeglądarka przejmuje gest palca: mapa staje, a przerwany gest wygląda jak kliknięcie. */
  .map :global(.ol-viewport) {
    touch-action: none;
  }
  .map.pan :global(.ol-viewport) {
    cursor: grab;
  }
  .map.pan :global(.ol-viewport:active) {
    cursor: grabbing;
  }
  .map.picking :global(.ol-viewport) {
    cursor: crosshair;
  }
  /* Lewy górny róg mapy: przycisk albo panel warstw; przybliżanie pod nim. */
  .tl {
    position: absolute;
    top: 10px;
    left: 10px;
    bottom: 10px;
    z-index: 3;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    width: calc(100% - 20px);
    pointer-events: none;
  }
  .tl > :global(*) {
    pointer-events: auto;
  }
  .tlrow {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    width: 100%;
  }
  /* Prawy górny róg mapy: informacje o obiektach (pod przełącznikiem widoku, gdy jest). */
  .tr {
    position: absolute;
    top: 10px;
    right: 10px;
    bottom: 10px;
    z-index: 3;
    display: flex;
    justify-content: flex-end;
    align-items: flex-start;
    width: min(360px, calc(100% - 20px));
    pointer-events: none;
  }
  .tr.below {
    top: 58px;
  }
  .tr > :global(*) {
    pointer-events: auto;
  }
  .layersbtn {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 7px 12px;
    border-radius: 13px;
    border: 1px solid var(--glass-edge);
    background: var(--glass-bg);
    -webkit-backdrop-filter: blur(18px) saturate(170%);
    backdrop-filter: blur(18px) saturate(170%);
    box-shadow: 0 6px 18px var(--glass-shadow);
    font-size: 0.85rem;
  }
  .layersbtn :global(svg) {
    color: var(--accent);
  }
  .corner {
    position: absolute;
    top: 10px;
    right: 10px;
    z-index: 2;
  }

  .pill {
    position: absolute;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 14px;
    border-radius: 999px;
    background: var(--glass-bg);
    -webkit-backdrop-filter: blur(18px) saturate(170%);
    backdrop-filter: blur(18px) saturate(170%);
    border: 1px solid var(--glass-edge);
    box-shadow: 0 6px 18px var(--glass-shadow);
    font-size: 0.78rem;
    white-space: nowrap;
    pointer-events: none;
  }
  .cursor {
    left: 10px;
    bottom: 10px;
    font-variant-numeric: tabular-nums;
  }
  .sep {
    width: 1px;
    height: 14px;
    background: var(--field-edge);
  }

  .splitter {
    cursor: row-resize;
    touch-action: none;
    position: relative;
  }
  .splitter::after {
    content: '';
    position: absolute;
    left: 50%;
    top: 2px;
    width: 44px;
    height: 4px;
    margin-left: -22px;
    border-radius: 2px;
    background: var(--field-edge);
  }
  .tabledock {
    display: grid;
    grid-template-rows: auto 1fr;
    gap: 6px;
    min-height: 0;
    padding: 10px 12px;
  }
  .docktabs {
    display: flex;
    gap: 2px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .docktabs button {
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 12px;
    /* Przezroczysta ramka, żeby aktywna karta nie przesuwała sąsiednich. */
    border: 1px solid transparent;
    border-radius: 10px;
    background: transparent;
    font-size: 0.8rem;
    font-weight: 550;
    color: var(--ink-soft);
    white-space: nowrap;
  }
  .docktabs button.on {
    background: var(--field-bg);
    color: var(--ink);
    border-color: var(--accent);
  }
  .reopen {
    justify-self: start;
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 8px;
    padding: 5px 12px;
    font-size: 0.8rem;
  }

  .scrim {
    position: fixed;
    inset: 0;
    z-index: 30;
    border: none;
    border-radius: 0;
    background: rgb(0 0 0 / 0.35);
  }

  .toasts {
    position: fixed;
    left: 50%;
    bottom: 20px;
    z-index: 50;
    display: grid;
    gap: 8px;
    transform: translateX(-50%);
    width: min(520px, calc(100vw - 32px));
    pointer-events: none;
  }
  .toast {
    padding: 10px 16px;
    background: var(--menu-bg);
    font-size: 0.86rem;
  }
  .toast.error {
    border-color: var(--danger);
    color: var(--danger);
  }

  /* Kontrolki OpenLayers w tym samym stylu. */
  .map :global(.ol-zoom) {
    top: 58px;
    left: 10px;
    padding: 3px;
    border-radius: 14px;
    background: var(--glass-bg);
    -webkit-backdrop-filter: blur(18px) saturate(170%);
    backdrop-filter: blur(18px) saturate(170%);
    border: 1px solid var(--glass-edge);
    box-shadow: 0 6px 18px var(--glass-shadow);
  }
  .map :global(.ol-zoom button) {
    width: 32px;
    height: 32px;
    margin: 0;
    padding: 0;
    border: none;
    border-radius: 11px;
    background: transparent;
    color: var(--ink);
    font-size: 1.15rem;
  }
  .map :global(.ol-zoom button:hover),
  .map :global(.ol-zoom button:focus-visible) {
    background: var(--field-bg);
  }
  /* Fokus mapy: obrys do środka karty, bo karta przycina to, co wystaje. */
  .map:focus-visible {
    outline-offset: -3px;
    border-radius: 20px;
  }
  .workspace:focus {
    outline: none;
  }
  .splitter:focus-visible::after,
  .splitter:hover::after {
    background: var(--accent);
  }
  .map :global(.ol-attribution) {
    right: 10px;
    bottom: 10px;
    border-radius: 12px;
    background: var(--glass-bg);
    -webkit-backdrop-filter: blur(18px) saturate(170%);
    backdrop-filter: blur(18px) saturate(170%);
    color: var(--ink);
  }
  .map :global(.ol-attribution button) {
    padding: 0;
    border: none;
    border-radius: 9px;
    background: transparent;
    color: var(--ink);
  }
  .map :global(.ol-attribution ul) {
    color: var(--ink);
    text-shadow: none;
  }

  @media (max-width: 900px) {
    .app {
      padding: 6px;
      gap: 6px;
    }
    .main.with-sidebar {
      grid-template-columns: 1fr;
    }
    .main :global(.sidebar) {
      position: fixed;
      top: 6px;
      bottom: 6px;
      left: 6px;
      z-index: 31;
      width: min(300px, calc(100vw - 48px));
      background: var(--menu-bg);
    }
    .top.view-map.has-tool,
    .top.view-split {
      grid-template-columns: 1fr;
      grid-template-rows: 1fr 1fr;
    }
    .cursor {
      flex-wrap: wrap;
      max-width: calc(100% - 80px);
      gap: 2px 8px;
      border-radius: 14px;
    }
  }

  /* Telefon: mapa na cały ekran, reszta w wysuwanym panelu (PhoneShell). */
  .app.phone {
    display: block;
    padding: 0;
  }
  .phone .mapcard {
    position: fixed;
    inset: 0;
    border: none;
    border-radius: 0;
    box-shadow: none;
  }
  .phone .tl {
    top: calc(8px + env(safe-area-inset-top));
    left: calc(8px + env(safe-area-inset-left));
    bottom: auto;
    width: calc(100% - 16px - env(safe-area-inset-left) - env(safe-area-inset-right));
  }
  .phone .tlrow > :global(.search) {
    flex: 1;
    width: auto;
  }
  .undo {
    display: flex;
    border-radius: 13px;
    border: 1px solid var(--glass-edge);
    background: var(--menu-bg);
    box-shadow: 0 6px 18px var(--glass-shadow);
  }
  .undo button {
    display: grid;
    place-items: center;
    width: 42px;
    height: 44px;
    padding: 0;
    border: none;
    background: none;
  }
  .phone .map :global(.ol-zoom) {
    display: none;
  }
  .phone .map :global(.ol-scale-bar) {
    left: calc(12px + var(--cover-left));
    bottom: calc(12px + var(--cover-bottom));
  }
  /* Pasek trybu zajmuje dół mapy. */
  .mapcard:has(> :global(.modebar.touch)) .map :global(.ol-scale-bar) {
    visibility: hidden;
  }
  .phone .map :global(.ol-attribution) {
    bottom: calc(8px + var(--cover-bottom));
  }
  /* Komunikaty obok przycisków narzędzi mapy (MapTools), nie na nich. */
  .phone .toasts {
    top: calc(62px + env(safe-area-inset-top));
    bottom: auto;
    left: calc(8px + env(safe-area-inset-left) + var(--cover-left, 0px));
    width: min(520px, calc(100% - 92px - env(safe-area-inset-left) - env(safe-area-inset-right) - var(--cover-left, 0px)));
    transform: none;
  }
  .sheetpad {
    display: grid;
    min-height: 0;
    padding: 0 14px 10px;
  }
  .phone .tabledock,
  .tabledock:not(.surface) {
    padding: 0 10px 10px;
  }
  :global(.landscape) .tl {
    left: calc(8px + var(--cover-left));
    width: min(420px, calc(100% - 16px - var(--cover-left)));
  }
</style>
