<script lang="ts">
  // Zaznaczanie w tabeli, takie samo dla punktów, warstw z plików i usług: wszystko, odwrotnie, nic, po atrybutach,
  // po położeniu i obszarem na mapie.
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import type { IconName } from './icons'
  import { shapeTool } from './layers.svelte'
  import type { ShapeKind } from './mapapi'
  import type { SelectSource } from './SelectDialog.svelte'
  import { env, openSheet, ui } from './project.svelte'

  interface Props {
    source: SelectSource
    onall: () => void
    oninvert: () => void
  }
  let { source, onall, oninvert }: Props = $props()

  let start = $state<'fields' | 'place' | null>(null)
  const SHAPES: [ShapeKind, IconName, string][] = [
    ['box', 'selBox', T('Zaznacz prostokątem (Shift dokłada)')],
    ['polygon', 'selPolygon', T('Zaznacz wielobokiem (dwuklik kończy, Shift dokłada)')],
    ['circle', 'selCircle', T('Zaznacz okręgiem (Shift dokłada)')],
  ]
  function shape(k: ShapeKind) {
    shapeTool.kind = shapeTool.kind === k ? null : k
    if (!shapeTool.kind) return
    if (ui.tableMode === 'full') ui.tableMode = 'half'
    if (env.phone) openSheet(null)
  }
</script>

<button class="ib" title={T('Zaznacz wszystkie widoczne')} onclick={onall}><Icon name="selectAll" /></button>
<button class="ib" title={T('Odwróć zaznaczenie')} onclick={oninvert}><Icon name="invert" /></button>
<button class="ib" title={T('Odznacz wszystkie')} disabled={source.selection.size === 0} onclick={() => source.selection.clear()}><Icon name="deselect" /></button>
<button class="ib" title={T('Zaznacz po atrybutach')} onclick={() => (start = 'fields')}><Icon name="selFields" /></button>
<button class="ib" title={T('Zaznacz po położeniu względem innej warstwy')} onclick={() => (start = 'place')}><Icon name="selPlace" /></button>
{#each SHAPES as [k, icon, label] (k)}
  <button class="ib" class:on={shapeTool.kind === k} title={label} aria-pressed={shapeTool.kind === k} onclick={() => shape(k)}><Icon name={icon} /></button>
{/each}

{#if start}
  {#await import('./SelectDialog.svelte') then { default: SelectDialog }}
    <SelectDialog {source} start={start!} onclose={() => (start = null)} />
  {/await}
{/if}

<svelte:window onkeydown={(e) => e.key === 'Escape' && shapeTool.kind && (shapeTool.kind = null)} />
