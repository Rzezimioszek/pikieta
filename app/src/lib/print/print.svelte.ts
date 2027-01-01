// Wydruki: dane arkuszy z projektu, serie arkuszy, zapis PDF i druk.
import { transform } from 'ol/proj'
import { tick } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import type { Drawing } from '../section/draw'
import { crsLabel, epsgOf } from '../crs'
import { renderReport, transformXY } from '../core'
import { fc } from '../calcs/util'
import { projectFile, saveBytes } from '../files.svelte'
import { engine } from '../gml-engine'
import { className, findLayer, geomKind, type GmlLayer } from '../gml.svelte'
import { styleOf, type ClassStyle, type Rgba } from '../gmlstyle'
import { writeMaps, type PdfMap } from '../geopdf'
import { LOCALE, T } from '../i18n'
import { overlayOn, serviceOf } from '../layers.svelte'
import { creditsOf } from '../services'
import { notify, project, reportData, selection, ui } from '../project.svelte'
import { rasters } from '../raster.svelte'
import { DASH_PX, hex, legend, SHAPES, type MapSymbol } from '../style'
import { groupOn, POINTS, treeOrder } from '../tree.svelte'
import { shown } from '../mapdata.svelte'
import type { LayerState } from '../views'
import { stateOf } from '../views.svelte'
import { workspace } from '../workspace.svelte'
import bold from '../fonts/sans-bold.ttf?url'
import mono from '../fonts/mono.ttf?url'
import sans from '../fonts/sans.ttf?url'
import type { ChartItem, Layout, LegendItem, MapItem, SectionItem, Series } from './layout'
import type { ChartRow } from './chart'
import { drawPage, mainMap, MAX_PAGES, MONO, pagesOf, placed, SANS, turnOf, type Data, type LegendEntry, type Page, type ReportBlock, type Sheet, type Shot } from './sheet'
import { shootMap, type ShotResult } from './shot.svelte'

const FONTS: [string, string, string][] = [
  [SANS, '400', sans],
  [SANS, '700', bold],
  [MONO, '400', mono],
]
let fonts: Promise<void> | null = null
/** Kroje pisma wydruku w oknie: podgląd i łamanie tekstu liczą się tak samo jak w PDF. */
export function loadFonts(): Promise<void> {
  return (fonts ??= Promise.all(
    FONTS.map(async ([family, weight, url]) => {
      const f = new FontFace(family, `url(${url})`, { weight })
      document.fonts.add(await f.load())
    }),
  ).then(() => {}))
}

let ruler: CanvasRenderingContext2D | null = null
/** Szerokość tekstu przy piśmie o wysokości 1. */
export function measure(text: string, heavy: boolean): number {
  ruler ??= document.createElement('canvas').getContext('2d')!
  ruler.font = `${heavy ? 700 : 400} 100px "${SANS}"`
  return ruler.measureText(text).width / 100
}

// --- Legenda ---

const color = (c: Rgba | undefined) => (c ? hex(c[0] * 255, c[1] * 255, c[2] * 255) : null)

/** Znaki z obrazków do legendy; podgląd odświeża się, gdy obraz jest gotowy, a wydruk na nie czeka. */
const arts = new SvelteMap<string, string>()
const drawing = new Map<string, Promise<void>>()
function artOf(m: MapSymbol): string | undefined {
  if (!m.image) return undefined
  const key = `${m.fill}|${m.stroke}|${m.image}`
  if (!drawing.has(key))
    drawing.set(
      key,
      import('../symbolart')
        .then((x) => x.artCanvas(m.image!, m.fill, m.stroke))
        .then((c) => void (c && arts.set(key, c.toDataURL('image/png'))))
        .catch(() => {}),
    )
  return arts.get(key)
}

function fromSymbol(m: MapSymbol): Partial<LegendEntry> {
  // Wielkości w metrach zależą od skali mapy: w legendzie znak ma stały rozmiar.
  if (m.ground) m = { ...m, ground: undefined, size: 12, width: 2 }
  const dash = m.pattern?.length ? m.pattern : DASH_PX[m.dash]
  return { fill: m.fill, fillOpacity: m.fillOpacity, stroke: m.stroke, strokeOpacity: m.strokeOpacity, width: m.width, dash, size: m.size, shape: m.shape, hatch: m.hatch, casing: m.casing, ticks: m.ticks, image: artOf(m) }
}
function fromStyle(s: ClassStyle, kind: number): Partial<LegendEntry> {
  const p = s.point
  if (kind === 1 && p) return { fill: color(p.fill) ?? (p.dot ? color(p.dotColor ?? p.stroke) : '#ffffff'), fillOpacity: p.fill?.[3] ?? 1, stroke: color(p.stroke), strokeOpacity: p.stroke[3], width: p.strokeWidth, size: 2 * p.radius, shape: SHAPES[p.shape ?? 0] }
  return { fill: kind === 2 ? null : color(s.fill), fillOpacity: s.fill?.[3] ?? 1, stroke: color(s.line?.color), strokeOpacity: s.line?.color[3] ?? 1, width: s.line?.width ?? 1, dash: s.line?.dash }
}

export function layerLegend(l: GmlLayer, view?: LayerState): LegendEntry[] {
  const [styles, hidden] = view ? [view.styles[l.id] ?? {}, view.hidden[l.id] ?? []] : [l.styles, l.hidden]
  const title = l.name.replace(/\.\w+$/, '')
  const out: LegendEntry[] = []
  const classes = l.classes.filter(([c, n]) => n && !hidden.includes(c))
  for (const [cls] of classes) {
    const kind = geomKind(l, cls)
    const style = styles[cls]
    const name = classes.length > 1 ? className(cls) : title
    const list = style ? legend(style) : null
    const key = `g:${l.id}:${cls}`
    if (list) {
      out.push({ key, label: name, head: true })
      list.forEach((c, k) => c.on && out.push({ key: `${key}:${k}`, label: c.label || T('(bez nazwy)'), kind, ...fromSymbol(c.symbol) }))
      if (style.other.on && style.kind !== 'rules') out.push({ key: `${key}:inne`, label: T('pozostałe'), kind, ...fromSymbol(style.other.symbol) })
    } else {
      const auto = !style || style.kind === 'auto'
      out.push({ key, label: name, kind, ...(auto ? fromStyle(styleOf(cls, '', 0, !l.isGml), kind) : fromSymbol(style.base)) })
    }
  }
  // Wykresy: kolor każdej części i to, jaką wartość oznacza największy rozmiar.
  for (const [cls] of classes) {
    const c = styles[cls]?.chart
    if (!c?.on || !c.parts.length) continue
    const key = `g:${l.id}:${cls}:wykres`
    // Piksel ekranu to 1/96 cala, także na papierze.
    const [mm, top] = [((c.size * 25.4) / 96).toLocaleString(LOCALE, { maximumFractionDigits: 1 }), c.max.toLocaleString(LOCALE, { maximumSignificantDigits: 4 })]
    const scale = !c.max || (c.kind === 'pie' && !c.bySum) ? '' : c.kind === 'pie' ? T('koło {0} mm = {1}', mm, top) : T('słupek {0} mm = {1}', mm, top)
    out.push({ key, label: scale ? T('Wykres ({0})', scale) : T('Wykres'), head: true })
    c.parts.forEach((p, k) => out.push({ key: `${key}:${k}`, label: p.label, kind: 3, fill: p.color, fillOpacity: 1, stroke: '#ffffff', width: 1 }))
  }
  return classes.length > 1 ? [{ key: `g:${l.id}`, label: title, head: true }, ...out] : out
}

/** Pozycje legendy widocznych warstw, od wierzchniej. */
export function legendEntries(view?: LayerState): LegendEntry[] {
  const on = (ref: string, screen: boolean) => (view ? shown(view, ref) : screen)
  return treeOrder().flatMap((ref): LegendEntry[] => {
    const id = ref.slice(2)
    if (ref === POINTS) return project.points.length && on(ref, ui.pointsVisible && groupOn(POINTS)) ? [{ key: ref, label: T('Punkty'), kind: 1, fill: '#38bdf8', stroke: '#111111', width: 2, size: 9 }] : []
    if (ref.startsWith('g:')) {
      const l = findLayer(id)
      return l && on(ref, l.on) && !l.released ? layerLegend(l, view) : []
    }
    // Usługi i rastry nie mają opisu symboli: w legendzie jest ich nazwa.
    if (ref.startsWith('s:')) {
      const l = ui.layers.find((x) => x.id === id)
      const s = serviceOf(id)
      return l && s && on(ref, overlayOn(l)) ? [{ key: ref, label: s.label, ...(s.color && (!s.tileStyle || s.tileStyle.off) ? { kind: 3, fill: null, stroke: s.color, width: 2 } : {}) }] : []
    }
    const r = rasters.layers.find((x) => x.id === id)
    return r && on(ref, r.on) ? [{ key: ref, label: r.name.replace(/\.\w+$/, '') }] : []
  })
}

// --- Dane arkuszy ---

/** Raport jako wiersze i rysunki; rysunki z rdzenia trafiają w miejsce swojej wzmianki. */
function reportBlocks(): ReportBlock[] {
  if (!project.report.length) return [{ line: T('Raport jest pusty: zapisz w nim obliczenia przyciskiem „Zapisz w raporcie”.') }]
  const data = reportData(crsLabel(project.crs))
  const doc = new DOMParser().parseFromString(renderReport(data, 'html'), 'text/html')
  const drawings = [...doc.querySelectorAll('svg.drawing')].map((s): ReportBlock => {
    const box = (s.getAttribute('viewBox') ?? '0 0 100 100').split(' ').map(Number)
    // W arkuszu są tylko kroje, które trafią do PDF.
    return { svg: `<g font-family="${SANS}">${[...s.children].filter((c) => c.tagName !== 'title').map((c) => new XMLSerializer().serializeToString(c)).join('')}</g>`, w: box[2], h: box[3] }
  })
  return renderReport(data, 'txt')
    .split('\n')
    .map((line) => (/^\s*\(rysunek w raporcie HTML/.test(line) ? (drawings.shift() ?? { line: '' }) : { line }))
}

const uses = (l: Layout, type: string) => l.items.some((i) => i.type === type)

/** Kompozycja elementu: mapy własna, a legendy bez wyboru ta sama co głównej mapy. */
export const viewOf = (l: Layout, i: MapItem | LegendItem): LayerState | undefined => stateOf(i.view || (i.type === 'legend' ? mainMap(l)?.view : ''))
const legendsOf = (l: Layout) => Object.fromEntries(l.items.flatMap((i) => (i.type === 'legend' ? [[i.id, legendEntries(viewOf(l, i))]] : [])))

/** Dane wspólne dla wszystkich arkuszy; raport i wykaz tylko, gdy kompozycja ich używa. */
export function layoutData(l: Layout): Data {
  const sources = new Set<string>()
  const base = ui.basemap === 'none' ? undefined : serviceOf(ui.basemap)
  for (const s of [base, ...ui.layers.filter(overlayOn).map((x) => serviceOf(x.id))]) if (s) creditsOf(s).forEach((a) => sources.add(a))
  const name = projectFile.name.replace(/\.pikieta$/, '')
  const list = l.items.find((i) => i.type === 'points')
  return {
    vars: {
      tytul: name || T('Mapa'),
      projekt: name,
      data: new Date().toLocaleDateString(LOCALE),
      uklad: crsLabel(project.crs),
      zrodla: sources.size ? T('Źródła danych: {0}', [...sources].join(', ')) : '',
      nazwa: '',
    },
    legend: [],
    legends: legendsOf(l),
    points: list
      ? project.points.filter((p) => list.type !== 'points' || !list.selected || selection.has(p.id)).map((p) => ({ id: p.id, x: fc(p.x), y: fc(p.y), h: p.h === null ? '' : fc(p.h), code: p.code }))
      : [],
    report: uses(l, 'report') ? reportBlocks() : [],
    measure,
  }
}

/** Grupy wykresu z atrybutów warstwy; tekst mówi, czego brakuje. */
async function chartRows(i: ChartItem): Promise<ChartRow[] | string> {
  if (!i.layer || !i.field) return T('Wybierz warstwę i pole.')
  const [id, cls = ''] = i.layer.split('\n')
  const l = findLayer(id)
  if (!l || l.status !== 'ready' || l.released) return T('Warstwa wykresu nie jest wczytana.')
  const column = (k: string) => (k.startsWith('$') ? k : `"${k.replaceAll('"', '""')}"`)
  const epsg = epsgOf(project.crs)
  const list = i.value ? (await engine.totals(l.doc, cls, column(i.field), column(i.value), epsg)).values.map(([v, , s]): [string, number] => [v, s]) : (await engine.distinct(l.doc, cls, column(i.field), epsg)).values
  const style = l.styles[cls]
  const same = style?.kind === 'values' && [i.field, column(i.field)].includes(style.expr.trim())
  return list.map(([v, value]) => {
    const c = same ? style.classes.find((x) => (x.value ?? '') === v) : undefined
    const color = c && (c.symbol.fill ?? c.symbol.stroke)
    // Opis klasy z mapy, żeby wykres i legenda mówiły to samo.
    return { name: c?.label || v || T('(brak)'), value, ...(color ? { color } : {}) }
  })
}
async function sectionDrawing(i: SectionItem): Promise<Drawing | string> {
  if (i.at.length < 2) return T('Narysuj linię w oknie „Przekrój” i weź ją do wydruku.')
  const [{ collect }, { drawSection, niceScale }, { axisOf, lengthOf }] = await Promise.all([import('../section/collect'), import('../section/draw'), import('../section/geometry')])
  const at = i.at.map((p): [number, number] => {
    if (!i.crs || i.crs === project.crs) return [p[0], p[1]]
    const q = transformXY(epsgOf(i.crs), epsgOf(project.crs), { x: p[1], y: p[0] })
    return q ? [q.y, q.x] : [NaN, NaN]
  })
  if (!at.flat().every(Number.isFinite)) return T('Linii przekroju nie da się przeliczyć do układu projektu.')
  const axis = axisOf(at)
  if (!(lengthOf(axis) > 0)) return T('Linia przekroju ma zerową długość.')
  const names = at.map((_, k) => i.names[k] || String.fromCharCode(65 + (k % 26)))
  const { section } = await collect(axis, names, { near: i.near, step: i.step, skip: i.skip })
  const d = drawSection(section, { h: i.hor, v: i.ver, width: i.w })
  // Skala pionowa o kilka stopni mniejsza, jeśli dzięki temu rysunek mieści się w ramce; bardziej spłaszczony byłby nieczytelny.
  for (let k = 0, v = d?.scale.v ?? 0; !i.ver && d && d.h > i.h && k < 4; k++) {
    v = niceScale(v * 1.01)
    const e = drawSection(section, { h: i.hor, v, width: i.w })
    if (e && e.h <= i.h) return e
  }
  return d ?? T('Wzdłuż tej linii nic nie ma wysokości.')
}
/** Wykresy i przekroje arkusza; każdy z osobna, więc błąd jednego nie psuje reszty. */
export async function layoutExtras(l: Layout): Promise<Pick<Data, 'charts' | 'sections'>> {
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e))
  const charts: NonNullable<Data['charts']> = {}
  const sections: NonNullable<Data['sections']> = {}
  for (const i of l.items) {
    if (i.type === 'chart') charts[i.id] = await chartRows(i).catch(why)
    if (i.type === 'section') sections[i.id] = await sectionDrawing(i).catch(why)
  }
  return { charts, sections }
}

/** Boki obszaru `w` × `h` widzianego na mapie obróconej o `turn` [rad]. */
export const turned = (w: number, h: number, turn: number): [number, number] => {
  const [c, s] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))]
  return [w * c + h * s, w * s + h * c]
}
/** Skala z typowego szeregu, w której obszar mieści się na mapie. */
export function fitScale(w: number, h: number, m: { w: number; h: number }): number {
  const need = Math.max((w * 1000) / m.w, (h * 1000) / m.h, 10)
  const p = 10 ** Math.floor(Math.log10(need))
  for (const k of [1, 1.5, 2, 2.5, 5, 10]) if (k * p >= need * 0.9999) return Math.round(k * p)
  return Math.ceil(need)
}

/** Ustawia mapy, które nie mają jeszcze miejsca albo są w innym układzie, na widok z ekranu. */
export function settleMaps(l: Layout) {
  const v = workspace.map?.viewState()
  const e = workspace.map?.viewExtent().extent
  for (const i of l.items) {
    if (i.type !== 'map' || (i.center && i.crs === project.crs) || !v || !e) continue
    i.center = [v.center[0], v.center[1]]
    i.crs = project.crs
    i.scale = fitScale(...turned((e[2] - e[0]) * 0.8, (e[3] - e[1]) * 0.8, turnOf(i)), i)
  }
}

// --- Serie arkuszy ---

const MAX_SHEETS = 300
const ofLayer = (s: Series) => {
  const [id, cls = ''] = s.layer.split('\n')
  const l = findLayer(id)
  return l && l.status === 'ready' && !l.released ? { l, cls } : null
}
const chosen = async (s: Series, l: GmlLayer, cls: string): Promise<number[]> => {
  const rows = [...(await engine.rows(l.doc, cls, {}))]
  if (!s.selected) return rows
  const { selectedOf } = await import('../tools.svelte')
  const on = new Set(selectedOf(l.id))
  return rows.filter((n) => on.has(n))
}

/** Arkusze serii; błąd z wyjaśnieniem, gdy nie ma czego dzielić. */
export async function sheetsOf(l: Layout): Promise<Sheet[]> {
  const s = l.series
  const m = l.items.find((i): i is MapItem => i.type === 'map')
  if (s.kind === 'none' || !m) return [{ vars: {} }]
  const epsg = epsgOf(project.crs)
  if (s.kind === 'features') {
    const from = ofLayer(s)
    if (!from) throw new Error(T('Wybierz warstwę, której obiekty mają dostać osobne arkusze.'))
    const list = await chosen(s, from.l, from.cls)
    if (!list.length) throw new Error(s.selected ? T('Nic nie jest zaznaczone w tej warstwie.') : T('Warstwa nie ma obiektów.'))
    if (list.length > MAX_SHEETS) throw new Error(T('Wyszłoby {0} arkuszy, a najwięcej może być {1}. Zaznacz część obiektów.', list.length, MAX_SHEETS))
    const [fields, cells] = await Promise.all([engine.fields(from.l.doc, from.cls), engine.cells(from.l.doc, list)])
    const by = new Map(cells.map((c) => [c[0], c]))
    const out: Sheet[] = []
    for (const n of list) {
      const e = await engine.extent(from.l.doc, epsg, [n])
      const c = by.get(n)
      if (!e || !c) continue
      out.push({
        center: [(e[0] + e[2]) / 2, (e[1] + e[3]) / 2],
        scale: s.fit ? fitScale(...turned((e[2] - e[0]) * 1.2, (e[3] - e[1]) * 1.2, turnOf(m)), m) : undefined,
        // Pola obiektu są dostępne w tekstach pod swoją nazwą.
        vars: { ...Object.fromEntries(fields.keys.map((k, i) => [k, c[4][i] ?? ''])), nazwa: c[1] },
      })
    }
    if (!out.length) throw new Error(T('Obiekty nie mają geometrii.'))
    return out
  }
  let e: number[] | null | undefined
  if (s.area === 'view') e = workspace.map?.viewExtent().extent
  else if (s.area === 'points') {
    const p = project.points.filter((x) => (!s.selected || selection.has(x.id)) && Number.isFinite(x.x) && Number.isFinite(x.y))
    if (p.length) e = [Math.min(...p.map((x) => x.y)), Math.min(...p.map((x) => x.x)), Math.max(...p.map((x) => x.y)), Math.max(...p.map((x) => x.x))]
  } else {
    const from = ofLayer(s)
    if (from) e = await engine.extent(from.l.doc, epsg, await chosen(s, from.l, from.cls))
  }
  if (!e) throw new Error(T('Nie ma obszaru do podziału na arkusze.'))
  const [w, h] = [(m.w * m.scale) / 1000, (m.h * m.scale) / 1000]
  const [dx, dy] = [w * (1 - s.overlap / 100), h * (1 - s.overlap / 100)]
  const [wide, tall] = turned(e[2] - e[0], e[3] - e[1], turnOf(m))
  const cols = Math.max(1, Math.ceil((wide - w) / dx + 1 - 1e-9))
  const rows = Math.max(1, Math.ceil((tall - h) / dy + 1 - 1e-9))
  if (cols * rows > MAX_SHEETS) throw new Error(T('Wyszłoby {0} arkuszy, a najwięcej może być {1}. Zmień skalę albo obszar.', cols * rows, MAX_SHEETS))
  const [cx, cy] = [(e[0] + e[2]) / 2, (e[1] + e[3]) / 2]
  return Array.from({ length: rows * cols }, (_, i): Sheet => {
    const [r, c] = [Math.floor(i / cols), i % cols]
    // Pasy od północy, w pasie od zachodu; całość wyśrodkowana na obszarze.
    const [right, up] = [(c - (cols - 1) / 2) * dx, ((rows - 1) / 2 - r) * dy]
    const [cos, sin] = [Math.cos(turnOf(m)), Math.sin(turnOf(m))]
    return { center: [cx + right * cos - up * sin, cy + right * sin + up * cos], vars: { nazwa: `${r + 1}-${c + 1}` } }
  })
}

// --- Strony ---

export interface Job {
  signal?: AbortSignal
  onprogress?: (page: number, pages: number) => void
}

/** Obrazy map jednej strony. Ta sama mapa na kolejnych arkuszach rysuje się raz. */
export async function shotsFor(l: Layout, p: Page, dpi: number, cache: Map<string, Promise<ShotResult>>, signal?: AbortSignal): Promise<{ shots: Record<string, Shot>; missing: string[] }> {
  const shots: Record<string, Shot> = {}
  const missing = new Set<string>()
  if (p.rest) return { shots, missing: [] }
  for (const m of l.items) {
    if (m.type !== 'map') continue
    const { center, scale } = placed(l, m, p.sheet)
    const view = $state.snapshot(viewOf(l, m)) as LayerState | undefined
    const key = [center, scale, m.w, m.h, m.turn, dpi, project.crs, view ? JSON.stringify(view) : ''].join('|')
    let s = cache.get(key)
    if (!s) {
      // Jedna mapa naraz; w pamięci zostaje kilka ostatnich obrazów.
      s = shootMap({ center, scale, w: m.w, h: m.h, dpi, turn: turnOf(m), signal, view })
      s.catch(() => cache.delete(key))
      cache.set(key, s)
      while (cache.size > 6) cache.delete(cache.keys().next().value!)
    }
    const r = await s
    shots[m.id] = r
    r.missing.forEach((x) => missing.add(x))
  }
  return { shots, missing: [...missing] }
}

/** Rysuje po kolei wszystkie strony w rozdzielczości wydruku; zwraca usługi, których zabrakło. */
async function eachPage(l: Layout, job: Job, use: (svg: string, p: Page) => void | Promise<void>): Promise<string[]> {
  await loadFonts()
  settleMaps(l)
  legendsOf(l)
  await Promise.all(drawing.values())
  const [data, sheets] = [{ ...layoutData(l), ...(await layoutExtras(l)) }, await sheetsOf(l)]
  const pages = pagesOf(l, sheets, data)
  if (pages.length === MAX_PAGES) notify(T('Wydruk ucięto do {0} stron.', MAX_PAGES), 'error')
  const cache = new Map<string, Promise<ShotResult>>()
  const missing = new Set<string>()
  for (let i = 0; i < pages.length; i++) {
    if (job.signal?.aborted) throw new Error(T('Przerwano.'))
    job.onprogress?.(i + 1, pages.length)
    await tick()
    const r = await shotsFor(l, pages[i], l.dpi, cache, job.signal)
    r.missing.forEach((m) => missing.add(m))
    await use(drawPage(l, pages, i, data, r.shots), pages[i])
  }
  return [...missing]
}

const warn = (missing: string[]) => missing.length && notify(T('Na wydruku brakuje: {0}.', missing.join('; ')), 'error')

/** Jedna strona PDF z gotowego rysunku SVG (wymiary w mm). */
export async function onePage(svg: string, w: number, h: number, title: string): Promise<Uint8Array> {
  const [{ default: init, PdfWriter }, files] = await Promise.all([import('../wasm-print/wydruk.js'), Promise.all(FONTS.map(async (f) => new Uint8Array(await (await fetch(f[2])).arrayBuffer())))])
  await init()
  const pdf = new PdfWriter(title, files)
  try {
    pdf.page(svg, w, h)
    return pdf.finish()
  } finally {
    pdf.free()
  }
}

/** Położenie ramki mapy na stronie i w terenie. */
function mapPlace(l: Layout, m: MapItem, s: Sheet): PdfMap {
  const { center, scale } = placed(l, m, s)
  const [k, a, pt] = [scale / 1000, turnOf(m), 72 / 25.4]
  const points = ([[0, 0], [0, 1], [1, 1], [1, 0]] as [number, number][]).map((at) => {
    // Od środka ramki, w milimetrach: w prawo i w górę; obrót jak w `drawMap`.
    const [dx, dy] = [(at[0] - 0.5) * m.w * k, (at[1] - 0.5) * m.h * k]
    const [lon, lat] = transform([center[0] + dx * Math.cos(a) - dy * Math.sin(a), center[1] + dx * Math.sin(a) + dy * Math.cos(a)], project.crs, 'EPSG:4326')
    return { at, geo: [lat, lon] as [number, number] }
  })
  return { name: T('Mapa'), box: [m.x * pt, (l.height - m.y - m.h) * pt, (m.x + m.w) * pt, (l.height - m.y) * pt], points, epsg: epsgOf(project.crs) }
}

export async function savePdf(l: Layout, job: Job = {}): Promise<string | null> {
  const [{ default: init, PdfWriter }, files] = await Promise.all([import('../wasm-print/wydruk.js'), Promise.all(FONTS.map(async (f) => new Uint8Array(await (await fetch(f[2])).arrayBuffer())))])
  await init()
  const pdf = new PdfWriter(l.name, files)
  try {
    const maps: PdfMap[][] = []
    const missing = await eachPage(l, job, (svg, p) => {
      pdf.page(svg, l.width, l.height)
      maps.push(p.rest ? [] : l.items.flatMap((m) => (m.type === 'map' ? [mapPlace(l, m, p.sheet)] : [])))
    })
    // Położenie mapy w pliku: GIS i Acrobat otworzą go od razu we właściwym miejscu.
    const bytes = await writeMaps(pdf.finish(), maps)
    const base = (projectFile.name.replace(/\.pikieta$/, '') || l.name).replace(/[\\/:*?"<>|]+/g, '_')
    const name = await saveBytes(`${base}.pdf`, bytes, { name: 'PDF', extensions: ['pdf'], mime: 'application/pdf' })
    if (name) notify(T('Zapisano {0}.', name))
    warn(missing)
    return name
  } finally {
    pdf.free()
  }
}

/** Druk przez okno systemu; rozmiar strony i skala są zachowane, gdy drukarka drukuje w 100%. */
export async function printLayout(l: Layout, job: Job = {}) {
  const pages: string[] = []
  const missing = await eachPage(l, job, (svg) => void pages.push(svg))
  const face = FONTS.map(([n, w, u]) => `@font-face{font-family:"${n}";font-weight:${w};src:url(${new URL(u, location.href).href})}`).join('')
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden'
  frame.srcdoc = `<!doctype html><style>${face}@page{size:${l.width}mm ${l.height}mm;margin:0}body{margin:0}svg{display:block;break-after:page}</style>${pages.join('')}`
  await new Promise<void>((resolve) => {
    frame.onload = () => resolve()
    document.body.append(frame)
  })
  await frame.contentDocument?.fonts.ready
  frame.contentWindow?.focus()
  frame.contentWindow?.print()
  setTimeout(() => frame.remove(), 60_000)
  warn(missing)
}

/** Podgląd strony w rozdzielczości ekranu. */
export const PREVIEW_DPI = 110