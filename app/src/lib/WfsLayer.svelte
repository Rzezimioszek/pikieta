<script lang="ts">
  // Obiekty pobrane do edycji z usługi WFS: logowanie, wysłanie zmian i pobranie od nowa.
  import type { GmlLayer } from './gml.svelte'
  import Icon from './Icon.svelte'
  import { T } from './i18n'
  import ServiceLogin from './ServiceLogin.svelte'
  import { refreshFromService, sendToService, wfst } from './wfst.svelte'

  let { layer }: { layer: GmlLayer } = $props()
  const o = $derived(layer.origin.wfs!)
</script>

<p class="hint">{T('Obiekty warstwy {0} z usługi {1}.', o.typeName, new URL(o.url).host)} {T('Do usługi trafiają same zmiany, w jednym zapytaniu i tylko, gdy nikt nie zmienił w międzyczasie tych samych obiektów.')}</p>
<div class="actions start">
  <button class="primary" disabled={!!wfst.busy} onclick={() => sendToService(layer)}><Icon name="upload" size={16} /> {wfst.busy || T('Wyślij zmiany')}</button>
  <button disabled={!!wfst.busy} onclick={() => refreshFromService(layer)}><Icon name="reload" size={16} /> {T('Pobierz od nowa')}</button>
</div>
<ServiceLogin url={o.url} />

<style>
  p {
    margin: 0;
  }
</style>
