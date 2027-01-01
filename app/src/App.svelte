<script lang="ts">
  // Układ okna: panel boczny z warstwami i tabelą, mapa z oknami narzędzi, wstążka z prawej (na telefonie wysuwany panel), a do tego
  // skróty klawiszowe i zapis stanu. Praca na mapie jest w `workspace.svelte.ts` i `MapPane.svelte`.
  import { applyAccent, watchAccent } from './lib/accent.svelte'
  import { mustAskGpu } from './lib/gpu.svelte'
  import { addressTable } from './lib/pl/addressopen.svelte'
  import { qgis } from './lib/qgisdraft.svelte'
  import { sidesDraft } from './lib/sides.svelte'
  import { T } from './lib/i18n'
  import { onMount, untrack } from 'svelte'
  import Bubbles from './lib/Bubbles.svelte'
  import CalcList from './lib/CalcList.svelte'
  import { coreReady, epsgOf } from './lib/core'
  import { crsLabel as labelOf } from './lib/crs'
  import { addLayer, gml, gpkgDraft, restoreLayers } from './lib/gml.svelte'
  import { postgis } from './lib/postgis.svelte'
  import Icon from './lib/Icon.svelte'
  import IdentifyPanel from './lib/IdentifyPanel.svelte'
  import { newLayer } from './lib/newlayer.svelte'
  import { extracting } from './lib/pl/extract.svelte'
  import { importDraft } from './lib/files.svelte'
  import { catalog, identify, restored } from './lib/layers.svelte'
  import LayerDoc from './lib/LayerDoc.svelte'
  import LayersPanel from './lib/LayersPanel.svelte'
  import MapPane from './lib/MapPane.svelte'
  import { contextMenu } from './lib/menu.svelte'
  import { reload, update, watchUpdates } from './lib/update.svelte'
  import { mapBusy, stopModes } from './lib/modes.svelte'
  import { perfEnabled } from './lib/perf'
  import PhoneShell from './lib/PhoneShell.svelte'
  import {
    addPoints,
    docKey,
    env,
    flushProjectSave,
    layerDoc,
    openSheet,
    openTaskPicker,
    phone,
    picker,
    pointsChanged,
    project,
    saveUi,
    selection,
    setReportSketch,
    settleDocs,
    stepHistory,
    toasts,
    trackProject,
    ui,
    type Sheet,
  } from './lib/project.svelte'
  import { openProjectFile, openStartupProject, saveProjectFile } from './lib/projectfile.svelte'
  import { drop, watchDrops } from './lib/dropfiles.svelte'
  import { converting, gdal } from './lib/gdal.svelte'
  import { packs } from './lib/fieldpack/open.svelte'
  import { prints, webMap } from './lib/print/open.svelte'
  import { restoreRasters } from './lib/raster.svelte'
  import Ribbon from './lib/Ribbon.svelte'
  import { docked } from './lib/ribbontabs.svelte'
  import SidePanel from './lib/SidePanel.svelte'
  import StartSteps from './lib/StartSteps.svelte'
  import TaskPicker from './lib/TaskPicker.svelte'
  import TableDock from './lib/TableDock.svelte'
  import ToolPanel from './lib/ToolPanel.svelte'
  import { view3d } from './lib/view3d.svelte'
  import { flip } from 'svelte/animate'
  import { dur, fadeIn, flipOpts, MOTION, pop, slideFrom, toastIn } from './lib/motion'
  import { changeCrs, closeIdentify, focusGml, workspace, zoomTo, zoomToGml } from './lib/workspace.svelte'

  let coreVersion = $state('')
  /** Okno usług pobiera się przy pierwszym otwarciu i zostaje (pamięta wpisany adres). */
  let catalogUsed = $state(false)
  let importUsed = $state(false)
  let gpkgUsed = $state(false)
  let extractUsed = $state(false)
  $effect(() => {
    if (catalog.tab) catalogUsed = true
    if (importDraft.draft) importUsed = true
    if (extracting.job) extractUsed = true
    if (gpkgDraft.draft) gpkgUsed = true
  })
  // Dołączone pola pilnuje osobny moduł, pobierany dopiero, gdy są jakieś powiązania.
  $effect(() => {
    if (gml.layers.some((l) => l.links.length)) import('./lib/links.svelte')
  })
  const crsLabel = $derived(labelOf(project.crs))
  const epsg = $derived(epsgOf(project.crs))
  /** Poszerzone narzędzie ma okno nad mapą; zwykłe jest kartą panelu z prawej. */
  const toolVisible = $derived(ui.active !== null && !env.phone && !docked())
  $effect(() => {
    void [ui.active, env.phone]
    untrack(settleDocs)
  })

  /** Część mapy zasłonięta przez panel i pasek telefonu. */
  let cover = $state.raw<[number, number, number, number]>([0, 0, 0, 0])
  $effect(() => {
    workspace.map?.setPadding(env.phone ? cover : [0, 0, 0, 0])
    if (workspace.tapped && phone.sheet) {
      workspace.map?.ensureVisible(workspace.tapped)
      workspace.tapped = null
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

  /** Pole, w którym Ctrl+Z cofa wpisany tekst, a nie zmianę projektu. */
  const editable = (t: EventTarget | null) =>
    t instanceof HTMLElement && (t.isContentEditable || (t instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'button'].includes(t.type)) || t instanceof HTMLTextAreaElement)

  // Rysowanie, wskazywanie i widok 3D potrzebują mapy: sama tabela ustępuje jej połowy miejsca.
  $effect(() => {
    if (mapBusy() || view3d.open) untrack(() => ui.tableMode === 'full' && (ui.tableMode = 'half'))
  })

  let work = $state<HTMLElement>()
  /** Przesunięcie okna narzędzia za nagłówek, względem miejsca przy bąbelkach [px]. */
  let shift = $state({ x: 0, y: 0 })
  let win = $state<HTMLElement>()
  function moveWindow(e: PointerEvent) {
    const t = e.target as HTMLElement
    if (e.button !== 0 || !t.closest('header') || t.closest('button, input, select')) return
    e.preventDefault()
    const [box, w] = [work!.getBoundingClientRect(), win!.getBoundingClientRect()]
    const [x0, y0, s0] = [e.clientX, e.clientY, { ...shift }]
    const between = (v: number, a: number, b: number) => Math.min(Math.max(b, a), Math.max(a, v))
    const move = (ev: PointerEvent) => {
      // Nagłówek zawsze zostaje w obszarze roboczym, żeby okna nie zgubić.
      const dx = between(ev.clientX - x0, box.left - w.left, box.right - w.right)
      const dy = between(ev.clientY - y0, box.top - w.top, box.bottom - w.top - 60)
      shift = { x: s0.x + dx, y: s0.y + dy }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true })
  }
  // Inny rozmiar okna programu: przesunięcie mogłoby wypchnąć narzędzie poza widok.
  const recenter = () => (shift = { x: 0, y: 0 })
  $effect(() => void (document.documentElement.dataset.motion = ui.motion))
  $effect(watchAccent)
  $effect(applyAccent)
  // Inny dokument w otwartym oknie: treść pojawia się tak jak nowe okno (samo okno zostaje na miejscu).
  let shownKey = ''
  $effect(() => {
    const key = toolVisible ? docKey(ui.active) : ''
    const was = shownKey
    shownKey = key
    if (!key || !was || key === was || !win || !dur(1)) return
    win.animate([{ opacity: 0.35, transform: 'translateY(4px) scale(0.985)' }, { opacity: 1, transform: 'none' }], { duration: MOTION.base, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
  })
  const share = (v: number) => (ui.mapShare = Math.min(0.85, Math.max(0.15, v)))
  /** Granica z klawiatury: strzałki co 4%, PageUp i PageDown co 15%, Home i End skrajne. */
  function resizeTableByKey(e: KeyboardEvent) {
    const step = { ArrowUp: -0.04, ArrowDown: 0.04, PageUp: -0.15, PageDown: 0.15 }[e.key]
    if (step !== undefined) share(ui.mapShare + step)
    else if (e.key === 'Home') share(0)
    else if (e.key === 'End') share(1)
    else return
    e.preventDefault()
  }
  function startTableResize(e: PointerEvent) {
    e.preventDefault()
    const r = work!.getBoundingClientRect()
    const move = (ev: PointerEvent) => share((ev.clientY - r.top) / r.height)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true })
  }

  $effect(trackProject)
  $effect(saveUi)

  onMount(watchUpdates)
  onMount(watchDrops)
  onMount(() => {
    // Narzędzia pomiarowe w konsoli (tylko z włączonymi pomiarami): `pikieta.project` itd.
    if (perfEnabled) Object.assign(window, { pikieta: { project, selection, addPoints, pointsChanged, gml, addLayer } })
    coreReady.then((v) => {
      coreVersion = v
      Promise.all([restoreLayers(), restoreRasters()]).finally(async () => {
        restored.done = true
        const pts = await openStartupProject()
        if (pts?.length) zoomTo(pts)
      })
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

    return () => {
      window.removeEventListener('pagehide', flushProjectSave)
      document.removeEventListener('visibilitychange', flushHidden)
      document.removeEventListener('focusin', onFocus)
      window.removeEventListener('keydown', onKey)
    }
  })
</script>

<svelte:window onresize={recenter} />

<datalist id="point-ids">
  {#each project.points.slice(0, 2000) as p (p.id)}<option value={p.id}></option>{/each}
</datalist>

<a class="skip-link" href="#workspace">{T('Przejdź do obszaru roboczego')}</a>

<TaskPicker />
{#if importUsed}
  {#await import('./lib/ImportPreview.svelte') then { default: ImportPreview }}<ImportPreview {crsLabel} />{/await}
{/if}
{#if extractUsed}
  {#await import('./lib/pl/ExtractDialog.svelte') then { default: ExtractDialog }}<ExtractDialog />{/await}
{/if}
{#if catalogUsed}
  {#await import('./lib/LayerCatalog.svelte') then { default: LayerCatalog }}<LayerCatalog />{/await}
{/if}
{#if gpkgUsed}
  {#await import('./lib/GpkgDialog.svelte') then { default: GpkgDialog }}<GpkgDialog />{/await}
{/if}
{#if packs.open}
  {#await import('./lib/fieldpack/PackDialog.svelte') then { default: PackDialog }}<PackDialog />{/await}
{/if}
{#if packs.review}
  {#await import('./lib/fieldpack/ReviewDialog.svelte') then { default: ReviewDialog }}<ReviewDialog pack={packs.review} />{/await}
{/if}
{#if webMap.open}
  {#await import('./lib/webmap/WebMapDialog.svelte') then { default: WebMapDialog }}<WebMapDialog />{/await}
{/if}
{#if addressTable.open}
  {#await import('./lib/pl/AddressDialog.svelte') then { default: AddressDialog }}<AddressDialog />{/await}
{/if}
{#if qgis.draft}
  {#await import('./lib/QgisDialog.svelte') then { default: QgisDialog }}<QgisDialog />{/await}
{/if}
{#if sidesDraft.draft}
  {#await import('./lib/SidesDialog.svelte') then { default: SidesDialog }}<SidesDialog />{/await}
{/if}
{#if newLayer.open}
  {#await import('./lib/NewLayerDialog.svelte') then { default: NewLayerDialog }}<NewLayerDialog />{/await}
{/if}
{#if mustAskGpu()}
  {#await import('./lib/GpuAsk.svelte') then { default: GpuAsk }}<GpuAsk />{/await}
{/if}
{#if gdal.open}
  {#await import('./lib/GdalDialog.svelte') then { default: GdalDialog }}<GdalDialog />{/await}
{/if}
{#if postgis.open || postgis.current}
  {#await import('./lib/PostgisDialog.svelte') then { default: PostgisDialog }}<PostgisDialog />{/await}
{/if}
{#if converting.name}
  <div class="convert surface" role="status">
    <span>{T('Zamiana {0} przez GDAL: {1}%', converting.name, converting.percent)}</span>
    <progress max="100" value={converting.percent}></progress>
    <button onclick={() => converting.cancel?.()}>{T('Przerwij')}</button>
  </div>
{/if}
{#if drop.over}
  <div class="dropzone" aria-hidden="true"><div class="surface"><Icon name="download" size={28} /><strong>{T('Upuść plik, żeby go wczytać')}</strong><span>{T('Warstwa, raster, model 3D, skan, wykaz punktów albo projekt')}</span></div></div>
{/if}
{#if prints.open}
  {#await import('./lib/print/PrintEditor.svelte') then { default: PrintEditor }}<PrintEditor />{/await}
{/if}

{#snippet docPane()}
          <ToolPanel
            ready={!!coreVersion}
            {epsg}
            {crsLabel}
            onsketch={(s) => {
              workspace.sketch = s
              setReportSketch(s, crsLabel)
            }}
          />
{/snippet}

{#snippet sheet(kind: Sheet)}
  {#if kind === 'table'}
    <div class="tabledock"><TableDock /></div>
  {:else if kind === 'layers'}
    <div class="sheetpad"><LayersPanel onzoomgml={zoomToGml} /></div>
  {:else if kind === 'calc' && project.calcs.length}
    <div class="sheetpad"><CalcList {coreVersion} /></div>
  {:else if kind === 'menu'}
    <Ribbon {crsLabel} onzoom={zoomTo} onchangecrs={changeCrs} />
  {:else if kind === 'info'}
    <IdentifyPanel onclose={() => openSheet(null)} />
  {:else if layerDoc()}
    <LayerDoc onzoomgml={zoomToGml} onfocusgml={focusGml} />
  {:else if ui.active}
    {@render docPane()}
  {:else}
    <div class="sheetpad scroll"><StartSteps onzoom={zoomTo} /></div>
  {/if}
{/snippet}

<div class="app" class:phone={env.phone} style:--cover-bottom={`${cover[2]}px`} style:--cover-left={`${cover[3]}px`}>
  {#if ui.sidebar && !env.phone}
    {#if env.narrow}<button class="scrim" aria-label={T('Zamknij panel boczny')} onclick={() => (ui.sidebar = false)}></button>{/if}
    <SidePanel {coreVersion} />
  {/if}

  <main id="workspace" tabindex="-1" class="workspace {env.phone ? 'hidden' : ui.tableMode}" class:bubbled={ui.bubbles.length > 0} bind:this={work} style:--map={`${ui.mapShare}fr`} style:--table={`${1 - ui.mapShare}fr`}>
    <MapPane />
    {#if !env.phone}
      {#if ui.tableMode === 'half'}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div
          class="splitter"
          role="separator"
          tabindex="0"
          aria-orientation="horizontal"
          aria-label={T('Granica między mapą a tabelą')}
          aria-valuemin={15}
          aria-valuemax={85}
          aria-valuenow={Math.round(ui.mapShare * 100)}
          onpointerdown={startTableResize}
          onkeydown={resizeTableByKey}
        ></div>
      {/if}
      {#if ui.tableMode === 'hidden'}
        <button class="reopen" in:fadeIn onclick={() => (ui.tableMode = 'half')}><Icon name="table" size={16} /> {T('Pokaż tabelę')}</button>
      {:else}
        <div class="tabledock surface" in:slideFrom={{ side: 'bottom' }}><TableDock /></div>
      {/if}
      {#if toolVisible}
        <div class="window" role="presentation" bind:this={win} in:pop style:translate={`${shift.x}px ${shift.y}px`} onpointerdown={moveWindow} ondblclick={(e) => (e.target as HTMLElement).closest('header') && !(e.target as HTMLElement).closest('button, input') && recenter()}>{@render docPane()}</div>
      {/if}
      <Bubbles />
    {/if}
  </main>

  {#if !env.phone}<Ribbon {crsLabel} onzoom={zoomTo} onchangecrs={changeCrs} tool={docPane} />{/if}

  {#if env.phone}<PhoneShell content={sheet} oncover={(p) => (cover = p)} onclosed={(s) => s === 'info' && closeIdentify()} />{/if}

  {#if contextMenu.now}{#await import('./lib/ContextMenu.svelte') then { default: ContextMenu }}{#if contextMenu.now}<ContextMenu />{/if}{/await}{/if}

  {#if update.state}
    <div class="update" role="alert">
      <span>{update.state === 'new' ? T('Jest nowa wersja Pikiety. Odśwież stronę, żeby wszystkie narzędzia działały; projekt zostaje.') : T('Brak połączenia: nie udało się pobrać tego narzędzia. Spróbuj ponownie, gdy wróci zasięg.')}</span>
      {#if update.state === 'new'}<button class="primary" onclick={reload}>{T('Odśwież')}</button>{/if}
      <button onclick={() => (update.state = null)}>{update.state === 'new' ? T('Później') : T('Zamknij')}</button>
    </div>
  {/if}

  <div class="toasts" role="status" aria-live="polite">
    <!-- Paczka z setką plików daje setkę komunikatów: widać ostatnie. -->
    {#each toasts.slice(-4) as t (t.id)}
      <div class="toast surface" class:error={t.kind === 'error'} in:toastIn out:fadeIn={{ duration: MOTION.fast }} animate:flip={flipOpts()}>
        {#if t.kind === 'error'}<span class="sr-only">{T('Błąd:')} </span>{/if}{t.text}
      </div>
    {/each}
  </div>
</div>

<style>
  .update {
    position: fixed;
    top: calc(12px + env(safe-area-inset-top));
    left: 50%;
    z-index: 80;
    transform: translateX(-50%);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px 10px;
    width: max-content;
    max-width: min(620px, calc(100vw - 24px));
    padding: 10px 14px;
    border-radius: 16px;
    border: 1px solid var(--accent);
    background: var(--menu-bg);
    box-shadow: 0 10px 30px rgb(15 23 42 / 0.3);
    font-size: 0.86rem;
  }
  .update span {
    flex: 1 1 260px;
  }
  .update button {
    min-height: 38px;
    padding: 6px 14px;
    border-radius: 11px;
  }
  .dropzone {
    position: fixed;
    inset: 0;
    z-index: 200;
    display: grid;
    place-items: center;
    /* Zdarzenia zostają przy elementach pod spodem. */
    pointer-events: none;
    background: rgb(0 0 0 / 0.25);
    outline: 3px dashed var(--accent);
    outline-offset: -10px;
  }
  .dropzone div {
    display: grid;
    justify-items: center;
    gap: 6px;
    padding: 22px 34px;
    font-size: 0.88rem;
  }
  .dropzone strong {
    font-size: 1.05rem;
  }
  .convert {
    position: fixed;
    left: 50%;
    bottom: 24px;
    z-index: 60;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 16px;
    transform: translateX(-50%);
    font-size: 0.88rem;
  }
  /* Trzy kolumny: panel boczny, mapa, wstążka z narzędziami. */
  .app {
    display: flex;
    gap: 8px;
    height: 100dvh;
    padding: 8px;
    /* `clip` nie przewija się nawet programowo (fokus, scrollIntoView). */
    overflow: hidden;
    overflow: clip;
  }
  .workspace {
    flex: 1;
  }
  .workspace {
    position: relative;
    display: grid;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    min-width: 0;
    min-height: 0;
  }
  .workspace.half {
    grid-template-rows: minmax(0, var(--map)) 8px minmax(0, var(--table));
  }
  /* Mapa zostaje w pamięci, więc wraca w tym samym miejscu. */
  .workspace.full > :global(.mapcard) {
    display: none;
  }
  /* Okno poszerzonego narzędzia: od lewej krawędzi mapy do bąbelków, nad mapą i tabelą. */
  .window {
    position: absolute;
    top: 10px;
    right: 70px;
    z-index: 6;
    /* Kolumna, a nie siatka: długa treść ma się przewijać w środku, zamiast wydłużać okno. */
    display: flex;
    flex-direction: column;
    min-width: 0;
    left: 10px;
    max-height: calc(100% - 20px);
  }
  .window > :global(.tool > header) {
    cursor: move;
    touch-action: none;
    user-select: none;
  }
  .window > :global(.tool) {
    background: var(--menu-bg);
    box-shadow: 0 10px 34px rgb(15 23 42 / 0.28);
  }
  /* Sama tabela: bąbelki mają własny pasek, żeby nie zasłaniały kolumn. */
  .workspace.full.bubbled {
    padding-right: 62px;
  }
  .reopen {
    position: absolute;
    /* Między paskiem współrzędnych a przyciskiem źródeł mapy. */
    right: 60px;
    bottom: 10px;
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 14px;
    border-color: var(--glass-edge);
    background: var(--menu-bg);
    box-shadow: 0 6px 18px var(--glass-shadow);
    font-size: 0.82rem;
  }

  @media (max-width: 1280px) {
    .reopen {
      bottom: 54px;
    }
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
    grid-template: auto 1fr / minmax(0, 1fr);
    gap: 6px;
    min-height: 0;
    padding: 10px 12px;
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
  .workspace:focus {
    outline: none;
  }
  .splitter:focus-visible::after,
  .splitter:hover::after {
    background: var(--accent);
  }

  /* Telefon: mapa na cały ekran, reszta w wysuwanym panelu (PhoneShell). */
  .app.phone {
    display: block;
    padding: 0;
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
  .sheetpad.scroll {
    overflow: auto;
  }
  .phone .tabledock,
  .tabledock:not(.surface) {
    padding: 0 10px 10px;
  }
  @media (max-width: 900px) {
    .app {
      padding: 6px;
      gap: 6px;
    }
    .app > :global(.sidebar) {
      position: fixed;
      top: 6px;
      bottom: 6px;
      left: 6px;
      z-index: 31;
      width: min(var(--side-width), calc(100vw - 48px));
    }
  }
</style>
