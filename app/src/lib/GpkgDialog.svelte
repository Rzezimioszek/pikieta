<script lang="ts">
  // Wybór warstw GeoPackage przed wczytaniem.
  import { LOCALE, T } from './i18n'
  import Icon from './Icon.svelte'
  import { engine } from './gml-engine'
  import { gpkgDraft, importGpkgLayers } from './gml.svelte'

  let dialog = $state<HTMLDialogElement>()
  let picked = $state<string[]>([])
  const draft = $derived(gpkgDraft.draft)

  $effect(() => {
    if (!dialog) return
    if (draft && !dialog.open) {
      picked = []
      dialog.showModal()
    } else if (!draft && dialog.open) dialog.close()
  })

  function load() {
    if (draft) importGpkgLayers(draft.name, draft.src, $state.snapshot(picked))
  }
  const all = $derived(!!draft && picked.length === draft.layers.length)
  const big = $derived(draft?.layers.filter((l) => picked.includes(l.table)).reduce((s, l) => s + l.count, 0) ?? 0)
</script>

<dialog bind:this={dialog} class="gpkg" aria-labelledby="gpkg-title" onclose={() => (gpkgDraft.draft = null)}>
  {#if draft}
    <h2 id="gpkg-title"><Icon name="layers" /> {draft.name}</h2>
    <p class="hint">{T('Warstwy GeoPackage. Każda wybrana trafi na mapę jako osobna warstwa.')}</p>
    {#if draft.layers.length > 1}
      <button class="all" onclick={() => (picked = all ? [] : draft.layers.map((l) => l.table))}>
        {all ? T('Odznacz wszystkie') : T('Zaznacz wszystkie')}
      </button>
    {/if}
    <div class="list" role="group" aria-label={T('Warstwy')}>
      {#each draft.layers as l (l.table)}
        <label>
          <input type="checkbox" value={l.table} bind:group={picked} />
          <span class="t">{l.table}</span>
          <small>{T('{0} · {1} obiektów · EPSG:{2}', l.geom_type.toLowerCase(), l.count.toLocaleString(LOCALE), l.epsg || '?')}</small>
        </label>
      {/each}
    </div>
    {#if !engine.native && big > 200000}
      <p class="warn">
        {T('Wybrane warstwy mają razem {0} obiektów. Przeglądarka wczytuje je do pamięci; tak duże pliki lepiej otwierać w wersji na komputer, która czyta je z dysku.', big.toLocaleString(LOCALE))}
      </p>
    {/if}
    <div class="actions">
      <button onclick={() => (gpkgDraft.draft = null)}>{T('Anuluj')}</button>
      <button class="primary" disabled={!picked.length} onclick={load}><Icon name="upload" /> {T('Wczytaj ({0})', picked.length)}</button>
    </div>
  {/if}
</dialog>

<style>
  .gpkg {
    width: min(520px, calc(100vw - 32px));
    border: 1px solid var(--field-edge);
    border-radius: 18px;
    margin: auto;
    padding: 16px 18px;
    background: var(--menu-bg);
    color: var(--ink);
  }
  h2 {
    display: flex;
    gap: 8px;
    align-items: center;
    margin: 0 0 6px;
    font-size: 1.05rem;
  }
  .all {
    margin-top: 8px;
    font-size: 0.85rem;
  }
  .list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
    max-height: 40vh;
    overflow: auto;
    margin: 8px 0;
  }
  .list label {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    column-gap: 8px;
    padding: 6px 8px;
    border: 1px solid var(--field-edge);
    border-radius: 10px;
  }
  .list small {
    grid-column: 2;
    color: var(--ink-soft);
  }
  .t {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .warn {
    color: var(--danger);
    font-size: 0.85rem;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 10px;
  }
</style>
