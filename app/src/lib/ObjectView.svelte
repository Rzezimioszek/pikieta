<script lang="ts">
  // Jeden obiekt warstwy: atrybuty do edycji, powiązane obiekty i wypis działki. Ten sam widok w panelu i w tabeli.
  import { T } from './i18n'
  import FieldForm from './FieldForm.svelte'
  import { engine, type FeatureLinks } from './gml-engine'
  import { className, describeFeature, type GmlLayer } from './gml.svelte'
  import Icon from './Icon.svelte'
  import { gml2021 } from './gml2021/module.svelte'
  import { cameFrom, jumpBack } from './jumps.svelte'
  import Linked from './Linked.svelte'

  let { layer, feature }: { layer: GmlLayer; feature: number } = $props()

  const NONE: FeatureLinks = { out: [], in: [], missing: [] }
  let attrs = $state.raw<[string, string, boolean][]>([])
  let links = $state.raw<FeatureLinks>(NONE)
  $effect(() => {
    const i = feature
    void layer.attrRev
    void layer.lookRev
    void layer.index
    if (layer.status !== 'ready' || layer.released) return
    let stale = false
    // Powiązania pierwszy raz liczą się dla całego pliku: atrybuty na nie nie czekają.
    Promise.all([engine.properties(layer.doc, i), describeFeature(layer, i)]).then(
      ([p]) => !stale && (attrs = p),
      // Obiekt usunięty w międzyczasie: panel zostaje pusty.
      () => !stale && (attrs = []),
    )
    if (layer.isGml)
      engine.links(layer.doc, i).then(
        (l) => !stale && (links = l),
        () => {},
      )
    return () => (stale = true)
  })
  const back = $derived(cameFrom(layer, feature))
</script>

<div class="props">
  {#if back !== undefined}
    <button class="back" onclick={() => jumpBack(layer)}><Icon name="chevronLeft" size={14} /> {T('Wróć do: {0}', layer.index?.label[back] ?? '')}</button>
  {/if}
  <!-- Jedyna klasa nazywa się zwykle jak warstwa, więc nic by nie dodała. -->
  {#if layer.classes.length > 1 || layer.isGml || layer.index?.saves}<dl class="card">
    {#if layer.classes.length > 1 || layer.isGml}<dt>{T('Klasa')}</dt><dd>{className(layer.classOf(feature))}</dd>{/if}
    {#if layer.isGml || layer.index?.saves}<dt>{layer.isGml ? 'gml:id' : T('Klucz')}</dt><dd>{layer.index?.id[feature]}</dd>{/if}
  </dl>{/if}
  {#if layer.isGml && gml2021.on && (layer.full || engine.native)}
    {#await import('./gml2021/ObjectForm.svelte') then { default: ObjectForm }}<ObjectForm {layer} {feature} {attrs} {links} />{/await}
  {:else}<FieldForm {layer} {feature} cls={layer.classOf(feature)} {attrs} {links} />{/if}
  {#if links.in.length}
    <section class="into" aria-label={T('Obiekty, które wskazują na ten')}>
      <h4>{T('Obiekty, które wskazują na ten')}</h4>
      {#each links.in as g (g.key + g.cls)}<Linked {layer} from={feature} group={g} />{/each}
    </section>
  {/if}
</div>

<style>
  .props {
    display: grid;
    gap: 8px;
    min-width: 0;
  }
  .card {
    display: grid;
    grid-template-columns: fit-content(45%) 1fr;
    gap: 4px 14px;
    font-size: 0.8rem;
  }
  dt {
    color: var(--ink-soft);
  }
  dd {
    margin: 0;
    font-weight: 500;
    word-break: break-word;
  }
  .back {
    justify-self: start;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 5px 10px;
    font-size: 0.8rem;
  }
  .into {
    display: grid;
    gap: 2px;
    min-width: 0;
  }
  h4 {
    margin: 4px 0 2px;
    font-size: 0.82rem;
  }
</style>
