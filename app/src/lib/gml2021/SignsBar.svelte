<script lang="ts">
  // Pełne znaki umowne na mapie: włączenie, skala arkusza i położenie opisów.
  import type { GmlLayer } from '../gml.svelte'
  import { openFull } from '../gml.svelte'
  import { engine } from '../gml-engine'
  import { T } from '../i18n'
  import Icon from '../Icon.svelte'
  import { labelMove } from '../labelmove.svelte'
  import { saveLabels } from './labels'
  import { setSigns, signing } from './module.svelte'
  import { SHEETS } from './signs'

  let { layer }: { layer: GmlLayer } = $props()
  const loaded = $derived(engine.native || layer.full)
  let busy = $state(false)
  async function save() {
    busy = true
    await saveLabels(layer)
    busy = false
  }
  function move(turning: boolean) {
    labelMove.on = !(labelMove.on && signing.turning === turning)
    signing.turning = turning
  }
</script>

<section aria-label={T('Znaki umowne')}>
  <label class="check"><input type="checkbox" checked={signing.on} onchange={(e) => setSigns({ on: e.currentTarget.checked })} /> {T('Pełne znaki umowne')}</label>
  {#if signing.on}
    {#if loaded}
      <label>
        {T('Skala mapy')}
        <select value={signing.sheet} onchange={(e) => setSigns({ sheet: Number(e.currentTarget.value) })}>
          <option value={0}>{T('jak widok')}</option>
          {#each SHEETS as s (s)}<option value={s}>1:{s}</option>{/each}
        </select>
      </label>
      <div class="row" role="group" aria-label={T('Opisy')}>
        <button class:on={labelMove.on && !signing.turning} aria-pressed={labelMove.on && !signing.turning} title={T('Przeciągnij opis na mapie. Przesunięty zapisuje się w pliku jako PrezentacjaGraficzna; Alt+klik przywraca automatyczny.')} onclick={() => move(false)}><Icon name="pan" /> {T('Przesuń opisy')}</button>
        <button class:on={labelMove.on && signing.turning} aria-pressed={labelMove.on && signing.turning} title={T('Przeciągnij opis, żeby go obrócić, co 5 stopni. Przy przesuwaniu obraca też Shift.')} onclick={() => move(true)}><Icon name="redo" /> {T('Obróć opisy')}</button>
        <button disabled={busy} title={T('Zapisuje położenie automatycznych opisów zaznaczonych obiektów, a bez zaznaczenia całej warstwy, żeby inne programy pokazały je w tych samych miejscach.')} onclick={save}><Icon name="save" /> {T('Zapisz opisy w pliku')}</button>
      </div>
    {:else}
      <p class="hint">{T('Warstwa jest wczytana bez modułu danych, więc ma znaki uproszczone.')}</p>
      <button onclick={() => openFull(layer)}>{T('Wczytaj ponownie')}</button>
    {/if}
  {/if}
</section>

<style>
  section {
    display: grid;
    gap: 6px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--field-edge);
    font-size: 0.84rem;
  }
  label {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  select {
    width: auto;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .row button {
    padding: 4px 8px;
    font-size: 0.8rem;
  }
  .on {
    border-color: var(--accent);
    color: var(--accent);
  }
</style>
