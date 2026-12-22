<script lang="ts">
  import Icon from './Icon.svelte'
  import { crsLabel, epsgOf } from './crs'
  import { engine } from './gml-engine'
  import {
    applyEditsAnyway,
    boundaryPointsToProject,
    cannotRelease,
    canSaveSource,
    className,
    describeFeature,
    discardEdits,
    exportGml,
    exportLayerDxf,
    exportLayerAs,
    EXPORT_FORMATS,
    deleteFeatures,
    featureKey,
    gmlSelection,
    persistLayer,
    relinkLayer,
    releaseLayer,
    reloadLayer,
    saveSource,
    removeLayer,
    sizeText,
    sourceText,
    type GmlLayer,
  } from './gml.svelte'
  import { project, ui } from './project.svelte'
  import { dxfTextHeight } from './files.svelte'
  import QualityCheck from './QualityCheck.svelte'
  import { editing, startDrawing, startGeometryEdit, stopEditing } from './geomedit.svelte'

  interface Props {
    layer: GmlLayer
    onzoom: (target: string[] | { layer: string }) => void
    onfocus: (layer: GmlLayer, feature: number) => void
  }
  let { layer, onzoom, onfocus }: Props = $props()

  /** Lista uwag jest ucinana; przy dużych plikach mogą ich być tysiące. */
  const MAX_ISSUES = 300
  const SEVERITY = { error: 'Błąd', warning: 'Ostrzeżenie', info: 'Informacja' } as const

  const crsName = (code: number) => (crsLabel(`EPSG:${code}`) === `EPSG:${code}` ? (layer.index?.crs ?? `EPSG:${code}`) : crsLabel(`EPSG:${code}`))
  const counts = $derived({
    error: layer.issues.filter((i) => i.severity === 'error').length,
    warning: layer.issues.filter((i) => i.severity === 'warning').length,
  })
  const releaseWhy = $derived(cannotRelease(layer))
  const hasBoundary = $derived(layer.classes.some(([c]) => c === 'EGB_PunktGraniczny'))
  const selected = $derived(
    [...gmlSelection].filter((k) => k.startsWith(`${layer.id}:`)).map((k) => Number(k.split(':')[1])),
  )

  let attrs = $state.raw<[string, string, boolean][]>([])
  $effect(() => {
    const i = selected[0]
    void layer.attrRev
    attrs = []
    if (i === undefined || layer.status !== 'ready' || layer.released) return
    let stale = false
    Promise.all([engine.properties(layer.doc, i), describeFeature(layer, i)]).then(
      ([p]) => !stale && (attrs = p),
      // Obiekt usunięty w międzyczasie: panel zostaje pusty.
      () => {},
    )
    return () => (stale = true)
  })

  function toggleClass(c: string) {
    layer.hidden = layer.hidden.includes(c) ? layer.hidden.filter((h) => h !== c) : [...layer.hidden, c]
    persistLayer(layer)
  }
</script>

<div class="calc">
  <p class="src" title={sourceText(layer)}>
    <Icon name={'path' in layer.origin ? 'folder' : 'file'} size={14} />
    <span>{sourceText(layer)}</span>{#if layer.source}<span class="size">{sizeText(layer.source.size)}</span>{/if}
  </p>
  {#if layer.released}
    <p class="hint">
      Warstwa jest zwolniona z pamięci. Ukryte klasy i zmiany (atrybuty, geometria, obiekty){layer.edits.length ? ` (${layer.edits.length})` : ''} są zapisane i
      wrócą po wczytaniu.
    </p>
    <div class="actions start">
      <button class="primary" onclick={() => reloadLayer(layer)}><Icon name="reload" /> Wczytaj do pamięci</button>
      <button onclick={() => removeLayer(layer)}><Icon name="trash" /> Usuń</button>
    </div>
  {:else if layer.status === 'loading'}
    <p class="hint loading">{layer.stage || 'Wczytywanie i sprawdzanie pliku w tle'}… Interfejs działa w tym czasie.</p>
    {#if layer.abort}
      <div class="actions start"><button onclick={() => layer.abort?.abort()}><Icon name="x" /> Przerwij</button></div>
    {/if}
  {:else if layer.status === 'error'}
    <p class="error">{layer.error}</p>
    <div class="actions start">
      <button class="primary" onclick={() => relinkLayer(layer)}><Icon name="folder" /> Wskaż plik…</button>
      <button onclick={() => removeLayer(layer)}><Icon name="trash" /> Usuń warstwę</button>
    </div>
  {:else}
    {#if layer.conflict}
      <div class="conflict" role="alert">
        <p>
          Plik zmienił się od czasu zmian w warstwie ({layer.edits.length}). Nie nałożono ich, bo ktoś mógł poprawić te same
          obiekty.
        </p>
        <div class="actions start">
          <button onclick={() => discardEdits(layer)}>Odrzuć zmiany</button>
          <button onclick={() => applyEditsAnyway(layer)} title="Nałóż zmiany na nową wersję pliku według stałych identyfikatorów obiektów">
            Nałóż mimo to
          </button>
        </div>
      </div>
    {/if}
    <div class="actions start">
      <div class="group">
        {#if canSaveSource(layer) && layer.dirty}
          <button class="primary" onclick={() => saveSource(layer)} title={`Zapisz zmiany w pliku ${sourceText(layer)}`}>
            <Icon name="download" /> Zapisz zmiany w pliku
          </button>
        {/if}
        <button class:primary={layer.isGml && !(canSaveSource(layer) && layer.dirty)} onclick={() => exportGml(layer)}><Icon name="download" /> Eksportuj GML</button>
        <button
          onclick={() => exportLayerDxf(layer, dxfTextHeight(), ui.dxfScale || 500)}
          title={`Rysunek DXF w układzie projektu: każda klasa na osobnej warstwie, opisy dla skali 1:${ui.dxfScale || 500} (zmienisz na karcie Projekt); bez ukrytych klas`}
        >
          <Icon name="download" /> DXF
        </button>
        <select
          class="fmt"
          aria-label="Zapisz jako"
          title="Zapisz warstwę w innym formacie (bez ukrytych klas)"
          value=""
          onchange={(e) => {
            const f = e.currentTarget.value
            e.currentTarget.value = ''
            if (f) exportLayerAs(layer, f)
          }}
        >
          <option value="">Zapisz jako…</option>
          {#each EXPORT_FORMATS.filter(([k]) => k !== 'gpkg' || engine.native || !layer.isGml) as [k, label] (k)}<option value={k}>{label}</option>{/each}
        </select>
        <button onclick={() => onzoom({ layer: layer.id })}><Icon name="fit" /> Pokaż</button>
        {#if hasBoundary}
          <button onclick={() => boundaryPointsToProject(layer)} title="Dodaj punkty graniczne do punktów projektu">
            <Icon name="pointAdd" /> Punkty graniczne → projekt
          </button>
        {/if}
      </div>
      <div class="group">
        <button
          onclick={() => releaseLayer(layer)}
          disabled={!!releaseWhy}
          title={releaseWhy ?? 'Warstwa znika z mapy i zwalnia pamięć; zostaje na liście z ustawieniami i zmianami'}
        >
          <Icon name="release" /> Zwolnij z pamięci
        </button>
        <button onclick={() => removeLayer(layer)}><Icon name="trash" /> Usuń</button>
      </div>
    </div>

    <dl class="card result">
      <dt>Układ współrzędnych</dt>
      <dd>{layer.epsg ? crsName(layer.epsg) : (layer.index?.crs ?? 'nierozpoznany')}</dd>
      {#if layer.epsg && layer.epsg !== epsgOf(project.crs)}
        <dt></dt>
        <dd class="muted">na mapie przeliczony do układu projektu</dd>
      {/if}
      <dt>Obiekty</dt>
      <dd>{layer.count.toLocaleString('pl-PL')}</dd>
      {#if layer.shown}
        <dt>Na mapie</dt>
        <dd class:muted={!layer.shown.simplified}>
          {layer.shown.matched.toLocaleString('pl-PL')} w widoku{layer.shown.simplified ? ', małe uproszczone do punktów i prostokątów: przybliż' : ''}
        </dd>
      {/if}
      <dt>Stan</dt>
      <dd class:muted={!layer.dirty}>{layer.dirty ? 'zmiany niezapisane w pliku' : 'bez zmian'}</dd>
    </dl>

    <section>
      <h3>Klasy obiektów</h3>
      <ul class="classes">
        {#each layer.classes as [c, n] (c)}
          <li>
            <label>
              <input type="checkbox" checked={!layer.hidden.includes(c)} onchange={() => toggleClass(c)} />
              <span>{className(c)}</span>
              {#if className(c) !== c}<small>{c}</small>{/if}
            </label>
            <span class="n">{n.toLocaleString('pl-PL')}</span>
          </li>
        {/each}
      </ul>
    </section>

    {#if selected.length}
      <section class="picked">
        <h3>Zaznaczony obiekt{selected.length > 1 ? ` (1 z ${selected.length})` : ''}</h3>
        <div class="actions start edit">
          {#if editing.layer === layer.id && editing.start && editing.feature === selected[0]}
            <button class="primary" onclick={stopEditing}><Icon name="pencil" /> Zakończ edycję</button>
          {:else}
            <button
              disabled={selected.length !== 1 || !layer.index?.geom[selected[0]]}
              title="Przesuwaj, dodawaj i usuwaj wierzchołki na mapie (z przyciąganiem); każda zmiana to krok cofania"
              onclick={() => startGeometryEdit(layer, selected[0])}
            >
              <Icon name="pencil" /> Edytuj geometrię
            </button>
          {/if}
          <button
            class:on={editing.draw !== null && editing.layer === layer.id}
            title="Narysuj nowy obiekt tej samej klasy; atrybuty zostaną skopiowane z zaznaczonego"
            onclick={() => startDrawing(layer, selected[0])}
          >
            <Icon name="plus" /> Nowy jak ten
          </button>
          <button title="Usuń zaznaczone obiekty z warstwy (Ctrl+Z przywraca)" onclick={() => deleteFeatures(layer, selected)}>
            <Icon name="trash" /> Usuń {selected.length > 1 ? `(${selected.length})` : ''}
          </button>
        </div>
        <dl class="card props">
          <dt>Klasa</dt><dd>{className(layer.classOf(selected[0]))}</dd>
          {#if layer.isGml || layer.index?.saves}<dt>{layer.isGml ? 'gml:id' : 'Klucz'}</dt><dd>{layer.index?.id[selected[0]]}</dd>{/if}
          {#each attrs as [k, v] (k)}<dt>{k}</dt><dd>{v}</dd>{/each}
        </dl>
      </section>
    {/if}

    <section>
      <h3>
        {layer.isGml ? 'Walidacja' : 'Uwagi z wczytania'}
        <span class="badges">
          {#if counts.error}<span class="b error">{counts.error} błędów</span>{/if}
          {#if counts.warning}<span class="b warning">{counts.warning} ostrzeżeń</span>{/if}
          {#if !layer.issues.length || (layer.isGml && !counts.error && !counts.warning)}<span class="b ok">bez uwag</span>{/if}
        </span>
      </h3>
      {#if layer.issues.length}
        <ul class="issues">
          {#each layer.issues.slice(0, MAX_ISSUES) as issue, k (k)}
            <li class={issue.severity}>
              {#if issue.feature !== null}
                <button onclick={() => onfocus(layer, issue.feature!)}>
                  <strong>{SEVERITY[issue.severity]}:</strong> {issue.message}
                </button>
              {:else}
                <span><strong>{SEVERITY[issue.severity]}:</strong> {issue.message}</span>
              {/if}
            </li>
          {/each}
        </ul>
        {#if layer.issues.length > MAX_ISSUES}
          <p class="hint">Pokazano {MAX_ISSUES} z {layer.issues.length} uwag.</p>
        {/if}
      {/if}
      {#if layer.isGml}<p class="hint">
        Sprawdzane: powtórzone gml:id, odwołania xlink:href, układ współrzędnych, zamknięcie i samoprzecięcia pierścieni,
        wymagana geometria i idDzialki, położenie punktów granicznych w wierzchołkach działek.
      </p>{/if}
    </section>

    <QualityCheck {layer} />
  {/if}
</div>

<style>
  .loading {
    padding: 8px 0;
  }
  .src {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0 0 8px;
    font-size: 0.8rem;
    color: var(--ink-soft);
    min-width: 0;
  }
  .src span:first-of-type {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    direction: rtl;
    text-align: left;
  }
  .size {
    flex: none;
    font-variant-numeric: tabular-nums;
  }
  .size::before {
    content: '· ';
  }
  .conflict {
    margin-bottom: 10px;
    padding: 8px 10px;
    border: 1px solid var(--danger);
    border-radius: 10px;
  }
  .conflict p {
    margin: 0 0 8px;
  }
  /* Telefon: po dotknięciu obiektu jego atrybuty od razu na górze panelu. */
  :global(.phone) .picked {
    order: -1;
  }
  .edit {
    margin-bottom: 8px;
  }
  .edit button.on {
    border-color: var(--accent);
  }
  .fmt {
    width: auto;
    padding: 6px 8px;
    font-size: 0.85rem;
  }
  .group {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
    font-size: 0.86rem;
  }
  .classes,
  .issues {
    list-style: none;
    padding: 0;
    display: grid;
    gap: 2px;
  }
  .classes li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 8px;
    border-radius: 10px;
  }
  .classes li:hover {
    background: color-mix(in srgb, var(--ink) 6%, transparent);
  }
  .classes label {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    font-size: 0.86rem;
  }
  .classes small {
    color: var(--ink-soft);
    font-size: 0.7rem;
  }
  .n {
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft);
    font-size: 0.8rem;
  }
  .props {
    grid-template-columns: max-content 1fr;
    font-size: 0.8rem;
    max-height: 260px;
    overflow: auto;
  }
  .props dd {
    text-align: left;
    font-weight: 500;
    word-break: break-word;
  }
  .badges {
    display: flex;
    gap: 6px;
  }
  .b {
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 0.7rem;
    font-weight: 600;
  }
  .b.error {
    background: color-mix(in srgb, var(--danger) 25%, transparent);
    color: var(--danger);
  }
  .b.warning {
    background: color-mix(in srgb, var(--accent) 25%, transparent);
    color: var(--accent);
  }
  .b.ok {
    background: color-mix(in srgb, var(--ok) 22%, transparent);
    color: var(--ok);
  }
  .issues li > * {
    display: block;
    width: 100%;
    padding: 6px 10px;
    border: none;
    border-left: 3px solid var(--ink-soft);
    border-radius: 8px;
    background: var(--field-bg);
    font-size: 0.8rem;
    font-weight: 400;
    text-align: left;
    white-space: normal;
  }
  .issues li.error > * {
    border-left-color: var(--danger);
  }
  .issues li.warning > * {
    border-left-color: var(--accent);
  }
</style>
