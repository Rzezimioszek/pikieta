// Szybkie trafianie promieniem w trójkąty i punkty: siatka oczek w rzucie z góry. Promień odwiedza tylko oczka, nad
// którymi przechodzi, więc koszt nie rośnie z liczbą obiektów sceny. Współrzędne lokalne sceny, bez przewyższenia.

/** Promień: `t` liczy się wzdłuż `d`, które przy przewyższeniu 1 ma długość 1 (wtedy `t` to odległość). */
export interface Ray {
  o: [number, number, number]
  d: [number, number, number]
}

/** Równe oczka z listami numerów (kolejno, bez osobnych tablic na oczko). */
class Cells {
  readonly x0: number
  readonly y0: number
  readonly nx: number
  readonly ny: number
  readonly side: number
  readonly start: Uint32Array
  readonly items: Uint32Array
  readonly z0: number
  readonly z1: number

  /** `box(i)` wpisuje do `b` prostokąt i-tego elementu: x0, y0, x1, y1, z0, z1. */
  constructor(count: number, box: (i: number, b: Float64Array) => void, per: number) {
    const b = new Float64Array(6)
    let [x0, y0, x1, y1, z0, z1] = [Infinity, Infinity, -Infinity, -Infinity, Infinity, -Infinity]
    for (let i = 0; i < count; i++) {
      box(i, b)
      if (b[0] < x0) x0 = b[0]
      if (b[1] < y0) y0 = b[1]
      if (b[2] > x1) x1 = b[2]
      if (b[3] > y1) y1 = b[3]
      if (b[4] < z0) z0 = b[4]
      if (b[5] > z1) z1 = b[5]
    }
    const [w, h] = [Math.max(x1 - x0, 1e-3), Math.max(y1 - y0, 1e-3)]
    this.side = count ? Math.max(Math.sqrt((w * h * per) / count), Math.max(w, h) / 1024) : 1
    this.nx = count ? Math.floor(w / this.side) + 1 : 0
    this.ny = count ? Math.floor(h / this.side) + 1 : 0
    ;[this.x0, this.y0, this.z0, this.z1] = [x0, y0, z0, z1]
    const start = new Uint32Array(this.nx * this.ny + 1)
    const over = (f: (cell: number, i: number) => void) => {
      for (let i = 0; i < count; i++) {
        box(i, b)
        const [i0, i1] = [Math.floor((b[0] - x0) / this.side), Math.floor((b[2] - x0) / this.side)]
        const [j0, j1] = [Math.floor((b[1] - y0) / this.side), Math.floor((b[3] - y0) / this.side)]
        for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) f(j * this.nx + k, i)
      }
    }
    over((c) => start[c + 1]++)
    for (let c = 1; c < start.length; c++) start[c] += start[c - 1]
    const items = new Uint32Array(start[start.length - 1] ?? 0)
    const at = start.slice()
    over((c, i) => (items[at[c]++] = i))
    this.start = start
    this.items = items
  }

  /** Oczka na drodze promienia, od najbliższego; `visit` dostaje oczko i `t` wejścia, a `true` kończy. */
  walk({ o, d }: Ray, pad: number, visit: (i: number, j: number, t: number) => boolean) {
    if (!this.nx) return
    let [t0, t1] = [0, Infinity]
    const lo = [this.x0 - pad, this.y0 - pad, this.z0 - pad]
    const hi = [this.x0 + this.nx * this.side + pad, this.y0 + this.ny * this.side + pad, this.z1 + pad]
    for (let k = 0; k < 3; k++) {
      if (Math.abs(d[k]) < 1e-12) {
        if (o[k] < lo[k] || o[k] > hi[k]) return
        continue
      }
      const [a, b] = [(lo[k] - o[k]) / d[k], (hi[k] - o[k]) / d[k]]
      t0 = Math.max(t0, Math.min(a, b))
      t1 = Math.min(t1, Math.max(a, b))
    }
    if (t1 < t0) return
    const cell = (k: 0 | 1, t: number) => Math.floor((o[k] + t * d[k] - (k ? this.y0 : this.x0)) / this.side)
    let [i, j] = [cell(0, t0), cell(1, t0)]
    const [si, sj] = [Math.sign(d[0]), Math.sign(d[1])]
    const [di, dj] = [Math.abs(this.side / d[0]), Math.abs(this.side / d[1])]
    const next = (k: 0 | 1, c: number) => (Math.abs(d[k]) < 1e-12 ? Infinity : ((k ? this.y0 : this.x0) + (c + (d[k] > 0 ? 1 : 0)) * this.side - o[k]) / d[k])
    let [ti, tj] = [next(0, i), next(1, j)]
    let t = t0
    for (let n = 0; n < 8192 && t <= t1; n++) {
      if (visit(i, j, t)) return
      if (ti < tj) {
        t = ti
        ti += di
        i += si
      } else {
        t = tj
        tj += dj
        j += sj
      }
      if (!Number.isFinite(t)) return
    }
  }
}

/** Trójkąty: `pos` po trzy liczby na wierzchołek, `index` po trzy wierzchołki (bez niego kolejno). */
export class Triangles {
  private readonly cells: Cells
  private readonly pos: ArrayLike<number>
  private readonly index: ArrayLike<number> | null
  private readonly off: readonly number[]

  constructor(pos: ArrayLike<number>, index: ArrayLike<number> | null = null, off: readonly number[] = [0, 0, 0]) {
    this.pos = pos
    this.index = index
    this.off = off
    this.cells = new Cells(
      (index ?? pos).length / (index ? 3 : 9),
      (i, b) => {
        for (let k = 0; k < 3; k++) {
          const v = 3 * (index ? index[3 * i + k] : 3 * i + k)
          const [x, y, z] = [pos[v] + off[0], pos[v + 1] + off[1], pos[v + 2] + off[2]]
          if (!k || x < b[0]) b[0] = x
          if (!k || y < b[1]) b[1] = y
          if (!k || x > b[2]) b[2] = x
          if (!k || y > b[3]) b[3] = y
          if (!k || z < b[4]) b[4] = z
          if (!k || z > b[5]) b[5] = z
        }
      },
      2,
    )
  }

  /** Najbliższy trafiony trójkąt przed `far`. */
  hit(r: Ray, far = Infinity): { t: number; tri: number } | null {
    const { cells, pos, index, off } = this
    const { o, d } = r
    let [best, tri] = [far, -1]
    cells.walk(r, 0, (i, j, enter) => {
      if (enter > best) return true
      if (i < 0 || j < 0 || i >= cells.nx || j >= cells.ny) return false
      const c = j * cells.nx + i
      for (let k = cells.start[c]; k < cells.start[c + 1]; k++) {
        const f = cells.items[k]
        const [a, b, e] = index ? [3 * index[3 * f], 3 * index[3 * f + 1], 3 * index[3 * f + 2]] : [9 * f, 9 * f + 3, 9 * f + 6]
        const [ux, uy, uz] = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]]
        const [vx, vy, vz] = [pos[e] - pos[a], pos[e + 1] - pos[a + 1], pos[e + 2] - pos[a + 2]]
        const [px, py, pz] = [d[1] * vz - d[2] * vy, d[2] * vx - d[0] * vz, d[0] * vy - d[1] * vx]
        const det = ux * px + uy * py + uz * pz
        if (Math.abs(det) < 1e-14) continue
        const [sx, sy, sz] = [o[0] - pos[a] - off[0], o[1] - pos[a + 1] - off[1], o[2] - pos[a + 2] - off[2]]
        const u = (sx * px + sy * py + sz * pz) / det
        if (u < -1e-7 || u > 1 + 1e-7) continue
        const [qx, qy, qz] = [sy * uz - sz * uy, sz * ux - sx * uz, sx * uy - sy * ux]
        const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det
        if (v < -1e-7 || u + v > 1 + 1e-7) continue
        const t = (vx * qx + vy * qy + vz * qz) / det
        if (t > 1e-9 && t < best) [best, tri] = [t, f]
      }
      return false
    })
    return tri < 0 ? null : { t: best, tri }
  }
}

/** Punkty: trafiony jest ten przy promieniu, a z kilku bliższy kamery. */
export class Dots {
  private readonly cells: Cells
  private readonly pos: ArrayLike<number>

  constructor(pos: ArrayLike<number>) {
    this.pos = pos
    this.cells = new Cells(
      pos.length / 3,
      (i, b) => {
        b[0] = b[2] = pos[3 * i]
        b[1] = b[3] = pos[3 * i + 1]
        b[4] = b[5] = pos[3 * i + 2]
      },
      6,
    )
  }

  /** `cone`: promień trafienia na jednostkę odległości, `k`: przewyższenie. */
  hit(r: Ray, cone: number, k: number, far = Infinity): { t: number; index: number } | null {
    const { cells, pos } = this
    const { o, d } = r
    let [score, best, index] = [Infinity, 0, -1]
    // Najdalsze oczko decyduje o marginesie, o jaki promień może minąć prostokąt chmury.
    const reach = Math.hypot(o[0] - cells.x0 - (cells.nx * cells.side) / 2, o[1] - cells.y0 - (cells.ny * cells.side) / 2, (o[2] - (cells.z0 + cells.z1) / 2) * k) + (cells.nx + cells.ny) * cells.side
    cells.walk(r, Math.min(cone * reach, 50 * cells.side), (i, j, enter) => {
      if (enter > score) return true
      const w = Math.min(50, Math.ceil((cone * (enter + cells.side)) / cells.side))
      for (let y = Math.max(0, j - w); y <= Math.min(cells.ny - 1, j + w); y++)
        for (let x = Math.max(0, i - w); x <= Math.min(cells.nx - 1, i + w); x++) {
          const c = y * cells.nx + x
          for (let n = cells.start[c]; n < cells.start[c + 1]; n++) {
            const p = cells.items[n]
            const [ax, ay, az] = [pos[3 * p] - o[0], pos[3 * p + 1] - o[1], (pos[3 * p + 2] - o[2]) * k]
            const t = ax * d[0] + ay * d[1] + az * d[2] * k
            if (t <= 0 || t > far) continue
            const miss = Math.hypot(ax - t * d[0], ay - t * d[1], az - t * d[2] * k)
            // Punkt dalej od promienia przegrywa z trochę głębszym, ale lepiej wskazanym.
            if (miss <= cone * t && t + 8 * miss < score) [score, best, index] = [t + 8 * miss, t, p]
          }
        }
      return false
    })
    return index < 0 ? null : { t: best, index }
  }
}
