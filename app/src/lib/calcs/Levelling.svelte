<script lang="ts">
  import { T } from '../i18n'
  import DataTable from '../DataTable.svelte'
  import Icon from '../Icon.svelte'
  import type { LevellingData } from '../calcs'
  import { adjustLevelling, fmt, type LevellingResult } from '../core'
  import type { Sketch } from '../mapapi'
  import { addPoints, addReport, findPoint, notify } from '../project.svelte'
  import type { Column } from '../table'
  import { m0Text, mark, mm, NOTES, verdict } from './net'
  import { isBlank, keepTrailing, moveRow, num, reportTable } from './util'

  interface Props {
    data: LevellingData
    epsg: number
    title: string
    crsLabel: string
    onsketch: (s: Sketch) => void
  }
  let { data, title, crsLabel, onsketch }: Props = $props()

  type Src = LevellingData['rows'][number]
  const empty = (): Src => ({ from: '', to: '', dh: '', km: '' })
  const blank = (r: Src) => isBlank({ ...r, skip: '' })
  /** Wysokości z niwelacji zawsze z dokładnością 0,1 mm. */
  const fh = (v: number) => fmt(v, 4)

  interface Row {
    src: Src
    dh: number | null
    km: number | null
    status: string
    tone?: 'error' | 'muted'
  }
  const rows = $derived(
    data.rows.map((src): Row => {
      if (blank(src)) return { src, dh: null, km: null, status: '' }
      const [dh, km] = [num(src.dh), src.km.trim() ? num(src.km) : 1]
      if ((src.dh.trim() && dh === null) || km === null) return { src, dh, km, status: T('błędna liczba'), tone: 'error' }
      if (!src.from.trim() || !src.to.trim() || dh === null) return { src, dh, km, status: T('niepełny'), tone: 'muted' }
      return { src, dh, km, status: '' }
    }),
  )
  const used = $derived(rows.filter((r) => !blank(r.src) && !r.status && r.src.skip !== '1'))
  const ids = $derived([...new Set(used.flatMap((r) => [r.src.from.trim(), r.src.to.trim()]))])
  const isFixed = (id: string) => (findPoint(id)?.h ?? null) !== null && !data.loose.includes(id)

  const outcome = $derived.by((): { ok: LevellingResult } | { error: string } | null => {
    if (used.length === 0) return null
    const mm_km = num(data.sigma)
    if (mm_km === null) return { error: T('Podaj błędy średnie obserwacji.') }
    try {
      return {
        ok: adjustLevelling({
          repery: ids.map((id) => ({ id, h: findPoint(id)?.h ?? null, staly: isFixed(id) })),
          odcinki: used.map((r) => ({ od: r.src.from.trim(), do: r.src.to.trim(), dh: r.dh!, km: r.km! })),
          mm_km,
        }),
      }
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
  })
  const res = $derived(outcome && 'ok' in outcome ? outcome.ok : null)
  const suspect = $derived(res && res.ocena.podejrzana !== null ? res.obserwacje[res.ocena.podejrzana] : undefined)
  const items = $derived(
    rows.map((r) => {
      const k = used.findIndex((u) => u.src === r.src)
      const check = k < 0 ? undefined : res?.obserwacje[k]
      const off = r.src.skip === '1' && !r.status ? { status: T('wyłączony'), tone: 'muted' as const } : null
      return { ...r, check, ...(r.status ? {} : (off ?? mark([check], suspect))) }
    }),
  )
  type Item = (typeof items)[number]

  const points = $derived(
    ids.map((id) => {
      const p = findPoint(id)
      const r = res?.punkty.find((q) => q.id === id)
      const fixed = isFixed(id)
      const change = r && p && !fixed && (p.h === null || Math.abs(p.h - r.h) >= 0.00005)
      const status = fixed ? T('stały') : !p ? T('brak w projekcie') : p.h === null ? T('bez wysokości') : change ? T('zmiana o {0} mm', mm(r.h - p.h)) : T('wyznaczany')
      return { id, p, r, fixed, change, status }
    }),
  )
  type PointRow = (typeof points)[number]
  const changed = $derived(points.filter((q) => q.change))

  $effect(() =>
    onsketch({
      paths: used.flatMap((r) => {
        const [a, b] = [findPoint(r.src.from), findPoint(r.src.to)]
        return a && b ? [[a, b]] : []
      }),
    }),
  )

  const edit = (key: 'from' | 'to' | 'dh' | 'km') => (it: Item, v: string) => {
    it.src[key] = v
    keepTrailing(data.rows, empty)
  }
  const columns: Column<Item>[] = [
    {
      key: 'use',
      label: T('Użyj'),
      width: 50,
      edit: 'check',
      value: (i) => (i.src.skip === '1' ? '' : '1'),
      set: (i, v) => {
        if (v) delete i.src.skip
        else i.src.skip = '1'
      },
      hidden: (i) => blank(i.src),
    },
    { key: 'from', label: T('Od'), width: 90, edit: 'point', value: (i) => i.src.from, set: edit('from') },
    { key: 'to', label: T('Do'), width: 90, edit: 'point', value: (i) => i.src.to, set: edit('to') },
    { key: 'dh', label: 'Δh [m]', width: 100, align: 'right', edit: 'number', value: (i) => i.src.dh, set: edit('dh') },
    { key: 'km', label: T('Długość [km]'), width: 96, align: 'right', edit: 'number', value: (i) => i.src.km, set: edit('km'), placeholder: (i) => (blank(i.src) ? '' : '1') },
    { key: 'v', label: 'v [mm]', width: 74, align: 'right', value: (i) => (i.check ? fmt(i.check.v, 1) : ''), tone: (i) => (i.check && i.check === suspect ? 'error' : undefined) },
    { key: 'w', label: 'v / σᵥ', width: 64, align: 'right', value: (i) => (i.check?.w == null ? '' : fmt(i.check.w, 1)) },
    { key: 'status', label: T('Stan'), width: 110, value: (i) => i.status, tone: (i) => i.tone },
  ]
  const pointColumns: Column<PointRow>[] = [
    { key: 'id', label: T('Nr'), width: 90, value: (q) => q.id },
    {
      key: 'fixed',
      label: T('Stały'),
      width: 56,
      edit: 'check',
      value: (q) => (q.fixed ? '1' : ''),
      set: (q, v) => (data.loose = v ? data.loose.filter((id) => id !== q.id) : [...data.loose, q.id]),
      hidden: (q) => (q.p?.h ?? null) === null,
    },
    { key: 'h', label: 'H [m]', width: 100, align: 'right', value: (q) => (q.r ? fh(q.r.h) : '') },
    { key: 'mh', label: 'mH [mm]', width: 80, align: 'right', value: (q) => (q.r && !q.fixed ? mm(q.r.mh) : '') },
    { key: 'status', label: T('Stan'), width: 150, value: (q) => q.status, tone: (q) => (q.fixed || !q.p ? 'muted' : undefined) },
  ]

  let paste = $state('')
  function appendRows() {
    const add = paste
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => l.split(/[\t; ]+/))
      .map(([from = '', to = '', dh = '', km = '']) => ({ from, to, dh, km }))
    data.rows = [...data.rows.filter((r) => !blank(r)), ...add]
    keepTrailing(data.rows, empty)
    paste = ''
  }

  function update() {
    const list = changed.map((q) => ({ ...q.p!, h: Math.round(q.r!.h * 1e4) / 1e4 }))
    // Punkty z wysokością z tego wyrównania nadal są wyznaczane, a nie stałe.
    data.loose = [...new Set([...data.loose, ...list.map((p) => p.id)])]
    addPoints(list)
    notify(T('Wpisano wysokości {0} pkt.', list.length))
  }

  const suspectText = () => {
    const r = used[suspect!.wiersz].src
    return T('Odcinek {0}–{1} do sprawdzenia: poprawka {2} mm to {3} jej błędu średniego.', r.from.trim(), r.to.trim(), fmt(suspect!.v, 1), fmt(suspect!.w!, 1))
  }
  function save() {
    const r = res!
    addReport({
      title: `${title} (${crsLabel})`,
      params: [
        [T('Błąd średni na kilometr'), `${data.sigma.trim()} mm`],
        [T('Punkty stałe'), points.filter((q) => q.fixed).map((q) => `${q.id} (${fh(q.r!.h)})`).join(', ') || T('brak (sieć swobodna)')],
      ],
      table: reportTable(
        [T('Od'), T('Do'), 'Δh [m]', T('Długość [km]'), 'v [mm]', 'v / σᵥ', T('Uwagi')],
        items
          .filter((i) => i.dh !== null && i.km !== null)
          .map((i) => [i.src.from.trim(), i.src.to.trim(), fh(i.dh!), fmt(i.km!, 3), i.check ? fmt(i.check.v, 1) : '', i.check?.w == null ? '' : fmt(i.check.w, 1), i.status]),
        2,
      ),
      results: [
        [T('Obserwacje nadliczbowe'), String(r.ocena.nadliczbowe)],
        ['m₀', `${m0Text(r.ocena)}, ${verdict(r.ocena).text}`],
        ...r.punkty.filter((p) => !p.staly).map((p): [string, string] => [T('Punkt {0}', p.id), `H ${fh(p.h)} m, mH ${mm(p.mh)} mm`]),
      ],
      notes: [NOTES.method(), ...(r.ocena.m0 === null ? [NOTES.noCheck()] : []), ...(suspect ? [suspectText()] : [])],
    })
  }
</script>

<div class="calc">
  <div class="fields">
    <label class="field">{T('Błąd średni na kilometr [mm]')}<input inputmode="decimal" bind:value={data.sigma} /></label>
  </div>

  <h3>{T('Odcinki')}</h3>
  <p class="hint">
    {T('Różnica wysokości od punktu „Od” do „Do”. Waga maleje z długością odcinka; pusta długość to 1 km. Pomiar w obie strony wpisz w dwóch wierszach.')}
  </p>
  <DataTable
    {columns}
    rows={items}
    rowKey={(_, i) => String(i)}
    editing
    live
    canDelete={(i) => !blank(i.src)}
    canMove={(i) => !blank(i.src)}
    onmove={(from, to) => moveRow(data.rows, from, to, empty)}
    ondelete={(_, i) => {
      data.rows.splice(i, 1)
      keepTrailing(data.rows, empty)
    }}
    maxHeight="min(40vh, 360px)"
  />
  <details>
    <summary>{T('Wklej odcinki')}</summary>
    <textarea rows="4" placeholder={T('Od do Δh km')} bind:value={paste}></textarea>
    <button disabled={!paste.trim()} onclick={appendRows}>{T('Dodaj wiersze')}</button>
  </details>

  {#if outcome && 'error' in outcome}
    <p class="error" role="alert">{outcome.error}</p>
  {:else if res}
    {#if suspect}
      <p class="error" role="status">{suspectText()} {T('Popraw ją albo odznacz „Użyj”. Wyłączaj po jednej obserwacji.')}</p>
    {/if}
    <dl class="card result">
      <dt>{T('Obserwacje nadliczbowe')}</dt><dd>{res.ocena.nadliczbowe}</dd>
      <dt>m₀</dt><dd>{m0Text(res.ocena)}</dd>
      <dt>{T('Ocena')}</dt><dd class:muted={!verdict(res.ocena).bad}>{verdict(res.ocena).text}</dd>
    </dl>
    {#if res.ocena.swobodna}
      <p class="hint">{T('Sieć bez reperu stałego: średnia wysokość punktów z projektu zostaje bez zmian, a gdy żaden jej nie ma, pierwszy punkt dostaje 0.')}</p>
    {/if}
  {:else}
    <p class="hint">{T('Podaj odcinki. Punkty z wysokością w projekcie są reperami stałymi.')}</p>
  {/if}

  {#if points.length}
    <h3>{T('Punkty sieci')}</h3>
    <DataTable columns={pointColumns} rows={points} rowKey={(q) => q.id} editing live maxHeight="min(35vh, 300px)" />
  {/if}

  <div class="actions">
    <button disabled={changed.length === 0} onclick={update}>{T('Wpisz wysokości do projektu ({0})', changed.length)}</button>
    <button class="primary" disabled={!res} onclick={save}><Icon name="save" /> {T('Zapisz w raporcie')}</button>
  </div>
</div>

<style>
  h3 {
    margin: 4px 0 0;
    font-size: 0.85rem;
  }
  details textarea {
    width: 100%;
    box-sizing: border-box;
    font-family: ui-monospace, monospace;
    margin: 4px 0;
  }
</style>
