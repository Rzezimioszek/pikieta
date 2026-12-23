<script lang="ts">
  // Panel boczny na komputerze: u góry historia obliczeń albo warstwy, pod nimi właściwości i tabela atrybutów.
  import { T } from './i18n'
  import { rovingKeys } from './a11y'
  import CalcList from './CalcList.svelte'
  import Icon from './Icon.svelte'
  import IdentifyPanel from './IdentifyPanel.svelte'
  import LayerDoc from './LayerDoc.svelte'
  import { identify } from './layers.svelte'
  import LayersPanel from './LayersPanel.svelte'
  import { layerDoc, ui } from './project.svelte'
  import StartSteps from './StartSteps.svelte'
  import TableDock from './TableDock.svelte'
  import { closeIdentify, focusGml, zoomTo, zoomToGml } from './workspace.svelte'

  let { coreVersion }: { coreVersion: string } = $props()

  let box = $state<HTMLElement>()
  const showTable = $derived(ui.lower === 'table' && !ui.wideTable)

  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
  const maxWidth = () => Math.max(320, Math.round(window.innerWidth * 0.6))

  /** Przeciąganie granicy: `split` między częściami panelu, `width` jego szerokość. */
  function drag(e: PointerEvent, kind: 'split' | 'width') {
    e.preventDefault()
    const r = box!.getBoundingClientRect()
    const move = (ev: PointerEvent) => {
      if (kind === 'width') ui.sideWidth = Math.round(clamp(ev.clientX - r.left, 240, maxWidth()))
      else ui.sideSplit = clamp((ev.clientY - r.top) / r.height, 0.15, 0.85)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true })
  }
  function keys(e: KeyboardEvent, kind: 'split' | 'width') {
    const d = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key]
    if (!d) return
    e.preventDefault()
    if (kind === 'width') ui.sideWidth = clamp(ui.sideWidth + 24 * d, 240, maxWidth())
    else ui.sideSplit = clamp(ui.sideSplit + 0.04 * d, 0.15, 0.85)
  }
</script>

<aside
  class="sidebar"
  class:split={ui.table}
  aria-label={ui.side === 'layers' ? T('Warstwy mapy') : T('Historia obliczeń')}
  bind:this={box}
  style:--split={ui.sideSplit}
  style:--side-width={`${ui.sideWidth}px`}
>
  <div class="upper surface">
    <div class="sidetabs" role="tablist" aria-label={T('Panel boczny')} use:rovingKeys>
      <button role="tab" aria-selected={ui.side === 'layers'} tabindex={ui.side === 'layers' ? 0 : -1} class:on={ui.side === 'layers'} onclick={() => (ui.side = 'layers')}>
        <Icon name="layers" size={15} /> {T('Warstwy')}
      </button>
      <button role="tab" aria-selected={ui.side === 'history'} tabindex={ui.side === 'history' ? 0 : -1} class:on={ui.side === 'history'} onclick={() => (ui.side = 'history')}>
        <Icon name="clock" size={15} /> {T('Historia')}
      </button>
    </div>
    {#if ui.side === 'layers'}<LayersPanel onzoomgml={zoomToGml} />{:else}<CalcList {coreVersion} />{/if}
  </div>

  {#if ui.table}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div class="grip h" role="separator" tabindex="0" aria-orientation="horizontal" aria-label={T('Granica między warstwami a tabelą')} aria-valuemin={15} aria-valuemax={85} aria-valuenow={Math.round(ui.sideSplit * 100)} onpointerdown={(e) => drag(e, 'split')} onkeydown={(e) => keys(e, 'split')}></div>
    <div class="lower surface">
      <div class="sidetabs">
        <div class="pair" role="tablist" aria-label={T('Właściwości i tabela')} use:rovingKeys>
          <button role="tab" aria-selected={!showTable} tabindex={showTable ? -1 : 0} class:on={!showTable} onclick={() => (ui.lower = 'props')}><Icon name="info" size={15} /> {T('Właściwości')}</button>
          <button role="tab" aria-selected={showTable} tabindex={showTable ? 0 : -1} class:on={showTable} onclick={() => ((ui.lower = 'table'), (ui.wideTable = false))}><Icon name="table" size={15} /> {T('Tabela')}</button>
        </div>
        <button class="ib" class:on={ui.wideTable} aria-pressed={ui.wideTable} title={ui.wideTable ? T('Tabela z powrotem w panelu bocznym') : T('Tabela na całą szerokość pod mapą')} aria-label={T('Tabela pod mapą')} onclick={() => ((ui.wideTable = !ui.wideTable), (ui.lower = ui.wideTable ? 'props' : 'table'))}><Icon name="split" size={15} /></button>
        <button class="ib" title={T('Zwiń dolną część panelu')} aria-label={T('Zwiń dolną część panelu')} onclick={() => (ui.table = false)}><Icon name="chevronDown" size={15} /></button>
      </div>
      <div class="content" class:table={showTable}>
        {#if showTable}
          <div class="tabledock"><TableDock /></div>
        {:else if identify.items.length}
          <IdentifyPanel onclose={closeIdentify} />
        {:else if layerDoc()}
          <LayerDoc onzoomgml={zoomToGml} onfocusgml={focusGml} />
        {:else}
          <div class="start"><StartSteps onzoom={zoomTo} /></div>
        {/if}
      </div>
    </div>
  {:else}
    <button class="reopen surface" onclick={() => (ui.table = true)}><Icon name="table" size={16} /> {T('Właściwości i tabela')}</button>
  {/if}

  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div class="grip v" role="separator" tabindex="0" aria-orientation="vertical" aria-label={T('Szerokość panelu bocznego')} aria-valuemin={240} aria-valuemax={maxWidth()} aria-valuenow={ui.sideWidth} onpointerdown={(e) => drag(e, 'width')} onkeydown={(e) => keys(e, 'width')}></div>
</aside>

<style>
  .sidebar {
    position: relative;
    flex: none;
    display: grid;
    grid-template: 1fr auto / minmax(0, 1fr);
    gap: 8px;
    width: var(--side-width);
    min-height: 0;
  }
  .sidebar.split {
    grid-template-rows: minmax(0, calc(var(--split) * 1fr)) 8px minmax(0, calc((1 - var(--split)) * 1fr));
    gap: 0;
  }
  .upper,
  .lower {
    display: grid;
    grid-template: auto minmax(0, 1fr) / minmax(0, 1fr);
    gap: 10px;
    min-width: 0;
    min-height: 0;
    padding: 10px 12px 12px;
  }
  .lower {
    padding-bottom: 4px;
  }
  .sidetabs {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 3px;
    border-radius: 12px;
    background: var(--field-bg);
    border: 1px solid var(--field-edge);
  }
  .pair {
    flex: 1;
    display: flex;
    gap: 4px;
    min-width: 0;
  }
  .sidetabs button:not(.ib) {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-width: 0;
    padding: 5px 8px;
    border: none;
    border-radius: 9px;
    background: none;
    font-size: 0.85rem;
    font-weight: 500;
  }
  .sidetabs button.on:not(.ib) {
    background: var(--surface);
    box-shadow: 0 1px 3px rgb(15 23 42 / 0.15);
    font-weight: 650;
  }
  .sidetabs button.on :global(svg) {
    color: var(--accent);
  }
  .content {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
  .content > :global(.identify) {
    width: auto;
    padding: 2px;
    border: none;
    box-shadow: none;
    background: none;
  }
  .start {
    overflow: auto;
    padding-bottom: 10px;
  }
  .tabledock {
    display: grid;
    grid-template: auto minmax(0, 1fr) / minmax(0, 1fr);
    gap: 6px;
    min-width: 0;
    min-height: 0;
    padding-bottom: 6px;
  }
  /* W wąskim panelu narzędzia tabeli i szukanie są w osobnych wierszach, a nazwę pokazuje karta. */
  .tabledock :global(.tframe .bar) {
    flex-wrap: wrap;
  }
  .tabledock :global(.tframe .bar > .name) {
    display: none;
  }
  .tabledock :global(.tframe .search) {
    max-width: none;
  }
  .tabledock :global(.tframe .tools) {
    max-width: 100%;
  }
  .grip {
    position: relative;
    touch-action: none;
  }
  .grip.h {
    cursor: row-resize;
  }
  .grip.v {
    position: absolute;
    top: 0;
    bottom: 0;
    right: -8px;
    width: 8px;
    cursor: col-resize;
  }
  .grip::after {
    content: '';
    position: absolute;
    inset: 0;
    margin: auto;
    width: 44px;
    height: 4px;
    border-radius: 2px;
    background: var(--field-edge);
  }
  .grip.v::after {
    width: 4px;
    height: 44px;
  }
  .grip:is(:hover, :focus-visible)::after {
    background: var(--accent);
  }
  .reopen {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 8px 12px;
    font-size: 0.85rem;
  }
</style>
