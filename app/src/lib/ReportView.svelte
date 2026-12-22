<script lang="ts">
  import { T } from './i18n'
  import Icon from './Icon.svelte'
  import { exportReport, printReport, reportHtml } from './files.svelte'
  import { project } from './project.svelte'

  let { crsLabel }: { crsLabel: string } = $props()

  const empty = $derived(project.report.length === 0)
  /** Podgląd to ten sam dokument HTML, który trafia do pliku i do druku. */
  const html = $derived(empty ? '' : reportHtml(crsLabel))

  function clear() {
    if (confirm(T('Usunąć cały raport ({0} pozycji)?', project.report.length))) project.report = []
  }
</script>

<div class="calc report">
  <div class="actions start">
    <div class="group">
      <button onclick={() => exportReport(crsLabel, 'txt')} disabled={empty}><Icon name="download" /> TXT</button>
      <button onclick={() => exportReport(crsLabel, 'html')} disabled={empty}><Icon name="download" /> HTML</button>
      <button class="primary" onclick={() => printReport(crsLabel)} disabled={empty}>
        <Icon name="report" /> {T('Drukuj / PDF')}
      </button>
    </div>
    <button onclick={clear} disabled={empty}><Icon name="trash" /> {T('Wyczyść')}</button>
  </div>

  {#if empty}
    <p class="hint">{T('Raport jest pusty. Wynik trafia tu po kliknięciu „Zapisz w raporcie” w oknie obliczenia.')}</p>
  {:else}
    <ol class="entries">
      {#each project.report as entry, i (i)}
        <li>
          <span>{i + 1}. {entry.title}</span>
          {#if entry.drawing}
            <label class="drw" title={T('Rysunek szkicu w raporcie HTML i PDF')}>
              <input type="checkbox" checked={!entry.noDrawing} onchange={() => (entry.noDrawing = !entry.noDrawing)} />
              {T('rysunek')}
            </label>
          {/if}
          <button class="ib" title={T('Usuń pozycję {0}', i + 1)} onclick={() => project.report.splice(i, 1)}>
            <Icon name="x" size={15} />
          </button>
        </li>
      {/each}
    </ol>
    <iframe class="preview" title={T('Podgląd raportu')} srcdoc={html} sandbox=""></iframe>
    <p class="hint">{T('W oknie drukowania wybierz „Zapisz jako PDF”, żeby otrzymać plik PDF.')}</p>
  {/if}
</div>

<style>
  .group {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .entries {
    list-style: none;
    padding: 0;
    display: grid;
    gap: 2px;
    max-height: 160px;
    overflow: auto;
  }
  .entries li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 2px 4px 2px 10px;
    border-radius: 10px;
    font-size: 0.85rem;
  }
  .entries li:hover {
    background: color-mix(in srgb, var(--ink) 7%, transparent);
  }
  .drw {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;
    font-size: 0.78rem;
    color: var(--ink-soft);
    white-space: nowrap;
  }
  .entries span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .preview {
    width: 100%;
    height: max(60vh, 420px);
    border: 1px solid var(--field-edge);
    border-radius: 14px;
    background: #fff;
  }
</style>
