<script lang="ts">
  // Pasek edycji na mapie. Na telefonie ma wszystkie narzędzia (`PhoneEditBar`), a poza nim pojawia się tylko przy
  // zwiniętej karcie „Edycja”: powrót do narzędzi i zakończenie.
  import { T } from './i18n'
  import { opHint, opsOf, shapesOf } from './editlists'
  import Icon from './Icon.svelte'
  import type { MapHandle } from './mapapi'
  import { deleteFeatures, findLayer, gmlSelection } from './gml.svelte'
  import { cad, editing, shapeKind, stopEditing } from './geomedit.svelte'
  import PhoneEditBar from './PhoneEditBar.svelte'
  import { env, notify, ui } from './project.svelte'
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

{#if layer && full}
  <PhoneEditBar {map} {layer} shapes={SHAPES} ops={OPS_HERE} {hint} onfinish={finish} onremove={remove} />
{:else if layer && !tab}
  <div class="editbar" class:touch={env.touch} role="toolbar" aria-label={drawing ? T('Rysowanie obiektu') : T('Edycja geometrii')}>
    <span class="name" title={layer.name}><Icon name="pencil" size={15} /> {drawing ? (cad.op ? T('Edycja') : T('Nowy obiekt')) : T('Edycja')}: {layer.name}</span>
    {#if drawing && !cad.op && ['polyline', 'polygon', 'arc'].includes(cad.shape) && base}
      <button title={T('Usuń ostatni wierzchołek (Backspace)')} onclick={() => map?.undoVertex()}><Icon name="undo" size={16} /> {T('Cofnij wierzchołek')}</button>
      {#if cad.shape !== 'arc'}<button class="primary" title={T('Zakończ obiekt (dwuklik albo Enter)')} onclick={finish}><Icon name="check" size={16} /> {T('Zakończ obiekt')}</button>{/if}
    {/if}
    <button onclick={() => openContext('edit')}><Icon name="sliders" size={16} /> {T('Narzędzia')}</button>
    <button class="primary" title="Esc" onclick={stopEditing}>{drawing ? T('Koniec rysowania') : T('Zakończ edycję')}</button>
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
  .touch button {
    min-height: 40px;
  }
</style>
