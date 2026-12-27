<script lang="ts">
  // Rysowanie i edycja na telefonie: dwa rzędy przycisków nad dolnym paskiem, a reszta (narzędzia, wymiary,
  // przyciąganie) w rozwijanej części, żeby mapa została odsłonięta.
  import { T } from './i18n'
  import CadParams from './CadParams.svelte'
  import { MODES, SNAPS, type shapesOf, type opsOf } from './editlists'
  import Icon from './Icon.svelte'
  import type { MapHandle } from './mapapi'
  import type { GmlLayer } from './gml.svelte'
  import { cad, drawHeight, editTools, editing, pickOp, pickShape, precise, stopEditing, wantsZ } from './geomedit.svelte'
  import PreciseBar from './PreciseBar.svelte'
  import { ui } from './project.svelte'

  interface Props {
    map: MapHandle | undefined
    layer: GmlLayer
    shapes: ReturnType<typeof shapesOf>
    ops: ReturnType<typeof opsOf>
    hint: string
    onfinish: () => void
    onremove: () => void
  }
  let { map, layer, shapes, ops, hint, onfinish, onremove }: Props = $props()

  const drawing = $derived(!!editing.draw)
  let open = $state<'tools' | 'size' | 'snap' | null>(null)
  const toggle = (k: typeof open) => (open = open === k ? null : k)

  const now = $derived((cad.op && ops.find(([k]) => k === cad.op)) || shapes.find(([k]) => k === cad.shape) || (['', 'pointAdd', T('Punkt'), ''] as const))
  const vertices = $derived(drawing && !cad.op && editing.draw !== 'Point' && ['polyline', 'polygon', 'arc'].includes(cad.shape))
  // Wymiary dotyczą rysowania, a nie zmiany obiektów.
  $effect(() => {
    if ((open === 'size' && (cad.op || !drawing)) || (open === 'tools' && !drawing)) open = null
  })
  function choose(act: () => void) {
    act()
    open = null
  }

  /** Skala, współrzędne i północ stają nad zwiniętym paskiem; rozwinięta część na chwilę je zasłania. */
  let height = $state(0)
  $effect(() => {
    if (!open) document.documentElement.style.setProperty('--edit-bar', `${height + 6}px`)
  })
  $effect(() => () => document.documentElement.style.removeProperty('--edit-bar'))
</script>

{#snippet tile(icon: (typeof MODES)[0][1], label: string, on: boolean, act: () => void)}
  <button class="tile" class:on aria-pressed={on} onclick={act}><Icon name={icon} size={18} /><span>{label}</span></button>
{/snippet}

<div class="editbar phonebar" role="toolbar" aria-label={drawing ? T('Rysowanie obiektu') : T('Edycja geometrii')} bind:offsetHeight={height}>
  {#if open === 'tools'}
    <div class="more">
      {#if shapes.length}
        <div class="tiles" role="group" aria-label={T('Kształt')}>
          {#each shapes as [k, icon, label] (k)}{@render tile(icon, label, !cad.op && cad.shape === k, () => choose(() => pickShape(k)))}{/each}
        </div>
      {/if}
      {#if ops.length}
        <p>{T('Zmiana obiektów')}</p>
        <div class="tiles" role="group" aria-label={T('Zmiana obiektów')}>
          {#each ops as [k, icon, label] (k)}{@render tile(icon, label, cad.op === k, () => choose(() => pickOp(k)))}{/each}
        </div>
      {/if}
    </div>
  {:else if open === 'snap'}
    <div class="more checks">
      <label class="main"><input type="checkbox" bind:checked={editTools.snap} /> {T('Przyciąganie')}</label>
      {#each SNAPS as [k, label] (k)}
        <label><input type="checkbox" value={k} bind:group={ui.snaps} disabled={!editTools.snap} /> {label}</label>
      {/each}
      {#if !drawing}
        <label class="main">
          {T('Wspólne')}
          <select bind:value={ui.shared}>
            <option value="layer">{T('w tej warstwie')}</option>
            <option value="all">{T('we wszystkich widocznych warstwach')}</option>
            <option value="off">{T('bez zmian u sąsiadów')}</option>
          </select>
        </label>
      {/if}
    </div>
  {/if}
  {#if drawing && !cad.op}
    <!-- Ukryta, a nie usunięta: wybrany kierunek i kąt obowiązują także po zwinięciu. -->
    <div class="more size" hidden={open !== 'size'}>
      <PreciseBar {map} point={editing.draw === 'Point'} corners={cad.shape === 'rectangle' && editing.draw === 'Polygon'} {onfinish} />
      {#if wantsZ(layer)}
        <label class="height">
          {T('Wysokość wierzchołków')}
          <select bind:value={drawHeight.from}>
            <option value="raster">{T('z rastra (NMT)')}</option>
            <option value="value">{T('stała')}</option>
          </select>
          {#if drawHeight.from === 'value'}<input type="number" inputmode="decimal" step="any" aria-label={T('Wysokość [m]')} bind:value={drawHeight.value} />{/if}
        </label>
      {/if}
    </div>
  {/if}

  <p class="name" title={layer.name} role={hint ? 'status' : undefined}>{hint || layer.name}</p>
  {#if cad.op && drawing}<div class="params"><CadParams /></div>{/if}

  <div class="row">
    {#if drawing}
      <button class="grow" aria-expanded={open === 'tools'} onclick={() => toggle('tools')}><Icon name={now[1]} size={18} /> <span>{now[2]}</span> <Icon name={open === 'tools' ? 'chevronDown' : 'chevronUp'} size={14} /></button>
      {#if !cad.op}<button class="grow" class:set={precise.step > 0} aria-expanded={open === 'size'} onclick={() => toggle('size')}><Icon name="ruler" size={18} /> <span>{T('Wymiary')}</span> <Icon name={open === 'size' ? 'chevronDown' : 'chevronUp'} size={14} /></button>{/if}
    {:else}
      {#each MODES as [m, icon, label] (m)}{@render tile(icon, label, editTools.mode === m, () => (editTools.mode = m))}{/each}
    {/if}
    <button class="icon" class:set={editTools.snap} aria-expanded={open === 'snap'} aria-label={T('Przyciąganie')} title={T('Do czego przyciągać')} onclick={() => toggle('snap')}><Icon name="pin" size={20} /></button>
  </div>
  <div class="row">
    {#if vertices}
      <button class="icon" aria-label={T('Cofnij wierzchołek')} title={T('Cofnij wierzchołek')} onclick={() => map?.undoVertex()}><Icon name="undo" size={20} /></button>
      {#if cad.shape !== 'arc'}<button class="primary grow" onclick={onfinish}><Icon name="check" size={18} /> <span>{T('Zakończ obiekt')}</span></button>{/if}
    {:else if !drawing}
      <button class="icon danger" aria-label={T('Usuń obiekt')} title={T('Usuń obiekt')} onclick={onremove}><Icon name="trash" size={20} /></button>
    {/if}
    <button class="grow" class:primary={!vertices} onclick={stopEditing}><span>{drawing ? T('Koniec rysowania') : T('Zakończ edycję')}</span></button>
  </div>
</div>

<style>
  .phonebar {
    position: absolute;
    z-index: 5;
    left: calc(8px + var(--cover-left, 0px));
    right: 8px;
    bottom: calc(8px + var(--cover-bottom, 0px));
    display: grid;
    gap: 6px;
    max-width: 520px;
    margin: 0 auto;
    padding: 6px 8px 8px;
    border-radius: 16px;
    border: 1px solid var(--accent);
    background: var(--menu-bg);
    box-shadow: 0 6px 18px var(--glass-shadow);
    font-size: 0.82rem;
  }
  p {
    margin: 0;
    font-size: 0.74rem;
    color: var(--ink-soft);
  }
  .name {
    overflow: hidden;
    padding: 0 4px;
    text-align: center;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name[role] {
    white-space: normal;
    color: var(--ink);
  }
  .row {
    display: flex;
    gap: 6px;
    min-width: 0;
  }
  button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-width: 0;
    min-height: 44px;
    padding: 4px 8px;
    border-radius: 11px;
    font-size: inherit;
    line-height: 1.15;
    white-space: normal;
  }
  .grow,
  .row > .tile {
    flex: 1 1 0;
  }
  .grow span {
    min-width: 0;
    white-space: normal;
  }
  .icon {
    flex: none;
    width: 46px;
    padding: 0;
  }
  .set {
    color: var(--accent);
    border-color: var(--accent);
  }
  .danger {
    color: var(--danger);
  }
  .tile {
    flex-direction: column;
    gap: 3px;
    padding: 5px 4px;
    font-size: 0.74rem;
  }
  .on {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--on-accent);
  }
  .more {
    display: grid;
    gap: 6px;
    max-height: 40dvh;
    overflow-y: auto;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--field-edge);
  }
  .more[hidden] {
    display: none;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
    gap: 5px;
  }
  .checks {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .checks label {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    min-height: 34px;
  }
  .checks .main {
    grid-column: 1 / -1;
  }
  .checks select {
    flex: 1;
    min-width: 0;
  }
  .params {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px 12px;
  }
  /* Dwa pola obok siebie, listy i przycisk na całą szerokość. */
  .size :global(.line) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
  .size :global(:is(.line > select, .line > button)) {
    grid-column: 1 / -1;
    justify-content: center;
    width: 100%;
    min-height: 40px;
  }
  .size :global(.line label) {
    display: grid;
    gap: 2px;
    min-width: 0;
    font-size: 0.74rem;
  }
  .size :global(.line label:has(input[type='checkbox'], select)) {
    grid-column: 1 / -1;
    display: flex;
    gap: 8px;
  }
  .size :global(.line label :is(input:not([type='checkbox']), select)) {
    width: 100%;
    min-width: 0;
  }
  .height {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 0.74rem;
  }
  .height > * {
    flex: 1 1 110px;
    min-width: 0;
  }
</style>
