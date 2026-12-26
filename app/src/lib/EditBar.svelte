<script lang="ts">
  // Pasek edycji na mapie. Na telefonie ma wszystkie narzędzia, a poza nim pojawia się tylko przy zwiniętej karcie
  // „Edycja”: powrót do narzędzi i zakończenie.
  import { T } from './i18n'
  import CadParams from './CadParams.svelte'
  import { MODES, opHint, opsOf, shapesOf, SNAPS } from './editlists'
  import Icon from './Icon.svelte'
  import type { MapHandle } from './mapapi'
  import { deleteFeatures, findLayer, gmlSelection } from './gml.svelte'
  import { cad, drawHeight, editTools, editing, pickOp, pickShape, shapeKind, stopEditing, wantsZ } from './geomedit.svelte'
  import { history } from './history.svelte'
  import PreciseBar from './PreciseBar.svelte'
  import { env, notify, stepHistory, ui } from './project.svelte'
  import { contextTab, openContext } from './ribbontabs.svelte'

  let { map }: { map: MapHandle | undefined } = $props()

  const layer = $derived(editing.layer ? findLayer(editing.layer) : undefined)
  const drawing = $derived(!!editing.draw)
  /** Rodzaj warstwy z chwili rozpoczęcia rysowania: sam wybór wieloboku nie zabiera linii z listy. */
  const base = $derived(cad.base === 'Point' ? null : cad.base)
  const SHAPES = $derived(layer ? shapesOf(layer, base, !editing.cls) : [])
  const OPS_HERE = $derived(editing.cls && layer ? opsOf(layer, base) : [])
  /** Poza telefonem wszystko jest na karcie „Edycja” wstążki; pasek na mapie tylko wtedy, gdy jej nie widać. */
  const full = $derived(env.phone)
  const tab = $derived(contextTab() === 'edit' && !ui.ribbonCollapsed)
  // Kształt innego rodzaju niż rysowana geometria (po przejściu do innej warstwy) wraca do zwykłego.
  $effect(() => {
    if (!editing.draw || editing.draw === 'Point') return
    if (shapeKind(cad.shape) !== editing.draw || !SHAPES.some(([k]) => k === cad.shape)) cad.shape = editing.draw === 'Polygon' ? 'polygon' : 'polyline'
  })

  const hint = $derived(layer ? opHint(layer) : '')
  let choosing = $state(false)

  function finish() {
    if (map && !map.finishDrawing()) notify(T('Za mało wierzchołków: linia potrzebuje dwóch, wielobok trzech.'), 'error')
  }
  async function remove() {
    const [l, n] = [layer, editing.feature]
    if (!l || n < 0) return
    stopEditing()
    gmlSelection.clear()
    await deleteFeatures(l, [n])
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (full || tab || !drawing || cad.op || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('input, select, textarea, button, dialog')) return
    if (e.key === 'Enter') finish()
    else if (e.key === 'Backspace') map?.undoVertex()
  }}
/>

{#if layer && (full || !tab)}
  <div class="editbar" class:touch={env.touch || env.phone} role="toolbar" aria-label={drawing ? T('Rysowanie obiektu') : T('Edycja geometrii')}>
    <span class="name" title={layer.name}><Icon name="pencil" size={15} /> {drawing ? (cad.op ? T('Edycja') : T('Nowy obiekt')) : T('Edycja')}: {layer.name}</span>
    {#if drawing}
      {#if full && SHAPES.length}
        <div class="seg" role="group" aria-label={T('Kształt')}>
          {#each SHAPES as [k, icon, label, title] (k)}
            <button aria-pressed={!cad.op && cad.shape === k} class:on={!cad.op && cad.shape === k} {title} onclick={() => pickShape(k)}><Icon name={icon} size={16} /> {label}</button>
          {/each}
        </div>
      {/if}
      {#if full && OPS_HERE.length}
        <span class="sep" aria-hidden="true"></span>
        <div class="seg" role="group" aria-label={T('Zmiana obiektów')}>
          {#each OPS_HERE as [k, icon, label, title] (k)}
            <button aria-pressed={cad.op === k} class:on={cad.op === k} {title} onclick={() => pickOp(k)}><Icon name={icon} size={16} /> {label}</button>
          {/each}
        </div>
      {/if}
      {#if full}<CadParams />{/if}
      {#if !cad.op && ['polyline', 'polygon', 'arc'].includes(cad.shape) && base}
        <button title={T('Usuń ostatni wierzchołek (Backspace)')} onclick={() => map?.undoVertex()}><Icon name="undo" size={16} /> {T('Cofnij wierzchołek')}</button>
        {#if cad.shape !== 'arc'}<button class="primary" title={T('Zakończ obiekt (dwuklik albo Enter)')} onclick={finish}><Icon name="check" size={16} /> {T('Zakończ obiekt')}</button>{/if}
      {/if}
    {:else if full}
      <div class="seg" role="group" aria-label={T('Narzędzie edycji')}>
        {#each MODES as [m, icon, label, title] (m)}
          <button aria-pressed={editTools.mode === m} class:on={editTools.mode === m} {title} onclick={() => (editTools.mode = m)}><Icon name={icon} size={16} /> {label}</button>
        {/each}
      </div>
    {/if}
    {#if full}
    <span class="sep" aria-hidden="true"></span>
    <button aria-pressed={editTools.snap} class:on={editTools.snap} title={T('Przyciąganie do punktów projektu i wierzchołków obiektów')} onclick={() => (editTools.snap = !editTools.snap)}><Icon name="pin" size={16} /> {T('Przyciąganie')}</button>
    <button class="ib" aria-expanded={choosing} title={T('Do czego przyciągać')} aria-label={T('Do czego przyciągać')} onclick={() => (choosing = !choosing)}><Icon name={choosing ? 'chevronUp' : 'chevronDown'} size={16} /></button>
    {#if !drawing}
      <label class="pick" title={T('Przesunięcie, dodanie albo usunięcie wierzchołka zmienia też obiekty, które mają go wspólnego')}>
        {T('Wspólne')}
        <select bind:value={ui.shared}>
          <option value="layer">{T('w tej warstwie')}</option>
          <option value="all">{T('we wszystkich widocznych warstwach')}</option>
          <option value="off">{T('bez zmian u sąsiadów')}</option>
        </select>
      </label>
    {:else if wantsZ(layer) && !cad.op}
      <label class="pick">
        H
        <select bind:value={drawHeight.from}>
          <option value="raster">{T('z rastra (NMT)')}</option>
          <option value="value">{T('stała')}</option>
        </select>
        {#if drawHeight.from === 'value'}<input type="number" step="any" aria-label={T('Wysokość [m]')} bind:value={drawHeight.value} />{/if}
      </label>
    {/if}
    <span class="sep" aria-hidden="true"></span>
    <button class="ib" title={history.undo ? T('Cofnij: {0}', history.undo) : T('Cofnij')} aria-label={T('Cofnij')} disabled={!history.undo || history.busy} onclick={() => stepHistory('undo')}><Icon name="undo" size={16} /></button>
    <button class="ib" title={history.redo ? T('Ponów: {0}', history.redo) : T('Ponów')} aria-label={T('Ponów')} disabled={!history.redo || history.busy} onclick={() => stepHistory('redo')}><Icon name="redo" size={16} /></button>
    {#if !drawing}
      <button class="danger" title={T('Usuń cały obiekt z warstwy (Ctrl+Z przywraca)')} onclick={remove}><Icon name="trash" size={16} /> {T('Usuń obiekt')}</button>
    {/if}
    {:else}
      <button onclick={() => openContext('edit')}><Icon name="sliders" size={16} /> {T('Narzędzia')}</button>
    {/if}
    <button class="primary" title="Esc" onclick={stopEditing}>{drawing ? T('Koniec rysowania') : T('Zakończ edycję')}</button>
    {#if choosing}
      <div class="line" role="group" aria-label={T('Do czego przyciągać')}>
        {#each SNAPS as [k, label] (k)}
          <label class="pick"><input type="checkbox" value={k} bind:group={ui.snaps} disabled={!editTools.snap} /> {label}</label>
        {/each}
      </div>
    {/if}
    {#if env.phone && drawing && !cad.op}<PreciseBar {map} point={editing.draw === 'Point'} corners={cad.shape === 'rectangle' && editing.draw === 'Polygon'} onfinish={finish} />{/if}
    {#if full && hint}<p class="hint" role="status">{hint}</p>{/if}
  </div>
{/if}

<style>
  .editbar {
    position: absolute;
    z-index: 4;
    top: 10px;
    left: 75px;
    right: 75px;
    width: fit-content;
    margin: 0 auto;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 5px 8px;
    border-radius: 14px;
    border: 1px solid var(--accent);
    background: var(--menu-bg);
    box-shadow: 0 6px 18px var(--glass-shadow);
    font-size: 0.78rem;
  }
  .name {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 220px;
    padding: 0 4px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
    color: var(--accent);
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 9px;
    border-radius: 9px;
    font-size: 0.78rem;
    white-space: nowrap;
  }
  .ib {
    padding: 4px 6px;
  }
  button.on {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--on-accent);
  }
  .danger {
    color: var(--danger);
  }
  .hint {
    flex-basis: 100%;
    margin: 0;
    text-align: center;
    color: var(--ink-soft);
  }
  .line {
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 4px 12px;
  }
  .seg {
    display: inline-flex;
    gap: 2px;
  }
  .sep {
    width: 1px;
    align-self: stretch;
    background: var(--field-edge);
  }
  .pick {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .pick select,
  .pick input {
    width: auto;
    padding: 3px 6px;
    font-size: 0.78rem;
  }
  .pick input {
    width: 80px;
  }
  .pick input[type='checkbox'] {
    width: auto;
  }
  .touch button {
    min-height: 40px;
  }
  :global(.phone) .editbar {
    top: auto;
    bottom: calc(8px + var(--cover-bottom, 0px));
    max-width: calc(100% - 16px);
  }
</style>
