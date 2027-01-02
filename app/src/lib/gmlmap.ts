// Warstwy GML na mapie: geometria rysowana własnym rendererem WebGL2 (GPU), etykiety
// i zaznaczenie w lekkich warstwach canvas, wybór obiektu przez siatkę indeksu przestrzennego.
import Feature from 'ol/Feature'
import type Map from 'ol/Map'
import { type Extent } from 'ol/extent'
import { dur, MOTION } from './motion'
import {
  GeometryCollection,
  LineString,
  MultiLineString,
  MultiPoint,
  MultiPolygon,
  Point,
  Polygon,
  type Geometry,
} from 'ol/geom'
import Layer from 'ol/layer/Layer'
import VectorLayer from 'ol/layer/Vector'
import VectorSource from 'ol/source/Vector'
import { Circle, Fill, Stroke, Style, Text } from 'ol/style'
import { GmlGpu } from './glrender'
import { timed } from './perf'
import { forEachSpan, parts, type Decoded } from './gmlbuf'
import type { ByFeature, CartoText } from './gml-engine'
import { chartSize, drawChart, type ChartConf } from './chart'
import { DATA_KEYS, resOf, tune, varsKey, type Styler, type Vars } from './style'
import type { GmlLayer } from './gml.svelte'
import { lastSheet, SHEET_END } from './gml2021/signscale'
import type { SignMap } from './gml2021/signmap'
import { pickPriority, styleOf, textStyle, type ClassStyle, type Rgba } from './gmlstyle'

export interface GmlLayerData {
  decoded: Decoded
  classes: string[]
  /** Listy w kolejności obiektów bufora (przy wycinku to nie są numery obiektów). */
  cls: ByFeature<number>
  labels: ByFeature<string>
  variant: ByFeature<number>
  /** Kody znaków umownych (słownik) i numer kodu dla każdego obiektu. */
  codes: string[]
  code: ByFeature<number>
  /** Zasięg całej warstwy, gdy bufor ma tylko jej wycinek. */
  extent?: Extent | null
  /** Warstwa z pliku innego niż GML: styl widoczny w każdej skali. */
  plain?: boolean
  /** Pełne znaki umowne (`gml2021/signmap.ts`) do skali 1:`reach`; `sheet` 0: dobrane do skali widoku, `exact`: w jego dokładnej skali. */
  signs?: { layer: GmlLayer; reach: number; sheet: number; exact?: boolean }
  /** Styl użytkownika klas obiektów: numer klasy stylu i etykieta obiektu w kolejności bufora. */
  look?: { styler: (cls: string) => Styler | undefined; style: ArrayLike<number>; labels: globalThis.Map<number, string>; labelled: Set<string>; vars: globalThis.Map<number, Vars>; moved: globalThis.Map<number, [number, number]>; charts: globalThis.Map<string, ChartConf> }
  /** Teksty kartograficzne z pliku; zastępują automatyczne etykiety opisywanych obiektów. */
  texts?: CartoText[]
}

/** Wyrównanie tekstu z justyfikacji 1–9 (układ klawiatury numerycznej: 7 lewy górny, 3 prawy dolny). */
function alignOf(j: number): [CanvasTextAlign, CanvasTextBaseline] {
  if (j < 1 || j > 9) return ['center', 'middle']
  const col = (j - 1) % 3
  const row = Math.floor((j - 1) / 3)
  return [(['left', 'center', 'right'] as const)[col], (['bottom', 'middle', 'top'] as const)[row]]
}

const css = (c: Rgba) =>
  `rgba(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)}, ${c[3]})`
const HALO = new Stroke({ color: '#ffffff', width: 3 })

/** Siatka do szybkiego znajdowania obiektów pod kursorem (bez obiektów OpenLayers dla każdego elementu). */
class GridIndex {
  readonly bbox: Float64Array
  private cells = new globalThis.Map<number, number[]>()
  private big: number[] = []
  private x0 = 0
  private y0 = 0
  private size = 1
  readonly extent: Extent | null

  constructor(d: Decoded) {
    this.bbox = new Float64Array(d.count * 4)
    let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity]
    const xy = d.coords
    let [a, b, c, e] = [0, 0, 0, 0]
    const span = (_kind: number, s: number, n: number) => {
      for (let k = 2 * s; k < 2 * (s + n); k += 2) {
        const [x, y] = [xy[k], xy[k + 1]]
        if (x < a) a = x
        if (x > c) c = x
        if (y < b) b = y
        if (y > e) e = y
      }
    }
    for (let i = 0; i < d.count; i++) {
      ;[a, b, c, e] = [Infinity, Infinity, -Infinity, -Infinity]
      forEachSpan(d, i, span)
      const o = 4 * i
      this.bbox[o] = a
      this.bbox[o + 1] = b
      this.bbox[o + 2] = c
      this.bbox[o + 3] = e
      if (a <= c) {
        minX = Math.min(minX, a)
        minY = Math.min(minY, b)
        maxX = Math.max(maxX, c)
        maxY = Math.max(maxY, e)
      }
    }
    this.extent = minX <= maxX ? [minX, minY, maxX, maxY] : null
    if (!this.extent) return
    this.x0 = minX
    this.y0 = minY
    this.size = Math.max(maxX - minX, maxY - minY, 1) / 256
    for (let i = 0; i < d.count; i++) {
      const o = 4 * i
      const [a, b, c, e] = [this.bbox[o], this.bbox[o + 1], this.bbox[o + 2], this.bbox[o + 3]]
      if (!(a <= c)) continue
      const [i0, j0, i1, j1] = [this.cx(a), this.cy(b), this.cx(c), this.cy(e)]
      // Obiekty obejmujące wiele komórek (np. obręby) trzymamy osobno.
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > 64) {
        this.big.push(i)
        continue
      }
      for (let ci = i0; ci <= i1; ci++) {
        for (let cj = j0; cj <= j1; cj++) {
          const k = ci * 4096 + cj
          let list = this.cells.get(k)
          if (!list) this.cells.set(k, (list = []))
          list.push(i)
        }
      }
    }
  }

  private cx(x: number) {
    return Math.floor((x - this.x0) / this.size)
  }

  private cy(y: number) {
    return Math.floor((y - this.y0) / this.size)
  }

  /** Kandydaci, których prostokąt otaczający zawiera punkt z tolerancją. */
  query(x: number, y: number, tol: number): number[] {
    const out = new Set<number>()
    for (let ci = this.cx(x - tol); ci <= this.cx(x + tol); ci++) {
      for (let cj = this.cy(y - tol); cj <= this.cy(y + tol); cj++) {
        for (const i of this.cells.get(ci * 4096 + cj) ?? []) out.add(i)
      }
    }
    for (const i of this.big) out.add(i)
    return [...out].filter((i) => {
      const [a, b, c, e] = this.bbox.subarray(4 * i, 4 * i + 4)
      return x >= a - tol && x <= c + tol && y >= b - tol && y <= e + tol
    })
  }
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const [dx, dy] = [bx - ax, by - ay]
  const l2 = dx * dx + dy * dy
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0
  return Math.hypot(px - ax - t * dx, py - ay - t * dy)
}

/** Czy punkt trafia w obiekt: odległość od punktu lub linii albo wnętrze wieloboku. */
function hits(d: Decoded, i: number, x: number, y: number, tol: number): boolean {
  const c = d.coords
  for (const p of parts(d, i)) {
    if (p.t === 'point') {
      if (Math.hypot(c[2 * p.c] - x, c[2 * p.c + 1] - y) <= tol) return true
      continue
    }
    const spans = p.t === 'line' ? [[p.c, p.n]] : p.rings
    let inside = false
    for (const [s, n] of spans) {
      for (let k = s; k < s + n - 1; k++) {
        const [ax, ay, bx, by] = [c[2 * k], c[2 * k + 1], c[2 * k + 2], c[2 * k + 3]]
        if (segDist(x, y, ax, ay, bx, by) <= tol) return true
        if (p.t === 'polygon' && ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
      }
    }
    if (inside) return true
  }
  return false
}

/** Geometria OpenLayers jednego obiektu (do zaznaczenia). */
function geometryOf(d: Decoded, i: number): Geometry | null {
  const ps = parts(d, i)
  if (ps.length === 0) return null
  const flat = (s: number, n: number) => Array.from(d.coords.subarray(2 * s, 2 * (s + n)))
  const one = (p: (typeof ps)[number]): Geometry => {
    if (p.t === 'point') return new Point(flat(p.c, 1))
    if (p.t === 'line') return new LineString(flat(p.c, p.n), 'XY')
    const coords: number[] = []
    const ends: number[] = []
    for (const [s, n] of p.rings) {
      coords.push(...flat(s, n))
      ends.push(coords.length)
    }
    return new Polygon(coords, 'XY', ends)
  }
  if (ps.length === 1) return one(ps[0])
  const kinds = new Set(ps.map((p) => p.t))
  if (kinds.size === 1) {
    const g = ps.map(one)
    if (ps[0].t === 'point') return new MultiPoint(g.map((x) => (x as Point).getCoordinates()))
    if (ps[0].t === 'line') return new MultiLineString(g.map((x) => (x as LineString).getCoordinates()))
    return new MultiPolygon(g.map((x) => (x as Polygon).getCoordinates()))
  }
  return new GeometryCollection(ps.map(one))
}

/** Miejsce etykiety: punkt albo środek wierzchołków pierścienia zewnętrznego lub linii. */
export function labelAnchor(d: Decoded, i: number): number[] | null {
  const p = parts(d, i)[0]
  if (!p) return null
  if (p.t === 'point') return [d.coords[2 * p.c], d.coords[2 * p.c + 1]]
  const [s, n] = p.t === 'line' ? [p.c, p.n] : p.rings[0]
  const m = p.t === 'polygon' ? n - 1 : n
  let [x, y] = [0, 0]
  for (let k = s; k < s + m; k++) {
    x += d.coords[2 * k]
    y += d.coords[2 * k + 1]
  }
  return m > 0 ? [x / m, y / m] : null
}

/** Linia obiektu do opisu wzdłuż niej; `null`, gdy to nie linia. */
function lineOf(d: Decoded, i: number): LineString | null {
  const p = parts(d, i)[0]
  return p?.t === 'line' ? new LineString(Array.from({ length: p.n }, (_, k) => [d.coords[2 * (p.c + k)], d.coords[2 * (p.c + k) + 1]])) : null
}

/**
 * Style obiektów warstwy. Styl liczony raz na (klasa, kod znaku, wariant); grupy o tym samym stylu i klasie trafiają
 * razem na GPU.
 */
export function groupStyles(data: GmlLayerData) {
  const d = data.decoded
  const groups = new globalThis.Map<number | string, { cls: string; style: ClassStyle; list: number[]; turns: number[] }>()
  const styles = new Array<ClassStyle>(d.count)
  const custom = data.classes.map((c) => data.look?.styler(c))
  for (let i = 0; i < d.count; i++) {
    const c = data.cls[i]
    const own = custom[c]
    const [k, v] = [data.code?.[i] ?? 0, data.variant[i] ?? 0]
    const n = own ? (data.look!.style[i] ?? 0) : 0
    const auto = (c * 4096 + k) * 256 + v
    // Styl użytkownika: klasa stylu, a przy symbolach automatycznych także znak.
    const vars = own ? data.look!.vars.get(i) : undefined
    const base = vars && own!(n, () => styleOf(data.classes[c], data.codes?.[k] ?? '', v, data.plain))
    const line = !!vars && !!base!.line && parts(d, i)[0]?.t === 'line'
    const key = own ? `${n}|${auto}${vars ? `|${line}${varsKey(vars, !!(base!.point?.ground || base!.line?.ground))}` : ''}` : auto
    let g = groups.get(key)
    if (!g) {
      const cls = data.classes[c]
      groups.set(key, (g = { cls, style: vars && base!.maxRes >= 0 ? tune(base!, vars, line) : own ? own(n, () => styleOf(cls, data.codes?.[k] ?? '', v, data.plain)) : styleOf(cls, data.codes?.[k] ?? '', v, data.plain), list: [], turns: [] }))
    }
    styles[i] = g.style
    if (g.style.maxRes < 0) continue
    g.list.push(i)
    // Obrót ma każdy obiekt osobno, w buforze punktów; reszta grupy dostaje znacznik braku obrotu.
    const turn = vars?.[1]
    if (typeof turn === 'number' && Number.isFinite(turn)) g.turns[g.list.length - 1] = (turn * Math.PI) / 180
  }
  return { groups: [...groups.values()], styles }
}

/** Opis obiektu na mapie: z wyrażenia stylu albo automatyczny; pusty, gdy zastępuje go tekst z pliku. */
export function labelText(data: GmlLayerData, i: number, s: ClassStyle, described: Set<number>): string {
  const cls = data.classes[data.cls[i]]
  const own = data.look?.styler(cls)
  const text = own && data.look!.labelled.has(cls) ? data.look!.labels.get(i) : data.labels[i]
  return !s.label || !text || (described.has(i) && !own) ? '' : text
}
/** Wartości wykresu obiektu; `undefined`, gdy warstwa go nie ma albo obiekt jest ukryty. */
export const chartValues = (data: GmlLayerData, i: number, s: ClassStyle) =>
  data.look?.charts.has(data.classes[data.cls[i]]) && s.maxRes >= 0 ? data.look.vars.get(i)?.slice(DATA_KEYS.length) : undefined

/** Klasa rysowana pełnym znakiem; styl użytkownika ma pierwszeństwo. */
export const hasSign = (data: GmlLayerData, i: number) =>
  !!data.signs && (/^(EG|SU|OT)[A-Z]{2}$/.test(data.codes[data.code[i]] ?? '') || data.classes[data.cls[i]] === 'GES_Rzedna') && !data.look?.styler(data.classes[data.cls[i]])

/** Mianownik skali, od którego obiekt ma znak uproszczony. Przy stałej skali mapy widoczność jest dokładnie jak na arkuszu. */
const signEnd = (data: GmlLayerData, i: number) =>
  data.signs!.sheet ? data.signs!.reach : Math.min(data.signs!.reach, SHEET_END[lastSheet(data.codes[data.code[i]] ?? '')])
/** Styl rysowania obiektu o stylu `s`: uproszczony znak tylko poza skalą pełnego. */
const drawn = (e: Entry, i: number, s: ClassStyle) => e.far.get(s)?.get(signEnd(e.data, i)) ?? s

export interface Entry {
  data: GmlLayerData
  index: GridIndex
  styles: ClassStyle[]
  /** Style rysowane tylko poza skalą pełnych znaków, według stylu do wyboru obiektów i końca tej skali. */
  far: globalThis.Map<ClassStyle, globalThis.Map<number, ClassStyle>>
  labels: Feature[]
  charts: Feature[]
  visible: boolean
  hidden: Set<string>
  /** Miejsce obiektu w buforze wycinka; `null`: miejsce to numer. */
  at: globalThis.Map<number, number> | null
}

const numOf = (e: Entry, k: number) => e.data.decoded.nums?.[k] ?? k
const placeOf = (e: Entry, i: number) => (e.at ? e.at.get(i) : i)

/** Sąsiednie w drzewie warstwy z plików, rysowane na jednym płótnie. */
export interface GmlRun {
  ids: string[]
  z: number
  opacity: number
}

export class GmlMapLayers {
  private gpu: GmlGpu
  /** Warstwy OpenLayers dla kolejnych ciągów warstw z plików (od spodu). */
  private gpuLayers: Layer[] = []
  private runs: GmlRun[] = []
  private entries = new globalThis.Map<string, Entry>()
  /** Pełne znaki umowne; kod pobiera się przy pierwszej warstwie, która ich potrzebuje. */
  signs: SignMap | null = null
  private signsIn: Promise<SignMap> | null = null
  private labelSource = new VectorSource()
  readonly labelLayer: VectorLayer
  /** Linie od przesuniętych etykiet do obiektów. */
  private leaderSource = new VectorSource()
  private leaderLayer = new VectorLayer({
    source: this.leaderSource,
    zIndex: 19,
    style: (f, res) => {
      const s = f.get('style') as ClassStyle
      if (!s.label || res > s.label.maxRes || res > s.maxRes || res < (s.minRes ?? 0)) return undefined
      return new Style({ stroke: new Stroke({ color: css(s.label.color), width: 1 }) })
    },
  })
  /** Wykresy na obiektach, pod etykietami. */
  private chartSource = new VectorSource()
  private chartLayer = new VectorLayer({
    source: this.chartSource,
    zIndex: 18,
    // Duże koło obiektu tuż za krawędzią widoku też ma być widać.
    renderBuffer: 400,
    style: (f, res) => {
      const { chart, values, style: s } = f.getProperties() as { chart: ChartConf; values: unknown[]; style: ClassStyle }
      if (res > s.maxRes || res < (s.minRes ?? 0) || (chart.maxScale && res > resOf(chart.maxScale))) return undefined
      let st = f.get('drawn') as Style | undefined
      if (!st) {
        st = new Style({ renderer: (at, state) => drawChart(state.context as CanvasRenderingContext2D, (at as number[])[0], (at as number[])[1], chart, values, state.pixelRatio) })
        ;(f as Feature).set('drawn', st, true)
      }
      return st
    },
  })
  private selSource = new VectorSource()
  private selected: string[] = []
  /** Warstwy, których etykiety są jeszcze w budowie. */
  readonly labelling = new Set<Entry>()
  private labelStyles = new globalThis.Map<string, Style>()

  constructor(private map: Map) {
    this.gpu = new GmlGpu()
    this.gpu.onart = () => this.changed()
    map.addLayer(this.chartLayer)
    map.addLayer(this.leaderLayer)
    this.labelLayer = new VectorLayer({
      source: this.labelSource,
      declutter: true,
      maxResolution: 25,
      zIndex: 20,
      style: (f, res) => this.labelStyle(f as Feature, res),
    })
    map.addLayer(this.labelLayer)
    map.addLayer(
      new VectorLayer({
        source: this.selSource,
        zIndex: 21,
        style: new Style({
          stroke: new Stroke({ color: '#22d3ee', width: 4 }),
          fill: new Fill({ color: 'rgba(34, 211, 238, 0.25)' }),
          image: new Circle({
            radius: 7,
            fill: new Fill({ color: '#22d3ee' }),
            stroke: new Stroke({ color: '#111', width: 1.5 }),
          }),
        }),
      }),
    )
  }

  /** Czeka na znaki z obrazków. */
  async artReady() {
    while (this.gpu.loading.size) await Promise.all([...this.gpu.loading])
  }

  async signsReady() {
    await (await this.signsIn)?.ready()
  }

  get gpuInfo() {
    return this.gpu.renderer
  }

  private labelStyle(f: Feature, res: number): Style | undefined {
    const s = f.get('style') as ClassStyle
    if (!s.label || res > s.label.maxRes || res > s.maxRes || res < (s.minRes ?? 0)) return undefined
    const carto = f.get('carto') as { j: number; a: number } | undefined
    if (carto) {
      // Tekst z pliku: położenie, wyrównanie i obrót jak na mapie zasadniczej.
      const [align, baseline] = alignOf(carto.j)
      const key = `c|${css(s.label.color)}|${s.label.font}|${align}|${baseline}`
      let st = this.labelStyles.get(key)
      if (!st) {
        st = new Style({
          text: new Text({
            font: s.label.font,
            textAlign: align,
            rotateWithView: true,
            textBaseline: baseline,
            fill: new Fill({ color: css(s.label.color) }),
            stroke: HALO,
            overflow: true,
          }),
        })
        this.labelStyles.set(key, st)
      }
      const t = st.getText()!
      t.setText(f.get('label'))
      // OpenLayers obraca zgodnie z ruchem wskazówek zegara.
      t.setRotation(-carto.a)
      return st
    }
    const pt = !!f.get('pt')
    const along = f.getGeometry()!.getType() === 'LineString'
    const h = s.label.halo
    const moved = !!f.get('moved')
    const under = moved ? 0 : ((f.get('under') as number | undefined) ?? 0)
    const key = `${css(s.label.color)}|${s.label.font}|${pt}|${along}|${moved}|${under}|${h ? `${h.color}${h.width}` : h}`
    let st = this.labelStyles.get(key)
    if (!st) {
      st = new Style({
        text: new Text({
          font: s.label.font,
          // Pod wykresem, żeby na niego nie zachodziła.
          offsetY: under || (pt && !moved ? -10 : 0),
          // Etykieta ustawiona ręcznie jest zawsze widoczna, a pozostałe ją omijają.
          ...(moved ? { declutterMode: 'obstacle' as const } : {}),
          fill: new Fill({ color: css(s.label.color) }),
          stroke: h === null ? undefined : h ? new Stroke({ color: h.color, width: h.width }) : HALO,
          overflow: !pt && !along,
          ...(along ? { placement: 'line' as const, repeat: 400, maxAngle: Math.PI / 5, offsetY: -8 } : {}),
        }),
      })
      this.labelStyles.set(key, st)
    }
    st.getText()!.setText(f.get('label'))
    return st
  }

  /** Wymienia geometrię warstwy (po wczytaniu albo po zmianie układu projektu). */
  set(id: string, data: GmlLayerData, visible: boolean, hidden: string[]) {
    this.remove(id)
    const d = data.decoded
    const { groups, styles } = groupStyles(data)
    // Uproszczony znak zostaje do wyboru obiektu, a rysuje się dopiero poza skalą pełnych znaków.
    const far: Entry['far'] = new globalThis.Map()
    if (data.signs) {
      for (const g of groups) {
        // Grupa ma jeden kod znaku, ale jeden styl mogą mieć grupy widoczne do różnych skal.
        if (!g.list.length || !hasSign(data, g.list[0])) continue
        const end = signEnd(data, g.list[0])
        const s = { ...g.style, minRes: Math.max(resOf(end), g.style.minRes ?? 0), limited: true }
        far.set(g.style, (far.get(g.style) ?? new globalThis.Map()).set(end, s))
        g.style = s
      }
      this.signsIn ??= import('./gml2021/signmap').then((m) => {
        this.signs = new m.SignMap(this.map, this.entries, (id) => this.plain(id))
        this.signs.arrange(this.runs)
        return this.signs
      })
      // Bez połączenia kod znaków może się nie pobrać; zostają uproszczone.
      this.signsIn.catch(() => {
        this.signsIn = null
        this.plain(id)
      })
    }
    timed('GPU: bufory warstwy', () => this.gpu.set(id, d, groups, visible, hidden))
    const index = timed('indeks przestrzenny', () => new GridIndex(d))
    const entry: Entry = {
      data,
      index,
      styles,
      far,
      labels: [],
      charts: [],
      visible,
      hidden: new Set(hidden),
      at: d.nums ? new globalThis.Map([...d.nums].map((n, k) => [n, k])) : null,
    }
    this.entries.set(id, entry)
    this.signs?.stale()
    if (d.nums) this.setSelection(this.selected)
    // Etykiety automatyczne są tylko z bliska; własne mogą być widoczne w każdej skali.
    if (data.look) this.labelLayer.setMaxResolution(Infinity)
    this.changed()
    this.buildLabels(id, entry)
  }

  /** Warstwa bez pełnych znaków: uproszczone są w każdej skali. */
  private plain(id: string) {
    const e = this.entries.get(id)
    if (e?.data.signs) this.set(id, { ...e.data, signs: undefined }, e.visible, [...e.hidden])
  }

  /** Etykiety tworzone partiami w tle, żeby nie blokować interfejsu przy dużych warstwach. */
  private buildLabels(id: string, entry: Entry) {
    const { data, styles } = entry
    const d = data.decoded
    const texts = data.texts ?? []
    // Opisy bez wskazanego obiektu też rysują pełne znaki.
    const loose: ClassStyle | null = data.signs ? { order: 0, maxRes: 50, minRes: resOf(data.signs.reach), limited: true } : null
    const described = new Set<number>()
    for (const t of texts) if (t.t !== null) described.add(t.t)
    let i = 0
    let k = 0
    this.labelling.add(entry)
    const step = () => {
      if (this.entries.get(id) !== entry) return void this.labelling.delete(entry)
      const endText = Math.min(texts.length, k + 20000)
      for (; k < endText; k++) {
        const t = texts[k]
        const target = t.t ?? t.f
        const f = new Feature(new Point([t.x, t.y]))
        f.setProperties(
          {
            label: t.s,
            style: textStyle(t.t === null && loose ? loose : drawn(entry, target, styles[target])),
            cls: data.classes[data.cls[target]],
            key: `${id}:${target}`,
            carto: { j: t.j, a: t.a },
          },
          true,
        )
        entry.labels.push(f)
      }
      const end = Math.min(d.count, i + 20000)
      for (; i < end; i++) {
        const s = styles[i]
        const chart = data.look?.charts.get(data.classes[data.cls[i]])
        const values = chartValues(data, i, s)
        const big = values ? chartSize(chart!, values) : 0
        if (big) {
          const c = labelAnchor(d, i)
          if (c) {
            const f = new Feature(new Point(c))
            f.setProperties({ chart, values, style: s, cls: data.classes[data.cls[i]] }, true)
            entry.charts.push(f)
          }
        }
        const text = labelText(data, i, s, described)
        if (!text || !s.label) continue
        const at = labelAnchor(d, i)
        if (!at) continue
        const by = data.look?.moved.get(i)
        const path = s.label.along && !by ? lineOf(d, i) : null
        const f = new Feature(path ?? new Point(by ? [at[0] + by[0], at[1] + by[1]] : at))
        f.setProperties(
          {
            label: text,
            style: drawn(entry, i, s),
            cls: data.classes[data.cls[i]],
            key: `${id}:${numOf(entry, i)}`,
            home: at,
            moved: !!by,
            ...(big ? { under: Math.round(chart!.kind === 'pie' ? big / 2 : 0) + 9 } : {}),
            pt:
              entry.index.bbox[4 * i] === entry.index.bbox[4 * i + 2] &&
              entry.index.bbox[4 * i + 1] === entry.index.bbox[4 * i + 3],
          },
          true,
        )
        entry.labels.push(f)
      }
      if (i < d.count || k < texts.length) setTimeout(step)
      else {
        this.labelling.delete(entry)
        this.refreshLabels()
      }
    }
    setTimeout(step)
  }

  private refreshLabels() {
    this.labelSource.clear(true)
    const all: Feature[] = []
    const charts: Feature[] = []
    for (const e of this.entries.values()) {
      if (!e.visible) continue
      for (const f of e.charts) if (!e.hidden.has(f.get('cls'))) charts.push(f)
      for (const f of e.labels) if (!e.hidden.has(f.get('cls'))) all.push(f)
    }
    this.labelSource.addFeatures(all)
    this.chartSource.clear(true)
    this.chartSource.addFeatures(charts)
    this.refreshLeaders()
  }

  private refreshLeaders() {
    const out: Feature[] = []
    for (const f of this.labelSource.getFeatures()) {
      const s = f.get('style') as ClassStyle
      if (!f.get('moved') || !s.label?.leader) continue
      const line = new Feature(new LineString([f.get('home') as number[], (f.getGeometry() as Point).getCoordinates()]))
      line.set('style', s, true)
      out.push(line)
    }
    this.leaderSource.clear(true)
    this.leaderSource.addFeatures(out)
  }

  /** Przeciągana etykieta: `null` przesunięcie wraca na miejsce automatyczne. Oddaje klucz obiektu i przesunięcie. */
  placeLabel(f: Feature, at: number[] | null): { key: string; by: [number, number] | null } {
    const home = f.get('home') as number[]
    f.setGeometry(new Point(at ?? home))
    f.set('moved', !!at)
    this.refreshLeaders()
    return { key: f.get('key') as string, by: at && [at[0] - home[0], at[1] - home[1]] }
  }

  setVisibility(id: string, visible: boolean, hidden: string[]) {
    const e = this.entries.get(id)
    if (!e) return
    const same = e.visible === visible && hidden.length === e.hidden.size && hidden.every((h) => e.hidden.has(h))
    if (same) return
    const toggled = e.visible !== visible
    e.visible = visible
    e.hidden = new Set(hidden)
    this.signs?.stale()
    if (toggled && dur(MOTION.base)) return this.fade(id, visible, hidden)
    this.gpu.setVisibility(id, visible, hidden)
    this.refreshLabels()
    this.changed()
  }

  private fading = new globalThis.Map<string, number>()
  /** Włączenie albo wyłączenie warstwy przez zmianę krycia (wyłączana jest rysowana do końca przejścia). */
  private fade(id: string, visible: boolean, hidden: string[]) {
    cancelAnimationFrame(this.fading.get(id) ?? 0)
    const t0 = performance.now()
    const ms = MOTION.base
    if (visible) {
      this.gpu.setAlpha(id, 0)
      this.gpu.setVisibility(id, true, hidden)
    } else this.refreshLabels()
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / ms)
      const e = 1 - (1 - k) ** 3
      this.gpu.setAlpha(id, visible ? e : 1 - e)
      this.changed()
      if (k < 1) return void this.fading.set(id, requestAnimationFrame(step))
      this.fading.delete(id)
      this.gpu.setAlpha(id, 1)
      this.gpu.setVisibility(id, visible, hidden)
      if (visible) this.refreshLabels()
      this.changed()
    }
    this.fading.set(id, requestAnimationFrame(step))
  }

  setLabel(id: string, i: number, label: string) {
    this.entries
      .get(id)
      ?.labels.find((f) => f.get('key') === `${id}:${i}`)
      ?.set('label', label)
  }

  remove(id: string) {
    if (!this.entries.has(id)) return
    this.gpu.remove(id)
    this.entries.delete(id)
    this.signs?.stale()
    this.refreshLabels()
    this.changed()
  }

  /**
   * Ciągi warstw rysowanych razem, od spodu. Płótno WebGL jest jedno: najwyższy ciąg pokazuje je
   * wprost, a niższe dostają kopię, bo między nimi leżą warstwy usług albo rastrów.
   */
  arrange(runs: GmlRun[]) {
    this.runs = runs
    while (this.gpuLayers.length > runs.length) this.map.removeLayer(this.gpuLayers.pop()!)
    while (this.gpuLayers.length < runs.length) {
      const k = this.gpuLayers.length
      const copy = document.createElement('canvas')
      copy.style.cssText = this.gpu.canvas.style.cssText
      const layer = new Layer({
        render: (frame) => {
          const run = this.runs[k]
          const direct = k === this.runs.length - 1 && run.opacity === 1
          return this.gpu.render(frame, run.ids, direct ? null : copy, run.opacity)
        },
      })
      this.gpuLayers.push(layer)
      this.map.addLayer(layer)
    }
    runs.forEach((r, k) => this.gpuLayers[k].setZIndex(r.z))
    this.signs?.arrange(runs)
    this.changed()
  }

  private changed() {
    for (const l of this.gpuLayers) l.changed()
  }

  keep(ids: string[]) {
    for (const id of [...this.entries.keys()]) if (!ids.includes(id)) this.remove(id)
  }

  setSelection(keys: Iterable<string>) {
    this.selected = [...keys]
    this.selSource.clear(true)
    const out: Feature[] = []
    for (const k of this.selected) {
      const [id, i] = k.split(':')
      const e = this.entries.get(id)
      const at = e && placeOf(e, Number(i))
      const g = e && at !== undefined && at < e.data.decoded.count && geometryOf(e.data.decoded, at)
      if (g) out.push(new Feature(g))
    }
    this.selSource.addFeatures(out)
  }

  /** Zasięg obiektów (kluczy) albo całej warstwy. */
  extent(target: string[] | { layer: string }): Extent | null {
    if ('layer' in target) {
      const e = this.entries.get(target.layer)
      return e?.data.extent ?? e?.index.extent ?? null
    }
    let ext: Extent | null = null
    for (const k of target) {
      const [id, si] = k.split(':')
      const e = this.entries.get(id)
      if (!e) continue
      const at = placeOf(e, Number(si))
      if (at === undefined) continue
      const b = e.index.bbox.subarray(4 * at, 4 * at + 4)
      if (!(b[0] <= b[2])) continue
      ext = ext
        ? [Math.min(ext[0], b[0]), Math.min(ext[1], b[1]), Math.max(ext[2], b[2]), Math.max(ext[3], b[3])]
        : [...b]
    }
    return ext
  }

  /** Geometrie widocznych obiektów w zasięgu (do przyciągania przy edycji), najwyżej `limit`. */
  geometriesIn(extent: Extent, limit: number): Geometry[] {
    const out: Geometry[] = []
    for (const e of this.entries.values()) {
      if (!e.visible) continue
      const b = e.index.bbox
      for (let i = 0; i < e.data.decoded.count && out.length < limit; i++) {
        const o = 4 * i
        if (!(b[o] <= b[o + 2]) || b[o] > extent[2] || b[o + 2] < extent[0] || b[o + 1] > extent[3] || b[o + 3] < extent[1]) continue
        if (e.hidden.has(e.data.classes[e.data.cls[i]]) || e.styles[i].maxRes < 0) continue
        const g = geometryOf(e.data.decoded, i)
        if (g) out.push(g)
      }
    }
    return out
  }

  /** Klucze widocznych obiektów, których prostokąt przecina `extent` i które spełniają `test`. */
  keysIn(extent: Extent, test: (g: Geometry) => boolean): string[] {
    const out: string[] = []
    for (const [id, e] of this.entries) {
      if (!e.visible) continue
      const b = e.index.bbox
      for (let i = 0; i < e.data.decoded.count; i++) {
        const o = 4 * i
        if (!(b[o] <= b[o + 2]) || b[o] > extent[2] || b[o + 2] < extent[0] || b[o + 1] > extent[3] || b[o + 3] < extent[1]) continue
        if (e.hidden.has(e.data.classes[e.data.cls[i]]) || e.styles[i].maxRes < 0) continue
        const g = geometryOf(e.data.decoded, i)
        if (g && test(g)) out.push(`${id}:${numOf(e, i)}`)
      }
    }
    return out
  }

  /**
   * Wszystkie obiekty pod kursorem, w kolejności jak `pick`. `layers` ogranicza warstwy; `hidden` bierze też warstwy
   * wyłączone i obiekty poza skalą widoczności (klasy ukryte zostają pominięte).
   */
  pickAll(coordinate: number[], tolerance: number, resolution: number, layers: Set<string> | null, hidden: boolean): string[] {
    const [x, y] = coordinate
    const out: { key: string; prio: number; area: number }[] = []
    for (const [id, e] of this.entries) {
      if ((!e.visible && !hidden) || (layers && !layers.has(id))) continue
      for (const i of e.index.query(x, y, tolerance)) {
        const s = e.styles[i]
        if (e.hidden.has(e.data.classes[e.data.cls[i]])) continue
        if (!hidden && (resolution > s.maxRes || resolution < (s.minRes ?? 0))) continue
        if (!hits(e.data.decoded, i, x, y, tolerance)) continue
        const b = e.index.bbox.subarray(4 * i, 4 * i + 4)
        const area = (b[2] - b[0]) * (b[3] - b[1])
        out.push({ key: `${id}:${numOf(e, i)}`, prio: pickPriority(s, area === 0), area })
      }
    }
    return out.sort((a, b) => b.prio - a.prio || a.area - b.area).map((c) => c.key)
  }

  /** Obiekt pod kursorem: punkty przed liniami i powierzchniami, wyższe warstwy przed niższymi, mniejsze przed większymi. */
  pick(coordinate: number[], tolerance: number, resolution: number): string | null {
    const [x, y] = coordinate
    let best: { key: string; prio: number; area: number } | null = null
    for (const [id, e] of this.entries) {
      if (!e.visible) continue
      for (const i of e.index.query(x, y, tolerance)) {
        const s = e.styles[i]
        if (resolution > s.maxRes || resolution < (s.minRes ?? 0) || e.hidden.has(e.data.classes[e.data.cls[i]])) continue
        if (!hits(e.data.decoded, i, x, y, tolerance)) continue
        const b = e.index.bbox.subarray(4 * i, 4 * i + 4)
        const area = (b[2] - b[0]) * (b[3] - b[1])
        const cand = { key: `${id}:${numOf(e, i)}`, prio: pickPriority(s, area === 0), area }
        if (!best || cand.prio > best.prio || (cand.prio === best.prio && cand.area < best.area)) best = cand
      }
    }
    return best?.key ?? null
  }
}
