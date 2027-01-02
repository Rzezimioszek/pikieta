<script lang="ts">
  // Formularz standardu dla klas z 2021 r.; pozostałe obiekty (starszy standard, inne schematy) mają zwykły.
  import type { ComponentProps } from 'svelte'
  import { engine } from '../gml-engine'
  import FieldForm from '../FieldForm.svelte'
  import type { FeatureLinks } from '../gml-engine'
  import { KINDS } from './make.svelte'
  import StandardForm from './StandardForm.svelte'
  import { STANDARD, type BaseName } from './standard'

  let { layer, feature, attrs, links }: Omit<ComponentProps<typeof FieldForm>, 'cls' | 'links' | 'onput'> & { links: FeatureLinks } = $props()
  const cls = $derived(layer.classOf(feature))
  let base = $state<BaseName | null | undefined>()
  $effect(() => {
    const [c, i] = [cls, feature]
    void layer.attrRev
    let stale = false
    engine.object(layer.doc, i).then(
      ({ ns }) => !stale && (base = (Object.keys(STANDARD) as BaseName[]).find((b) => STANDARD[b].namespace === ns && KINDS.some((k) => k.base === b && k.cls === c)) ?? null),
      () => !stale && (base = null),
    )
    return () => (stale = true)
  })
</script>

{#if base}<StandardForm {layer} {feature} {base} {links} />
{:else if base === null}<FieldForm {layer} {feature} {cls} {attrs} {links} />{/if}
