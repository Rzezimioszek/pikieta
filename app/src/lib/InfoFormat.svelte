<script lang="ts">
  // Ustawienia nakładki WMS: format odpowiedzi na kliknięcie narzędziem „Atrybuty” (GetFeatureInfo).
  import { T } from './i18n'
  import { infoFormats } from './identify'
  import type { OverlayEntry } from './project.svelte'
  import type { WmsService } from './services'
  import { setInfoFormat } from './workspace.svelte'

  let { entry, service }: { entry: OverlayEntry; service: WmsService } = $props()
  const formats = $derived(infoFormats(service))
</script>

<label class="sub crs" title={T('Format odpowiedzi serwera na GetFeatureInfo; wybór zapamiętuje się dla tej warstwy')}>
  {T('Atrybuty jako')}
  <select value={entry.info ?? ''} onchange={(e) => setInfoFormat(entry.id, e.currentTarget.value)} aria-label={T('Format atrybutów: {0}', service.label)}>
    <option value="">{T('automatycznie')}</option>
    {#await formats then list}{#each list as f (f)}<option value={f}>{f}</option>{/each}{/await}
  </select>
</label>

<style>
  label {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.78rem;
    color: var(--ink-soft);
  }
  select {
    flex: 1;
    min-width: 0;
    padding: 3px 6px;
    font-size: 0.78rem;
  }
</style>
