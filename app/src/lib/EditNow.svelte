<script lang="ts">
  // Trwające rysowanie albo edycja na karcie „Edycja”: podpowiedź i zakończenie. Zostaje na górze przy przewijaniu.
  import { T } from './i18n'
  import { editHint } from './editlists'
  import Icon from './Icon.svelte'
  import { cad, editing, stopEditing } from './geomedit.svelte'
  import type { GmlLayer } from './gml.svelte'
  import { finishShape } from './mapmenu'
  import { workspace } from './workspace.svelte'

  let { layer }: { layer: GmlLayer } = $props()

  const drawing = $derived(!!editing.draw)
  const vertices = $derived(drawing && !cad.op && editing.draw !== 'Point' && ['polyline', 'polygon', 'arc'].includes(cad.shape))
</script>

<div class="now" role="toolbar" aria-label={drawing ? T('Rysowanie obiektu') : T('Edycja geometrii')}>
  <p role="status">{editHint(layer)}</p>
  {#if vertices}
    <button title={T('Usuń ostatni wierzchołek (Backspace)')} onclick={() => workspace.map?.undoVertex()}><Icon name="undo" size={16} /> {T('Cofnij wierzchołek')}</button>
    {#if cad.shape !== 'arc'}<button class="primary" title={T('Zakończ obiekt (dwuklik albo Enter)')} onclick={finishShape}><Icon name="check" size={16} /> {T('Zakończ obiekt')}</button>{/if}
  {/if}
  <button class:primary={!vertices} title="Esc" onclick={stopEditing}><Icon name="x" size={16} /> {drawing ? T('Koniec rysowania') : T('Zakończ edycję')}</button>
</div>

<style>
  .now {
    position: sticky;
    top: -6px;
    z-index: 2;
    display: grid;
    gap: 4px;
    padding: 8px;
    border-radius: 12px;
    border: 1px solid var(--accent);
    background: var(--menu-bg);
  }
  p {
    margin: 0 2px 2px;
    font-size: 0.76rem;
    line-height: 1.3;
  }
  button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 32px;
    padding: 4px 8px;
    border-radius: 9px;
    font-size: 0.78rem;
  }
  :global(html.touch) button {
    min-height: 40px;
  }
</style>
