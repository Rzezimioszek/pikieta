// Przycinanie powierzchni z kafla wektorowego do jego ramki. Kafle mają zapas wokół ramki, więc bez przycięcia
// półprzezroczyste powierzchnie nakładałyby się na siebie na stykach, a granica zapasu byłaby rysowana jak obrys.

type Ring = number[][]
/** `[x0, y0, x1, y1]`. */
type Box = number[]

function cut(ring: Ring, axis: 0 | 1, at: number, keepLess: boolean): Ring {
  const out: Ring = []
  const inside = (p: number[]) => (keepLess ? p[axis] <= at : p[axis] >= at)
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    if (inside(a)) out.push(a)
    if (inside(a) !== inside(b)) {
      const t = (at - a[axis]) / (b[axis] - a[axis])
      // Współrzędna na krawędzi dokładnie równa ramce: po niej poznajemy odcinki, których nie rysujemy.
      out.push(axis === 0 ? [at, a[1] + (b[1] - a[1]) * t] : [a[0] + (b[0] - a[0]) * t, at])
    }
  }
  return out
}
function clipRing(closed: Ring, b: Box): Ring {
  let r = closed.slice(0, -1)
  const xs = r.map((p) => p[0])
  const ys = r.map((p) => p[1])
  if (Math.min(...xs) >= b[0] && Math.max(...xs) <= b[2] && Math.min(...ys) >= b[1] && Math.max(...ys) <= b[3]) return closed
  r = cut(cut(cut(cut(r, 0, b[0], false), 0, b[2], true), 1, b[1], false), 1, b[3], true)
  return r.length < 3 ? [] : [...r, r[0]]
}
/** Części powierzchni wewnątrz ramki. */
export function clipPolygons(polygons: Ring[][], box: Box): Ring[][] {
  return polygons
    .map((rings) => {
      const outer = clipRing(rings[0], box)
      return outer.length ? [outer, ...rings.slice(1).map((r) => clipRing(r, box)).filter((r) => r.length)] : []
    })
    .filter((p) => p.length)
}
/** Obrys powierzchni bez odcinków leżących na ramce. */
export function outlines(polygons: Ring[][], b: Box): Ring[] {
  const out: Ring[] = []
  const border = (p: number[], q: number[]) => (p[0] === q[0] && (p[0] === b[0] || p[0] === b[2])) || (p[1] === q[1] && (p[1] === b[1] || p[1] === b[3]))
  for (const ring of polygons.flat()) {
    let line: Ring = []
    for (let i = 0; i + 1 < ring.length; i++) {
      if (border(ring[i], ring[i + 1])) {
        if (line.length) out.push(line)
        line = []
      } else {
        if (!line.length) line.push(ring[i])
        line.push(ring[i + 1])
      }
    }
    if (line.length) out.push(line)
  }
  return out
}
