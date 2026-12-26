<script lang="ts">
  // Panel boczny na komputerze: u góry historia obliczeń albo warstwy, pod nimi właściwości warstwy i informacje o klikniętym obiekcie.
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
  import { fadeIn, segmented, slideFrom } from './motion'
  import { closeIdentify, focusGml, zoomTo, zoomToGml } from './workspace.svelte'

  let { coreVersion }: { coreVersion: string } = $props()

  let box = $state<HTMLElement>()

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
  transition:slideFrom|global={{ side: 'left' }}
  class="sidebar"
  class:split={ui.props}
  aria-label={ui.side === 'layers' ? T('Warstwy mapy') : T('Historia obliczeń')}
  bind:this={box}
  style:--a={`${ui.sideSplit}fr`}
  style:--b={`${1 - ui.sideSplit}fr`}
  style:--side-width={`${ui.sideWidth}px`}
>
  <div class="upper surface">
    <div class="sidetabs segmented" role="tablist" aria-label={T('Panel boczny')} use:rovingKeys use:segmented>
      <button role="tab" aria-selected={ui.side === 'layers'} tabindex={ui.side === 'layers' ? 0 : -1} class:on={ui.side === 'layers'} onclick={() => (ui.side = 'layers')}>
        <Icon name="layers" size={15} /> {T('Warstwy')}
      </button>
      <button role="tab" aria-selected={ui.side === 'history'} tabindex={ui.side === 'history' ? 0 : -1} class:on={ui.side === 'history'} onclick={() => (ui.side = 'history')}>
        <Icon name="clock" size={15} /> {T('Historia')}
      </button>
    </div>
    {#key ui.side}<div class="pane" in:fadeIn>{#if ui.side === 'layers'}<LayersPanel onzoomgml={zoomToGml} />{:else}<CalcList {coreVersion} />{/if}</div>{/key}
  </div>

  {#if ui.props}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div class="grip h" role="separator" tabindex="0" aria-orientation="horizontal" aria-label={T('Granica między warstwami a właściwościami')} aria-valuemin={15} aria-valuemax={85} aria-valuenow={Math.round(ui.sideSplit * 100)} onpointerdown={(e) => drag(e, 'split')} onkeydown={(e) => keys(e, 'split')}></div>
    <div class="lower surface" class:bare={identify.items.length > 0} in:fadeIn>
      <!-- Okno informacji ma własny nagłówek. -->
      {#if !identify.items.length}<div class="head">
        <h2><Icon name="info" size={15} /> {T('Właściwości')}</h2>
        <button class="ib" title={T('Zwiń właściwości')} aria-label={T('Zwiń właściwości')} onclick={() => (ui.props = false)}><Icon name="chevronDown" size={15} /></button>
      </div>{/if}
      {#key identify.items.length ? 'info' : (layerDoc()?.id ?? '')}<div class="content" in:fadeIn>
        {#if identify.items.length}
          <IdentifyPanel onclose={closeIdentify} />
        {:else if layerDoc()}
          <LayerDoc onzoomgml={zoomToGml} onfocusgml={focusGml} />
        {:else}
          <div class="start"><StartSteps onzoom={zoomTo} /></div>
        {/if}
      </div>{/key}
    </div>
  {:else}
    <button class="reopen surface" in:fadeIn onclick={() => (ui.props = true)}><Icon name="info" size={16} /> {T('Właściwości')}</button>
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
    grid-template-rows: minmax(0, var(--a)) 8px minmax(0, var(--b));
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
  .lower.bare {
    grid-template-rows: minmax(0, 1fr);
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
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: 0.85rem;
    font-weight: 650;
  }
  h2 :global(svg) {
    color: var(--accent);
  }
  .sidetabs button {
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
  .sidetabs button.on {
    background: var(--surface);
    box-shadow: 0 1px 3px rgb(15 23 42 / 0.15);
    font-weight: 650;
  }
  .sidetabs button.on :global(svg) {
    color: var(--accent);
  }
  /* Karta panelu (warstwy albo historia): wypełnia resztę górnej części jak wcześniej jej treść. */
  .pane {
    display: grid;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    min-width: 0;
    min-height: 0;
  }
  .content {
    display: grid;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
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
