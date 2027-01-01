<script lang="ts">
  // Styl kafli wektorowych w ustawieniach warstwy: włączenie, tło i lista tego, czego program nie odtwarza.
  import { T } from './i18n'
  import type { WmsService } from './services'

  let { service }: { service: WmsService } = $props()
  const style = $derived(service.tileStyle!)
</script>

<label><input type="checkbox" checked={!style.off} onchange={(e) => (style.off = !e.currentTarget.checked || undefined)} /> {T('Wygląd ze stylu źródła')}</label>
{#if !style.off}
  <label><input type="checkbox" checked={style.ground !== false} onchange={(e) => (style.ground = e.currentTarget.checked ? undefined : false)} /> {T('Tło stylu (zasłania warstwy pod spodem)')}</label>
  {#if style.notes?.length}
    <details>
      <summary>{T('Czego nie odtworzono ({0})', style.notes.length)}</summary>
      <ul>
        {#each style.notes as n (n)}<li>{n}</li>{/each}
      </ul>
    </details>
  {/if}
{/if}

<style>
  label {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.82rem;
  }
  details {
    font-size: 0.8rem;
  }
  summary {
    cursor: pointer;
  }
  ul {
    margin: 4px 0;
    padding-left: 18px;
    overflow-wrap: anywhere;
  }
</style>
