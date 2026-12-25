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

// --- Odsunięcie, przycięcie, wydłużenie, zaokrąglenie ---

export type Edge = [Pt, Pt]
/** Punkty bliżej siebie niż tyle metrów są tym samym punktem. */
const EPS = 1e-6
/** Przecięcie bliżej końca linii niż tyle to styk, a nie miejsce cięcia. */
const TOUCH = 1e-4

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
/** Punkt odcinka (także poza nim, gdy `t` jest poza 0–1), z wysokością, gdy mają ją oba końce. */
const mix = (a: Pt, b: Pt, t: number): Pt => {
  const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
  return a.length > 2 && b.length > 2 ? [...p, a[2] + (b[2] - a[2]) * t] : p
}
/** Położenie przecięcia prostych na obu odcinkach; `null` dla równoległych. */
function meet(a: Pt, b: Pt, c: Pt, d: Pt): [number, number] | null {
  const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]]
  const det = ux * vy - uy * vx
  if (Math.abs(det) <= 1e-12 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) return null
  const [wx, wy] = [c[0] - a[0], c[1] - a[1]]
  return [(wx * vy - wy * vx) / det, (wx * uy - wy * ux) / det]
}

export const isClosed = (l: Pt[]) => l.length > 3 && dist(l[0], l[l.length - 1]) <= EPS

export interface Spot {
  /** Numer odcinka i położenie na nim (0–1). */
  i: number
  t: number
  d: number
  p: Pt
}
/** Miejsce linii najbliższe punktowi. */
export function nearest(line: Pt[], q: Pt): Spot {
  let best: Spot = { i: 0, t: 0, d: Infinity, p: line[0] }
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]]
    const [ux, uy] = [b[0] - a[0], b[1] - a[1]]
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * ux + (q[1] - a[1]) * uy) / (ux * ux + uy * uy || 1)))
    const p = mix(a, b, t)
    const d = dist(p, q)
    if (d < best.d) best = { i, t, d, p }
  }
  return best
}

/** Po której stronie linii leży punkt: 1 lewa, -1 prawa (patrząc od początku do końca). */
export function sideOf(line: Pt[], q: Pt): 1 | -1 {
  const s = nearest(line, q)
  const left = (i: number) => {
    const [a, b] = [line[i], line[i + 1]]
    const l = dist(a, b) || 1
    return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]
  }
  // Najbliższy jest wierzchołek: rozstrzyga suma normalnych obu odcinków.
  const n = left(s.i)
  const last = line.length - 2
  const other = s.t === 1 ? (s.i < last ? s.i + 1 : isClosed(line) ? 0 : -1) : s.t === 0 ? (s.i > 0 ? s.i - 1 : isClosed(line) ? last : -1) : -1
  if (other >= 0) {
    const m = left(other)
    n[0] += m[0]
    n[1] += m[1]
  }
  return (q[0] - s.p[0]) * n[0] + (q[1] - s.p[1]) * n[1] >= 0 ? 1 : -1
}

/** Pole ze znakiem: dodatnie, gdy pierścień idzie w lewo. */
const area = (r: Pt[]) => r.slice(1).reduce((s, p, i) => s + (r[i][0] - r[0][0]) * (p[1] - r[0][1]) - (p[0] - r[0][0]) * (r[i][1] - r[0][1]), 0) / 2

/**
 * Linia równoległa w odległości `d` (dodatnia: w lewo). Narożniki zostają ostre, a miejsca bliżej niż `d`
 * od pierwowzoru (pętle na ciasnych załamaniach) są wycinane, więc wynik może mieć kilka części albo żadnej.
 */
export function offset(line: Pt[], d: number): Pt[][] {
  const closed = isClosed(line)
  const src = line.filter((p, i) => !i || dist(p, line[i - 1]) > EPS)
  if (src.length < 2 || !d) return []
  const n = src.length - 1
  const far = Math.abs(d)
  const dirs = Array.from({ length: n }, (_, i) => {
    const l = dist(src[i], src[i + 1])
    return [(src[i + 1][0] - src[i][0]) / l, (src[i + 1][1] - src[i][1]) / l]
  })
  const at = (p: Pt, [x, y]: number[], along = 0): Pt => [p[0] - y * d + x * along, p[1] + x * d + y * along, ...p.slice(2)]
  const raw: Pt[] = []
  const corner = (v: Pt, i: number, j: number, before: Pt, after: Pt) => {
    const [u, w] = [dirs[i], dirs[j]]
    const turn = u[0] * w[1] - u[1] * w[0]
    const cos = u[0] * w[0] + u[1] * w[1]
    if (turn * d < 0 || Math.abs(turn) < 1e-9) {
      // Zewnętrzna strona załamania: ostry narożnik, a przy bardzo ostrym ścięty.
      if (Math.abs(turn) < 1e-9 && cos > 0) return void raw.push(at(v, u))
      const reach = far * Math.sqrt(Math.max(0, (1 - cos) / Math.max(1e-12, 1 + cos)))
      if (reach <= 4 * far) raw.push(at(v, u, reach))
      else raw.push(at(v, u, far), at(v, w, -far))
      return
    }
    const x = meet(at(before, u), at(v, u), at(v, w), at(after, w))
    if (x && x[0] >= 0 && x[0] <= 1 && x[1] >= 0 && x[1] <= 1) raw.push([...mix(at(before, u), at(v, u), x[0]).slice(0, 2), ...v.slice(2)])
    else raw.push(at(v, u), at(v, w))
  }
  if (!closed) raw.push(at(src[0], dirs[0]))
  for (let k = 1; k < n; k++) corner(src[k], k - 1, k, src[k - 1], src[k + 1])
  if (closed) {
    corner(src[0], n - 1, 0, src[n - 1], src[1])
    raw.unshift(raw[raw.length - 1])
  } else raw.push(at(src[n], dirs[n - 1]))

  // Podział w miejscach samoprzecięć; oba odcinki dostają ten sam punkt.
  let doubled = false
  const cuts: { t: number; p: Pt }[][] = raw.slice(1).map(() => [])
  for (let i = 0; i < cuts.length; i++) {
    const [a, b] = [raw[i], raw[i + 1]]
    for (let j = i + 2; j < cuts.length; j++) {
      const [c, e] = [raw[j], raw[j + 1]]
      if (Math.max(a[0], b[0]) < Math.min(c[0], e[0]) || Math.max(c[0], e[0]) < Math.min(a[0], b[0]) || Math.max(a[1], b[1]) < Math.min(c[1], e[1]) || Math.max(c[1], e[1]) < Math.min(a[1], b[1])) continue
      const x = meet(a, b, c, e)
      if (!x) {
        // Odcinki na tej samej prostej (wąskie wcięcie): podział w końcach drugiego, żeby wspólna część się powtórzyła.
        const [l, m] = [dist(a, b), dist(c, e)]
        if (l <= EPS || m <= EPS || Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / l > EPS) continue
        const along = (p: Pt, q: Pt, r: Pt, len: number) => ((r[0] - p[0]) * (q[0] - p[0]) + (r[1] - p[1]) * (q[1] - p[1])) / (len * len)
        for (const p of [c, e]) if (along(a, b, p, l) > 0 && along(a, b, p, l) < 1) cuts[i].push({ t: along(a, b, p, l), p })
        for (const p of [a, b]) if (along(c, e, p, m) > 0 && along(c, e, p, m) < 1) cuts[j].push({ t: along(c, e, p, m), p })
        doubled = true
        continue
      }
      if (x[0] < 0 || x[0] > 1 || x[1] < 0 || x[1] > 1) continue
      const p = mix(a, b, x[0])
      cuts[i].push({ t: x[0], p })
      cuts[j].push({ t: x[1], p })
    }
  }
  const ok = far - Math.max(EPS, far * 1e-5)
  const chains: Pt[][] = []
  for (let i = 0; i < cuts.length; i++) {
    const stops = [raw[i], ...cuts[i].sort((a, b) => a.t - b.t).map((c) => c.p), raw[i + 1]]
    for (let k = 0; k + 1 < stops.length; k++) {
      const [a, b] = [stops[k], stops[k + 1]]
      if (dist(a, b) <= EPS || nearest(src, mix(a, b, 0.5)).d < ok) continue
      if (doubled && chains.some((c) => c.some((p, m) => m > 0 && dist(c[m - 1], a) <= EPS && dist(p, b) <= EPS))) continue
      const last = chains[chains.length - 1]
      if (last && dist(last[last.length - 1], a) <= EPS) last.push(b)
      else chains.push([a, b])
    }
  }
  if (!closed) return chains
  const [first, last] = [chains[0], chains[chains.length - 1]]
  if (chains.length > 1 && dist(first[0], last[last.length - 1]) <= EPS) {
    chains.pop()
    chains[0] = [...last, ...first.slice(1)]
  }
  // Część, która wróciła do swojego początku; pierścień przeciwnie skierowany to resztka po pętli.
  const sign = Math.sign(area(src))
  return chains.flatMap((c) => {
    const ring = [...c.slice(0, -1), c[0]]
    return ring.length > 3 && dist(c[0], c[c.length - 1]) <= 10 * EPS && Math.sign(area(ring)) === sign ? [ring] : []
  })
}

/** Wielobok odsunięty o `d` na zewnątrz (ujemne: do środka); otwory zmieniają się w przeciwną stronę. */
export function offsetPolygon(rings: Pt[][], d: number): Pt[][][] {
  // Lewa strona pierścienia idącego w lewo to jego wnętrze.
  const grown = (r: Pt[], by: number) => offset(r, area(r) > 0 ? -by : by)
  const inside = (p: Pt, r: Pt[]) => r.slice(1).reduce((s, b, i) => (r[i][1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - r[i][0]) * (p[1] - r[i][1])) / (b[1] - r[i][1]) + r[i][0] ? !s : s), false)
  const holes = rings.slice(1).flatMap((h) => grown(h, -d))
  return grown(rings[0], d).map((shell) => [shell, ...holes.filter((h) => inside(h[0], shell))])
}

/** Miejsca przecięcia linii z krawędziami, jako odległość od jej początku (numer odcinka + położenie). */
function crossings(line: Pt[], edges: Edge[]): number[] {
  const out: number[] = []
  const closed = isClosed(line)
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]]
    const slack = EPS / (dist(a, b) || 1)
    for (const [c, d] of edges) {
      const x = meet(a, b, c, d)
      const other = EPS / (dist(c, d) || 1)
      if (!x || x[0] < -slack || x[0] > 1 + slack || x[1] < -other || x[1] > 1 + other) continue
      const p = mix(a, b, x[0])
      if (!closed && (dist(p, line[0]) < TOUCH || dist(p, line[line.length - 1]) < TOUCH)) continue
      out.push(i + Math.max(0, Math.min(1, x[0])))
    }
  }
  return out.sort((a, b) => a - b)
}

/** Część linii między dwoma miejscami. */
function between(line: Pt[], from: number, to: number): Pt[] {
  const at = (s: number) => {
    const i = Math.min(line.length - 2, Math.floor(s))
    return mix(line[i], line[i + 1], s - i)
  }
  const out = [at(from)]
  for (let i = Math.floor(from) + 1; i < to; i++) out.push(line[i])
  out.push(at(to))
  return out.filter((p, i) => !i || dist(p, out[i - 1]) > EPS)
}

/** Usuwa wskazaną część linii między najbliższymi krawędziami; zostaje jedna albo dwie części. `null`: nic jej nie przecina. */
export function trim(line: Pt[], click: Pt, edges: Edge[]): Pt[][] | null {
  const hit = nearest(line, click)
  const s = hit.i + hit.t
  const cuts = crossings(line, edges)
  const end = line.length - 1
  const low = cuts.filter((c) => c <= s).pop()
  const high = cuts.find((c) => c > s)
  if (isClosed(line)) {
    // Zamknięta linia: cięcia po obu stronach kliknięcia, także przez jej początek.
    const [a, b] = [low ?? cuts[cuts.length - 1], high ?? cuts[0]]
    if (a === undefined || Math.abs(a - b) < 1e-9) return null
    const rest = b < a ? between(line, b, a) : [...between(line, b, end), ...between(line, 0, a).slice(1)]
    return rest.length > 1 ? [rest] : null
  }
  if (low === undefined && high === undefined) return null
  const parts = [low === undefined ? [] : between(line, 0, low), high === undefined ? [] : between(line, high, end)]
  return parts.filter((p) => p.length > 1)
}

/** Koniec linii bliższy kliknięciu: `true` to ostatni wierzchołek. */
function lastEnd(line: Pt[], click: Pt): boolean {
  const s = nearest(line, click)
  const len = (from: number, to: number) => {
    let sum = 0
    for (let i = from; i < to; i++) sum += dist(line[i], line[i + 1])
    return sum
  }
  const before = len(0, s.i) + dist(line[s.i], s.p)
  return before * 2 >= len(0, line.length - 1)
}

/** Koniec linii bliższy kliknięciu i kierunek, w którym się ją wydłuża. */
export function freeEnd(line: Pt[], click: Pt): { from: Pt; end: Pt } {
  const n = line.length - 1
  return lastEnd(line, click) ? { from: line[n - 1], end: line[n] } : { from: line[1], end: line[0] }
}

/** Wydłuża wskazany koniec prosto do najbliższej krawędzi; `null`, gdy żadnej nie ma na jego drodze. */
export function extend(line: Pt[], click: Pt, edges: Edge[]): Pt[] | null {
  if (line.length < 2 || isClosed(line)) return null
  const { from, end } = freeEnd(line, click)
  const step = TOUCH / (dist(from, end) || 1)
  let best = Infinity
  for (const [c, d] of edges) {
    const x = meet(from, end, c, d)
    const slack = EPS / (dist(c, d) || 1)
    if (x && x[0] > 1 + step && x[1] >= -slack && x[1] <= 1 + slack) best = Math.min(best, x[0])
  }
  if (!Number.isFinite(best)) return null
  const p = mix(from, end, best)
  return lastEnd(line, click) ? [...line.slice(0, -1), p] : [p, ...line.slice(1)]
}

/**
 * Łuk o promieniu `r` styczny do ramion narożnika `p` albo (`flat`) ścięcie odcinkiem w odległości `r` od narożnika;
 * `null`, gdy ramiona są za krótkie albo leżą na prostej.
 */
function round(a: Pt, p: Pt, b: Pt, r: number, flat = false): Pt[] | null {
  const [la, lb] = [dist(a, p), dist(b, p)]
  const [u, v] = [
    [(a[0] - p[0]) / la, (a[1] - p[1]) / la],
    [(b[0] - p[0]) / lb, (b[1] - p[1]) / lb],
  ]
  const half = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) / 2
  if (!(half > 1e-6) || half > Math.PI / 2 - 1e-6) return null
  const cut = flat ? r : r / Math.tan(half)
  if (cut > Math.min(la, lb) + EPS) return null
  if (flat) return [mix(p, a, Math.min(1, cut / la)), mix(p, b, Math.min(1, cut / lb))]
  const bis = [u[0] + v[0], u[1] + v[1]]
  const l = Math.hypot(bis[0], bis[1])
  // Punkt łuku najbliższy narożnikowi.
  const near = r / Math.sin(half) - r
  const mid = [p[0] + (bis[0] / l) * near, p[1] + (bis[1] / l) * near]
  return arc3(mix(p, a, Math.min(1, cut / la)), mid, mix(p, b, Math.min(1, cut / lb)))
}

/** Zaokrągla (`flat`: ścina) wierzchołek `k` linii albo pierścienia; `null`, gdy promień się nie mieści. */
export function filletCorner(line: Pt[], k: number, r: number, flat = false): Pt[] | null {
  const n = line.length - 1
  const closed = isClosed(line)
  const wrap = closed && (k === 0 || k === n)
  if (!wrap && (k <= 0 || k >= n)) return null
  const arc = round(line[wrap ? n - 1 : k - 1], line[k], line[wrap ? 1 : k + 1], r, flat)
  if (!arc) return null
  const out = wrap ? [...arc, ...line.slice(1, n), arc[0]] : [...line.slice(0, k), ...arc, ...line.slice(k + 1)]
  return out.filter((p, i) => !i || dist(p, out[i - 1]) > EPS)
}

export type FilletError = 'middle' | 'parallel' | 'radius'
/**
 * Łączy dwie linie w narożniku łukiem o promieniu `r` (0: ostry narożnik) albo ścięciem (`flat`). Każda zostaje po stronie, po której ją
 * kliknięto, i jest przycięta albo wydłużona do punktu styczności.
 */
export function filletLines(a: Pt[], ca: Pt, b: Pt[], cb: Pt, r: number, flat = false): { a: Pt[]; b: Pt[]; arc: Pt[] | null } | FilletError {
  const [sa, sb] = [nearest(a, ca), nearest(b, cb)]
  const x = meet(a[sa.i], a[sa.i + 1], b[sb.i], b[sb.i + 1])
  if (!x) return 'parallel'
  // Strona narożnika musi być wolnym końcem linii.
  const open = (l: Pt[], s: Spot, t: number) => (s.t < t ? (s.i === l.length - 2 ? 'last' : null) : s.i === 0 ? 'first' : null)
  const [ea, eb] = [open(a, sa, x[0]), open(b, sb, x[1])]
  if (!ea || !eb || isClosed(a) || isClosed(b)) return 'middle'
  const corner = mix(a[sa.i], a[sa.i + 1], x[0])
  const keep = (l: Pt[], s: Spot, e: string) => (e === 'last' ? l[s.i] : l[s.i + 1])
  const put = (l: Pt[], e: string, p: Pt) => (e === 'last' ? [...l.slice(0, -1), p] : [p, ...l.slice(1)])
  if (!r) return { a: put(a, ea, corner), b: put(b, eb, mix(b[sb.i], b[sb.i + 1], x[1])), arc: null }
  const arc = round(keep(a, sa, ea), corner, keep(b, sb, eb), r, flat)
  if (!arc) return 'radius'
  return { a: put(a, ea, arc[0]), b: put(b, eb, arc[arc.length - 1]), arc }
}

/** Długość na linii, położenie i kierunek (kąt w radianach od wschodu). */
export interface Station {
  s: number
  p: Pt
  angle: number
}
/** Miejsce linii w odległości `s` od jej początku. */
export function stationAt(line: Pt[], s: number): Station {
  let left = s
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]]
    const l = dist(a, b)
    if (l && (left <= l + EPS || i + 2 === line.length)) return { s, p: mix(a, b, Math.min(1, left / l)), angle: Math.atan2(b[1] - a[1], b[0] - a[0]) }
    left -= l
  }
  return { s, p: line[0], angle: 0 }
}
export const lengthOf = (line: Pt[]) => line.slice(1).reduce((s, p, i) => s + dist(line[i], p), 0)

/** Przesunięcie i obrót kopii: punkt `from` trafia w `to`, a całość obraca się o `turn` radianów. */
export interface Placing {
  from: Pt
  to: Pt
  turn: number
}
/**
 * Szyk wzdłuż linii co `step`. `beside`: obiekt o środku `at` zostaje na miejscu, a kopie idą w obie strony w tej samej
 * odległości od linii. Bez tego kopie stają na linii od końca bliższego `click`.
 */
export function arrayAlong(line: Pt[], at: Pt, click: Pt, step: number, beside: boolean, turned: boolean): Placing[] {
  if (!(step > EPS)) return []
  const total = lengthOf(line)
  // Ten sam skok na łuku z krótkich odcinków i na prostej: kierunek z miejsca kopii.
  if (!beside) {
    const path = lastEnd(line, click) ? [...line].reverse() : line
    const n = Math.floor((total + EPS) / step) + (isClosed(line) && Math.abs(total / step - Math.round(total / step)) < 1e-6 ? 0 : 1)
    return Array.from({ length: n }, (_, k) => {
      const q = stationAt(path, k * step)
      return { from: at, to: q.p, turn: turned ? q.angle : 0 }
    })
  }
  const near = nearest(line, at)
  const s0 = lengthOf(line.slice(0, near.i + 1)) + dist(line[near.i], line[near.i + 1]) * near.t
  const start = stationAt(line, s0)
  const angle0 = Math.atan2(line[near.i + 1][1] - line[near.i][1], line[near.i + 1][0] - line[near.i][0])
  // Odsunięcie od linii w jej układzie: wzdłuż i w bok.
  const [dx, dy] = [at[0] - start.p[0], at[1] - start.p[1]]
  const [along, side] = [dx * Math.cos(angle0) + dy * Math.sin(angle0), dy * Math.cos(angle0) - dx * Math.sin(angle0)]
  const out: Placing[] = []
  const first = Math.ceil((-s0 - EPS) / step)
  for (let k = first; s0 + k * step <= total + EPS; k++) {
    if (!k) continue
    const q = stationAt(line, Math.max(0, s0 + k * step))
    const [c, s] = [Math.cos(q.angle), Math.sin(q.angle)]
    out.push({ from: at, to: [q.p[0] + along * c - side * s, q.p[1] + along * s + side * c], turn: turned ? q.angle - angle0 : 0 })
  }
  return out
}
/** Geometria po przesunięciu i obrocie; wysokości zostają. */
export function placed(g: Geo, { from, to, turn }: Placing): Geo {
  const [c, s] = [Math.cos(turn), Math.sin(turn)]
  const walk = (x: unknown): unknown => {
    const v = x as unknown[]
    if (typeof v[0] !== 'number') return v.map(walk)
    const [dx, dy] = [(v[0] as number) - from[0], (v[1] as number) - from[1]]
    return [to[0] + dx * c - dy * s, to[1] + dx * s + dy * c, ...v.slice(2)]
  }
  return { type: g.type, coordinates: walk(g.coordinates) }
}

/** Odcinki linii i wieloboków, np. krawędzie tnące. */
export function edgesOf(g: Geo & { geometries?: Geo[] }): Edge[] {
  const line = (l: Pt[]): Edge[] => l.slice(1).map((p, i) => [l[i], p])
  if (g.type === 'LineString') return line(g.coordinates as Pt[])
  if (g.type === 'MultiLineString' || g.type === 'Polygon') return (g.coordinates as Pt[][]).flatMap(line)
  if (g.type === 'MultiPolygon') return (g.coordinates as Pt[][][]).flat().flatMap(line)
  return (g.geometries ?? []).flatMap(edgesOf)
}
