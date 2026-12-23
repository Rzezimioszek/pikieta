<script lang="ts">
  import { T } from '../i18n'
  import DataTable from '../DataTable.svelte'
  import Icon from '../Icon.svelte'
  import type { NetworkData } from '../calcs'
  import { adjustNetwork, fmt, type NetCheck, type NetworkResult, type Pt, type XY } from '../core'
  import type { Sketch } from '../mapapi'
  import { addNewPoints, addPoints, addReport, findPoint, notify } from '../project.svelte'
  import type { Column } from '../table'
  import { m0Text, mark, mm, NOTES, verdict } from './net'
  import { coords, fa, fc, fl, isBlank, keepTrailing, moveRow, num, reportTable } from './util'

  interface Props {
    data: NetworkData
    epsg: number
    title: string
    crsLabel: string
    onsketch: (s: Sketch) => void
  }
  let { data, epsg, title, crsLabel, onsketch }: Props = $props()

  type Src = NetworkData['rows'][number]
  const empty = (): Src => ({ st: '', set: '', to: '', hz: '', dist: '' })
  /** Pola wpisywane; same znaczniki wyłączenia nie czynią wiersza niepustym. */
  const blank = (r: Src) => isBlank({ ...r, skipHz: '', skipDist: '' })

  interface Row {
    src: Src
    st: string
    to: string
    hz: number | null
    dist: number | null
    status: string
    tone?: 'error' | 'muted'
  }
  const rows = $derived.by(() => {
    let last = ''
    return data.rows.map((src): Row => {
      const st = src.st.trim() || last
      if (blank(src)) return { src, st, to: '', hz: null, dist: null, status: '' }
      last = st
      const to = src.to.trim()
      const [hz, dist] = [num(src.hz), num(src.dist)]
      const row = { src, st, to, hz, dist }
      if ((src.hz.trim() && hz === null) || (src.dist.trim() && dist === null)) return { ...row, status: T('błędna liczba'), tone: 'error' }
      if (!st || !to || (hz === null && dist === null)) return { ...row, status: T('niepełny'), tone: 'muted' }
      return { ...row, status: '' }
    })
  })
  const used = $derived(
    rows
      .filter((r) => !blank(r.src) && !r.status)
      .map((r) => ({ ...r, hz: r.src.skipHz === '1' ? null : r.hz, dist: r.src.skipDist === '1' ? null : r.dist }))
      .filter((r) => r.hz !== null || r.dist !== null),
  )
  const ids = $derived([...new Set(used.flatMap((r) => [r.st, r.to]))])
  const isFixed = (id: string) => !!findPoint(id) && !data.loose.includes(id)

  const sigma = $derived({ kierunek_cc: num(data.sigmaDir), dlugosc_mm: num(data.sigmaDist), ppm: data.ppm.trim() ? num(data.ppm) : 0 })
  const outcome = $derived.by((): { ok: NetworkResult } | { error: string } | null => {
    if (used.length === 0) return null
    const { kierunek_cc, dlugosc_mm, ppm } = sigma
    if (kierunek_cc === null || dlugosc_mm === null || ppm === null || ppm < 0) return { error: T('Podaj błędy średnie obserwacji.') }
    try {
      const punkty = ids.map((id) => {
        const p = findPoint(id)
        return { id, x: p?.x, y: p?.y, staly: isFixed(id) }
      })
      const obserwacje = used.map((r) => ({ st: r.st, cel: r.to, seria: r.src.set.trim(), kierunek: r.hz, dlugosc: r.dist }))
      return { ok: adjustNetwork({ punkty, obserwacje, bledy: { kierunek_cc, dlugosc_mm, ppm } }, data.reduce === 'yes' ? epsg : null) }
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
  })
  const res = $derived(outcome && 'ok' in outcome ? outcome.ok : null)
  const suspect = $derived(res && res.ocena.podejrzana !== null ? res.obserwacje[res.ocena.podejrzana] : undefined)

  const items = $derived(
    rows.map((r) => {
      const k = used.findIndex((u) => u.src === r.src)
      const find = (kind: NetCheck['rodzaj']) => (k < 0 ? undefined : res?.obserwacje.find((o) => o.wiersz === k && o.rodzaj === kind))
      const [hzCheck, distCheck] = [find('kierunek'), find('dlugosc')]
      return { ...r, hzCheck, distCheck, ...(r.status ? {} : mark([hzCheck, distCheck], suspect)) }
    }),
  )
  type Item = (typeof items)[number]

  // --- Punkty ---
  const points = $derived(
    ids.map((id) => {
      const p = findPoint(id)
      const r = res?.punkty.find((q) => q.id === id)
      const fixed = isFixed(id)
      const moved = p && r && !fixed ? Math.hypot(p.x - r.x, p.y - r.y) : null
      const status = fixed ? T('stały') : !p ? T('nowy') : moved === null ? T('wyznaczany') : moved < 0.00005 ? T('w projekcie') : T('przesunięty o {0} mm', mm(moved))
      return { id, p, r, fixed, moved, status }
    }),
  )
  type PointRow = (typeof points)[number]
  const fresh = $derived(points.filter((q) => q.r && !q.p))
  const changed = $derived(points.filter((q) => q.moved !== null && q.moved >= 0.00005))

  /** Powiększenie elipsy: największa ma ok. 1/8 średniej celowej. */
  const zoom = $derived.by(() => {
    if (!res) return 0
    const at = new Map(res.punkty.map((p) => [p.id, p]))
    const sights = used.map((r) => Math.hypot(at.get(r.st)!.x - at.get(r.to)!.x, at.get(r.st)!.y - at.get(r.to)!.y))
    const size = Math.max(...res.punkty.map((p) => p.a))
    if (!(size > 1e-7)) return 0
    const k = sights.reduce((s, d) => s + d, 0) / sights.length / 8 / size
    const ten = 10 ** Math.floor(Math.log10(k))
    return ten * (k / ten >= 5 ? 5 : k / ten >= 2 ? 2 : 1)
  })
  const ellipse = (p: NetworkResult['punkty'][number]): XY[] => {
    const [c, s] = [Math.cos((p.azymut * Math.PI) / 200), Math.sin((p.azymut * Math.PI) / 200)]
    return Array.from({ length: 41 }, (_, i) => {
      const t = (i * Math.PI) / 20
      const [u, v] = [p.a * zoom * Math.cos(t), p.b * zoom * Math.sin(t)]
      return { x: p.x + u * c - v * s, y: p.y + u * s + v * c }
    })
  }
  $effect(() => {
    if (!res) return onsketch({ paths: [] })
    const at = new Map(res.punkty.map((p) => [p.id, { x: p.x, y: p.y }]))
    const pairs = new Map(used.map((r) => [[r.st, r.to].sort().join('\n'), [at.get(r.st)!, at.get(r.to)!]]))
    onsketch({
      paths: [...pairs.values()],
      outlines: zoom ? res.punkty.filter((p) => !p.staly).map(ellipse) : [],
      results: res.punkty.filter((p) => !p.staly).map((p) => ({ x: p.x, y: p.y, label: p.id })),
    })
  })

  const edit = (key: 'st' | 'set' | 'to' | 'hz' | 'dist') => (it: Item, v: string) => {
    it.src[key] = v
    keepTrailing(data.rows, empty)
  }
  const use = (key: 'skipHz' | 'skipDist') => (it: Item, v: string) => {
    if (v) delete it.src[key]
    else it.src[key] = '1'
  }
  const w = (i: Item) => Math.max(i.hzCheck?.w ?? -1, i.distCheck?.w ?? -1)
  const columns: Column<Item>[] = [
    { key: 'st', label: T('Stanowisko'), width: 90, edit: 'point', value: (i) => i.src.st, set: edit('st'), placeholder: (i) => i.st },
    { key: 'to', label: T('Cel'), width: 80, edit: 'point', value: (i) => i.src.to, set: edit('to') },
    { key: 'useHz', label: T('Użyj'), width: 50, edit: 'check', value: (i) => (i.src.skipHz === '1' ? '' : '1'), set: use('skipHz'), hidden: (i) => i.hz === null },
    { key: 'hz', label: T('Kierunek [g]'), width: 100, align: 'right', edit: 'number', value: (i) => i.src.hz, set: edit('hz') },
    { key: 'useDist', label: T('Użyj'), width: 50, edit: 'check', value: (i) => (i.src.skipDist === '1' ? '' : '1'), set: use('skipDist'), hidden: (i) => i.dist === null },
    { key: 'dist', label: T('Długość [m]'), width: 100, align: 'right', edit: 'number', value: (i) => i.src.dist, set: edit('dist') },
    { key: 'vk', label: T('v kier. [cc]'), width: 84, align: 'right', value: (i) => (i.hzCheck ? fmt(i.hzCheck.v, 1) : ''), tone: (i) => (i.hzCheck && i.hzCheck === suspect ? 'error' : undefined) },
    { key: 'vd', label: T('v dł. [mm]'), width: 80, align: 'right', value: (i) => (i.distCheck ? fmt(i.distCheck.v, 1) : ''), tone: (i) => (i.distCheck && i.distCheck === suspect ? 'error' : undefined) },
    { key: 'w', label: 'v / σᵥ', width: 64, align: 'right', value: (i) => (w(i) < 0 ? '' : fmt(w(i), 1)) },
    { key: 'status', label: T('Stan'), width: 110, value: (i) => i.status, tone: (i) => i.tone },
    { key: 'set', label: T('Seria'), width: 60, edit: 'text', value: (i) => i.src.set, set: edit('set') },
  ]
  const free = (q: PointRow) => (q.r && !q.fixed ? q.r : null)
  const pointColumns: Column<PointRow>[] = [
    { key: 'id', label: T('Nr'), width: 80, value: (q) => q.id },
    {
      key: 'fixed',
      label: T('Stały'),
      width: 56,
      edit: 'check',
      value: (q) => (q.fixed ? '1' : ''),
      set: (q, v) => (data.loose = v ? data.loose.filter((id) => id !== q.id) : [...data.loose, q.id]),
      hidden: (q) => !q.p,
    },
    { key: 'X', label: 'X', width: 110, align: 'right', value: (q) => (q.r ? fc(q.r.x) : '') },
    { key: 'Y', label: 'Y', width: 110, align: 'right', value: (q) => (q.r ? fc(q.r.y) : '') },
    { key: 'mx', label: 'mx [mm]', width: 74, align: 'right', value: (q) => (free(q) ? mm(q.r!.mx) : '') },
    { key: 'my', label: 'my [mm]', width: 74, align: 'right', value: (q) => (free(q) ? mm(q.r!.my) : '') },
    { key: 'mp', label: 'mp [mm]', width: 74, align: 'right', value: (q) => (free(q) ? mm(q.r!.mp) : '') },
    { key: 'e', label: T('Elipsa a / b [mm]'), width: 120, align: 'right', value: (q) => (free(q) ? `${mm(q.r!.a)} / ${mm(q.r!.b)}` : '') },
    { key: 'az', label: T('Azymut a [g]'), width: 92, align: 'right', value: (q) => (free(q) ? fmt(q.r!.azymut, 1) : '') },
    { key: 'status', label: T('Stan'), width: 150, value: (q) => q.status, tone: (q) => (q.fixed ? 'muted' : q.p ? undefined : 'ok') },
  ]

  /** Wklejanie: stanowisko, cel, kierunek, długość i seria; „-” w miejscu braku obserwacji. */
  let paste = $state('')
  function appendRows() {
    const add = paste
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => l.split(/[\t; ]+/).map((v) => (v === '-' ? '' : v)))
      .map(([st = '', to = '', hz = '', dist = '', set = '']) => ({ st, set, to, hz, dist }))
    data.rows = [...data.rows.filter((r) => !blank(r)), ...add]
    keepTrailing(data.rows, empty)
    paste = ''
  }

  const point = (q: PointRow): Pt => ({ h: null, code: '', ...q.p, id: q.id, x: q.r!.x, y: q.r!.y })
  function add() {
    const list = fresh.map(point)
    // Dodane punkty nadal są wyznaczane, inaczej następne przeliczenie wzięłoby je za stałe.
    data.loose = [...new Set([...data.loose, ...list.map((p) => p.id)])]
    addNewPoints(list)
  }
  function update() {
    const n = changed.length
    addPoints(changed.map(point))
    notify(T('Zmieniono współrzędne {0} pkt.', n))
  }

  function save() {
    const r = res!
    const cells = (i: Item) => {
      const [h, d] = [i.hzCheck, i.distCheck]
      return [
        i.st,
        i.to,
        i.hz === null ? '' : fa(i.hz),
        h ? fmt(h.v, 1) : i.hz === null ? '' : T('wyłączony'),
        i.dist === null ? '' : fl(i.dist),
        d ? fmt(d.v, 1) : i.dist === null ? '' : T('wyłączony'),
        w(i) < 0 ? '' : fmt(w(i), 1),
      ]
    }
    addReport({
      title: `${title} (${crsLabel})`,
      params: [
        [T('Błąd średni kierunku'), `${data.sigmaDir.trim()} cc`],
        [T('Błąd średni długości'), `${data.sigmaDist.trim()} mm + ${data.ppm.trim() || '0'} mm/km`],
        [T('Redukcja odwzorowawcza długości'), data.reduce === 'yes' ? T('tak') : T('nie')],
        [T('Punkty stałe'), points.filter((q) => q.fixed).map((q) => q.id).join(', ') || T('brak (sieć swobodna)')],
      ],
      table: reportTable(
        [T('Stanowisko'), T('Cel'), T('Kierunek [g]'), T('v kier. [cc]'), T('Długość [m]'), T('v dł. [mm]'), 'v / σᵥ'],
        items.filter((i) => !blank(i.src) && i.to && (i.hz !== null || i.dist !== null)).map(cells),
        2,
      ),
      results: [
        [T('Obserwacje nadliczbowe'), String(r.ocena.nadliczbowe)],
        ['m₀', `${m0Text(r.ocena)}, ${verdict(r.ocena).text}`],
        ...r.punkty
          .filter((p) => !p.staly)
          .map((p): [string, string] => [
            T('Punkt {0}', p.id),
            T('{0}  mx {1}, my {2}, mp {3} mm; elipsa {4} × {5} mm, azymut {6} g', coords(p), mm(p.mx), mm(p.my), mm(p.mp), mm(p.a), mm(p.b), fmt(p.azymut, 1)),
          ]),
      ],
      notes: [
        NOTES.method(),
        ...(r.ocena.m0 === null ? [NOTES.noCheck()] : []),
        ...(r.ocena.swobodna ? [NOTES.free()] : []),
        ...(zoom ? [T('Elipsy błędów średnich na rysunku powiększone {0} razy.', zoom)] : []),
        ...(suspect ? [suspectText(suspect)] : []),
      ],
    })
  }
  const suspectText = (c: NetCheck) =>
    c.rodzaj === 'dlugosc'
      ? T('Długość {0}–{1} do sprawdzenia: poprawka {2} mm to {3} jej błędu średniego.', used[c.wiersz].st, used[c.wiersz].to, fmt(c.v, 1), fmt(c.w!, 1))
      : T('Kierunek {0}–{1} do sprawdzenia: poprawka {2} cc to {3} jej błędu średniego.', used[c.wiersz].st, used[c.wiersz].to, fmt(c.v, 1), fmt(c.w!, 1))
</script>

<div class="calc">
  <div class="fields">
    <label class="field">{T('Błąd kierunku [cc]')}<input inputmode="decimal" bind:value={data.sigmaDir} /></label>
    <label class="field">{T('Błąd długości [mm]')}<input inputmode="decimal" bind:value={data.sigmaDist} /></label>
    <label class="field">{T('i na kilometr [mm]')}<input inputmode="decimal" bind:value={data.ppm} /></label>
    <label class="field">
      {T('Redukcja odwzorowawcza długości')}
      <select bind:value={data.reduce}>
        <option value="no">{T('nie')}</option>
        <option value="yes">{T('tak')}</option>
      </select>
    </label>
  </div>

  <h3>{T('Obserwacje')}</h3>
  <p class="hint">
    {T('Odczyty koła poziomego i długości poziome. Puste stanowisko oznacza to samo co wyżej. Seria odróżnia pomiary z tego samego stanowiska o innym zerze koła.')}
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
      // Wiersze niżej z pustym stanowiskiem należą do stanowiska usuwanego wiersza.
      const next = data.rows[i + 1]
      if (next && !blank(next) && !next.st.trim()) next.st = rows[i].st
      data.rows.splice(i, 1)
      keepTrailing(data.rows, empty)
    }}
    maxHeight="min(40vh, 360px)"
  />
  <details>
    <summary>{T('Wklej obserwacje')}</summary>
    <textarea rows="4" placeholder={T('Stanowisko cel kierunek długość')} bind:value={paste}></textarea>
    <button disabled={!paste.trim()} onclick={appendRows}>{T('Dodaj wiersze')}</button>
  </details>

  {#if outcome && 'error' in outcome}
    <p class="error" role="alert">{outcome.error}</p>
  {:else if res}
    {#if suspect}
      <p class="error" role="status">{suspectText(suspect)} {T('Popraw ją albo odznacz „Użyj”. Wyłączaj po jednej obserwacji.')}</p>
    {/if}
    <dl class="card result">
      <dt>{T('Obserwacje nadliczbowe')}</dt><dd>{res.ocena.nadliczbowe}</dd>
      <dt>m₀</dt><dd>{m0Text(res.ocena)}</dd>
      <dt>{T('Ocena')}</dt><dd class:muted={!verdict(res.ocena).bad}>{verdict(res.ocena).text}</dd>
      {#if zoom}<dt>{T('Elipsy na mapie')}</dt><dd class="muted">{T('powiększone {0}×', zoom)}</dd>{/if}
    </dl>
    {#if res.ocena.swobodna}<p class="hint">{NOTES.free()}</p>{/if}
  {:else}
    <p class="hint">{T('Podaj obserwacje. Punkty, które są w projekcie, nawiązują sieć jako stałe.')}</p>
  {/if}

  {#if points.length}
    <h3>{T('Punkty sieci')}</h3>
    <DataTable columns={pointColumns} rows={points} rowKey={(q) => q.id} editing live maxHeight="min(35vh, 300px)" />
  {/if}

  <div class="actions">
    <button disabled={fresh.length === 0} onclick={add}><Icon name="pointAdd" /> {T('Dodaj do projektu')}</button>
    {#if changed.length}<button onclick={update}>{T('Zmień współrzędne w projekcie ({0})', changed.length)}</button>{/if}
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
