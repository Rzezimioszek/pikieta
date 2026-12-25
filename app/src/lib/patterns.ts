// Wzory symboli jako ścieżki SVG do próbek w legendzie, na ekranie i na wydruku.
import type { Hatch, Ticks } from './gmlstyle'

const n = (v: number) => String(Math.round(v * 100) / 100)

/** Szraf prostokąta `w` × `h` od punktu (x, y); `k`: jednostki rysunku na piksel stylu. Kropki to kreski zerowej długości. */
export function hatchPath(s: Omit<Hatch, 'color'>, x: number, y: number, w: number, h: number, k = 1): string {
  const gap = Math.max(1.5, s.gap * k)
  const a = (s.angle * Math.PI) / 180
  const u: [number, number] = [Math.cos(a), -Math.sin(a)]
  const v: [number, number] = [-u[1], u[0]]
  const reach = Math.hypot(w, h) / 2
  let out = ''
  const inside = (p: number, q: number) => Math.abs(p) <= w / 2 && Math.abs(q) <= h / 2
  if (s.kind === 'dots') {
    const m = Math.ceil(reach / gap)
    for (let i = -m; i <= m; i++)
      for (let j = -m; j <= m; j++) {
        const [p, q] = [i * gap * u[0] + j * gap * v[0], i * gap * u[1] + j * gap * v[1]]
        if (inside(p, q)) out += `M${n(x + w / 2 + p)} ${n(y + h / 2 + q)}h0`
      }
    return out
  }
  const bars = (d: [number, number], o: [number, number]) => {
    for (let i = -Math.ceil(reach / gap); i * gap <= reach; i++) {
      const [px, py] = [(i + 0.5) * gap * o[0], (i + 0.5) * gap * o[1]]
      // Obcięcie prostej do prostokąta.
      let [t0, t1] = [-reach * 2, reach * 2]
      for (const [p, dir, half] of [[px, d[0], w / 2], [py, d[1], h / 2]]) {
        if (Math.abs(dir) < 1e-9) {
          if (Math.abs(p) > half) t1 = -Infinity
          continue
        }
        const [a0, a1] = [(-half - p) / dir, (half - p) / dir]
        t0 = Math.max(t0, Math.min(a0, a1))
        t1 = Math.min(t1, Math.max(a0, a1))
      }
      if (t1 > t0) out += `M${n(x + w / 2 + px + t0 * d[0])} ${n(y + h / 2 + py + t0 * d[1])}L${n(x + w / 2 + px + t1 * d[0])} ${n(y + h / 2 + py + t1 * d[1])}`
    }
  }
  bars(u, v)
  if (s.kind === 'cross') bars(v, u)
  return out
}

/** Kreski w poprzek poziomej linii od (x, y) długości `w`. */
export function tickPath(t: Ticks, x: number, y: number, w: number, k = 1): string {
  const every = Math.max(1.2, t.every * k)
  let out = ''
  for (let i = 0; (i + 0.5) * every <= w; i++) {
    const len = t.length * k * (t.alternate && i % 2 ? 0.5 : 1)
    out += `M${n(x + (i + 0.5) * every)} ${n(y - (t.side <= 0 ? len : 0))}V${n(y + (t.side >= 0 ? len : 0))}`
  }
  return out
}
