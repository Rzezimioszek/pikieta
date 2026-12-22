<script lang="ts">
  import { T } from '../i18n'
  import DataTable from '../DataTable.svelte'
  import Icon from '../Icon.svelte'
  import type { TransformData } from '../calcs'
  import { fmt, planeTransform, type XY } from '../core'
  import type { Sketch } from '../mapapi'
  import { addNewPoints, addReport, findPoint, project, selection } from '../project.svelte'
  import type { Column } from '../table'
  import { coords, fa, fc, fl, isBlank, keepTrailing, moveRow, num, pointState, reportTable } from './util'

  interface Props {
    data: TransformData
    epsg: number
    title: string
    crsLabel: string
    onsketch: (s: Sketch) => void
  }
  let { data, title, crsLabel, onsketch }: Props = $props()

  type Ctrl = TransformData['control'][number]
  type Row = TransformData['rows'][number]
  const emptyCtrl = (): Ctrl => ({ id: '', xs: '', ys: '', xt: '', yt: '' })
  const emptyRow = (): Row => ({ id: '', x: '', y: '' })
  const METHODS = { helmert: T('Helmerta (przez podobieństwo)'), affine: T('Afiniczna') } as const

  /** Współrzędne z pól albo, gdy puste, z punktu projektu o tym numerze. */
  function pick(id: string, x: string, y: string): { p: XY | null; fromProject: boolean; error?: string } {
    if (!x.trim() && !y.trim()) {
      const p = findPoint(id)
      return p ? { p, fromProject: true } : { p: null, fromProject: false, error: id.trim() ? T('brak w projekcie') : T('brak współrzędnych') }
    }
    const [px, py] = [num(x), num(y)]
    return px === null || py === null ? { p: null, fromProject: false, error: T('błędne współrzędne') } : { p: { x: px, y: py }, fromProject: false }
  }

  const ctrl = $derived(
    data.control.map((src) => {
      if (isBlank(src)) return { src, status: '' }
      const from = pick(src.id, src.xs, src.ys)
      const to = pick(src.id, src.xt, src.yt)
      if (from.fromProject && to.fromProject) return { src, status: T('podaj jeden z układów'), tone: 'error' as const }
      const error = from.error ?? to.error
      if (error || !from.p || !to.p) return { src, status: error ?? T('niepełny'), tone: 'error' as const }
      return { src, from: from.p, to: to.p, fromProject: from.fromProject, toProject: to.fromProject, status: '' }
    }),
  )
  type Valid = { src: Ctrl; from: XY; to: XY; status: string }
  const valid = $derived(ctrl.filter((c) => c.from && c.to) as Valid[])
  const used = $derived(valid.filter((c) => c.src.skip !== '1'))
  const skipped = $derived(valid.filter((c) => c.src.skip === '1'))

  const rows = $derived(
    data.rows.map((src) => {
      if (isBlank(src)) return { src, status: '' }
      const s = pick(src.id, src.x, src.y)
      return s.p ? { src, p: s.p, fromProject: s.fromProject, status: '' } : { src, status: s.error!, tone: 'error' as const }
    }),
  )
  const toMove = $derived(rows.filter((r) => r.p) as { src: Row; p: XY }[])
  const hausbrandt = $derived(data.hausbrandt === 'yes')

  const outcome = $derived.by(() => {
    if (used.length < (data.method === 'helmert' ? 2 : 3)) return null
    try {
      return {
        ok: planeTransform(
          data.method,
          used.map((c) => c.from),
          used.map((c) => c.to),
          toMove.map((r) => r.p),
          hausbrandt,
        ),
      }
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
  })
  const res = $derived(outcome && 'ok' in outcome ? outcome.ok : null)
  /** Odchyłka liniowa na punkcie dostosowania, w kolejności `used`. */
  const vLen = $derived(res ? res.residuals.map((v) => Math.hypot(v.x, v.y)) : [])
  type Check = { misfit: number; limit: number; suspect: boolean } | null
  /** Kontrola punktu wyłączonego: ta sama statystyka co dla użytych, czyli z dopasowania bez niego,
   *  a to jest właśnie dopasowanie z użytych punktów. */
  const skippedChecks = $derived(
    res
      ? skipped.map((c): Check => {
          try {
            const r = planeTransform(data.method, [...used.map((u) => u.from), c.from], [...used.map((u) => u.to), c.to], [], false)
            return r.checks.at(-1) ?? null
          } catch {
            return null
          }
        })
      : [],
  )
  const MIN_CHECK = $derived(data.method === 'helmert' ? 4 : 5)
  const noCheckText = $derived(
    T('Punktów nie da się sprawdzić: potrzeba co najmniej {0} punktów dostosowania ({1}).', MIN_CHECK, data.method === 'helmert' ? 'Helmert' : 'afiniczna'),
  )
  const CHECK_NOTE =
    T('Kontrola punktu: transformacja z pozostałych punktów przenosi go do układu wtórnego; odległość od jego współrzędnych wtórnych jest porównana z odchyłką dopuszczalną (test F na poziomie 1%, z błędu średniego bez tego punktu i jego położenia względem pozostałych).')

  const ctrlItems = $derived.by(() => {
    let k = 0
    let s = 0
    return ctrl.map((c) => {
      if (!('from' in c) || !c.from) return { ...c, v: undefined, vl: undefined, check: undefined as Check | undefined, off: false }
      const off = c.src.skip === '1'
      const i = off ? -1 : k++
      const check: Check | undefined = res ? (off ? skippedChecks[s++] : res.checks[i]) : undefined
      const v = off ? undefined : res?.residuals[i]
      const vl = off ? undefined : vLen[i]
      const status = check?.suspect ? (off ? T('wyłączony · odstaje') : T('sprawdź')) : off ? T('wyłączony') : res && check === null ? T('brak kontroli') : ''
      const tone = check?.suspect && !off ? ('error' as const) : off || check === null ? ('muted' as const) : undefined
      return { ...c, v, vl, check, off, status, tone }
    })
  })
  const suspects = $derived(ctrlItems.filter((c) => c.check?.suspect && !c.off))

  const items = $derived.by(() => {
    let k = 0
    return rows.map((r) => {
      if (!r.p) return { ...r, q: undefined, newId: '' }
      const q = res?.points[k++]
      const newId = data.prefix + r.src.id.trim()
      const st = q && r.src.id.trim() ? pointState(newId, q) : null
      return { ...r, q, newId, status: st?.status ?? (r.src.id.trim() ? '' : T('brak numeru')), tone: st?.tone ?? (r.src.id.trim() ? undefined : ('error' as const)) }
    })
  })
  const fresh = $derived(items.filter((i) => i.q && i.tone === 'ok'))

  $effect(() => {
    onsketch({
      paths: [],
      results: items.filter((i) => i.q).map((i) => ({ ...i.q!, label: i.newId })),
    })
  })

  const editCtrl = (key: keyof Ctrl) => (it: (typeof ctrlItems)[number], v: string) => {
    it.src[key] = v
    keepTrailing(data.control, emptyCtrl)
  }
  const editRow = (key: keyof Row) => (it: (typeof items)[number], v: string) => {
    it.src[key] = v
    keepTrailing(data.rows, emptyRow)
  }
  /** Podpowiedź współrzędnej z projektu, gdy pole puste. */
  const hint = (id: string, axis: 'x' | 'y') => {
    const p = findPoint(id)
    return p ? fc(p[axis]) : ''
  }
  const mm = (v: number | undefined) => (v === undefined ? '' : fmt(v * 1000, 1))
  const checkText = (c: Check | undefined) => (c ? `${mm(c.misfit)} / ${mm(c.limit)}` : c === null ? '—' : '')

  const ctrlColumns: Column<(typeof ctrlItems)[number]>[] = [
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
      hidden: (i) => isBlank(i.src),
    },
    { key: 'id', label: T('Nr'), width: 80, edit: 'point', value: (i) => i.src.id, set: editCtrl('id') },
    { key: 'xs', label: T('x pierwotny'), width: 110, align: 'right', edit: 'number', value: (i) => i.src.xs, set: editCtrl('xs'), placeholder: (i) => (i.src.xt.trim() ? hint(i.src.id, 'x') : '') },
    { key: 'ys', label: T('y pierwotny'), width: 110, align: 'right', edit: 'number', value: (i) => i.src.ys, set: editCtrl('ys'), placeholder: (i) => (i.src.yt.trim() ? hint(i.src.id, 'y') : '') },
    { key: 'xt', label: T('X wtórny'), width: 110, align: 'right', edit: 'number', value: (i) => i.src.xt, set: editCtrl('xt'), placeholder: (i) => (i.src.xs.trim() ? hint(i.src.id, 'x') : '') },
    { key: 'yt', label: T('Y wtórny'), width: 110, align: 'right', edit: 'number', value: (i) => i.src.yt, set: editCtrl('yt'), placeholder: (i) => (i.src.ys.trim() ? hint(i.src.id, 'y') : '') },
    { key: 'vx', label: 'vX [mm]', width: 80, align: 'right', value: (i) => mm(i.v?.x) },
    { key: 'vy', label: 'vY [mm]', width: 80, align: 'right', value: (i) => mm(i.v?.y) },
    { key: 'v', label: 'v [mm]', width: 80, align: 'right', value: (i) => mm(i.vl) },
    { key: 'chk', label: T('Bez punktu / dop. [mm]'), width: 150, align: 'right', value: (i) => checkText(i.check), tone: (i) => (i.check?.suspect ? 'error' : undefined) },
    { key: 'status', label: T('Stan'), width: 130, value: (i) => i.status, tone: (i) => i.tone },
  ]
  const rowColumns: Column<(typeof items)[number]>[] = [
    { key: 'id', label: T('Nr'), width: 80, edit: 'point', value: (i) => i.src.id, set: editRow('id') },
    { key: 'x', label: T('x pierwotny'), width: 110, align: 'right', edit: 'number', value: (i) => i.src.x, set: editRow('x'), placeholder: (i) => hint(i.src.id, 'x') },
    { key: 'y', label: T('y pierwotny'), width: 110, align: 'right', edit: 'number', value: (i) => i.src.y, set: editRow('y'), placeholder: (i) => hint(i.src.id, 'y') },
    { key: 'nid', label: T('Nr wynikowy'), width: 90, value: (i) => (i.q ? i.newId : '') },
    { key: 'X', label: 'X', width: 110, align: 'right', value: (i) => (i.q ? fc(i.q.x) : '') },
    { key: 'Y', label: 'Y', width: 110, align: 'right', value: (i) => (i.q ? fc(i.q.y) : '') },
    { key: 'status', label: T('Stan'), width: 110, value: (i) => i.status, tone: (i) => i.tone },
  ]

  /** Wklejanie wierszy: numer i współrzędne oddzielone spacją, tabulatorem albo średnikiem. */
  let pasteCtrl = $state('')
  let pasteRows = $state('')
  const split = (text: string) =>
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => l.split(/[\t; ]+/))
  function appendCtrl() {
    const add = split(pasteCtrl).map(([id = '', xs = '', ys = '', xt = '', yt = '']) => ({ id, xs, ys, xt, yt }))
    data.control = [...data.control.filter((r) => !isBlank(r)), ...add]
    keepTrailing(data.control, emptyCtrl)
    pasteCtrl = ''
  }
  function appendRows(add: Row[]) {
    const have = new Set(data.rows.map((r) => r.id.trim()))
    data.rows = [...data.rows.filter((r) => !isBlank(r)), ...add.filter((r) => !r.id || !have.has(r.id))]
    keepTrailing(data.rows, emptyRow)
  }
  function pasteToRows() {
    appendRows(split(pasteRows).map(([id = '', x = '', y = '']) => ({ id, x, y })))
    pasteRows = ''
  }
  /** Zaznaczone punkty projektu, a bez zaznaczenia wszystkie. */
  function fromProject() {
    const ids = selection.size ? [...selection] : project.points.map((p) => p.id)
    appendRows(ids.map((id) => ({ id, x: '', y: '' })))
  }

  function add() {
    addNewPoints(fresh.map((i) => ({ ...(findPoint(i.src.id) ?? { h: null, code: '' }), id: i.newId, x: i.q!.x, y: i.q!.y })))
  }

  function save() {
    const r = res!
    const helmert = data.method === 'helmert'
    addReport({
      title: `${title} (${crsLabel})`,
      params: [
        [T('Metoda'), METHODS[data.method]],
        [T('Korekta Hausbrandta'), hausbrandt ? T('tak') : T('nie')],
        [T('Punkty dostosowania'), skipped.length ? T('{0} (wyłączone: {1})', used.length, skipped.length) : String(used.length)],
      ],
      table: reportTable(
        [T('Nr'), T('x pierwotny'), T('y pierwotny'), T('X wtórny'), T('Y wtórny'), 'vX [mm]', 'vY [mm]', 'v [mm]', T('Bez punktu / dop. [mm]'), T('Uwagi')],
        ctrlItems
          .filter((c) => c.from && c.to)
          .map((c) => [
            c.src.id.trim(),
            fc(c.from!.x),
            fc(c.from!.y),
            fc(c.to!.x),
            fc(c.to!.y),
            mm(c.v?.x),
            mm(c.v?.y),
            mm(c.vl),
            checkText(c.check),
            c.status,
          ]),
      ),
      results: [
        ...(r.m0 !== null ? [[T('Błąd średni transformacji m₀'), `${fl(r.m0)} m`] as [string, string]] : []),
        helmert
          ? [T('Skala'), `${fmt(r.scale.x, 8)} (${fmt((r.scale.x - 1) * 1e6, 1)} mm/km)`]
          : [T('Skale osi x, y'), `${fmt(r.scale.x, 8)}, ${fmt(r.scale.y, 8)}`],
        helmert ? [T('Kąt obrotu'), `${fa(r.rotation.x)} g`] : [T('Kąty obrotu osi x, y'), `${fa(r.rotation.x)} g, ${fa(r.rotation.y)} g`],
        ...items.filter((i) => i.q).map((i) => [T('Punkt {0}', i.newId), coords(i.q!)] as [string, string]),
      ],
      notes: [
        ...(r.m0 === null ? [T('Brak punktów nadliczbowych: odchyłki nie kontrolują transformacji.')] : []),
        ...(r.checks.every((c) => c === null) ? [noCheckText] : []),
        CHECK_NOTE,
        ...suspects.map((c) => T('Punkt {0} do sprawdzenia: bez niego odstaje o {1} mm (dopuszczalnie {2} mm).', c.src.id.trim(), mm(c.check!.misfit), mm(c.check!.limit))),
        ...ctrlItems.filter((c) => c.off).map((c) => T('Punkt {0} wyłączony z dopasowania.', c.src.id.trim())),
      ],
    })
  }
</script>

<div class="calc">
  <div class="fields">
    <label class="field">
      {T('Metoda')}
      <select bind:value={data.method}>
        {#each Object.entries(METHODS) as [k, label] (k)}<option value={k}>{label}</option>{/each}
      </select>
    </label>
    <label class="field">
      {T('Korekta Hausbrandta')}
      <select bind:value={data.hausbrandt}>
        <option value="yes">{T('tak')}</option>
        <option value="no">{T('nie')}</option>
      </select>
    </label>
    <label class="field">{T('Przedrostek numerów wynikowych')}<input bind:value={data.prefix} /></label>
  </div>

  <h3>{T('Punkty dostosowania')}</h3>
  <p class="hint">
    {T('Te same punkty w obu układach. Puste współrzędne jednego z układów są brane z punktu projektu o tym numerze. Każdy punkt jest sprawdzany transformacją z pozostałych: kolumna „Bez punktu” podaje, o ile wtedy odstaje, obok odchyłka dopuszczalna. Odznacz „Użyj”, żeby wyłączyć punkt z dopasowania bez usuwania go z tabeli.')}
  </p>
  <DataTable
    columns={ctrlColumns}
    rows={ctrlItems}
    rowKey={(_, i) => String(i)}
    editing
    live
    canDelete={(i) => !isBlank(i.src)}
    canMove={(i) => !isBlank(i.src)}
    onmove={(from, to) => moveRow(data.control, from, to, emptyCtrl)}
    ondelete={(_, i) => {
      data.control.splice(i, 1)
      keepTrailing(data.control, emptyCtrl)
    }}
    maxHeight="min(35vh, 300px)"
  />
  <details>
    <summary>{T('Wklej punkty dostosowania')}</summary>
    <textarea rows="4" placeholder={T('Nr x y X Y')} bind:value={pasteCtrl}></textarea>
    <button disabled={!pasteCtrl.trim()} onclick={appendCtrl}>{T('Dodaj wiersze')}</button>
  </details>

  {#if outcome && 'error' in outcome}
    <p class="error" role="alert">{outcome.error}</p>
  {:else if res}
    {#if suspects.length}
      <div class="error" role="status">
        {#each suspects as c (c.src)}
          <p>
            {T('Sprawdź punkt {0}: transformacja z pozostałych punktów daje go o {1} mm od podanych współrzędnych wtórnych (dopuszczalnie {2} mm).', c.src.id.trim() || T('(bez numeru)'), mm(c.check!.misfit), mm(c.check!.limit))}
          </p>
        {/each}
        <p>{T('Popraw jego współrzędne albo odznacz „Użyj”, jeśli punkt jest uszkodzony lub przemieszczony.')}</p>
      </div>
    {/if}
    <dl class="card result">
      {#if res.m0 !== null}
        <dt>{T('Błąd średni transformacji m₀')}</dt><dd>{fl(res.m0)} m</dd>
      {:else}
        <dt>{T('Kontrola')}</dt><dd class="muted">{T('brak punktów nadliczbowych')}</dd>
      {/if}
      <dt>{T('Kontrola punktów')}</dt>
      <dd class:muted={!suspects.length}>
        {#if res.checks.every((c) => c === null)}
          {T('brak: potrzeba co najmniej {0} punktów', MIN_CHECK)}
        {:else if suspects.length}
          {T('do sprawdzenia: {0}', suspects.length)}
        {:else}
          {T('bez uwag')}
        {/if}
      </dd>
      {#if data.method === 'helmert'}
        <dt>{T('Skala')}</dt><dd>{fmt(res.scale.x, 8)} <span class="muted">· {fmt((res.scale.x - 1) * 1e6, 1)} mm/km</span></dd>
        <dt>{T('Kąt obrotu')}</dt><dd>{fa(res.rotation.x)} g</dd>
      {:else}
        <dt>{T('Skale osi x, y')}</dt><dd>{fmt(res.scale.x, 8)} / {fmt(res.scale.y, 8)}</dd>
        <dt>{T('Kąty obrotu osi x, y')}</dt><dd>{fa(res.rotation.x)} / {fa(res.rotation.y)} g</dd>
      {/if}
    </dl>
  {:else}
    <p class="hint">{T('Podaj co najmniej {0} punkty dostosowania.', data.method === 'helmert' ? T('dwa') : T('trzy'))}</p>
  {/if}

  <h3>{T('Punkty do przeliczenia')}</h3>
  <DataTable
    columns={rowColumns}
    rows={items}
    rowKey={(_, i) => String(i)}
    editing
    live
    canDelete={(i) => !isBlank(i.src)}
    canMove={(i) => !isBlank(i.src)}
    onmove={(from, to) => moveRow(data.rows, from, to, emptyRow)}
    ondelete={(_, i) => {
      data.rows.splice(i, 1)
      keepTrailing(data.rows, emptyRow)
    }}
    maxHeight="min(35vh, 300px)"
  />
  <details>
    <summary>{T('Wklej punkty do przeliczenia')}</summary>
    <textarea rows="4" placeholder={T('Nr x y')} bind:value={pasteRows}></textarea>
    <button disabled={!pasteRows.trim()} onclick={pasteToRows}>{T('Dodaj wiersze')}</button>
  </details>

  <div class="actions">
    <button onclick={fromProject}>
      <Icon name="pointAdd" /> {selection.size ? T('Zaznaczone punkty ({0})', selection.size) : T('Wszystkie punkty projektu')}
    </button>
    <span class="hint">{T('Nowe: {0}', fresh.length)}</span>
    <button disabled={fresh.length === 0} onclick={add}><Icon name="pointAdd" /> {T('Dodaj do projektu')}</button>
    <button class="primary" disabled={!res} onclick={save}><Icon name="save" /> {T('Zapisz w raporcie')}</button>
  </div>
</div>

<style>
  h3 {
    margin: 4px 0 0;
    font-size: 0.85rem;
  }
  div.error p {
    margin: 0 0 4px;
  }
  details textarea {
    width: 100%;
    box-sizing: border-box;
    font-family: ui-monospace, monospace;
    margin: 4px 0;
  }
</style>
