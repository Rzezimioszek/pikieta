<script lang="ts" module>
  // Rozwinięte grupy: wspólne dla karty „Analiza” i poszerzonego okna, zostają po ponownym uruchomieniu.
  const KEY = 'pikieta.toolgroups.v1'
  function stored(): string[] {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) ?? '[]')
      return Array.isArray(v) ? v.map(String) : []
    } catch {
      return []
    }
  }
  const list = $state({ open: stored(), query: '' })
</script>

<script lang="ts">
  // Wszystkie narzędzia analizy: wyszukiwarka i kategorie do rozwinięcia.
  import { slide } from 'svelte/transition'
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import type { IconName } from './icons'
  import { importModel, modelTools } from './models.svelte'
  import { dur, MOTION } from './motion'
  import { showScripts } from './project.svelte'
  import { toolIcon } from './toolicons'
  import { TOOLS, type Tool } from './tools.svelte'

  let { onpick }: { onpick: (tool: string) => void } = $props()
  /** Po wybraniu narzędzia lista wraca do kategorii. */
  function pick(t: string) {
    list.query = ''
    onpick(t)
  }

  /** Narzędzia, których ikony oznaczają swoje grupy. */
  const SIGNS = ['polacz_warstwy', 'wierzcholki', 'zlacz_przestrzennie', 'tin', 'teren', 'trasa', 'cieki']
  const iconOf = (tools: Tool[]): IconName => toolIcon(tools.find((t) => SIGNS.includes(t.name))?.name ?? '') ?? 'sliders'

  const fold = (s: string) => s.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '')
  const words = $derived(fold(list.query).split(/\s+/).filter(Boolean))
  const groups = $derived.by(() => {
    const named = (t: Tool) => words.every((w) => fold(t.title).includes(w))
    const hits = [...modelTools(), ...TOOLS].filter((t) => words.every((w) => fold(`${t.title} ${t.about} ${t.group} ${t.name}`).includes(w)))
    // Trafienie w nazwie przed trafieniem w opisie; kolejność grup idzie za tym.
    if (words.length) hits.sort((a, b) => Number(named(b)) - Number(named(a)))
    return [...new Set(hits.map((t) => t.group))].map((g) => ({ name: g, tools: hits.filter((t) => t.group === g) }))
  })
  function toggle(g: string) {
    list.open = list.open.includes(g) ? list.open.filter((x) => x !== g) : [...list.open, g]
    try {
      localStorage.setItem(KEY, JSON.stringify(list.open))
    } catch {
      // Bez zapisu grupy pamięta się do zamknięcia programu.
    }
  }
  async function load() {
    const m = await importModel()
    if (m) pick(`model:${m.id}`)
  }
</script>

<div class="toollist">
  <input
    type="search"
    placeholder={T('Szukaj narzędzia')}
    aria-label={T('Szukaj narzędzia')}
    bind:value={list.query}
    onkeydown={(e) => {
      const first = groups[0]?.tools[0]
      if (e.key === 'Enter' && words.length && first) pick(first.name)
      else if (e.key === 'Escape' && list.query) {
        e.stopPropagation()
        list.query = ''
      }
    }}
  />
  {#each groups as g (g.name)}
    {@const open = words.length > 0 || list.open.includes(g.name)}
    <section class:open>
      <button class="cat" aria-expanded={open} disabled={words.length > 0} onclick={() => toggle(g.name)}>
        <Icon name={iconOf(g.tools)} size={18} />
        <span>{g.name}</span>
        <small>{g.tools.length}</small>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={14} />
      </button>
      {#if open}
        <div class="items" transition:slide={{ duration: words.length ? 0 : dur(MOTION.base) }}>
          {#each g.tools as t (t.name)}
            <button class="item" title={t.about} onclick={() => pick(t.name)}>
              <Icon name={toolIcon(t.name) ?? 'sliders'} size={16} />
              <span><strong>{t.title}</strong>{#if words.length}<small>{t.about}</small>{/if}</span>
            </button>
          {/each}
        </div>
      {/if}
    </section>
  {:else}<p class="hint">{T('Nie ma takiego narzędzia.')}</p>{/each}
  <div class="more">
      <button title={T('Wykonane analizy: podgląd parametrów i ponowienie')} onclick={() => pick('historia')}><Icon name="clock" size={16} /> {T('Historia')}</button>
      <button title={T('Powtarzalna praca zapisana jako polecenia')} onclick={showScripts}><Icon name="code" size={16} /> {T('Skrypty')}</button>
      <button onclick={load}><Icon name="upload" size={16} /> {T('Wczytaj model z pliku')}</button>
  </div>
</div>

<style>
  .toollist {
    display: grid;
    align-content: start;
    gap: 6px;
    min-width: 0;
  }
  input {
    width: 100%;
    min-width: 0;
    margin-bottom: 2px;
  }
  section {
    min-width: 0;
    overflow: hidden;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    background: var(--field-bg);
  }
  .cat,
  .item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    border: none;
    border-radius: 0;
    background: transparent;
    justify-content: flex-start;
    text-align: left;
  }
  .cat {
    min-height: 42px;
    padding: 8px 10px;
    font-size: 0.82rem;
    font-weight: 650;
    opacity: 1;
  }
  .cat span {
    flex: 1;
    min-width: 0;
  }
  .cat small {
    padding: 0 7px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    font-size: 0.68rem;
    line-height: 1.7;
  }
  .toollist :is(.cat, .item, .more button) > :global(svg:first-child) {
    flex: none;
    color: var(--accent);
  }
  .items {
    border-top: 1px solid var(--field-edge);
    padding: 3px 0;
  }
  .item {
    min-height: 34px;
    padding: 5px 10px 5px 14px;
    font-size: 0.78rem;
  }
  .item strong {
    display: block;
    font-weight: 550;
  }
  .item small {
    display: block;
    font-size: 0.7rem;
    line-height: 1.3;
    color: var(--ink-soft);
  }
  .more {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .more button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex: 1 1 auto;
    justify-content: center;
    min-height: 34px;
    padding: 5px 10px;
    border-radius: 10px;
    font-size: 0.76rem;
  }
  :global(html.touch) :is(.item, .more button) {
    min-height: 42px;
  }
</style>
