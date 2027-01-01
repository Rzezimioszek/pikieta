// Wykresy na obiektach: koło albo słupki z kilku wyrażeń. Opis zapisany w stylu i samo rysowanie na płótnie.

export interface ChartPart {
  expr: string
  label: string
  color: string
}
export interface ChartConf {
  on: boolean
  kind: 'pie' | 'bars'
  parts: ChartPart[]
  /** Średnica koła albo wysokość najwyższego słupka [px]. */
  size: number
  /** Koło: stała wielkość albo pole proporcjonalne do sumy. */
  bySum: boolean
  /** Wartość odpowiadająca wielkości `size`: suma (koło) albo pojedyncza wartość (słupki). */
  max: number
  /** Widoczne w skali 1:n i większej; 0 bez ograniczenia. */
  maxScale: number
}
export const MAX_PARTS = 12
export const newChart = (): ChartConf => ({ on: true, kind: 'pie', parts: [], size: 32, bySum: false, max: 0, maxScale: 0 })

/** Wykres z projektu: niepełny zostaje uzupełniony. */
export function readChart(v: unknown): ChartConf | undefined {
  if (!v || typeof v !== 'object') return undefined
  const x = v as Partial<ChartConf>
  const num = (n: unknown, alt: number, low: number, top: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(top, Math.max(low, n)) : alt)
  return {
    on: x.on !== false,
    kind: x.kind === 'bars' ? 'bars' : 'pie',
    parts: (Array.isArray(x.parts) ? x.parts : []).slice(0, MAX_PARTS).flatMap((p) => (typeof p?.expr === 'string' ? [{ expr: p.expr, label: String(p.label ?? ''), color: /^#[0-9a-f]{6}$/i.test(String(p.color)) ? p.color : '#64748b' }] : [])),
    size: num(x.size, 32, 4, 400),
    bySum: !!x.bySum,
    max: num(x.max, 0, 0, Infinity),
    maxScale: num(x.maxScale, 0, 0, Infinity),
  }
}
/** Wyrażenia wykresu dla silnika; puste, gdy nie ma czego liczyć. */
export const chartExprs = (c: ChartConf | undefined) => (c?.on ? c.parts.map((p) => p.expr.trim()).map((e) => e || null) : [])
/** Wyrażenie, którego największa wartość wyznacza skalę. */
export const scaleExpr = (c: ChartConf) =>
  c.kind === 'pie'
    ? c.parts.filter((p) => p.expr.trim()).map((p) => `CASE WHEN (${p.expr}) > 0 THEN (${p.expr}) ELSE 0 END`).join(' + ')
    : ''

const value = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
/** Największa wielkość wykresu obiektu [px]; 0, gdy nie ma czego rysować. */
export function chartSize(c: ChartConf, values: readonly unknown[]): number {
  if (c.kind === 'bars') return values.some((v) => value(v) !== 0) ? c.size : 0
  const sum = values.reduce((s: number, v) => s + Math.max(0, value(v)), 0)
  if (!(sum > 0)) return 0
  // Oko porównuje pola, a nie średnice.
  return c.bySum && c.max > 0 ? c.size * Math.sqrt(sum / c.max) : c.size
}
export const barWidth = (c: ChartConf) => Math.max(3, c.size / 6)

/** Rysuje wykres ze środkiem w (x, y); słupki stoją na tym punkcie. `k`: piksele płótna na piksel ekranu. */
export function drawChart(g: CanvasRenderingContext2D, x: number, y: number, c: ChartConf, values: readonly unknown[], k = 1) {
  const size = chartSize(c, values) * k
  if (!size) return
  g.save()
  g.lineWidth = Math.max(0.5, 0.8 * k)
  g.strokeStyle = '#ffffff'
  g.lineJoin = 'round'
  if (c.kind === 'pie') {
    const list = c.parts.map((p, i) => [p.color, Math.max(0, value(values[i]))] as const).filter(([, v]) => v > 0)
    const sum = list.reduce((s, [, v]) => s + v, 0)
    let from = -Math.PI / 2
    for (const [color, v] of list) {
      const to = from + (2 * Math.PI * v) / sum
      g.beginPath()
      // Jedna wartość: pełne koło bez promienia.
      if (list.length > 1) g.moveTo(x, y)
      g.arc(x, y, size / 2, from, to)
      g.closePath()
      g.fillStyle = color
      g.fill()
      g.stroke()
      from = to
    }
    g.beginPath()
    g.arc(x, y, size / 2, 0, 2 * Math.PI)
    g.strokeStyle = 'rgba(17, 24, 39, 0.7)'
    g.stroke()
  } else {
    const w = barWidth(c) * k
    const left = x - (w * c.parts.length) / 2
    const top = c.max > 0 ? c.max : Math.max(...values.map((v) => Math.abs(value(v))))
    c.parts.forEach((p, i) => {
      const h = (value(values[i]) / top) * c.size * k
      if (!h) return
      g.fillStyle = p.color
      g.fillRect(left + i * w, y - Math.max(0, h), w, Math.abs(h))
      g.strokeRect(left + i * w, y - Math.max(0, h), w, Math.abs(h))
    })
    g.strokeStyle = 'rgba(17, 24, 39, 0.8)'
    g.beginPath()
    g.moveTo(left - k, y)
    g.lineTo(left + w * c.parts.length + k, y)
    g.stroke()
  }
  g.restore()
}
