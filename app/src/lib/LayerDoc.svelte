<script lang="ts">
  // Właściwości warstwy z pliku albo rastra: nagłówek i widok. Na komputerze pod drzewem warstw, na telefonie
  // w wysuwanym panelu.
  import { LOCALE, T } from './i18n'
  import { findLayer, gmlSelection, type GmlLayer } from './gml.svelte'
  import Icon from './Icon.svelte'
  import { closeLayerDoc, env, layerDoc, openSheet } from './project.svelte'
  import { rasters } from './raster.svelte'

  interface Props {
    onzoomgml: (target: string[] | { layer: string }) => void
    onfocusgml: (layer: GmlLayer, feature: number) => void
  }
  let { onzoomgml, onfocusgml }: Props = $props()

  const doc = $derived(layerDoc())
  const layer = $derived(doc?.kind === 'gml' ? findLayer(doc.id) : undefined)
  const raster = $derived(doc?.kind === 'raster' ? rasters.layers.find((l) => l.id === doc.id) : undefined)

  let body = $state<HTMLElement>()
  $effect(() => {
    // Nowe zaznaczenie: atrybuty są na górze, więc widok też.
    if (gmlSelection.size && !env.phone) body?.scrollTo({ top: 0 })
  })
</script>

<section class="layerdoc" aria-labelledby="layer-heading">
  <header>
    {#if env.phone}<button class="close" aria-label={T('Wróć do listy')} onclick={() => openSheet('layers')}><Icon name="chevronLeft" /></button>{/if}
    <div class="titles" id="layer-heading">
      {#if layer}
        <strong class="title" title={layer.name}>{layer.name}</strong>
        <span class="sub">
          {layer.isGml ? T('Warstwa GML') : T('Warstwa')} · {layer.status === 'loading' ? T('wczytywanie…') : T('{0} obiektów', layer.count.toLocaleString(LOCALE))}{layer.dirty ? ' ' + T('· zmieniona') : ''}
        </span>
      {:else if raster}
        <strong class="title" title={raster.name}>{raster.name}</strong>
        <span class="sub">{raster.info.kind === 'cloud' ? T('Chmura punktów') : raster.info.kind === 'model' ? T('Model 3D') : 'Raster'}</span>
      {/if}
    </div>
    <button class="close" title={T('Zamknij')} aria-label={T('Zamknij właściwości warstwy')} onclick={() => closeLayerDoc()}><Icon name="x" /></button>
  </header>
  <div class="body" bind:this={body}>
    {#if raster}
      {#await import('./RasterView.svelte') then { default: RasterView }}
        {#key raster.id}<RasterView layer={raster} />{/key}
      {/await}
    {:else if layer}
      {#await import('./GmlView.svelte') then { default: GmlView }}
        {#key layer.id}<GmlView {layer} onzoom={onzoomgml} onfocus={onfocusgml} />{/key}
      {/await}
    {/if}
  </div>
</section>

<style>
  .layerdoc {
    display: grid;
    grid-template-rows: auto 1fr;
    min-width: 0;
    min-height: 0;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 2px 8px;
  }
  .titles {
    display: grid;
    flex: 1;
    min-width: 0;
  }
  .title,
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    font-size: 0.95rem;
    font-weight: 650;
  }
  .sub {
    font-size: 0.74rem;
    color: var(--ink-soft);
  }
  .close {
    display: grid;
    place-items: center;
    flex: none;
    width: 30px;
    height: 30px;
    padding: 0;
    border: none;
    border-radius: 9px;
    background: transparent;
  }
  .body {
    min-height: 0;
    overflow: auto;
    padding: 2px 2px 10px;
    container-type: inline-size;
    scrollbar-width: thin;
  }
  :global(html:not(.phone)) .body :global(.actions button),
  :global(html:not(.phone)) .body :global(select.fmt) {
    padding: 6px 10px;
    border-radius: 11px;
    font-size: 0.8rem;
  }
  /* Kliknięty obiekt: jego atrybuty przed resztą właściwości warstwy. */
  :global(html:not(.phone)) .body :global(.calc > .picked) {
    order: -1;
  }
  :global(.phone) header {
    padding: 0 12px 10px;
  }
  :global(.phone) .close {
    width: 42px;
    height: 42px;
  }
  :global(.phone) .body {
    padding: 14px;
  }
</style>
