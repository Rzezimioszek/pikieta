<script lang="ts">
  // Ustawienia porównania: co pokazuje druga mapa i jak przebiega linia.
  import { T } from './i18n'
  import { compare, defaultOther } from './compare.svelte'
  import { basemapChoices, serviceOf, timeOf, whyUnavailable } from './layers.svelte'
  import { ui } from './project.svelte'
  import TimeSlider from './TimeSlider.svelte'
  import { compositions } from './views.svelte'

  if (!compare.what) compare.what = defaultOther()
  const other = $derived(compare.what.startsWith('b:') ? serviceOf(compare.what.slice(2)) : undefined)
  const mine = $derived(ui.basemap === 'none' ? undefined : serviceOf(ui.basemap))
</script>

<div class="calc">
  <p class="hint">{T('Przeciągnij linię na mapie. Obie mapy przesuwają się razem; klikanie i narzędzia dotyczą pierwszej.')}</p>

  <h3>{compare.rows ? T('Mapa górna') : T('Mapa lewa')}</h3>
  <p class="sub">{T('To, co masz teraz na mapie. Podkład: {0}.', mine?.label ?? T('Bez podkładu'))}</p>
  {#if mine?.time}<TimeSlider service={mine} value={timeOf(mine)} onchange={(at) => (ui.times[mine.id] = at)} />{/if}

  <h3>{compare.rows ? T('Mapa dolna') : T('Mapa prawa')}</h3>
  <select bind:value={compare.what} aria-label={T('Druga mapa')}>
    <optgroup label={T('Podkład')}>
      {#each basemapChoices() as b (b.id)}<option value={`b:${b.id}`} disabled={!!whyUnavailable(b)}>{b.label}</option>{/each}
    </optgroup>
    {#if compositions().length}
      <optgroup label={T('Widoki')}>
        {#each compositions() as v (v.id)}<option value={`v:${v.id}`}>{v.name}</option>{/each}
      </optgroup>
    {/if}
  </select>
  {#if other?.time}<TimeSlider service={other} value={timeOf(other, compare.times)} onchange={(at) => (compare.times[other.id] = at)} />{/if}
  {#if other}
    <label class="chk"><input type="checkbox" bind:checked={compare.layers} /> {T('Te same warstwy co na pierwszej mapie')}</label>
  {:else}
    <p class="sub">{T('Widok z warstwami zapiszesz w panelu warstw, w części „Widoki”.')}</p>
  {/if}

  <h3>{T('Linia podziału')}</h3>
  <div class="seg" role="group" aria-label={T('Linia podziału')}>
    <button aria-pressed={!compare.rows} class:primary={!compare.rows} onclick={() => (compare.rows = false)}>{T('Pionowa')}</button>
    <button aria-pressed={compare.rows} class:primary={compare.rows} onclick={() => (compare.rows = true)}>{T('Pozioma')}</button>
  </div>
</div>

<style>
  .calc {
    display: grid;
    gap: 10px;
  }
  h3 {
    margin: 6px 0 0;
    font-size: 0.88rem;
  }
  .sub,
  .hint {
    margin: 0;
    font-size: 0.8rem;
    color: var(--ink-soft);
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.85rem;
  }
  .seg {
    display: flex;
    gap: 6px;
  }
</style>
