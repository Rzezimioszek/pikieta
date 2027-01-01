<script lang="ts">
  // Podpowiedź trybu na mapie; na ekranie dotykowym z przyciskami zamiast klawiszy i dwukliku.
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import type { MapHandle } from './mapapi'
  import { currentMode, mapBusy, stopModes } from './modes.svelte'
  import { env, notify } from './project.svelte'
  import { editing } from './geomedit.svelte'
  import { field } from './field.svelte'

  let { map, view }: { map: MapHandle | undefined; view: object | null } = $props()

  // Na telefonie samo pole punktu ma podpowiedź w panelu; tu dopiero wskazywanie na mapie.
  const mode = $derived(env.phone && !mapBusy() ? null : currentMode())
  const buttons = $derived(env.touch || env.phone)
  let removal = $state(false)

  $effect(() => {
    if (!mode?.removal) removal = false
    map?.setVertexRemoval(removal)
  })

  function finish() {
    if (map && !map.finishDrawing()) notify(T('Za mało wierzchołków: linia potrzebuje dwóch, wielobok trzech.'), 'error')
  }
</script>

{#if editing.layer && (editing.start || editing.draw)}
  {#await import('./EditBar.svelte') then { default: EditBar }}<EditBar {map} />{/await}
{:else if field.on}
  {#await import('./FieldBar.svelte') then { default: FieldBar }}<FieldBar {map} {view} />{/await}
{:else if mode}
  <div class="modebar" class:touch={buttons} class:short={!mode.vertices && !mode.removal} role="status">
    <span>{removal ? T('Dotknij wierzchołka, żeby go usunąć') : mode.text}</span>
    {#if buttons}
      <div class="btns">
        {#if mode.vertices}
          <button onclick={() => map?.undoVertex()}><Icon name="undo" size={16} /> {T('Cofnij punkt')}</button>
          <button class="primary" onclick={finish}><Icon name="check" size={16} /> {T('Zakończ')}</button>
        {/if}
        {#if mode.removal}
          <button aria-pressed={removal} class:on={removal} onclick={() => (removal = !removal)}><Icon name="trash" size={16} /> {T('Usuwaj wierzchołki')}</button>
        {/if}
        <button class:primary={!mode.vertices} onclick={stopModes}>{mode.done}</button>
      </div>
    {:else}
      <kbd>Esc</kbd>
    {/if}
  </div>
{/if}

<style>
  .modebar {
    position: absolute;
    z-index: 4;
    top: 10px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: calc(100% - 20px);
    padding: 6px 14px;
    border-radius: 999px;
    border: 1px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, var(--menu-bg));
    box-shadow: 0 6px 18px var(--glass-shadow);
    font-size: 0.78rem;
    pointer-events: none;
  }
  .modebar.touch {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
    width: min(440px, calc(100% - 20px));
    padding: 10px 12px;
    border-radius: 16px;
    font-size: 0.88rem;
    line-height: 1.35;
    pointer-events: auto;
  }
  /* Jeden przycisk mieści się obok tekstu: pasek zasłania mniej mapy. */
  .modebar.touch.short {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    padding: 6px 6px 6px 14px;
  }
  .short .btns {
    flex: none;
  }
  .btns {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .btns button {
    flex: 1 1 auto;
    min-height: 44px;
    gap: 5px;
    padding: 6px 9px;
    font-size: 0.82rem;
  }
  .btns button.on {
    border-color: var(--danger);
    background: var(--danger);
    color: var(--surface);
  }
  kbd {
    padding: 0 5px;
    border-radius: 5px;
    border: 1px solid var(--field-edge);
    font-size: 0.7rem;
  }
  /* Telefon: nad dolnym paskiem, pod kciukiem; góra mapy zostaje odsłonięta. */
  :global(.phone) .modebar {
    top: auto;
    bottom: calc(8px + var(--cover-bottom, 0px));
  }
  :global(.landscape) .modebar {
    left: calc(50% + var(--cover-left, 0px) / 2);
    width: min(440px, calc(100% - 20px - var(--cover-left, 0px)));
  }
  @media (max-width: 900px) {
    .modebar:not(.touch) {
      top: auto;
      bottom: 52px;
    }
  }
</style>
