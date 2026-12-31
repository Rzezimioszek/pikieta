<script lang="ts">
  // Obiekty wskazane jednym atrybutem: rozwijane, z ich atrybutami i dalszymi powiązaniami, oraz przejście do obiektu.
    import { MAX_SELECT } from './limits'
  import { LOCALE, T } from './i18n'
  import { engine, type FeatureLinks, type LinkGroup } from './gml-engine'
  import { className, featureKey, gmlSelection, type GmlLayer } from './gml.svelte'
  import Icon from './Icon.svelte'
  import { jumpTo } from './jumps.svelte'
  import Self from './Linked.svelte'
  import LinkText from './LinkText.svelte'
  import { notify } from './project.svelte'

  interface Props {
    layer: GmlLayer
    /** Obiekt pokazany w panelu: do niego wraca się po przejściu, także z głębszego poziomu. */
    from: number
    group: LinkGroup
  }
  let { layer, from, group }: Props = $props()

  interface Info {
    attrs: [string, string, boolean][]
    links: FeatureLinks
    error?: string
  }
  let all = $state(false)
  let open = $state<Record<number, boolean>>({})
  let info = $state.raw<Record<number, Info>>({})
  /** Pola techniczne, które przesłaniałyby treść; pełną listę widać po przejściu do obiektu. */
  const technical = (k: string) => /^(idIIP\b|startObiekt|startWersjaObiekt|koniec)/.test(k)

  async function toggle(n: number) {
    open[n] = !open[n]
    if (!open[n] || info[n]) return
    const none: FeatureLinks = { out: [], in: [], missing: [] }
    const got = await Promise.all([engine.properties(layer.doc, n), engine.links(layer.doc, n)]).then(
      ([attrs, links]): Info => ({ attrs: attrs.filter(([k, v]) => v && !technical(k)), links }),
      (e): Info => ({ attrs: [], links: none, error: e instanceof Error ? e.message : String(e) }),
    )
    info = { ...info, [n]: got }
  }
  function select() {
    if (group.list.length > MAX_SELECT) return notify(T('Najwyżej {0} obiektów naraz: zawęź tabelę szukaniem.', MAX_SELECT.toLocaleString(LOCALE)), 'error')
    gmlSelection.clear()
    for (const n of group.list) gmlSelection.add(featureKey(layer.id, n))
  }
</script>

{#snippet item(n: number, label: string)}
  <div class="item">
    <button class="head" aria-expanded={!!open[n]} onclick={() => toggle(n)}>
      <Icon name={open[n] ? 'chevronDown' : 'chevronRight'} size={14} />
      <strong>{label || T('obiekt {0}', n + 1)}</strong><small>{className(group.cls)}</small>
    </button>
    <button class="go" title={T('Przejdź do obiektu')} aria-label={T('Przejdź do obiektu {0}', label)} onclick={() => jumpTo(layer, from, n)}><Icon name="arrow" size={14} /></button>
  </div>
  {#if open[n]}
    {@const i = info[n]}
    <div class="inside">
      {#if !i}<p class="hint">{T('Wczytywanie…')}</p>
      {:else if i.error}<p class="error">{i.error}</p>
      {:else}
        <dl>
          {#each i.attrs as [k, v] (k)}
            {@const groups = i.links.out.filter((g) => g.key === k)}
            <dt title={k} class:wide={groups.length > 0}>{k.split('.').pop()}</dt>
            <dd class:wide={groups.length > 0}>{#each groups as g (g.cls)}<Self {layer} {from} group={g} />{:else}<LinkText text={v} />{/each}</dd>
          {/each}
        </dl>
        {#each i.links.in as g (g.key + g.cls)}<Self {layer} {from} group={g} />{/each}
      {/if}
    </div>
  {/if}
{/snippet}

{#if group.list.length === 1}
  {@render item(group.list[0], group.labels[0])}
{:else}
  <button class="head" aria-expanded={all} onclick={() => (all = !all)}>
    <Icon name={all ? 'chevronDown' : 'chevronRight'} size={14} />
    <strong>{className(group.cls)}</strong><small>{group.list.length.toLocaleString(LOCALE)}</small>
  </button>
  {#if all}
    <div class="many">
      {#each group.labels as label, k (k)}{@render item(group.list[k], label)}{/each}
      {#if group.list.length > group.labels.length}<p class="hint">{T('Pokazano {0} z {1}.', group.labels.length, group.list.length.toLocaleString(LOCALE))}</p>{/if}
      <button class="mini" onclick={select}>{T('Zaznacz wszystkie')}</button>
    </div>
  {/if}
{/if}

<style>
  .item {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
  }
  .head,
  .go {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    padding: 3px 4px;
    border: none;
    border-radius: 8px;
    background: transparent;
    font-size: 0.82rem;
    text-align: left;
  }
  .head {
    flex: 1;
  }
  .head:hover,
  .go:hover {
    background: color-mix(in srgb, var(--ink) 7%, transparent);
  }
  .go {
    flex: none;
    padding: 5px 7px;
    color: var(--accent);
  }
  :global(:is(html.phone, html.touch)) :is(.head, .go) {
    min-height: 40px;
    min-width: 40px;
  }
  strong {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ink-soft);
  }
  .inside,
  .many {
    display: grid;
    gap: 3px;
    min-width: 0;
    margin: 1px 0 4px 5px;
    padding-left: 6px;
    border-left: 2px solid var(--field-edge);
  }
  dl {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    gap: 3px 8px;
    margin: 0;
    font-size: 0.8rem;
  }
  dt {
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--ink-soft);
  }
  dd {
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
  }
  /* Zagnieżdżone obiekty dostają całą szerokość: w wąskim panelu dwie kolumny zgniotłyby tekst. */
  .wide {
    grid-column: 1 / -1;
  }
  dt.wide {
    margin-bottom: -3px;
  }
  .mini {
    justify-self: start;
    padding: 4px 10px;
    font-size: 0.78rem;
  }
</style>
