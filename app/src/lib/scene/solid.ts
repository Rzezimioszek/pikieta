// Obiekty z wysokościami: odczyt bufora silnika (`pikieta-data::solid::buffer`), podział ścian na trójkąty
// i bryły z obrysów.
import earcut from 'earcut'
import type { P3 } from './terrain'

export type Shape = { t: 'point'; p: P3 } | { t: 'line'; p: P3[] } | { t: 'polygon'; rings: P3[][] }
export interface Body {
  /** Numer obiektu w warstwie i klasa. */
  n: number
  cls: number
  shapes: Shape[]
}

export function decodeSolid(buf: ArrayBuffer): { bodies: Body[]; skipped: number } {
  const [count, nOps, nCoords, skipped] = new Uint32Array(buf, 0, 4)
  const xyz = new Float64Array(buf, 16, nCoords)
  const ops = new Uint32Array(buf, 16 + nCoords * 8, nOps)
  const tail = new Uint32Array(buf, 16 + nCoords * 8 + nOps * 4, 2 * count)
  const span = (c: number, n: number): P3[] => Array.from({ length: n }, (_, k): P3 => [xyz[3 * (c + k)], xyz[3 * (c + k) + 1], xyz[3 * (c + k) + 2]])
  const bodies: Body[] = []
  let at = 0
  for (let i = 0; i < count; i++) {
    const shapes: Shape[] = []
    const parts = ops[at++]
    for (let p = 0; p < parts; p++) {
      const kind = ops[at++]
      if (kind === 1) shapes.push({ t: 'point', p: span(ops[at++], 1)[0] })
      else if (kind === 2) {
        shapes.push({ t: 'line', p: span(ops[at], ops[at + 1]) })
        at += 2
      } else {
        const r = ops[at++]
        const rings: P3[][] = []
        for (let k = 0; k < r; k++, at += 2) rings.push(span(ops[at], ops[at + 1]))
        shapes.push({ t: 'polygon', rings })
      }
    }
    bodies.push({ n: tail[i], cls: tail[count + i], shapes })
  }
  return { bodies, skipped }
}

/** Trójkąty ściany w dowolnym położeniu (współrzędne po kolei). */
export function triangulate(rings: P3[][]): number[] {
  const open = rings.map((r) => r.slice(0, -1)).filter((r) => r.length > 2)
  const o = open[0]?.[0]
  if (!o) return []
  // Normalna (Newell) wybiera płaszczyznę układu, na której ściana ma największe pole.
  const n = [0, 0, 0]
  const r = open[0]
  for (let i = 0; i < r.length; i++) {
    const [a, b] = [r[i], r[(i + 1) % r.length]]
    n[0] += (a[1] - b[1]) * (a[2] + b[2] - 2 * o[2])
    n[1] += (a[2] - b[2]) * (a[0] + b[0] - 2 * o[0])
    n[2] += (a[0] - b[0]) * (a[1] + b[1] - 2 * o[1])
  }
  const [x, y, z] = n.map(Math.abs)
  const [u, v] = z >= x && z >= y ? [0, 1] : x >= y ? [1, 2] : [0, 2]
  const flat: number[] = []
  const holes: number[] = []
  const all: P3[] = []
  for (const [k, ring] of open.entries()) {
    if (k) holes.push(all.length)
    for (const p of ring) {
      all.push(p)
      flat.push(p[u] - o[u], p[v] - o[v])
    }
  }
  return earcut(flat, holes).flatMap((i) => all[i])
}

/** Bryła z obrysu: ściany, dach i podłoga. */
export function block(rings: P3[][], low: number, high: number): Shape[] {
  const level = (z: number) => rings.map((r) => r.map((p): P3 => [p[0], p[1], z]))
  const out: Shape[] = [
    { t: 'polygon', rings: level(low) },
    { t: 'polygon', rings: level(high) },
  ]
  for (const r of rings) {
    for (let i = 0; i + 1 < r.length; i++) {
      const [a, b] = [r[i], r[i + 1]]
      out.push({
        t: 'polygon',
        rings: [
          [
            [a[0], a[1], low],
            [b[0], b[1], low],
            [b[0], b[1], high],
            [a[0], a[1], high],
            [a[0], a[1], low],
          ],
        ],
      })
    }
  }
  return out
}
