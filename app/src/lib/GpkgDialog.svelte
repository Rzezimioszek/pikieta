<script lang="ts">
  // Wybór warstw GeoPackage i obszaru (cała warstwa albo widok mapy) przed wczytaniem.
  import { transformExtent } from 'ol/proj'
  import Icon from './Icon.svelte'
  import { gpkgDraft, importGpkgLayers, type GpkgLayer } from './gml.svelte'
  import { currentView } from './gugik.svelte'
  import { KNOWN_CRS } from './services'

  let dialog = $state<HTMLDialogElement>()
  let picked = $state<string[]>([])
  let area = $state<'view' | 'all'>('view')
  const draft = $derived(gpkgDraft.draft)

  $effect(() => {
    if (!dialog) return
    if (draft && !dialog.open) {
      picked = draft.layers.length === 1 ? [draft.layers[0].table] : []
      area = draft.layers.some((l) => l.count > 20000) ? 'view' : 'all'
      dialog.showModal()
    } else if (!draft && dialog.open) dialog.close()
  })

  /** Widok mapy w układzie warstwy; `null`, gdy układu warstwy nie znamy (wtedy cała warstwa). */
  function bboxFor(l: GpkgLayer): number[] | null {
    const v = currentView()
    const crs = `EPSG:${l.epsg}`
    if (area === 'all' || !v || !KNOWN_CRS.includes(crs)) return null
    return transformExtent(v.extent, v.crs, crs)
  }

  function load() {
    if (!draft) return
    const list = draft.layers.filter((l) => picked.includes(l.table)).map((layer) => ({ layer, bbox: bboxFor(layer) }))
    importGpkgLayers(draft.path, draft.name, list)
  }
  const big = $derived(draft?.layers.filter((l) => picked.includes(l.table)).reduce((s, l) => s + l.count, 0) ?? 0)
</script>

<dialog bind:this={dialog} class="gpkg" aria-labelledby="gpkg-title" onclose={() => (gpkgDraft.draft = null)}>
  {#if draft}
    <h2 id="gpkg-title"><Icon name="layers" /> {draft.name}</h2>
    <p class="hint">Warstwy GeoPackage. Każda wybrana trafi na mapę jako osobna warstwa (zapisana jako GML w katalogu programu).</p>
    <div class="list" role="group" aria-label="Warstwy">
      {#each draft.layers as l (l.table)}
        <label>
          <input type="checkbox" value={l.table} bind:group={picked} />
          <span class="t">{l.table}</span>
          <small>{l.geom_type.toLowerCase()} · {l.count.toLocaleString('pl-PL')} obiektów · EPSG:{l.epsg || '?'}</small>
        </label>
      {/each}
    </div>
    <fieldset>
      <legend>Obszar</legend>
      <label><input type="radio" bind:group={area} value="view" /> Tylko widok mapy (szybciej przy dużych warstwach)</label>
      <label><input type="radio" bind:group={area} value="all" /> Cała warstwa</label>
    </fieldset>
    {#if area === 'all' && big > 200000}
      <p class="warn">Wybrane warstwy mają razem {big.toLocaleString('pl-PL')} obiektów; wczytanie może potrwać i zająć dużo pamięci.</p>
    {/if}
    <div class="actions">
      <button onclick={() => (gpkgDraft.draft = null)}>Anuluj</button>
      <button class="primary" disabled={!picked.length} onclick={load}><Icon name="upload" /> Wczytaj ({picked.length})</button>
    </div>
  {/if}
</dialog>

<style>
  .gpkg {
    width: min(520px, calc(100vw - 32px));
    border: 1px solid var(--field-edge);
    border-radius: 18px;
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
  .list {
    display: grid;
    gap: 4px;
    max-height: 40vh;
    overflow: auto;
    margin: 8px 0;
  }
  .list label {
    display: grid;
    grid-template-columns: auto 1fr;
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
  }
  fieldset {
    display: grid;
    gap: 4px;
    border: 1px solid var(--field-edge);
    border-radius: 10px;
    padding: 6px 10px 8px;
    font-size: 0.88rem;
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
