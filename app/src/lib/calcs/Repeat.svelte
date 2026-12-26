<script lang="ts">
  import { T } from '../i18n'
  import DataTable from '../DataTable.svelte'
  import Icon from '../Icon.svelte'
  import type { MeasuredRow, RepeatData } from '../calcs'
  import { fmt, parsePoints } from '../core'
  import { loadGeo } from '../crs'
  import { average, compareSets, measured, type Averaged, type Compared } from '../fieldcalc'
  import { openText, POINTS_FILE } from '../files.svelte'
  import type { Sketch } from '../mapapi'
  import { addNewPoints, addReport, findPoint, notify, project, selection, ui } from '../project.svelte'
  import type { Column } from '../table'
  import { fc, isBlank, keepTrailing, num, reportTable } from './util'

  interface Props {
    data: RepeatData
    epsg: number
    title: string
    crsLabel: string
    onsketch: (s: Sketch) => void
  }
  let { data, title, crsLabel, onsketch }: Props = $props()

  let ready = $state(false)
  void loadGeo().then(() => (ready = true))

  const empty = (): MeasuredRow => ({ id: '', x: '', y: '', h: '', code: '' })
  const mm = (v: number) => fmt(v * 1000, 1)
  const opt = <V,>(v: V | null | undefined, f: (n: V) => string) => (v === null || v === undefined ? '' : f(v))

  const own = $derived(measured(data.rows))
  const mine = $derived(data.with === 'project' ? { points: project.points.map((p) => ({ id: p.id, x: p.x, y: p.y, h: p.h, kod: p.code })), at: [], bad: new Set<number>() } : measured(data.other))
  const [tol, tolH] = $derived([num(data.tol), num(data.tolH)])

  type Result = { means?: Averaged[]; diff?: Compared; error?: string }
  const result = $derived.by((): Result => {
    if (!ready || !own.points.length) return {}
    try {
      if (data.mode === 'average') return { means: average(own.points, tol, tolH) }
      const r = data.by === 'place' ? num(data.radius) : null
      if (data.by === 'place' && !(r! > 0)) return { error: T('Podaj promień wyszukiwania większy od zera.') }
      return { diff: compareSets(mine.points, own.points, r) }
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
  })
  /** Wiersze listy z pomiarem poza tolerancją. */
  const outside = $derived(new Set((result.means ?? []).flatMap((m) => m.poza.map((k) => own.at[k]))))
  const far = (dl: number, dh: number | null) => (tol !== null && dl > tol) || (tolH !== null && dh !== null && Math.abs(dh) > tolH)
  const bad = $derived((result.diff?.pary ?? []).filter((p) => far(p.dl, p.dh)).length)

  $effect(() =>
    onsketch({
      paths: (result.diff?.pary ?? []).slice(0, 2000).map((p) => [mine.points[p.ia], own.points[p.ib]]),
      results: (result.means ?? own.points).slice(0, 2000).map((p) => ({ x: p.x, y: p.y, label: p.id })),
    }),
  )

  // --- Listy ---

  const listColumns = (list: () => MeasuredRow[], marks: () => { bad: Set<number>; out: Set<number> }): Column<{ src: MeasuredRow; i: number }>[] => {
    const col = (key: keyof MeasuredRow, label: string, width: number, edit: 'text' | 'number'): Column<{ src: MeasuredRow; i: number }> => ({
      key,
      label,
      width,
      edit,
      align: edit === 'number' ? 'right' : undefined,
      value: (r) => r.src[key],
      set: (r, v) => {
        r.src[key] = v
        keepTrailing(list(), empty)
      },
    })
    return [
      col('id', T('Nr'), 84, 'text'),
      col('x', 'X', 112, 'number'),
      col('y', 'Y', 112, 'number'),
      col('h', 'H', 84, 'number'),
      col('code', T('Kod'), 80, 'text'),
      { key: 'st', label: T('Uwagi'), width: 120, value: (r) => (marks().bad.has(r.i) ? T('niepełny') : marks().out.has(r.i) ? T('poza tolerancją') : ''), tone: () => 'error' },
    ]
  }
  const none = new Set<number>()
  const mainColumns = listColumns(() => data.rows, () => ({ bad: own.bad, out: outside }))
  const otherColumns = listColumns(() => data.other, () => ({ bad: mine.bad, out: none }))

  async function load(which: 'rows' | 'other') {
    const f = await openText(POINTS_FILE)
    if (!f) return
    const { points, errors } = parsePoints(f.text, ui.yx)
    data[which] = [...data[which].filter((r) => !isBlank(r)), ...points.map((p) => ({ id: p.id, x: String(p.x), y: String(p.y), h: p.h === null ? '' : String(p.h), code: p.code })), empty()]
    notify(T('{0}: wczytano {1} pkt', f.name, points.length) + (errors.length ? T(', nieczytelne wiersze: {0}', errors.length) : '') + '.', errors.length ? 'error' : 'info')
  }
  function fromSelection() {
    const points = project.points.filter((p) => selection.has(p.id))
    data.rows = [...data.rows.filter((r) => !isBlank(r)), ...points.map((p) => ({ id: p.id, x: String(p.x), y: String(p.y), h: p.h === null ? '' : String(p.h), code: p.code })), empty()]
  }

  // --- Wyniki ---

  const meanColumns: Column<Averaged>[] = [
    { key: 'id', label: T('Nr'), width: 84, value: (r) => r.id },
    { key: 'n', label: 'n', width: 48, align: 'right', value: (r) => String(r.n) },
    { key: 'x', label: 'X', width: 112, align: 'right', value: (r) => fmt(r.x, 3) },
    { key: 'y', label: 'Y', width: 112, align: 'right', value: (r) => fmt(r.y, 3) },
    { key: 'h', label: 'H', width: 84, align: 'right', value: (r) => opt(r.h, (v) => fmt(v, 3)) },
    { key: 'mx', label: 'mX [mm]', width: 80, align: 'right', value: (r) => opt(r.mx, mm) },
    { key: 'my', label: 'mY [mm]', width: 80, align: 'right', value: (r) => opt(r.my, mm) },
    { key: 'mh', label: 'mH [mm]', width: 80, align: 'right', value: (r) => opt(r.mh, mm) },
    { key: 'dl', label: T('Najdalej [mm]'), width: 100, align: 'right', value: (r) => (r.n > 1 ? mm(Math.max(...r.dl)) : '') },
    { key: 'st', label: T('Uwagi'), width: 190, value: (r) => [r.poza.length ? T('poza tolerancją: {0}', r.poza.length) : '', r.kody.length > 1 ? T('różne kody: {0}', r.kody.join(', ')) : ''].filter(Boolean).join('; '), tone: (r) => (r.poza.length ? 'error' : 'muted') },
  ]
  type Pair = Compared['pary'][number]
  const pairColumns: Column<Pair>[] = [
    { key: 'a', label: T('Dane'), width: 84, value: (r) => r.a },
    { key: 'b', label: T('Kontrola'), width: 84, value: (r) => r.b },
    { key: 'dx', label: 'ΔX [mm]', width: 88, align: 'right', value: (r) => mm(r.dx) },
    { key: 'dy', label: 'ΔY [mm]', width: 88, align: 'right', value: (r) => mm(r.dy) },
    { key: 'dl', label: 'ΔL [mm]', width: 88, align: 'right', value: (r) => mm(r.dl) },
    { key: 'dh', label: 'ΔH [mm]', width: 88, align: 'right', value: (r) => opt(r.dh, mm) },
    { key: 'st', label: T('Uwagi'), width: 190, value: (r) => [far(r.dl, r.dh) ? T('poza tolerancją') : '', r.kod_a && r.kod_b && r.kod_a !== r.kod_b ? T('kod {0} → {1}', r.kod_a, r.kod_b) : ''].filter(Boolean).join('; '), tone: (r) => (far(r.dl, r.dh) ? 'error' : 'muted') },
  ]
  const o = $derived(result.diff?.ocena)
  const summary = $derived<[string, string][]>(
    o && o.n
      ? [
          [T('Pary'), String(o.n)],
          [T('Średnia różnica ΔX, ΔY, ΔH [mm]'), [o.dx, o.dy, o.dh].map((v) => opt(v, mm) || '—').join(', ')],
          [T('Błąd średni różnicy położenia [mm]'), opt(o.ml, mm)],
          [T('Błąd średni różnicy wysokości [mm]'), opt(o.mh, mm) || '—'],
          [T('Błąd położenia punktu przy równej dokładności obu pomiarów [mm]'), opt(o.mp, mm)],
          [T('Największa różnica'), o.najwieksza ? T('{0} mm (punkt {1})', mm(o.najwieksza.dl), result.diff!.pary[o.najwieksza.para].a) : ''],
        ]
      : [],
  )
  const count = $derived(result.means?.length ?? result.diff?.pary.length ?? 0)
  const freshMeans = $derived((result.means ?? []).filter((m) => !findPoint(m.id)))

  const limits = $derived<[string, string][]>([
    [T('Tolerancja położenia'), tol === null ? T('bez sprawdzania') : `${mm(tol)} mm`],
    [T('Tolerancja wysokości'), tolH === null ? T('bez sprawdzania') : `${mm(tolH)} mm`],
  ])
  function save() {
    if (result.means) {
      addReport({
        title: `${title} (${crsLabel})`,
        params: limits,
        table: reportTable(meanColumns.map((c) => c.label), result.means.map((m) => meanColumns.map((c) => c.value(m)))),
      })
    } else if (result.diff) {
      const d = result.diff
      addReport({
        title: `${title} (${crsLabel})`,
        params: [
          [T('Dane'), data.with === 'project' ? T('punkty projektu') : T('druga lista')],
          [T('Pary punktów'), data.by === 'id' ? T('według numeru') : T('najbliższe w promieniu {0} m', data.radius)],
          ...limits,
          ...summary,
          ...(d.tylko_b.length ? [[T('Punkty kontrolne bez pary'), d.tylko_b.slice(0, 50).join(', ')] as [string, string]] : []),
        ],
        table: reportTable(pairColumns.map((c) => c.label), d.pary.map((p) => pairColumns.map((c) => c.value(p))), 2),
      })
    }
  }
</script>

{#snippet list(which: 'rows' | 'other')}
  <div class="actions start">
    <button onclick={() => load(which)}><Icon name="upload" size={16} /> {T('Wczytaj z pliku')}</button>
    {#if which === 'rows' && data.mode === 'average'}<button disabled={!selection.size} onclick={fromSelection}>{T('Zaznaczone punkty')}</button>{/if}
    <button disabled={data[which].length < 2} onclick={() => (data[which] = [empty()])}>{T('Wyczyść')}</button>
  </div>
  <DataTable
    columns={which === 'rows' ? mainColumns : otherColumns}
    rows={data[which].map((src, i) => ({ src, i }))}
    rowKey={(_, i) => `${which}${i}`}
    editing
    live
    canDelete={(r) => !isBlank(r.src)}
    ondelete={(_, i) => {
      data[which].splice(i, 1)
      keepTrailing(data[which], empty)
    }}
    maxHeight="min(30vh, 260px)"
  />
{/snippet}

<div class="calc">
  <div class="fields">
    <label class="field">
      {T('Obliczenie')}
      <select bind:value={data.mode}>
        <option value="average">{T('średnia z powtórzonych pomiarów')}</option>
        <option value="compare">{T('porównanie dwóch zbiorów')}</option>
      </select>
    </label>
    <label class="field">{T('Tolerancja położenia [m]')}<input inputmode="decimal" placeholder={T('bez sprawdzania')} bind:value={data.tol} /></label>
    <label class="field">{T('Tolerancja wysokości [m]')}<input inputmode="decimal" placeholder={T('bez sprawdzania')} bind:value={data.tolH} /></label>
    {#if data.mode === 'compare'}
      <label class="field">
        {T('Porównaj z')}
        <select bind:value={data.with}>
          <option value="project">{T('punktami projektu')}</option>
          <option value="list">{T('drugą listą')}</option>
        </select>
      </label>
      <label class="field">
        {T('Pary punktów')}
        <select bind:value={data.by}>
          <option value="id">{T('ten sam numer')}</option>
          <option value="place">{T('najbliższe położenie')}</option>
        </select>
      </label>
      {#if data.by === 'place'}<label class="field">{T('Promień [m]')}<input inputmode="decimal" bind:value={data.radius} /></label>{/if}
    {/if}
  </div>
  <p class="hint">
    {data.mode === 'average'
      ? T('Pomiary tego samego punktu mają ten sam numer. Tolerancja to dopuszczalna odległość pomiaru od średniej.')
      : T('Lista to pomiar kontrolny. Różnice: kontrola minus dane.')}
  </p>
  {#if data.mode === 'compare' && data.with === 'list'}
    <h4>{T('Dane')}</h4>
    {@render list('other')}
    <h4>{T('Kontrola')}</h4>
  {/if}
  {@render list('rows')}

  {#if result.error}<p class="error" role="alert">{result.error}</p>{/if}
  {#if result.means?.length}
    <h4>{T('Średnie')}</h4>
    <DataTable columns={meanColumns} rows={result.means} rowKey={(r) => r.id} maxHeight="min(40vh, 360px)" />
  {:else if result.diff}
    <h4>{T('Różnice')}</h4>
    <DataTable columns={pairColumns} rows={result.diff.pary} rowKey={(r) => `${r.ia}`} maxHeight="min(40vh, 360px)" empty={T('Żaden punkt nie ma pary.')} />
    {#if summary.length}<dl class="sum">{#each summary as [k, v] (k)}<dt>{k}</dt><dd>{v}</dd>{/each}</dl>{/if}
    {#if bad}<p class="error">{T('Poza tolerancją: {0} z {1}.', bad, result.diff.pary.length)}</p>{/if}
    {#if result.diff.tylko_b.length}<p class="hint">{T('Punkty kontrolne bez pary: {0}', result.diff.tylko_b.slice(0, 30).join(', '))}</p>{/if}
  {/if}

  <div class="actions">
    {#if result.means}<button disabled={!freshMeans.length} onclick={() => addNewPoints(freshMeans.map((m) => ({ id: m.id, x: m.x, y: m.y, h: m.h, code: m.kody[0] ?? '' })))}><Icon name="pointAdd" /> {T('Dodaj do projektu')}</button>{/if}
    <button class="primary" disabled={!count} onclick={save}><Icon name="save" /> {T('Zapisz w raporcie')}</button>
  </div>
</div>

<style>
  h4 {
    margin: 6px 0 0;
    font-size: 0.88rem;
  }
  .sum {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 3px 14px;
    margin: 0;
    font-size: 0.84rem;
  }
  dt {
    color: var(--ink-soft);
  }
  dd {
    margin: 0;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
</style>
