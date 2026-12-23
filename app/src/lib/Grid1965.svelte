<script lang="ts">
  // Siatka korekt układu 1965: stan, wskazanie pliku z TRANSPOL-u i układ odniesienia wyników.
  import { correction, setCorrection, setFrame } from './correction.svelte'
  import { loadGeo } from './crs'
  import { T } from './i18n'
  import { openExternal } from './portals.svelte'
  import { notify } from './project.svelte'

  let busy = $state(false)
  let input = $state<HTMLInputElement>()
  /** Strona z pakietem programu. */
  const PAGE = 'https://www.gov.pl/web/gugik/modele-danych'

  async function run(set: () => Promise<boolean>) {
    busy = true
    try {
      // Moduł układów sprawdza plik, więc musi być wczytany.
      await loadGeo()
      const kept = await set()
      if (!kept) notify(T('Siatka działa, ale nie udało się jej zapamiętać. Po ponownym uruchomieniu wskaż plik jeszcze raz.'), 'error')
      else notify(correction.loaded ? T('Siatka korekt układu 1965 jest włączona.') : T('Siatka korekt układu 1965 jest wyłączona.'))
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      busy = false
    }
  }
  function pick(e: Event & { currentTarget: HTMLInputElement }) {
    const f = e.currentTarget.files?.[0]
    e.currentTarget.value = ''
    if (f) run(() => setCorrection(f))
  }
</script>

<section aria-labelledby="g65-title">
  <h3 id="g65-title">{T('Układ 1965: siatka korekt GUGiK')}</h3>
  {#if correction.loaded}
    <p class="ok" role="status">{T('Włączona: przeliczenia układu 1965 mają dokładność ok. 2 cm, tak jak w programie TRANSPOL.')}</p>
    <label>
      {T('PL-2000 i PL-1992 w układzie odniesienia')}
      <select disabled={busy} value={correction.etrf89 ? '89' : '2000'} onchange={(e) => { const old = e.currentTarget.value === '89'; run(() => setFrame(old)) }}>
        <option value="2000">{T('PL-ETRF2000 (obowiązujący)')}</option>
        <option value="89">{T('PL-ETRF89 (dawny)')}</option>
      </select>
    </label>
  {:else}
    <p class="hint">
      {T('Bez siatki przeliczenie układu 1965 ma dokładność ok. 1 m. Siatka jest częścią programu TRANSPOL 2.06, a jego regulamin nie pozwala jej tu dołączyć. Pobierz program ze strony GUGiK, rozpakuj i wskaż plik PL_grid_001.bin z katalogu PROGRAMY. Regulamin dopuszcza użytek niekomercyjny, na inny potrzebna jest zgoda GUGiK.')}
    </p>
  {/if}
  <div class="row">
    <button disabled={busy} onclick={() => input?.click()}>{correction.loaded ? T('Wskaż inny plik') : T('Wskaż PL_grid_001.bin')}</button>
    {#if correction.loaded}
      <button disabled={busy} onclick={() => run(() => setCorrection(null))}>{T('Wyłącz siatkę')}</button>
    {:else}
      <button onclick={() => openExternal(PAGE)}>{T('Strona GUGiK')}</button>
    {/if}
  </div>
  <input bind:this={input} type="file" accept=".bin" hidden aria-label={T('Plik siatki korekt')} onchange={pick} />
</section>

<style>
  section {
    display: grid;
    gap: 6px;
    margin: 10px 0;
    padding: 10px 12px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
  }
  h3 {
    margin: 0;
    font-size: 0.9rem;
  }
  p {
    margin: 0;
    font-size: 0.82rem;
    line-height: 1.45;
  }
  .ok {
    color: var(--ok);
  }
  label {
    display: grid;
    gap: 4px;
    font-size: 0.82rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
