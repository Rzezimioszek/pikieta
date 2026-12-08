<script lang="ts">
  import Icon from './Icon.svelte'
  import { addLayer } from './gml.svelte'
  import { saveText, type FileType } from './files.svelte'
  import {
    bboxArea,
    currentViewBbox,
    DATASETS,
    download,
    findUnit,
    gugik,
    MAX_FEATURES,
    suggestedName,
    TERYT_HINT,
    type Area,
  } from './gugik.svelte'
  import { nativeHttp } from './net.svelte'
  import { notify, showNetLog } from './project.svelte'

  const GML_FILE: FileType = { name: 'Plik GML', extensions: ['gml'], mime: 'application/gml+xml' }
  const groups = [...new Set(DATASETS.map((d) => d.group))]
  const ds = $derived(DATASETS.find((d) => d.id === gugik.dataset) ?? DATASETS[0])
  /** Duży zasięg bez TERYT obciąża usługę: ostrzegamy powyżej tej powierzchni. */
  const VIEW_WARN_KM2 = 25

  let ctrl: AbortController | null = null
  let viewArea = $state<number | null>(null)

  function refreshView() {
    const b = currentViewBbox()
    viewArea = b ? bboxArea(b) : null
  }
  $effect(() => {
    if (gugik.areaKind === 'view') refreshView()
  })

  const ids = $derived(gugik.ids.split(/[\n;,]+/).map((s) => s.trim()).filter(Boolean))

  const whyDisabled = $derived.by(() => {
    if (!nativeHttp && !ds.cors) return 'Ta usługa GUGiK nie zezwala na pobieranie ze stron internetowych (brak CORS). Działa w aplikacji na komputer.'
    if (!nativeHttp && gugik.areaKind === 'unit') return 'Granice jednostek (PRG) nie są dostępne w przeglądarce (brak CORS). Wybierz widok mapy albo użyj aplikacji na komputer.'
    if (gugik.busy) return 'Trwa pobieranie.'
    if (gugik.areaKind === 'unit' && !gugik.teryt.trim()) return 'Wpisz kod TERYT jednostki.'
    if (gugik.areaKind === 'ids' && !ds.idField) return 'Ten rodzaj danych nie ma identyfikatorów; wybierz jednostkę albo widok mapy.'
    if (gugik.areaKind === 'ids' && ids.length === 0) return 'Wklej identyfikatory, po jednym w wierszu.'
    return null
  })

  async function run() {
    gugik.error = ''
    gugik.busy = true
    gugik.progress = 'Przygotowanie zapytania…'
    ctrl = new AbortController()
    try {
      let area: Area
      if (gugik.areaKind === 'unit') {
        gugik.progress = 'Szukam granicy jednostki w PRG…'
        const unit = await findUnit(gugik.teryt, ctrl.signal)
        gugik.progress = `${unit.kind} ${unit.name} (${unit.teryt}): pobieranie…`
        area = { kind: 'unit', unit, strict: gugik.strict }
      } else if (gugik.areaKind === 'view') {
        const bbox = currentViewBbox()
        if (!bbox) throw new Error('Mapa nie jest gotowa.')
        if (bboxArea(bbox) > VIEW_WARN_KM2 && !confirm(`Widok mapy ma ok. ${Math.round(bboxArea(bbox))} km². Pobieranie może potrwać długo. Kontynuować?`)) {
          return
        }
        area = { kind: 'view', bbox }
      } else {
        area = { kind: 'ids', ids }
      }
      const result = await download(ds, area, (p) => (gugik.progress = p.text), ctrl.signal)
      if (result.count === 0) {
        gugik.progress = 'Usługa nie zwróciła żadnych obiektów dla tego obszaru.'
        return
      }
      gugik.progress = `Pobrano ${result.count.toLocaleString('pl-PL')} obiektów. Wybierz, gdzie zapisać plik…`
      if (result.truncated) {
        notify(`Pobrano pierwsze ${MAX_FEATURES.toLocaleString('pl-PL')} obiektów; zawęź obszar, żeby pobrać resztę.`, 'error')
      }
      if (!nativeHttp) {
        // Przeglądarka: plik do pobrania i warstwa z kopią w programie.
        const name = (await saveText(suggestedName(ds, area), result.gml, GML_FILE)) ?? suggestedName(ds, area)
        gugik.progress = `Pobrano ${result.count.toLocaleString('pl-PL')} obiektów.`
        await addLayer(name, { text: result.gml })
        return
      }
      const { save } = await import('@tauri-apps/plugin-dialog')
      const { writeTextFile } = await import('@tauri-apps/plugin-fs')
      const path = await save({ defaultPath: suggestedName(ds, area), filters: [{ name: 'Plik GML', extensions: ['gml'] }] })
      if (!path) {
        gugik.progress = 'Nie zapisano pliku.'
        return
      }
      await writeTextFile(path, result.gml)
      const name = path.split(/[\\/]/).pop() ?? path
      gugik.progress = `Zapisano ${name} (${result.count.toLocaleString('pl-PL')} obiektów).`
      await addLayer(name, { path })
    } catch (e) {
      if (ctrl?.signal.aborted) {
        gugik.progress = 'Anulowano.'
      } else {
        gugik.error = e instanceof Error ? e.message : String(e)
        gugik.progress = ''
      }
    } finally {
      gugik.busy = false
      ctrl = null
    }
  }
</script>

<div class="calc download">
  {#if !nativeHttp}
    <p class="warn" role="status">
      Wersja przeglądarkowa: usługi EGiB i PRG nie zezwalają na pobieranie danych ze stron internetowych (brak nagłówka
      CORS). Tu działają tylko transakcje RCN z widoku mapy; pełne pobieranie w aplikacji Pikieta na komputer.
    </p>
  {/if}

  <label class="field">
    <span>Dane</span>
    <select bind:value={gugik.dataset} disabled={gugik.busy}>
      {#each groups as g (g)}
        <optgroup label={g}>
          {#each DATASETS.filter((d) => d.group === g) as d (d.id)}<option value={d.id}>{d.label}</option>{/each}
        </optgroup>
      {/each}
    </select>
  </label>

  <fieldset disabled={gugik.busy}>
    <legend>Obszar</legend>
    <label class="radio"><input type="radio" bind:group={gugik.areaKind} value="unit" /> Jednostka (kod TERYT)</label>
    {#if gugik.areaKind === 'unit'}
      <div class="sub">
        <input
          type="text"
          bind:value={gugik.teryt}
          placeholder="np. 120907_4.0001"
          aria-label="Kod TERYT"
          spellcheck="false"
          onkeydown={(e) => e.key === 'Enter' && !whyDisabled && run()}
        />
        <p class="hint">{TERYT_HINT}.</p>
        {#if ds.idField}
          <label class="check">
            <input type="checkbox" bind:checked={gugik.strict} />
            Tylko obiekty z tej jednostki (identyfikator zaczyna się od kodu TERYT); bez tego także z sąsiednich w prostokącie
            otaczającym
          </label>
        {:else}
          <p class="hint">Te dane pobierane są z prostokąta otaczającego jednostkę, więc obejmą też fragmenty sąsiednich.</p>
        {/if}
      </div>
    {/if}
    <label class="radio"><input type="radio" bind:group={gugik.areaKind} value="view" /> Bieżący widok mapy</label>
    {#if gugik.areaKind === 'view'}
      <div class="sub">
        <p class="hint">
          {viewArea === null ? 'Mapa nie jest gotowa.' : `Widok ma ok. ${viewArea < 1 ? viewArea.toFixed(2) : Math.round(viewArea)} km².`}
          <button class="link" onclick={refreshView}>Odśwież</button>
        </p>
      </div>
    {/if}
    <label class="radio" class:off={!ds.idField}>
      <input type="radio" bind:group={gugik.areaKind} value="ids" disabled={!ds.idField} /> Lista identyfikatorów
    </label>
    {#if gugik.areaKind === 'ids'}
      <div class="sub">
        <textarea
          bind:value={gugik.ids}
          rows="5"
          spellcheck="false"
          aria-label="Identyfikatory"
          placeholder={'120907_4.0001.374/3\n120907_4.0001.375*'}
        ></textarea>
        <p class="hint">
          Po jednym w wierszu; „*” zastępuje dowolny ciąg. Wyszukiwanie bez obszaru jest wolne (nawet minuta na 50
          identyfikatorów). Rozpoznano: {ids.length}.
        </p>
      </div>
    {/if}
  </fieldset>

  <div class="actions start">
    <button class="primary" onclick={run} disabled={!!whyDisabled} title={whyDisabled ?? ''}>
      <Icon name="download" /> Pobierz i zapisz GML
    </button>
    {#if gugik.busy}<button onclick={() => ctrl?.abort()}>Anuluj</button>{/if}
  </div>
  {#if whyDisabled && !gugik.busy}<p class="hint">{whyDisabled}</p>{/if}
  {#if gugik.progress}<p class="status" role="status">{gugik.progress}</p>{/if}
  {#if gugik.error}
    <p class="warn" role="alert">
      {gugik.error}
      <button class="link" onclick={showNetLog}>Otwórz debuger usług</button>
    </p>
  {/if}
  <p class="hint">
    Wynik trafia do pliku GML 3.2 na dysku i wczytuje się jako warstwa (można go zwolnić z pamięci, edytować atrybuty
    i otworzyć w QGIS). Najwyżej {MAX_FEATURES.toLocaleString('pl-PL')} obiektów naraz.
  </p>
</div>

<style>
  .download {
    display: grid;
    gap: 10px;
    align-content: start;
  }
  .field {
    display: grid;
    gap: 3px;
    font-size: 0.85rem;
  }
  fieldset {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 8px 12px 10px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
  }
  legend {
    font-size: 0.85rem;
    padding: 0 4px;
  }
  .radio,
  .check {
    display: flex;
    gap: 8px;
    align-items: baseline;
    font-size: 0.9rem;
  }
  .check {
    font-size: 0.82rem;
  }
  .off {
    opacity: 0.55;
  }
  .sub {
    display: grid;
    gap: 6px;
    padding-left: 24px;
  }
  .sub .hint {
    margin: 0;
  }
  textarea {
    font: 0.85rem/1.4 ui-monospace, Consolas, monospace;
    resize: vertical;
  }
  .status {
    margin: 0;
    font-size: 0.9rem;
  }
  .warn {
    margin: 0;
    padding: 8px 10px;
    border-left: 3px solid var(--danger);
    border-radius: 6px;
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    text-decoration: underline;
    cursor: pointer;
  }
</style>
