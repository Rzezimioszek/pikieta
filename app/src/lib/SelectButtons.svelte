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
    /** Wąski pasek: przyciski z podpisami w menu. */
    narrow?: boolean
  }
  let { source, onall, oninvert, narrow = false }: Props = $props()

  let open = $state(false)
  let opener = $state<HTMLElement>()
  /** Menu w warstwie nad stroną, bo pasek narzędzi przycina to, co wystaje. Przy dole ekranu otwiera się w górę. */
  function show(el: HTMLElement) {
    el.showPopover()
    const [b, m] = [opener!.getBoundingClientRect(), el.getBoundingClientRect()]
    const top = b.bottom + 6 + m.height <= innerHeight - 8 ? b.bottom + 6 : b.top - 6 - m.height
    el.style.top = `${Math.max(8, Math.min(top, innerHeight - 8 - m.height))}px`
    el.style.left = `${Math.max(8, Math.min(b.left, innerWidth - 8 - m.width))}px`
    // Kliknięcie obok zamyka samo menu; przycisk otwierający przełącza je sam.
    const toggled = (e: Event) => (e as ToggleEvent).newState === 'closed' && setTimeout(() => (open = false))
    el.addEventListener('toggle', toggled)
    return () => el.removeEventListener('toggle', toggled)
  }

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

{#snippet tool(icon: IconName, label: string, run: () => void, off = false, on: boolean | undefined = undefined)}
  <button class={narrow ? 'item' : 'ib'} class:on title={label} aria-pressed={on} disabled={off} onclick={() => ((open = false), run())}>
    <Icon name={icon} />{#if narrow}<span>{label}</span>{/if}
  </button>
{/snippet}
{#snippet list()}
  {@render tool('selectAll', T('Zaznacz wszystkie widoczne'), onall)}
  {@render tool('invert', T('Odwróć zaznaczenie'), oninvert)}
  {@render tool('deselect', T('Odznacz wszystkie'), () => source.selection.clear(), source.selection.size === 0)}
  {@render tool('selFields', T('Zaznacz po atrybutach'), () => (start = 'fields'))}
  {@render tool('selPlace', T('Zaznacz po położeniu względem innej warstwy'), () => (start = 'place'))}
  {#each SHAPES as [k, icon, label] (k)}{@render tool(icon, label, () => shape(k), false, shapeTool.kind === k)}{/each}
{/snippet}

{#if narrow}
  <button class="more" class:on={!!shapeTool.kind} aria-haspopup="true" aria-expanded={open} bind:this={opener} onclick={() => (open = !open)}>
    <Icon name="selectAll" /> {T('Zaznaczanie')} <Icon name="chevronDown" size={14} />
  </button>
  {#if open}<div class="menu" popover="auto" role="group" aria-label={T('Zaznaczanie')} {@attach show}>{@render list()}</div>{/if}
{:else}
  {@render list()}
{/if}

{#if start}
  {#await import('./SelectDialog.svelte') then { default: SelectDialog }}
    <SelectDialog {source} start={start!} onclose={() => (start = null)} />
  {/await}
{/if}

<svelte:window onkeydown={(e) => e.key === 'Escape' && shapeTool.kind && (shapeTool.kind = null)} />

<style>
  .more {
    flex: none;
    display: flex;
    align-items: center;
    gap: 5px;
    height: 28px;
    padding: 0 8px;
    border: none;
    border-radius: 9px;
    background: transparent;
    font-size: 0.82rem;
    white-space: nowrap;
  }
  :global(:is(html.phone, html.touch)) .more {
    height: 40px;
  }
  .more.on,
  .item.on {
    background: color-mix(in srgb, var(--accent) 26%, transparent);
  }
  .menu {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 4px;
    max-width: calc(100vw - 16px);
    max-height: calc(100vh - 16px);
    overflow: auto;
    border-radius: 12px;
    border: 1px solid var(--field-edge);
    background: var(--menu-bg);
    color: var(--ink);
    box-shadow: 0 8px 24px rgb(15 23 42 / 0.25);
  }
  .menu:popover-open {
    display: grid;
  }
  .item {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    font-weight: 500;
    gap: 10px;
    min-height: 34px;
    padding: 4px 12px;
    border: none;
    border-radius: 9px;
    background: transparent;
    font-size: 0.84rem;
    text-align: left;
  }
  :global(:is(html.phone, html.touch)) .item {
    min-height: 42px;
  }
  .item:hover:not(:disabled) {
    background: var(--field-bg);
  }
</style>
