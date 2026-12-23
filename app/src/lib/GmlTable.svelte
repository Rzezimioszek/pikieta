<script lang="ts">
  import { LOCALE, T } from './i18n'
  import DataTable from './DataTable.svelte'
  import FieldCalc from './FieldCalc.svelte'
  import Icon from './Icon.svelte'
  import { engine, type Cells, type Fields } from './gml-engine'
  import { note } from './perf'
  import {
    className,
    featureKey,
    gmlSelection,
    gmlTableClass,
    setGmlProperty,
    type GmlLayer,
  } from './gml.svelte'
  import { notify } from './project.svelte'
  import type { Column } from './table'

  interface Props {
    layer: GmlLayer
    onzoom: (keys: string[]) => void
    onclose: () => void
  }
  let { layer, onzoom, onclose }: Props = $props()

  /** Wiersz tabeli to numer obiektu; treść dochodzi z silnika dla widocznych wierszy. */
  type Row = number

  const GEOM = [T('brak'), T('punkt'), T('linia'), T('wielobok'), T('wieloczęściowa')]
  /** Tyle wierszy naraz pobieramy i tyle najwyżej da się zaznaczyć jednym przyciskiem. */
  const PAGE = 200
  const MAX_SELECT = 50_000

  let table = $state<ReturnType<typeof DataTable<Row>>>()
  let editing = $state(false)
  let calc = $state(false)
  let filter = $state('')
  let onlySelected = $state(false)
  let fields = $state.raw<Fields | null>(null)
  let found = $state.raw<Uint32Array | null>(null)
  let sort = $state.raw<{ key: string; dir: 1 | -1 } | null>(null)
  let search = $state('')
  let loading = $state(false)
  let error = $state('')
  /** Pobrane wiersze; zwykła mapa, a odświeżenie robi `filled`. */
  let cells = new Map<number, Cells>()
  let asked = new Set<number>()
  let filled = $state(0)

  const classes = $derived(layer.classes)
  const cls = $derived(
    classes.some(([c]) => c === gmlTableClass[layer.id]) ? gmlTableClass[layer.id] : (classes[0]?.[0] ?? ''),
  )

  // Szukanie po chwili bez pisania: przy milionie obiektów trwa ok. sekundy.
  $effect(() => {
    const q = filter
    const t = setTimeout(() => (search = q), layer.count > 5000 ? 300 : 60)
    return () => clearTimeout(t)
  })

  // Inna klasa ma inne pola.
  $effect(() => {
    void cls
    sort = null
  })

  // Pola i numery wierszy klasy pobierane z silnika dopiero, gdy klasa jest pokazana.
  $effect(() => {
    // Najpierw geometria dla mapy (silnik wykonuje zadania po kolei), potem tabela.
    const [doc, c, ready] = [layer.doc, cls, layer.status === 'ready' && layer.geomRev > 0]
    const [q, by] = [search, sort]
    void layer.attrRev
    void layer.lookRev
    // Zmiana geometrii i obiektów daje nowy indeks; wycinek mapy nie, więc nie odświeża tabeli.
    void layer.index
    error = ''
    if (!ready || !c) return
    loading = true
    const abort = new AbortController()
    const t0 = performance.now()
    Promise.all([engine.fields(doc, c), engine.rows(doc, c, { search: q, sort: by?.key, desc: by?.dir === -1 }, { signal: abort.signal })])
      .then(([f, r]) => {
        note(`tabela klasy ${c}`, t0)
        if (abort.signal.aborted) return
        cells = new Map()
        asked = new Set()
        filled++
        fields = f
        found = r
      })
      .catch((e) => !abort.signal.aborted && (error = e instanceof Error ? e.message : String(e)))
      .finally(() => !abort.signal.aborted && (loading = false))
    return () => abort.abort()
  })

  const selectedHere = $derived.by(() => {
    const p = `${layer.id}:`
    return new Set([...gmlSelection].filter((k) => k.startsWith(p)).map((k) => Number(k.slice(p.length))))
  })
  const rows = $derived<ArrayLike<Row>>(found ? (onlySelected ? found.filter((i) => selectedHere.has(i)) : found) : [])

  /** Dociąga treść wierszy `start..end` strona po stronie. */
  function fill(start: number, end: number) {
    const [doc, own, sent] = [layer.doc, cells, asked]
    const list: number[] = []
    for (let k = Math.floor(start / PAGE) * PAGE; k < Math.min(rows.length, Math.ceil(end / PAGE) * PAGE); k++) if (!sent.has(rows[k])) list.push(rows[k])
    if (!list.length) return
    list.forEach((i) => sent.add(i))
    engine.cells(doc, list).then(
      (got) => {
        if (own !== cells) return
        for (const c of got) own.set(c[0], c)
        layer.learn(got)
        filled++
      },
      (e) => own === cells && (error = e instanceof Error ? e.message : String(e)),
    )
  }

  const cell = (i: Row) => (void filled, cells.get(i))

  const columns = $derived.by((): Column<Row>[] => {
    const f = fields
    return [
      { key: '#label', label: T('Etykieta'), width: 110, value: (i) => cell(i)?.[1] ?? '' },
      {
        key: '#geom',
        label: T('Geometria'),
        width: 104,
        value: (i) => (layer.index?.errors[i] ? T('błąd') : cell(i) ? GEOM[cell(i)![3]] : '…'),
        tone: (i) => (layer.index?.errors[i] || cell(i)?.[3] === 0 ? 'error' : 'muted'),
      },
      ...(f?.keys ?? []).map(
        (k, c): Column<Row> => ({
          key: k,
          label: k,
          width: Math.min(260, Math.max(96, k.length * 8 + 24)),
          align: f!.kinds[c] === 'int' || f!.kinds[c] === 'real' ? 'right' : undefined,
          edit: f!.editable[c] ? 'text' : undefined,
          value: (i) => cell(i)?.[4][c] ?? '',
          set: (i, v) => {
            const row = cells.get(i)
            if (!row || v === row[4][c]) return
            setGmlProperty(layer, i, k, v).then(async (ok) => {
              // Wartość w takiej postaci, w jakiej przyjęło ją pole (np. 12,50 jako 12.5).
              const [now] = ok ? await engine.cells(layer.doc, [i]) : [row]
              if (now) cells.set(i, now)
              filled++
            })
          },
        }),
      ),
      ...(layer.isGml || layer.index?.saves
        ? [{ key: '#id', label: layer.isGml ? 'gml:id' : T('Klucz'), width: 160, value: (i: Row) => cell(i)?.[2] ?? '', tone: () => 'muted' as const }]
        : []),
    ]
  })

  const selectedKeys = () => [...selectedHere].map((i) => featureKey(layer.id, i))

  function selectAll() {
    if (rows.length > MAX_SELECT) return notify(T('Najwyżej {0} obiektów naraz: zawęź tabelę szukaniem.', MAX_SELECT.toLocaleString(LOCALE)), 'error')
    for (let k = 0; k < rows.length; k++) gmlSelection.add(featureKey(layer.id, rows[k]))
  }

  export function reveal(key: string) {
    const i = Number(key.split(':')[1])
    for (let k = 0; k < rows.length; k++) if (rows[k] === i) return table?.revealAt(k)
  }
</script>

{#if calc && fields}<FieldCalc {layer} {cls} {fields} selected={[...selectedHere]} onclose={() => (calc = false)} />{/if}

<div class="gt">
  <div class="bar">
    <strong class="name"><Icon name="layers" /> {layer.name}</strong>
    <select aria-label={T('Klasa obiektów')} value={cls} onchange={(e) => (gmlTableClass[layer.id] = e.currentTarget.value)}>
      {#each classes as [c, n] (c)}<option value={c}>{className(c)} ({n})</option>{/each}
    </select>
    <div class="tools">
      <button class="ib" class:on={editing} title={T('Tryb edycji atrybutów')} aria-pressed={editing} onclick={() => (editing = !editing)}>
        <Icon name="pencil" />
      </button>
      <button class="ib" title={T('Kalkulator pól')} disabled={!fields} onclick={() => (calc = true)}>
        <Icon name="sigma" />
      </button>
      <span class="sep"></span>
      <button class="ib" title={T('Zaznacz wszystkie widoczne')} onclick={selectAll}>
        <Icon name="selectAll" />
      </button>
      <button class="ib" title={T('Odznacz wszystkie')} disabled={gmlSelection.size === 0} onclick={() => gmlSelection.clear()}>
        <Icon name="deselect" />
      </button>
      <button class="ib" title={T('Przybliż do zaznaczonych')} disabled={gmlSelection.size === 0} onclick={() => onzoom(selectedKeys())}>
        <Icon name="fit" />
      </button>
      <button class="ib" class:on={onlySelected} title={T('Pokaż tylko zaznaczone')} aria-pressed={onlySelected} onclick={() => (onlySelected = !onlySelected)}>
        <Icon name="filter" />
      </button>
    </div>
    <label class="search">
      <Icon name="search" size={16} />
      <input placeholder={T('Szukaj w atrybutach')} aria-label={T('Szukaj obiektu')} bind:value={filter} />
    </label>
    <button class="ib" title={T('Zamknij tabelę')} onclick={onclose}><Icon name="x" /></button>
  </div>

  {#if layer.status === 'loading'}
    <p class="hint pad">{layer.stage || T('Wczytywanie warstwy')}…</p>
  {:else if layer.status === 'error'}
    <p class="error pad">{layer.error}</p>
  {:else if error}
    <p class="error pad">{error}</p>
  {:else if loading && !found}
    <p class="hint pad">{T('Wczytywanie atrybutów klasy {0}…', className(cls))}</p>
  {:else}
    {#key cls}
      <DataTable
        bind:this={table}
        {columns}
        {rows}
        rowKey={(i) => featureKey(layer.id, i)}
        {editing}
        sortable
        onsort={(s) => (sort = s)}
        onrange={fill}
        selection={gmlSelection}
        onactivate={(i) => onzoom([featureKey(layer.id, i)])}
        empty={search || onlySelected ? T('Żaden obiekt nie pasuje do filtra.') : T('Brak obiektów tej klasy.')}
      />
    {/key}
  {/if}

  <footer>
    <span>{className(cls)}: {(classes.find(([c]) => c === cls)?.[1] ?? 0).toLocaleString(LOCALE)}</span>
    <span>{T('widoczne: {0}{1}', rows.length.toLocaleString(LOCALE), loading ? '…' : '')}</span>
    <span>{T('zaznaczone: {0}', gmlSelection.size)}</span>
    {#if editing}<span class="edit">{T('{0}zmiana trafia do pliku dopiero po zapisie', layer.isGml ? T('edytowalne są proste atrybuty tekstowe;') + ' ' : '')}</span>{/if}
  </footer>
</div>

<style>
  .gt {
    display: grid;
    grid-template-rows: auto 1fr auto;
    gap: 8px;
    height: 100%;
    min-height: 0;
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
    max-width: 200px;
    overflow: hidden;
    font-size: 0.9rem;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .bar select {
    width: auto;
    padding: 5px 8px;
    font-size: 0.85rem;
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
  .pad {
    padding: 12px;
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
  @media (max-width: 700px) {
    .name,
    .tools {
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
