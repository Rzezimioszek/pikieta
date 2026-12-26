<script lang="ts">
  // Mapa z tym, co na niej leży: wyszukiwarka, narzędzia, informacje o obiektach, współrzędne kursora
  // i nagłówek wydruku. Stan programu przenosi na mapę `mapsync.svelte.ts`.
  import { T } from './i18n'
  import { onMount } from 'svelte'
  import { epsgOf, toGeodetic, type XY } from './core'
  import { gmlSelection, mapView, viewChanged } from './gml.svelte'
  import { gugik, setSelectionSource, setViewSource } from './pl/gugik.svelte'
  import { history } from './history.svelte'
  import Icon from './Icon.svelte'
  import { layerStatus, overlaySelection, setFitTarget } from './layers.svelte'
  import { comparing } from './compare.svelte'
  import { createMap } from './map'
  import { syncMap } from './mapsync.svelte'
  import MapTools from './MapTools.svelte'
  import { measure } from './measure.svelte'
  import ModeBar from './ModeBar.svelte'
  import NorthButton from './NorthButton.svelte'
  import { mapBusy } from './modes.svelte'
  import { printing, setPrintMap } from './print.svelte'
  import { env, picker, project, selection, stepHistory, toggleLayersSide, ui } from './project.svelte'
  import { hasHeights, heightsAt, type Height } from './raster.svelte'
  import SearchBox from './SearchBox.svelte'
  import { view3d } from './view3d.svelte'
  import { openViewLink, setViewTarget } from './viewlink.svelte'
  import { clearSelection, onMapClick, showMap, tableOverlays, workspace } from './workspace.svelte'

  let mapEl = $state<HTMLDivElement>()
  let cursor = $state<XY | null>(null)
  let turn = $state(0)
  const cursorGeo = $derived(env.core && cursor ? toGeodetic(epsgOf(project.crs), cursor) : null)
  /** Wysokość pod kursorem z rastra wysokościowego (gdy jest wczytany). */
  let cursorH = $state.raw<Height | null>(null)
  let asking = false
  $effect(() => {
    if (!cursor || !hasHeights()) return void (cursorH = null)
    ask()
  })
  /** Jedno zapytanie naraz: po odpowiedzi liczy się ostatnie położenie kursora. */
  async function ask() {
    if (asking) return
    asking = true
    try {
      for (let at: XY | null = null; cursor && at !== cursor; ) {
        at = cursor
        const [h] = await heightsAt([at])
        cursorH = h
      }
    } catch {
      cursorH = null
    } finally {
      asking = false
    }
  }
  /** Liczba zaznaczonych: punkty, obiekty warstw z plików i nakładek. */
  const selectedCount = $derived(selection.size + gmlSelection.size + tableOverlays().reduce((n, l) => n + overlaySelection(l.id).size, 0))

  /** Palec przytrzymany na mapie otworzył menu: puszczenie go nie jest już kliknięciem. */
  let held = false
  function openMenuAt(x: number, y: number, touch: boolean) {
    if (view3d.open || !workspace.map) return
    held = touch
    const [at, busy] = [workspace.map.pointAt(x, y), mapBusy()]
    void import('./mapmenu').then((m) => m.openMapMenu(x, y, at, touch, busy))
  }
  function onMenuKey(e: MouseEvent) {
    if (view3d.open) return
    e.preventDefault()
    // Palec obsługuje `press`: nie każda przeglądarka zgłasza to zdarzenie po przytrzymaniu.
    if ((e as PointerEvent).pointerType === 'touch') return
    // Klawisz menu nie ma położenia: bierze środek mapy.
    const b = mapEl!.getBoundingClientRect()
    const inside = e.clientX > b.left && e.clientX < b.right && e.clientY > b.top && e.clientY < b.bottom
    openMenuAt(inside ? e.clientX : b.left + b.width / 2, inside ? e.clientY : b.top + b.height / 2, false)
  }
  /** Przytrzymanie jednego palca w miejscu. */
  let holding: { id: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null
  const release = () => {
    if (holding) clearTimeout(holding.timer)
    holding = null
  }
  function press(e: PointerEvent) {
    held = false
    const second = !!holding
    release()
    if (e.pointerType !== 'touch' || second || !(e.target as HTMLElement).closest('.ol-viewport') || (e.target as HTMLElement).closest('.ol-control')) return
    const [x, y] = [e.clientX, e.clientY]
    holding = { id: e.pointerId, x, y, timer: setTimeout(() => (release(), openMenuAt(x, y, true)), 550) }
  }
  const drift = (e: PointerEvent) => holding?.id === e.pointerId && Math.hypot(e.clientX - holding.x, e.clientY - holding.y) > 8 && release()

  syncMap()

  onMount(() => {
    const h = createMap(mapEl!, project.crs, {
      onPointer: (p) => (cursor = p),
      onClick: (...a) => (held ? (held = false) : onMapClick(...a)),
      onMoveEnd: viewChanged,
      onTurn: (t) => (turn = t),
      onLayerStatus: (id, st) => (layerStatus[id] = st),
    })
    workspace.map = h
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
      workspace.map = undefined
      h.destroy()
    }
  })
</script>

<div class="mapcard surface">
  <div
    class="map"
    class:pan={ui.mapTool === 'pan'}
    class:picking={picker.fill !== null || ui.addByClick || gugik.drawing || !!measure.kind}
    role="application"
    aria-label={T('Mapa. Strzałki przesuwają widok, plus i minus zmieniają skalę. Punkty są też w tabeli punktów.')}
    tabindex="0"
    bind:this={mapEl}
    onpointerdowncapture={press}
    onpointermovecapture={drift}
    onpointerupcapture={release}
    onpointercancelcapture={release}
    oncontextmenu={onMenuKey}
  ></div>
  {#if comparing() && !view3d.open && workspace.map}
    {#await import('./CompareMap.svelte') then { default: CompareMap }}<CompareMap main={workspace.map!} />{/await}
  {/if}
  {#if printing.active}
    <header class="printhead">
      <strong>{printing.title}</strong>
      <span>{printing.date}</span>
      <span>{printing.crs}</span>
      <span>{T('skala {0}', printing.scale)}</span>
      <small>{printing.layers}</small>
    </header>
  {/if}

  {#if !view3d.open}<div class="tl">
    <div class="tlrow">
      {#if !env.phone && !(ui.sidebar && ui.side === 'layers')}
        <button class="layersbtn" title={T('Warstwy mapy w panelu bocznym: kolejność, widoczność, usługi')} onclick={toggleLayersSide}>
          <Icon name="layers" size={18} /> {T('Warstwy')}
        </button>
      {/if}
      <SearchBox />
      {#if env.phone}
        <div class="undo">
          <button aria-label={history.undo ? T('Cofnij: {0}', history.undo) : T('Cofnij')} disabled={!history.undo || history.busy} onclick={() => stepHistory('undo')}><Icon name="undo" size={20} /></button>
          <button aria-label={history.redo ? T('Ponów: {0}', history.redo) : T('Ponów')} disabled={!history.redo || history.busy} onclick={() => stepHistory('redo')}><Icon name="redo" size={20} /></button>
        </div>
      {/if}
    </div>
  </div>{/if}

  {#if view3d.open}
    {#await import('./SceneView.svelte') then { default: SceneView }}<SceneView />{/await}
  {:else}
    <MapTools selected={selectedCount} onclear={clearSelection} />
    <ModeBar map={workspace.map} />
    <NorthButton map={workspace.map} {turn} />
  {/if}

  {#if cursor && !env.phone && !view3d.open}
    <div class="pill cursor" aria-hidden="true">
      <span>X {cursor.x.toFixed(2)}</span>
      <span>Y {cursor.y.toFixed(2)}</span>
      {#if cursorH}<span title={T('Wysokość z {0}', cursorH.layer.name)}>H {cursorH.h.toFixed(2)}</span>{/if}
      {#if cursorGeo}
        <span class="sep"></span>
        <span>B {cursorGeo.lat.toFixed(6)}°</span>
        <span>L {cursorGeo.lon.toFixed(6)}°</span>
      {/if}
    </div>
  {/if}
</div>

<style>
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
  :global(.phone) .mapcard {
    position: fixed;
    inset: 0;
    border: none;
    border-radius: 0;
    box-shadow: none;
  }
  :global(.phone) .tl {
    top: calc(8px + env(safe-area-inset-top));
    left: calc(8px + env(safe-area-inset-left));
    bottom: auto;
    width: calc(100% - 16px - env(safe-area-inset-left) - env(safe-area-inset-right));
  }
  :global(.phone) .tlrow > :global(.search) {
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
  :global(.phone) .map :global(.ol-zoom) {
    display: none;
  }
  :global(.phone) .map :global(.ol-scale-bar) {
    left: calc(12px + var(--cover-left));
    bottom: calc(12px + var(--cover-bottom));
  }
  /* Pasek trybu zajmuje dół mapy. */
  .mapcard:has(> :global(.modebar.touch)) .map :global(.ol-scale-bar) {
    visibility: hidden;
  }
  :global(.phone) .map :global(.ol-attribution) {
    bottom: calc(8px + var(--cover-bottom));
  }
  :global(.landscape) .tl {
    left: calc(8px + var(--cover-left));
    width: min(420px, calc(100% - 16px - var(--cover-left)));
  }

  @media (max-width: 900px) {
    .cursor {
      flex-wrap: wrap;
      max-width: calc(100% - 80px);
      gap: 2px 8px;
      border-radius: 14px;
    }
  }
</style>
