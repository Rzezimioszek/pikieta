<script lang="ts">
  // Pasek edycji geometrii na górze mapy: narzędzia wierzchołków, przesuwanie obiektu, przyciąganie, wspólne
  // wierzchołki, cofanie, a przy rysowaniu wierzchołki, wysokości i zakończenie obiektu.
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import type { IconName } from './icons'
  import type { MapHandle } from './mapapi'
  import { deleteFeatures, findLayer, gmlSelection } from './gml.svelte'
  import { cad, drawHeight, editTools, editing, stopEditing, wantsZ } from './geomedit.svelte'
  import type { CadShape } from './maptools'
  import { history } from './history.svelte'
  import { env, notify, stepHistory, ui } from './project.svelte'

  let { map }: { map: MapHandle | undefined } = $props()

  const layer = $derived(editing.layer ? findLayer(editing.layer) : undefined)
  const drawing = $derived(!!editing.draw)
  const MODES: [typeof editTools.mode, IconName, string, string][] = [
    ['vertex', 'pencil', T('Wierzchołki'), T('Przeciągnij wierzchołek albo krawędź (nowy wierzchołek); Alt+klik usuwa wierzchołek')],
    ['delete', 'trash', T('Usuwanie'), T('Kliknięty wierzchołek znika')],
    ['move', 'pan', T('Przesuń obiekt'), T('Przeciągnij obiekt w nowe miejsce')],
  ]

  /** Kształty CAD dla rodzaju geometrii warstwy. */
  const SHAPES = $derived.by((): [CadShape, IconName, string, string][] =>
    editing.draw === 'LineString'
      ? [
          ['polyline', 'pencil', T('Polilinia'), T('Kolejne wierzchołki; dwuklik albo Enter kończy')],
          ['line', 'ruler', T('Linia'), T('Odcinek z dwóch punktów: kończy się sam')],
          ['arc', 'arc', T('Łuk'), T('Łuk przez trzy punkty: początek, punkt na łuku, koniec')],
          ['circle', 'circle', T('Okrąg'), T('Środek, a potem punkt na okręgu')],
        ]
      : editing.draw === 'Polygon'
        ? [
            ['polyline', 'pencil', T('Wielobok'), T('Kolejne wierzchołki; dwuklik albo Enter kończy')],
            ['rectangle', 'fit', T('Prostokąt'), T('Dwa przeciwległe narożniki')],
            ['circle', 'circle', T('Okrąg'), T('Środek, a potem punkt na okręgu')],
          ]
        : [],
  )
  // Kształt spoza listy (np. łuk po przejściu do warstwy wieloboków) wraca do zwykłego.
  $effect(() => {
    if (SHAPES.length && !SHAPES.some(([k]) => k === cad.shape)) cad.shape = 'polyline'
  })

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

{#if layer}
  <div class="editbar" class:touch={env.touch || env.phone} role="toolbar" aria-label={drawing ? T('Rysowanie obiektu') : T('Edycja geometrii')}>
    <span class="name" title={layer.name}><Icon name="pencil" size={15} /> {drawing ? T('Nowy obiekt') : T('Edycja')}: {layer.name}</span>
    {#if drawing}
      {#if SHAPES.length}
        <div class="seg" role="group" aria-label={T('Kształt')}>
          {#each SHAPES as [k, icon, label, title] (k)}
            <button aria-pressed={cad.shape === k} class:on={cad.shape === k} {title} onclick={() => (cad.shape = k)}><Icon name={icon} size={16} /> {label}</button>
          {/each}
        </div>
      {/if}
      {#if editing.draw !== 'Point' && (cad.shape === 'polyline' || cad.shape === 'arc')}
        <button title={T('Usuń ostatni wierzchołek (Backspace)')} onclick={() => map?.undoVertex()}><Icon name="undo" size={16} /> {T('Cofnij wierzchołek')}</button>
        <button class="primary" title={T('Zakończ obiekt (dwuklik albo Enter)')} onclick={finish}><Icon name="check" size={16} /> {T('Zakończ obiekt')}</button>
      {/if}
    {:else}
      <div class="seg" role="group" aria-label={T('Narzędzie edycji')}>
        {#each MODES as [m, icon, label, title] (m)}
          <button aria-pressed={editTools.mode === m} class:on={editTools.mode === m} {title} onclick={() => (editTools.mode = m)}><Icon name={icon} size={16} /> {label}</button>
        {/each}
      </div>
    {/if}
    <span class="sep" aria-hidden="true"></span>
    <button aria-pressed={editTools.snap} class:on={editTools.snap} title={T('Przyciąganie do punktów projektu i wierzchołków obiektów')} onclick={() => (editTools.snap = !editTools.snap)}><Icon name="pin" size={16} /> {T('Przyciąganie')}</button>
    {#if !drawing}
      <label class="pick" title={T('Przesunięcie, dodanie albo usunięcie wierzchołka zmienia też obiekty, które mają go wspólnego')}>
        {T('Wspólne')}
        <select bind:value={ui.shared}>
          <option value="layer">{T('w tej warstwie')}</option>
          <option value="all">{T('we wszystkich widocznych warstwach')}</option>
          <option value="off">{T('bez zmian u sąsiadów')}</option>
        </select>
      </label>
    {:else if wantsZ(layer)}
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
    <button class="primary" title="Esc" onclick={stopEditing}>{drawing ? T('Koniec rysowania') : T('Zakończ edycję')}</button>
  </div>
{/if}

<style>
  .editbar {
    position: absolute;
    z-index: 4;
    top: 10px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 6px;
    max-width: calc(100% - 150px);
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
  .touch button {
    min-height: 40px;
  }
  :global(.phone) .editbar {
    top: auto;
    bottom: calc(8px + var(--cover-bottom, 0px));
    max-width: calc(100% - 16px);
  }
</style>
