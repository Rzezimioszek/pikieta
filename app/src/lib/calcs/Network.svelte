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

  const emptyVector = () => ({ from: '', to: '', dx: '', dy: '', dz: '', q: '' })
  const emptyPosition = () => ({ id: '', x: '', y: '', mm: '' })
  // svelte-ignore state_referenced_locally
  data.gnss ??= { mm: '5', ppm: '1', times: '1', pos: '20', geoid: '34', fit: false, vectors: [emptyVector()], positions: [emptyPosition()] }
  const gnss = $derived(data.gnss!)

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

  // --- GNSS ---
  type VectorSrc = NonNullable<NetworkData['gnss']>['vectors'][number]
  type PositionSrc = NonNullable<NetworkData['gnss']>['positions'][number]
  const real = (o: object) => !isBlank({ ...o, skip: '' })
  /** Liczby rozdzielone odstępami; `null`, gdy któraś jest błędna. */
  const numbers = (text: string) => {
    const v = text.trim().split(/[\s;]+/).filter(Boolean).map(num)
    return v.includes(null) ? null : (v as number[])
  }
  const vectors = $derived(
    gnss.vectors.map((src) => {
      const [from, to] = [src.from.trim(), src.to.trim()]
      const d = [num(src.dx), num(src.dy), num(src.dz)]
      const q = numbers(src.q)
      const bad = [src.dx, src.dy, src.dz].some((t, k) => t.trim() && d[k] === null) || q === null || ![0, 3, 6].includes(q.length)
      const status = !real(src) ? '' : bad ? T('błędna liczba') : !from || !to || d.includes(null) ? T('niepełny') : ''
      return { src, from, to, d: d as number[], q: q ?? [], status, tone: (bad ? 'error' : status ? 'muted' : undefined) as 'error' | 'muted' | undefined }
    }),
  )
  const usedVectors = $derived(vectors.filter((v) => real(v.src) && !v.status && v.src.skip !== '1'))
  const positions = $derived(
    gnss.positions.map((src) => {
      const [x, y, m] = [num(src.x), num(src.y), num(src.mm)]
      const bad = (src.x.trim() && x === null) || (src.y.trim() && y === null) || (src.mm.trim() && (m === null || m <= 0))
      const status = !real(src) ? '' : bad ? T('błędna liczba') : !src.id.trim() || x === null || y === null ? T('niepełny') : ''
      return { src, id: src.id.trim(), x: x!, y: y!, m, status, tone: (bad ? 'error' : status ? 'muted' : undefined) as 'error' | 'muted' | undefined }
    }),
  )
  const usedPositions = $derived(positions.filter((v) => real(v.src) && !v.status && v.src.skip !== '1'))
  // svelte-ignore state_referenced_locally
  let showGnss = $state(gnss.vectors.some(real) || gnss.positions.some(real))
  /** Boki do rysunku: celowe i wektory. */
  const sides = $derived([...used.map((r): [string, string] => [r.st, r.to]), ...usedVectors.map((v): [string, string] => [v.from, v.to])])

  const ids = $derived([...new Set([...sides.flat(), ...usedPositions.map((p) => p.id)])])
  const isFixed = (id: string) => !!findPoint(id) && !data.loose.includes(id)

  const sigma = $derived({ kierunek_cc: num(data.sigmaDir), dlugosc_mm: num(data.sigmaDist), ppm: data.ppm.trim() ? num(data.ppm) : 0 })
  const outcome = $derived.by((): { ok: NetworkResult } | { error: string } | null => {
    if (!ids.length) return null
    const { kierunek_cc, dlugosc_mm, ppm } = sigma
    if (kierunek_cc === null || dlugosc_mm === null || ppm === null || ppm < 0) return { error: T('Podaj błędy średnie obserwacji.') }
    const [gnss_mm, gnss_ppm, gnss_mnoznik, pozycja_mm, geoida] = [gnss.mm, gnss.ppm, gnss.times, gnss.pos, gnss.geoid].map(num)
    if (gnss_mm === null || gnss_ppm === null || gnss_ppm < 0 || gnss_mnoznik === null || pozycja_mm === null || geoida === null) return { error: T('Podaj dokładność pomiarów GNSS.') }
    try {
      const punkty = ids.map((id) => {
        const p = findPoint(id)
        return { id, x: p?.x, y: p?.y, h: p?.h, staly: isFixed(id) }
      })
      const obserwacje = used.map((r) => ({ st: r.st, cel: r.to, seria: r.src.set.trim(), kierunek: r.hz, dlugosc: r.dist }))
      const wektory = usedVectors.map((v) => ({ od: v.from, do: v.to, d: v.d, ...(v.q.length === 3 ? { s: v.q } : v.q.length === 6 ? { cov: v.q } : {}) }))
      const pozycje = usedPositions.map((p) => ({ id: p.id, x: p.x, y: p.y, mm: p.m ?? undefined }))
      const bledy = { kierunek_cc, dlugosc_mm, ppm, gnss_mm, gnss_ppm, gnss_mnoznik, pozycja_mm }
      return { ok: adjustNetwork({ punkty, obserwacje, wektory, pozycje, bledy, gnss_dopasuj: gnss.fit, geoida }, epsg, data.reduce === 'yes') }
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
  /** Oceny dwóch składowych wektora albo pozycji. */
  const pair = (k: number, kinds: [NetCheck['rodzaj'], NetCheck['rodzaj']]) => {
    const c = kinds.map((kind) => (k < 0 ? undefined : res?.obserwacje.find((o) => o.wiersz === k && o.rodzaj === kind)))
    return { c, ...mark(c, suspect) }
  }
  const vectorItems = $derived(vectors.map((v) => ({ ...v, ...(v.status ? { c: [] } : pair(usedVectors.findIndex((u) => u.src === v.src), ['dx', 'dy'])) })))
  const positionItems = $derived(positions.map((v) => ({ ...v, ...(v.status ? { c: [] } : pair(usedPositions.findIndex((u) => u.src === v.src), ['x', 'y'])) })))
  type VectorItem = (typeof vectorItems)[number]
  type PositionItem = (typeof positionItems)[number]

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
    if (!sides.length) return 0
    const sights = sides.map(([a, b]) => Math.hypot(at.get(a)!.x - at.get(b)!.x, at.get(a)!.y - at.get(b)!.y))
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
    const pairs = new Map(sides.map(([a, b]) => [[a, b].sort().join('\n'), [at.get(a)!, at.get(b)!]]))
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
  const setVector = (key: 'from' | 'to' | 'dx' | 'dy' | 'dz' | 'q') => (it: VectorItem, v: string) => {
    it.src[key] = v
    keepTrailing(gnss.vectors, emptyVector)
  }
  const setPosition = (key: 'id' | 'x' | 'y' | 'mm') => (it: PositionItem, v: string) => {
    it.src[key] = v
    keepTrailing(gnss.positions, emptyPosition)
  }
  const skip = (it: { src: VectorSrc | PositionSrc }, v: string) => {
    if (v) delete it.src.skip
    else it.src.skip = '1'
  }
  type Rated = VectorItem | PositionItem
  /** Poprawki dwóch składowych, największa standaryzowana i stan: wspólne dla wektorów i pozycji. */
  const rated = <R extends Rated>(a: string, b: string): Column<R>[] => [
    ...[a, b].map((label, k): Column<R> => ({
      key: `v${k}`,
      label: `${label} [mm]`,
      width: 72,
      align: 'right',
      value: (i) => (i.c[k] ? fmt(i.c[k].v, 1) : ''),
      tone: (i) => (i.c[k] && i.c[k] === suspect ? 'error' : undefined),
    })),
    { key: 'w', label: 'v / σᵥ', width: 64, align: 'right', value: (i) => { const m = Math.max(...i.c.map((c) => c?.w ?? -1)); return m < 0 ? '' : fmt(m, 1) } },
    { key: 'status', label: T('Stan'), width: 110, value: (i) => i.status, tone: (i) => i.tone },
  ]
  const vectorColumns: Column<VectorItem>[] = [
    { key: 'from', label: T('Od'), width: 74, edit: 'point', value: (i) => i.src.from, set: setVector('from') },
    { key: 'to', label: T('Do'), width: 74, edit: 'point', value: (i) => i.src.to, set: setVector('to') },
    { key: 'use', label: T('Użyj'), width: 50, edit: 'check', value: (i) => (i.src.skip === '1' ? '' : '1'), set: skip, hidden: (i) => !real(i.src) },
    { key: 'dx', label: 'ΔX [m]', width: 100, align: 'right', edit: 'number', value: (i) => i.src.dx, set: setVector('dx') },
    { key: 'dy', label: 'ΔY [m]', width: 100, align: 'right', edit: 'number', value: (i) => i.src.dy, set: setVector('dy') },
    { key: 'dz', label: 'ΔZ [m]', width: 100, align: 'right', edit: 'number', value: (i) => i.src.dz, set: setVector('dz') },
    { key: 'q', label: T('Dokładność'), width: 130, edit: 'text', value: (i) => i.src.q, set: setVector('q') },
    ...rated<VectorItem>('vx', 'vy'),
  ]
  const positionColumns: Column<PositionItem>[] = [
    { key: 'id', label: T('Nr'), width: 80, edit: 'point', value: (i) => i.src.id, set: setPosition('id') },
    { key: 'use', label: T('Użyj'), width: 50, edit: 'check', value: (i) => (i.src.skip === '1' ? '' : '1'), set: skip, hidden: (i) => !real(i.src) },
    { key: 'x', label: 'X', width: 110, align: 'right', edit: 'number', value: (i) => i.src.x, set: setPosition('x') },
    { key: 'y', label: 'Y', width: 110, align: 'right', edit: 'number', value: (i) => i.src.y, set: setPosition('y') },
    { key: 'mm', label: T('Błąd [mm]'), width: 80, align: 'right', edit: 'number', value: (i) => i.src.mm, set: setPosition('mm'), placeholder: () => gnss.pos },
    ...rated<PositionItem>('vx', 'vy'),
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

  let pasteGnss = $state('')
  /** Wektory: „od do ΔX ΔY ΔZ” i dokładność. Pozycje: „nr X Y” i błąd [mm]. */
  function appendGnss(kind: 'vectors' | 'positions') {
    const list = pasteGnss
      .split(/\r?\n/)
      .map((l) => l.trim().split(/[\t; ]+/))
      .filter((l) => l[0])
    if (kind === 'vectors') {
      const add = list.map(([from = '', to = '', dx = '', dy = '', dz = '', ...q]) => ({ from, to, dx, dy, dz, q: q.join(' ') }))
      gnss.vectors = [...gnss.vectors.filter(real), ...add]
      keepTrailing(gnss.vectors, emptyVector)
    } else {
      gnss.positions = [...gnss.positions.filter(real), ...list.map(([id = '', x = '', y = '', mm = '']) => ({ id, x, y, mm }))]
      keepTrailing(gnss.positions, emptyPosition)
    }
    pasteGnss = ''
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
    const gnssCells = (from: string, to: string, c: (NetCheck | undefined)[]) => [
      from,
      to,
      from === T('pozycja GNSS') ? '' : T('wektor GNSS'),
      '',
      '',
      c[0] && c[1] ? `${fmt(c[0].v, 1)}; ${fmt(c[1].v, 1)}` : T('wyłączony'),
      Math.max(...c.map((x) => x?.w ?? -1)) < 0 ? '' : fmt(Math.max(...c.map((x) => x?.w ?? -1)), 1),
    ]
    addReport({
      title: `${title} (${crsLabel})`,
      params: [
        [T('Błąd średni kierunku'), `${data.sigmaDir.trim()} cc`],
        [T('Błąd średni długości'), `${data.sigmaDist.trim()} mm + ${data.ppm.trim() || '0'} mm/km`],
        [T('Redukcja odwzorowawcza długości'), data.reduce === 'yes' ? T('tak') : T('nie')],
        ...(usedVectors.length ? ([[T('Wektory GNSS'), T('{0}, bez własnej dokładności: {1} mm + {2} mm/km, mnożnik błędów {3}, odstęp quasi-geoidy {4} m', usedVectors.length, gnss.mm, gnss.ppm, gnss.times, gnss.geoid)]] as [string, string][]) : []),
        [T('Punkty stałe'), points.filter((q) => q.fixed).map((q) => q.id).join(', ') || T('brak (sieć swobodna)')],
      ],
      table: reportTable(
        [T('Stanowisko'), T('Cel'), T('Kierunek [g]'), T('v kier. [cc]'), T('Długość [m]'), T('v dł. [mm]'), 'v / σᵥ'],
        [
          ...items.filter((i) => !blank(i.src) && i.to && (i.hz !== null || i.dist !== null)).map(cells),
          ...vectorItems.filter((i) => real(i.src) && !(i.tone && !i.c.length)).map((i) => gnssCells(i.from, i.to, i.c)),
          ...positionItems.filter((i) => real(i.src) && !(i.tone && !i.c.length)).map((i) => gnssCells(T('pozycja GNSS'), i.id, i.c)),
        ],
        2,
      ),
      results: [
        [T('Obserwacje nadliczbowe'), String(r.ocena.nadliczbowe)],
        ['m₀', `${m0Text(r.ocena)}, ${verdict(r.ocena).text}`],
        ...(r.gnss ? ([[T('Wektory względem nawiązania'), fitText(r.gnss)]] as [string, string][]) : []),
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
  const fitText = (g: NonNullable<NetworkResult['gnss']>) =>
    T('obrót {0} ± {1} cc, skala {2} ± {3} mm/km', fmt(g.obrot_cc, 1), fmt(g.m_obrot_cc, 1), fmt(g.skala_ppm, 2), fmt(g.m_skala_ppm, 2))
  const suspectText = (c: NetCheck) =>
    c.rodzaj === 'dx' || c.rodzaj === 'dy'
      ? T('Wektor {0}–{1} do sprawdzenia: poprawka {2} mm to {3} jej błędu średniego.', usedVectors[c.wiersz].from, usedVectors[c.wiersz].to, fmt(c.v, 1), fmt(c.w!, 1))
      : c.rodzaj === 'x' || c.rodzaj === 'y'
        ? T('Pozycja {0} do sprawdzenia: poprawka {1} mm to {2} jej błędu średniego.', usedPositions[c.wiersz].id, fmt(c.v, 1), fmt(c.w!, 1))
        : c.rodzaj === 'dlugosc'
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

  <details bind:open={showGnss}>
    <summary>{T('Pomiary GNSS')}</summary>
    <div class="fields">
      <label class="field">{T('Błąd wektora [mm]')}<input inputmode="decimal" bind:value={gnss.mm} /></label>
      <label class="field">{T('i na kilometr wektora [mm]')}<input inputmode="decimal" bind:value={gnss.ppm} /></label>
      <label class="field" title={T('Programy do wektorów podają zwykle błędy kilka razy za małe')}>{T('Mnożnik podanych błędów')}<input inputmode="decimal" bind:value={gnss.times} /></label>
      <label class="field">{T('Błąd pozycji [mm]')}<input inputmode="decimal" bind:value={gnss.pos} /></label>
      <label class="field" title={T('Dodawany do wysokości H punktów; w Polsce od ok. 27 do 43 m')}>{T('Odstęp quasi-geoidy [m]')}<input inputmode="decimal" bind:value={gnss.geoid} /></label>
      <label class="chk"><input type="checkbox" bind:checked={gnss.fit} /> {T('Wyznacz obrót i skalę wektorów')}</label>
    </div>
    <h3>{T('Wektory')}</h3>
    <p class="hint">{T('ΔX, ΔY, ΔZ geocentryczne. Dokładność: trzy błędy średnie [m] albo sześć kowariancji xx xy xz yy yz zz [m²]; pusta oznacza błąd z pól wyżej.')}</p>
    <DataTable
      columns={vectorColumns}
      rows={vectorItems}
      rowKey={(_, i) => String(i)}
      editing
      live
      canDelete={(i) => real(i.src)}
      ondelete={(_, i) => (gnss.vectors.splice(i, 1), keepTrailing(gnss.vectors, emptyVector))}
      maxHeight="min(35vh, 300px)"
    />
    {#if usedVectors.length && !ids.some((id) => findPoint(id)?.h != null)}
      <p class="hint">{T('Żaden punkt sieci nie ma wysokości, więc wektory są liczone jak na poziomie 0 m. Każde 100 m różnicy to 16 mm na kilometr.')}</p>
    {/if}
    <h3>{T('Pozycje (RTK, RTN)')}</h3>
    <p class="hint">{T('Współrzędne zmierzone w układzie projektu. Są obserwacją z błędem, a nie punktem stałym.')}</p>
    <DataTable
      columns={positionColumns}
      rows={positionItems}
      rowKey={(_, i) => String(i)}
      editing
      live
      canDelete={(i) => real(i.src)}
      ondelete={(_, i) => (gnss.positions.splice(i, 1), keepTrailing(gnss.positions, emptyPosition))}
      maxHeight="min(35vh, 300px)"
    />
    <textarea rows="3" aria-label={T('Wklej pomiary GNSS')} placeholder={T('od do ΔX ΔY ΔZ [dokładność] albo nr X Y [błąd mm]')} bind:value={pasteGnss}></textarea>
    <div class="actions start">
      <button disabled={!pasteGnss.trim()} onclick={() => appendGnss('vectors')}>{T('Dodaj jako wektory')}</button>
      <button disabled={!pasteGnss.trim()} onclick={() => appendGnss('positions')}>{T('Dodaj jako pozycje')}</button>
    </div>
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
      {#if res.gnss}<dt>{T('Wektory względem nawiązania')}</dt><dd>{fitText(res.gnss)}</dd>{/if}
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
  .chk {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.8rem;
  }
  .chk input {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
  }
  /* Szeroka tabela przewija się w środku, a nie rozpycha okna. */
  details {
    min-width: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  details textarea {
    width: 100%;
    box-sizing: border-box;
    font-family: ui-monospace, monospace;
    margin: 4px 0;
  }
</style>
