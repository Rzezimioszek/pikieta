<script lang="ts">
  // Tabele pod mapą: punkty projektu, warstwy z plików i nakładki z obiektami, każda na swojej karcie.
  import { T } from './i18n'
  import { rovingKeys } from './a11y'
  import { findLayer, gml } from './gml.svelte'
  import type GmlTable from './GmlTable.svelte'
  import Icon from './Icon.svelte'
  import { serviceOf } from './layers.svelte'
  import PointTable from './PointTable.svelte'
  import type { IconName } from './icons'
  import { env, openSheet, ui, type TableMode } from './project.svelte'
  import { tableOverlays, tables, workspace, zoomTo, zoomToGml } from './workspace.svelte'

  let pointTable = $state<ReturnType<typeof PointTable>>()
  let gmlTable = $state<ReturnType<typeof GmlTable>>()
  $effect(() => {
    tables.points = pointTable
    tables.gml = gmlTable
    return () => (tables.points = tables.gml = undefined)
  })

  /** Tabela warstwy pobiera się z pierwszą warstwą, a nie dopiero z otwarciem tabeli: bez zasięgu byłoby za późno. */
  const layerTable = $derived(gml.layers.length ? import('./GmlTable.svelte') : null)
  const layer = $derived(ui.tableTab === 'points' ? undefined : findLayer(ui.tableTab))
  const overlays = $derived(tableOverlays())
  const overlay = $derived(ui.tableTab.startsWith('ov:') ? overlays.find((l) => `ov:${l.id}` === ui.tableTab) : undefined)
  // Karta otwartej tabeli przewija się w całości na widok, także po otwarciu warstwy z drzewa.
  let tabs = $state<HTMLElement>()
  $effect(() => {
    void ui.tableTab
    tabs?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
  const closeTable = () => (env.phone ? openSheet(null) : (ui.tableMode = 'hidden'))
  const MODES: [TableMode, IconName, string][] = [
    ['hidden', 'chevronDown', T('Ukryj tabelę')],
    ['half', 'splitRows', T('Mapa i tabela pół na pół')],
    ['full', 'table', T('Sama tabela, mapa ukryta')],
  ]
  function setMode(m: TableMode) {
    ui.tableMode = m
    if (m === 'half') ui.mapShare = 0.5
  }
</script>

<!-- Długa nazwa skraca się w środku: wyniki narzędzi różnią się dopiero końcówką. -->
{#snippet title(name: string)}
  {#if name.length > 28}<span class="long"><span class="start">{name.slice(0, -14)}</span><span class="end">{name.slice(-14)}</span></span>{:else}{name}{/if}
{/snippet}

<div class="head">
<!-- Z lewej, bo okno narzędzia może zasłonić prawą część tabeli. -->
{#if !env.phone}
  <div class="modes" role="group" aria-label={T('Miejsce na tabelę')}>
    {#each MODES as [m, icon, label] (m)}
      <button class="ib" class:on={ui.tableMode === m} aria-pressed={ui.tableMode === m} title={label} aria-label={label} onclick={() => setMode(m)}><Icon name={icon} size={16} /></button>
    {/each}
  </div>
{/if}
{#if gml.layers.length || overlays.length}
  <div class="docktabs" role="tablist" aria-label={T('Tabele')} use:rovingKeys bind:this={tabs}>
    <button role="tab" aria-selected={!layer && !overlay} tabindex={layer || overlay ? -1 : 0} class:on={!layer && !overlay} onclick={() => (ui.tableTab = 'points')}>
      <Icon name="table" size={15} /> {T('Punkty')}
    </button>
    {#each gml.layers.filter((l) => !l.released) as l (l.id)}
      <button role="tab" aria-selected={layer === l} tabindex={layer === l ? 0 : -1} class:on={layer === l} title={l.name} aria-label={l.name} onclick={() => (ui.tableTab = l.id)}>
        <Icon name="layers" size={15} /> {@render title(l.name)}
      </button>
    {/each}
    {#each overlays as l (l.id)}
      <button role="tab" aria-selected={overlay === l} tabindex={overlay === l ? 0 : -1} class:on={overlay === l} title={serviceOf(l.id)?.label ?? l.id} aria-label={serviceOf(l.id)?.label ?? l.id} onclick={() => (ui.tableTab = `ov:${l.id}`)}>
        <Icon name="globe" size={15} /> {@render title(serviceOf(l.id)?.label ?? l.id)}
      </button>
    {/each}
  </div>
{/if}
</div>
{#if overlay}
  {#key overlay.id}
    {#await import('./OverlayTable.svelte') then { default: OverlayTable }}<OverlayTable entry={overlay} map={workspace.map} onclose={closeTable} />{/await}
  {/key}
{:else if layer}
  {#key layer.id}
    {#await layerTable then m}{#if m}<m.default bind:this={gmlTable} layer={layer} onzoom={zoomToGml} onclose={closeTable} />{/if}{/await}
  {/key}
{:else}
  <PointTable bind:this={pointTable} onzoom={zoomTo} onclose={closeTable} />
{/if}

<style>
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .modes {
    flex: none;
    display: flex;
    gap: 2px;
    padding: 2px;
    border-radius: 11px;
    border: 1px solid var(--field-edge);
    background: var(--field-bg);
  }
  .docktabs {
    min-width: 0;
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
  .long {
    display: flex;
    max-width: 230px;
    white-space: pre;
  }
  .start {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .end {
    flex: none;
  }
  /* Nazwę pokazuje już karta. */
  .head:has(.docktabs) ~ :global(.tframe .name) {
    display: none;
  }
  .docktabs button.on {
    background: var(--field-bg);
    color: var(--ink);
    border-color: var(--accent);
  }
</style>
