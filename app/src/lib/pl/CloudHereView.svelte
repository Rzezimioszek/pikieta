<script lang="ts">
  // Chmura punktów ze wskazanego miejsca: lista arkuszy GUGiK i wielkość wycinka.
  import { engine } from '../gml-engine'
  import { T } from '../i18n'
  import { followLink } from '../portals.svelte'
  import { cloudHere, cutCloud } from './cloudhere.svelte'

  let side = $state(100)
</script>

<div class="calc">
  {#if !cloudHere.at}
    <p class="hint">{T('Kliknij mapę prawym przyciskiem albo przytrzymaj palec i wybierz „Chmura punktów stąd”.')}</p>
  {:else}
    {#if engine.native}
      <label class="field">
        {T('Wycinek wokół wskazanego miejsca')}
        <select bind:value={side} disabled={!!cloudHere.cancel}>
          {#each [50, 100, 200, 300, 500] as s (s)}<option value={s}>{s} × {s} m</option>{/each}
        </select>
      </label>
      <p class="sub">{T('Program pobiera tylko potrzebne części arkusza. Serwer GUGiK jest wolny: 100 × 100 m z dużego arkusza trwa około minuty.')}</p>
      <p class="sub">{T('Arkusz powyżej 40 MB jest czytany wybiórczo i miejscami może zabraknąć części punktów (w próbach średnio 0,04%, najgorzej 3,5%). Do dokładnych pomiarów pobierz cały arkusz.')}</p>
    {:else}
      <p class="hint">{T('Sam wycinek pobierze wersja na komputer: serwer GUGiK nie pozwala stronom czytać plików. Tu możesz pobrać cały arkusz i wczytać go przez „Dodaj plik”.')}</p>
    {/if}
    {#if cloudHere.busy}<p class="sub" role="status">{T('Szukam arkuszy…')}</p>{/if}
    {#if cloudHere.cancel}
      <div class="progress" role="status">
        <span>{cloudHere.stage}… {Math.round(cloudHere.part * 100)}%</span>
        <progress max="1" value={cloudHere.part}></progress>
        <button onclick={() => cloudHere.cancel?.()}>{T('Przerwij')}</button>
      </div>
    {/if}
    {#if cloudHere.error}<p class="error" role="alert">{cloudHere.error}</p>{/if}
    <ul>
      {#each cloudHere.sheets as s (s.url)}
        <li>
          <div>
            <strong>{s.year}</strong> {s.detail}
            <span class="sub">{[s.godlo, s.heights].filter(Boolean).join(' · ')}</span>
          </div>
          {#if engine.native}<button class="primary" disabled={!!cloudHere.cancel} onclick={() => cutCloud(s, side)}>{T('Wczytaj wycinek')}</button>{/if}
          <a href={s.url} target="_blank" rel="noopener noreferrer" onclick={(e) => followLink(e, s.url)}>{T('Cały arkusz')}</a>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .calc {
    display: grid;
    gap: 10px;
  }
  .field {
    display: grid;
    gap: 4px;
    font-size: 0.82rem;
  }
  .sub,
  .hint {
    margin: 0;
    font-size: 0.8rem;
    color: var(--ink-soft);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 8px;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    padding: 8px 10px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    font-size: 0.86rem;
  }
  li > div {
    flex: 1 1 160px;
  }
  li .sub {
    display: block;
  }
  .progress {
    display: grid;
    gap: 6px;
    justify-items: start;
    font-size: 0.84rem;
  }
  progress {
    width: 100%;
  }
  .error {
    margin: 0;
  }
</style>
