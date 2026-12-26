<script lang="ts">
  // Rama tabeli pod mapą: nazwa, narzędzia, szukanie i stopka. Ta sama dla punktów, warstw z plików i nakładek;
  // siatkę komórek rysuje `DataTable`.
  import type { Snippet } from 'svelte'
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import type { IconName } from './icons'
  import { env } from './project.svelte'

  interface Props {
    icon: IconName
    name: string
    /** Podpowiedź i opis pola szukania. */
    placeholder: string
    searchLabel: string
    filter: string
    onclose: () => void
    /** Między nazwą a narzędziami, np. wybór klasy. */
    pick?: Snippet
    /** `narrow`: narzędzia nie mieszczą się w pasku, zaznaczanie idzie do menu. */
    tools: Snippet<[boolean]>
    /** Druga grupa narzędzi. */
    more?: Snippet
    /** Pasek pod narzędziami. */
    below?: Snippet
    children: Snippet
    footer: Snippet
  }
  let { icon, name, placeholder, searchLabel, filter = $bindable(), onclose, pick, tools, more, below, children, footer }: Props = $props()

  /** Pole dotykowe narzędzia ma 40 px, zwykłe 30. */
  const step = $derived(env.touch ? 42 : 32)
  let width = $state(0)
  const narrow = $derived(width > 0 && width < 14 * step + 150 + (pick ? 150 : 0) + (more ? 210 : 0))
</script>

<div class="tframe">
  <div class="bar" bind:clientWidth={width}>
    <strong class="name" title={name}><Icon name={icon} /> <span>{name}</span></strong>
    {@render pick?.()}
    <div class="tools">{@render tools(narrow)}</div>
    {#if more}<div class="tools">{@render more()}</div>{/if}
    <label class="search">
      <Icon name="search" size={16} />
      <input {placeholder} aria-label={searchLabel} bind:value={filter} />
    </label>
    <button class="ib" title={T('Zamknij tabelę')} onclick={onclose}><Icon name="x" /></button>
  </div>
  {@render below?.()}
  {@render children()}
  <footer>{@render footer()}</footer>
</div>

<style>
  .tframe {
    /* Pasek pod narzędziami bywa ukryty: tabela wypełnia resztę niezależnie od liczby wierszy. */
    display: flex;
    flex-direction: column;
    gap: 8px;
    height: 100%;
    min-height: 0;
  }
  .tframe > :global(.wrap) {
    flex: 1;
  }
  .tframe > :global(.pad) {
    flex: 1;
    margin: 0;
    padding: 12px;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: 220px;
    font-size: 0.9rem;
    white-space: nowrap;
  }
  .name span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .bar > :global(select) {
    width: auto;
    padding: 5px 8px;
    font-size: 0.85rem;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-radius: 12px;
    background: var(--field-bg);
    border: 1px solid var(--field-edge);
    overflow-x: auto;
    scrollbar-width: none;
  }
  .tools :global(.sep) {
    flex: none;
    width: 1px;
    height: 18px;
    margin: 0 3px;
    background: var(--field-edge);
  }
  .search {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 120px;
    max-width: 280px;
    margin-left: auto;
    padding: 0 10px;
    border-radius: 12px;
    border: 1px solid var(--field-edge);
    background: var(--field-bg);
    color: var(--ink-soft);
  }
  .search input {
    padding: 6px 0;
    border: none;
    background: none;
    box-shadow: none;
    font-size: 0.85rem;
  }
  footer {
    display: flex;
    gap: 14px;
    white-space: nowrap;
    font-size: 0.75rem;
    color: var(--ink-soft);
    font-variant-numeric: tabular-nums;
  }
  footer :global(.edit) {
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--accent);
  }
  footer :global(.err) {
    color: var(--danger, #dc2626);
  }
  /* Na komputerze tabelę ukrywa przycisk nad nią. */
  :global(html:not(.phone)) .bar > .ib {
    display: none;
  }
  @media (max-width: 700px) {
    .name {
      display: none;
    }
  }
  /* Telefon: narzędzia i szukanie w osobnych wierszach, zamyka się panel, a nie tabelę. */
  :global(.phone) .bar {
    flex-wrap: wrap;
  }
  :global(.phone) .bar > .name,
  :global(.phone) .bar > .ib {
    display: none;
  }
  :global(.phone) .tools {
    max-width: 100%;
  }
  :global(.phone) .search {
    max-width: none;
    min-height: 42px;
  }
  :global(.phone) footer {
    overflow-x: auto;
    white-space: nowrap;
    scrollbar-width: none;
  }
</style>
