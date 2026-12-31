<script lang="ts">
  // Obiekty powiązane z zaznaczonym: z warstw, z którymi jest powiązany, i z tych, które wskazują na niego.
    import { MAX_SELECT } from './limits'
  import { LOCALE, T } from './i18n'
  import { engine, type Cells } from './gml-engine'
  import { featureKey, gml, gmlSelection, layerTab, type GmlLayer } from './gml.svelte'
  import { having, keysOf, targetOf, usable } from './links.svelte'
  import { notify, openLayerDoc } from './project.svelte'

  interface Props {
    layer: GmlLayer
    cls: string
    selected: number[]
    onfocus: (layer: GmlLayer, feature: number) => void
  }
  let { layer, cls, selected, onfocus }: Props = $props()

  interface Side {
    id: string
    key: string
    layer: GmlLayer
    cls: string
    field: string
  }
  const sides = $derived.by((): Side[] => {
    const out = layer.links.flatMap((k): Side[] => {
      const t = targetOf(k)
      return k.cls === cls && usable(t) ? [{ id: k.id, key: k.key, layer: t, cls: k.toCls, field: k.to }] : []
    })
    for (const l of gml.layers) {
      if (!usable(l)) continue
      for (const k of l.links) if (k.layer === layer.id && k.toCls === cls) out.push({ id: `${k.id}<`, key: k.to, layer: l, cls: k.cls, field: k.key })
    }
    return out
  })

  /** Tyle obiektów widać na liście. */
  const SHOWN = 20
  interface Found {
    list: number[]
    cells: Cells[]
    names: string[]
    error?: string
  }
  let found = $state.raw<Record<string, Found>>({})
  $effect(() => {
    const [n, all] = [selected[0], sides]
    void layer.attrRev
    void layer.dataRev
    let stale = false
    for (const s of all) {
      void s.layer.attrRev
      void s.layer.dataRev
      void s.layer.lookRev
      const load = async (): Promise<Found> => {
        const list = await having(s.layer, s.cls, s.field, await keysOf(layer, cls, s.key, [n]))
        const [f, cells] = await Promise.all([engine.fields(s.layer.doc, s.cls), engine.cells(s.layer.doc, list.slice(0, SHOWN))])
        return { list, cells, names: f.keys }
      }
      load()
        .catch((e): Found => ({ list: [], cells: [], names: [], error: e instanceof Error ? e.message : String(e) }))
        .then((r) => !stale && (found = { ...found, [s.id]: r }))
    }
    return () => (stale = true)
  })

  /** Pierwsze wypełnione pola poza wspólnym. */
  const about = (s: Side, f: Found, c: Cells) =>
    f.names
      .map((k, i): [string, string] => [k, c[4][i] ?? ''])
      .filter(([k, v]) => v && k !== s.field && v !== c[1])
      .slice(0, 3)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' · ')

  function show(s: Side, n: number) {
    openLayerDoc('gml', s.layer.id)
    layerTab.id = 'object'
    onfocus(s.layer, n)
  }
  async function selectAll(s: Side) {
    try {
      const list = await having(s.layer, s.cls, s.field, await keysOf(layer, cls, s.key, selected))
      if (list.length > MAX_SELECT) return notify(T('Najwyżej {0} obiektów naraz: zawęź tabelę szukaniem.', MAX_SELECT.toLocaleString(LOCALE)), 'error')
      gmlSelection.clear()
      for (const n of list) gmlSelection.add(featureKey(s.layer.id, n))
      openLayerDoc('gml', s.layer.id)
      notify(T('Zaznaczono powiązane obiekty: {0}.', list.length.toLocaleString(LOCALE)))
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
    }
  }
</script>

{#each sides as s (s.id)}
  {@const f = found[s.id]}
  <section class="related" aria-label={T('Powiązane: {0}', s.layer.name)}>
    <h4>{s.layer.name}<span class="n">{f ? f.list.length.toLocaleString(LOCALE) : '…'}</span></h4>
    {#if f?.error}<p class="error">{f.error}</p>{/if}
    {#if f?.cells.length}
      <ul>
        {#each f.cells as c (c[0])}
          <li><button onclick={() => show(s, c[0])}><strong>{c[1]}</strong><small>{about(s, f, c)}</small></button></li>
        {/each}
      </ul>
      {#if f.list.length > SHOWN}<p class="hint">{T('Pokazano {0} z {1}.', SHOWN, f.list.length.toLocaleString(LOCALE))}</p>{/if}
    {:else if f && !f.error}
      <p class="hint">{T('Brak powiązanych obiektów.')}</p>
    {/if}
    {#if f?.list.length || selected.length > 1}
      <button class="mini" onclick={() => selectAll(s)}>{selected.length > 1 ? T('Zaznacz powiązane z zaznaczonymi ({0})', selected.length) : T('Zaznacz powiązane')}</button>
    {/if}
  </section>
{/each}

<style>
  .related {
    display: grid;
    gap: 6px;
    padding-top: 8px;
  }
  h4 {
    display: flex;
    gap: 8px;
    margin: 0;
    font-size: 0.84rem;
  }
  .n {
    font-weight: 400;
    color: var(--ink-soft);
  }
  ul {
    display: grid;
    gap: 4px;
    max-height: 260px;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }
  li button {
    display: grid;
    width: 100%;
    padding: 5px 10px;
    text-align: left;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  small {
    font-weight: 400;
    color: var(--ink-soft);
  }
  p {
    margin: 0;
    font-size: 0.78rem;
  }
  .mini {
    justify-self: start;
  }
</style>
