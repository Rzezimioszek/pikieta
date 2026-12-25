// Przekrój pionowy wzdłuż łamanej: miejsca, w których obiekty ją przecinają. Sama geometria, bez stanu programu.
import type { Shape } from '../scene/solid'
import type { P3 } from '../scene/terrain'

/** Oś przekroju: wierzchołki [wschód, północ] i ich miara bieżąca. */
export interface Axis {
  at: [number, number][]
  d: number[]
}
export function axisOf(points: [number, number][]): Axis {
  const at = points.filter((p, i) => !i || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 1e-6)
  const d = [0]
  for (let i = 1; i < at.length; i++) d.push(d[i - 1] + Math.hypot(at[i][0] - at[i - 1][0], at[i][1] - at[i - 1][1]))
  return { at, d }
}
export const lengthOf = (a: Axis) => a.d.at(-1) ?? 0

/** Punkty osi co `step` metrów, razem z wierzchołkami. */
export function samples(a: Axis, step: number): { d: number; at: [number, number] }[] {
  const out: { d: number; at: [number, number] }[] = []
  for (let i = 0; i + 1 < a.at.length; i++) {
    const [p, q, len] = [a.at[i], a.at[i + 1], a.d[i + 1] - a.d[i]]
    const n = Math.max(1, Math.ceil(len / step - 1e-9))
    for (let k = i ? 1 : 0; k <= n; k++) out.push({ d: a.d[i] + (len * k) / n, at: [p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n] })
  }
  return out
}

/** Miara bieżąca i odległość punktu od najbliższego odcinka osi (dodatnia w prawo). */
export function project(a: Axis, p: readonly number[]): { d: number; off: number } {
  let best = { d: 0, off: Infinity }
  for (let i = 0; i + 1 < a.at.length; i++) {
    const [s, e, len] = [a.at[i], a.at[i + 1], a.d[i + 1] - a.d[i]]
    const [ux, uy] = [(e[0] - s[0]) / len, (e[1] - s[1]) / len]
    const [x, y] = [p[0] - s[0], p[1] - s[1]]
    const t = Math.min(len, Math.max(0, x * ux + y * uy))
    const dist = Math.hypot(x - t * ux, y - t * uy)
    if (dist < Math.abs(best.off)) best = { d: a.d[i] + t, off: x * uy - y * ux < 0 ? -dist : dist }
  }
  return best
}

/** Miejsce przecięcia: miara bieżąca i wysokość (`NaN`, gdy obiekt jej nie ma). */
export interface Hit {
  d: number
  z: number
}

/** Przecięcia łamanej z jednym odcinkiem osi; koniec odcinka na osi liczy się raz. */
function crossings(a: Axis, i: number, line: P3[]): Hit[] {
  const [s, e, len] = [a.at[i], a.at[i + 1], a.d[i + 1] - a.d[i]]
  const [ux, uy] = [(e[0] - s[0]) / len, (e[1] - s[1]) / len]
  // Odległość od prostej (w prawo) i miara wzdłuż niej.
  const off = (p: P3) => (p[0] - s[0]) * uy - (p[1] - s[1]) * ux
  const along = (p: P3) => (p[0] - s[0]) * ux + (p[1] - s[1]) * uy
  const out: Hit[] = []
  for (let k = 0; k + 1 < line.length; k++) {
    const [p, q] = [line[k], line[k + 1]]
    const [x, y] = [off(p), off(q)]
    // Punkt na prostej należy do prawej strony: wierzchołek na osi daje jedno przecięcie, a odcinek leżący na niej żadnego.
    if (x >= 0 === y >= 0) continue
    const t = x / (x - y)
    const d = along(p) + t * (along(q) - along(p))
    if (d < -1e-9 || d > len + 1e-9) continue
    out.push({ d: a.d[i] + Math.min(len, Math.max(0, d)), z: p[2] + t * (q[2] - p[2]) })
  }
  return out
}

/** Gdzie linia przecina oś. */
export const crossLine = (a: Axis, line: P3[]): Hit[] => a.at.slice(1).flatMap((_, i) => crossings(a, i, line))

/** Gdzie prosta przez odcinek osi przecina pierścienie: bez ograniczenia do odcinka, po kolei. */
function chords(a: Axis, i: number, rings: P3[][]): [Hit, Hit][] {
  const len = a.d[i + 1] - a.d[i]
  const wide: Axis = { at: [a.at[i], a.at[i + 1]], d: [0, len] }
  const [s, e] = wide.at
  const [ux, uy] = [(e[0] - s[0]) / len, (e[1] - s[1]) / len]
  // Oś wydłużona poza wielobok, żeby zawsze były pary wejście–wyjście.
  let [lo, hi] = [0, len]
  for (const r of rings) for (const p of r) {
    const t = (p[0] - s[0]) * ux + (p[1] - s[1]) * uy
    lo = Math.min(lo, t - 1)
    hi = Math.max(hi, t + 1)
  }
  const long: Axis = { at: [[s[0] + lo * ux, s[1] + lo * uy], [s[0] + hi * ux, s[1] + hi * uy]], d: [lo, hi] }
  const hits = rings.flatMap((r) => crossings(long, 0, r)).sort((x, y) => x.d - y.d)
  const out: [Hit, Hit][] = []
  for (let k = 0; k + 1 < hits.length; k += 2) {
    const [p, q] = [hits[k], hits[k + 1]]
    const [from, to] = [Math.max(0, p.d), Math.min(len, q.d)]
    if (to < from || (to === from && q.d > p.d)) continue
    const z = (d: number) => (q.d - p.d > 1e-9 ? p.z + ((q.z - p.z) * (d - p.d)) / (q.d - p.d) : p.z)
    out.push([
      { d: a.d[i] + from, z: z(from) },
      { d: a.d[i] + to, z: q.d - p.d > 1e-9 ? z(to) : q.z },
    ])
  }
  return out
}

/** Odcinki przekroju wielobokiem: ściana, dach albo (bez wysokości) zakres działki na osi. */
export const crossPolygon = (a: Axis, rings: P3[][]): [Hit, Hit][] => a.at.slice(1).flatMap((_, i) => chords(a, i, rings))

/** Łączy zakresy tego samego obiektu, które stykają się na załamaniu osi. */
export function joined(list: [number, number][]): [number, number][] {
  const out: [number, number][] = []
  for (const [a, b] of [...list].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1)
    if (last && a <= last[1] + 1e-6) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

export interface Crossed {
  /** Punkty na przekroju: przewody i obiekty punktowe; `top`: górna rzędna odcinka pionowego. */
  marks: (Hit & { top?: number })[]
  faces: [Hit, Hit][]
  /** Zakresy obiektów bez wysokości. */
  spans: [number, number][]
}
/** Wszystko, co z obiektu widać na przekroju. `near`: jak daleko od osi może leżeć punkt. */
export function crossBody(a: Axis, shapes: Shape[], near: number): Crossed {
  const out: Crossed = { marks: [], faces: [], spans: [] }
  for (const s of shapes) {
    if (s.t === 'point') {
      const p = project(a, s.p)
      if (Math.abs(p.off) <= near) out.marks.push({ d: p.d, z: s.p[2] })
    } else if (s.t === 'line') {
      // Pionowy odcinek to punkt z rzędną góry i dołu.
      const [p, q] = [s.p[0], s.p.at(-1)!]
      if (s.p.length === 2 && Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6) {
        const at = project(a, p)
        if (Math.abs(at.off) <= near) out.marks.push({ d: at.d, z: Math.min(p[2], q[2]), top: Math.max(p[2], q[2]) })
      } else out.marks.push(...crossLine(a, s.p))
    } else if (s.rings[0]?.every((p) => Number.isFinite(p[2]))) out.faces.push(...crossPolygon(a, s.rings))
    else out.spans.push(...crossPolygon(a, s.rings).map(([p, q]): [number, number] => [p.d, q.d]))
  }
  out.spans = joined(out.spans)
  return out
}
