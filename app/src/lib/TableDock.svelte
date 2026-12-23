<script lang="ts">
  // Tabele pod mapą: punkty projektu, warstwy z plików i nakładki z obiektami, każda na swojej karcie.
  import { T } from './i18n'
  import { rovingKeys } from './a11y'
  import { findLayer, gml } from './gml.svelte'
  import GmlTable from './GmlTable.svelte'
  import Icon from './Icon.svelte'
  import { serviceOf } from './layers.svelte'
  import OverlayTable from './OverlayTable.svelte'
  import PointTable from './PointTable.svelte'
  import { env, openSheet, ui } from './project.svelte'
  import { tableOverlays, tables, workspace, zoomTo, zoomToGml } from './workspace.svelte'

  let pointTable = $state<ReturnType<typeof PointTable>>()
  let gmlTable = $state<ReturnType<typeof GmlTable>>()
  $effect(() => {
    tables.points = pointTable
    tables.gml = gmlTable
    return () => (tables.points = tables.gml = undefined)
  })

  const layer = $derived(ui.tableTab === 'points' ? undefined : findLayer(ui.tableTab))
  const overlays = $derived(tableOverlays())
  const overlay = $derived(ui.tableTab.startsWith('ov:') ? overlays.find((l) => `ov:${l.id}` === ui.tableTab) : undefined)
  function closeTable() {
    if (env.phone) openSheet(null)
    else if (ui.wideTable) {
      // Z powrotem do panelu bocznego, a nie do niczego: tabela ma jedno stałe miejsce.
      ui.wideTable = false
      ui.lower = 'table'
      ui.table = true
    } else ui.table = false
  }
</script>

{#if gml.layers.length || overlays.length}
  <div class="docktabs" role="tablist" aria-label={T('Tabele')} use:rovingKeys>
    <button role="tab" aria-selected={!layer && !overlay} tabindex={layer || overlay ? -1 : 0} class:on={!layer && !overlay} onclick={() => (ui.tableTab = 'points')}>
      <Icon name="table" size={15} /> {T('Punkty')}
    </button>
    {#each gml.layers.filter((l) => !l.released) as l (l.id)}
      <button role="tab" aria-selected={layer === l} tabindex={layer === l ? 0 : -1} class:on={layer === l} onclick={() => (ui.tableTab = l.id)}>
        <Icon name="layers" size={15} /> {l.name}
      </button>
    {/each}
    {#each overlays as l (l.id)}
      <button role="tab" aria-selected={overlay === l} tabindex={overlay === l ? 0 : -1} class:on={overlay === l} onclick={() => (ui.tableTab = `ov:${l.id}`)}>
        <Icon name="globe" size={15} /> {serviceOf(l.id)?.label ?? l.id}
      </button>
    {/each}
  </div>
{/if}
{#if overlay}
  {#key overlay.id}
    <OverlayTable entry={overlay} map={workspace.map} onclose={closeTable} />
  {/key}
{:else if layer}
  {#key layer.id}
    <GmlTable bind:this={gmlTable} layer={layer} onzoom={zoomToGml} onclose={closeTable} />
  {/key}
{:else}
  <PointTable bind:this={pointTable} onzoom={zoomTo} onclose={closeTable} />
{/if}

<style>
  .docktabs {
    display: flex;
    gap: 2px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .docktabs button {
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 12px;
    /* Przezroczysta ramka, żeby aktywna karta nie przesuwała sąsiednich. */
    border: 1px solid transparent;
    border-radius: 10px;
    background: transparent;
    font-size: 0.8rem;
    font-weight: 550;
    color: var(--ink-soft);
    white-space: nowrap;
  }
  .docktabs button.on {
    background: var(--field-bg);
    color: var(--ink);
    border-color: var(--accent);
  }
</style>
