// Cięcie linii i wieloboku łamaną. Czyste obliczenia na współrzędnych układu projektu.
import type { Pt } from '../cad'

export interface Shape {
  type: string
  coordinates: unknown
}
export interface Cut {
  parts: Shape[]
  /** Nowe wierzchołki w miejscach cięcia: muszą je dostać też sąsiedzi. */
  added: Pt[]
}
/** Koniec linii cięcia bliżej granicy niż tyle metrów leży na niej. */
const NEAR = 0.01
/** Punkty bliżej siebie niż tyle metrów to jeden wierzchołek. */
const SAME = 0.0005

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
/** Miejsca cięcia co do centymetra: obiekty pliku mają różną liczbę miejsc po przecinku, a punkt musi być w nich ten sam. */
const round = (p: Pt): Pt => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]
/** Najbliższe miejsce na odcinku i jego parametr. */
function foot(p: Pt, a: Pt, b: Pt): { q: Pt; t: number } {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  const l = dx * dx + dy * dy
  const t = l ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0
  return { q: [a[0] + t * dx, a[1] + t * dy], t }
}
/** Przecięcie odcinków: parametry na obu. */
function cross(a: Pt, b: Pt, c: Pt, d: Pt): { t: number; u: number; q: Pt } | null {
  const [rx, ry, sx, sy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]]
  const k = rx * sy - ry * sx
  if (Math.abs(k) < 1e-12 * (Math.hypot(rx, ry) * Math.hypot(sx, sy) || 1)) return null
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / k
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / k
  const [et, eu] = [SAME / (Math.hypot(rx, ry) || 1), SAME / (Math.hypot(sx, sy) || 1)]
  return t >= -et && t <= 1 + et && u >= -eu && u <= 1 + eu ? { t, u, q: [a[0] + t * rx, a[1] + t * ry] } : null
}
const inRing = (p: Pt, r: Pt[]) => {
  let on = false
  for (let i = 1; i < r.length; i++) {
    const [a, b] = [r[i - 1], r[i]]
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) on = !on
  }
  return on
}
export const inside = (p: Pt, rings: Pt[][]) => rings.reduce((on, r) => on !== inRing(p, r), false)
const toLine = (p: Pt, l: Pt[]) => l.slice(1).reduce((m, b, i) => Math.min(m, dist(p, foot(p, l[i], b).q)), Infinity)

/** Geometria z wierzchołkiem wstawionym na najbliższym odcinku. */
export function withVertex(g: Shape, p: Pt): Shape {
  const out = JSON.parse(JSON.stringify(g)) as Shape
  let best = { d: Infinity, line: [] as Pt[], k: 0 }
  for (const line of linesOf(out))
    for (let k = 1; k < line.length; k++) {
      const d = dist(p, foot(p, line[k - 1], line[k]).q)
      if (d < best.d) best = { d, line, k }
    }
  if (best.d < Infinity && Math.min(dist(p, best.line[best.k - 1]), dist(p, best.line[best.k])) > SAME) best.line.splice(best.k, 0, p)
  return out
}

/** Linie i pierścienie geometrii. */
export function linesOf(g: Shape): Pt[][] {
  const c = g.coordinates
  if (g.type === 'Point') return [[c as Pt]]
  if (g.type === 'MultiPoint' || g.type === 'LineString') return g.type === 'LineString' ? [c as Pt[]] : (c as Pt[]).map((p) => [p])
  if (g.type === 'Polygon' || g.type === 'MultiLineString') return c as Pt[][]
  return g.type === 'MultiPolygon' ? (c as Pt[][][]).flat() : []
}
/** Odległość punktu od geometrii; wewnątrz wieloboku 0. */
export function away(p: Pt, g: Shape): number {
  const lines = linesOf(g)
  if (g.type.endsWith('Polygon') && inside(p, lines)) return 0
  return Math.min(...lines.map((l) => (l.length > 1 ? toLine(p, l) : dist(p, l[0]))))
}

/** Łamana z punktami wstawionymi na jej odcinkach. */
function noded(line: Pt[], at: { k: number; t: number; q: Pt }[]): Pt[] {
  const out: Pt[] = [line[0]]
  for (let k = 0; k + 1 < line.length; k++) {
    for (const x of at.filter((x) => x.k === k).sort((a, b) => a.t - b.t)) if (dist(x.q, out.at(-1)!) > SAME && dist(x.q, line[k + 1]) > SAME) out.push(x.q)
    out.push(line[k + 1])
  }
  return out
}

/** Pierwszy i ostatni punkt cięcia dociągnięte do granicy, obok której leżą. */
function pulled(line: Pt[], borders: Pt[][]): Pt[] {
  const pull = (p: Pt) => {
    let [best, to] = [NEAR, p]
    for (const r of borders)
      for (let i = 1; i < r.length; i++) {
        const { q } = foot(p, r[i - 1], r[i])
        if (dist(p, q) < best) [best, to] = [dist(p, q), q]
      }
    return to
  }
  return [pull(line[0]), ...line.slice(1, -1), pull(line.at(-1)!)]
}

const tidyLine = (l: Pt[]) => l.map((p) => p.slice(0, 2)).filter((p, i, all) => !i || dist(p, all[i - 1]) > SAME)

/** Tnie linię albo wielobok; `null`, gdy cięcie go nie dzieli. */
export function cutBy(g: Shape, cutting: Pt[]): Cut | null {
  const one: Shape = g.type.startsWith('Multi') && (g.coordinates as unknown[]).length === 1 ? { type: g.type.slice(5), coordinates: (g.coordinates as unknown[])[0] } : g
  if (one.type !== 'LineString' && one.type !== 'Polygon') return null
  const borders = linesOf(one).map(tidyLine)
  const clean = tidyLine(cutting)
  if (clean.length < 2) return null
  const line = pulled(clean, borders).map((p) => (borders.some((b) => b.some((q) => dist(p, q) <= SAME)) ? p : round(p)))
  for (let i = 1; i < line.length; i++) for (let j = i + 2; j < line.length; j++) if (cross(line[i - 1], line[i], line[j - 1], line[j])) throw new Error('crossed')

  const onLine: { k: number; t: number; q: Pt }[] = []
  const onBorder = borders.map((): { k: number; t: number; q: Pt }[] => [])
  borders.forEach((b, n) => {
    for (let k = 0; k + 1 < b.length; k++)
      for (let m = 0; m + 1 < line.length; m++) {
        const x = cross(b[k], b[k + 1], line[m], line[m + 1])
        if (!x) continue
        // Przecięcie tuż przy wierzchołku granicy jest tym wierzchołkiem.
        const q = dist(x.q, b[k]) <= SAME ? b[k] : dist(x.q, b[k + 1]) <= SAME ? b[k + 1] : round(x.q)
        onBorder[n].push({ k, t: x.t, q })
        onLine.push({ k: m, t: x.u, q })
      }
  })
  const rings = borders.map((b, n) => noded(b, onBorder[n]))
  const added = rings.flatMap((r, n) => r.filter((p) => !borders[n].some((q) => dist(p, q) <= SAME)))
  if (one.type === 'LineString') {
    const stops = rings[0].map((p, i) => i > 0 && i < rings[0].length - 1 && onBorder[0].some((x) => dist(x.q, p) <= SAME))
    const parts: Pt[][] = [[rings[0][0]]]
    for (let i = 1; i < rings[0].length; i++) {
      parts.at(-1)!.push(rings[0][i])
      if (stops[i]) parts.push([rings[0][i]])
    }
    return parts.length > 1 ? { parts: parts.map((c) => ({ type: 'LineString', coordinates: c })), added } : null
  }

  // Kawałki cięcia między kolejnymi miejscami na granicy, te wewnątrz wieloboku.
  const marked = (p: Pt) => onLine.some((x) => dist(x.q, p) <= SAME)
  const chords: Pt[][] = []
  let now: Pt[] | null = null
  for (const p of noded(line, onLine)) {
    now?.push(p)
    if (!marked(p)) continue
    if (now) {
      const mid = [(now[0][0] + now[1][0]) / 2, (now[0][1] + now[1][1]) / 2]
      if (inside(mid, rings) && Math.min(...rings.map((r) => toLine(mid, r))) > SAME) chords.push(now)
    }
    now = [p]
  }
  if (!chords.length) return null
  const faces = facesOf([...rings, ...chords], rings)
  return faces.length > 1 ? { parts: faces.map((c) => ({ type: 'Polygon', coordinates: c })), added } : null
}

const areaOf = (r: Pt[]) => r.slice(1).reduce((s, p, i) => s + (r[i][0] - r[0][0]) * (p[1] - r[0][1]) - (p[0] - r[0][0]) * (r[i][1] - r[0][1]), 0) / 2

/** Obszary zamknięte liniami, leżące w wieloboku `rings`. */
function facesOf(lines: Pt[][], rings: Pt[][]): Pt[][][] {
  const nodes: Pt[] = []
  const grid = new Map<string, number>()
  const node = (p: Pt) => {
    const [x, y] = [Math.round(p[0] * 1000), Math.round(p[1] * 1000)]
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const n = grid.get(`${x + i},${y + j}`)
      if (n !== undefined && dist(nodes[n], p) <= SAME) return n
    }
    nodes.push(p)
    grid.set(`${x},${y}`, nodes.length - 1)
    return nodes.length - 1
  }
  const next = new Map<number, number[]>()
  const link = (a: number, b: number) => {
    const l = next.get(a) ?? next.set(a, []).get(a)!
    if (!l.includes(b)) l.push(b)
  }
  for (const l of lines) {
    const ids = l.map(node)
    for (let i = 1; i < ids.length; i++) if (ids[i] !== ids[i - 1]) (link(ids[i - 1], ids[i]), link(ids[i], ids[i - 1]))
  }
  const angle = (a: number, b: number) => Math.atan2(nodes[b][1] - nodes[a][1], nodes[b][0] - nodes[a][0])
  for (const [a, l] of next) l.sort((x, y) => angle(a, x) - angle(a, y))
  const seen = new Set<string>()
  const shells: { ring: Pt[]; area: number }[] = []
  const outers: Pt[][] = []
  for (const [a, l] of next)
    for (const b of l) {
      if (seen.has(`${a},${b}`)) continue
      const ring: Pt[] = [nodes[a]]
      let [u, v] = [a, b]
      while (!seen.has(`${u},${v}`)) {
        seen.add(`${u},${v}`)
        ring.push(nodes[v])
        // Najbliższa krawędź zgodnie z zegarem: obszar zostaje po lewej.
        const around = next.get(v)!
        const w = around[(around.indexOf(u) - 1 + around.length) % around.length]
        ;[u, v] = [v, w]
      }
      const area = areaOf(ring)
      if (area > 0) shells.push({ ring, area })
      else outers.push(ring)
    }
  const within = (s: { ring: Pt[] }) => {
    // Punkt tuż po lewej stronie najdłuższej krawędzi.
    let k = 1
    for (let i = 2; i < s.ring.length; i++) if (dist(s.ring[i], s.ring[i - 1]) > dist(s.ring[k], s.ring[k - 1])) k = i
    const [a, b] = [s.ring[k - 1], s.ring[k]]
    const d = dist(a, b)
    return inside([(a[0] + b[0]) / 2 - ((b[1] - a[1]) / d) * SAME, (a[1] + b[1]) / 2 + ((b[0] - a[0]) / d) * SAME], rings)
  }
  const faces = shells.filter(within).map((s) => ({ ...s, holes: [] as Pt[][] }))
  for (const o of outers) {
    const to = faces.filter((f) => !f.ring.some((p) => o.includes(p)) && inRing(o[0], f.ring)).sort((a, b) => a.area - b.area)[0]
    to?.holes.push(o)
  }
  return faces.map((f) => [f.ring, ...f.holes])
}
