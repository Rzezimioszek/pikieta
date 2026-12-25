<script lang="ts">
  // Pasek edycji geometrii na górze mapy: narzędzia wierzchołków, przesuwanie obiektu, przyciąganie, wspólne
  // wierzchołki, cofanie, a przy rysowaniu wierzchołki, wysokości i zakończenie obiektu.
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import type { IconName } from './icons'
  import type { MapHandle } from './mapapi'
  import { deleteFeatures, findLayer, gmlSelection } from './gml.svelte'
  import { cad, drawHeight, editTools, editing, pickOp, pickShape, shapeKind, stopEditing, takesMixed, wantsZ, type CadOp } from './geomedit.svelte'
  import type { CadShape } from './maptools'
  import { history } from './history.svelte'
  import PreciseBar from './PreciseBar.svelte'
  import type { SnapKind } from './precise'
  import { env, notify, stepHistory, ui } from './project.svelte'

  let { map }: { map: MapHandle | undefined } = $props()

  const layer = $derived(editing.layer ? findLayer(editing.layer) : undefined)
  const drawing = $derived(!!editing.draw)
  const MODES: [typeof editTools.mode, IconName, string, string][] = [
    ['vertex', 'pencil', T('Wierzchołki'), T('Przeciągnij wierzchołek albo krawędź (nowy wierzchołek); Alt+klik usuwa wierzchołek')],
    ['delete', 'trash', T('Usuwanie'), T('Kliknięty wierzchołek znika')],
    ['move', 'pan', T('Przesuń obiekt'), T('Przeciągnij obiekt w nowe miejsce')],
  ]

  /** Kształty CAD: w warstwie linii (rysunku) także wieloboki, chyba że format pliku ich nie łączy. */
  const LINES: [CadShape, IconName, string, string][] = [
    ['polyline', 'pencil', T('Polilinia'), T('Kolejne wierzchołki; dwuklik albo Enter kończy')],
    ['line', 'ruler', T('Linia'), T('Odcinek z dwóch punktów: kończy się sam')],
    ['arc', 'arc', T('Łuk'), T('Łuk przez trzy punkty: początek, punkt na łuku, koniec')],
    ['circle', 'circle', T('Okrąg'), T('Środek, a potem punkt na okręgu')],
  ]
  const AREAS: [CadShape, IconName, string, string][] = [
    ['polygon', 'area', T('Wielobok'), T('Kolejne wierzchołki; dwuklik albo Enter kończy')],
    ['rectangle', 'rectangle', T('Prostokąt'), T('Dwa przeciwległe narożniki')],
    ['disc', 'circle', T('Koło'), T('Środek, a potem punkt na okręgu')],
  ]
  const OPS: [CadOp, IconName, string, string][] = [
    ['offset', 'parallel', T('Odsuń'), T('Równoległa kopia: kliknij obiekt, potem stronę')],
    ['trim', 'cut', T('Przytnij'), T('Kliknięta część linii znika do najbliższych krawędzi')],
    ['extend', 'extend', T('Wydłuż'), T('Koniec linii bliższy kliknięciu sięga do najbliższej krawędzi')],
    ['fillet', 'fillet', T('Zaokrąglij'), T('Kliknij narożnik albo dwie linie, które mają się w nim spotkać')],
    ['chamfer', 'chamfer', T('Zetnij'), T('Ścięcie narożnika odcinkiem: kliknij narożnik albo dwie linie')],
    ['close', 'close', T('Domknij lukę'), T('Kliknij między końcami dwóch linii: jedna dojdzie do końca drugiej')],
    ['array', 'array', T('Szyk'), T('Kopie zaznaczonych obiektów co podany odstęp wzdłuż klikniętej linii')],
  ]
  /** Rodzaj warstwy z chwili rozpoczęcia rysowania: sam wybór wieloboku nie zabiera linii z listy. */
  const base = $derived(cad.base === 'Point' ? null : cad.base)
  const SHAPES = $derived(!base || !layer ? [] : base === 'Polygon' ? AREAS : editing.cls && takesMixed(layer) ? [...LINES, ...AREAS.slice(0, 2)] : LINES)
  const OPS_HERE = $derived(!editing.cls || !layer || layer.isGml ? [] : base ? OPS : OPS.filter(([k]) => k === 'array'))
  // Kształt innego rodzaju niż rysowana geometria (po przejściu do innej warstwy) wraca do zwykłego.
  $effect(() => {
    if (!editing.draw || editing.draw === 'Point') return
    if (shapeKind(cad.shape) !== editing.draw || !SHAPES.some(([k]) => k === cad.shape)) cad.shape = editing.draw === 'Polygon' ? 'polygon' : 'polyline'
  })

  /** Co teraz kliknąć przy zmianie obiektów. */
  const count = $derived(layer ? [...gmlSelection].filter((k) => k.startsWith(`${layer.id}:`)).length : 0)
  const chosen = $derived(count === 1)
  const hint = $derived(
    cad.op === 'offset'
      ? chosen
        ? cad.distance > 0
          ? T('Kliknij stronę, po której ma powstać kopia, albo inny obiekt')
          : T('Kliknij miejsce, przez które ma przejść kopia, albo inny obiekt')
        : T('Kliknij linię albo wielobok do odsunięcia')
      : cad.op === 'trim'
        ? T('Kliknij część linii, która ma zniknąć')
        : cad.op === 'extend'
          ? T('Kliknij linię bliżej końca, który ma się wydłużyć')
          : cad.op === 'close'
            ? T('Kliknij lukę między końcami dwóch linii')
          : cad.op === 'array'
            ? count
              ? T('Kliknij linię albo brzeg wieloboku, wzdłuż których mają stanąć kopie ({0} zaznaczonych)', count)
              : T('Kliknij obiekt do powielenia')
          : cad.op === 'fillet' || cad.op === 'chamfer'
            ? cad.first
              ? T('Kliknij drugą linię, po stronie, która ma zostać')
              : T('Kliknij narożnik albo pierwszą z dwóch linii')
            : '',
  )

  const SNAPS: [SnapKind, string][] = [
    ['vertex', T('wierzchołki i punkty')],
    ['cross', T('przecięcia')],
    ['middle', T('środki odcinków')],
    ['perp', T('prostopadle do krawędzi')],
    ['edge', T('krawędzie')],
  ]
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

{#if layer}
  <div class="editbar" class:touch={env.touch || env.phone} role="toolbar" aria-label={drawing ? T('Rysowanie obiektu') : T('Edycja geometrii')}>
    <span class="name" title={layer.name}><Icon name="pencil" size={15} /> {drawing ? (cad.op ? T('Edycja') : T('Nowy obiekt')) : T('Edycja')}: {layer.name}</span>
    {#if drawing}
      {#if SHAPES.length}
        <div class="seg" role="group" aria-label={T('Kształt')}>
          {#each SHAPES as [k, icon, label, title] (k)}
            <button aria-pressed={!cad.op && cad.shape === k} class:on={!cad.op && cad.shape === k} {title} onclick={() => pickShape(k)}><Icon name={icon} size={16} /> {label}</button>
          {/each}
        </div>
      {/if}
      {#if OPS_HERE.length}
        <span class="sep" aria-hidden="true"></span>
        <div class="seg" role="group" aria-label={T('Zmiana obiektów')}>
          {#each OPS_HERE as [k, icon, label, title] (k)}
            <button aria-pressed={cad.op === k} class:on={cad.op === k} {title} onclick={() => pickOp(k)}><Icon name={icon} size={16} /> {label}</button>
          {/each}
        </div>
      {/if}
      {#if cad.op === 'offset'}
        <label class="pick" title={T('0: kopia przechodzi przez kliknięte miejsce')}>{T('Odległość [m]')}<input type="number" min="0" step="any" bind:value={cad.distance} /></label>
      {:else if cad.op === 'fillet'}
        <label class="pick" title={T('0: dwie linie spotykają się w ostrym narożniku')}>{T('Promień [m]')}<input type="number" min="0" step="any" bind:value={cad.radius} /></label>
      {:else if cad.op === 'chamfer'}
        <label class="pick" title={T('Odległość od narożnika na obu ramionach; 0: ostry narożnik z dwóch linii')}>{T('Ścięcie [m]')}<input type="number" min="0" step="any" bind:value={cad.radius} /></label>
      {:else if cad.op === 'array'}
        <label class="pick">{T('Odstęp [m]')}<input type="number" min="0" step="any" bind:value={cad.step} /></label>
        <label class="pick">
          {T('Kopie')}
          <select bind:value={cad.beside}>
            <option value={false}>{T('na linii, od bliższego końca')}</option>
            <option value={true}>{T('obok linii, jak zaznaczony obiekt')}</option>
          </select>
        </label>
        <label class="pick"><input type="checkbox" bind:checked={cad.turn} /> {T('obracaj z linią')}</label>
      {/if}
      {#if !cad.op && ['polyline', 'polygon', 'arc'].includes(cad.shape) && base}
        <button title={T('Usuń ostatni wierzchołek (Backspace)')} onclick={() => map?.undoVertex()}><Icon name="undo" size={16} /> {T('Cofnij wierzchołek')}</button>
        {#if cad.shape !== 'arc'}<button class="primary" title={T('Zakończ obiekt (dwuklik albo Enter)')} onclick={finish}><Icon name="check" size={16} /> {T('Zakończ obiekt')}</button>{/if}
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
    <button class="primary" title="Esc" onclick={stopEditing}>{drawing ? T('Koniec rysowania') : T('Zakończ edycję')}</button>
    {#if choosing}
      <div class="line" role="group" aria-label={T('Do czego przyciągać')}>
        {#each SNAPS as [k, label] (k)}
          <label class="pick"><input type="checkbox" value={k} bind:group={ui.snaps} disabled={!editTools.snap} /> {label}</label>
        {/each}
      </div>
    {/if}
    {#if env.phone && drawing && !cad.op}<PreciseBar {map} point={editing.draw === 'Point'} corners={cad.shape === 'rectangle' && editing.draw === 'Polygon'} onfinish={finish} />{/if}
    {#if drawing && hint}<p class="hint" role="status">{hint}</p>{/if}
  </div>
  {#if !env.phone && drawing && !cad.op}
    <div class="next"><PreciseBar {map} point={editing.draw === 'Point'} corners={cad.shape === 'rectangle' && editing.draw === 'Polygon'} onfinish={finish} /></div>
  {/if}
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
  /* Wartości następnego wierzchołka na dole mapy, nad współrzędnymi kursora: góra zostaje dla narzędzi. */
  .next {
    position: absolute;
    z-index: 4;
    bottom: 52px;
    left: 10px;
    right: 10px;
    width: fit-content;
    margin: 0 auto;
    padding: 5px 10px;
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
