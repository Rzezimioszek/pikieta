// Siatka wysokości sceny 3D: wysokość w punkcie, trafienie promieniem i siatka z trójkątów warstwy.

export type P3 = [number, number, number]

/** Wysokości w węzłach regularnej siatki; wiersze od południa. `NaN`: brak danych. */
export interface HeightGrid {
  /** Prostokąt [zachód, południe, wschód, północ]. */
  bbox: number[]
  cols: number
  rows: number
  z: Float32Array
}

export function newGrid(bbox: number[], side: number): HeightGrid {
  const [w, h] = [bbox[2] - bbox[0], bbox[3] - bbox[1]]
  const step = Math.max(w, h) / (side - 1)
  const [cols, rows] = [Math.max(2, Math.round(w / step) + 1), Math.max(2, Math.round(h / step) + 1)]
  return { bbox, cols, rows, z: new Float32Array(cols * rows).fill(NaN) }
}

export const stepX = (g: HeightGrid) => (g.bbox[2] - g.bbox[0]) / (g.cols - 1)
export const stepY = (g: HeightGrid) => (g.bbox[3] - g.bbox[1]) / (g.rows - 1)

/** Zakres wysokości gotowej siatki: liczony raz, bo pyta o niego każdy ruch myszy. */
const spans = new WeakMap<HeightGrid, [number, number] | null>()

export function range(g: HeightGrid): [number, number] | null {
  let [lo, hi] = [Infinity, -Infinity]
  for (const v of g.z) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return lo <= hi ? [lo, hi] : null
}

/** Wysokość w punkcie na tych samych trójkątach, które widać; `NaN` poza siatką i w luce. */
export function heightAt(g: HeightGrid, e: number, n: number): number {
  const x = (e - g.bbox[0]) / stepX(g)
  const y = (n - g.bbox[1]) / stepY(g)
  if (!(x >= -1e-6 && y >= -1e-6 && x <= g.cols - 1 + 1e-6 && y <= g.rows - 1 + 1e-6)) return NaN
  const i = Math.min(g.cols - 2, Math.max(0, Math.floor(x)))
  const j = Math.min(g.rows - 2, Math.max(0, Math.floor(y)))
  const [u, v] = [x - i, y - j]
  const at = (a: number, b: number) => g.z[(j + b) * g.cols + i + a]
  const [a, d] = [at(0, 0), at(1, 1)]
  // Oczko dzieli przekątna od lewego dolnego do prawego górnego rogu.
  if (u >= v) {
    const b = at(1, 0)
    return a + u * (b - a) + v * (d - b)
  }
  const c = at(0, 1)
  return a + v * (c - a) + u * (d - c)
}

/** Pierwsze miejsce, w którym promień schodzi pod teren. */
export function hitTerrain(g: HeightGrid, from: P3, dir: P3): P3 | null {
  if (!spans.has(g)) spans.set(g, range(g))
  const r = spans.get(g)
  if (!r) return null
  // Część promienia w prostokącie siatki i w zakresie wysokości.
  let [t0, t1] = [0, Infinity]
  const slab = (o: number, d: number, lo: number, hi: number) => {
    if (Math.abs(d) < 1e-12) {
      if (o < lo || o > hi) t1 = -1
      return
    }
    const [a, b] = [(lo - o) / d, (hi - o) / d]
    t0 = Math.max(t0, Math.min(a, b))
    t1 = Math.min(t1, Math.max(a, b))
  }
  slab(from[0], dir[0], g.bbox[0], g.bbox[2])
  slab(from[1], dir[1], g.bbox[1], g.bbox[3])
  slab(from[2], dir[2], r[0] - 0.01, r[1] + 0.01)
  if (!(t1 >= t0)) return null
  const at = (t: number): P3 => [from[0] + t * dir[0], from[1] + t * dir[1], from[2] + t * dir[2]]
  const above = (t: number) => {
    const p = at(t)
    return p[2] - heightAt(g, p[0], p[1])
  }
  const flat = Math.hypot(dir[0], dir[1]) * (t1 - t0)
  const n = Math.min(20_000, Math.ceil(flat / (Math.min(stepX(g), stepY(g)) * 0.5)) + 1)
  let before = above(t0)
  for (let i = 1; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n
    const now = above(t)
    // Brak danych daje NaN: porównanie jest fałszywe i promień leci dalej przez lukę.
    if (before >= 0 && now <= 0) {
      let [a, b] = [t0 + ((t1 - t0) * (i - 1)) / n, t]
      for (let k = 0; k < 40; k++) {
        const m = (a + b) / 2
        if (above(m) >= 0) a = m
        else b = m
      }
      const p = at((a + b) / 2)
      return [p[0], p[1], heightAt(g, p[0], p[1])]
    }
    before = now
  }
  return null
}

/** Uzupełnia luki wysokością najbliższych znanych węzłów (dalekie tło sceny); bez żadnych danych wpisuje `flat`. */
export function fillGaps(g: HeightGrid, flat: number) {
  let front: number[] = []
  g.z.forEach((v, i) => Number.isFinite(v) && front.push(i))
  if (!front.length) return void g.z.fill(flat)
  while (front.length) {
    const next: number[] = []
    for (const i of front) {
      const [x, y] = [i % g.cols, Math.floor(i / g.cols)]
      for (const [a, b] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (a < 0 || b < 0 || a >= g.cols || b >= g.rows) continue
        const k = b * g.cols + a
        if (Number.isFinite(g.z[k])) continue
        g.z[k] = g.z[i]
        next.push(k)
      }
    }
    front = next
  }
}

/** Obszar sceny dla kamery: `null`, gdy bieżący wystarcza. `view`: szerokość i wysokość widoku [m]. */
export function nextBox(box: number[], center: [number, number], view: [number, number]): number[] | null {
  const [w, h] = [box[2] - box[0], box[3] - box[1]]
  const [dx, dy] = [Math.abs(center[0] - (box[0] + box[2]) / 2), Math.abs(center[1] - (box[1] + box[3]) / 2)]
  const side = Math.max(view[0], view[1])
  const small = Math.max(w, h) < side * 0.95
  // Z bliska obraz mapy rozmyłby się na wielkim obszarze.
  const large = Math.max(w, h) > side * 5
  if (!small && !large && dx < w * 0.3 && dy < h * 0.3) return null
  const [a, b] = [Math.min(60_000, Math.max(20, view[0] * 1.6)) / 2, Math.min(60_000, Math.max(20, view[1] * 1.6)) / 2]
  return [center[0] - a, center[1] - b, center[0] + a, center[1] + b]
}

/** Wpisuje do siatki trójkąty (po trzy wierzchołki); przy nakładaniu zostaje najwyższy. */
export function rasterize(g: HeightGrid, tri: ArrayLike<number>) {
  const [sx, sy] = [stepX(g), stepY(g)]
  for (let k = 0; k + 8 < tri.length; k += 9) {
    const [x1, y1, z1, x2, y2, z2, x3, y3, z3] = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => tri[k + i])
    const d = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3)
    // Ściana pionowa nie zajmuje miejsca w rzucie.
    if (Math.abs(d) < 1e-9) continue
    const i0 = Math.max(0, Math.ceil((Math.min(x1, x2, x3) - g.bbox[0]) / sx - 1e-6))
    const i1 = Math.min(g.cols - 1, Math.floor((Math.max(x1, x2, x3) - g.bbox[0]) / sx + 1e-6))
    const j0 = Math.max(0, Math.ceil((Math.min(y1, y2, y3) - g.bbox[1]) / sy - 1e-6))
    const j1 = Math.min(g.rows - 1, Math.floor((Math.max(y1, y2, y3) - g.bbox[1]) / sy + 1e-6))
    for (let j = j0; j <= j1; j++) {
      const y = g.bbox[1] + j * sy
      for (let i = i0; i <= i1; i++) {
        const x = g.bbox[0] + i * sx
        const a = ((y2 - y3) * (x - x3) + (x3 - x2) * (y - y3)) / d
        const b = ((y3 - y1) * (x - x3) + (x1 - x3) * (y - y3)) / d
        if (a < -1e-6 || b < -1e-6 || a + b > 1 + 1e-6) continue
        const z = a * z1 + b * z2 + (1 - a - b) * z3
        const at = j * g.cols + i
        if (!(g.z[at] >= z)) g.z[at] = z
      }
    }
  }
}

/** Dzieli łamaną tak, żeby szła po terenie, i dopisuje wysokości; `lift` podnosi ją nad powierzchnię. */
export function follow(g: HeightGrid, line: [number, number][], lift = 0): P3[] {
  const step = Math.min(stepX(g), stepY(g))
  const out: P3[] = []
  const add = (x: number, y: number) => {
    const z = heightAt(g, x, y)
    if (Number.isFinite(z)) out.push([x, y, z + lift])
  }
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]]
    const n = Math.min(2000, Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)))
    for (let k = 0; k < n; k++) add(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n)
  }
  const last = line[line.length - 1]
  if (last) add(last[0], last[1])
  return out
}
