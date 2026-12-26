// Rysowanie w przestrzeni: przyciąganie liczone na ekranie, płaszczyzny pracy i kształty. Moduł nie zna three.js:
// kamerę dostaje jako macierz, więc sprawdzają go testy bez przeglądarki.
import { arc3, circle } from '../cad'
import type { SnapKind } from '../precise'
import type { Ray } from './hits'
import type { P3 } from './terrain'

/** Kamera: macierz (kolumnami) ze współrzędnych lokalnych sceny na ekran i rozmiar ekranu [px]. */
export interface Eye {
  m: ArrayLike<number>
  origin: P3
  w: number
  h: number
}
/** Miejsce na ekranie [px] i głębokość; `null` za kamerą. */
export function onScreen(e: Eye, x: number, y: number, z: number): [number, number, number] | null {
  const { m, origin: o } = e
  const [a, b, c] = [x - o[0], y - o[1], z - o[2]]
  const w = m[3] * a + m[7] * b + m[11] * c + m[15]
  if (w <= 1e-6) return null
  return [(((m[0] * a + m[4] * b + m[8] * c + m[12]) / w + 1) * e.w) / 2, ((1 - (m[1] * a + m[5] * b + m[9] * c + m[13]) / w) * e.h) / 2, w]
}

export interface Spot {
  at: P3
  kind: SnapKind
}

/** Punkt odcinka najbliższy promieniowi (0–1), w przestrzeni z przewyższeniem `k`. */
function along(a: P3, b: P3, r: Ray, o: P3, k: number): number {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], (b[2] - a[2]) * k]
  const [vx, vy, vz] = [r.d[0], r.d[1], r.d[2] * k]
  const [wx, wy, wz] = [a[0] - o[0] - r.o[0], a[1] - o[1] - r.o[1], (a[2] - o[2] - r.o[2]) * k]
  const [uu, uv, vv, uw, vw] = [ux * ux + uy * uy + uz * uz, ux * vx + uy * vy + uz * vz, vx * vx + vy * vy + vz * vz, ux * wx + uy * wy + uz * wz, vx * wx + vy * wy + vz * wz]
  const den = uu * vv - uv * uv
  return den < 1e-12 * uu * vv ? 0 : Math.min(1, Math.max(0, (uv * vw - vv * uw) / den))
}
const mid = (a: P3, b: P3, t: number): P3 => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])]

/** Tyle odcinków przy kursorze wystarcza; więcej to widok z daleka, w którym i tak nie ma w co celować. */
const NEAR = 400

/**
 * Miejsca przyciągania przy kursorze, od najlepszego: punkty charakterystyczne przed krawędziami, z równie bliskich ten
 * bliżej kamery. `segs`: odcinki po 6 liczb. `from`: ostatni wierzchołek, do prostopadłej. Zasłonięte odrzuca wołający.
 */
export function spotsAt(e: Eye, cursor: [number, number], tol: number, ray: Ray, k: number, segs: ArrayLike<number>[], kinds: ReadonlySet<SnapKind>, from: P3 | null): Spot[] {
  const near: [P3, P3][] = []
  const [cx, cy] = cursor
  // Setki tysięcy odcinków przy każdym ruchu kursora: rachunek rozpisany, bez tworzenia tablic. Odcinek odpada, gdy oba
  // końce leżą po tej samej stronie okienka celownika (w nim -1..1, porównania pomnożone przez głębokość).
  const { m, origin: o } = e
  const [fx, fy] = [e.w / 2 / tol, e.h / 2 / tol]
  const [ox, oy] = [(e.w / 2 - cx) / tol, (e.h / 2 - cy) / tol]
  const [x0, x1, x2, x3] = [0, 1, 2, 3].map((k) => m[4 * k] * fx + m[4 * k + 3] * ox)
  const [y0, y1, y2, y3] = [0, 1, 2, 3].map((k) => -m[4 * k + 1] * fy + m[4 * k + 3] * oy)
  const [w0, w1, w2, w3] = [m[3], m[7], m[11], m[15]]
  for (const s of segs) {
    for (let i = 0; i + 5 < s.length && near.length < NEAR; i += 6) {
      const [ax, ay, az] = [s[i] - o[0], s[i + 1] - o[1], s[i + 2] - o[2]]
      const aw = w0 * ax + w1 * ay + w2 * az + w3
      const au = x0 * ax + x1 * ay + x2 * az + x3
      const av = y0 * ax + y1 * ay + y2 * az + y3
      const [bx, by, bz] = [s[i + 3] - o[0], s[i + 4] - o[1], s[i + 5] - o[2]]
      const bw = w0 * bx + w1 * by + w2 * bz + w3
      if (aw <= 1e-6 || bw <= 1e-6) continue
      const bu = x0 * bx + x1 * by + x2 * bz + x3
      if ((au > aw && bu > bw) || (au < -aw && bu < -bw)) continue
      const bv = y0 * bx + y1 * by + y2 * bz + y3
      if ((av > aw && bv > bw) || (av < -aw && bv < -bw)) continue
      const [pu, pv] = [au / aw, av / aw]
      const [dx, dy] = [bu / bw - pu, bv / bw - pv]
      const t = Math.min(1, Math.max(0, -(pu * dx + pv * dy) / (dx * dx + dy * dy || 1)))
      if (Math.hypot(pu + t * dx, pv + t * dy) <= 1) near.push([[s[i], s[i + 1], s[i + 2]], [s[i + 3], s[i + 4], s[i + 5]]])
    }
  }
  const found: (Spot & { d: number; w: number })[] = []
  const offer = (at: P3, kind: SnapKind) => {
    const p = onScreen(e, ...at)
    const d = p && Math.hypot(p[0] - cx, p[1] - cy)
    if (p && d !== null && d <= tol) found.push({ at, kind, d, w: p[2] })
  }
  if (kinds.has('vertex')) for (const s of near) for (const p of s) offer(p, 'vertex')
  if (kinds.has('middle')) for (const [a, b] of near) offer(mid(a, b, 0.5), 'middle')
  if (kinds.has('perp') && from)
    for (const [a, b] of near) {
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const t = (u[0] * (from[0] - a[0]) + u[1] * (from[1] - a[1]) + u[2] * (from[2] - a[2])) / (u[0] ** 2 + u[1] ** 2 + u[2] ** 2 || 1)
      const f = mid(a, b, t)
      if (t >= 0 && t <= 1 && Math.hypot(f[0] - from[0], f[1] - from[1], f[2] - from[2]) > 1e-6) offer(f, 'perp')
    }
  if (kinds.has('cross')) {
    const few = near.slice(0, 60)
    few.forEach(([a, b], i) => {
      for (const [c, d] of few.slice(i + 1)) {
        const [rx, ry, sx, sy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]]
        const den = rx * sy - ry * sx
        if (Math.abs(den) <= 1e-9 * Math.hypot(rx, ry) * Math.hypot(sx, sy)) continue
        const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den
        const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den
        // Linie, które mijają się w pionie, tylko na ekranie wyglądają na przecięte.
        if (t < 0 || t > 1 || u < 0 || u > 1 || Math.abs(mid(a, b, t)[2] - mid(c, d, u)[2]) > 0.02) continue
        offer(mid(a, b, t), 'cross')
      }
    })
  }
  const out = sorted(found)
  if (!kinds.has('edge')) return out
  found.length = 0
  for (const [a, b] of near) offer(mid(a, b, along(a, b, ray, e.origin, k)), 'edge')
  return [...out, ...sorted(found)]
}

/** Od najbliższego kursorowi; różnice do 1,5 px rozstrzyga odległość od kamery. */
function sorted(list: (Spot & { d: number; w: number })[]): Spot[] {
  const rest = [...list].sort((a, b) => a.d - b.d).slice(0, 40)
  const out: Spot[] = []
  while (rest.length && out.length < 12) {
    let best = 0
    for (let i = 1; i < rest.length && rest[i].d <= rest[0].d + 1.5; i++) if (rest[i].w < rest[best].w) best = i
    const [s] = rest.splice(best, 1)
    if (!out.some((o) => o.at.every((v, i) => Math.abs(v - s.at[i]) < 1e-9))) out.push({ at: s.at, kind: s.kind })
  }
  return out
}

/** Miejsce pod kursorem na poziomie `z` (wysokość na mapie); `null`, gdy promień tam nie sięga. */
export function onLevel(r: Ray, o: P3, z: number): P3 | null {
  const t = (z - o[2] - r.o[2]) / r.d[2]
  return Number.isFinite(t) && t > 0 ? [r.o[0] + t * r.d[0] + o[0], r.o[1] + t * r.d[1] + o[1], z] : null
}
/** Wysokość pod kursorem na pionowej prostej przez `p`; `null`, gdy patrzy się wzdłuż niej. */
export function onVertical(r: Ray, o: P3, p: P3): P3 | null {
  const flat = r.d[0] ** 2 + r.d[1] ** 2
  if (flat < 1e-3) return null
  const t = ((p[0] - o[0] - r.o[0]) * r.d[0] + (p[1] - o[1] - r.o[1]) * r.d[1]) / flat
  return t > 0 ? [p[0], p[1], r.o[2] + t * r.d[2] + o[2]] : null
}

export type Shape3 = 'polyline' | 'line' | 'arc' | 'circle' | 'polygon' | 'rectangle' | 'disc'
/** Ile punktów kończy kształt samo; `0`: kończy użytkownik. */
export const clicksOf = (s: Shape3): number => (s === 'arc' ? 3 : s === 'polyline' || s === 'polygon' ? 0 : 2)

/** Wierzchołki kształtu z klikniętych punktów (bez domknięcia); `ground` podaje wysokość miejsc, których nie kliknięto. */
export function outline(shape: Shape3, p: P3[], ground: (x: number, y: number, z: number) => number): P3[] {
  if (p.length < 2 || shape === 'polyline' || shape === 'polygon' || shape === 'line') return p
  const [a, b, c] = p
  if (shape === 'rectangle') {
    const corner = (x: number, y: number): P3 => [x, y, ground(x, y, a[2])]
    return [a, corner(b[0], a[1]), b, corner(a[0], b[1])]
  }
  if (shape === 'arc') {
    if (!c) return p
    const line = arc3(a, b, c)
    return line.map((q, i): P3 => (i === 0 ? a : i === line.length - 1 ? c : [q[0], q[1], ground(q[0], q[1], a[2] + ((c[2] - a[2]) * i) / (line.length - 1))]))
  }
  const ring = circle(a, Math.hypot(b[0] - a[0], b[1] - a[1])).map((q): P3 => [q[0], q[1], ground(q[0], q[1], a[2])])
  return ring.slice(0, -1)
}
