// Rysunek przekroju w milimetrach papieru: ten sam na ekranie, w pliku i na arkuszu wydruku.
import { T } from '../i18n'

export interface Section {
  length: number
  /** Wierzchołki osi: miara bieżąca i nazwa. */
  nodes: { d: number; name: string }[]
  /** Linie terenu z rastrów; pierwsza podaje rzędne w tabelce. */
  terrain: { name: string; color: string; line: { d: number; h: number }[] }[]
  points: { d: number; z: number; color: string }[]
  /** Ściany i dachy obiektów z wysokościami. */
  faces: { a: { d: number; z: number }; b: { d: number; z: number }; color: string }[]
  /** Przecięte przewody i obiekty punktowe; `guess`: bez rzędnej, narysowane na terenie. */
  marks: { d: number; z: number; top?: number; color: string; text: string; guess: boolean }[]
  /** Warstwy bez wysokości jako wiersze tabelki. */
  strips: { name: string; spans: { from: number; to: number; text: string; color: string }[] }[]
}
export interface Scales {
  /** Mianowniki skali poziomej i pionowej; 0: dobrane. */
  h: number
  v: number
  /** Szerokość, do której dobiera się skalę [mm]. */
  width?: number
}

const NICE = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10_000, 20_000, 25_000, 50_000, 100_000, 200_000, 500_000]
/** Najmniejszy ładny mianownik skali nie mniejszy niż `v`. */
export const niceScale = (v: number) => NICE.find((n) => n >= v) ?? Math.ceil(v / 1e6) * 1e6
const step = (v: number) => {
  const p = 10 ** Math.floor(Math.log10(v))
  return [1, 2, 5, 10].find((k) => k * p >= v * 0.999)! * p
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const n = (v: number) => String(Math.round(v * 100) / 100)
const h2 = (v: number) => v.toFixed(2)

const HEAD = 27
const ROW = 7
const INK = '#111'
const FONT = 'font-family="Pikieta Sans, sans-serif"'
const text = (x: number, y: number, t: string, size = 2.4, o: { anchor?: string; turn?: number; color?: string; bold?: boolean } = {}) =>
  `<text x="${n(x)}" y="${n(y)}" font-size="${size}" fill="${o.color ?? INK}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.bold ? ' font-weight="700"' : ''}${o.turn ? ` transform="rotate(${o.turn} ${n(x)} ${n(y)})"` : ''}>${esc(t)}</text>`
const line = (x1: number, y1: number, x2: number, y2: number, w = 0.13, color = INK, dash = '') =>
  `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${color}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`

/** Wysokość z linii terenu w miejscu `d`; `NaN` w przerwie. */
export function heightOn(l: { d: number; h: number }[], d: number): number {
  let [a, b] = [0, l.length - 1]
  if (b < 0 || d < l[0].d - 1e-6 || d > l[b].d + 1e-6) return NaN
  while (b - a > 1) {
    const m = (a + b) >> 1
    if (l[m].d <= d) a = m
    else b = m
  }
  const t = l[b].d > l[a].d ? (d - l[a].d) / (l[b].d - l[a].d) : 0
  return t < 1e-9 ? l[a].h : t > 1 - 1e-9 ? l[b].h : l[a].h + t * (l[b].h - l[a].h)
}

export interface Drawing {
  /** Treść bez znacznika `svg`, w milimetrach. */
  body: string
  w: number
  h: number
  scale: { h: number; v: number }
}

/** Rysuje przekrój; `null`, gdy nic nie ma wysokości. */
export function drawSection(s: Section, o: Scales): Drawing | null {
  const all: number[] = []
  for (const t of s.terrain) for (const p of t.line) if (Number.isFinite(p.h)) all.push(p.h)
  for (const p of s.points) all.push(p.z)
  for (const f of s.faces) all.push(f.a.z, f.b.z)
  for (const m of s.marks) if (Number.isFinite(m.z)) all.push(m.z, m.top ?? m.z)
  if (!all.length || !(s.length > 0)) return null
  let [lo, hi] = [Infinity, -Infinity]
  for (const v of all) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)]

  const room = Math.max(40, (o.width ?? 250) - HEAD - 6)
  const H = o.h || niceScale((s.length * 1000) / room)
  const V = o.v || niceScale((Math.max(hi - lo, 0.2) * 1000) / 60)
  const unit = step(((V * 10) / 1000) * 0.8)
  // Poziom porównawczy: pełna wartość poniżej najniższego miejsca.
  const base = Math.floor((lo - unit * 0.25) / unit) * unit
  const top = Math.ceil((hi + unit * 0.1) / unit) * unit
  const [w, high] = [(s.length * 1000) / H, ((top - base) * 1000) / V]
  const labels = s.marks.length ? Math.min(60, 7 + 1.25 * Math.max(...s.marks.map((m) => m.text.length))) : 4
  const y0 = 8 + labels + high
  const x = (d: number) => HEAD + (d * 1000) / H
  const y = (z: number) => y0 - ((z - base) * 1000) / V
  const out: string[] = []

  // Siatka poziomów.
  const digits = unit < 0.1 ? 2 : unit < 1 ? 1 : 0
  for (let z = base; z <= top + unit / 100; z += unit) {
    out.push(line(HEAD, y(z), HEAD + w, y(z), 0.08, '#999'), text(HEAD - 1.5, y(z) + 0.8, z.toFixed(digits), 2.2, { anchor: 'end' }))
  }
  out.push(line(HEAD, y(top), HEAD, y0, 0.25))

  // Chmura: jeden punkt na komórkę 0,25 mm, bo więcej i tak zlewa się na papierze.
  const seen = new Set<number>()
  const dots = new Map<string, string>()
  for (const p of s.points) {
    const [px, py] = [Math.round(x(p.d) * 4), Math.round(y(p.z) * 4)]
    const key = py * 100_003 + px
    if (seen.has(key)) continue
    seen.add(key)
    dots.set(p.color, (dots.get(p.color) ?? '') + `M${px / 4} ${py / 4}h0`)
  }
  for (const [c, d] of dots) out.push(`<path d="${d}" stroke="${c}" stroke-width="0.35" stroke-linecap="round" fill="none"/>`)

  const faces = new Map<string, string>()
  for (const f of s.faces) faces.set(f.color, (faces.get(f.color) ?? '') + `M${n(x(f.a.d))} ${n(y(f.a.z))}L${n(x(f.b.d))} ${n(y(f.b.z))}`)
  for (const [c, d] of faces) out.push(`<path d="${d}" stroke="${c}" stroke-width="0.35" stroke-linecap="round" fill="none"/>`)

  s.terrain.forEach((t, i) => {
    let d = ''
    let pen = false
    for (const p of t.line) {
      if (!Number.isFinite(p.h)) pen = false
      else {
        d += `${pen ? 'L' : 'M'}${n(x(p.d))} ${n(y(p.h))}`
        pen = true
      }
    }
    if (d) out.push(`<path d="${d}" stroke="${t.color}" stroke-width="${i ? 0.25 : 0.45}" fill="none" stroke-linejoin="round"/>`)
  })

  // Przecięte obiekty: kółko na rzędnej i opis pionowo u góry, rozsunięte, żeby się nie nakładały.
  const marks = [...s.marks].sort((a, b) => a.d - b.d)
  const GAP = 3.1
  const places = marks.map((m) => x(m.d))
  for (let i = 1; i < places.length; i++) places[i] = Math.max(places[i], places[i - 1] + GAP)
  const over = (places.at(-1) ?? 0) - Math.max(HEAD + w, x(marks.at(-1)?.d ?? 0))
  if (over > 0) for (let i = places.length - 1, most = places[i] - over; i >= 0; i--, most -= GAP) places[i] = Math.min(places[i], most)
  marks.forEach((m, i) => {
    const [px, py] = [x(m.d), y(Number.isFinite(m.z) ? m.z : base)]
    const up = 8 + labels - 1
    out.push(line(px, py, px, up, 0.1, m.color, m.guess ? '0.8 0.8' : ''), line(px, up, places[i], up - 2, 0.1, m.color))
    if (m.top !== undefined) out.push(line(px, py, px, y(m.top), 0.6, m.color))
    out.push(`<circle cx="${n(px)}" cy="${n(py)}" r="0.8" fill="${m.guess ? '#fff' : m.color}" stroke="${m.color}" stroke-width="0.25"/>`)
    out.push(text(places[i] + 0.8, up - 2.6, m.text, 2.2, { turn: -90, color: INK }))
  })

  // Tabelka pod rysunkiem.
  out.push(text(2, y0 - 1.2, T('PP {0}', h2(base)), 2.4, { bold: true }))
  let yr = y0
  const right = HEAD + w
  const row = (title: string, height: number) => {
    out.push(line(1, yr, right, yr, 0.18), text(2, yr + height / 2 + 0.9, title, 2.2))
    yr += height
  }
  // Opisywane miejsca: wierzchołki osi i co okrągłą odległość, nie bliżej niż 4 mm od siebie.
  const each = step(((H * 12) / 1000) * 0.9)
  const stops = s.nodes.map((k) => k.d)
  for (let d = 0; d <= s.length + 1e-6; d += each) if (stops.every((q) => Math.abs(q - d) * 1000 > 4 * H)) stops.push(d)
  stops.sort((a, b) => a - b)
  const ground = s.terrain[0]?.line ?? []
  const start = yr
  row(T('Rzędna terenu'), 12)
  for (const d of stops) {
    const z = heightOn(ground, d)
    if (Number.isFinite(z)) out.push(line(x(d), y(z), x(d), y0, 0.08, '#777'))
    out.push(text(x(d) + (d < s.length / 2 ? 2.2 : -0.6), start + 11, Number.isFinite(z) ? h2(z) : '—', 2.2, { turn: -90 }))
  }
  row(T('Odległość'), ROW)
  for (let i = 1; i < stops.length; i++) {
    const [a, b] = [stops[i - 1], stops[i]]
    out.push(line(x(b), start + 12, x(b), start + 12 + ROW, 0.1))
    if (((b - a) * 1000) / H > 6) out.push(text(x((a + b) / 2), start + 12 + 4.4, h2(b - a), 2.2, { anchor: 'middle' }))
  }
  const run = yr
  row(T('Odl. bieżąca'), 12)
  for (const d of stops) out.push(text(x(d) + (d < s.length / 2 ? 2.2 : -0.6), run + 11, h2(d), 2.2, { turn: -90 }))
  if (s.nodes.some((k) => k.name)) {
    const at = yr
    row(T('Punkt'), 5.5)
    s.nodes.forEach((k, i) => out.push(text(x(k.d), at + 3.8, k.name, 2.2, { anchor: i === 0 ? 'start' : i === s.nodes.length - 1 ? 'end' : 'middle', bold: true })))
  }
  for (const b of s.strips) {
    const at = yr
    row(b.name.length > 17 ? `${b.name.slice(0, 16)}…` : b.name, ROW)
    for (const p of b.spans) {
      const [from, to] = [x(p.from), x(p.to)]
      out.push(line(from, at, from, at + ROW, 0.2), line(to, at, to, at + ROW, 0.2))
      if (p.text && to - from > p.text.length * 1.25 + 1) out.push(text((from + to) / 2, at + 4.4, p.text, 2.2, { anchor: 'middle' }))
    }
  }
  out.push(line(1, yr, right, yr, 0.18), line(1, y0, 1, yr, 0.18), line(HEAD, y0, HEAD, yr, 0.18), line(right, y0, right, yr, 0.18))

  out.push(text(HEAD, 4.5, T('Skala pozioma 1:{0}, pionowa 1:{1}', H, V), 2.8, { bold: true }))
  let lx = HEAD + 75
  for (const t of s.terrain) {
    if (lx > right - 10) break
    out.push(line(lx, 3.6, lx + 6, 3.6, 0.5, t.color), text(lx + 7, 4.4, t.name, 2.3))
    lx += 11 + t.name.length * 1.4
  }
  return { body: `<g ${FONT}>${out.join('')}</g>`, w: Math.max(right, places.at(-1) ?? 0) + 4, h: yr + 3, scale: { h: H, v: V } }
}

export const svgOf = (d: Drawing) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${n(d.w)}mm" height="${n(d.h)}mm" viewBox="0 0 ${n(d.w)} ${n(d.h)}"><rect width="${n(d.w)}" height="${n(d.h)}" fill="#fff"/>${d.body}</svg>`
