// Kompozycja wydruku: arkusz w milimetrach i elementy na nim. Sam opis, zapisywany w projekcie; rysuje go
// `sheet.ts`, ten sam dla podglądu i dla PDF. Moduł jest w części startowej, więc nie pobiera niczego więcej.
import { T } from '../i18n'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}
interface Base extends Box {
  id: string
}
export type GridKind = 'none' | 'cross' | 'lines'
export interface MapItem extends Base {
  type: 'map'
  /** Środek (wschód, północ) w układzie `crs`; bez niego środek mapy na ekranie. */
  center: [number, number] | null
  crs: string
  scale: number
  grid: GridKind
  /** Odstęp siatki w metrach; 0: 10 cm na papierze. */
  step: number
  coords: boolean
  /** Obrót mapy w prawo [g]. */
  turn: number
  /** Kompozycja warstw (`SavedView`); pusta: to, co na ekranie. */
  view?: string
}
export interface TextItem extends Base {
  type: 'text'
  text: string
  /** Wysokość pisma w punktach. */
  size: number
  bold: boolean
  align: 'left' | 'center' | 'right'
  color: string
}
export interface LegendItem extends Base {
  type: 'legend'
  /** Kompozycja warstw; pusta: ta sama co na głównej mapie. */
  view?: string
  title: string
  size: number
  columns: number
  /** Klucze pozycji ukrytych w tej legendzie. */
  hidden: string[]
}
export interface TableItem extends Base {
  type: 'table'
  columns: number
  cells: { label: string; value: string }[]
}
export interface ReportItem extends Base {
  type: 'report'
  size: number
}
export interface PointsItem extends Base {
  type: 'points'
  size: number
  columns: number
  selected: boolean
}
export interface ImageItem extends Base {
  type: 'image'
  data: string
}
export interface ChartItem extends Base {
  type: 'chart'
  title: string
  /** Warstwa i klasa (`warstwa\nklasa`), pole grupujące i to, co się sumuje: pole, `$area`, `$length`; puste: liczba obiektów. */
  layer: string
  field: string
  value: string
  unit: string
  kind: 'bars' | 'pie'
  size: number
  percent: boolean
  /** Barwy klas ze stylu warstwy zamiast własnych. */
  mapColors: boolean
}
/** Przekrój: oś i ustawienia wzięte z okna „Przekrój”. */
export interface SectionItem extends Base {
  type: 'section'
  at: [number, number][]
  names: string[]
  crs: string
  /** Mianowniki skali poziomej i pionowej; 0: dobrane do ramki. */
  hor: number
  ver: number
  near: number
  step: number
  skip: string[]
}
export interface PlainItem extends Base {
  type: 'scalebar' | 'north' | 'frame'
}
export type Item = MapItem | TextItem | LegendItem | TableItem | ReportItem | PointsItem | ImageItem | ChartItem | SectionItem | PlainItem
export type ItemType = Item['type']

/** Seria arkuszy: podział obszaru na siatkę arkuszy albo osobny arkusz dla każdego obiektu warstwy. */
export interface Series {
  kind: 'none' | 'grid' | 'features'
  /** Siatka: obszar do podziału; obiekty: warstwa i klasa (`warstwa\nklasa`). */
  area: 'view' | 'points' | 'layer'
  layer: string
  selected: boolean
  /** Zakładka sąsiednich arkuszy [%]. */
  overlap: number
  /** Obiekty: skala dobrana do obiektu zamiast stałej. */
  fit: boolean
}

export interface Layout {
  id: string
  name: string
  width: number
  height: number
  /** Rozdzielczość obrazu mapy [punktów na cal]. */
  dpi: number
  items: Item[]
  series: Series
}

/** Arkusze w układzie pionowym [mm]. */
export const PAPERS: [string, number, number][] = [
  ['A4', 210, 297],
  ['A3', 297, 420],
  ['A2', 420, 594],
  ['A1', 594, 841],
  ['A0', 841, 1189],
]
export const SCALES = [250, 500, 1000, 2000, 5000, 10000, 25000, 50000, 100000]
export const DPIS = [100, 150, 200, 300]
const MIN_SIDE = 50
const MAX_SIDE = 2000
/** Obraz (logo) jest w pliku projektu, więc jego rozmiar jest ograniczony (znaki w base64). */
export const MAX_IMAGE = 700_000

export const newId = () => Math.random().toString(36).slice(2, 9)
export const noSeries = (): Series => ({ kind: 'none', area: 'view', layer: '', selected: false, overlap: 5, fit: false })

export const ITEM_NAMES: Record<ItemType, string> = {
  map: T('Mapa'),
  text: T('Tekst'),
  legend: T('Legenda'),
  scalebar: T('Podziałka'),
  north: T('Strzałka północy'),
  table: T('Tabelka'),
  points: T('Wykaz punktów'),
  report: T('Raport z obliczeń'),
  chart: T('Wykres'),
  section: T('Przekrój'),
  image: T('Obraz'),
  frame: T('Ramka'),
}

/** Nowy element o typowym rozmiarze. */
export function newItem(type: ItemType, x = 20, y = 20): Item {
  const at = (w: number, h: number) => ({ id: newId(), x, y, w, h })
  switch (type) {
    case 'map':
      return { type, ...at(120, 90), center: null, crs: '', scale: 500, grid: 'cross', step: 0, coords: true, turn: 0 }
    case 'text':
      return { type, ...at(80, 8), text: T('Tekst'), size: 11, bold: false, align: 'left', color: '#111111' }
    case 'legend':
      return { type, ...at(60, 60), title: T('Legenda'), size: 8, columns: 1, hidden: [] }
    case 'table':
      return { type, ...at(90, 24), columns: 2, cells: [{ label: T('Skala'), value: '{skala}' }, { label: T('Data'), value: '{data}' }] }
    case 'points':
      return { type, ...at(120, 80), size: 8, columns: 1, selected: false }
    case 'report':
      return { type, ...at(170, 200), size: 8 }
    case 'chart':
      return { type, ...at(90, 60), title: '', layer: '', field: '', value: '', unit: '', kind: 'bars', size: 8, percent: false, mapColors: false }
    case 'section':
      return { type, ...at(180, 130), at: [], names: [], crs: '', hor: 0, ver: 0, near: 1, step: 0, skip: [] }
    case 'image':
      return { type, ...at(30, 30), data: '' }
    case 'scalebar':
      return { type, ...at(60, 9) }
    case 'north':
      return { type, ...at(10, 16) }
    case 'frame':
      return { type, ...at(100, 60) }
  }
}

/** Wzór wydruku; `pl/layouts.ts` dodaje wzory polskich map. */
export interface Template {
  id: string
  name: string
  about: string
  make: (width: number, height: number) => Item[]
  /** Wzór ma sens tylko pionowo albo tylko poziomo. */
  landscape?: boolean
}

const text = (b: Box, t: string, size: number, bold = false, align: TextItem['align'] = 'left'): TextItem => ({ type: 'text', id: newId(), ...b, text: t, size, bold, align, color: '#111111' })
const map = (b: Box, grid: GridKind = 'cross'): MapItem => ({ type: 'map', id: newId(), ...b, center: null, crs: '', scale: 500, grid, step: 0, coords: grid !== 'none', turn: 0 })
const table = (b: Box, columns: number, cells: [string, string][]): TableItem => ({ type: 'table', id: newId(), ...b, columns, cells: cells.map(([label, value]) => ({ label, value })) })
const legend = (b: Box, columns = 1): LegendItem => ({ type: 'legend', id: newId(), ...b, title: T('Legenda'), size: 8, columns, hidden: [] })
const plain = (type: PlainItem['type'], b: Box): PlainItem => ({ type, id: newId(), ...b })
export const parts = { text, map, table, legend, plain }

const standard = (): [string, string][] => [
  [T('Układ współrzędnych'), '{uklad}'],
  [T('Skala'), '{skala}'],
  [T('Wykonał'), ''],
  [T('Data'), '{data}'],
]

export const TEMPLATES: Template[] = [
  {
    id: 'mapa',
    name: T('Mapa z legendą'),
    about: T('Tytuł, mapa z siatką, legenda, podziałka, strzałka północy i tabelka'),
    make(w, h) {
      const m = 10
      if (w > h) {
        const side = Math.min(80, w * 0.24)
        const x = w - m - side
        return [
          text({ x: m, y: 8, w: w - 2 * m, h: 8 }, '{tytul}', 15, true),
          map({ x: m, y: 18, w: x - m - 4, h: h - 18 - 14 }),
          plain('north', { x: x + side - 11, y: 18, w: 11, h: 17 }),
          legend({ x, y: 18, w: side - 14, h: h - 18 - 14 - 46 }),
          plain('scalebar', { x, y: h - 14 - 42, w: side, h: 9 }),
          table({ x, y: h - 14 - 30, w: side, h: 30 }, 1, standard()),
          text({ x: m, y: h - 11, w: w - 2 * m, h: 5 }, '{zrodla}', 6.5),
        ]
      }
      const foot = 44
      return [
        text({ x: m, y: 8, w: w - 2 * m, h: 8 }, '{tytul}', 15, true),
        map({ x: m, y: 18, w: w - 2 * m, h: h - 18 - foot - 16 }),
        legend({ x: m, y: h - foot - 12, w: (w - 2 * m) * 0.55 - 4, h: foot }, 2),
        plain('north', { x: w - m - 11, y: h - foot - 13, w: 11, h: 17 }),
        plain('scalebar', { x: m + (w - 2 * m) * 0.55, y: h - foot - 8, w: 58, h: 9 }),
        table({ x: m + (w - 2 * m) * 0.55, y: h - foot + 7, w: (w - 2 * m) * 0.45, h: 25 }, 2, standard()),
        text({ x: m, y: h - 10, w: w - 2 * m, h: 5 }, '{zrodla}', 6.5),
      ]
    },
  },
  {
    id: 'sama',
    name: T('Sama mapa'),
    about: T('Mapa na cały arkusz z podpisem u dołu'),
    make: (w, h) => [
      map({ x: 10, y: 10, w: w - 20, h: h - 28 }),
      plain('scalebar', { x: w - 80, y: h - 15, w: 70, h: 9 }),
      text({ x: 10, y: h - 14, w: w - 100, h: 6 }, '{tytul} {nazwa}, {uklad}, {skala}', 9),
    ],
  },
  {
    id: 'wykaz',
    name: T('Wykaz współrzędnych'),
    about: T('Punkty projektu w tabeli; długi wykaz przechodzi na następne strony'),
    make: (w, h) => [
      text({ x: 15, y: 12, w: w - 30, h: 8 }, T('Wykaz współrzędnych'), 14, true),
      text({ x: 15, y: 21, w: w - 30, h: 5 }, '{projekt}, {uklad}, {data}', 9),
      { type: 'points', id: newId(), x: 15, y: 30, w: w - 30, h: h - 48, size: 8, columns: w > 250 ? 2 : 1, selected: false },
      text({ x: 15, y: h - 14, w: w - 30, h: 5 }, T('Strona {0} z {1}', '{arkusz}', '{arkuszy}'), 8, false, 'right'),
    ],
  },
  {
    id: 'raport',
    name: T('Raport z obliczeń'),
    about: T('Obliczenia zapisane w raporcie razem ze szkicami'),
    landscape: false,
    make: (w, h) => [
      { type: 'report', id: newId(), x: 18, y: 15, w: w - 33, h: h - 33, size: 8.5 },
      text({ x: 15, y: h - 14, w: w - 30, h: 5 }, T('Strona {0} z {1}', '{arkusz}', '{arkuszy}'), 8, false, 'right'),
    ],
  },
  { id: 'pusty', name: T('Pusty arkusz'), about: T('Elementy dodasz samodzielnie'), make: () => [] },
]

export function fromTemplate(t: Template, width: number, height: number): Layout {
  return { id: newId(), name: t.name, width, height, dpi: 200, items: t.make(width, height), series: noSeries() }
}

// --- Odczyt z pliku ---

const num = (v: unknown, alt: number, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : alt)
const str = (v: unknown, alt = '') => (typeof v === 'string' ? v.slice(0, 20_000) : alt)
const one = <V extends string>(v: unknown, list: readonly V[], alt: V): V => (list.includes(v as V) ? (v as V) : alt)
const COLOR = /^#[0-9a-f]{6}$/i
/** Tylko obrazy w treści: adres w pliku od kogoś innego łączyłby się z obcym serwerem. */
export const IMAGE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/

function cleanItem(v: unknown): Item | null {
  const o = v as Record<string, unknown>
  const type = o?.type as ItemType
  if (!o || !(type in ITEM_NAMES)) return null
  const base = newItem(type)
  const box = { id: str(o.id) || newId(), x: num(o.x, base.x, -500, MAX_SIDE), y: num(o.y, base.y, -500, MAX_SIDE), w: num(o.w, base.w, 2, MAX_SIDE), h: num(o.h, base.h, 2, MAX_SIDE) }
  switch (base.type) {
    case 'map': {
      const c = o.center
      const center = Array.isArray(c) && c.length === 2 && c.every((x) => typeof x === 'number' && Number.isFinite(x)) ? (c as [number, number]) : null
      return { ...base, ...box, center, crs: str(o.crs), scale: num(o.scale, 500, 1, 1e8), grid: one(o.grid, ['none', 'cross', 'lines'], 'cross'), step: num(o.step, 0, 0, 1e7), coords: o.coords !== false, turn: num(o.turn, 0, -400, 400), ...(o.view ? { view: str(o.view) } : {}) }
    }
    case 'text':
      return { ...base, ...box, text: str(o.text), size: num(o.size, 11, 3, 200), bold: o.bold === true, align: one(o.align, ['left', 'center', 'right'], 'left'), color: COLOR.test(str(o.color)) ? str(o.color) : '#111111' }
    case 'legend':
      return { ...base, ...box, title: str(o.title), size: num(o.size, 8, 3, 60), columns: num(o.columns, 1, 1, 6), hidden: Array.isArray(o.hidden) ? o.hidden.filter((x) => typeof x === 'string') : [], ...(o.view ? { view: str(o.view) } : {}) }
    case 'table': {
      const cells = Array.isArray(o.cells) ? o.cells.slice(0, 200).map((c) => ({ label: str(c?.label), value: str(c?.value) })) : []
      return { ...base, ...box, columns: num(o.columns, 1, 1, 12), cells }
    }
    case 'points':
      return { ...base, ...box, size: num(o.size, 8, 3, 40), columns: num(o.columns, 1, 1, 6), selected: o.selected === true }
    case 'report':
      return { ...base, ...box, size: num(o.size, 8, 3, 40) }
    case 'chart':
      return { ...base, ...box, title: str(o.title), layer: str(o.layer), field: str(o.field), value: str(o.value), unit: str(o.unit).slice(0, 20), kind: one(o.kind, ['bars', 'pie'], 'bars'), size: num(o.size, 8, 3, 40), percent: o.percent === true, mapColors: o.mapColors === true }
    case 'section': {
      const pair = (p: unknown): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === 'number' && Number.isFinite(x))
      const texts = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 1000) : [])
      return { ...base, ...box, at: Array.isArray(o.at) ? o.at.filter(pair).slice(0, 1000) : [], names: texts(o.names), crs: str(o.crs), hor: num(o.hor, 0, 0, 1e7), ver: num(o.ver, 0, 0, 1e7), near: num(o.near, 1, 0, 1000), step: num(o.step, 0, 0, 1e5), skip: texts(o.skip) }
    }
    case 'image':
      return { ...base, ...box, data: typeof o.data === 'string' && o.data.length <= MAX_IMAGE && IMAGE.test(o.data) ? o.data : '' }
    default:
      return { ...base, ...box }
  }
}

/** Kompozycje z pliku projektu albo pamięci przeglądarki: nieznane i uszkodzone części odpadają. */
export function cleanLayouts(list: unknown): Layout[] {
  if (!Array.isArray(list)) return []
  return list.slice(0, 100).flatMap((o) => {
    if (!o || typeof o !== 'object' || !Array.isArray(o.items)) return []
    const s = o.series ?? {}
    return [
      {
        id: str(o.id) || newId(),
        name: str(o.name) || T('Wydruk'),
        width: num(o.width, 210, MIN_SIDE, MAX_SIDE),
        height: num(o.height, 297, MIN_SIDE, MAX_SIDE),
        dpi: num(o.dpi, 200, 50, 600),
        items: o.items.slice(0, 200).flatMap((i: unknown) => cleanItem(i) ?? []),
        series: {
          kind: one(s.kind, ['none', 'grid', 'features'], 'none'),
          area: one(s.area, ['view', 'points', 'layer'], 'view'),
          layer: str(s.layer),
          selected: s.selected === true,
          overlap: num(s.overlap, 5, 0, 50),
          fit: s.fit === true,
        },
      },
    ]
  })
}

/** Odnośniki do warstw po otwarciu projektu: warstwy z plików dostały nowe numery. */
export function relinkLayouts(list: Layout[], files: Map<string, string>) {
  const ref = (s: string) => {
    const [id, ...rest] = s.split('\n')
    return [files.get(id) ?? id, ...rest].join('\n')
  }
  for (const l of list) {
    l.series.layer = ref(l.series.layer)
    for (const i of l.items) {
      if (i.type === 'chart') i.layer = ref(i.layer)
      else if (i.type === 'legend') i.hidden = i.hidden.map((k) => k.replace(/^g:([^:]+)/, (_, id: string) => `g:${files.get(id) ?? id}`))
    }
  }
}
