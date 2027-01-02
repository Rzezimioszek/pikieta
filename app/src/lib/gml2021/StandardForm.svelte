<script lang="ts">
  // Atrybuty istniejącego obiektu jako formularz standardu: każde pole klasy, także to, którego w pliku nie ma.
  import { T } from '../i18n'
  import { engine, type FeatureLinks } from '../gml-engine'
  import type { GmlLayer } from '../gml.svelte'
  import Linked from '../Linked.svelte'
  import type { Values } from './build'
  import { placed, putField, targets, toValues } from './make.svelte'
  import type { BaseName } from './standard'
  import StandardFields from './StandardFields.svelte'

  let { layer, feature, base, links }: { layer: GmlLayer; feature: number; base: BaseName; links: FeatureLinks } = $props()

  let values = $state.raw<Values | null>(null)
  $effect(() => {
    void [layer.attrRev, layer.dataRev]
    const i = feature
    let stale = false
    engine.object(layer.doc, i).then(
      (o) => !stale && (values = toValues(o.fields)),
      () => !stale && (values = null),
    )
    return () => (stale = true)
  })
  const id = $derived(values?.idIIP?.[0]?.c)
  const DATES: [string, string][] = [
    ['startObiekt', T('utworzony')],
    ['startWersjaObiekt', T('ta wersja od')],
    ['koniecWersjaObiekt', T('ta wersja do')],
    ['koniecObiekt', T('zakończony')],
  ]
</script>

{#snippet linked(name: string)}
  {#each links.out.filter((g) => g.key === name) as g (g.cls)}<Linked {layer} from={feature} group={g} />{/each}
  {#each links.missing.filter(([k]) => k === name) as [, href] (href)}<p class="gone" title={href}>{T('Nie ma w tym pliku: {0}', href)}</p>{/each}
{/snippet}

{#if values}
  <dl>
    {#if id}<dt>idIIP</dt><dd>{id.przestrzenNazw} · {id.lokalnyId}</dd>{/if}
    {#each DATES as [k, label] (k)}{#if values[k]?.[0]?.t}<dt title={k}>{label}</dt><dd>{values[k][0].t!.replace('T', ' ')}</dd>{/if}{/each}
  </dl>
  {#key feature}
    <StandardFields {base} cls={layer.classOf(feature)} {values} {linked} pick={(c) => targets(layer, base, c, feature)} place={(c) => placed(layer, base, c, feature)} onput={(f, items) => void putField(layer, feature, base, f, items)} />
  {/key}
{/if}

<style>
  dl {
    display: grid;
    grid-template-columns: fit-content(45%) 1fr;
    gap: 2px 12px;
    margin: 0 0 6px;
    font-size: 0.78rem;
  }
  dt {
    color: var(--ink-soft);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .gone {
    margin: 0;
    color: var(--ink-soft);
    overflow-wrap: anywhere;
  }
</style>
