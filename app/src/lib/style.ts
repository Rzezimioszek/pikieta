// Styl warstwy z pliku: jeden symbol, kategorie, przedziały albo reguły, etykiety z wyrażenia, filtr i zakres
// skal. Tu jest sam opis (zapisywany w projekcie) i jego zamiana na polecenie dla silnika, który przydziela
// obiekty do klas, oraz na styl renderera. Brak stylu oznacza wygląd automatyczny (`gmlstyle.ts`).
import { chartExprs, readChart, type ChartConf } from './chart'
import type { ClassStyle, Hatch, LineStyle, PointStyle, Rgba, Ticks } from './gmlstyle'

export const SHAPES = ['circle', 'square', 'diamond', 'triangle', 'cross', 'x'] as const
export type Shape = (typeof SHAPES)[number]
export const DASHES = ['solid', 'dash', 'dot', 'dashdot'] as const
export type Dash = (typeof DASHES)[number]

export interface MapSymbol {
  /** Kolor wypełnienia `#rrggbb`; `null` bez wypełnienia. */
  fill: string | null
  fillOpacity: number
  /** Kolor linii i obrysu; `null` bez linii. */
  stroke: string | null
  strokeOpacity: number
  /** Grubość linii [px]. */
  width: number
  dash: Dash
  /** Średnica symbolu punktu [px]. */
  size: number
  shape: Shape
  /** Własny wzór kresek [px]: kreska, odstęp, kreska, odstęp; zastępuje `dash`. */
  pattern?: number[]
  /** Obwódka linii (droga: szeroka ciemna pod jaśniejszą). */
  casing?: { color: string; width: number }
  /** Kreski w poprzek linii. */
  ticks?: Ticks
  /** Szraf wieloboku. */
  hatch?: Omit<Hatch, 'color'> & { color: string }
  /** Znak punktu zamiast kształtu: nazwa z biblioteki (`symbolart.ts`) albo treść SVG. */
  image?: string
  /** Wielkość punktu i grubość linii w metrach w terenie zamiast pikseli. */
  ground?: boolean
}

/** Gotowe wzory; kolory i rozmiary można potem zmienić. */
export const PRESETS = ['road', 'rail', 'fence', 'scarp', 'boundary', 'diagonal', 'grid', 'dots'] as const
export type Preset = (typeof PRESETS)[number]
export function preset(p: Preset): MapSymbol {
  const line = { ...SYMBOL, fill: null }
  switch (p) {
    case 'road':
      return { ...line, stroke: '#ffffff', width: 5, casing: { color: '#475569', width: 1 } }
    case 'rail':
      return { ...line, stroke: '#111827', width: 1.5, ticks: { every: 9, length: 4, width: 1.5, side: 0, alternate: false } }
    case 'fence':
      return { ...line, stroke: '#111827', width: 1, ticks: { every: 14, length: 3.5, width: 1, side: 0, alternate: false } }
    case 'scarp':
      return { ...line, stroke: '#7c4a1e', width: 1, ticks: { every: 5, length: 9, width: 0.8, side: 1, alternate: true } }
    case 'boundary':
      return { ...line, stroke: '#7e22ce', width: 2, pattern: [12, 4, 2, 4], casing: { color: '#e9d5ff', width: 2 } }
    case 'diagonal':
      return { ...SYMBOL, fill: null, stroke: '#111827', hatch: { kind: 'lines', angle: 45, gap: 8, width: 1, color: '#111827' } }
    case 'grid':
      return { ...SYMBOL, fill: null, stroke: '#111827', hatch: { kind: 'cross', angle: 45, gap: 9, width: 0.8, color: '#64748b' } }
    case 'dots':
      return { ...SYMBOL, fill: '#dcfce7', fillOpacity: 0.6, stroke: '#15803d', hatch: { kind: 'dots', angle: 30, gap: 9, width: 2, color: '#15803d' } }
  }
}

export interface StyleClass {
  label: string
  on: boolean
  symbol: MapSymbol
  /** Kategorie: wartość jako tekst (pusta: brak wartości). */
  value?: string
  /** Reguły: warunek; pusty pasuje do wszystkiego. */
  filter?: string
}

export interface LabelConf {
  on: boolean
  expr: string
  size: number
  color: string
  bold: boolean
  halo: number
  haloColor: string
  /** Wzdłuż linii. */
  along?: boolean
  /** Linia od przesuniętej etykiety do obiektu. */
  leader?: boolean
  /** Ręcznie ustawione etykiety: stały identyfikator obiektu → przesunięcie [m] na wschód i północ od miejsca automatycznego. */
  moved?: Record<string, [number, number]>
  /** Etykieta widoczna przy skali 1:n i większej; 0 bez ograniczenia. */
  maxScale: number
}

/** Właściwości symbolu z wyrażeń, liczone dla każdego obiektu; pusta albo brak: wartość z symbolu. */
export interface DataProps {
  /** Wielkość punktu i grubość linii w jednostce symbolu. */
  size?: string
  width?: string
  /** Obrót znaku w prawo od północy [°]. */
  turn?: string
  /** `#rrggbb` albo „r,g,b”. */
  color?: string
}
export const DATA_KEYS = ['size', 'turn', 'color', 'width'] as const
/** Wartości z silnika w kolejności `DATA_KEYS`. */
export type Vars = (number | string | null)[]

/** `auto`: symbole wyglądu automatycznego (np. mapy zasadniczej) z własnym filtrem, etykietą i skalami. */
export type StyleKind = 'auto' | 'one' | 'values' | 'ranges' | 'rules'

export interface LayerStyle {
  kind: StyleKind
  /** Kategorie i przedziały: wyrażenie. */
  expr: string
  /** Jeden symbol; dla pozostałych rodzajów wzór kształtu i linii nowych klas. */
  base: MapSymbol
  classes: StyleClass[]
  /** Przedziały: granice (o jedną więcej niż klas). */
  breaks: number[]
  /** Obiekty bez klasy. */
  other: { on: boolean; symbol: MapSymbol }
  label: LabelConf
  filter: string
  data?: DataProps
  /** Wykres z kilku pól w miejscu obiektu. */
  chart?: ChartConf
  /** Obiekty widoczne w skalach od 1:minScale do 1:maxScale (mianowniki); 0 bez ograniczenia. */
  minScale: number
  maxScale: number
}

export const SYMBOL: MapSymbol = { fill: '#38bdf8', fillOpacity: 0.35, stroke: '#0f172a', strokeOpacity: 1, width: 1, dash: 'solid', size: 8, shape: 'circle' }

export const newStyle = (kind: StyleKind = 'auto'): LayerStyle => ({
  kind,
  expr: '',
  base: { ...SYMBOL },
  classes: [],
  breaks: [],
  other: { on: true, symbol: { ...SYMBOL, fill: '#cbd5e1', stroke: '#64748b' } },
  label: { on: false, expr: '', size: 12, color: '#0f172a', bold: false, halo: 1.5, haloColor: '#ffffff', maxScale: 0 },
  filter: '',
  minScale: 0,
  maxScale: 0,
})

/** Metry na piksel dla mianownika skali (piksel CSS to 1/96 cala, jak przy wydruku). */
export const resOf = (scale: number) => (scale * 0.0254) / 96
export const scaleOf = (res: number) => (res * 96) / 0.0254

// --- Kolory ---

export function rgba(hex: string, a = 1): Rgba {
  const n = parseInt(hex.replace('#', ''), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, a]
}
export const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')

/** Palety ciągłe (od najmniejszej wartości); ColorBrewer i viridis. */
export const RAMPS: Record<string, string[]> = {
  viridis: ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'],
  blues: ['#eff3ff', '#bdd7e7', '#6baed6', '#3182bd', '#08519c'],
  greens: ['#edf8e9', '#bae4b3', '#74c476', '#31a354', '#006d2c'],
  reds: ['#fee5d9', '#fcae91', '#fb6a4a', '#de2d26', '#a50f15'],
  heat: ['#ffffb2', '#fecc5c', '#fd8d3c', '#f03b20', '#bd0026'],
  greys: ['#f7f7f7', '#cccccc', '#969696', '#636363', '#252525'],
  diverging: ['#2b83ba', '#abdda4', '#ffffbf', '#fdae61', '#d7191c'],
}

/** Kolor palety w miejscu `t` od 0 do 1. */
export function rampColor(name: string, t: number, reverse = false): string {
  const r = RAMPS[name] ?? RAMPS.viridis
  const x = Math.min(1, Math.max(0, reverse ? 1 - t : t)) * (r.length - 1)
  const i = Math.min(r.length - 2, Math.floor(x))
  const [a, b] = [rgba(r[i]), rgba(r[i + 1])]
  return hex(...([0, 1, 2].map((k) => (a[k] + (b[k] - a[k]) * (x - i)) * 255) as [number, number, number]))
}

const DISTINCT = ['#4e79a7', '#f28e2b', '#59a14f', '#e15759', '#76b7b2', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac']
/** Kolor kolejnej kategorii: dziesięć dobranych, potem barwy rozłożone po kole. */
export function categoryColor(i: number): string {
  if (i < DISTINCT.length) return DISTINCT[i]
  const h = (i * 137.508) % 360
  const [s, l] = [0.55, 0.45 + 0.2 * ((i % 3) / 2)]
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))
  }
  return hex(f(0), f(8), f(4))
}

// --- Polecenie dla silnika ---

/** Wygląd jednej klasy obiektów dla polecenia `look`; `null`, gdy silnik nie ma nic do liczenia. */
export function engineLook(s: LayerStyle) {
  const by =
    s.kind === 'values'
      ? { kind: 'values', expr: s.expr, values: s.classes.map((c) => c.value ?? '') }
      : s.kind === 'ranges'
        ? { kind: 'ranges', expr: s.expr, breaks: s.breaks }
        : s.kind === 'rules'
          ? { kind: 'rules', rules: s.classes.map((c) => c.filter ?? '') }
          : undefined
  const useful = by && s.classes.length && (s.kind === 'rules' || s.expr.trim())
  const own = s.kind !== 'auto' && s.data && DATA_KEYS.some((k) => s.data![k]?.trim())
  // Wartości wykresu idą za właściwościami symbolu, w kolejności części.
  const chart = chartExprs(s.chart)
  return {
    filter: s.filter.trim() || undefined,
    by: useful ? by : undefined,
    label: s.label.on ? s.label.expr.trim() || undefined : undefined,
    vars: own || chart.some(Boolean) ? [...DATA_KEYS.map((k) => (own && s.data![k]?.trim()) || null), ...chart] : undefined,
  }
}

/** Numery klas stylu z silnika (`look.rs`). */
const HIDDEN = 65535
const OTHER = 65534

export const DASH_PX: Record<Dash, number[] | undefined> = { solid: undefined, dash: [7, 4], dot: [1.5, 3], dashdot: [7, 3, 1.5, 3] }
const INVISIBLE: ClassStyle = { order: 0, maxRes: -1 }

function draw(m: MapSymbol, order: number): ClassStyle {
  const stroke: Rgba | null = m.stroke && m.width > 0 ? rgba(m.stroke, m.strokeOpacity) : null
  const line: LineStyle | undefined = stroke ? { color: stroke, width: m.width, ...(m.ground ? { ground: true } : {}), dash: m.pattern?.length ? m.pattern : DASH_PX[m.dash], ...(m.casing ? { halo: m.casing.width, haloColor: rgba(m.casing.color, m.strokeOpacity) } : {}), ticks: m.ticks } : undefined
  const fill = m.fill ? rgba(m.fill, m.fillOpacity) : undefined
  const point: PointStyle = {
    radius: Math.max(0.5, m.size / 2),
    stroke: stroke ?? [0, 0, 0, 0],
    strokeWidth: stroke ? m.width : 0,
    fill,
    shape: SHAPES.indexOf(m.shape),
    ...(m.ground ? { ground: true, radius: m.size / 2 } : {}),
    ...(m.image ? { image: { art: m.image, fill: m.fill, line: m.stroke } } : {}),
  }
  const hatch = m.hatch ? { ...m.hatch, color: rgba(m.hatch.color) } : undefined
  return { order, maxRes: Infinity, line, fill, hatch, point }
}

/** Kolor z danych: `#rgb`, `#rrggbb` albo składowe „r,g,b”; `null`, gdy to nie kolor. */
export function parseColor(v: unknown): string | null {
  const t = String(v ?? '').trim()
  if (/^#[0-9a-f]{6}$/i.test(t)) return t.toLowerCase()
  if (/^#[0-9a-f]{3}$/i.test(t)) return '#' + [...t.slice(1)].map((c) => c + c).join('').toLowerCase()
  const n = t.split(/[\s,;]+/).map(Number)
  return n.length >= 3 && n.slice(0, 3).every((x) => x >= 0 && x <= 255) ? hex(n[0], n[1], n[2]) : null
}
const size = (v: number | string | null | undefined) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)
/**
 * Część klucza grupy: obiekty o tych samych wartościach rysują się razem. Wielkości zaokrąglone do 0,25 px albo 1 cm,
 * żeby pole z tysiącami różnych liczb nie dało tysięcy grup.
 */
export function varsKey(v: Vars, ground: boolean): string {
  const r = (x: number | null) => (x === null ? '' : ground ? Math.round(x * 100) : Math.round(x * 4))
  return `${r(size(v[0]))}|${r(size(v[3]))}|${parseColor(v[2]) ?? ''}`
}
/** Styl klasy z wartościami obiektu; `line`: kolor dotyczy linii. */
export function tune(s: ClassStyle, v: Vars, line: boolean): ClassStyle {
  const [d, w, c] = [size(v[0]), size(v[3]), parseColor(v[2])]
  const paint = (old: Rgba | undefined): Rgba => rgba(c!, old && old[3] > 0 ? old[3] : 1)
  const out = { ...s }
  if (out.line && (w !== null || (c && (line || !s.fill)))) out.line = { ...out.line, ...(w !== null ? { width: w } : {}), ...(c && (line || !s.fill) ? { color: paint(out.line.color) } : {}) }
  if (c && s.fill && !line) out.fill = paint(s.fill)
  if (out.point && (d !== null || c || w !== null)) {
    const p = { ...out.point, ...(d !== null ? { radius: d / 2 } : {}), ...(w !== null ? { strokeWidth: w } : {}) }
    if (c && p.fill) p.fill = paint(p.fill)
    else if (c) p.stroke = paint(p.stroke)
    if (c && p.image) p.image = { ...p.image, ...(p.image.fill ? { fill: c } : { line: c }) }
    out.point = p
  }
  return out
}

/** Styl renderera dla numeru klasy z silnika. Ten sam obiekt dla tego samego numeru. */
export type Styler = (index: number, automatic: () => ClassStyle) => ClassStyle

export function styler(s: LayerStyle): Styler {
  const label = s.label.on && s.label.expr.trim()
    ? {
        color: rgba(s.label.color),
        maxRes: s.label.maxScale ? resOf(s.label.maxScale) : Infinity,
        font: `${s.label.bold ? 'bold ' : ''}${s.label.size}px sans-serif`,
        halo: s.label.halo > 0 ? { color: s.label.haloColor, width: 2 * s.label.halo } : null,
        along: !!s.label.along,
        leader: !!s.label.leader,
      }
    : undefined
  const limits = { ...(s.maxScale ? { maxRes: resOf(s.maxScale) } : {}), ...(s.minScale ? { minRes: resOf(s.minScale) } : {}), ...(s.maxScale || s.minScale ? { limited: true } : {}) }
  const autos = new Map<ClassStyle, ClassStyle>()
  const auto = (a: ClassStyle): ClassStyle => {
    let x = autos.get(a)
    if (!x) autos.set(a, (x = a.maxRes < 0 ? a : { ...a, ...limits, ...(s.label.on ? { label } : {}) }))
    return x
  }
  const made = new Map<number, ClassStyle>()
  const make = (i: number): ClassStyle => {
    if (i === HIDDEN) return INVISIBLE
    const plain = s.kind === 'one' || !engineLook(s).by
    const c = plain ? { on: true, symbol: s.base } : i === OTHER ? s.other : s.classes[i]
    if (!c?.on) return INVISIBLE
    // Klasy wyższe na liście rysują się nad niższymi.
    return { ...draw(c.symbol, 5 - Math.min(i, 9999) / 10000), ...limits, label }
  }
  return (i, automatic) => {
    if (s.kind === 'auto' && i !== HIDDEN) return auto(automatic())
    let x = made.get(i)
    if (!x) made.set(i, (x = make(i)))
    return x
  }
}

/** Klasy do legendy; `null` dla jednego symbolu. */
export const legend = (s: LayerStyle): StyleClass[] | null => (s.kind === 'auto' || s.kind === 'one' || !s.classes.length ? null : s.classes)

/** Wzory symbolu z projektu; niepełne albo spoza zakresu odpadają. */
function extras(m: Partial<MapSymbol> | undefined): Partial<MapSymbol> {
  const color = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)
  const size = (v: unknown, top: number): v is number => Number.isFinite(v) && (v as number) > 0 && (v as number) <= top
  const out: Partial<MapSymbol> = {}
  const p = m?.pattern
  if (Array.isArray(p) && (p.length === 2 || p.length === 4) && p.every((v) => size(v, 500))) out.pattern = [...p]
  if (color(m?.casing?.color) && size(m.casing.width, 30)) out.casing = { color: m.casing.color, width: m.casing.width }
  const t = m?.ticks
  if (t && size(t.every, 500) && size(t.length, 100) && size(t.width, 30)) out.ticks = { every: t.every, length: t.length, width: t.width, side: t.side === 1 || t.side === -1 ? t.side : 0, alternate: !!t.alternate }
  const h = m?.hatch
  if (h && ['lines', 'cross', 'dots'].includes(h.kind) && Number.isFinite(h.angle) && size(h.gap, 200) && size(h.width, 60) && color(h.color)) out.hatch = { kind: h.kind, angle: h.angle, gap: h.gap, width: h.width, color: h.color }
  if (typeof m?.image === 'string' && /^([a-z]+$|<svg)/.test(m.image) && m.image.length <= 500_000) out.image = m.image
  if (m?.ground) out.ground = true
  return out
}

/** Styl z projektu albo schowka: uzupełnia brakujące pola, odrzuca nieznane rodzaje. */
export function readStyle(v: unknown): LayerStyle | null {
  if (!v || typeof v !== 'object') return null
  const x = v as Partial<LayerStyle>
  if (!x.kind || !['auto', 'one', 'values', 'ranges', 'rules'].includes(x.kind)) return null
  const d = newStyle(x.kind)
  const color = (c: unknown, alt: string | null) => (c === null ? null : typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : alt)
  const num = (n: unknown, alt: number) => (Number.isFinite(n) ? (n as number) : alt)
  const sym = (m: Partial<MapSymbol> | undefined, alt: MapSymbol): MapSymbol => ({
    fill: color(m?.fill, alt.fill),
    fillOpacity: num(m?.fillOpacity, alt.fillOpacity),
    stroke: color(m?.stroke, alt.stroke),
    strokeOpacity: num(m?.strokeOpacity, alt.strokeOpacity),
    width: num(m?.width, alt.width),
    dash: DASHES.includes(m?.dash as Dash) ? m!.dash! : alt.dash,
    size: num(m?.size, alt.size),
    shape: SHAPES.includes(m?.shape as Shape) ? m!.shape! : alt.shape,
    ...extras(m),
  })
  const base = sym(x.base, d.base)
  return {
    kind: x.kind,
    expr: String(x.expr ?? ''),
    base,
    classes: (Array.isArray(x.classes) ? x.classes : []).map((c) => ({
      label: String(c?.label ?? ''),
      on: c?.on !== false,
      symbol: sym(c?.symbol, base),
      ...(c?.value !== undefined ? { value: String(c.value) } : {}),
      ...(c?.filter !== undefined ? { filter: String(c.filter) } : {}),
    })),
    breaks: (Array.isArray(x.breaks) ? x.breaks : []).filter(Number.isFinite),
    other: { on: x.other?.on !== false, symbol: sym(x.other?.symbol, d.other.symbol) },
    label: {
      on: !!x.label?.on,
      expr: String(x.label?.expr ?? ''),
      size: num(x.label?.size, 12),
      color: color(x.label?.color, d.label.color)!,
      bold: !!x.label?.bold,
      halo: num(x.label?.halo, 1.5),
      haloColor: color(x.label?.haloColor, '#ffffff')!,
      maxScale: num(x.label?.maxScale, 0),
      ...(x.label?.along ? { along: true } : {}),
      ...(x.label?.leader ? { leader: true } : {}),
      ...(x.label?.moved && typeof x.label.moved === 'object'
        ? { moved: Object.fromEntries(Object.entries(x.label.moved).filter(([, v]) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite))) }
        : {}),
    },
    ...(x.data && typeof x.data === 'object' ? { data: Object.fromEntries(DATA_KEYS.flatMap((k) => (typeof x.data![k] === 'string' && x.data![k] ? [[k, x.data![k]]] : []))) } : {}),
    ...(x.chart ? { chart: readChart(x.chart) } : {}),
    filter: String(x.filter ?? ''),
    minScale: num(x.minScale, 0),
    maxScale: num(x.maxScale, 0),
  }
}
