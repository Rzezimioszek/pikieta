// Zbiera widoczne warstwy do mapy w pliku HTML: geometrię, style, legendę, wybrane pola i tło.
import { crsLabel, epsgOf } from '../crs'
import { engine } from '../gml-engine'
import { className, gml, type GmlLayer } from '../gml.svelte'
import { decode, parts, type Decoded } from '../gmlbuf'
import { chartValues, groupStyles, labelText } from '../gmlmap'
import { textStyle, type ClassStyle } from '../gmlstyle'
import { lang, LOCALE, T } from '../i18n'
import { overlayOn, serviceOf } from '../layers.svelte'
import { layerData } from '../mapdata.svelte'
import { isPhoto, readPhoto } from '../photostore'
import { currentView } from '../pl/gugik.svelte'
import { layerLegend } from '../print/print.svelte'
import { swatch } from '../print/sheet'
import { renderMap } from '../print/shot.svelte'
import { project, ui } from '../project.svelte'
import { rasters } from '../raster.svelte'
import { creditsOf } from '../services'
import { artUrl } from '../symbolart'
import { groupOn, POINTS, treeOrder } from '../tree.svelte'
import type { WebFeature, WebLayer, WebMap } from './types'

export interface Choice {
  title: string
  /** Tylko to, co jest teraz na ekranie. */
  view: boolean
  back: 'none' | 'image' | 'live'
  /** Wybrane pola: warstwa → klasa → nazwy. */
  fields: Map<string, Map<string, Set<string>>>
  labels: Set<string>
  photos: boolean
  signal: AbortSignal
  progress: (text: string) => void
}

/** Widoczne warstwy z plików, od wierzchniej. */
export const visibleLayers = () =>
  treeOrder().flatMap((ref) => gml.layers.find((l) => `g:${l.id}` === ref && l.on && !l.released && l.status === 'ready' && l.index) ?? [])
export const pointsOn = () => project.points.length > 0 && ui.pointsVisible && groupOn(POINTS)
/** Klasy z obiektami, które widać na mapie. */
export const classesOf = (l: GmlLayer) => l.classes.filter(([c, n]) => n && !l.hidden.includes(c)).map(([c]) => c)
export const hasUnder = () => ui.basemap !== 'none' || ui.layers.some((l) => overlayOn(l)) || rasters.layers.some((r) => r.on)

/** Podkład jako WMS w układzie projektu: tylko taki da się pokazać bez programu. */
export function liveBase(): WebMap['live'] | null {
  const s = ui.basemap === 'none' ? undefined : serviceOf(ui.basemap)
  if (!s) return null
  const wms = s.wms ?? ((s.kind ?? 'wms') === 'wms' ? { url: s.url, layers: s.layers, crs: s.crs } : null)
  const crs = project.crs
  if (!wms || wms.layers === '*' || (wms.crs && !wms.crs.includes(crs))) return null
  const q = new URL(wms.url)
  for (const [k, v] of Object.entries({ SERVICE: 'WMS', VERSION: '1.1.1', REQUEST: 'GetMap', LAYERS: wms.layers, STYLES: '', SRS: crs, FORMAT: 'image/jpeg' })) q.searchParams.set(k, v)
  return q.protocol === 'https:' ? { url: q.href, credit: s.attribution, label: s.label } : null
}

const mm = (v: number) => Math.round(v * 1000)
function geometry(d: Decoded, i: number, [ox, oy]: [number, number]): number[][] {
  const out: number[][] = []
  const span = (kind: number, c: number, n: number) => {
    const g = [kind]
    let [px, py] = [0, 0]
    for (let k = c; k < c + n; k++) {
      const [x, y] = [mm(d.coords[2 * k] - ox), mm(d.coords[2 * k + 1] - oy)]
      g.push(x - px, y - py)
      ;[px, py] = [x, y]
    }
    out.push(g)
  }
  for (const p of parts(d, i)) {
    if (p.t === 'point') span(1, p.c, 1)
    else if (p.t === 'line') span(2, p.c, p.n)
    else p.rings.forEach(([c, n], k) => span(k ? 4 : 3, c, n))
  }
  return out
}
function bounds({ coords: c }: Decoded): number[] | null {
  const e = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < c.length; i += 2) {
    e[0] = Math.min(e[0], c[i])
    e[1] = Math.min(e[1], c[i + 1])
    e[2] = Math.max(e[2], c[i])
    e[3] = Math.max(e[3], c[i + 1])
  }
  return c.length ? e : null
}
export const meets = (d: Decoded, i: number, b: number[]) => {
  const e = [Infinity, Infinity, -Infinity, -Infinity]
  for (const p of parts(d, i))
    for (const [c, n] of p.t === 'point' ? [[p.c, 1]] : p.t === 'line' ? [[p.c, p.n]] : p.rings)
      for (let k = c; k < c + n; k++) {
        e[0] = Math.min(e[0], d.coords[2 * k])
        e[1] = Math.min(e[1], d.coords[2 * k + 1])
        e[2] = Math.max(e[2], d.coords[2 * k])
        e[3] = Math.max(e[3], d.coords[2 * k + 1])
      }
  return e[0] <= b[2] && e[2] >= b[0] && e[1] <= b[3] && e[3] >= b[1]
}

/** Dokładne obiekty dużej warstwy: silnik oddaje ich najwyżej tyle naraz, więc gęste miejsca dzielimy na ćwiartki. */
export async function windows(l: GmlLayer, box: number[], signal: AbortSignal, depth = 0): Promise<Decoded[]> {
  if (signal.aborted) throw new Error(T('Przerwano.'))
  const d = decode(await engine.window(l.doc, epsgOf(project.crs), box, 1e-6))
  if (!d.info?.simplified || depth > 9) return [d]
  const [mx, my] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]
  const out: Decoded[] = []
  for (const b of [[box[0], box[1], mx, my], [mx, box[1], box[2], my], [box[0], my, mx, box[3]], [mx, my, box[2], box[3]]]) out.push(...(await windows(l, b, signal, depth + 1)))
  return out
}

async function layer(l: GmlLayer, box: number[] | null, o: Choice, photos: Set<string>): Promise<WebLayer> {
  const index = l.index!
  const whole = (index.windowed ? await engine.extent(l.doc, epsgOf(project.crs)) : bounds(l.decoded!)) ?? [0, 0, 0, 0]
  const area = box ?? [whole[0] - 1, whole[1] - 1, whole[2] + 1, whole[3] + 1]
  const origin: [number, number] = [Math.floor(box ? area[0] : whole[0]), Math.floor(box ? area[1] : whole[1])]
  const list = index.windowed ? await windows(l, area, o.signal) : [l.decoded!]
  const styles: ClassStyle[] = []
  const known = new Map<string, number>()
  const seen = new Map<ClassStyle, number>()
  const numbered = (s: ClassStyle): number => {
    let n = seen.get(s)
    if (n !== undefined) return n
    const ready = s.point?.image ? { ...s, point: { ...s.point, image: { art: artUrl(s.point.image.art, s.point.image.fill, s.point.image.line) ?? '', fill: null, line: null } } } : s
    // JSON nie zna nieskończoności, a „w każdej skali” to właśnie ona.
    const text = JSON.stringify(ready, (_, v) => (v === Infinity ? 1e12 : v))
    n = known.get(text)
    if (n === undefined) known.set(text, (n = styles.push(JSON.parse(text)) - 1))
    seen.set(s, n)
    return n
  }
  const classes = index.classes
  const labels = o.labels.has(l.id)
  const mine = o.fields.get(l.id)
  const keys = await Promise.all(classes.map(async (c) => (mine?.get(c)?.size ? (await engine.fields(l.doc, c)).keys : [])))
  const picked = keys.map((k, c) => k.flatMap((name, i) => (mine?.get(classes[c])?.has(name) ? [i] : [])))
  const features: WebFeature[] = []
  const texts: WebLayer['texts'] = []
  const numbers: number[] = []
  const used = new Set<number>()
  for (const d of list) {
    const data = layerData(l, index.windowed ? d : undefined)
    const { styles: each } = groupStyles(data)
    const described = new Set<number>()
    if (labels)
      for (const t of l.texts ?? []) {
        if (t.t !== null) described.add(t.t)
        const target = t.t ?? t.f
        if (l.hidden.includes(classes[data.cls[target]]) || (box && (t.x < box[0] || t.x > box[2] || t.y < box[1] || t.y > box[3]))) continue
        texts.push({ s: t.s, x: +(t.x - origin[0]).toFixed(3), y: +(t.y - origin[1]).toFixed(3), a: t.a, j: t.j, style: numbered(textStyle(each[target])) })
      }
    for (let i = 0; i < d.count; i++) {
      const n = d.nums?.[i] ?? i
      const s = each[i]
      if (used.has(n) || s.maxRes < 0 || l.hidden.includes(classes[data.cls[i]]) || (box && !index.windowed && !meets(d, i, box))) continue
      const g = geometry(d, i, origin)
      if (!g.length) continue
      used.add(n)
      const f: WebFeature = { s: numbered(s), c: data.cls[i], g }
      const text = labels ? labelText(data, i, s, described) : ''
      if (text) f.l = text
      const by = data.look?.moved.get(i)
      if (text && by) f.m = by
      const turn = data.look?.vars.get(i)?.[1]
      if (typeof turn === 'number' && turn) f.r = turn
      const values = chartValues(data, i, s)
      if (values?.some((v) => typeof v === 'number' && v)) f.v = values.map((v) => (typeof v === 'number' ? v : 0))
      features.push(f)
      numbers.push(n)
    }
    await new Promise((r) => setTimeout(r))
  }
  for (let k = 0; k < numbers.length; k += 5000) {
    if (o.signal.aborted) throw new Error(T('Przerwano.'))
    o.progress(T('{0}: atrybuty {1} z {2}', l.name, k.toLocaleString(LOCALE), numbers.length.toLocaleString(LOCALE)))
    const at = new Map(numbers.slice(k, k + 5000).map((n, i) => [n, features[k + i]]))
    const wanted = [...at].filter(([, f]) => picked[f.c].length).map(([n]) => n)
    if (!wanted.length) continue
    for (const [n, , , , values] of await engine.cells(l.doc, wanted)) {
      const f = at.get(n)
      if (!f) continue
      f.a = picked[f.c].map((i) => values[i] ?? '')
      if (o.photos) for (const v of f.a) if (isPhoto(v)) photos.add(v)
    }
  }
  return {
    name: l.name.replace(/\.\w+$/, ''),
    on: true,
    opacity: l.opacity,
    origin,
    styles,
    classes: classes.map(className),
    fields: picked.map((p, c) => p.map((i) => keys[c][i])),
    charts: classes.map((c) => (l.styles[c]?.chart?.on ? $state.snapshot(l.styles[c].chart!) : null)),
    // Nagłówek powtarzający nazwę warstwy nic nie wnosi: nazwa jest przy polu wyboru.
    legend: layerLegend(l).filter((e) => !(e.head && e.label === l.name.replace(/\.\w+$/, ''))).map((e) => ({ label: e.label, ...(e.head ? { head: true } : {}), ...(e.kind ? { svg: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-0.3 -0.1 7.6 4.2">${swatch(e, 0, 0)}</svg>`)}` } : {}) })),
    features,
    texts,
  }
}

function points(box: number[] | null): WebLayer | null {
  const list = project.points.filter((p) => !box || (p.y >= box[0] && p.y <= box[2] && p.x >= box[1] && p.x <= box[3]))
  if (!list.length) return null
  const origin: [number, number] = [Math.floor(list[0].y), Math.floor(list[0].x)]
  return {
    name: T('Punkty'),
    on: true,
    opacity: 1,
    origin,
    styles: [{ order: 0, maxRes: 1e12, point: { radius: 4.5, fill: [0.22, 0.74, 0.97, 1], stroke: [0.07, 0.07, 0.07, 1], strokeWidth: 1.5 }, label: { color: [0.07, 0.07, 0.07, 1], maxRes: 1e12, font: '12px sans-serif' } }],
    classes: [T('Punkt')],
    fields: [['X', 'Y', 'H', T('Kod')]],
    charts: [null],
    legend: [],
    texts: [],
    features: list.map((p) => ({ s: 0, c: 0, g: [[1, mm(p.y - origin[0]), mm(p.x - origin[1])]], n: p.id, l: p.id, a: [p.x.toFixed(2), p.y.toFixed(2), p.h === undefined || p.h === null ? '' : p.h.toFixed(2), p.code ?? ''] })),
  }
}

export async function collect(o: Choice): Promise<{ map: WebMap; missing: string[]; features: number }> {
  const view = currentView()
  const box = o.view && view ? [...view.extent] : null
  const layers: WebLayer[] = []
  const photos = new Set<string>()
  // Od spodu, razem z punktami na ich miejscu w drzewie.
  for (const ref of treeOrder().reverse()) {
    if (o.signal.aborted) throw new Error(T('Przerwano.'))
    if (ref === POINTS) {
      const p = pointsOn() ? points(box) : null
      if (p) layers.push(p)
      continue
    }
    const l = visibleLayers().find((x) => `g:${x.id}` === ref)
    if (!l) continue
    o.progress(l.name)
    layers.push(await layer(l, box, o, photos))
  }
  let extent = box
  if (!extent) {
    extent = [Infinity, Infinity, -Infinity, -Infinity]
    for (const l of layers)
      for (const f of l.features)
        for (const g of f.g) {
          let [x, y] = [0, 0]
          for (let i = 1; i < g.length; i += 2) {
            x += g[i]
            y += g[i + 1]
            extent[0] = Math.min(extent[0], l.origin[0] + x / 1000)
            extent[1] = Math.min(extent[1], l.origin[1] + y / 1000)
            extent[2] = Math.max(extent[2], l.origin[0] + x / 1000)
            extent[3] = Math.max(extent[3], l.origin[1] + y / 1000)
          }
        }
    if (!Number.isFinite(extent[0])) extent = view ? [...view.extent] : [0, 0, 1, 1]
    const pad = Math.max(5, 0.03 * Math.max(extent[2] - extent[0], extent[3] - extent[1]))
    extent = [extent[0] - pad, extent[1] - pad, extent[2] + pad, extent[3] + pad]
  }
  const map: WebMap = {
    title: o.title.trim() || T('Mapa'),
    crs: crsLabel(project.crs),
    date: new Date().toLocaleDateString(LOCALE),
    lang,
    locale: LOCALE,
    extent,
    layers,
    photos: {},
    t: {
      layers: T('Warstwy'),
      close: T('Zamknij'),
      zoomIn: T('Przybliż'),
      zoomOut: T('Oddal'),
      home: T('Cała mapa'),
      back: T('Tło'),
      nothing: T('Brak atrybutów do pokazania.'),
      made: T('zapisane w Pikiecie'),
      more: T('…i {0} kolejnych.'),
      bad: T('Ta przeglądarka nie otworzy mapy. Użyj nowszej wersji.'),
    },
  }
  const missing: string[] = []
  const live = liveBase()
  if (o.back === 'live' && live) map.live = live
  if (o.back === 'image') {
    o.progress(T('Obraz tła'))
    const [gw, gh] = [extent[2] - extent[0], extent[3] - extent[1]]
    const res = Math.max(gw, gh) / 2000
    const r = await renderMap({ center: [(extent[0] + extent[2]) / 2, (extent[1] + extent[3]) / 2], res, w: Math.round(gw / res), h: Math.round(gh / res), ratio: 2, under: true, signal: o.signal })
    missing.push(...r.missing)
    try {
      // JPEG nie ma przezroczystości, ale pod spodem i tak jest biel.
      map.back = { url: r.canvas.toDataURL(r.photo ? 'image/jpeg' : 'image/png', 0.85), extent, credit: credits() }
    } catch {
      throw new Error(T('Któraś z usług nie pozwala na zapis obrazu mapy. Wyłącz ją albo wybierz mapę bez tła.'))
    }
  }
  for (const name of photos) {
    o.progress(name)
    const b = await readPhoto(name)
    if (b) map.photos[name] = await new Promise<string>((ok, no) => {
      const r = new FileReader()
      r.onload = () => ok(r.result as string)
      r.onerror = () => no(r.error)
      r.readAsDataURL(b)
    })
  }
  return { map, missing, features: layers.reduce((n, l) => n + l.features.length, 0) }
}

const credits = () =>
  [...new Set([ui.basemap === 'none' ? undefined : serviceOf(ui.basemap), ...ui.layers.filter((l) => overlayOn(l)).map((l) => serviceOf(l.id))].flatMap((s) => (s ? creditsOf(s) : [])))].join(', ')
