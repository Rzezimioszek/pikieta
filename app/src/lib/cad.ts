// Geometria narzędzi CAD: łuk przez trzy punkty, okrąg, rozbicie polilinii na odcinki i łączenie linii
// stykających się końcami. Współrzędne [wschód, północ] albo [wschód, północ, wysokość].

export type Pt = number[]

/** Łuk od `a` przez `b` do `c`, zagęszczony co najwyżej co `step` stopni; prosta, gdy punkty leżą w linii. */
export function arc3(a: Pt, b: Pt, c: Pt, step = 4): Pt[] {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]))
  if (Math.abs(d) < 1e-12) return [a, c]
  const s = (p: Pt) => p[0] * p[0] + p[1] * p[1]
  const ux = (s(a) * (b[1] - c[1]) + s(b) * (c[1] - a[1]) + s(c) * (a[1] - b[1])) / d
  const uy = (s(a) * (c[0] - b[0]) + s(b) * (a[0] - c[0]) + s(c) * (b[0] - a[0])) / d
  const r = Math.hypot(a[0] - ux, a[1] - uy)
  const ang = (p: Pt) => Math.atan2(p[1] - uy, p[0] - ux)
  const TAU = 2 * Math.PI
  const norm = (x: number) => ((x % TAU) + TAU) % TAU
  const [t0, tb, tc] = [ang(a), ang(b), ang(c)]
  // Kierunek, w którym od a przez b dochodzi się do c.
  const ccw = norm(tb - t0) < norm(tc - t0)
  const sweep = ccw ? norm(tc - t0) : -norm(t0 - tc)
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / ((step * Math.PI) / 180)))
  const z = a.length > 2 && c.length > 2 ? [a[2], c[2]] : null
  return Array.from({ length: n + 1 }, (_, k) => {
    if (k === 0) return a
    if (k === n) return c
    const t = t0 + (sweep * k) / n
    const p = [ux + r * Math.cos(t), uy + r * Math.sin(t)]
    return z ? [...p, z[0] + ((z[1] - z[0]) * k) / n] : p
  })
}

/** Okrąg o środku `o` i promieniu `r` jako zamknięty pierścień. */
export function circle(o: Pt, r: number, n = 72): Pt[] {
  const ring = Array.from({ length: n }, (_, k) => [o[0] + r * Math.cos((2 * Math.PI * k) / n), o[1] + r * Math.sin((2 * Math.PI * k) / n)])
  return [...ring, ring[0]]
}

interface Geo {
  type: string
  coordinates: unknown
}

/** Części geometrii po rozbiciu: wieloczęściowa na części, polilinia na odcinki; `null`: nie ma czego rozbijać. */
export function explode(g: Geo): Geo[] | null {
  if (g.type === 'MultiLineString' || g.type === 'MultiPolygon' || g.type === 'MultiPoint') {
    const one = g.type.slice(5)
    const parts = (g.coordinates as unknown[]).map((c) => ({ type: one, coordinates: c }))
    return parts.length > 1 ? parts : null
  }
  if (g.type === 'LineString') {
    const c = g.coordinates as Pt[]
    if (c.length < 3) return null
    return c.slice(1).map((p, i) => ({ type: 'LineString', coordinates: [c[i], p] }))
  }
  return null
}

const same = (a: Pt, b: Pt, tol: number) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol

/**
 * Jedna linia z kilku stykających się końcami (kolejność i kierunek dowolne); `null`, gdy nie tworzą
 * ciągu. Wspólny wierzchołek występuje raz.
 */
export function join(lines: Pt[][], tol = 0.001): Pt[] | null {
  if (lines.length < 2 || lines.some((l) => l.length < 2)) return null
  const left = lines.slice(1).map((l) => [...l])
  let out = [...lines[0]]
  while (left.length) {
    const [head, tail] = [out[0], out[out.length - 1]]
    const k = left.findIndex((l) => same(l[0], tail, tol) || same(l[l.length - 1], tail, tol) || same(l[0], head, tol) || same(l[l.length - 1], head, tol))
    if (k < 0) return null
    const l = left.splice(k, 1)[0]
    if (same(l[0], tail, tol)) out = [...out, ...l.slice(1)]
    else if (same(l[l.length - 1], tail, tol)) out = [...out, ...l.reverse().slice(1)]
    else if (same(l[l.length - 1], head, tol)) out = [...l.slice(0, -1), ...out]
    else out = [...l.reverse().slice(0, -1), ...out]
  }
  return out
}
