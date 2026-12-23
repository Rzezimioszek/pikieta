<script lang="ts">
  // Układ okna: wstążka, panel boczny, mapa, narzędzie i tabele (na telefonie wysuwany panel), a do tego
  // skróty klawiszowe i zapis stanu. Praca na mapie jest w `workspace.svelte.ts` i `MapPane.svelte`.
  import { T } from './lib/i18n'
  import { onMount, untrack } from 'svelte'
  import { rovingKeys } from './lib/a11y'
  import CalcList from './lib/CalcList.svelte'
  import { coreReady, epsgOf } from './lib/core'
  import { crsLabel as labelOf } from './lib/crs'
  import { addLayer, gml, restoreLayers } from './lib/gml.svelte'
  import GpkgDialog from './lib/GpkgDialog.svelte'
  import { postgis } from './lib/postgis.svelte'
  import Icon from './lib/Icon.svelte'
  import IdentifyPanel from './lib/IdentifyPanel.svelte'
  import { newLayer } from './lib/newlayer.svelte'
  import ImportPreview from './lib/ImportPreview.svelte'
  import LayerCatalog from './lib/LayerCatalog.svelte'
  import { identify, restored } from './lib/layers.svelte'
  import LayersPanel from './lib/LayersPanel.svelte'
  import MapPane from './lib/MapPane.svelte'
  import { stopModes } from './lib/modes.svelte'
  import { perfEnabled } from './lib/perf'
  import PhoneShell from './lib/PhoneShell.svelte'
  import {
    addPoints,
    env,
    flushProjectSave,
    openSheet,
    openTaskPicker,
    phone,
    picker,
    pointsChanged,
    project,
    saveUi,
    selection,
    setReportSketch,
    stepHistory,
    toasts,
    trackProject,
    ui,
    type Sheet,
  } from './lib/project.svelte'
  import { openProjectFile, openStartupProject, saveProjectFile } from './lib/projectfile.svelte'
  import { converting } from './lib/gdal.svelte'
  import { prints } from './lib/print/open.svelte'
  import { restoreRasters } from './lib/raster.svelte'
  import Ribbon from './lib/Ribbon.svelte'
  import TableDock from './lib/TableDock.svelte'
  import TaskPicker from './lib/TaskPicker.svelte'
  import ToolPanel from './lib/ToolPanel.svelte'
  import { changeCrs, closeIdentify, focusGml, workspace, zoomTo, zoomToGml } from './lib/workspace.svelte'

  let coreVersion = $state('')
  const crsLabel = $derived(labelOf(project.crs))
  const epsg = $derived(epsgOf(project.crs))
  /** Panel narzędzia: zawsze w podziale i pełnym ekranie, w trybie mapy z otwartym dokumentem albo
   *  z paskiem startowym, dopóki w projekcie nie ma żadnego obliczenia. */
  const toolVisible = $derived(ui.view !== 'map' || ui.active !== null || project.calcs.length === 0)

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

  $effect(trackProject)
  $effect(saveUi)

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

<datalist id="point-ids">
  {#each project.points.slice(0, 2000) as p (p.id)}<option value={p.id}></option>{/each}
</datalist>

<a class="skip-link" href="#workspace">{T('Przejdź do obszaru roboczego')}</a>

<TaskPicker />
<ImportPreview {crsLabel} />
<LayerCatalog />
<GpkgDialog />
{#if newLayer.open}
  {#await import('./lib/NewLayerDialog.svelte') then { default: NewLayerDialog }}<NewLayerDialog />{/await}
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
            onzoomgml={zoomToGml}
            onfocusgml={focusGml}
            onzoom={zoomTo}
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
  {:else}
    {@render docPane()}
  {/if}
{/snippet}

<div class="app" class:phone={env.phone} style:--cover-bottom={`${cover[2]}px`} style:--cover-left={`${cover[3]}px`}>
  {#if !env.phone}<Ribbon {crsLabel} onzoom={zoomTo} onchangecrs={changeCrs} />{/if}

  <div class="main" class:with-sidebar={ui.sidebar && !env.phone}>
    {#if ui.sidebar && !env.phone}
      {#if env.narrow}<button class="scrim" aria-label={T('Zamknij panel boczny')} onclick={() => (ui.sidebar = false)}></button>{/if}
      <aside class="sidebar surface" aria-label={ui.side === 'layers' ? T('Warstwy mapy') : T('Historia obliczeń')}>
        <div class="sidetabs" role="tablist" aria-label={T('Panel boczny')} use:rovingKeys>
          <button role="tab" aria-selected={ui.side === 'history'} tabindex={ui.side === 'history' ? 0 : -1} class:on={ui.side === 'history'} onclick={() => (ui.side = 'history')}>
            <Icon name="menu" size={15} /> {T('Historia')}
          </button>
          <button role="tab" aria-selected={ui.side === 'layers'} tabindex={ui.side === 'layers' ? 0 : -1} class:on={ui.side === 'layers'} onclick={() => (ui.side = 'layers')}>
            <Icon name="layers" size={15} /> {T('Warstwy')}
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
        <MapPane {toolVisible} />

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
          aria-label={T('Wysokość tabeli')}
          aria-valuemin={120}
          aria-valuemax={tableMax()}
          aria-valuenow={ui.tableHeight}
          onpointerdown={startTableResize}
          onkeydown={resizeTableByKey}
        ></div>
        <div class="tabledock surface">
          <TableDock />
        </div>
      {:else}
        <button class="reopen" onclick={() => (ui.table = true)}><Icon name="table" size={16} /> {T('Tabela punktów ({0})', project.points.length)}</button>
      {/if}
    </main>
  </div>

  {#if env.phone}<PhoneShell content={sheet} oncover={(p) => (cover = p)} onclosed={(s) => s === 'info' && closeIdentify()} />{/if}

  <div class="toasts" role="status" aria-live="polite">
    {#each toasts as t (t.id)}
      <div class="toast surface" class:error={t.kind === 'error'}>
        {#if t.kind === 'error'}<span class="sr-only">{T('Błąd:')} </span>{/if}{t.text}
      </div>
    {/each}
  </div>
</div>

<style>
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
  .phone .tabledock,
  .tabledock:not(.surface) {
    padding: 0 10px 10px;
  }
  .top.view-calc > :global(.mapcard) {
    display: none;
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
  }
</style>
