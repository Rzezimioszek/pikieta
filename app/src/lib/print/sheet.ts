// Arkusz wydruku jako SVG o rozmiarze w milimetrach: ten sam obraz w podglądzie i w PDF. Wszystkie teksty
// pochodzą od użytkownika albo z plików, więc przechodzą przez `esc`.
import { decimal, LOCALE, T } from '../i18n'
import { hatchPath, tickPath } from '../patterns'
import type { MapSymbol } from '../style'
import type { Drawing } from '../section/draw'
import { drawChart, type ChartRow } from './chart'
import type { Box, Item, Layout, LegendItem, MapItem, PointsItem, ReportItem, TableItem, TextItem } from './layout'

export const SANS = 'Pikieta Sans'
export const MONO = 'Pikieta Mono'
/** Punkt typograficzny w milimetrach. */
const PT = 25.4 / 72
const INK = '#111'

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const f = (v: number) => String(Math.round(v * 1000) / 1000)

/** Pozycja legendy: symbol warstwy albo nagłówek grupy. */
export interface LegendEntry {
  key: string
  label: string
  head?: boolean
  /** 1 punkt, 2 linia, 3 wielobok; bez symbolu, gdy brak. */
  kind?: number
  fill?: string | null
  fillOpacity?: number
  stroke?: string | null
  strokeOpacity?: number
  /** Grubość linii i średnica znaku w pikselach ekranu (1/96 cala). */
  width?: number
  dash?: number[]
  size?: number
  shape?: string
  /** Znak punktu jako obraz (`data:`). */
  image?: string
  hatch?: MapSymbol['hatch']
  casing?: MapSymbol['casing']
  ticks?: MapSymbol['ticks']
}

export interface PointRow {
  id: string
  x: string
  y: string
  h: string
  code: string
}
/** Kawałek raportu: wiersz tekstu albo rysunek (`<svg>` z naszego rdzenia) o rozmiarze w milimetrach. */
export type ReportBlock = { line: string } | { svg: string; w: number; h: number }

export interface Sheet {
  /** Środek i skala głównej mapy na tym arkuszu (seria); bez nich ustawienia elementu. */
  center?: [number, number]
  scale?: number
  vars: Record<string, string>
}
export interface Shot {
  href: string
  /** Rozmiar obrazu w terenie [m]: obraz bywa o ułamek piksela większy od ramki. */
  ground: [number, number]
}
export interface Data {
  vars: Record<string, string>
  legend: LegendEntry[]
  /** Legendy z własną kompozycją warstw, według identyfikatora elementu. */
  legends?: Record<string, LegendEntry[]>
  points: PointRow[]
  report: ReportBlock[]
  /** Wykresy i przekroje według identyfikatora elementu; tekst zamiast danych to powód, dla którego ich nie ma. */
  charts?: Record<string, ChartRow[] | string>
  sections?: Record<string, Drawing | string>
  /** Szerokość tekstu w milimetrach dla pisma o wysokości 1 mm. */
  measure: (text: string, bold: boolean) => number
}

export const mainMap = (l: Layout) => l.items.find((i): i is MapItem => i.type === 'map')

/** Środek i skala mapy na arkuszu: seria steruje pierwszą mapą. */
export function placed(l: Layout, m: MapItem, s: Sheet): { center: [number, number]; scale: number } {
  const main = m === mainMap(l)
  return { center: (main && s.center) || m.center || [0, 0], scale: (main && s.scale) || m.scale }
}

/** Obrót mapy w prawo [rad]. */
export const turnOf = (m: { turn?: number } | undefined) => ((m?.turn ?? 0) * Math.PI) / 200

export const fillVars = (text: string, vars: Record<string, string>) => text.replace(/\{([^{}]+)\}/g, (all, k: string) => vars[k.trim()] ?? all)

/** Zaokrągla do 1, 2 albo 5 razy potęga dziesięciu, w dół. */
function niceDown(v: number): number {
  const p = 10 ** Math.floor(Math.log10(v))
  return (v / p >= 5 ? 5 : v / p >= 2 ? 2 : 1) * p
}

/** Łamie tekst na wiersze mieszczące się w szerokości; zbyt długie słowo zostaje w jednym wierszu. */
function wrap(text: string, width: number, mm: number, bold: boolean, d: Data): string[] {
  return text.split('\n').flatMap((line) => {
    const out: string[] = []
    let now = ''
    for (const w of line.split(' ')) {
      const next = now ? `${now} ${w}` : w
      if (now && d.measure(next, bold) * mm > width) {
        out.push(now)
        now = w
      } else now = next
    }
    return [...out, now]
  })
}

const label = (x: number, y: number, t: string, mm: number, o: { bold?: boolean; anchor?: string; color?: string; halo?: boolean; rotate?: number; mono?: boolean } = {}) =>
  `<text x="${f(x)}" y="${f(y)}" font-family="${o.mono ? MONO : SANS}" font-size="${f(mm)}" fill="${o.color ?? INK}"${o.bold ? ' font-weight="700"' : ''}${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${
    o.halo ? ` stroke="#fff" stroke-width="${f(mm * 0.28)}" stroke-linejoin="round" paint-order="stroke"` : ''
  }${o.rotate ? ` transform="rotate(${o.rotate} ${f(x)} ${f(y)})"` : ''}${o.mono ? ' xml:space="preserve"' : ''}>${esc(t)}</text>`

// --- Elementy ---

function drawText(i: TextItem, vars: Record<string, string>, d: Data): string {
  const mm = i.size * PT
  const x = i.align === 'left' ? i.x : i.align === 'right' ? i.x + i.w : i.x + i.w / 2
  const anchor = { left: undefined, center: 'middle', right: 'end' }[i.align]
  // Pusta zmienna na początku (np. projekt bez nazwy) nie zostawia samego przecinka.
  const t = fillVars(i.text, vars).replace(/^[\s,]+/, '')
  return wrap(t, i.w, mm, i.bold, d)
    .map((l, k) => label(x, i.y + mm * (0.95 + 1.25 * k), l, mm, { bold: i.bold, anchor, color: i.color }))
    .join('')
}

function drawMap(l: Layout, m: MapItem, s: Sheet, shot: Shot | undefined, clip: string): string {
  const { center, scale } = placed(l, m, s)
  const k = 1000 / scale
  let out = `<clipPath id="${clip}"><rect x="${f(m.x)}" y="${f(m.y)}" width="${f(m.w)}" height="${f(m.h)}"/></clipPath><g clip-path="url(#${clip})">`
  out += `<rect x="${f(m.x)}" y="${f(m.y)}" width="${f(m.w)}" height="${f(m.h)}" fill="#fff"/>`
  const [cx, cy] = [m.x + m.w / 2, m.y + m.h / 2]
  if (shot) {
    const [w, h] = [shot.ground[0] * k, shot.ground[1] * k]
    out += `<image x="${f(cx - w / 2)}" y="${f(cy - h / 2)}" width="${f(w)}" height="${f(h)}" preserveAspectRatio="none" href="${esc(shot.href)}"/>`
  }
  if (m.grid !== 'none') {
    const step = m.step > 0 ? m.step : niceDown(scale / 10 + 1e-9)
    // Zbyt gęsta siatka zasłoniłaby mapę (i zawiesiła rysowanie).
    if (step * k >= 5) {
      const [c, s] = [Math.cos(turnOf(m)), Math.sin(turnOf(m))]
      const at = (e: number, n: number): [number, number] => {
        const [de, dn] = [(e - center[0]) * k, (n - center[1]) * k]
        return [cx + de * c + dn * s, cy - dn * c + de * s]
      }
      // Pół boku prostokąta w terenie, który obejmuje obróconą ramkę.
      const half = (m.w * Math.abs(c) + m.h * Math.abs(s)) / 2 / k
      const tall = (m.w * Math.abs(s) + m.h * Math.abs(c)) / 2 / k
      const list = (a: number, b: number) => Array.from({ length: Math.max(0, Math.floor(b / step) - Math.ceil(a / step) + 1) }, (_, i) => (Math.ceil(a / step) + i) * step)
      const es = list(center[0] - half, center[0] + half)
      const ns = list(center[1] - tall, center[1] + tall)
      const [north, east] = [
        [s, -c],
        [c, s],
      ]
      /** Odcinek prostej wewnątrz ramki. */
      const inside = ([x, y]: number[], [dx, dy]: number[]): [number, number][] | null => {
        let [a, b] = [-Infinity, Infinity]
        for (const [p, d, lo, hi] of [[x, dx, m.x, m.x + m.w], [y, dy, m.y, m.y + m.h]]) {
          if (Math.abs(d) < 1e-9) {
            if (p < lo || p > hi) return null
            continue
          }
          const [t0, t1] = [(lo - p) / d, (hi - p) / d]
          a = Math.max(a, Math.min(t0, t1))
          b = Math.min(b, Math.max(t0, t1))
        }
        return a < b ? [[x + a * dx, y + a * dy], [x + b * dx, y + b * dy]] : null
      }
      const lines = [...es.map((e) => ({ v: e, ends: inside(at(e, center[1]), north) })), ...ns.map((n) => ({ v: n, ends: inside(at(center[0], n), east) }))].filter((l) => l.ends) as { v: number; ends: [number, number][] }[]
      const path =
        m.grid === 'lines'
          ? lines.map(({ ends: [a, b] }) => `M${f(a[0])} ${f(a[1])}L${f(b[0])} ${f(b[1])}`).join('')
          : es
              .flatMap((e) => ns.map((n) => at(e, n)))
              .filter(([x, y]) => x > m.x - 2 && x < m.x + m.w + 2 && y > m.y - 2 && y < m.y + m.h + 2)
              .map(([x, y]) => [north, east].map(([dx, dy]) => `M${f(x - 2 * dx)} ${f(y - 2 * dy)}l${f(4 * dx)} ${f(4 * dy)}`).join(''))
              .join('')
      out += `<path d="${path}" stroke="${INK}" stroke-width="0.13" fill="none"${m.grid === 'lines' ? ' stroke-opacity="0.55"' : ''}/>`
      if (m.coords) {
        const show = (v: number) => v.toLocaleString(LOCALE, { maximumFractionDigits: 2 }).replace(/[\s ,](?=\d{3})/g, ' ')
        for (const { v, ends } of lines)
          for (const [p, q] of [ends, [ends[1], ends[0]]]) {
            const long = Math.hypot(q[0] - p[0], q[1] - p[1])
            const [dx, dy] = [(q[0] - p[0]) / long, (q[1] - p[1]) / long]
            const level = Math.abs(p[1] - m.y) < 1e-6 || Math.abs(p[1] - m.y - m.h) < 1e-6
            const first = level ? dy > 0 : dx > 0
            const way = Math.abs(level ? dy : dx)
            // Opis nie nachodzi na narożnik ramki ani nie leży wzdłuż jej boku.
            if (way < 0.35 || (level ? p[0] < m.x + 8 || p[0] > m.x + m.w - 8 : p[1] < m.y + 12 || p[1] > m.y + m.h - 12)) continue
            const t = (first ? 4.4 : 2.8) / way
            out += `<path d="M${f(p[0])} ${f(p[1])}l${f(2 * dx)} ${f(2 * dy)}" stroke="${INK}" stroke-width="0.2"/>`
            out += label(p[0] + dx * t, p[1] + dy * t, show(v), 2, { anchor: 'middle', halo: true, rotate: level ? undefined : -90 })
          }
      }
    }
  }
  return `${out}</g><rect x="${f(m.x)}" y="${f(m.y)}" width="${f(m.w)}" height="${f(m.h)}" fill="none" stroke="${INK}" stroke-width="0.35"/>`
}

function drawScalebar(b: Box, scale: number): string {
  const k = 1000 / scale
  const total = niceDown((b.w - 14) / k)
  if (!(total > 0) || !Number.isFinite(total)) return ''
  const km = total >= 2000
  const n = 4
  const w = (total / n) * k
  const [x, y] = [b.x + 2, b.y + 3.6]
  let out = ''
  for (let i = 0; i < n; i++) out += `<rect x="${f(x + i * w)}" y="${f(y)}" width="${f(w)}" height="1.4" fill="${i % 2 ? '#fff' : INK}" stroke="${INK}" stroke-width="0.2"/>`
  const show = (v: number) => decimal(Math.round((km ? v / 1000 : v) * 1000) / 1000)
  for (const i of [0, n / 2, n]) out += label(x + i * w, y - 0.9, i === n ? `${show(total)} ${km ? 'km' : 'm'}` : show((total / n) * i), 2.3, { anchor: i === n ? undefined : 'middle' }).replace(`x="${f(x + i * w)}"`, `x="${f(x + i * w - (i === n ? 1.2 : 0))}"`)
  return out + label(x, y + 4.4, `1:${scale.toLocaleString(LOCALE)}`, 2.6)
}

function drawNorth(b: Box): string {
  const [cx, w] = [b.x + b.w / 2, Math.min(b.w, b.h * 0.6)]
  const top = b.y + b.h * 0.28
  const base = b.y + b.h
  return (
    `<path d="M${f(cx)} ${f(top)}L${f(cx - w / 2)} ${f(base)}L${f(cx)} ${f(base - b.h * 0.18)}z" fill="${INK}"/>` +
    `<path d="M${f(cx)} ${f(top)}L${f(cx + w / 2)} ${f(base)}L${f(cx)} ${f(base - b.h * 0.18)}z" fill="#fff" stroke="${INK}" stroke-width="0.2" stroke-linejoin="round"/>` +
    label(cx, b.y + b.h * 0.22, 'N', b.h * 0.26, { bold: true, anchor: 'middle' })
  )
}

/** Znak legendy w prostokącie 7 × 4 mm, w grubościach jak na mapie. */
export function swatch(e: LegendEntry, x: number, y: number): string {
  const px = 25.4 / 96
  const w = Math.min(1.2, (e.width ?? 1) * px)
  const paint = `fill="${e.kind === 2 ? 'none' : esc(e.fill ?? 'none')}" fill-opacity="${e.fillOpacity ?? 1}" stroke="${esc(e.stroke ?? 'none')}" stroke-opacity="${e.strokeOpacity ?? 1}" stroke-width="${f(w)}"`
  const dash = e.dash?.length && e.kind !== 1 ? ` stroke-dasharray="${e.dash.map((v) => f(v * px)).join(' ')}"` : ''
  if (e.kind === 2) {
    const under = e.casing ? `<path d="M${f(x)} ${f(y + 2)}h7" fill="none" stroke="${esc(e.casing.color)}" stroke-width="${f(w + 2 * e.casing.width * px)}"/>` : ''
    const ticks = e.ticks ? `<path d="${tickPath({ ...e.ticks, length: Math.min(7, e.ticks.length) }, x, y + 2, 7, px)}" fill="none" stroke="${esc(e.stroke ?? 'none')}" stroke-width="${f(e.ticks.width * px)}"/>` : ''
    return `${under}<path d="M${f(x)} ${f(y + 2)}h7" ${paint}${dash}/>${ticks}`
  }
  if (e.hatch && e.kind !== 1) {
    const box = `x="${f(x)}" y="${f(y + 0.2)}" width="7" height="3.6"`
    const hatch = `<path d="${hatchPath(e.hatch, x, y + 0.2, 7, 3.6, px)}" fill="none" stroke="${esc(e.hatch.color)}" stroke-width="${f(e.hatch.width * px)}"${e.hatch.kind === 'dots' ? ' stroke-linecap="round"' : ''}/>`
    return `<rect ${box} fill="${esc(e.fill ?? 'none')}" fill-opacity="${e.fillOpacity ?? 1}"/>${hatch}<rect ${box} fill="none" stroke="${esc(e.stroke ?? 'none')}" stroke-width="${f(w)}"${dash}/>`
  }
  if (e.kind !== 1) return `<rect x="${f(x)}" y="${f(y + 0.2)}" width="7" height="3.6" ${paint}${dash}/>`
  const [cx, cy, r] = [x + 3.5, y + 2, Math.min(1.9, Math.max(0.4, ((e.size ?? 6) / 2) * px))]
  if (e.image) {
    const half = Math.min(2.2, Math.max(1.2, ((e.size ?? 16) / 2) * px))
    return `<image x="${f(cx - half)}" y="${f(cy - half)}" width="${f(2 * half)}" height="${f(2 * half)}" href="${esc(e.image)}"/>`
  }
  const poly = (p: number[][], open = false) => `<path d="M${p.map(([a, b]) => `${f(cx + a * r)} ${f(cy + b * r)}`).join('L')}${open ? '' : 'z'}" ${paint}/>`
  switch (e.shape) {
    case 'square':
      return poly([[-0.88, -0.88], [0.88, -0.88], [0.88, 0.88], [-0.88, 0.88]])
    case 'diamond':
      return poly([[0, -1.2], [1.2, 0], [0, 1.2], [-1.2, 0]])
    case 'triangle':
      return poly([[0, -1.1], [1, 0.7], [-1, 0.7]])
    case 'cross':
      return poly([[0, -1], [0, 1]], true) + poly([[-1, 0], [1, 0]], true)
    case 'x':
      return poly([[-0.7, -0.7], [0.7, 0.7]], true) + poly([[0.7, -0.7], [-0.7, 0.7]], true)
    default:
      return `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" ${paint}/>`
  }
}

/** Legenda; drugi wynik: ile pozycji się nie zmieściło. */
export function drawLegend(i: LegendItem, d: Data): [string, number] {
  const mm = i.size * PT
  const row = Math.max(4.8, mm * 1.5)
  const colW = i.w / i.columns
  let out = ''
  let top = i.y
  if (i.title) {
    out += label(i.x, i.y + mm * 1.3, i.title, mm * 1.25, { bold: true })
    top += mm * 2.1
  }
  let [col, y, lost] = [0, top, 0]
  for (const e of (d.legends?.[i.id] ?? d.legend).filter((x) => !i.hidden.includes(x.key))) {
    const indent = e.kind ? 9 : 0
    const lines = wrap(e.label, colW - indent - 2, mm, !!e.head, d)
    const h = Math.max(row, lines.length * mm * 1.2 + 0.8)
    if (y + h > i.y + i.h + 0.01 && y > top) {
      col++
      y = top
    }
    if (col >= i.columns || y + h > i.y + i.h + 0.01) {
      lost++
      continue
    }
    const x = i.x + col * colW
    if (e.kind) out += swatch(e, x, y + (row - 4) / 2)
    lines.forEach((t, k) => (out += label(x + indent, y + row / 2 + mm * (0.35 + 1.2 * k), t, mm, { bold: e.head })))
    y += h
  }
  return [out, lost]
}

function drawTable(i: TableItem, vars: Record<string, string>, d: Data): string {
  const rows = Math.max(1, Math.ceil(i.cells.length / i.columns))
  const [cw, ch] = [i.w / i.columns, i.h / rows]
  const small = Math.min(2.1, ch * 0.28)
  let out = ''
  i.cells.forEach((c, k) => {
    const [x, y] = [i.x + (k % i.columns) * cw, i.y + Math.floor(k / i.columns) * ch]
    const value = fillVars(c.value, vars)
    // Za długa wartość zmniejsza się, żeby nie wyszła poza pole.
    const want = Math.min(3.2, ch * (c.label ? 0.42 : 0.55))
    const size = Math.min(want, (cw - 3) / Math.max(1e-6, d.measure(value, false)))
    if (c.label) out += label(x + 1.5, y + small * 1.25, c.label, small, { color: '#555' })
    out += label(x + 1.5, c.label ? y + ch - Math.max(0.9, (ch - small * 1.3 - size) / 2) : y + ch / 2 + size * 0.35, value, size)
  })
  const lines = Array.from({ length: rows - 1 }, (_, r) => `M${f(i.x)} ${f(i.y + (r + 1) * ch)}h${f(i.w)}`).join('') + Array.from({ length: i.columns - 1 }, (_, c) => `M${f(i.x + (c + 1) * cw)} ${f(i.y)}v${f(i.h)}`).join('')
  return `${out}<rect x="${f(i.x)}" y="${f(i.y)}" width="${f(i.w)}" height="${f(i.h)}" fill="none" stroke="${INK}" stroke-width="0.35"/>${lines ? `<path d="${lines}" stroke="${INK}" stroke-width="0.18"/>` : ''}`
}

// --- Elementy przechodzące na następne strony ---

/** Strony dalszego ciągu: cały arkusz bez marginesów i miejsca na numer strony. */
const follow = (l: Layout): Box => ({ x: 15, y: 15, w: l.width - 30, h: l.height - 33 })

function pointPages(i: PointsItem, l: Layout, d: Data): string[] {
  const mm = i.size * PT
  const rowH = mm * 1.55
  const head = [T('Nr'), 'X', 'Y', 'H', T('Kod')]
  const share = [0.2, 0.24, 0.24, 0.14, 0.18]
  const out: string[] = []
  let at = 0
  do {
    const b: Box = out.length ? follow(l) : i
    const colW = (b.w - 4 * (i.columns - 1)) / i.columns
    const rows = Math.max(1, Math.floor(b.h / rowH) - 1)
    let s = ''
    for (let c = 0; c < i.columns && (at < d.points.length || c === 0); c++) {
      const x0 = b.x + c * (colW + 4)
      const list = d.points.slice(at, at + rows)
      at += list.length
      const edge = share.map((_, k) => x0 + colW * share.slice(0, k).reduce((a, v) => a + v, 0))
      const line = (cells: string[], y: number, bold: boolean) =>
        cells
          .map((t, k) => {
            const right = k > 0 && k < 4
            const w = colW * share[k] - 2
            const size = Math.min(mm, w / Math.max(1e-6, d.measure(t, bold)))
            return t ? label(right ? edge[k] + colW * share[k] - 1 : edge[k] + 1, y + rowH * 0.7, t, size, { bold, anchor: right ? 'end' : undefined }) : ''
          })
          .join('')
      const h = (list.length + 1) * rowH
      s += `<rect x="${f(x0)}" y="${f(b.y)}" width="${f(colW)}" height="${f(rowH)}" fill="#e8e8e8"/>` + line(head, b.y, true)
      list.forEach((p, r) => (s += line([p.id, p.x, p.y, p.h, p.code], b.y + (r + 1) * rowH, false)))
      s += `<path d="${list.map((_, r) => `M${f(x0)} ${f(b.y + (r + 1) * rowH)}h${f(colW)}`).join('')}${edge.slice(1).map((e) => `M${f(e)} ${f(b.y)}v${f(h)}`).join('')}" stroke="${INK}" stroke-width="0.12" stroke-opacity="0.6" fill="none"/>`
      s += `<rect x="${f(x0)}" y="${f(b.y)}" width="${f(colW)}" height="${f(h)}" fill="none" stroke="${INK}" stroke-width="0.25"/>`
    }
    out.push(s)
  } while (at < d.points.length && out.length < MAX_PAGES)
  return out
}

function reportPages(i: ReportItem, l: Layout, d: Data): string[] {
  const mm = i.size * PT
  const [lineH, charW] = [mm * 1.32, mm * 0.602]
  const out: string[] = []
  let s = ''
  let b: Box = i
  let y = 0
  const turn = () => {
    out.push(s)
    s = ''
    b = follow(l)
    y = 0
  }
  for (const block of d.report) {
    if (out.length >= MAX_PAGES) break
    if ('svg' in block) {
      const k = Math.min(1, b.w / block.w, b.h / block.h)
      const h = block.h * k
      if (y > 0 && y + h > b.h) turn()
      s += `<svg x="${f(b.x)}" y="${f(b.y + y)}" width="${f(block.w * k)}" height="${f(h)}" viewBox="0 0 ${f(block.w)} ${f(block.h)}">${block.svg}</svg>`
      y += h + lineH
      continue
    }
    const max = Math.max(10, Math.floor(b.w / charW))
    const chunks = block.line.length ? (block.line.match(new RegExp(`.{1,${max}}`, 'gu')) ?? ['']) : ['']
    for (const t of chunks) {
      if (y + lineH > b.h) turn()
      if (t.trim()) s += label(b.x, b.y + y + mm, t, mm, { mono: true })
      y += lineH
    }
  }
  out.push(s)
  return out
}

/** Najwięcej stron jednego wydruku. */
export const MAX_PAGES = 500

export interface Page {
  sheet: Sheet
  /** Strona dalszego ciągu wykazu albo raportu: bez pozostałych elementów. */
  rest: number
}

/** Strony wydruku: arkusze serii, a po nich dalsze strony wykazów i raportu. */
export function pagesOf(l: Layout, sheets: Sheet[], d: Data): Page[] {
  const extra = Math.max(0, ...l.items.map((i) => (i.type === 'points' ? pointPages(i, l, d).length - 1 : i.type === 'report' ? reportPages(i, l, d).length - 1 : 0)))
  const last = sheets.at(-1) ?? { vars: {} }
  return [...sheets.map((sheet) => ({ sheet, rest: 0 })), ...Array.from({ length: extra }, (_, k) => ({ sheet: last, rest: k + 1 }))].slice(0, MAX_PAGES)
}

/** Rysuje stronę `index`; `shots` to obrazy map według identyfikatora elementu. */
export function drawPage(l: Layout, pages: Page[], index: number, d: Data, shots: Record<string, Shot | undefined>): string {
  const p = pages[index]
  const main = mainMap(l)
  const scale = main ? placed(l, main, p.sheet).scale : 0
  const vars = { ...d.vars, ...p.sheet.vars, arkusz: String(index + 1), arkuszy: String(pages.length), skala: scale ? `1:${scale.toLocaleString(LOCALE)}` : '' }
  const draw = (i: Item): string => {
    if (i.type === 'points') return pointPages(i, l, d)[p.rest] ?? ''
    if (i.type === 'report') return reportPages(i, l, d)[p.rest] ?? ''
    if (p.rest) return ''
    switch (i.type) {
      case 'map':
        return drawMap(l, i, p.sheet, shots[i.id], `c${index}-${esc(i.id)}`)
      case 'text':
        return drawText(i, vars, d)
      case 'legend':
        return drawLegend(i, d)[0]
      case 'table':
        return drawTable(i, vars, d)
      case 'scalebar':
        return scale ? drawScalebar(i, scale) : ''
      case 'north':
        return main?.turn ? `<g transform="rotate(${f(main.turn * 0.9)} ${f(i.x + i.w / 2)} ${f(i.y + i.h / 2)})">${drawNorth(i)}</g>` : drawNorth(i)
      case 'chart':
        return drawChart(i, d.charts?.[i.id], label, d.measure)
      case 'section': {
        const s = d.sections?.[i.id]
        if (typeof s !== 'object') return label(i.x, i.y + 3, s ?? T('Przekrój: wczytywanie…'), 2.8, { color: '#555' })
        // Skala rysunku jest dokładna, więc za duży przekrój jest przycięty, a nie zmniejszony.
        return `<svg x="${f(i.x)}" y="${f(i.y)}" width="${f(Math.min(i.w, s.w))}" height="${f(Math.min(i.h, s.h))}" viewBox="0 0 ${f(Math.min(i.w, s.w))} ${f(Math.min(i.h, s.h))}">${s.body}</svg>`
      }
      case 'image':
        return i.data ? `<image x="${f(i.x)}" y="${f(i.y)}" width="${f(i.w)}" height="${f(i.h)}" href="${esc(i.data)}"/>` : ''
      case 'frame':
        return `<rect x="${f(i.x)}" y="${f(i.y)}" width="${f(i.w)}" height="${f(i.h)}" fill="none" stroke="${INK}" stroke-width="0.35"/>`
    }
  }
  const number = p.rest ? label(l.width - 15, l.height - 10, T('Strona {0} z {1}', vars.arkusz, vars.arkuszy), 2.8, { anchor: 'end' }) : ''
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${f(l.width)}mm" height="${f(l.height)}mm" viewBox="0 0 ${f(l.width)} ${f(l.height)}">` +
    `<rect width="${f(l.width)}" height="${f(l.height)}" fill="#fff"/>${l.items.map(draw).join('')}${number}</svg>`
  )
}
