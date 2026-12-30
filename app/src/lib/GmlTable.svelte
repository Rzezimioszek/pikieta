<script lang="ts">
  import { LOCALE, T } from './i18n'
  import DataTable from './DataTable.svelte'
  import TableFrame from './TableFrame.svelte'
  import SelectButtons from './SelectButtons.svelte'
  import FieldCalc from './FieldCalc.svelte'
  import { broken } from './forms'
  import Icon from './Icon.svelte'
  import { engine, type Cells, type Fields } from './gml-engine'
  import { note } from './perf'
  import {
    className,
    deleteFeatures,
    featureKey,
    gmlSelection,
    gmlTableClass,
    setGmlProperty,
    type GmlLayer,
  } from './gml.svelte'
  import { featureItems } from './mapmenu'
  import ObjectView from './ObjectView.svelte'
  import { env, notify, ui } from './project.svelte'
  import type { SelectSource } from './SelectDialog.svelte'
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

  // Sama wartość tak/nie: każdy wycinek mapy zmienia `geomRev`, a tabela nie może się od tego pobierać od nowa.
  const drawn = $derived(layer.geomRev > 0)
  // Pola i numery wierszy klasy pobierane z silnika dopiero, gdy klasa jest pokazana.
  $effect(() => {
    // Najpierw geometria dla mapy (silnik wykonuje zadania po kolei), potem tabela.
    const [doc, c, ready] = [layer.doc, cls, layer.status === 'ready' && drawn]
    const [q, by] = [search, sort]
    void layer.attrRev
    void layer.lookRev
    // Zmiana geometrii i obiektów daje nowy indeks; wycinek mapy nie, więc nie odświeża tabeli.
    void layer.index
    error = ''
    // Usunięty ostatni obiekt warstwy: nie ma już klasy, a dawne wiersze nie mogą zostać.
    if (ready && !c) found = null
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
    // Odpowiedź może przyjść po zamknięciu tabeli, gdy `layer` już nie ma.
    const [target, doc, own, sent] = [layer, layer.doc, cells, asked]
    const list: number[] = []
    for (let k = Math.floor(start / PAGE) * PAGE; k < Math.min(rows.length, Math.ceil(end / PAGE) * PAGE); k++) if (!sent.has(rows[k])) list.push(rows[k])
    if (!list.length) return
    list.forEach((i) => sent.add(i))
    engine.cells(doc, list).then(
      (got) => {
        if (own !== cells) return
        for (const c of got) own.set(c[0], c)
        target.learn(got)
        filled++
      },
      (e) => own === cells && (error = e instanceof Error ? e.message : String(e)),
    )
  }

  const cell = (i: Row) => (void filled, cells.get(i))

  const columns = $derived.by((): Column<Row>[] => {
    const f = fields
    const rules = layer.forms[cls] ?? {}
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
          choices: rules[k]?.list?.map(([v]) => v),
          tone: (i) => (rules[k] && cell(i) && broken(rules[k], cell(i)![4][c] ?? '') ? 'error' : undefined),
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

  // --- Widok formularza: lista według jednej kolumny i duży formularz wybranego obiektu ---
  /** Kolumna listy dla każdej klasy; bez wyboru etykieta. */
  let listBy = $state<Record<string, string>>({})
  const listColumn = $derived(columns.find((c) => c.key === listBy[cls]) ?? columns[0])
  const listColumns = $derived([{ ...listColumn, width: env.phone ? 110 : 200, edit: undefined }])
  const shownRow = $derived([...selectedHere].findLast((i) => layer.classOf(i) === cls))
  let place = $state(-1)
  $effect(() => {
    void filled
    place = shownRow === undefined ? -1 : Array.prototype.indexOf.call(rows, shownRow)
  })
  // Formularz bez obiektu byłby pusty: na początek pierwszy z listy.
  $effect(() => {
    if (ui.tableForm && shownRow === undefined && rows.length && !gmlSelection.size) go(0)
  })
  function go(to: number) {
    if (to < 0 || to >= rows.length) return
    gmlSelection.clear()
    gmlSelection.add(featureKey(layer.id, rows[to]))
    table?.revealAt(to)
  }

  const selectedKeys = () => [...selectedHere].map((i) => featureKey(layer.id, i))

  function selectAll() {
    if (rows.length > MAX_SELECT) return notify(T('Najwyżej {0} obiektów naraz: zawęź tabelę szukaniem.', MAX_SELECT.toLocaleString(LOCALE)), 'error')
    for (let k = 0; k < rows.length; k++) gmlSelection.add(featureKey(layer.id, rows[k]))
  }

  /** Obiekty tej klasy (pasujące do szukania): zaznaczone odznacza, pozostałe zaznacza. */
  function invert() {
    const list = found ?? new Uint32Array()
    if (list.length - selectedHere.size > MAX_SELECT) return notify(T('Najwyżej {0} obiektów naraz: zawęź tabelę szukaniem.', MAX_SELECT.toLocaleString(LOCALE)), 'error')
    const was = selectedHere
    for (const i of list) {
      const k = featureKey(layer.id, i)
      if (was.has(i)) gmlSelection.delete(k)
      else gmlSelection.add(k)
    }
  }
  const source = $derived.by((): SelectSource => {
    const [id, doc, c] = [layer.id, layer.doc, cls]
    return {
      name: layer.classes.length > 1 ? `${layer.name}: ${className(c)}` : layer.name,
      open: async () => ({ doc, classes: [c], temp: false, key: (n) => featureKey(id, n) }),
      selection: gmlSelection,
      own: (k) => k.startsWith(`${id}:`) && layer.classOf(Number(k.slice(id.length + 1))) === c,
    }
  })

  let deleting = $state(false)
  async function remove() {
    deleting = true
    await deleteFeatures(layer, [...selectedHere]).finally(() => (deleting = false))
  }

  export function reveal(key: string) {
    const i = Number(key.split(':')[1])
    for (let k = 0; k < rows.length; k++) if (rows[k] === i) return table?.revealAt(k)
  }
</script>

{#if calc && fields}<FieldCalc {layer} {cls} {fields} selected={[...selectedHere]} onclose={() => (calc = false)} />{/if}

<!-- Jedyna klasa warstwy nazywa się zwykle jak plik: wybór byłby powtórzeniem. -->
{#snippet classPick()}
  <select aria-label={T('Klasa obiektów')} value={cls} onchange={(e) => (gmlTableClass[layer.id] = e.currentTarget.value)}>
    {#each classes as [c, n] (c)}<option value={c}>{className(c)} ({n})</option>{/each}
  </select>
{/snippet}

<TableFrame pick={classes.length > 1 ? classPick : undefined} icon="layers" name={layer.name} placeholder={T('Szukaj w atrybutach')} searchLabel={T('Szukaj obiektu')} bind:filter {onclose}>
  {#snippet tools(narrow)}
    <button class="ib" class:on={editing} title={T('Tryb edycji atrybutów')} aria-pressed={editing} onclick={() => (editing = !editing)}>
      <Icon name="pencil" />
    </button>
    <button class="ib" title={T('Kalkulator pól')} disabled={!fields} onclick={() => (calc = true)}>
      <Icon name="sigma" />
    </button>
    <button class="ib" title={T('Usuń zaznaczone obiekty z warstwy ({0}); Ctrl+Z przywraca', selectedHere.size)} disabled={selectedHere.size === 0 || deleting} onclick={remove}>
      <Icon name="trash" />
    </button>
    <button class="ib" class:on={ui.tableForm} title={T('Widok formularza: lista obiektów i atrybuty wybranego')} aria-pressed={ui.tableForm} onclick={() => (ui.tableForm = !ui.tableForm)}>
      <Icon name="list" />
    </button>
    <span class="sep"></span>
    <SelectButtons {source} {narrow} onall={selectAll} oninvert={invert} />
    <span class="sep"></span>
    <button class="ib" title={T('Przybliż do zaznaczonych')} disabled={gmlSelection.size === 0} onclick={() => onzoom(selectedKeys())}>
      <Icon name="fit" />
    </button>
    <button class="ib" class:on={onlySelected} title={T('Pokaż tylko zaznaczone')} aria-pressed={onlySelected} onclick={() => (onlySelected = !onlySelected)}>
      <Icon name="filter" />
    </button>
  {/snippet}

  {#if layer.status === 'loading'}
    <p class="hint pad">{layer.stage || T('Wczytywanie warstwy')}…</p>
  {:else if layer.status === 'error'}
    <p class="error pad">{layer.error}</p>
  {:else if error}
    <p class="error pad">{error}</p>
  {:else if loading && !found}
    <p class="hint pad">{T('Wczytywanie atrybutów klasy {0}…', className(cls))}</p>
  {:else}
    {#key `${cls} ${ui.tableForm}`}
      {#if ui.tableForm}
        <div class="formview">
          <div class="objects">
            <label>
              {T('Lista według')}
              <select value={listColumn.key} onchange={(e) => (listBy[cls] = e.currentTarget.value)}>
                {#each columns as c (c.key)}<option value={c.key}>{c.label}</option>{/each}
              </select>
            </label>
            <DataTable
              bind:this={table}
              columns={listColumns}
              {rows}
              rowKey={(i) => featureKey(layer.id, i)}
              sortable
              onsort={(s) => (sort = s)}
              onrange={fill}
              selection={gmlSelection}
              onmenu={(i) => featureItems(featureKey(layer.id, i))}
              onactivate={(i) => onzoom([featureKey(layer.id, i)])}
              empty={search || onlySelected ? T('Żaden obiekt nie pasuje do filtra.') : T('Brak obiektów tej klasy.')}
            />
          </div>
          <section class="object" aria-label={T('Atrybuty wybranego obiektu')}>
            {#if shownRow !== undefined}
              <header>
                <button class="ib" title={T('Poprzedni obiekt')} disabled={place <= 0} onclick={() => go(place - 1)}><Icon name="chevronUp" /></button>
                <button class="ib" title={T('Następny obiekt')} disabled={place < 0 || place >= rows.length - 1} onclick={() => go(place + 1)}><Icon name="chevronDown" /></button>
                <strong>{layer.index?.label[shownRow] ?? cell(shownRow)?.[1] ?? ''}</strong>
                <span class="hint">{place < 0 ? T('poza listą') : T('{0} z {1}', (place + 1).toLocaleString(LOCALE), rows.length.toLocaleString(LOCALE))}</span>
              </header>
              {#key shownRow}<ObjectView {layer} feature={shownRow} />{/key}
            {:else}
              <p class="hint">{T('Wybierz obiekt z listy.')}</p>
            {/if}
          </section>
        </div>
      {:else}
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
        onmenu={(i) => featureItems(featureKey(layer.id, i))}
        onactivate={(i) => onzoom([featureKey(layer.id, i)])}
        empty={search || onlySelected ? T('Żaden obiekt nie pasuje do filtra.') : T('Brak obiektów tej klasy.')}
      />
      {/if}
    {/key}
  {/if}

  {#snippet footer()}
    <span>{T('obiekty: {0}', (classes.find(([c]) => c === cls)?.[1] ?? 0).toLocaleString(LOCALE))}</span>
    <span>{T('widoczne: {0}{1}', rows.length.toLocaleString(LOCALE), loading ? '…' : '')}</span>
    <span>{T('zaznaczone: {0}', selectedHere.size)}</span>
    {#if editing}<span class="edit">{T('{0}zmiana trafia do pliku dopiero po zapisie', layer.isGml ? T('edytowalne są proste atrybuty tekstowe;') + ' ' : '')}</span>{/if}
  {/snippet}
</TableFrame>

<style>
  .formview {
    display: grid;
    grid-template-columns: minmax(150px, 270px) minmax(0, 1fr);
    gap: 10px;
    flex: 1;
    min-height: 0;
  }
  .objects {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    min-height: 0;
  }
  .objects label {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 8px;
    font-size: 0.8rem;
    color: var(--ink-soft);
  }
  .objects select {
    min-width: 0;
    padding: 4px 8px;
    font-size: 0.8rem;
  }
  .object {
    min-width: 0;
    overflow: auto;
    padding: 0 4px 8px 2px;
    scrollbar-width: thin;
  }
  .object header {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 8px;
    padding-bottom: 6px;
    background: var(--surface);
  }
  .object .hint {
    margin: 0;
  }
  :global(.phone) .formview {
    grid-template-columns: minmax(110px, 34%) minmax(0, 1fr);
  }
</style>
