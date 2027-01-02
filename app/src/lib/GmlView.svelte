<script lang="ts">
  import { LOCALE, T } from './i18n'
  import Icon from './Icon.svelte'
  import { isParcel, openExtract } from './pl/extract.svelte'
  import ObjectView from './ObjectView.svelte'
  import { crsLabel, epsgOf } from './crs'
  import { engine } from './gml-engine'
  import {
    applyEditsAnyway,
    boundaryPointsToProject,
    cannotRelease,
    canSaveSource,
    className,
    geomKind,
    discardEdits,
    exportGml,
    exportLayerDxf,
    exportLayerAs,
    EXPORT_FORMATS,
    deleteFeatures,
    featureKey,
    gml,
    gmlSelection,
    persistLayer,
    relinkLayer,
    releaseLayer,
    reloadLayer,
    saveMade,
    saveSource,
    SOLID_FORMATS,
    removeLayer,
    sizeText,
    sourceText,
    layerTab,
    type GmlLayer,
  } from './gml.svelte'
  import { env, project, ui } from './project.svelte'
  import { dxfTextHeight } from './files.svelte'
  import GmlControl from './GmlControl.svelte'
  import { gml2021 } from './gml2021/module.svelte'
  import QualityCheck from './QualityCheck.svelte'
  import { rovingKeys } from './a11y'
  import { drawHeight, drawnKey, editing, explodeFeatures, joinFeatures, startDrawing, startGeometryEdit, startNew, startOp, stopEditing, wantsZ } from './geomedit.svelte'

  interface Props {
    layer: GmlLayer
    onzoom: (target: string[] | { layer: string }) => void
    onfocus: (layer: GmlLayer, feature: number) => void
  }
  let { layer, onzoom, onfocus }: Props = $props()

  /** Lista uwag jest ucinana; przy dużych plikach mogą ich być tysiące. */
  const MAX_ISSUES = 300
  const SEVERITY = { error: T('Błąd'), warning: T('Ostrzeżenie'), info: T('Informacja') } as const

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

  let drawn = $state('')
  let design = $state(false)
  let base = $state(false)
  let linking = $state(false)
  const drawClass = $derived(layer.classes.some(([c]) => c === drawn) ? drawn : (layer.classes[0]?.[0] ?? ''))

  /** Klasy z punktami, z których da się zrobić siatkę trójkątów. W GML tylko te z wysokością. */
  const pointClasses = $derived(layer.classes.filter(([c, n]) => n > 2 && geomKind(layer, c) === 1 && (!layer.isGml || /Rzedna|Punkt/i.test(c))).map(([c]) => c))

  function toggleClass(c: string) {
    layer.hidden = layer.hidden.includes(c) ? layer.hidden.filter((h) => h !== c) : [...layer.hidden, c]
    persistLayer(layer)
  }
  // Nowe zaznaczenie (mapa, tabela) pokazuje obiekt, o ile nie oglądasz stylu ani kontroli i nie rysujesz w tej warstwie.
  // Obiekt właśnie narysowany też jest zaznaczany, ale wtedy karta zostaje.
  let hadSelection = false
  $effect(() => {
    const any = selected.length > 0
    const drawn = selected.length === 1 && drawnKey.key === `${layer.id}:${selected[0]}`
    if (any && !hadSelection && layerTab.id === 'data' && editing.layer !== layer.id && !drawn) layerTab.id = 'object'
    hadSelection = any
  })
  /** Nowe obiekty według standardu tworzy moduł „GML 2021”. */
  const making = $derived(layer.isGml && gml2021.on)
  const TABS = $derived<[typeof layerTab.id, string][]>([
    ['object', T('Obiekt')],
    ['data', T('Warstwa')],
    ['style', T('Styl')],
    ['check', T('Kontrola')],
    ...(making ? [['make', T('Kartowanie')] as [typeof layerTab.id, string]] : []),
  ])
</script>

<div class="calc">
  <p class="src" title={sourceText(layer)}>
    <Icon name={'path' in layer.origin ? 'folder' : 'file'} size={14} />
    <span>{sourceText(layer)}</span>{#if layer.source}<span class="size">{sizeText(layer.source.size)}</span>{/if}
  </p>
  {#if layer.released}
    {#if layer.held}<p class="error">{layer.held[0].toUpperCase() + layer.held.slice(1)}</p>{/if}
    <p class="hint">
      {T('Warstwa jest zwolniona z pamięci. Ukryte klasy i zmiany (atrybuty, geometria, obiekty){0} są zapisane i wrócą po wczytaniu.', layer.edits.length ? ` (${layer.edits.length})` : '')}
    </p>
    <div class="actions start">
      <button class="primary" onclick={() => reloadLayer(layer)}><Icon name="reload" /> {T('Wczytaj do pamięci')}</button>
      <button onclick={() => removeLayer(layer)}><Icon name="trash" /> {T('Usuń')}</button>
    </div>
  {:else if layer.status === 'loading'}
    <p class="hint loading">{T('{0}… Interfejs działa w tym czasie.', layer.stage || T('Wczytywanie i sprawdzanie pliku w tle'))}</p>
    {#if layer.abort}
      <div class="actions start"><button onclick={() => layer.abort?.abort()}><Icon name="x" /> {T('Przerwij')}</button></div>
    {/if}
  {:else if layer.status === 'error'}
    <p class="error">{layer.error}</p>
    <div class="actions start">
      <button class="primary" onclick={() => relinkLayer(layer)}><Icon name="folder" /> {T('Wskaż plik…')}</button>
      <button onclick={() => removeLayer(layer)}><Icon name="trash" /> {T('Usuń warstwę')}</button>
    </div>
  {:else}
    {#if layer.conflict}
      <div class="conflict" role="alert">
        <p>
          {T('Plik zmienił się od czasu zmian w warstwie ({0}). Nie nałożono ich, bo ktoś mógł poprawić te same obiekty.', layer.edits.length)}
        </p>
        <div class="actions start">
          <button onclick={() => discardEdits(layer)}>{T('Odrzuć zmiany')}</button>
          <button onclick={() => applyEditsAnyway(layer)} title={T('Nałóż zmiany na nową wersję pliku według stałych identyfikatorów obiektów')}>
            {T('Nałóż mimo to')}
          </button>
        </div>
      </div>
    {/if}
    <div class="tabs" role="tablist" aria-label={T('Widok warstwy')} use:rovingKeys>
      {#each TABS as [id, label] (id)}
        <button role="tab" aria-selected={layerTab.id === id} tabindex={layerTab.id === id ? 0 : -1} class:on={layerTab.id === id} onclick={() => (layerTab.id = id)}>
          {label}{#if id === 'object' && selected.length}<span class="count">{selected.length}</span>{/if}{#if id === 'check' && counts.error}<span class="count bad">{counts.error}</span>{/if}
        </button>
      {/each}
    </div>
    {#if layerTab.id === 'make' && making}
      {#await import('./gml2021/MakePanel.svelte') then { default: MakePanel }}<MakePanel {layer} />{/await}
      {#await import('./gml2021/ChangesPanel.svelte') then { default: ChangesPanel }}<ChangesPanel {layer} {onfocus} />{/await}
    {:else if layerTab.id === 'style'}
      {#key layer.id}{#await import('./StylePanel.svelte') then { default: StylePanel }}<StylePanel {layer} />{/await}{/key}
    {:else if layerTab.id === 'object'}
      {#if selected.length}
      <section class="picked">
        <h3>{T('Zaznaczony obiekt{0}', selected.length > 1 ? ` (1 z ${selected.length})` : '')}</h3>
        <div class="actions start edit">
          {#if editing.layer === layer.id && editing.start && editing.feature === selected[0]}
            <button class="primary" onclick={stopEditing}><Icon name="pencil" /> {T('Zakończ edycję')}</button>
          {:else}
            <button
              disabled={selected.length !== 1 || !layer.index?.geom[selected[0]]}
              title={T('Przesuwaj, dodawaj i usuwaj wierzchołki na mapie (z przyciąganiem); każda zmiana to krok cofania')}
              onclick={() => startGeometryEdit(layer, selected[0])}
            >
              <Icon name="pencil" /> {T('Edytuj geometrię')}
            </button>
          {/if}
          <button
            class:on={editing.draw !== null && editing.layer === layer.id}
            title={T('Narysuj nowy obiekt tej samej klasy; atrybuty zostaną skopiowane z zaznaczonego')}
            onclick={() => startDrawing(layer, selected[0])}
          >
            <Icon name="plus" /> {T('Nowy jak ten')}
          </button>
          <!-- Poza telefonem te narzędzia ma karta „Edycja” wstążki. -->
          {#if env.phone && !layer.isGml}
            <button title={T('Polilinię na odcinki, obiekt wieloczęściowy na części; atrybuty zostają w każdej części')} onclick={() => explodeFeatures(layer, selected)}>
              <Icon name="explode" /> {T('Rozbij')}
            </button>
            <button disabled={selected.length < 2} title={T('Linie stykające się końcami w jedną; zostaje pierwsza z atrybutami')} onclick={() => joinFeatures(layer, selected)}>
              <Icon name="join" /> {T('Połącz')}
            </button>
            {#if [2, 3].includes(layer.index?.geom[selected[0]] ?? 0)}
              <button title={T('Równoległa kopia w podanej odległości')} onclick={() => startOp(layer, selected[0], 'offset')}><Icon name="parallel" /> {T('Odsuń')}</button>
              {#if layer.index?.geom[selected[0]] === 2}
                <button title={T('Usuń część linii do najbliższych krawędzi')} onclick={() => startOp(layer, selected[0], 'trim')}><Icon name="cut" /> {T('Przytnij')}</button>
                <button title={T('Przedłuż linię do najbliższej krawędzi')} onclick={() => startOp(layer, selected[0], 'extend')}><Icon name="extend" /> {T('Wydłuż')}</button>
              {/if}
              <button title={T('Łuk w narożniku albo między dwiema liniami')} onclick={() => startOp(layer, selected[0], 'fillet')}><Icon name="fillet" /> {T('Zaokrąglij')}</button>
              <button title={T('Ścięcie narożnika odcinkiem: kliknij narożnik albo dwie linie')} onclick={() => startOp(layer, selected[0], 'chamfer')}><Icon name="chamfer" /> {T('Zetnij')}</button>
            {/if}
            <button title={T('Kopie zaznaczonych obiektów co podany odstęp wzdłuż klikniętej linii')} onclick={() => startOp(layer, selected[0], 'array')}><Icon name="array" /> {T('Szyk')}</button>
          {/if}
          {#if isParcel(layer, selected[0])}
            <button title={T('Działka, użytki, właściciele, budynki i rysunek w skali do wydruku')} onclick={() => openExtract(layer, selected)}><Icon name="report" /> {T('Wypis')}</button>
          {/if}
          <button title={T('Usuń zaznaczone obiekty z warstwy (Ctrl+Z przywraca)')} onclick={() => deleteFeatures(layer, selected)}>
            <Icon name="trash" /> {T('Usuń {0}', selected.length > 1 ? `(${selected.length})` : '')}
          </button>
        </div>
        <label class="shared" title={T('Przesunięcie, dodanie albo usunięcie wierzchołka zmienia też obiekty, które mają go wspólnego')}>
          {T('Wspólne wierzchołki')}
          <select bind:value={ui.shared}>
            <option value="layer">{T('w tej warstwie')}</option>
            <option value="all">{T('we wszystkich widocznych warstwach')}</option>
            <option value="off">{T('bez zmian u sąsiadów')}</option>
          </select>
        </label>
        {#key selected[0]}<ObjectView {layer} feature={selected[0]} />{/key}
        {#if gml.layers.some((l) => l.links.some((k) => l === layer || k.layer === layer.id))}
          {#await import('./Related.svelte') then { default: Related }}<Related {layer} cls={layer.classOf(selected[0])} {selected} {onfocus} />{/await}
        {/if}
      </section>
      {:else}
        <p class="hint">{T('Kliknij obiekt na mapie narzędziem „Atrybuty” albo wiersz w tabeli, a tu pojawią się jego atrybuty i edycja.')}</p>
      {/if}
    {:else if layerTab.id === 'check'}
    <section>
      <h3>
        {layer.isGml ? T('Walidacja') : T('Uwagi z wczytania')}
        <span class="badges">
          {#if counts.error}<span class="b error">{T('{0} błędów', counts.error)}</span>{/if}
          {#if counts.warning}<span class="b warning">{T('{0} ostrzeżeń', counts.warning)}</span>{/if}
          {#if !layer.issues.length || (layer.isGml && !counts.error && !counts.warning)}<span class="b ok">{T('bez uwag')}</span>{/if}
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
          <p class="hint">{T('Pokazano {0} z {1} uwag.', MAX_ISSUES, layer.issues.length)}</p>
        {/if}
      {/if}
      {#if layer.isGml}<p class="hint">
        {T('Sprawdzane: powtórzone gml:id, odwołania xlink:href, układ współrzędnych, zamknięcie i samoprzecięcia pierścieni, wymagana geometria i idDzialki, położenie punktów granicznych w wierzchołkach działek.')}
      </p>{/if}
    </section>

    {#if layer.isGml}<GmlControl {layer} {onfocus} />{/if}
    {#if layer.isGml && gml2021.on}
      {#await import('./gml2021/SchemaReport.svelte') then { default: SchemaReport }}<SchemaReport {layer} {onfocus} />{/await}
    {/if}
    <QualityCheck {layer} />
    {:else}
    <div class="actions start">
      <div class="group">
        {#if layer.origin.made}
          <button class="primary" onclick={() => saveMade(layer)} title={T('Zapisz warstwę w formacie wybranym przy tworzeniu')}><Icon name="download" /> {T('Zapisz {0}', layer.origin.made.format === 'dxf3d' ? 'DXF' : layer.origin.made.format.toUpperCase())}</button>
        {/if}
        {#if canSaveSource(layer) && layer.dirty}
          <button class="primary" onclick={() => saveSource(layer)} title={T('Zapisz zmiany w pliku {0}', sourceText(layer))}>
            <Icon name="download" /> {T('Zapisz zmiany w pliku')}
          </button>
        {/if}
        <button class:primary={layer.isGml && !(canSaveSource(layer) && layer.dirty)} onclick={() => exportGml(layer)}><Icon name="download" /> {T('Eksportuj GML')}</button>
        {#if layer.isGml}
          <button onclick={() => exportLayerAs(layer, 'gpkg')} title={T('Jeden plik GeoPackage w układzie projektu, a w nim każda klasa jako osobna warstwa; bez ukrytych klas')}>
            <Icon name="download" /> GeoPackage
          </button>
        {/if}
        <button
          onclick={() => exportLayerDxf(layer, dxfTextHeight(), ui.dxfScale || 500)}
          title={T('Rysunek DXF w układzie projektu: każda klasa na osobnej warstwie, opisy dla skali 1:{0} (zmienisz na karcie Projekt); bez ukrytych klas', ui.dxfScale || 500)}
        >
          <Icon name="download" /> DXF
        </button>
        <select
          class="fmt"
          aria-label={T('Zapisz jako')}
          title={T('Zapisz warstwę w innym formacie (bez ukrytych klas)')}
          value=""
          onchange={(e) => {
            const f = e.currentTarget.value
            e.currentTarget.value = ''
            if (f) exportLayerAs(layer, f)
          }}
        >
          <option value="">{T('Zapisz jako…')}</option>
          {#each EXPORT_FORMATS.filter(([k]) => (!SOLID_FORMATS.includes(k) || (layer.index?.z && !layer.isGml))) as [k, label] (k)}<option value={k}>{label}</option>{/each}
        </select>
        <button onclick={() => onzoom({ layer: layer.id })}><Icon name="fit" /> {T('Pokaż')}</button>
        {#if hasBoundary}
          <button onclick={() => boundaryPointsToProject(layer)} title={T('Dodaj punkty graniczne do punktów projektu')}>
            <Icon name="pointAdd" /> {T('Punkty graniczne → projekt')}
          </button>
        {/if}
      </div>
      <div class="group">
        <button
          onclick={() => releaseLayer(layer)}
          disabled={!!releaseWhy}
          title={releaseWhy ?? T('Warstwa znika z mapy i zwalnia pamięć; zostaje na liście z ustawieniami i zmianami')}
        >
          <Icon name="release" /> {T('Zwolnij z pamięci')}
        </button>
        <button onclick={() => removeLayer(layer)}><Icon name="trash" /> {T('Usuń')}</button>
      </div>
    </div>

    <dl class="card result">
      <dt>{T('Układ współrzędnych')}</dt>
      <dd>{layer.epsg ? crsName(layer.epsg) : (layer.index?.crs ?? T('nierozpoznany'))}</dd>
      {#if layer.epsg && layer.epsg !== epsgOf(project.crs)}
        <dt></dt>
        <dd class="muted">{T('na mapie przeliczony do układu projektu')}</dd>
      {/if}
      <dt>{T('Obiekty')}</dt>
      <dd>{layer.count.toLocaleString(LOCALE)}</dd>
      {#if layer.shown}
        <dt>{T('Na mapie')}</dt>
        <dd class:muted={!layer.shown.simplified}>
          {T('{0} w widoku{1}', layer.shown.matched.toLocaleString(LOCALE), layer.shown.simplified ? T(', małe uproszczone do punktów i prostokątów: przybliż') : '')}
        </dd>
      {/if}
      <dt>{T('Stan')}</dt>
      <dd class:muted={!layer.dirty}>{layer.dirty ? T('zmiany niezapisane w pliku') : T('bez zmian')}</dd>
    </dl>

    <section>
      <h3>{T('Klasy obiektów')}</h3>
      <ul class="classes">
        {#each layer.classes as [c, n] (c)}
          <li>
            <label>
              <input type="checkbox" checked={!layer.hidden.includes(c)} onchange={() => toggleClass(c)} />
              <span>{className(c)}</span>
              {#if className(c) !== c}<small>{c}</small>{/if}
            </label>
            <span class="n">{n.toLocaleString(LOCALE)}</span>
          </li>
        {/each}
      </ul>
    </section>

    {#if !layer.isGml}
      <details class="forms" bind:open={design}>
        <summary>{T('Formularz i zasady pól')}{#if Object.keys(layer.forms).length}<span class="count">{Object.values(layer.forms).reduce((n, r) => n + Object.keys(r).length, 0)}</span>{/if}</summary>
        {#if design}{#await import('./FormDesign.svelte') then { default: FormDesign }}<FormDesign {layer} />{/await}{/if}
      </details>
    {/if}

    <details class="forms" bind:open={linking}>
      <summary>{T('Powiązania z innymi warstwami')}{#if layer.links.length}<span class="count">{layer.links.length}</span>{/if}</summary>
      {#if linking}{#await import('./LinksDesign.svelte') then { default: LinksDesign }}{#key layer.id}<LinksDesign {layer} />{/key}{/await}{/if}
    </details>

    {#if layer.origin.wfs}
      <details class="forms" open>
        <summary>{T('Usługa WFS')}</summary>
        {#await import('./WfsLayer.svelte') then { default: WfsLayer }}{#key layer.id}<WfsLayer {layer} />{/key}{/await}
      </details>
    {/if}

    {#if engine.native && !layer.isGml}
      <details class="forms" bind:open={base}>
        <summary>{T('Baza PostGIS')}</summary>
        {#if base}{#await import('./PostgisLayer.svelte') then { default: PostgisLayer }}{#key layer.id}<PostgisLayer {layer} />{/key}{/await}{/if}
      </details>
    {/if}

    {#if pointClasses.length}
      <section>
        <h3>{T('Siatka trójkątów')}</h3>
        <div class="actions start">
          {#each pointClasses.slice(0, 6) as c (c)}
            <button title={T('Model terenu (TIN) z punktów tej warstwy; możesz dołączyć linie nieciągłości, do których dopasują się trójkąty')} onclick={() => import('./tools.svelte').then((m) => m.openTin({ layer: layer.id, cls: c }))}>
              <Icon name="mesh" /> {pointClasses.length > 1 ? className(c) : T('Utwórz siatkę (TIN)…')}
            </button>
          {/each}
        </div>
      </section>
    {/if}

    {#if !layer.isGml}
      <section>
        <h3>{T('Rysowanie')}</h3>
        <div class="actions start">
          {#if editing.layer === layer.id && editing.draw && editing.cls}
            <button class="primary" onclick={stopEditing}><Icon name="check" /> {T('Zakończ rysowanie')}</button>
          {:else}
            <button class:primary={!layer.count} title={T('Rysuj na mapie nowe obiekty z pustymi atrybutami')} onclick={() => startNew(layer, drawClass)}><Icon name="pencil" /> {T('Rysuj obiekty')}</button>
          {/if}
          {#if layer.classes.length > 1}
            <select aria-label={T('Klasa nowego obiektu')} bind:value={drawn}>
              {#each layer.classes as [c] (c)}<option value={c}>{className(c)}</option>{/each}
            </select>
          {/if}
        </div>
        {#if wantsZ(layer)}
          <div class="actions start heights">
            <label>{T('Wysokość wierzchołków')}
              <select bind:value={drawHeight.from}>
                <option value="raster">{T('z rastra (NMT)')}</option>
                <option value="value">{T('stała')}</option>
              </select>
            </label>
            {#if drawHeight.from === 'value'}<label>H [m] <input type="number" step="any" bind:value={drawHeight.value} /></label>{/if}
          </div>
        {/if}
      </section>
    {/if}

    {/if}
  {/if}
</div>

<style>
  .shared {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.8rem;
  }
  .shared select {
    flex: 1;
    width: auto;
    min-width: 0;
    padding: 3px 6px;
    font-size: 0.8rem;
  }
  .heights label {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.85rem;
  }
  .heights input {
    width: 7rem;
  }
  /* Karty zostają na górze także przy długiej liście atrybutów. */
  .tabs {
    position: sticky;
    top: 0;
    z-index: 3;
    /* Zasłania przewijaną treść w odstępie nad kartami. */
    box-shadow: 0 -8px 0 4px var(--surface);
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 12px;
    padding: 3px;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    background: var(--field-bg);
  }
  .tabs button {
    flex: 1 0 auto;
    padding: 5px 8px;
    border: none;
    border-radius: 9px;
    background: none;
    font-size: 0.85rem;
    font-weight: 500;
  }
  .count {
    margin-left: 5px;
    padding: 0 6px;
    border-radius: 9px;
    background: var(--select-bg);
    font-size: 0.7rem;
    font-weight: 600;
  }
  .count.bad {
    background: var(--danger);
    color: #fff;
  }
  .tabs button.on {
    background: var(--surface);
    box-shadow: 0 1px 3px rgb(15 23 42 / 0.15);
    font-weight: 650;
  }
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
  .picked {
    min-width: 0;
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
  .forms summary {
    cursor: pointer;
    font-size: 0.86rem;
    font-weight: 600;
  }
  .forms :global(.design) {
    padding-top: 8px;
  }
</style>
