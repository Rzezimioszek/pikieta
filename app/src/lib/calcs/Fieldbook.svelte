<script lang="ts">
  import { T } from '../i18n'
  import DataTable from '../DataTable.svelte'
  import Icon from '../Icon.svelte'
  import type { FieldbookData, NetworkData, TachyData } from '../calcs'
  import { fmt, type Pt } from '../core'
  import { loadGeo } from '../crs'
  import { readBook, reduceBook, type Aim, type BookFile, type Reading, type StationResult } from '../fieldcalc'
  import { openText } from '../files.svelte'
  import type { Sketch } from '../mapapi'
  import { addNewPoints, addReport, findPoint, notify, startCalcWith } from '../project.svelte'
  import type { Column } from '../table'
  import { fa, fl, isBlank, keepTrailing, moveRow, num, reportTable } from './util'

  interface Props {
    data: FieldbookData
    epsg: number
    title: string
    crsLabel: string
    onsketch: (s: Sketch) => void
  }
  let { data, title, crsLabel, onsketch }: Props = $props()

  let ready = $state(false)
  const geo = loadGeo().then(() => void (ready = true))

  type Row = FieldbookData['rows'][number]
  const empty = (): Row => ({ st: '', set: '', hi: '', to: '', hc: '', hz: '', v: '', s: '', code: '' })
  const NUMBERS = ['hi', 'hc', 'hz', 'v', 's'] as const
  const bad = $derived(data.rows.map((r) => NUMBERS.find((k) => r[k].trim() && num(r[k]) === null)))

  const result = $derived.by((): { stations?: StationResult[]; error?: string } => {
    const rows = data.rows.filter((r) => !isBlank(r))
    if (!ready || !rows.length || bad.some(Boolean)) return {}
    try {
      const list = rows.map((r): Reading => ({ st: r.st, seria: r.set, cel: r.to, hi: num(r.hi), hc: num(r.hc), hz: num(r.hz), v: num(r.v), s: num(r.s), kod: r.code }))
      return { stations: reduceBook(list) }
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
  })
  interface Item extends Aim {
    st: StationResult
  }
  const items = $derived((result.stations ?? []).flatMap((st) => st.cele.map((c): Item => ({ ...c, st }))))
  const lost = $derived((result.stations ?? []).filter((s) => s.bez_orientacji))

  $effect(() => onsketch({ paths: items.flatMap((i) => { const [a, b] = [findPoint(i.st.st), findPoint(i.cel)]; return a && b ? [[a, b]] : [] }) }))

  const edit = (key: keyof Row) => (it: { src: Row }, v: string) => {
    it.src[key] = v
    keepTrailing(data.rows, empty)
  }
  const field = (key: keyof Row, label: string, width: number, kind: 'text' | 'number' | 'point' = 'number'): Column<{ src: Row; i: number }> => ({
    key,
    label,
    width,
    edit: kind,
    align: kind === 'number' ? 'right' : undefined,
    value: (r) => r.src[key],
    set: edit(key),
  })
  const columns: Column<{ src: Row; i: number }>[] = [
    field('st', T('Stanowisko'), 92, 'point'),
    field('set', T('Seria'), 56, 'text'),
    field('hi', T('Instr. [m]'), 78),
    field('to', T('Cel'), 84, 'point'),
    field('hc', T('H celu [m]'), 80),
    field('hz', T('Kierunek [g]'), 100),
    field('v', T('Zenit [g]'), 92),
    field('s', T('Odl. skośna [m]'), 108),
    field('code', T('Kod'), 72, 'text'),
    { key: 'st2', label: T('Uwagi'), width: 110, value: (r) => (bad[r.i] ? T('błędna liczba') : ''), tone: () => 'error' },
  ]

  const opt = (v: number | null | undefined, f: (n: number) => string) => (v === null || v === undefined ? '' : f(v))
  const f1 = (v: number) => fmt(v, 1)
  const out: Column<Item>[] = [
    { key: 'st', label: T('Stanowisko'), width: 92, value: (i) => i.st.st },
    { key: 'cel', label: T('Cel'), width: 84, value: (i) => i.cel },
    { key: 'pol', label: T('Położenia'), width: 78, value: (i) => i.polozenia, tone: (i) => (i.polozenia === 'I+II' ? undefined : 'muted') },
    { key: 'n', label: T('Serie'), width: 54, align: 'right', value: (i) => String(i.n) },
    { key: 'hz', label: T('Kierunek [g]'), width: 100, align: 'right', value: (i) => opt(i.hz, fa) },
    { key: 'z', label: T('Zenit [g]'), width: 92, align: 'right', value: (i) => opt(i.z, fa) },
    { key: 's', label: T('Odl. skośna [m]'), width: 108, align: 'right', value: (i) => opt(i.s, fl) },
    { key: 'd', label: T('Odl. pozioma [m]'), width: 112, align: 'right', value: (i) => opt(i.d, fl) },
    { key: 'dh', label: 'Δh [m]', width: 84, align: 'right', value: (i) => opt(i.dh, fl) },
    { key: 'c2', label: '2c [cc]', width: 72, align: 'right', value: (i) => opt(i.c2, f1) },
    { key: 'i', label: 'i [cc]', width: 72, align: 'right', value: (i) => opt(i.i, f1) },
    { key: 'dhz', label: T('Rozrzut [cc]'), width: 88, align: 'right', value: (i) => opt(i.dhz, f1) },
    { key: 'ds', label: T('Rozrzut [mm]'), width: 92, align: 'right', value: (i) => opt(i.ds, f1) },
  ]

  // --- Plik ---

  let file = $state.raw<BookFile | null>(null)
  const FILE = { name: T('Dziennik pomiarów (GSI, SDR, tabela)'), extensions: ['gsi', 'gs8', 'g16', 'sdr', 'txt', 'csv', 'xlsx', 'ods'], mime: 'text/plain' }
  const s = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(Math.round(v * 1e6) / 1e6))
  async function load() {
    const f = await openText(FILE)
    if (!f) return
    try {
      await geo
      const b = readBook(f.text)
      data.rows = [...data.rows.filter((r) => !isBlank(r)), ...b.odczyty.map((o) => ({ st: o.st ?? '', set: o.seria ?? '', hi: s(o.hi), to: o.cel ?? '', hc: s(o.hc), hz: s(o.hz), v: s(o.v), s: s(o.s), code: o.kod ?? '' })), empty()]
      file = b
      notify(T('{0}: {1}, odczyty: {2}', f.name, b.format === 'tabela' ? T('tabela') : b.format, b.odczyty.length) + (b.pominiete ? T(', pominięte wiersze: {0}', b.pominiete) : '') + '.', b.pominiete ? 'error' : 'info')
    } catch (e) {
      notify(`${f.name}: ${e instanceof Error ? e.message : String(e)}`, 'error')
    }
  }
  const points = $derived<Pt[]>((file?.punkty ?? []).map((p) => ({ id: p.id, x: p.x, y: p.y, h: p.h, code: p.kod })))

  // --- Dalej ---

  /** Tachimetria z jednego stanowiska: cele znane z projektu są nawiązaniami, pozostałe pikietami. */
  function toTachy(st: StationResult) {
    const known = st.cele.filter((c) => c.hz !== null && findPoint(c.cel))
    const rest = st.cele.filter((c) => c.hz !== null && !findPoint(c.cel))
    const d: Partial<TachyData> = {
      station: st.st,
      instrument: s(st.hi),
      refs: [...known.map((c) => ({ id: c.cel, hz: fmt(c.hz!, 5) })), { id: '', hz: '' }],
      rows: [...rest.map((c) => ({ id: c.cel, code: c.kod, hz: fmt(c.hz!, 5), v: opt(c.z, (v) => fmt(v, 5)), s: opt(c.s, (v) => fmt(v, 4)), target: s(c.hc) })), { id: '', code: '', hz: '', v: '', s: '', target: '' }],
    }
    startCalcWith('tachy', d)
    if (!known.length) notify(T('Żadnego celu nie ma w projekcie: dopisz nawiązania.'), 'error')
  }
  function toNetwork() {
    const rows = (result.stations ?? []).flatMap((st) => st.cele.filter((c) => c.hz !== null || c.d !== null).map((c) => ({ st: st.st, set: '', to: c.cel, hz: opt(c.hz, (v) => fmt(v, 5)), dist: opt(c.d, (v) => fmt(v, 4)) })))
    startCalcWith('network', { rows: [...rows, { st: '', set: '', to: '', hz: '', dist: '' }] } satisfies Partial<NetworkData>)
  }
  let chosen = $state('')
  const station = $derived((result.stations ?? []).find((x) => x.st === chosen) ?? result.stations?.[0])

  function save() {
    addReport({
      title: `${title} (${crsLabel})`,
      params: (result.stations ?? []).map((st) => [T('Stanowisko {0}', st.st), [T('serie: {0}', st.serie), st.hi === null ? '' : T('instrument {0} m', fl(st.hi)), st.m_kier === null ? '' : T('błąd średni kierunku z jednej serii {0} cc', f1(st.m_kier))].filter(Boolean).join(', ')]),
      table: reportTable(out.map((c) => c.label), items.map((i) => out.map((c) => c.value(i))), 3),
    })
  }
</script>

<div class="calc">
  <p class="hint">
    {T('Kąt zenitalny do 200 g to pierwsze położenie lunety, powyżej drugie. Puste stanowisko, seria i wysokości: jak w wierszu wyżej. Serie mogą mieć przestawione koło.')}
  </p>
  <div class="actions start">
    <button onclick={load}><Icon name="upload" size={16} /> {T('Wczytaj plik z instrumentu')}</button>
    {#if points.length}<button onclick={() => (addNewPoints(points), (file = null))}><Icon name="pointAdd" size={16} /> {T('Dodaj punkty z pliku ({0})', points.length)}</button>{/if}
    <button disabled={data.rows.length < 2} onclick={() => ((data.rows = [empty()]), (file = null))}>{T('Wyczyść')}</button>
  </div>
  <DataTable
    {columns}
    rows={data.rows.map((src, i) => ({ src, i }))}
    rowKey={(_, i) => String(i)}
    editing
    live
    canDelete={(r) => !isBlank(r.src)}
    canMove={(r) => !isBlank(r.src)}
    onmove={(from, to) => moveRow(data.rows, from, to, empty)}
    ondelete={(_, i) => {
      data.rows.splice(i, 1)
      keepTrailing(data.rows, empty)
    }}
    maxHeight="min(35vh, 320px)"
  />
  {#if result.error}<p class="error" role="alert">{result.error}</p>{/if}
  {#if lost.length}<p class="error">{T('Stanowisko {0}: seria bez wspólnego celu z pozostałymi nie ma średnich kierunków.', lost.map((x) => x.st).join(', '))}</p>{/if}

  <h4>{T('Średnie')}</h4>
  <DataTable columns={out} rows={items} rowKey={(_, i) => `o${i}`} maxHeight="min(40vh, 380px)" />
  {#each (result.stations ?? []).filter((x) => x.m_kier !== null) as st (st.st)}
    <p class="hint">{T('Stanowisko {0}: błąd średni kierunku z jednej serii {1} cc.', st.st, f1(st.m_kier!))}</p>
  {/each}

  <div class="actions">
    {#if (result.stations?.length ?? 0) > 1}
      <select aria-label={T('Stanowisko do tachimetrii')} value={station?.st} onchange={(e) => (chosen = e.currentTarget.value)}>
        {#each result.stations ?? [] as st (st.st)}<option value={st.st}>{st.st}</option>{/each}
      </select>
    {/if}
    <button disabled={!station} onclick={() => station && toTachy(station)}><Icon name="tachy" /> {T('Do tachimetrii')}</button>
    <button disabled={!items.length} onclick={toNetwork}><Icon name="network" /> {T('Do wyrównania sieci')}</button>
    <button class="primary" disabled={!items.length} onclick={save}><Icon name="save" /> {T('Zapisz w raporcie')}</button>
  </div>
</div>

<style>
  h4 {
    margin: 6px 0 0;
    font-size: 0.88rem;
  }
</style>
