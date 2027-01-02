// Pełne znaki umowne mapy zasadniczej: Dz.U. 2021 poz. 1385, zał. 4. Zamienia obiekt na kreski, wypełnienia i teksty
// w jednostkach terenu, wspólne dla mapy i wydruku. Wymiary w milimetrach arkusza są z tabel znaków dla skali 1:500.
// Moduł bez stanu programu: dostaje geometrię i atrybuty, oddaje listę rysunków.
import { styleOf } from '../gmlstyle'
import { VARIANT_OVERHEAD, VARIANT_PLANNED, VARIANT_STABILIZED, VARIANT_UNDERGROUND } from '../gmlvariants'
import { lastSheet, SHEET_END } from './signscale'

export type Pt = [number, number]
export type Part = { t: 'point'; p: Pt } | { t: 'line'; p: Pt[] } | { t: 'area'; r: Pt[][] }
export type Sheet = 500 | 1000 | 2000 | 5000
export const SHEETS: Sheet[] = [500, 1000, 2000, 5000]

export interface SignObject {
  cls: string
  code: string
  variant: number
  parts: Part[]
  /** Atrybuty (`FIELDS`) i geometrie pomocnicze (`SHAPES`). */
  p: Record<string, string>
  g: Record<string, Pt[][]>
  /** Etykieta obiektu z rdzenia. */
  label: string
  /** Obrót symbolu [rad] z `PrezentacjaGraficzna`. */
  turn?: number
  /** Litera sieci obiektu, do którego należy rzędna. */
  net?: string
  /** Opis jest w pliku, więc automatyczny nie powstaje. */
  described?: boolean
}
export const FIELDS = ['zrodlo', 'status', 'eksploatacja', 'typPrzewodu', 'srednica', 'wymiarPoziomy', 'wymiarPionowy', 'ksztaltUrzadzenia', 'rodzajSieci', 'rodzajNawierzchni', 'nazwaWlasna', 'informacjaDodatkowa', 'rzedna', 'rzednaGory', 'rzednaDolu', 'numerNajwyzszejKondygnacji', 'numerNajnizszejKondygnacji', 'idJednostkiEwid', 'idObrebu', 'rodzajWgKST', 'rodzajKST']
export const SHAPES = ['poliliniaKierunkowa', 'poczatekGorySkarpy', 'koniecGorySkarpy']

export interface Place {
  x: number
  y: number
  /** Justyfikacja 1–9 jak na klawiaturze numerycznej. */
  j: number
  a: number
}
export interface TextMark extends Place {
  k: 'text'
  s: string
  /** Wysokość wielkich liter [m w terenie]. */
  h: number
  c: string
  z: number
  /** Inne dobre miejsca, gdy pierwsze jest zajęte. */
  other?: Place[]
}
export type Mark =
  | { k: 'line'; d: Pt[][]; close?: boolean; w: number; c: string; dash?: number[]; z: number }
  | { k: 'area'; r: Pt[][]; c: string; z: number }
  | TextMark

/** Skala rysunku: metry terenu na milimetr arkusza i skala, dla której dobiera się znaki. */
export interface Scale {
  m: number
  sheet: Sheet
}
/** Najbliższa skala mapy zasadniczej; `null` przy większym oddaleniu. */
export const sheetFor = (den: number): Sheet | null => SHEETS.find((s) => den <= SHEET_END[s]) ?? null

/** Czy obiekt należy do treści mapy w tej skali (wykazy kodów, kolumny „Widoczność w skali”). */
export const shownAt = (code: string, sheet: Sheet) => sheet <= lastSheet(code)
/** Czy klasę z tym kodem rysuje ten moduł (bez obiektów spoza katalogu). */
export const signed = (cls: string, code: string) => /^(EG|SU|OT)[A-Z]{2}$/.test(code) || cls === 'GES_Rzedna'

const BLACK = '#000'
const WHITE = '#fff'
const rgb = (r: number, g: number, b: number) => `rgb(${r}, ${g}, ${b})`
const NET: Record<string, string> = { W: rgb(0, 0, 255), K: rgb(128, 51, 0), E: rgb(255, 0, 0), G: rgb(191, 191, 0), C: rgb(210, 0, 210), T: rgb(255, 145, 0) }
const COLOR: Record<string, string> = {
  EGUG: rgb(0, 128, 0), EGKK: rgb(36, 188, 36), OTZL: rgb(0, 128, 0), OTZG: rgb(0, 128, 0), OTWP: rgb(89, 217, 255), OTWS: rgb(89, 217, 255),
  SUWD: BLACK, SUWG: BLACK, SUEO: BLACK, SUEM: BLACK, SUEA: BLACK, SUTW: BLACK, SUEL: rgb(255, 64, 64),
}
/** Grubość linii inna niż 0,18 mm. */
const WIDTH: Record<string, number> = {
  EGJE: 0.35, EGOE: 0.35, EGBU: 0.5, EGBA: 0.5, SUWR: 0.25, SUKN: 0.25, SULO: 0.35, OTBU: 0.5, OTBB: 0.5, OTBA: 0.5, OTDK: 0.35, OTDC: 0.25, OTDZ: 0.25, OTDS: 0.25, OTDW: 0.25, OTDM: 0.25,
  OTDT: 0.25, OTDP: 0.25, OTDR: 0.5, OTOO: 0.35, OTKK: 0.25, OTKM: 0.35, OTKZ: 0.35, OTKW: 0.35, OTKE: 0.35, OTKT: 0.35, OTWJ: 0.35, OTWL: 0.35, OTWZ: 0.35,
}
const DASH: Record<string, number[]> = {
  EGJE: [3, 0.825, 0.35, 0.825], EGOE: [3, 2], EGUG: [1, 1], EGKK: [3, 1], EGBA: [4, 1], OTBA: [4, 1], OTDR: [4, 2], OTKJ: [3, 1], OTKU: [3, 1], OTKZ: [1, 1], OTWM: [1, 1],
  ...Object.fromEntries('EGBP EGBL EGBZ OTBP OTBL OTBZ OTDA OTKC OTKG OTZZ OTZK OTZC OTZT OTZI OTSP OTSZ OTSI OTWW OTWG OTRK SUPB'.split(' ').map((c) => [c, [2, 1]])),
}
/** Stałe opisy znaków. */
const FIXED: Record<string, string> = {
  SUWR: 'H', SUKM: 'kl', SUKD: 'sc', SUKN: 'P', SUET: 'Tr', SUEL: 'E', SUGN: 'G', SUGV: 'zg', SUTK: 'ts', SULL: 'KT', SUPB: 'BP',
  OTDC: 'cis', OTDZ: 'poż', OTDS: 'sk', OTDW: 'wid', OTDB: 'zb', OTDM: 'sm', OTDR: 'zab', OTDI: 'ib', OTKG: 'r', OTKR: 'w.', OTKN: 'per', OTKA: 'rmp', OTKI: 'ok', OTZI: 'it', OTSB: 'bas.', OTWM: 'w.', OTWJ: 'jaz', OTWL: 'śl', OTWO: 'molo',
  EGBR: 'rmp', OTBR: 'rmp', EGBD: 'n', OTBD: 'n',
}
/** Wysokość opisu [mm]; pozostałe 1,5 mm. */
const HEIGHT: Record<string, number> = {
  EGJE: 3.5, EGOE: 3.5, OTWP: 2.5, OTWS: 2.5, SUTW: 2.5,
  ...Object.fromEntries('EGDE EGUG EGKK EGBU EGBN EGBP EGBL EGBA EGBY SUPB OTBU OTBN OTBP OTBL OTBA OTBY'.split(' ').map((c) => [c, 2])),
}
/** Opis wieloboku obok niego, a nie w środku. */
const set = (s: string) => new Set(s.split(' '))
const OUTSIDE = set('SUTW OTDC OTDI OTKI OTZI OTWJ')
/** Opis wzdłuż obiektu. */
const ALONG = set('OTKJ OTKC OTKG OTKR OTKN OTKA OTWP OTWM EGBR OTBR')

// --- Treść opisów ---
const first = (...v: (string | undefined)[]) => v.find((x) => x?.trim())?.trim() ?? ''
const net = (code: string) => (code[2] === 'N' ? 'x' : code[2].toLowerCase())

/** Opis przewodu: sieć, typ, źródło (bez „O”), średnica albo wymiar pionowy i poprzeczny, „niecz.” (rozdz. 1 ust. 5). */
function conduit(o: SignObject): string {
  const [p, n] = [o.p, net(o.code)]
  const typ = p.typPrzewodu ?? ''
  const size = p.srednica || (p.wymiarPionowy && p.wymiarPoziomy ? `${p.wymiarPionowy}/${p.wymiarPoziomy}` : '')
  return n + (n === 'e' ? typ.toUpperCase() : n === 't' && typ === 'i' ? '' : typ) + (p.zrodlo && p.zrodlo !== 'O' ? p.zrodlo : '') + size + (p.eksploatacja === 'n' ? '-niecz.' : '')
}
const height = (v: string, digits: number) => (Number.isFinite(Number(v)) && v.trim() ? Number(v).toFixed(digits) : v.trim())

/** Opis obiektu na mapie w danej skali; pusty, gdy znak go nie ma. */
export function signText(o: SignObject, sheet: Sheet): string {
  const { code, p } = o
  const area = o.parts[0]?.t === 'area'
  if (o.cls === 'GES_Rzedna') return first(p.rzedna) ? height(p.rzedna, 2) : [p.rzednaGory, p.rzednaDolu].filter(Boolean).map((v) => height(v!, 2)).join('/')
  const planned = o.variant & VARIANT_PLANNED ? 'proj. ' : ''
  if (/^SU.P$/.test(code) && code !== 'SUPP') return o.variant & VARIANT_OVERHEAD && /^SU[ET]/.test(code) ? '' : planned + conduit(o)
  if (code.startsWith('SU') && planned) return planned + (code[2] === 'L' || code[2] === 'P' ? (p.rodzajSieci ?? '').split(';')[0] : net(code))
  const surface = p.rodzajNawierzchni ?? ''
  const [high, low] = [p.numerNajwyzszejKondygnacji ?? '', p.numerNajnizszejKondygnacji ?? '']
  switch (code) {
    case 'EGJE':
      return first(`${p.idJednostkiEwid ?? ''} ${p.nazwaWlasna ?? ''}`)
    case 'EGOE':
      return first(`${(p.idObrebu ?? '').split('.').pop()} ${p.nazwaWlasna ?? ''}`)
    case 'EGDE':
    case 'EGUG':
    case 'EGKK':
      return o.label
    case 'EGBU':
    case 'OTBU':
      return sheet <= 1000 ? o.label : first(p.rodzajWgKST, p.rodzajKST)
    case 'EGBN':
    case 'OTBN':
      return high
    case 'EGBP':
    case 'OTBP':
      return low && `-${low.replace(/^-/, '')}`
    case 'EGBL':
    case 'OTBL':
    case 'EGBA':
    case 'OTBA':
      return [low, high].filter(Boolean).join('/')
    case 'EGBY':
    case 'OTBY':
      return first(high, low)
    case 'OTKJ':
      return `j. ${surface}${surface && '.'}`.trim()
    case 'OTKC':
      return `ch.${surface}${surface && '.'}`
    case 'OTKU':
      return surface && `${surface}.`
    case 'OTWP':
      return first(p.nazwaWlasna)
    case 'OTWS':
      return first(p.nazwaWlasna, 'w.')
    case 'OTWI':
      return first(p.informacjaDodatkowa)
    case 'OTRS':
      return height(p.rzedna ?? '', 2)
    case 'OTRN':
      return height(p.rzedna ?? '', 1)
    case 'SUKS':
      return 'k'
    case 'SUKK':
      return area ? 'k' : ''
    case 'SUEA':
      return area ? 'T' : ''
    case 'SUTW':
      return area ? 'WT' : ''
    case 'SUPW':
      return (p.rodzajSieci ?? '').split(';')[0]
  }
  return FIXED[code] ?? (/^SU[WKEGCTSN][UWS]$/.test(code) && code !== 'SUWS' && code !== 'SUTW' ? net(code) : '')
}

// --- Geometria ---
const add = (a: Pt, b: Pt, k = 1): Pt => [a[0] + b[0] * k, a[1] + b[1] * k]
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]]
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
const unit = (a: Pt): Pt => {
  const l = Math.hypot(a[0], a[1]) || 1
  return [a[0] / l, a[1] / l]
}
/** Wektor w lewo od kierunku. */
const left = (d: Pt): Pt => [-d[1], d[0]]
/** Podwojone pole ze znakiem: dodatnie przy obiegu w lewo. */
export const area2 = (r: Pt[]) => r.reduce((s, p, i) => s + cross(sub(p, r[0]), sub(r[(i + 1) % r.length], r[0])), 0)
const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0]
/** Ciąg bez powtórzonych punktów; `ring` bez punktu zamykającego. */
function clean(p: Pt[], ring = false): Pt[] {
  const out = p.filter((q, i) => !i || dist(q, p[i - 1]) > 1e-6)
  if (ring && out.length > 1 && dist(out[0], out[out.length - 1]) < 1e-6) out.pop()
  return out
}
const lengthOf = (p: Pt[]) => p.reduce((s, q, i) => s + (i ? dist(q, p[i - 1]) : 0), 0)
/** Punkt i kierunek na ciągu w odległości `s`. */
function at(p: Pt[], s: number): { p: Pt; d: Pt } {
  for (let i = 1; i < p.length; i++) {
    const l = dist(p[i], p[i - 1])
    if (s <= l || i === p.length - 1) {
      const d = unit(sub(p[i], p[i - 1]))
      return { p: add(p[i - 1], d, s), d }
    }
    s -= l
  }
  return { p: p[0], d: [1, 0] }
}
/** Kawałek ciągu od `a` do `b`. */
function cut(p: Pt[], a: number, b: number): Pt[] {
  const out: Pt[] = [at(p, Math.max(0, a)).p]
  let s = 0
  for (let i = 1; i < p.length; i++) {
    s += dist(p[i], p[i - 1])
    if (s > a && s < b) out.push(p[i])
  }
  out.push(at(p, Math.min(b, lengthOf(p))).p)
  return clean(out)
}
/** Równoległa w lewo o `d` (ujemne: w prawo); ostre narożniki są ścięte. */
function offset(p: Pt[], d: number, ring: boolean): Pt[] {
  const n = p.length
  const out: Pt[] = []
  for (let i = 0; i < n; i++) {
    const a = i || ring ? unit(sub(p[i], p[(i + n - 1) % n])) : null
    const b = i < n - 1 || ring ? unit(sub(p[(i + 1) % n], p[i])) : null
    const [na, nb] = [left(a ?? b!), left(b ?? a!)]
    const k = 1 + na[0] * nb[0] + na[1] * nb[1]
    if (k > 0.3) out.push(add(p[i], [na[0] + nb[0], na[1] + nb[1]], d / k))
    else out.push(add(p[i], na, d), add(p[i], nb, d))
  }
  return out
}
function edgeDist(r: Pt[][], q: Pt): number {
  let best = Infinity
  for (const ring of r)
    for (let i = 0; i < ring.length; i++) {
      const [a, b] = [ring[i], ring[(i + 1) % ring.length]]
      const d = sub(b, a)
      const l2 = d[0] * d[0] + d[1] * d[1]
      const t = l2 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * d[0] + (q[1] - a[1]) * d[1]) / l2)) : 0
      best = Math.min(best, dist(q, add(a, d, t)))
    }
  return best
}
function inside(r: Pt[][], q: Pt): boolean {
  let hit = false
  for (const ring of r)
    for (let i = 0; i < ring.length; i++) {
      const [a, b] = [ring[i], ring[(i + 1) % ring.length]]
      if (a[1] > q[1] !== b[1] > q[1] && q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit
    }
  return hit
}
/** Odcinki prostej (punkt, kierunek) wewnątrz wieloboku. */
function chords(r: Pt[][], o: Pt, d: Pt): [number, number][] {
  const ts: number[] = []
  for (const ring of r)
    for (let i = 0; i < ring.length; i++) {
      const [a, b] = [sub(ring[i], o), sub(ring[(i + 1) % ring.length], o)]
      const [ca, cb] = [cross(d, a), cross(d, b)]
      if (ca > 0 === cb > 0) continue
      const k = ca / (ca - cb)
      ts.push((a[0] + (b[0] - a[0]) * k) * d[0] + (a[1] + (b[1] - a[1]) * k) * d[1])
    }
  ts.sort((a, b) => a - b)
  return Array.from({ length: ts.length >> 1 }, (_, i) => [ts[2 * i], ts[2 * i + 1]] as [number, number])
}
const box = (p: Pt[]) => p.reduce((b, q) => [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[0]), Math.max(b[3], q[1])], [Infinity, Infinity, -Infinity, -Infinity])
/** Punkt wewnątrz, możliwie daleko od brzegu. */
function inner(r: Pt[][]): { p: Pt; d: number } {
  const b = box(r[0])
  let best: { p: Pt; d: number } = { p: r[0][0], d: -1 }
  const test = (p: Pt) => {
    const d = inside(r, p) ? edgeDist(r, p) : -1
    if (d > best.d * 1.05) best = { p, d }
  }
  test([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2])
  for (const k of [0.5, 0.35, 0.65, 0.2, 0.8]) {
    for (const [s, e] of chords(r, [0, b[1] + (b[3] - b[1]) * k], [1, 0])) test([(s + e) / 2, b[1] + (b[3] - b[1]) * k])
    for (const [s, e] of chords(r, [b[0] + (b[2] - b[0]) * k, 0], [0, 1])) test([b[0] + (b[2] - b[0]) * k, (s + e) / 2])
  }
  return best
}
/** Kierunek najdłuższej cięciwy przez punkt: oś obiektu wydłużonego. */
function axis(r: Pt[][], p: Pt): { d: Pt; l: number } {
  let best = { d: [1, 0] as Pt, l: 0 }
  for (let i = 0; i < 36; i++) {
    const a = (i * Math.PI) / 36
    const d: Pt = [Math.cos(a), Math.sin(a)]
    const c = chords(r, p, d).find(([s, e]) => s <= 0 && e >= 0)
    if (c && c[1] - c[0] > best.l * 1.001) best = { d, l: c[1] - c[0] }
  }
  return best
}
/** Kierunek najdłuższego boku. */
function longest(r: Pt[]): Pt {
  let best: [number, Pt] = [0, [1, 0]]
  r.forEach((p, i) => {
    const d = sub(r[(i + 1) % r.length], p)
    const l = Math.hypot(...d)
    if (l > best[0]) best = [l, d]
  })
  return unit(best[1])
}
/** Odsunięcie pierścienia do środka; `null`, gdy się nie mieści. */
function inset(r: Pt[], d: number): Pt[] | null {
  const a = area2(r)
  const out = offset(r, a > 0 ? d : -d, true)
  const b = area2(out)
  return a * b > 0 && Math.abs(b) < Math.abs(a) && out.every((q) => inside([r], q) && edgeDist([r], q) > d * 0.95) ? out : null
}
/** Kąt tekstu, żeby dało się go czytać bez odwracania kartki. */
const upright = (d: Pt) => {
  const a = Math.atan2(d[1], d[0])
  return a > Math.PI / 2 + 1e-9 ? a - Math.PI : a <= -Math.PI / 2 + 1e-9 ? a + Math.PI : a
}

/** Szerokość tekstu w przybliżeniu (czcionka bezszeryfowa proporcjonalna). */
export const textWidth = (s: string, h: number) => [...s].reduce((w, c) => w + (/[il.,;:!|'jt/\-]/.test(c) ? 0.42 : /[mwMW]/.test(c) ? 1.12 : 0.76), 0) * h

// --- Rysowanie ---
/** Przewód albo obudowa rysowane krawędziami od 1,5 mm na mapie. */
const EDGES = 1.5

class Pen {
  out: Mark[] = []
  readonly c: string
  readonly w: number
  readonly dash?: number[]
  readonly o: SignObject
  readonly s: Scale
  private view?: number[]
  private z: number
  private k: number
  constructor(o: SignObject, s: Scale, view?: number[]) {
    this.o = o
    this.s = s
    this.view = view
    const { code } = o
    this.k = s.m * (s.sheet === 500 ? 1 : 0.75)
    this.c = COLOR[code] ?? (code.startsWith('SU') ? (NET[code[2]] ?? BLACK) : BLACK)
    if (code === 'SUPK') this.c = NET[(o.p.rodzajSieci ?? '').toUpperCase()] ?? BLACK
    if (o.cls === 'GES_Rzedna') this.c = NET[o.net ?? ''] ?? BLACK
    this.w = WIDTH[code] ?? 0.18
    this.dash = o.variant & VARIANT_PLANNED && /^SU.P$/.test(code) && code !== 'SUPP' ? [3, 1] : o.variant & VARIANT_UNDERGROUND ? [2, 1] : DASH[code]
    this.z = styleOf(o.cls, code, o.variant).order * 10
  }
  /** Milimetry znaku na metry terenu; w skalach innych niż 1:500 znak jest o 25% mniejszy (rozdz. 1 ust. 2). */
  mm(v: number) {
    return v * this.k
  }
  /** Grubości się nie pomniejsza, poza 0,5 na 0,35 i 0,35 na 0,25 (ust. 3). */
  width(w: number) {
    return (this.s.sheet === 500 ? w : w === 0.5 ? 0.35 : w === 0.35 ? 0.25 : w) * this.s.m
  }
  line(d: Pt[][], o: { w?: number; dash?: number[]; close?: boolean; c?: string; top?: number } = {}) {
    if (d.length) this.out.push({ k: 'line', d, w: this.width(o.w ?? 0.18), c: o.c ?? this.c, z: this.z + (o.top ?? 2), ...(o.close ? { close: true } : {}), ...(o.dash ? { dash: o.dash.map((v) => this.mm(v)) } : {}) })
  }
  fill(r: Pt[][], c = this.c, top = 1) {
    this.out.push({ k: 'area', r, c, z: this.z + top })
  }
  ring(p: Pt, r: number, from = 0, to = 2 * Math.PI): Pt[] {
    const n = Math.max(6, Math.round((28 * (to - from)) / (2 * Math.PI)))
    return Array.from({ length: n + 1 }, (_, i) => {
      const a = from + ((to - from) * i) / n
      return [p[0] + r * Math.cos(a), p[1] + r * Math.sin(a)]
    })
  }
  /** Kropka o średnicy `d` mm. */
  dot(p: Pt, d: number, c = this.c) {
    this.fill([this.ring(p, this.mm(d) / 2)], c, 6)
  }
  /** Okrąg o średnicy `d` mm; zasłania to, co pod nim (ust. 13). */
  circle(p: Pt, d: number, fill: string | null = WHITE, w = 0.18) {
    const r = this.ring(p, this.mm(d) / 2)
    if (fill) this.fill([r], fill, 5)
    this.line([r], { w, close: true, top: 6 })
  }
  /** Układ znaku: początek w punkcie, oś u obrócona o `a`; współrzędne w milimetrach. */
  frame(p: Pt, a = 0): (u: number, v: number) => Pt {
    const [c, s] = [Math.cos(a), Math.sin(a)]
    return (u, v) => [p[0] + this.mm(u) * c - this.mm(v) * s, p[1] + this.mm(u) * s + this.mm(v) * c]
  }
  arc(f: (u: number, v: number) => Pt, u: number, v: number, r: number, from: number, to: number): Pt[] {
    const n = Math.max(6, Math.round(Math.abs(to - from) / 12))
    return Array.from({ length: n + 1 }, (_, i) => {
      const a = ((from + ((to - from) * i) / n) * Math.PI) / 180
      return f(u + r * Math.cos(a), v + r * Math.sin(a))
    })
  }
  text(s: string, place: Place, other: Place[] = [], h = HEIGHT[this.o.code] ?? 1.5) {
    if (s && !this.o.described) this.out.push({ k: 'text', s, ...place, h: this.mm(h), c: this.c, z: this.z + 9, ...(other.length ? { other } : {}) })
  }
  seen(p: Pt, by: number) {
    const v = this.view
    return !v || (p[0] >= v[0] - by && p[0] <= v[2] + by && p[1] >= v[1] - by && p[1] <= v[3] + by)
  }
  /** Środki siatki znaków w wieloboku, zakotwiczonej w środku jego zasięgu; `half` to połowa wymiaru znaku. */
  grid(r: Pt[][], dx: number, dy: number, half: number, put: (p: Pt, i: number, j: number) => void, shift: Pt = [0, 0]): number {
    const b = box(r[0])
    const [x, y] = [(b[0] + b[2]) / 2 + this.mm(shift[0]), (b[1] + b[3]) / 2 + this.mm(shift[1])]
    const [sx, sy] = [this.mm(dx), this.mm(dy)]
    const v = this.view ?? b
    const lim = (lo: number, hi: number, o: number, s: number) => [Math.ceil((lo - o) / s), Math.floor((hi - o) / s)]
    const [i0, i1] = lim(Math.max(b[0], v[0] - sx), Math.min(b[2], v[2] + sx), x, sx)
    const [j0, j1] = lim(Math.max(b[1], v[1] - sy), Math.min(b[3], v[3] + sy), y, sy)
    let n = 0
    for (let j = j0; j <= j1; j++) {
      const row = chords(r, [0, y + j * sy], [1, 0])
      for (let i = i0; i <= i1; i++) {
        const q: Pt = [x + i * sx, y + j * sy]
        if (!row.some(([s, e]) => q[0] - this.mm(half) >= s && q[0] + this.mm(half) <= e) || (half > 0.2 && edgeDist(r, q) < this.mm(half))) continue
        put(q, i, j)
        n++
      }
    }
    return n
  }
}

/** Groty przewodów napowietrznych: odległość pierwszego od słupa, odstęp i kształt (znak SUEP B–E). */
const ARROWS: Record<string, { from: number; every: number; tips: number[]; barbed: boolean; half: number }> = {
  n: { from: 10, every: 20, tips: [0], barbed: false, half: 1 },
  s: { from: 12, every: 24, tips: [0, 2], barbed: false, half: 1 },
  w: { from: 15, every: 30, tips: [0], barbed: true, half: 1.5 },
  ww: { from: 20, every: 40, tips: [0, 6], barbed: true, half: 2 },
}
function overhead(pen: Pen, p: Pt[]) {
  const spans = p.slice(1).map((b, i) => [p[i], b] as const)
  const tele = pen.o.code === 'SUTP'
  const a = ARROWS[pen.o.p.typPrzewodu] ?? ARROWS.n
  const marks: Pt[][] = []
  const closed: Pt[][] = []
  for (const [s, e] of spans) {
    const [l, d] = [dist(s, e), unit(sub(e, s))]
    if (tele) {
      // Połówki grotów co 15 mm, na przemian w jedną i w drugą stronę.
      const list = l > pen.mm(15) ? Array.from({ length: Math.floor(l / pen.mm(15)) }, (_, i) => pen.mm(7.5 + 15 * i)) : l > pen.mm(6) ? [l / 2] : []
      list.forEach((t, i) => {
        const f = pen.frame(add(s, d, t), Math.atan2(d[1], d[0]) + (i % 2 ? Math.PI : 0))
        marks.push([f(-0.8, 0.9), f(1, 0)], [f(-2.8, -0.9), f(-1, 0)])
      })
      continue
    }
    const tip = (t: number, way: Pt) =>
      a.tips.forEach((back) => {
        const f = pen.frame(add(s, d, t), Math.atan2(way[1], way[0]))
        if (a.barbed) closed.push([f(-back, 0), f(-back - 4, a.half), f(-back - 2, 0), f(-back - 4, -a.half)])
        else marks.push([f(-back - 3, a.half), f(-back, 0), f(-back - 3, -a.half)])
      })
    const long = a.tips.at(-1)! + (a.barbed ? 4 : 3)
    let n = 0
    for (let t = pen.mm(a.from); t < l / 2; t += pen.mm(a.every), n++) {
      tip(t, d)
      tip(l - t, [-d[0], -d[1]])
    }
    if (!n && l > pen.mm(long * 1.6)) tip(l / 2 + pen.mm(long / 2), d)
  }
  pen.line(marks, { top: 3 })
  pen.line(closed, { close: true, top: 3 })
}

/** Linia z miejscem na opisy, które ją przesłaniają (rozdz. 1 ust. 8). */
function labelled(pen: Pen, p: Pt[], edges: number) {
  const s = signText(pen.o, pen.s.sheet)
  const h = pen.mm(HEIGHT[pen.o.code] ?? 1.5)
  const w = textWidth(s, h) + pen.mm(1)
  const total = lengthOf(p)
  const gaps: [number, number][] = []
  if (s && !pen.o.described && total > w * 1.3) {
    // Odcinki, na których opis się mieści; w długim przewodzie opis się powtarza.
    const room: [number, number][] = []
    let run = 0
    for (let i = 1; i < p.length; i++) {
      const l = dist(p[i], p[i - 1])
      if (l > w * 1.1) room.push([run, run + l])
      run += l
    }
    for (let i = 0, n = Math.max(1, Math.floor(total / pen.mm(150))); i < n && room.length; i++) {
      const goal = ((i + 0.5) * total) / n
      const near = ([a, b]: [number, number]) => Math.min(Math.max(goal, a + w / 2), b - w / 2)
      const best = room.reduce((x, y) => (Math.abs(near(y) - goal) < Math.abs(near(x) - goal) ? y : x))
      const c = near(best)
      if (gaps.some(([a, b]) => c + w / 2 > a && c - w / 2 < b)) continue
      gaps.push([c - w / 2, c + w / 2])
      const q = at(p, c)
      pen.text(s, { x: q.p[0], y: q.p[1], j: 5, a: upright(q.d) })
    }
  }
  if (edges) return pen.line([offset(p, edges / 2, false), offset(p, -edges / 2, false)], { w: pen.w, dash: pen.dash })
  gaps.sort((a, b) => a[0] - b[0])
  const pieces: Pt[][] = []
  let from = 0
  for (const [a, b] of gaps) {
    pieces.push(cut(p, from, a))
    from = b
  }
  pieces.push(gaps.length ? cut(p, from, total) : p)
  pen.line(pieces.filter((x) => x.length > 1), { w: pen.w, dash: pen.dash })
}

/** Co `every` mm wzdłuż linii, od `start`; krótka linia dostaje jeden znak w środku. */
function along(pen: Pen, p: Pt[], start: number, every: number, least: number, put: (f: (u: number, v: number) => Pt) => void) {
  const l = lengthOf(p)
  const put1 = (s: number) => {
    const q = at(p, s)
    put(pen.frame(q.p, Math.atan2(q.d[1], q.d[0])))
  }
  if (l < pen.mm(start)) return void (l > pen.mm(least) && put1(l / 2))
  for (let s = pen.mm(start); s <= l + 1e-6; s += pen.mm(every)) put1(s)
}

function lineSign(pen: Pen, raw: Pt[]) {
  const p = clean(raw)
  if (p.length < 2) return
  const { code, o } = { code: pen.o.code, o: pen.o }
  const plain = () => pen.line([p], { w: pen.w, dash: pen.dash })
  const strip = (w: number, ends: boolean) => {
    const [a, b] = [offset(p, pen.mm(w / 2), false), offset(p, -pen.mm(w / 2), false)]
    pen.line([a, b], { dash: pen.dash })
    if (ends) pen.line([[a[0], b[0]], [a[a.length - 1], b[b.length - 1]]])
  }
  const marks: Pt[][] = []
  const note = () => {
    const s = signText(o, pen.s.sheet)
    const l = lengthOf(p)
    if (!s) return
    const q = at(p, l / 2)
    const a = upright(q.d)
    const up: Pt = [-Math.sin(a), Math.cos(a)]
    const near = add(q.p, up, pen.mm(0.8))
    const far = add(q.p, up, -pen.mm(0.8))
    pen.text(s, { x: near[0], y: near[1], j: 2, a }, [{ x: far[0], y: far[1], j: 8, a }])
  }
  if (/^SU[A-Z]P$/.test(code) || code === 'SULL' || code === 'SULO') {
    const sizes = [o.p.wymiarPoziomy, o.p.srednica, o.p.wymiarPionowy].map(Number).filter((v) => v > 0)
    // Milimetry w terenie na metry; szerokość w rzucie to wymiar poziomy albo średnica.
    const wide = sizes.length && Math.max(...sizes) / 1000 >= EDGES * pen.s.m ? sizes[0] / 1000 : 0
    if (o.variant & VARIANT_OVERHEAD && (code === 'SUEP' || code === 'SUTP')) {
      plain()
      return overhead(pen, p)
    }
    return labelled(pen, p, wide)
  }
  switch (code) {
    case 'SUKL':
      strip(1, true)
      along(pen, p, 0.7, 0.7, 0.7, (f) => marks.push([f(0, 0.5), f(0, -0.5)]))
      return pen.line(marks)
    case 'OTKR':
    case 'OTWM': {
      strip(1, false)
      const q = at(p, lengthOf(p) / 2)
      const a = upright(q.d)
      const side = add(q.p, [-Math.sin(a), Math.cos(a)], pen.mm(1.1))
      return pen.text(signText(o, pen.s.sheet), { x: side[0], y: side[1], j: 2, a })
    }
    case 'OTDN':
      strip(1, true)
      along(pen, p, 2, 10, 2.5, (f) => marks.push([f(-1, -0.5), f(0, 0.5)], [f(0, -0.5), f(1, 0.5)]))
      return pen.line(marks)
    case 'OTKY':
      strip(1, true)
      along(pen, p, 2, 20, 3, (f) => marks.push([f(-1.5, -0.5), f(0, 0.5), f(1.5, -0.5)]))
      return pen.line(marks)
    case 'OTOO': {
      plain()
      const l = lengthOf(p)
      for (let s = 0; s < l - pen.mm(2); s += pen.mm(15)) pen.dot(at(p, s).p, 0.7)
      return pen.dot(p[p.length - 1], 0.7)
    }
    case 'OTOB':
    case 'OTOF': {
      // Skrzydła po prawej stronie linii (rozdz. 1 ust. 11).
      plain()
      const q = code === 'OTOB' ? at(p, lengthOf(p) / 2) : at(p, 0)
      const f = pen.frame(q.p, Math.atan2(q.d[1], q.d[0]))
      pen.line([pen.arc(f, 3, 0, 3, 180, 250), ...(code === 'OTOB' ? [pen.arc(f, -3, 0, 3, 0, -70)] : [])])
      pen.dot(p[0], 0.7)
      return pen.dot(p[p.length - 1], 0.7)
    }
    case 'OTKZ': {
      plain()
      const ends = [[p[1], p[0]], [p[p.length - 2], p[p.length - 1]]]
      for (const [a, b] of ends) {
        const f = pen.frame(b, Math.atan2(b[1] - a[1], b[0] - a[0]))
        marks.push([f(0.8, 0.8), f(0, 0), f(0.8, -0.8)])
      }
      return pen.line(marks, { w: 0.35 })
    }
    case 'OTKB': {
      plain()
      const l = lengthOf(p)
      for (let s = 0; s < l - pen.mm(1); s += pen.mm(7)) pen.circle(at(p, s).p, 0.7)
      return pen.circle(p[p.length - 1], 0.7)
    }
    case 'OTKL':
      plain()
      return along(pen, p, 10, 20, 2, (f) => {
        const sq = [f(-0.6, -0.6), f(0.6, -0.6), f(0.6, 0.6), f(-0.6, 0.6)]
        pen.fill([sq], WHITE, 5)
        pen.line([sq], { close: true, top: 6 })
      })
    case 'OTSW':
      plain()
      along(pen, p, 0, 10, 0, (f) => marks.push([f(0, 0), f(-0.53, -0.6)]))
      return pen.line(marks)
  }
  plain()
  note()
}

/** Kreski skarpy: od góry do podnóża i co druga do połowy, co pół średniej szerokości zbocza. */
function slope(pen: Pen, ring: Pt[], start: Pt, end: Pt) {
  const loop = [...ring, ring[0]]
  const total = lengthOf(loop)
  const where = (q: Pt) => {
    let [best, s, run] = [Infinity, 0, 0]
    for (let i = 1; i < loop.length; i++) {
      const [a, l, d] = [loop[i - 1], dist(loop[i], loop[i - 1]), unit(sub(loop[i], loop[i - 1]))]
      const t = Math.max(0, Math.min(l, (q[0] - a[0]) * d[0] + (q[1] - a[1]) * d[1]))
      const e = dist(q, add(a, d, t))
      if (e < best) [best, s] = [e, run + t]
      run += l
    }
    return s
  }
  const [a, b] = [where(start), where(end)]
  const forward = (x: number, y: number) => (x < y ? cut(loop, x, y) : clean([...cut(loop, x, total), ...cut(loop, 0, y)]))
  const sides = [forward(a, b), forward(b, a)]
  // Podnóże obejmuje też boki skarpy, więc góra to krótsza część obwodu.
  const [top, foot] = lengthOf(sides[0]) <= lengthOf(sides[1]) ? sides : [sides[1], sides[0]]
  if (top.length < 2 || foot.length < 2) return
  const wide = Math.abs(area2(ring)) / (lengthOf(top) + lengthOf(foot))
  const gap = Math.max(wide / 2, pen.mm(0.5))
  const into = area2(ring) > 0 ? 1 : -1
  const turn = top === sides[0] ? into : into
  const marks: Pt[][] = []
  const l = lengthOf(top)
  for (let i = 0; (i + 0.5) * gap < l; i++) {
    const q = at(top, (i + 0.5) * gap)
    if (!pen.seen(q.p, wide * 3)) continue
    const n: Pt = [left(q.d)[0] * turn, left(q.d)[1] * turn]
    // Prostopadle do góry, a gdy tam nie ma podnóża, do najbliższego punktu.
    let hit: Pt | null = null
    let near = wide * 4
    for (let k = 1; k < foot.length; k++) {
      const [u, v] = [sub(foot[k - 1], q.p), sub(foot[k], q.p)]
      const [cu, cv] = [cross(n, u), cross(n, v)]
      if (cu > 0 === cv > 0) continue
      const f = cu / (cu - cv)
      const t = (u[0] + (v[0] - u[0]) * f) * n[0] + (u[1] + (v[1] - u[1]) * f) * n[1]
      if (t > 1e-6 && t < near) [near, hit] = [t, add(q.p, n, t)]
    }
    if (!hit) continue
    marks.push([q.p, i % 2 ? add(q.p, n, near / 2) : hit])
  }
  pen.line(marks)
}

const GLYPHS: Record<string, (pen: Pen, p: Pt) => void> = {
  forest(pen, p) {
    const f = pen.frame(p)
    pen.line([[f(-1, -0.866), f(0, 0.866), f(1, -0.866)]])
  },
  open(pen, p) {
    const f = pen.frame(p)
    pen.line([pen.arc(f, 0, 0, 1, -41.4, 221.4)])
  },
  cross(pen, p) {
    const f = pen.frame(p)
    pen.line([[f(0, -1.5), f(0, 1.5)], [f(-1, 0.5), f(1, 0.5)]])
  },
  grass(pen, p) {
    const f = pen.frame(p)
    pen.line([[f(-0.5, -0.75), f(-0.5, 0.75)], [f(0.5, -0.75), f(0.5, 0.75)]])
  },
}

/** Łuki fontanny: dwa, promień 1 mm, rozstaw 3,5 mm, złączone w punkcie (u, v). */
const spray = (pen: Pen, f: (u: number, v: number) => Pt, v: number) => pen.line([pen.arc(f, 0.966, v - 0.259, 1, 165, 38), pen.arc(f, -0.966, v - 0.259, 1, 15, 142)], { top: 6 })
const monument = (pen: Pen, f: (u: number, v: number) => Pt, v: number) => pen.line([[f(-1.5, v), f(1.5, v)], [f(-0.75, v), ...pen.arc(f, 0, v + 2.25, 0.75, 180, 0), f(0.75, v)]], { top: 6 })

function areaSign(pen: Pen, raw: Pt[][]) {
  const r = raw.map((x) => clean(x, true)).filter((x) => x.length > 2)
  if (!r.length) return
  const { code, o } = { code: pen.o.code, o: pen.o }
  const outline = () => pen.line(r, { close: true, w: pen.w, dash: pen.dash })
  const inward = (d: number, dash?: number[]) => pen.line(r.slice(0, 1).flatMap((x) => inset(x, pen.mm(d)) ?? []).length ? [inset(r[0], pen.mm(d))!] : [], { close: true, dash })
  /** Znak w środku, gdy się mieści. */
  const middle = (half: number, put: (p: Pt) => void) => {
    const c = inner(r)
    if (c.d >= pen.mm(half)) put(c.p)
  }
  const fillGrid = (dx: number, dy: number, half: number, put: (p: Pt, i: number, j: number) => void, more?: [Pt, (p: Pt) => void]) => {
    let n = pen.grid(r, dx, dy, half, put)
    if (more) n += pen.grid(r, dx, dy, half, more[1], more[0])
    const b = box(r[0])
    // Mały wielobok dostaje jeden znak, o ile się w nim mieści.
    if (!n && pen.seen([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], 0) && b[2] - b[0] < pen.mm(2 * dx)) middle(half, (p) => put(p, 0, 0))
  }
  if (code !== 'OTDO') outline()
  switch (code) {
    case 'OTDO':
      pen.fill(r)
      break
    case 'EGBT':
    case 'OTBT':
      inward(1)
      break
    case 'EGBW':
    case 'OTBW':
      inward(1, [1, 1])
      break
    case 'EGBI':
    case 'OTBI':
      inward(1, [0.18, 0.82])
      break
    case 'OTBB':
      inward(1, [2, 1])
      break
    case 'OTDK':
      inward(2)
      break
    case 'EGBS':
    case 'OTBS':
    case 'OTKS': {
      // Stopnie w poprzek kierunku biegu; bez polilinii kierunkowej: schody budynku wzdłuż dłuższego boku, w ciągu w poprzek.
      const way = o.g.poliliniaKierunkowa?.[0]
      const long = longest(r[0])
      const run = way && way.length > 1 && dist(way[0], way[way.length - 1]) > 0 ? null : code === 'OTKS' ? long : left(long)
      const marks: Pt[][] = []
      const step = (p: Pt, d: Pt, near: boolean) => {
        for (const [s, e] of chords(r, p, left(d))) if (!near || (s <= 1e-6 && e >= -1e-6)) marks.push([add(p, left(d), s), add(p, left(d), e)])
      }
      if (run) {
        const t = r[0].map((q) => q[0] * run[0] + q[1] * run[1])
        const [lo, hi] = [Math.min(...t), Math.max(...t)]
        for (let s = lo + pen.mm(1); s < hi - pen.mm(0.2); s += pen.mm(1)) step([run[0] * s, run[1] * s], run, false)
      } else {
        // Łamana wychodzi poza schody albo do nich nie sięga, więc liczy się tylko część wewnątrz.
        const line = clean(way!)
        for (let s = pen.mm(1); s < lengthOf(line); s += pen.mm(1)) {
          const q = at(line, s)
          if (inside(r, q.p)) step(q.p, q.d, true)
        }
      }
      pen.line(marks)
      break
    }
    case 'EGBJ':
    case 'OTBJ': {
      const dots: Pt[][] = []
      const put = (p: Pt) => void dots.push([add(p, [-pen.mm(0.09), 0]), add(p, [pen.mm(0.09), 0])])
      pen.grid(r, 2, 2, 0.1, put)
      pen.grid(r, 2, 2, 0.1, put, [1, 1])
      pen.line(dots)
      break
    }
    case 'OTDA': {
      // Kwadraty słupów w narożnikach.
      const [n, way] = [r[0].length, area2(r[0]) > 0 ? 1 : -1]
      const marks: Pt[][] = []
      r[0].forEach((p, i) => {
        const [a, b] = [unit(sub(r[0][(i + n - 1) % n], p)), unit(sub(r[0][(i + 1) % n], p))]
        if (cross(b, a) * way < 0.3) return
        const s = pen.mm(1)
        marks.push([p, add(p, a, s), add(add(p, a, s), b, s), add(p, b, s), p])
      })
      pen.line(marks)
      break
    }
    case 'OTDT':
      middle(1, (p) => spray(pen, pen.frame(p), 0))
      break
    case 'OTDP':
      middle(1.5, (p) => monument(pen, pen.frame(p), -1.5))
      break
    case 'OTDN': {
      const d = longest(r[0])
      const t = r[0].map((q) => q[0] * d[0] + q[1] * d[1])
      const n = r[0][0][0] * -d[1] + r[0][0][1] * d[0]
      const slant: Pt = unit(add(d, left(d)))
      const marks: Pt[][] = []
      for (let s = Math.min(...t) + pen.mm(1); s < Math.max(...t); s += pen.mm(10))
        for (const k of [0, 1]) {
          const q: Pt = [d[0] * (s + pen.mm(k)) - d[1] * n, d[1] * (s + pen.mm(k)) + d[0] * n]
          for (const [a, b] of chords(r, q, slant)) marks.push([add(q, slant, a), add(q, slant, b)])
        }
      pen.line(marks)
      break
    }
    case 'OTZZ':
      fillGrid(10, 10, 1.1, (p, i, j) => ((i + j) % 2 ? pen.circle(p, 2, null) : GLYPHS.forest(pen, p)))
      break
    case 'OTZK':
      fillGrid(6, 6, 1.1, (p, i, j) => ((i + j) % 2 ? GLYPHS.open(pen, p) : pen.circle(p, 2, null)))
      break
    case 'OTZC':
      fillGrid(10, 6, 1.6, (p) => GLYPHS.cross(pen, p), [[5, 3], (p) => GLYPHS.cross(pen, p)])
      break
    case 'OTZT':
      fillGrid(10, 10, 1, (p) => GLYPHS.grass(pen, p), [[5, 5], (p) => GLYPHS.grass(pen, p)])
      break
    case 'OTSP':
    case 'OTSZ':
      middle(2.3, (p) => {
        const f = pen.frame(p)
        const at: Pt[] = code === 'OTSP' ? [[-3.8, 0.75], [0, 0.75], [3.8, 0.75], [-1.9, -0.75], [1.9, -0.75]] : [[-1.9, 0.75], [1.9, 0.75], [0, -0.75]]
        for (const [u, v] of at) pen.circle(f(u, v), 3, null)
      })
      break
    case 'OTWW':
    case 'OTWG':
    case 'OTRU':
    case 'OTRK': {
      const [from, to] = [o.g.poczatekGorySkarpy ?? [], o.g.koniecGorySkarpy ?? []]
      // Obiekt z kilku zboczy ma kilka par punktów; para należy do pierścienia, na którym leży.
      from.forEach((a, i) => {
        const b = to[i]
        if (!b) return
        const ring = r.reduce((x, y) => (edgeDist([y], a[0]) + edgeDist([y], b[0]) < edgeDist([x], a[0]) + edgeDist([x], b[0]) ? y : x))
        if (edgeDist([ring], a[0]) < 0.5 && edgeDist([ring], b[0]) < 0.5) slope(pen, ring, a[0], b[0])
      })
      break
    }
  }
  const s = signText(o, pen.s.sheet)
  if (!s || o.described) return
  const c = inner(r)
  if (OUTSIDE.has(code)) {
    const b = box(r[0])
    const gap = pen.mm(0.8)
    const mid = (b[1] + b[3]) / 2
    return pen.text(s, { x: b[2] + gap, y: mid, j: 4, a: 0 }, [{ x: b[0] - gap, y: mid, j: 6, a: 0 }, { x: (b[0] + b[2]) / 2, y: b[3] + gap, j: 2, a: 0 }, { x: (b[0] + b[2]) / 2, y: b[1] - gap, j: 8, a: 0 }])
  }
  // Wzdłuż obiektu wydłużonego; zwarty dostaje opis poziomy.
  const long = axis(r, c.p)
  const a = ALONG.has(code) && long.l > 5 * c.d ? upright(long.d) : 0
  pen.text(s, { x: c.p[0], y: c.p[1], j: 5, a })
}

function pointSign(pen: Pen, p: Pt) {
  const { code, o } = { code: pen.o.code, o: pen.o }
  const turn = o.turn ?? 0
  const f = pen.frame(p, turn)
  const rect = (w: number, h: number) => {
    const sq = [f(-w / 2, -h / 2), f(w / 2, -h / 2), f(w / 2, h / 2), f(-w / 2, h / 2)]
    pen.fill([sq], WHITE, 5)
    pen.line([sq], { close: true, top: 6 })
  }
  /** Odległość opisu od punktu [mm]. */
  let gap = 0.7
  switch (code) {
    case 'EGPG':
      if (o.variant & VARIANT_STABILIZED) pen.circle(p, 1)
      else {
        pen.fill([pen.ring(p, pen.mm(0.5))], WHITE, 5)
        pen.dot(p, 0.18)
      }
      break
    case 'SUWH':
      pen.circle(p, 2)
      pen.line([[f(0, 1), f(0, 2)], [f(-0.707, 1.293), f(0, 2), f(0.707, 1.293)]], { top: 6 })
      gap = 1.3
      break
    case 'SUWD':
      pen.circle(p, 2)
      pen.line([[f(0, 1), f(0, 2)], [f(-1, 2), f(0, 2), f(0.707, 1.293)]], { top: 6 })
      gap = 1.3
      break
    case 'SUWS':
    case 'SUWG':
      pen.circle(p, 3)
      pen.circle(p, 1)
      if (code === 'SUWG') pen.line([[f(0, 1.5), f(0, 2)], pen.arc(f, 0.5, 2, 0.5, 180, 0), pen.arc(f, -0.5, 2, 0.5, 0, 180)], { top: 6 })
      gap = 1.6
      break
    case 'SUKS':
    case 'SUPN':
    case 'SUPK':
    case 'EGBO':
    case 'OTBO':
    case 'OTDD':
      pen.circle(p, 1)
      break
    case 'SUPP':
      // Przewód napowietrzny biegnie przez słup bez przerwy (rozdz. 1 ust. 7).
      pen.circle(p, 1, null)
      break
    case 'SUKM':
      pen.circle(p, 2)
      gap = 1.1
      break
    case 'SUKE':
      pen.circle(p, 2)
      pen.line([[f(-1, 0), f(1, 0)], [f(0, -1), f(0, 1)]], { top: 6 })
      gap = 1.1
      break
    case 'SUKK':
      rect(2.1, 1)
      pen.line([[f(-0.35, -0.5), f(-0.35, 0.5)], [f(0.35, -0.5), f(0.35, 0.5)]], { top: 6 })
      gap = 1.2
      break
    case 'SUES':
    case 'SUGS':
    case 'SUTS':
      rect(2, 1)
      gap = 1.2
      break
    case 'SUPW': {
      const shape = o.p.ksztaltUrzadzenia
      if (shape === 'k') rect(1, 1)
      else if (shape === 'p') rect(1.5, 1)
      else pen.circle(p, 1)
      gap = 0.9
      break
    }
    case 'SUET':
      pen.dot(p, 0.5)
      break
    case 'SUTK':
      pen.dot(p, 1)
      break
    case 'SUEO':
    case 'SUEM':
      rays(pen, f)
      if (code === 'SUEO') pen.circle(p, 1)
      else pen.dot(p, 1)
      gap = 2
      break
    case 'SUEA': {
      const wing = (a: number): Pt[] => {
        const [c, s] = [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)]
        return [f(0, 3.2), f(1.8 * c, 3.2 + 1.8 * s), f(1.8 * c - 0.5 * s, 3.2 + 1.8 * s + 0.5 * c)]
      }
      for (const a of [112, -8, 232]) pen.fill([wing(a)], pen.c, 6)
      pen.fill([[f(0, 3.2), f(-0.25, 0), f(0.25, 0)]], pen.c, 6)
      break
    }
    case 'SUEL':
      pen.circle(p, 2.5)
      pen.text(signText(o, pen.s.sheet), { x: p[0], y: p[1], j: 5, a: 0 })
      return
    case 'SUTW':
      pen.line([[f(-1.5, 0), f(0, 3.7), f(1.5, 0)], [f(0, 0), f(0, 3.7)], pen.arc(f, 0, 3.7, 1.5, -60, 60), pen.arc(f, 0, 3.7, 1.5, 120, 240), pen.arc(f, 0, 3.7, 0.9, -46, 46), pen.arc(f, 0, 3.7, 0.9, 134, 226)], { top: 6 })
      pen.dot(f(0, 3.7), 0.7)
      break
    case 'SUPY':
      pen.circle(p, 1)
      pen.line([[f(0, 0.5), f(0, 3.8), f(-1.4, 3.2), f(-1.4, 7)], [f(-2.107, 6.293), f(-1.4, 7), f(-0.693, 6.293)]], { top: 6 })
      break
    case 'OTDF':
      pen.line([[f(0, 3), f(0, 0), f(1, 0)], [f(-1, 2), f(1, 2)]], { top: 6 })
      break
    case 'OTDT':
      pen.circle(p, 2)
      pen.line([[f(0, 1), f(0, 3)]], { top: 6 })
      spray(pen, f, 3)
      break
    case 'OTDP':
      monument(pen, f, 0)
      break
    case 'OTZL': {
      // Pięć łuków o promieniu 0,8 mm widocznych między promieniami 1,3 i 1,5 mm.
      const half = (Math.acos((1.3 * 1.3 - 0.7 * 0.7 - 0.8 * 0.8) / (2 * 0.7 * 0.8)) * 180) / Math.PI
      pen.line([72, 144, 216, 288, 0].map((a) => pen.arc(f, 0.7 * Math.cos((a * Math.PI) / 180), 0.7 * Math.sin((a * Math.PI) / 180), 0.8, a - half, a + half)), { top: 6 })
      pen.dot(p, 0.2)
      break
    }
    case 'OTZG':
      pen.line([Array.from({ length: 10 }, (_, i) => {
        const [a, r] = [((-90 + 36 * i) * Math.PI) / 180, i % 2 ? 1 : 1.77]
        return f(r * Math.cos(a), r * Math.sin(a))
      })], { close: true, top: 6 })
      pen.dot(p, 0.2)
      break
    case 'OTRS':
    case 'OTRN':
      pen.dot(p, 0.18)
      gap = 0.4
      break
    default:
      pen.dot(p, o.cls === 'GES_Rzedna' ? 0.3 : 0.8)
      gap = o.cls === 'GES_Rzedna' ? 0.4 : 0.6
  }
  const s = signText(o, pen.s.sheet)
  const g = pen.mm(gap)
  const where = (u: number, v: number, j: number): Place => ({ x: p[0] + u * g, y: p[1] + v * g, j, a: 0 })
  pen.text(s, where(1, 0.6, 1), [where(1, -0.6, 7), where(-1, 0.6, 3), where(-1, -0.6, 9), where(0, 1.3, 2), where(0, -1.3, 8)])
}

const rays = (pen: Pen, f: (u: number, v: number) => Pt) =>
  pen.line([45, 135, 225, 315].map((a) => [1.5, 2.5].map((r) => f(r * Math.cos((a * Math.PI) / 180), r * Math.sin((a * Math.PI) / 180)))), { top: 6 })

/** Obiekt z kilku punktów: lampy jednej latarni, nogi słupa kratowego. */
function manyPoints(pen: Pen, pts: Pt[]) {
  const { code } = pen.o
  const c: Pt = [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length]
  if (code === 'SUEO' || code === 'SUEM') {
    rays(pen, pen.frame(c))
    pen.dot(c, 0.18)
    for (const p of pts) code === 'SUEO' ? pen.circle(p, 1) : pen.dot(p, 1)
    return
  }
  if (code === 'SUPP') {
    const ring = [...pts].sort((a, b) => Math.atan2(a[1] - c[1], a[0] - c[0]) - Math.atan2(b[1] - c[1], b[0] - c[0]))
    pen.line([pts.length > 2 ? [...ring, ring[0]] : ring, ...(pts.length === 4 ? [[ring[0], ring[2]], [ring[1], ring[3]]] : [])], { dash: [1, 1] })
  }
  for (const p of pts) pointSign(pen, p)
}

/** Znak obiektu; `view` ogranicza wypełnienia dużych wieloboków do widocznego fragmentu. */
export function sign(o: SignObject, s: Scale, view?: number[]): Mark[] {
  if (!shownAt(o.code, s.sheet) || (o.cls === 'GES_Rzedna' && s.sheet > 1000)) return []
  const pen = new Pen(o, s, view)
  const pts = o.parts.flatMap((x) => (x.t === 'point' ? [x.p] : []))
  if (pts.length > 1) manyPoints(pen, pts)
  else if (pts.length) pointSign(pen, pts[0])
  for (const x of o.parts) {
    if (x.t === 'line') lineSign(pen, x.p)
    if (x.t === 'area') areaSign(pen, x.r)
  }
  // Opis ma obiekt, a nie każda jego część.
  const texts = pen.out.filter((m) => m.k === 'text')
  return o.parts.length > 1 && !/^SU.P$/.test(o.code) && texts.length > 1 ? pen.out.filter((m) => m.k !== 'text' || m === texts[0]) : pen.out
}

/** Opis zapisany w pliku: miejsce i obrót z pliku, treść podana albo ta ze znaku. */
export interface FileText extends Place {
  s: string
  /** Odnośnik do obiektu. */
  o: Pt | null
}
export function fileText(o: SignObject, t: FileText, s: Scale): Mark[] {
  const pen = new Pen({ ...o, described: false }, s)
  const text = t.s || signText(o, s.sheet)
  if (!text || (o.code && !shownAt(o.code, s.sheet)) || (o.cls === 'GES_Rzedna' && s.sheet > 1000)) return []
  pen.text(text, { x: t.x, y: t.y, j: t.j || 5, a: t.a })
  if (t.o && Math.hypot(t.o[0] - t.x, t.o[1] - t.y) > pen.mm(2.5)) pen.line([[[t.x, t.y], t.o]])
  return pen.out
}

/** Narożniki tekstu, bez obrotu w osiach tekstu. */
export function textBox(t: TextMark, at: Place = t): Pt[] {
  const [w, h] = [textWidth(t.s, t.h), t.h]
  const [u, v] = [-((at.j - 1) % 3) * (w / 2), -Math.floor((at.j - 1) / 3) * (h / 2)]
  const [c, s] = [Math.cos(at.a), Math.sin(at.a)]
  return ([[u, v], [u + w, v], [u + w, v + h], [u, v + h]] as Pt[]).map(([x, y]) => [at.x + x * c - y * s, at.y + x * s + y * c])
}

/** Wybiera miejsca opisów tak, żeby na siebie nie zachodziły; opisy z pliku (`fixed`) zostają, gdzie są. */
export function settle(texts: { mark: TextMark; fixed: boolean }[]) {
  const cell = Math.max(1e-6, ...texts.slice(0, 200).map((t) => t.mark.h * 6))
  const taken = new Map<string, number[][]>()
  const cells = (b: number[], f: (k: string) => void) => {
    for (let x = Math.floor(b[0] / cell); x <= Math.floor(b[2] / cell); x++) for (let y = Math.floor(b[1] / cell); y <= Math.floor(b[3] / cell); y++) f(`${x},${y}`)
  }
  const free = (b: number[]) => {
    let ok = true
    cells(b, (k) => (taken.get(k) ?? []).forEach((o) => (ok &&= b[0] >= o[2] || b[2] <= o[0] || b[1] >= o[3] || b[3] <= o[1])))
    return ok
  }
  const take = (b: number[]) => cells(b, (k) => void (taken.get(k)?.push(b) ?? taken.set(k, [b])))
  for (const t of texts) if (t.fixed) take(box(textBox(t.mark)))
  for (const { mark, fixed } of texts) {
    if (fixed) continue
    const good = [mark as Place, ...(mark.other ?? [])].find((p) => free(box(textBox(mark, p))))
    if (good && good !== mark) Object.assign(mark, { x: good.x, y: good.y, j: good.j, a: good.a })
    take(box(textBox(mark)))
  }
}
