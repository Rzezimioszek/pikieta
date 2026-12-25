<script lang="ts">
  // Warstwa i baza PostGIS: zapis zmian do tabeli, z której jest kopią, albo nowa tabela z dowolnej warstwy.
  import { T } from './i18n'
  import { converting } from './gdal.svelte'
  import type { GmlLayer } from './gml.svelte'
  import Icon from './Icon.svelte'
  import { createTable, nameOf, postgis, refreshFromBase, saveToBase, sourceOfLayer, type Source } from './postgis.svelte'

  let { layer }: { layer: GmlLayer } = $props()
  let source = $state.raw<Source | null | undefined>(undefined)
  $effect(() => {
    void [layer.id, layer.geomRev]
    let stale = false
    sourceOfLayer(layer).then((s) => !stale && (source = s))
    return () => void (stale = true)
  })
  let schema = $state('public')
  // svelte-ignore state_referenced_locally
  let name = $state(layer.name.replace(/\.\w+$/, '').toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, '_'))
</script>

{#if source}
  <p class="hint">{T('Kopia tabeli {0} z bazy {1}.', `${source.table.schema}.${source.table.name}`, nameOf(source.connection))} {T('Do bazy trafiają same zmiany, w jednej transakcji i tylko, gdy nikt nie zmienił w międzyczasie tych samych wartości.')}</p>
  <div class="actions start">
    <button class="primary" disabled={!!converting.name} onclick={() => source && saveToBase(layer, source)}><Icon name="upload" size={16} /> {T('Zapisz zmiany w bazie')}</button>
    <button disabled={!!converting.name} onclick={() => source && refreshFromBase(layer, source)}><Icon name="reload" size={16} /> {T('Wczytaj od nowa')}</button>
  </div>
{:else if source === null}
  {#if postgis.current}
    <p class="hint">{T('Nowa tabela w bazie {0}, w układzie projektu. Istniejącej tabeli program nie zmieni.', nameOf(postgis.current))}</p>
    <form
      onsubmit={(e) => {
        e.preventDefault()
        void createTable(layer, schema.trim(), name.trim())
      }}
    >
      <label>{T('Schemat')}<input required bind:value={schema} spellcheck="false" autocomplete="off" /></label>
      <label>{T('Tabela')}<input required bind:value={name} spellcheck="false" autocomplete="off" /></label>
      <button class="primary" disabled={!!converting.name || !schema.trim() || !name.trim()}>{T('Zapisz jako tabelę')}</button>
    </form>
  {:else}
    <p class="hint">{T('Warstwę możesz zapisać w bazie PostGIS jako nową tabelę. Najpierw połącz się z bazą.')}</p>
    <div class="actions start"><button onclick={() => (postgis.open = true)}>{T('Połącz z bazą…')}</button></div>
  {/if}
{/if}

<style>
  p {
    margin: 0;
  }
  form {
    display: grid;
    grid-template-columns: 1fr 2fr;
    gap: 8px;
    align-items: end;
    margin-top: 6px;
  }
  label {
    display: grid;
    gap: 3px;
    min-width: 0;
    font-size: 0.8rem;
  }
  input {
    min-width: 0;
    padding: 5px 8px;
  }
  form button {
    grid-column: 1 / -1;
    justify-self: start;
  }
</style>
