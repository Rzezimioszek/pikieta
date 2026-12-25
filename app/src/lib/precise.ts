// Rysowanie precyzyjne: przyciąganie (wierzchołki, przecięcia, środki, prostopadłe, krawędzie) i wymuszona długość,
// azymut albo współrzędne następnego wierzchołka. Współrzędne mapy to [wschód, północ], kąty w gradach.
export type Xy = number[]
export type Seg = [Xy, Xy]
export type SnapKind = 'vertex' | 'cross' | 'middle' | 'perp' | 'edge'
export const SNAP_KINDS: SnapKind[] = ['vertex', 'cross', 'middle', 'perp', 'edge']

/** Wymuszenia następnego wierzchołka; `null` albo brak: według kursora. X to północ, Y wschód. */
export interface Guide {
  distance?: number | null
  /** Azymut od północy albo, z `relative`, kąt w prawo od poprzedniego punktu. */
  angle?: number | null
  relative?: boolean
  /** Kierunek tylko co tyle gradów od poprzedniego odcinka (pierwszy odcinek: od północy). */
  step?: number
  x?: number | null
  y?: number | null
  dx?: number | null
  dy?: number | null
}
/** Położenie następnego wierzchołka względem ostatniego, do pokazania na pasku. */
export interface Live {
  at: Xy
  distance: number | null
  azimuth: number | null
  /** Kąt w prawo od poprzedniego punktu; `null` przy pierwszym odcinku. */
  angle: number | null
  snap: SnapKind | null
}

const GON = Math.PI / 200
export const turn = (g: number) => ((g % 400) + 400) % 400
export const azimuth = (a: Xy, b: Xy) => turn(Math.atan2(b[0] - a[0], b[1] - a[1]) / GON)
export const dist = (a: Xy, b: Xy) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Rzut punktu na prostą odcinka: miejsce i parametr (0 początek, 1 koniec). */
function foot(p: Xy, [a, b]: Seg): { at: Xy; t: number } {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  const d2 = dx * dx + dy * dy
  const t = d2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / d2 : 0
  return { at: [a[0] + t * dx, a[1] + t * dy], t }
}
/** Przecięcie odcinków; `ray` traktuje pierwszy jak prostą. */
function crossing([a, b]: Seg, [c, d]: Seg, ray = false): Xy | null {
  const [rx, ry, sx, sy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]]
  const den = rx * sy - ry * sx
  if (Math.abs(den) <= 1e-12 * Math.hypot(rx, ry) * Math.hypot(sx, sy)) return null
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den
  const e = 1e-9
  return u < -e || u > 1 + e || (!ray && (t < -e || t > 1 + e)) ? null : [a[0] + t * rx, a[1] + t * ry]
}

/** Najwięcej odcinków przy kursorze, dla których szuka się przecięć parami. */
const MAX_CROSS = 60

/**
 * Miejsce przyciągania w promieniu `tol` od kursora. Punkty charakterystyczne wygrywają z krawędzią, a wśród nich
 * najbliższy. `from`: ostatni wierzchołek, z którego prowadzi się prostopadłą.
 */
export function snapAt(p: Xy, tol: number, segs: Seg[], points: Xy[], kinds: ReadonlySet<SnapKind>, from: Xy | null): { at: Xy; kind: SnapKind } | null {
  let best: { at: Xy; kind: SnapKind; d: number } | null = null
  const offer = (at: Xy, kind: SnapKind) => {
    const d = dist(at, p)
    if (d <= tol && (!best || d < best.d - 1e-9)) best = { at: [at[0], at[1]], kind, d }
  }
  const near = segs.filter((s) => {
    const { t } = foot(p, s)
    const k = Math.min(1, Math.max(0, t))
    return dist(p, [s[0][0] + k * (s[1][0] - s[0][0]), s[0][1] + k * (s[1][1] - s[0][1])]) <= tol
  })
  if (kinds.has('vertex')) {
    for (const v of points) offer(v, 'vertex')
    for (const s of near) for (const v of s) offer(v, 'vertex')
  }
  if (kinds.has('cross')) {
    const few = near.slice(0, MAX_CROSS)
    few.forEach((a, i) => {
      for (const b of few.slice(i + 1)) {
        const c = crossing(a, b)
        if (c) offer(c, 'cross')
      }
    })
  }
  if (kinds.has('middle')) for (const [a, b] of near) offer([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 'middle')
  if (kinds.has('perp') && from)
    for (const s of near) {
      const f = foot(from, s)
      if (f.t >= 0 && f.t <= 1 && dist(f.at, from) > 1e-6) offer(f.at, 'perp')
    }
  if (!best && kinds.has('edge'))
    for (const s of near) {
      const f = foot(p, s)
      if (f.t >= 0 && f.t <= 1) offer(f.at, 'edge')
    }
  const found = best as { at: Xy; kind: SnapKind } | null
  return found && { at: found.at, kind: found.kind }
}

export const given = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

/** Następny wierzchołek: kursor `p` po przyciągnięciu i wymuszeniach. `last` i `prev`: dwa ostatnie wierzchołki. */
export function solve(p: Xy, tol: number, segs: Seg[], points: Xy[], kinds: ReadonlySet<SnapKind>, g: Guide, last: Xy | null, prev: Xy | null): { at: Xy; snap: SnapKind | null } {
  const free = snapAt(p, tol, segs, points, kinds, last)
  const q = free?.at ?? [p[0], p[1]]
  const fixed = (at: Xy) => ({ at, snap: null })
  if (given(g.x) || given(g.y)) return fixed([given(g.y) ? g.y : q[0], given(g.x) ? g.x : q[1]])
  if (!last) return { at: q, snap: free?.kind ?? null }
  if (given(g.dx) || given(g.dy)) return fixed([given(g.dy) ? last[0] + g.dy : q[0], given(g.dx) ? last[1] + g.dx : q[1]])
  let az: number | null = null
  if (given(g.angle)) az = g.relative && prev ? azimuth(last, prev) + g.angle : g.angle
  else if (g.step) {
    const base = prev ? azimuth(prev, last) : 0
    az = base + Math.round((azimuth(last, p) - base) / g.step) * g.step
  }
  if (az === null) {
    if (!given(g.distance)) return { at: q, snap: free?.kind ?? null }
    const d = dist(last, q)
    return fixed(d ? [last[0] + ((q[0] - last[0]) * g.distance) / d, last[1] + ((q[1] - last[1]) * g.distance) / d] : [last[0], last[1] + g.distance])
  }
  const u = [Math.sin(az * GON), Math.cos(az * GON)]
  const along = (t: number): Xy => [last[0] + t * u[0], last[1] + t * u[1]]
  if (given(g.distance)) return fixed(along(g.distance))
  const t = Math.abs((p[0] - last[0]) * u[0] + (p[1] - last[1]) * u[1])
  // Na wymuszonym kierunku zatrzymuje najbliższe przecięcie z krawędzią.
  if (kinds.size) {
    const near = segs.map((s) => crossing([last, along(1)], s, true)).filter((c): c is Xy => !!c && dist(c, along(t)) <= tol && dist(c, last) > 1e-6)
    near.sort((a, b) => dist(a, along(t)) - dist(b, along(t)))
    if (near[0]) return { at: near[0], snap: 'cross' }
  }
  return fixed(along(t))
}
