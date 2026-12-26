<script lang="ts">
  // Wykaz zmian danych ewidencyjnych: działki z dwóch plików EGiB (albo z pliku przed edycją i po niej), stan
  // dotychczasowy obok nowego.
  import { T } from '../i18n'
  import { coreText } from '../i18n'
  import DataTable from '../DataTable.svelte'
  import Icon from '../Icon.svelte'
  import type { ChangesData } from '../calcs'
  import { fmt } from '../core'
  import { engine, type ParcelChange, type ParcelChanges, type RegisterParcel } from '../gml-engine'
  import { featureKey, findLayer, gml, gmlSelection, sourceParcels } from '../gml.svelte'
  import type { Sketch } from '../mapapi'
  import { addReport } from '../project.svelte'
  import type { Column } from '../table'
  import { zoomToGml } from '../workspace.svelte'
  import { reportTable } from './util'

  interface Props {
    data: ChangesData
    epsg: number
    title: string
    crsLabel: string
    onsketch: (s: Sketch) => void
  }
  let { data, title }: Props = $props()

  const layers = $derived(gml.layers.filter((l) => l.isGml && l.status === 'ready' && !l.released && l.index?.classes.includes('EGB_DzialkaEwidencyjna')))
  $effect(() => {
    if (!layers.some((l) => l.id === data.next)) data.next = layers.at(-1)?.id ?? ''
    if (data.old !== 'source' && !layers.some((l) => l.id === data.old)) data.old = layers.find((l) => l.id !== data.next)?.id ?? 'source'
  })

  /** Ta sama warstwa po obu stronach nic by nie pokazała: strony się zamieniają. */
  function pick(side: 'old' | 'next', id: string) {
    const other = side === 'old' ? 'next' : 'old'
    if (data[other] === id) data[other] = data[side] === 'source' ? (layers.find((l) => l.id !== id)?.id ?? id) : data[side]
    data[side] = id
  }

  let result = $state.raw<ParcelChanges | null>(null)
  /** Warstwa, dla której liczono wynik: numery obiektów do zaznaczania. */
  let shownFor = $state('')
  let busy = $state(false)
  let error = $state('')
  async function run() {
    const next = findLayer(data.next)
    if (!next) return
    busy = true
    error = ''
    try {
      const old = data.old === 'source' ? await sourceParcels(next) : await engine.parcels(findLayer(data.old)!.doc)
      result = await engine.changes(next.doc, old)
      shownFor = next.id
    } catch (e) {
      result = null
      error = coreText(e instanceof Error ? e.message : String(e))
    } finally {
      busy = false
    }
  }

  const ha = (v: number | null) => (v === null ? '' : fmt(v, 4))
  const short = (id: string) => id.split('.').pop() ?? id
  const kind = (u: RegisterParcel['uzytki'][number]) => (!u.ozu || u.ozu === u.ofu ? u.ofu : `${u.ofu}/${u.ozu}`) + (u.ozk ?? '')
  const NAMES: Record<string, string> = {
    zmiana: T('zmiana danych'),
    podział: T('podział'),
    połączenie: T('połączenie'),
    'połączenie i podział': T('połączenie i podział'),
    'zmiana numeru': T('zmiana numeru'),
    'nowa działka': T('nowa działka'),
    'działka usunięta': T('działka usunięta'),
  }
  const FIELDS: Record<string, string> = { pole: T('pole'), użytki: T('użytki'), 'księga wieczysta': T('księga wieczysta'), 'jednostka rejestrowa': T('jednostka rejestrowa'), granice: T('granice') }

  /** Wiersz wykazu: kolejne klasoużytki działek po obu stronach. */
  interface Line {
    group: number
    what: string
    a: string[]
    b: string[]
    change: ParcelChange
  }
  const side = (list: RegisterParcel[]) =>
    list.flatMap((p) => {
      const uses = p.uzytki.length ? p.uzytki : [null]
      return uses.map((u, i) => [i ? '' : p.id, i ? '' : p.kw, i ? '' : ha(p.pole), u ? kind(u) : '', u ? ha(u.pole) : ''])
    })
  const wanted = $derived(data.filter.trim().toLowerCase())
  const groups = $derived((result?.zmiany ?? []).filter((z) => !wanted || [...z.przed, ...z.po].some((p) => p.id.toLowerCase().includes(wanted))))
  const lines = $derived(
    groups.flatMap((z, g): Line[] => {
      const [a, b] = [side(z.przed), side(z.po)]
      const blank = ['', '', '', '', '']
      const what = [NAMES[z.rodzaj] ?? z.rodzaj, z.co.map((c) => FIELDS[c] ?? c).join(', ')].filter(Boolean).join(': ')
      return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => ({ group: g, what: i ? '' : `${g + 1}. ${what}`, a: a[i] ?? blank, b: b[i] ?? blank, change: z }))
    }),
  )
  const COLS: [string, number, boolean][] = [
    [T('działka'), 170, false],
    [T('KW'), 130, false],
    [T('pole [ha]'), 80, true],
    [T('klasoużytek'), 90, false],
    [T('pole użytku [ha]'), 110, true],
  ]
  const columns: Column<Line>[] = [
    { key: 'w', label: T('Zmiana'), width: 190, value: (l) => l.what },
    ...(['a', 'b'] as const).flatMap((k) =>
      COLS.map(([label, width, right], i): Column<Line> => ({ key: `${k}${i}`, label: `${k === 'a' ? T('Było') : T('Jest')}: ${label}`, width, align: right ? 'right' : undefined, value: (l) => l[k][i], tone: (l) => (k === 'b' && l.a[i] !== l.b[i] && l.b[i] ? 'ok' : undefined) })),
    ),
  ]
  const notes = $derived(groups.flatMap((z, g) => z.uwagi.map((u) => `${g + 1}. ${coreText(u)}`)))
  const kinds = $derived([...new Set(groups.map((z) => z.rodzaj))].map((k): [string, string] => [NAMES[k] ?? k, String(groups.filter((z) => z.rodzaj === k).length)]))

  function select() {
    gmlSelection.clear()
    const keys = groups.flatMap((z) => z.po.map((p) => featureKey(shownFor, p.i)))
    for (const k of keys) gmlSelection.add(k)
    if (keys.length) zoomToGml(keys)
  }
  function save() {
    const name = (id: string) => (id === 'source' ? T('{0}, plik przed zmianami', findLayer(data.next)?.name ?? '') : (findLayer(id)?.name ?? ''))
    addReport({
      title,
      params: [
        [T('Stan dotychczasowy'), name(data.old)],
        [T('Stan nowy'), name(data.next)],
        [T('Działki przed i po'), `${result!.przed}, ${result!.po}`],
        ...kinds,
        ...notes.map((n, i): [string, string] => [T('Uwaga {0}', i + 1), n]),
      ],
      table: { ...reportTable(columns.map((c) => c.label), lines.map((l) => columns.map((c) => c.value(l)))), right: [false, ...COLS.map((c) => c[2]), ...COLS.map((c) => c[2])] },
      drawing: undefined,
    })
  }
</script>

<div class="calc">
  {#if !layers.length}
    <p class="hint">{T('Wczytaj plik GML EGiB z działkami ewidencyjnymi. Do porównania dwóch stanów wczytaj oba pliki albo zmień dane w jednym.')}</p>
  {:else}
    <div class="fields">
      <label class="field">
        {T('Stan dotychczasowy')}
        <select value={data.old} onchange={(e) => pick('old', e.currentTarget.value)}>
          <option value="source">{T('ta sama warstwa przed zmianami (z pliku)')}</option>
          {#each layers as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
        </select>
      </label>
      <label class="field">
        {T('Stan nowy')}
        <select value={data.next} onchange={(e) => pick('next', e.currentTarget.value)}>{#each layers as l (l.id)}<option value={l.id}>{l.name}</option>{/each}</select>
      </label>
      <label class="field">{T('Tylko działki z numerem')}<input placeholder={T('wszystkie')} bind:value={data.filter} /></label>
    </div>
    <div class="actions start"><button class="primary" disabled={busy || !data.next} onclick={run}>{busy ? T('Porównuję…') : T('Porównaj')}</button></div>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  {#if result}
    <p class="hint" role="status">
      {T('Działki: {0} przed, {1} po, bez zmian {2}.', result.przed, result.po, result.bez_zmian)}
      {kinds.map(([k, n]) => `${k}: ${n}`).join(', ')}
    </p>
    <DataTable {columns} rows={lines} rowKey={(_, i) => String(i)} maxHeight="min(55vh, 520px)" empty={T('Nie ma zmian.')} />
    {#if notes.length}
      <ul class="notes">{#each notes.slice(0, 100) as n, i (i)}<li>{n}</li>{/each}</ul>
    {/if}
    <p class="hint">{T('Pole i użytki pochodzą z atrybutów pliku. To zestawienie robocze: wzór i treść wykazu do operatu ustala rozporządzenie i ośrodek.')}</p>
    <div class="actions">
      <button disabled={!groups.length} onclick={select}><Icon name="selectAll" /> {T('Zaznacz na mapie')}</button>
      <button class="primary" disabled={!lines.length || shownFor !== data.next} onclick={save}><Icon name="save" /> {T('Zapisz w raporcie')}</button>
    </div>
  {/if}
</div>

<style>
  .notes {
    margin: 0;
    padding-left: 18px;
    font-size: 0.82rem;
    color: var(--danger);
  }
</style>
