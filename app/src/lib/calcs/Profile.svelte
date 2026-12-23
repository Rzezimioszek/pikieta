<script lang="ts">
  // Profil terenu: wysokości z rastra wysokościowego (NMT) wzdłuż linii łamanej przez punkty projektu.
  import { POLAND } from '../poland'
  import { T } from '../i18n'
  import DataTable from '../DataTable.svelte'
  import Icon from '../Icon.svelte'
  import type { ProfileData } from '../calcs'
  import { azimuthDistance, type Pt } from '../core'
  import type { Sketch } from '../mapapi'
  import { addReport, findPoint, project, selection } from '../project.svelte'
  import { hasHeights, heightsAt, rasters } from '../raster.svelte'
  import type { Column } from '../table'
  import { fc, fl, isBlank, keepTrailing, moveRow, num, reportTable } from './util'

  interface Props {
    data: ProfileData
    epsg: number
    title: string
    crsLabel: string
    onsketch: (s: Sketch) => void
  }
  let { data, title, crsLabel, onsketch }: Props = $props()

  type Src = ProfileData['rows'][number]
  interface Item {
    src: Src
    p?: Pt
    /** Miara bieżąca wierzchołka od początku profilu. */
    at?: number
    h?: number
    /** Spadek do następnego wierzchołka [%] (z wysokości terenu). */
    slope?: number
    status: string
    tone?: 'error' | 'muted'
  }
  interface Sample {
    d: number
    h: number
  }

  /** Najwięcej próbek profilu (przy małym kroku i długiej linii krok rośnie). */
  const MAX_SAMPLES = 20_000

  const empty = (): Src => ({ id: '' })
  const vertices = $derived(data.rows.map((r) => findPoint(r.id)).filter((p): p is Pt => !!p))
  const step = $derived(Math.max(0.1, num(data.step) ?? 1))

  interface Profile {
    samples: Sample[]
    valid: Sample[]
    atVertex: number[]
    /** Wysokości wierzchołków w kolejności `vertices`. */
    vertexH: (number | undefined)[]
    total: number
    step: number
    source: string
  }
  /** Próbki co `step` metrów na każdym odcinku (z wierzchołkami), wysokość `NaN` poza rastrem. */
  let profile = $state.raw<Profile | null>(null)
  $effect(() => {
    // Zależności: rastry, ich widoczność i układ; wierzchołki i krok czytane niżej.
    for (const l of rasters.layers) void [l.on, l.rev]
    void project.crs
    const v = vertices.map((p) => ({ x: p.x, y: p.y }))
    const st0 = step
    let stale = false
    compute(v, st0).then(
      (p) => !stale && (profile = p),
      () => !stale && (profile = null),
    )
    return () => (stale = true)
  })

  async function compute(v: { x: number; y: number }[], wanted: number): Promise<Profile | null> {
    if (v.length < 2) return null
    const segs = v.slice(1).map((b, i) => ({ a: v[i], b, len: azimuthDistance(v[i], b)?.distance ?? 0 }))
    const total = segs.reduce((s, g) => s + g.len, 0)
    const st = Math.max(wanted, total / MAX_SAMPLES)
    const at: { d: number; x: number; y: number }[] = []
    const atVertex: number[] = [0]
    const vertexAt: number[] = [0]
    let base = 0
    for (const g of segs) {
      const n = Math.max(1, Math.ceil(g.len / st))
      for (let k = at.length ? 1 : 0; k <= n; k++) {
        const t = k / n
        at.push({ d: base + g.len * t, x: g.a.x + (g.b.x - g.a.x) * t, y: g.a.y + (g.b.y - g.a.y) * t })
      }
      base += g.len
      atVertex.push(base)
      vertexAt.push(at.length - 1)
    }
    const found = await heightsAt(at)
    const samples = at.map((p, i) => ({ d: p.d, h: found[i]?.h ?? NaN }))
    return {
      samples,
      valid: samples.filter((s) => Number.isFinite(s.h)),
      atVertex,
      vertexH: vertexAt.map((i) => found[i]?.h),
      total,
      step: st,
      source: found.findLast((f) => f)?.layer.name ?? '',
    }
  }

  const stats = $derived.by(() => {
    const v = profile?.valid
    if (!v?.length) return null
    let lo = v[0]
    let hi = v[0]
    let maxSlope = 0
    for (let i = 0; i < v.length; i++) {
      if (v[i].h < lo.h) lo = v[i]
      if (v[i].h > hi.h) hi = v[i]
      if (i && v[i].d > v[i - 1].d) maxSlope = Math.max(maxSlope, Math.abs((v[i].h - v[i - 1].h) / (v[i].d - v[i - 1].d)) * 100)
    }
    const first = v[0]
    const last = v[v.length - 1]
    return { lo, hi, first, last, maxSlope, mean: last.d > first.d ? ((last.h - first.h) / (last.d - first.d)) * 100 : 0, gaps: profile!.samples.length - v.length }
  })

  const items = $derived.by(() => {
    let k = 0
    return data.rows.map((src): Item => {
      if (isBlank(src)) return { src, status: '' }
      const p = findPoint(src.id)
      if (!p) return { src, status: T('brak punktu'), tone: 'error' }
      const i = k++
      const at = profile?.atVertex[i]
      const h = profile?.vertexH[i]
      const next = vertices[i + 1]
      const hn = profile?.vertexH[i + 1]
      const len = profile && next ? profile.atVertex[i + 1] - profile.atVertex[i] : 0
      const slope = h !== undefined && hn !== undefined && len > 0 ? ((hn - h) / len) * 100 : undefined
      return { src, p, at, h, slope, status: h === undefined ? T('poza rastrem') : '', tone: h === undefined ? 'muted' : undefined }
    })
  })

  $effect(() => onsketch({ paths: [vertices] }))

  const fh = (h: number | undefined) => (h === undefined || !Number.isFinite(h) ? '' : h.toFixed(2))
  const fs = (s: number | undefined) => (s === undefined ? '' : `${s.toFixed(2)} %`)

  const columns: Column<Item>[] = [
    {
      key: 'id',
      label: T('Wierzchołek'),
      width: 100,
      edit: 'point',
      value: (i) => i.src.id,
      set: (i, v) => {
        i.src.id = v
        keepTrailing(data.rows, empty)
      },
    },
    { key: 'x', label: 'X', width: 112, align: 'right', value: (i) => (i.p ? fc(i.p.x) : '') },
    { key: 'y', label: 'Y', width: 112, align: 'right', value: (i) => (i.p ? fc(i.p.y) : '') },
    { key: 'at', label: T('Bieżąca [m]'), width: 96, align: 'right', value: (i) => (i.at === undefined ? '' : fl(i.at)) },
    { key: 'h', label: T('H z NMT [m]'), width: 92, align: 'right', value: (i) => fh(i.h) },
    { key: 'slope', label: T('Spadek do nast.'), width: 112, align: 'right', value: (i) => fs(i.slope) },
    { key: 'status', label: T('Uwagi'), width: 100, value: (i) => i.status, tone: (i) => i.tone },
  ]

  // --- Wykres (SVG): odległość poziomo, wysokość pionowo, wierzchołki pionowymi kreskami ---
  const W = 640
  const H = 200
  const PAD = { l: 48, r: 10, t: 10, b: 24 }
  const chart = $derived.by(() => {
    if (!profile || !stats) return null
    const { total } = profile
    const span = Math.max(0.5, stats.hi.h - stats.lo.h)
    const lo = stats.lo.h - span * 0.08
    const hi = stats.hi.h + span * 0.08
    const sx = (d: number) => PAD.l + (d / Math.max(total, 1e-9)) * (W - PAD.l - PAD.r)
    const sy = (h: number) => PAD.t + (1 - (h - lo) / (hi - lo)) * (H - PAD.t - PAD.b)
    // Linia przerwana tam, gdzie brak danych.
    let d = ''
    let pen = false
    for (const s of profile.samples) {
      if (!Number.isFinite(s.h)) {
        pen = false
        continue
      }
      d += `${pen ? 'L' : 'M'}${sx(s.d).toFixed(1)} ${sy(s.h).toFixed(1)}`
      pen = true
    }
    const area = `${d} L${sx(profile.valid.at(-1)!.d).toFixed(1)} ${H - PAD.b} L${sx(profile.valid[0].d).toFixed(1)} ${H - PAD.b}Z`
    return { d, area: profile.valid.length > 1 && !stats.gaps ? area : '', sx, sy, lo, hi }
  })

  function fromSelection() {
    const ids = project.points.filter((p) => selection.has(p.id)).map((p) => ({ id: p.id }))
    data.rows = [...ids, empty()]
  }

  function save() {
    const p = profile!
    const s = stats!
    // Tabela próbek w raporcie najwyżej 200 wierszy (co któraś próbka).
    const every = Math.max(1, Math.ceil(p.samples.length / 200))
    addReport({
      title: `${title} (${crsLabel})`,
      params: [
        ['Raster', p.source],
        [T('Krok próbkowania'), `${fl(p.step)} m`],
        [T('Długość profilu'), `${fl(p.total)} m`],
      ],
      table: reportTable(
        [T('Wierzchołek'), 'X', 'Y', T('Bieżąca [m]'), T('H z NMT [m]'), T('Spadek do nast.')],
        items.filter((i) => i.p).map((i) => [i.p!.id, fc(i.p!.x), fc(i.p!.y), i.at === undefined ? '' : fl(i.at), fh(i.h), fs(i.slope)]),
      ),
      results: [
        [T('Najniżej'), T('{0} m (bieżąca {1} m)', s.lo.h.toFixed(2), fl(s.lo.d))],
        [T('Najwyżej'), T('{0} m (bieżąca {1} m)', s.hi.h.toFixed(2), fl(s.hi.d))],
        [T('Różnica początek–koniec'), `${(s.last.h - s.first.h).toFixed(2)} m`],
        [T('Spadek średni'), `${s.mean.toFixed(2)} %`],
        [T('Największy spadek między próbkami'), `${s.maxSlope.toFixed(1)} %`],
      ],
      notes: [
        T('Próbki co {0} m{1}: {2}.', fl(p.step), every > 1 ? T('; w raporcie co {0}. próbka', every) : '', p.samples
          .filter((_, i) => i % every === 0 || i === p.samples.length - 1)
          .map((x) => `${fl(x.d)}: ${fh(x.h) || '—'}`)
          .join('; ')),
        T('Wysokości z rastra (interpolacja dwuliniowa), nie z pomiaru.'),
        ...(s.gaps ? [T('Poza rastrem albo bez danych: {0} próbek.', s.gaps)] : []),
      ],
    })
  }
</script>

<div class="calc">
  {#if !hasHeights()}
    <p class="warn" role="status">
      {POLAND
        ? T('Brak rastra wysokościowego. Pobierz NMT w „Pobierz dane GUGiK” (karta Usługi sieciowe) albo wczytaj plik w panelu Warstwy.')
        : T('Brak rastra wysokościowego. Wczytaj plik w panelu Warstwy.')}
    </p>
  {/if}
  <div class="actions start">
    <p class="hint">{T('Wierzchołki linii profilu po kolei (co najmniej dwa).')}</p>
    <label class="field step">{T('Krok [m]')}<input inputmode="decimal" bind:value={data.step} /></label>
    <button class="small" disabled={selection.size < 2} onclick={fromSelection}>
      <Icon name="selectAll" size={16} /> {T('Wstaw zaznaczone ({0})', selection.size)}
    </button>
  </div>

  <DataTable
    {columns}
    rows={items}
    rowKey={(_, i) => String(i)}
    editing
    live
    canDelete={(i) => !isBlank(i.src)}
    canMove={(i) => !isBlank(i.src)}
    onmove={(from, to) => moveRow(data.rows, from, to, empty)}
    ondelete={(_, i) => {
      data.rows.splice(i, 1)
      keepTrailing(data.rows, empty)
    }}
    maxHeight="min(35vh, 320px)"
  />

  {#if chart && profile && stats}
    <svg class="chart" viewBox="0 0 {W} {H}" role="img" aria-label={T('Wykres profilu terenu')}>
      {#each [chart.lo, (chart.lo + chart.hi) / 2, chart.hi] as h (h)}
        <line x1={PAD.l} x2={W - PAD.r} y1={chart.sy(h)} y2={chart.sy(h)} class="grid" />
        <text x={PAD.l - 4} y={chart.sy(h) + 3} text-anchor="end">{h.toFixed(1)}</text>
      {/each}
      {#each profile.atVertex as d, i (i)}
        <line x1={chart.sx(d)} x2={chart.sx(d)} y1={PAD.t} y2={H - PAD.b} class="vertex" />
        <text x={chart.sx(d)} y={H - 8} text-anchor={i === 0 ? 'start' : i === profile.atVertex.length - 1 ? 'end' : 'middle'}>{vertices[i]?.id}</text>
      {/each}
      {#if chart.area}<path d={chart.area} class="fill" />{/if}
      <path d={chart.d} class="line" />
    </svg>
    <dl class="card result">
      <dt>{T('Długość')}</dt>
      <dd>{T('{0} m, próbki co {1} m ({2})', fl(profile.total), fl(profile.step), profile.samples.length)}</dd>
      <dt>{T('Najniżej / najwyżej')}</dt>
      <dd>{stats.lo.h.toFixed(2)} m / {stats.hi.h.toFixed(2)} m</dd>
      <dt>{T('Różnica początek–koniec')}</dt>
      <dd>{T('{0} m, spadek średni {1} %', (stats.last.h - stats.first.h).toFixed(2), stats.mean.toFixed(2))}</dd>
      <dt>{T('Największy spadek')}</dt>
      <dd>{T('{0} % (między próbkami)', stats.maxSlope.toFixed(1))}</dd>
      {#if stats.gaps}
        <dt>{T('Bez danych')}</dt>
        <dd>{T('{0} próbek poza rastrem', stats.gaps)}</dd>
      {/if}
    </dl>
  {:else if profile}
    <p class="hint">{T('Linia profilu nie przechodzi przez wczytany raster wysokościowy.')}</p>
  {/if}

  <div class="actions">
    <span class="hint">{profile?.source ? `Raster: ${profile.source}` : ''}</span>
    <button class="primary" disabled={!stats} onclick={save}><Icon name="save" /> {T('Zapisz w raporcie')}</button>
  </div>
</div>

<style>
  .step {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .step input {
    width: 5rem;
  }
  .chart {
    width: 100%;
    height: auto;
    border: 1px solid var(--field-edge);
    border-radius: 12px;
    background: var(--table-bg);
    font-size: 10px;
    fill: var(--ink-soft);
  }
  .chart .grid {
    stroke: var(--field-edge);
    stroke-width: 0.5;
  }
  .chart .vertex {
    stroke: var(--ink-soft);
    stroke-width: 0.5;
    stroke-dasharray: 3 3;
  }
  .chart .fill {
    fill: color-mix(in srgb, var(--accent) 18%, transparent);
    stroke: none;
  }
  .chart .line {
    fill: none;
    stroke: var(--accent);
    stroke-width: 1.6;
  }
  .warn {
    margin: 0;
    padding: 8px 10px;
    border-left: 3px solid var(--danger);
    border-radius: 6px;
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }
</style>
