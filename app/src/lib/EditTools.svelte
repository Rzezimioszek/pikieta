<script lang="ts">
  // Karta „Edycja” wstążki: rysowanie, zaznaczony obiekt, zmiany obiektów i przyciąganie dla otwartej warstwy.
  // Na mapie zostaje wtedy tylko wąski pasek z podpowiedzią i zakończeniem (`EditBar`).
  import type { Snippet } from 'svelte'
  import { T } from './i18n'
  import CadParams from './CadParams.svelte'
  import EditNow from './EditNow.svelte'
  import { finishShape } from './mapmenu'
  import PreciseBar from './PreciseBar.svelte'
  import { canvas, view3d } from './view3d.svelte'
  import { MODES, opsOf, shapesOf, SNAPS } from './editlists'
  import { className, deleteFeatures, gmlSelection, layerTab, type GmlLayer } from './gml.svelte'
  import { cad, drawHeight, editing, editTools, explodeFeatures, joinFeatures, layerKind, pickOp, pickShape, startDrawing, startGeometryEdit, startNew, startOp, startSplit, stopEditing, wantsZ, type CadOp } from './geomedit.svelte'
  import { gml2021 } from './gml2021/module.svelte'
  import type { IconName } from './icons'
  import type { CadShape } from './maptools'
  import { openLayerDoc, ui } from './project.svelte'

  interface Props {
    layer: GmlLayer
    big: Snippet<[IconName, string, () => void, { on?: boolean; disabled?: boolean; title?: string }?]>
    /** Grupa wstążki: podpis i przyciski. */
    group: Snippet<[string, Snippet]>
  }
  let { layer, big, group }: Props = $props()

  const selected = $derived([...gmlSelection].filter((k) => k.startsWith(`${layer.id}:`)).map((k) => Number(k.slice(layer.id.length + 1))))
  const drawing = $derived(editing.layer === layer.id && !!editing.draw)
  const reshaping = $derived(editing.layer === layer.id && !!editing.start)

  let picked = $state('')
  /** Klasa nowych obiektów; nowa warstwa bez obiektów nie ma jeszcze klas, ale rysuje już w swojej. */
  const cls = $derived((drawing && editing.cls) || (layer.classes.some(([c]) => c === picked) ? picked : (layer.classes[0]?.[0] ?? layer.name)))
  const template = $derived(drawing && !editing.cls && !editing.split)
  const base = $derived(drawing ? cad.base : layerKind(layer, cls))
  const shapes = $derived(shapesOf(layer, base, template))
  /** W widoku 3D zmiany wskazywane na mapie płaskiej nie mają odpowiednika. */
  const ops = $derived(template || editing.split || view3d.open ? [] : opsOf(layer, base))

  function pickClass(c: string) {
    picked = c
    if (drawing && editing.cls) startNew(layer, c)
  }
  function draw(k: CadShape) {
    if (!drawing) startNew(layer, cls)
    pickShape(k)
  }
  function change(k: CadOp) {
    if (drawing) pickOp(k)
    else if (selected.length) startOp(layer, selected[0], k)
    else {
      startNew(layer, cls)
      pickOp(k)
    }
  }
  async function reshape(m: typeof editTools.mode) {
    if (!reshaping || editing.feature !== selected[0]) await startGeometryEdit(layer, selected[0])
    editTools.mode = m
  }
  async function remove() {
    const list = selected
    if (reshaping) stopEditing()
    await deleteFeatures(layer, list)
  }
</script>

{#if editing.layer === layer.id}<EditNow {layer} />{/if}
<div class="tools" role="toolbar" aria-label={T('Narzędzia edycji')} aria-orientation="vertical">
  <p class="layer" title={layer.name}>{layer.name}</p>

  {#if layer.isGml && gml2021.on && !(drawing && editing.cls)}
    {#snippet make()}{@render big('pointAdd', T('Nowy obiekt'), () => (openLayerDoc('gml', layer.id), (layerTab.id = 'make')), { title: T('Obiekt EGiB, GESUT albo BDOT500 według standardu z 2021 r.') })}{/snippet}
    {@render group(T('Rysuj'), make)}
  {/if}
  {#if !layer.isGml || (drawing && editing.cls)}
    {#snippet drawTools()}
      {#each shapes as [k, icon, label, title] (k)}
        {@render big(icon, label, () => draw(k), { on: drawing && !cad.op && cad.shape === k, title })}
      {:else}
        {@render big('pointAdd', T('Punkt'), () => (drawing ? stopEditing() : startNew(layer, cls)), { on: drawing && !cad.op, title: T('Rysuj na mapie nowe obiekty z pustymi atrybutami') })}
      {/each}
      {#if layer.classes.length > 1 && !layer.isGml}
        <label class="field">
          {T('Klasa nowych')}
          <select value={cls} onchange={(e) => pickClass(e.currentTarget.value)}>{#each layer.classes as [c] (c)}<option value={c}>{className(c)}</option>{/each}</select>
        </label>
      {/if}
      {#if wantsZ(layer) && !view3d.open}
        <label class="field">
          {T('Wysokość wierzchołków')}
          <select bind:value={drawHeight.from}>
            <option value="raster">{T('z rastra (NMT)')}</option>
            <option value="value">{T('stała')}</option>
          </select>
          {#if drawHeight.from === 'value'}<input type="number" step="any" aria-label={T('Wysokość [m]')} bind:value={drawHeight.value} />{/if}
        </label>
      {/if}
    {/snippet}
    {@render group(T('Rysuj'), drawTools)}
  {/if}

  {#if drawing && !cad.op}
    {#snippet next()}<div class="next"><PreciseBar map={canvas()} point={editing.draw === 'Point'} corners={cad.shape === 'rectangle' && editing.draw === 'Polygon'} onfinish={finishShape} /></div>{/snippet}
    {@render group(T('Następny wierzchołek'), next)}
  {/if}

  {#snippet object()}
    {#each MODES as [m, icon, label, title] (m)}
      {@render big(icon, label, () => reshape(m), { on: reshaping && editTools.mode === m, disabled: selected.length !== 1 || !layer.index?.geom[selected[0]], title })}
    {/each}
    {@render big('copy', T('Nowy jak zaznaczony'), () => startDrawing(layer, selected[0]), { on: template, disabled: !selected.length, title: T('Narysuj nowy obiekt tej samej klasy; atrybuty zostaną skopiowane z zaznaczonego') })}
    {#if layer.isGml && gml2021.on}
      {@render big('cut', T('Podziel'), () => startSplit(layer, selected[0]), { on: drawing && editing.split, disabled: selected.length !== 1 || !(layer.index!.geom[selected[0]] > 1), title: T('Podziel linię albo powierzchnię narysowaną linią: części dostają nowe identyfikatory, a odwołania przechodzą na właściwą część') })}
    {/if}
    {#if !layer.isGml}
      {@render big('explode', T('Rozbij'), () => explodeFeatures(layer, selected), { disabled: !selected.length, title: T('Polilinię na odcinki, obiekt wieloczęściowy na części; atrybuty zostają w każdej części') })}
      {@render big('join', T('Połącz'), () => joinFeatures(layer, selected), { disabled: selected.length < 2, title: T('Linie stykające się końcami w jedną; zostaje pierwsza z atrybutami') })}
    {/if}
    {@render big('trash', T('Usuń obiekt'), remove, { disabled: !selected.length, title: T('Usuń zaznaczone obiekty z warstwy ({0}); Ctrl+Z przywraca', selected.length) })}
  {/snippet}
  {@render group(selected.length > 1 ? T('Zaznaczone obiekty ({0})', selected.length) : selected.length ? T('Zaznaczony obiekt') : T('Obiekt (najpierw zaznacz)'), object)}

  {#if ops.length}
    {#snippet changes()}
      {#each ops as [k, icon, label, title] (k)}{@render big(icon, label, () => change(k), { on: drawing && cad.op === k, title })}{/each}
      {#if drawing && cad.op}<div class="field"><CadParams /></div>{/if}
    {/snippet}
    {@render group(T('Zmiana obiektów'), changes)}
  {/if}

  {#snippet snapping()}
    {@render big('pin', T('Przyciąganie'), () => (editTools.snap = !editTools.snap), { on: editTools.snap, title: T('Przyciąganie do punktów projektu i wierzchołków obiektów') })}
    <div class="checks">
      {#each SNAPS as [k, label] (k)}<label><input type="checkbox" value={k} bind:group={ui.snaps} disabled={!editTools.snap} /> {label}</label>{/each}
    </div>
    <label class="field" title={T('Przesunięcie, dodanie albo usunięcie wierzchołka zmienia też obiekty, które mają go wspólnego')}>
      {T('Wspólne')}
      <select bind:value={ui.shared}>
        <option value="layer">{T('w tej warstwie')}</option>
        <option value="all">{T('we wszystkich widocznych warstwach')}</option>
        <option value="off">{T('bez zmian u sąsiadów')}</option>
      </select>
    </label>
  {/snippet}
  {@render group(T('Przyciąganie i wspólne wierzchołki'), snapping)}
</div>

<style>
  .tools {
    display: contents;
  }
  .layer {
    flex: none;
    margin: 0;
    padding: 0 4px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.8rem;
    font-weight: 650;
    color: var(--accent);
  }
  .field {
    grid-column: 1 / -1;
    display: grid;
    gap: 4px;
    min-width: 0;
    padding: 4px 2px 0;
    font-size: 0.72rem;
    color: var(--ink-soft);
  }
  .field select,
  .field input {
    width: 100%;
    min-width: 0;
    padding: 5px 8px;
    font-size: 0.8rem;
  }
  /* Pasek wartości w wąskiej karcie: pole pod polem, na całą szerokość. */
  .next {
    grid-column: 1 / -1;
    padding: 2px;
  }
  .next :global(.line) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
  .next :global(:is(.line > select, .line > button)) {
    grid-column: 1 / -1;
    justify-content: center;
    width: 100%;
  }
  .next :global(label) {
    display: grid;
    gap: 2px;
    min-width: 0;
    font-size: 0.72rem;
  }
  .next :global(label:has(input[type='checkbox'], select)) {
    grid-column: 1 / -1;
    display: flex;
  }
  .next :global(label :is(input:not([type='checkbox']), select)) {
    width: 100%;
    min-width: 0;
  }
  .checks {
    grid-column: 2 / -1;
    display: grid;
    align-content: center;
    gap: 3px;
    padding-left: 4px;
    font-size: 0.72rem;
  }
  .checks label {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .checks input {
    flex: none;
    margin: 0;
  }
</style>
