<script lang="ts">
  // Tabela atrybutów nakładki wektorowej (WFS, OGC API Features, kafle wektorowe): obiekty wczytane
  // w widoku mapy, wyszukiwanie, warunki stosowane na serwerze, zaznaczanie obszarem i zapis
  // zaznaczonych (CSV, GeoJSON albo jako warstwa GML projektu).
  import { T } from './i18n'
  import DataTable from './DataTable.svelte'
  import Icon from './Icon.svelte'
  import { gmlTableClass, addLayer } from './gml.svelte'
  import { layerStatus, overlaySelection, serviceOf, shapeTool, statusText } from './layers.svelte'
  import type { MapHandle, OverlayRow, ShapeKind } from './mapapi'
  import { epsgOf, isPolish } from './crs'
  import { notify, project, type OverlayEntry } from './project.svelte'
  import { saveText } from './files.svelte'
  import type { Column } from './table'
  import type { Condition } from './services'
  import { geojson_to_gml } from './wasm/pikieta.js'

  interface Props {
    entry: OverlayEntry
    map: MapHandle | undefined
    onclose: () => void
  }
  let { entry, map, onclose }: Props = $props()

  const service = $derived(serviceOf(entry.id))
  const selection = $derived(overlaySelection(entry.id))
  const server = $derived(service?.kind === 'wfs' || service?.kind === 'oapif')

  let all = $state.raw<OverlayRow[]>([])
  let filter = $state('')
  let onlySelected = $state(false)
  let table = $state<ReturnType<typeof DataTable<OverlayRow>>>()

  // Obiekty z mapy po każdym wczytaniu (stan warstwy zmienia się po każdej stronie i przesunięciu).
  $effect(() => {
    void layerStatus[entry.id]
    const m = map
    const id = entry.id
    // Mapa dokłada obiekty po zgłoszeniu stanu: odczyt w następnej klatce.
    const t = setTimeout(() => (all = m?.overlayRows(id) ?? []), 50)
    return () => clearTimeout(t)
  })

  // Zaznaczenie obiektów, których już nie ma w widoku, znika.
  $effect(() => {
    const ids = new Set(all.map((r) => r.id))
    for (const k of [...selection]) if (!ids.has(k)) selection.delete(k)
  })

  const keys = $derived.by(() => {
    const out = new Set<string>()
    for (const r of all.slice(0, 500)) for (const k of Object.keys(r.props)) out.add(k)
    return [...out]
  })

  const rows = $derived.by(() => {
    const q = filter.trim().toLowerCase()
    return all.filter(
      (r) =>
        (!onlySelected || selection.has(r.id)) &&
        (q === '' || Object.values(r.props).some((v) => v.toLowerCase().includes(q))),
    )
  })

  /** Kompletność pola: ile wczytanych obiektów ma wartość. */
  const filled = $derived.by(() => {
    const out: Record<string, number> = {}
    for (const k of keys) out[k] = 0
    for (const r of all) for (const k of keys) if ((r.props[k] ?? '').trim() !== '') out[k]++
    return out
  })

  const columns = $derived.by((): Column<OverlayRow>[] => [
    { key: '#geom', label: T('Geometria'), width: 110, value: (r) => r.geom, tone: (r) => (r.geom ? 'muted' : 'error') },
    ...keys.map(
      (k): Column<OverlayRow> => ({
        key: k,
        label: all.length && filled[k] < all.length ? `${k} (${Math.round((100 * filled[k]) / all.length)}%)` : k,
        width: Math.min(260, Math.max(96, k.length * 8 + 40)),
        value: (r) => r.props[k] ?? '',
        tone: (r) => ((r.props[k] ?? '') === '' ? 'muted' : undefined),
      }),
    ),
  ])

  // --- Warunki na serwerze ---
  const OPS: { op: Condition['op']; label: string }[] = [
    { op: '=', label: '=' },
    { op: '!=', label: '≠' },
    { op: '<', label: '<' },
    { op: '>', label: '>' },
    { op: '~', label: T('zawiera') },
  ]
  let draft = $state<Condition>({ field: '', op: '=', value: '' })
  let showWhere = $state(false)

  function addCondition() {
    const field = draft.field || keys[0]
    if (!field) return
    entry.where = [...(entry.where ?? []), { ...draft, field }]
    draft = { field, op: draft.op, value: '' }
  }
  const dropCondition = (i: number) => (entry.where = (entry.where ?? []).filter((_, k) => k !== i))
  const opLabel = (op: Condition['op']) => OPS.find((o) => o.op === op)?.label ?? op

  // --- Zaznaczanie ---
  const setShape = (k: ShapeKind) => (shapeTool.kind = shapeTool.kind === k ? null : k)
  const selectedIds = () => all.filter((r) => selection.has(r.id)).map((r) => r.id)
  /** Do zapisu: zaznaczone, a bez zaznaczenia wszystkie widoczne w tabeli. */
  const targetIds = () => (selection.size ? selectedIds() : rows.map((r) => r.id))

  const base = $derived((service?.layers || service?.label || 'nakladka').replace(/^.*:/, '').replace(/[^\p{L}\p{N}_-]+/gu, '_'))

  function csvCell(v: string) {
    return /[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
  }

  async function saveCsv() {
    if (!map) return
    const { rows: out } = map.overlayExport(entry.id, targetIds())
    const head = [...keys, 'WKT']
    const lines = [head.map(csvCell).join(';'), ...out.map((r) => [...keys.map((k) => r.props[k] ?? ''), r.wkt].map(csvCell).join(';'))]
    const name = await saveText(`${base}.csv`, '﻿' + lines.join('\r\n') + '\r\n', { name: 'CSV', extensions: ['csv'], mime: 'text/csv' })
    if (name) notify(T('Zapisano {0} obiektów do {1} (WKT w układzie mapy).', out.length, name))
  }

  async function saveGeojson() {
    if (!map) return
    const ids = targetIds()
    const { geojson } = map.overlayExport(entry.id, ids)
    const name = await saveText(`${base}.geojson`, geojson, { name: 'GeoJSON', extensions: ['geojson', 'json'], mime: 'application/geo+json' })
    if (name) notify(T('Zapisano {0} obiektów do {1}.', ids.length, name))
  }

  async function asLayer() {
    if (!map) return
    const ids = targetIds()
    const { geojson } = map.overlayExport(entry.id, ids)
    try {
      // Poza polskimi układami rdzeń startowy nie przelicza: warstwa zostaje GeoJSON-em i czyta ją moduł danych.
      if (!isPolish(project.crs)) {
        await addLayer(`${service?.label ?? base} (${ids.length})`, { files: [{ name: `${base}.geojson`, file: new Blob([geojson]) }] })
        return
      }
      const r = geojson_to_gml(`${base}.geojson`, geojson, epsgOf(project.crs))
      const text = r.gml()
      r.free()
      const layer = await addLayer(`${service?.label ?? base} (${ids.length})`, { text })
      if (layer) delete gmlTableClass[layer.id]
    } catch (e) {
      notify(T('Nie udało się utworzyć warstwy: {0}', e instanceof Error ? e.message : String(e)), 'error')
    }
  }

  const st = $derived(statusText(entry.id))
</script>

<div class="ot">
  <div class="bar">
    <strong class="name" title={service?.label}><Icon name="globe" /> {service?.label ?? entry.id}</strong>
    <div class="tools">
      <button class="ib" class:on={shapeTool.kind === 'box'} title={T('Zaznacz prostokątem (Shift dokłada)')} aria-pressed={shapeTool.kind === 'box'} onclick={() => setShape('box')}>
        <Icon name="selBox" />
      </button>
      <button class="ib" class:on={shapeTool.kind === 'polygon'} title={T('Zaznacz wielobokiem (dwuklik kończy, Shift dokłada)')} aria-pressed={shapeTool.kind === 'polygon'} onclick={() => setShape('polygon')}>
        <Icon name="selPolygon" />
      </button>
      <button class="ib" class:on={shapeTool.kind === 'circle'} title={T('Zaznacz okręgiem (Shift dokłada)')} aria-pressed={shapeTool.kind === 'circle'} onclick={() => setShape('circle')}>
        <Icon name="selCircle" />
      </button>
      <span class="sep"></span>
      <button class="ib" title={T('Zaznacz wszystkie widoczne')} onclick={() => rows.forEach((r) => selection.add(r.id))}>
        <Icon name="selectAll" />
      </button>
      <button class="ib" title={T('Odznacz wszystkie')} disabled={selection.size === 0} onclick={() => selection.clear()}>
        <Icon name="deselect" />
      </button>
      <button class="ib" title={T('Przybliż do zaznaczonych')} disabled={selection.size === 0} onclick={() => map?.zoomToOverlay(entry.id, selectedIds())}>
        <Icon name="fit" />
      </button>
      <button class="ib" class:on={onlySelected} title={T('Pokaż tylko zaznaczone')} aria-pressed={onlySelected} onclick={() => (onlySelected = !onlySelected)}>
        <Icon name="filter" />
      </button>
      {#if server}
        <span class="sep"></span>
        <button class="ib" class:on={showWhere || !!entry.where?.length} title={T('Warunki na serwerze')} aria-pressed={showWhere} onclick={() => (showWhere = !showWhere)}>
          <Icon name="list" />
        </button>
      {/if}
    </div>
    <div class="tools">
      <button class="tb" title={T('Zapisz {0} do CSV (WKT w układzie mapy)', selection.size ? T('zaznaczone') : T('widoczne w tabeli'))} disabled={!rows.length && !selection.size} onclick={saveCsv}>CSV</button>
      <button class="tb" title={T('Zapisz {0} do GeoJSON (WGS 84)', selection.size ? T('zaznaczone') : T('widoczne w tabeli'))} disabled={!rows.length && !selection.size} onclick={saveGeojson}>GeoJSON</button>
      <button class="tb" title={T('Wczytaj {0} jako warstwę GML projektu', selection.size ? T('zaznaczone') : T('widoczne w tabeli'))} disabled={!rows.length && !selection.size} onclick={asLayer}>
        <Icon name="layers" size={14} /> {T('warstwa')}
      </button>
    </div>
    <label class="search">
      <Icon name="search" size={16} />
      <input placeholder={T('Szukaj w atrybutach')} aria-label={T('Szukaj obiektu')} bind:value={filter} />
    </label>
    <button class="ib" title={T('Zamknij tabelę')} onclick={onclose}><Icon name="x" /></button>
  </div>

  {#if server && (showWhere || entry.where?.length)}
    <div class="where">
      <span class="lbl">{T('Na serwerze:')}</span>
      {#each entry.where ?? [] as c, i (i)}
        <span class="chip">{c.field} {opLabel(c.op)} „{c.value}”<button title={T('Usuń warunek')} onclick={() => dropCondition(i)}><Icon name="x" size={12} /></button></span>
      {/each}
      {#if showWhere}
        <select aria-label={T('Pole')} bind:value={draft.field}>
          {#if !keys.length}<option value="">{T('(brak pól: wczytaj obiekty)')}</option>{/if}
          {#each keys as k (k)}<option value={k}>{k}</option>{/each}
        </select>
        <select aria-label={T('Warunek')} bind:value={draft.op}>
          {#each OPS as o (o.op)}<option value={o.op}>{o.label}</option>{/each}
        </select>
        <input aria-label={T('Wartość')} placeholder={T('wartość (* dowolny ciąg)')} bind:value={draft.value} onkeydown={(e) => e.key === 'Enter' && addCondition()} />
        <button class="tb" disabled={!keys.length && !draft.field} onclick={addCondition}>{T('Dodaj')}</button>
        {#if service?.kind === 'oapif'}<span class="hint">{T('OGC API: na serwerze tylko „=”, reszta po pobraniu.')}</span>{/if}
      {/if}
    </div>
  {/if}

  <DataTable
    bind:this={table}
    {columns}
    {rows}
    rowKey={(r) => r.id}
    sortable
    {selection}
    onactivate={(r) => map?.zoomToOverlay(entry.id, [r.id])}
    empty={all.length ? T('Żaden obiekt nie pasuje do wyszukiwania.') : (st?.text ?? T('W widoku nie ma wczytanych obiektów. Przybliż mapę albo przesuń widok.'))}
  />

  <footer>
    <span>{T('wczytane w widoku: {0}', all.length)}</span>
    <span>{T('widoczne: {0}', rows.length)}</span>
    <span>{T('zaznaczone: {0}', selection.size)}</span>
    {#if st}<span class:err={st.tone === 'error'}>{st.text}</span>{/if}
    {#if shapeTool.kind}<span class="edit">{T('rysuj obszar na mapie; Esc kończy')}</span>{/if}
  </footer>
</div>

<svelte:window onkeydown={(e) => e.key === 'Escape' && shapeTool.kind && (shapeTool.kind = null)} />

<style>
  .ot {
    /* Pasek warunków bywa ukryty: tabela ma wypełniać resztę niezależnie od liczby wierszy. */
    display: flex;
    flex-direction: column;
    gap: 8px;
    height: 100%;
    min-height: 0;
  }
  .ot > :global(.wrap) {
    flex: 1;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: 220px;
    overflow: hidden;
    font-size: 0.9rem;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-radius: 12px;
    background: var(--field-bg);
    border: 1px solid var(--field-edge);
  }
  .tb {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
    font-size: 0.8rem;
  }
  .sep {
    width: 1px;
    height: 18px;
    margin: 0 3px;
    background: var(--field-edge);
  }
  .search {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 120px;
    max-width: 280px;
    margin-left: auto;
    padding: 0 10px;
    border-radius: 12px;
    border: 1px solid var(--field-edge);
    background: var(--field-bg);
    color: var(--ink-soft);
  }
  .search input {
    padding: 6px 0;
    border: none;
    background: none;
    box-shadow: none;
    font-size: 0.85rem;
  }
  .where {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 0.82rem;
  }
  .where select,
  .where input {
    width: auto;
    padding: 4px 8px;
    font-size: 0.82rem;
  }
  .where input {
    min-width: 160px;
  }
  .lbl {
    color: var(--ink-soft);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 4px 2px 8px;
    border-radius: 10px;
    background: var(--field-bg);
    border: 1px solid var(--accent);
  }
  .chip button {
    display: flex;
    padding: 2px;
    border: none;
    background: none;
  }
  .hint {
    color: var(--ink-soft);
    font-size: 0.75rem;
  }
  footer {
    display: flex;
    gap: 14px;
    font-size: 0.75rem;
    color: var(--ink-soft);
    font-variant-numeric: tabular-nums;
  }
  .edit {
    color: var(--accent);
  }
  .err {
    color: var(--danger, #dc2626);
  }
  @media (max-width: 700px) {
    .name {
      display: none;
    }
  }
  /* Telefon: narzędzia i szukanie w osobnych wierszach, zamyka się panel, a nie tabelę. */
  :global(.phone) .bar {
    flex-wrap: wrap;
  }
  :global(.phone) .bar > .name,
  :global(.phone) .bar > .ib {
    display: none;
  }
  :global(.phone) .tools {
    display: flex;
    max-width: 100%;
    overflow-x: auto;
    scrollbar-width: none;
  }
  :global(.phone) .search {
    max-width: none;
    min-height: 42px;
  }
  :global(.phone) footer {
    overflow-x: auto;
    white-space: nowrap;
    scrollbar-width: none;
  }
</style>
