// Pola, na które dzieli się obszar przy pobieraniu z usług: kwadraty o boku 2^l jednostek układu, każdy z czterech
// mniejszych. Pobrane pole zostaje zapamiętane, więc po przesunięciu mapy pobiera się tylko to, czego brakuje.
import type { Extent } from 'ol/extent'

export interface Cell {
  l: number
  x: number
  y: number
}
const key = (l: number, x: number, y: number) => `${l}/${x}/${y}`
export const cellKey = (c: Cell) => key(c.l, c.x, c.y)
export const cellExtent = ({ l, x, y }: Cell): Extent => {
  const s = 2 ** l
  return [x * s, y * s, (x + 1) * s, (y + 1) * s]
}
export const quarters = ({ l, x, y }: Cell): Cell[] => [0, 1, 2, 3].map((i) => ({ l: l - 1, x: 2 * x + (i & 1), y: 2 * y + (i >> 1) }))

/** Pola pokrywające zasięg: najwyżej `across` + 1 wzdłuż dłuższego boku. */
export function cellsOver(e: Extent, across: number): Cell[] {
  const l = Math.ceil(Math.log2(Math.max(e[2] - e[0], e[3] - e[1], 1e-9) / across))
  const s = 2 ** l
  const out: Cell[] = []
  for (let x = Math.floor(e[0] / s); x * s < e[2]; x++) for (let y = Math.floor(e[1] / s); y * s < e[3]; y++) out.push({ l, x, y })
  return out
}

/** Pobrane pola. */
export class Coverage {
  private done = new Set<string>()
  /** Pola większe od pobranych: mają pobraną tylko część. */
  private partial = new Set<string>()
  private top = -Infinity

  add(c: Cell) {
    this.done.add(cellKey(c))
    this.top = Math.max(this.top, c.l)
    let { l, x, y } = c
    for (let i = 0; i < 40; i++) {
      ;[l, x, y] = [l + 1, x >> 1, y >> 1]
      const k = key(l, x, y)
      if (this.partial.has(k)) break
      this.partial.add(k)
    }
  }
  get any() {
    return this.done.size > 0
  }
  clear() {
    this.done.clear()
    this.partial.clear()
    this.top = -Infinity
  }
  /** Zostawia tylko pola spełniające warunek. */
  keep(test: (c: Cell) => boolean) {
    const stay = [...this.done].map((k) => k.split('/').map(Number)).map(([l, x, y]) => ({ l, x, y })).filter(test)
    this.clear()
    stay.forEach((c) => this.add(c))
  }
  private inside({ l, x, y }: Cell): boolean {
    for (; l <= this.top; l++, x >>= 1, y >>= 1) if (this.done.has(key(l, x, y))) return true
    return false
  }
  /** Czego brakuje w polu: nic, całe pole albo jego części. */
  missing(c: Cell): Cell[] {
    if (this.inside(c)) return []
    return this.partial.has(cellKey(c)) ? quarters(c).flatMap((q) => this.missing(q)) : [c]
  }
}
