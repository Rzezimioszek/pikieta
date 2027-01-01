// Kafle wektorowe rysowane stylem ze źródła (`style.json`): barwy, linie, znaki i opisy jak na mapie autora.
// Obiekty są przeliczane do układu mapy, więc warstwa działa też w PL-2000 i PL-1992.
import { T } from './i18n'
import Feature from 'ol/Feature'
import MVT from 'ol/format/MVT'
import type Map from 'ol/Map'
import { unByKey } from 'ol/Observable'
import { buffer, getCenter, type Extent } from 'ol/extent'
import { LineString, MultiLineString, MultiPolygon, Point, Polygon, type Geometry } from 'ol/geom'
import VectorImageLayer from 'ol/layer/VectorImage'
import { transform, transformExtent } from 'ol/proj'
import VectorSource from 'ol/source/Vector'
import { Circle, Fill, Icon, Stroke, Style, Text } from 'ol/style'
import type { StatusFn } from './maplayers'
import { color, css, type Ctx, type Fn, type Rgba } from './mapexpr'
import { compileStyle, isStyle, resolveUrl, spriteFile, spritesOf, type CompiledStyle, type DrawLayer } from './mapstyle'
import { request } from './net.svelte'
import type { WmsService } from './services'
import { clipPolygons, outlines } from './tileclip'

const WM = 20037508.342789244
/** Najwięcej kafli na widok: przy większej liczbie program bierze mniej dokładny poziom. */
const MOST = 48
/** Kafle trzymane w pamięci po przesunięciu widoku. */
const KEEP = 96
/** Nazwa warstwy kafla na liście atrybutów obiektu. Nie `layer`, bo takie pole bywa w danych. */
const LAYER = T('warstwa kafla')

interface Sprite {
  image: HTMLCanvasElement
  ratio: number
}
type Sprites = globalThis.Map<string, Sprite>

export interface TileStyleSource {
  style: CompiledStyle
  tiles: string
  minZoom: number
  maxZoom: number
  sprites: Sprites
}

async function json(url: string, s: string): Promise<unknown> {
  const r = await request(url, { kind: 'other', service: s })
  if (!r.ok) throw new Error(T('Serwer odpowiedział błędem HTTP {0}.', r.status))
  return JSON.parse(r.text)
}

/** Ikony stylu wycięte z arkusza. Brak arkusza nie przerywa wczytywania mapy. */
async function loadSprites(list: { prefix: string; url: string }[], s: string): Promise<Sprites> {
  const out: Sprites = new globalThis.Map()
  const ratio = devicePixelRatio > 1 ? 2 : 1
  for (const { prefix, url } of list) {
    try {
      const [index, png] = await Promise.all([json(spriteFile(url, ratio, 'json'), s), request(spriteFile(url, ratio, 'png'), { kind: 'other', service: s, binary: true })])
      if (!png.ok || !png.data) continue
      const sheet = await createImageBitmap(new Blob([png.data.slice()]))
      for (const [name, i] of Object.entries(index as Record<string, { x: number; y: number; width: number; height: number; pixelRatio?: number; sdf?: boolean }>)) {
        // Znaki zapisane jako pole odległości (SDF) wymagają osobnego rysowania.
        if (i.sdf || !i.width || !i.height) continue
        const image = document.createElement('canvas')
        image.width = i.width
        image.height = i.height
        image.getContext('2d')!.drawImage(sheet, i.x, i.y, i.width, i.height, 0, 0, i.width, i.height)
        out.set(prefix + name, { image, ratio: i.pixelRatio ?? ratio })
      }
      sheet.close()
    } catch {
      // Opis w dzienniku zapytań.
    }
  }
  return out
}

/** Pobiera styl, opis kafli i ikony. */
export async function loadTileStyle(s: WmsService): Promise<TileStyleSource> {
  const url = s.tileStyle!.url
  const raw = await json(url, s.label)
  if (!isStyle(raw)) throw new Error(T('Pod adresem stylu nie ma pliku style.json.'))
  const style = compileStyle(raw)
  // Wybrane warstwy kafla zamiast całej mapy.
  const only = s.layers.split(',').map((n) => n.trim()).filter((n) => n && n !== '*')
  if (only.length) style.layers = style.layers.filter((l) => only.includes(l.from))
  const src = raw.sources[style.source]
  const found = src && (await tilesOf(src, url, s.label))
  if (!found) throw new Error(T('Styl nie wskazuje kafli wektorowych, które program potrafi odczytać.'))
  return { style, ...found, sprites: await loadSprites(spritesOf(raw, url), s.label) }
}

/** Szablon adresu kafli ze źródła stylu: wprost albo z opisu TileJSON czy ArcGIS. */
async function tilesOf(src: { url?: string; tiles?: string[]; minzoom?: number; maxzoom?: number; scheme?: string }, base: string, label: string) {
  let at = base
  let d = src
  if (!src.tiles?.length && src.url) {
    at = resolveUrl(src.url, base)
    // ArcGIS opisuje usługę dopiero z `f=json`, a kafle podaje względem jej adresu.
    const arc = /\/VectorTileServer\/?$/i.test(at)
    if (arc) at = at.replace(/\/?$/, '/')
    d = { ...src, ...((await json(arc ? `${at}?f=json` : at, label)) as typeof src) }
  }
  if (!d.tiles?.length) return null
  const t = resolveUrl(d.tiles[0], at)
  return { tiles: d.scheme === 'tms' ? t.replace('{y}', '{-y}') : t, minZoom: d.minzoom ?? 0, maxZoom: d.maxzoom ?? 14 }
}

// --- Wygląd ---

const num = (f: Fn | undefined, c: Ctx, other: number) => {
  const v = f?.(c)
  return typeof v === 'number' && Number.isFinite(v) ? v : other
}
const word = (f: Fn | undefined, c: Ctx, other: string) => {
  const v = f?.(c)
  return typeof v === 'string' ? v : other
}
const pair = (f: Fn | undefined, c: Ctx): [number, number] => {
  const v = f?.(c)
  return Array.isArray(v) && v.length > 1 ? [Number(v[0]) || 0, Number(v[1]) || 0] : [0, 0]
}
const BLACK: Rgba = [0, 0, 0, 1]
const shade = (f: Fn | undefined, c: Ctx, other = BLACK) => color(f?.(c)) ?? other

const fonts = new globalThis.Map<string, string>()
/** Krój z nazwy w stylu (`Noto Sans Bold`); gdy nie ma go na urządzeniu, zwykły bezszeryfowy o tej samej grubości. */
function font(names: unknown, size: number) {
  const name = Array.isArray(names) ? String(names[0] ?? '') : typeof names === 'string' ? names : ''
  let f = fonts.get(name)
  if (!f) {
    const weight = /semi-?bold|demi/i.test(name) ? 600 : /medium/i.test(name) ? 500 : /bold|black|heavy/i.test(name) ? 700 : /light/i.test(name) ? 300 : 400
    const family = name.replace(/\b(regular|italic|oblique|semi-?bold|demi|bold|medium|light|black|heavy)\b/gi, '').replace(/["\\]/g, '').trim()
    fonts.set(name, (f = `${/italic|oblique/i.test(name) ? 'italic ' : ''}${weight} {}px ${family ? `"${family}", ` : ''}"Noto Sans", system-ui, sans-serif`))
  }
  return f.replace('{}', String(Math.round(size * 10) / 10))
}
/** Łamie opis na wiersze o szerokości `em` (szerokość znaku przyjęta jako pół firetu). */
function wrap(t: string, em: number) {
  const most = Math.max(4, em / 0.52)
  if (t.length <= most) return t
  return t
    .split('\n')
    .map((p) => {
      const lines = ['']
      for (const w of p.split(' ')) {
        const last = lines[lines.length - 1]
        if (last && last.length + w.length + 1 > most) lines.push(w)
        else lines[lines.length - 1] = last ? `${last} ${w}` : w
      }
      return lines.join('\n')
    })
    .join('\n')
}

/** Środek linii i jej kierunek w tym miejscu. */
function middle(g: Geometry): { at: Point; angle: number } | null {
  const line = g instanceof MultiLineString ? g.getLineStrings().sort((a, b) => b.getLength() - a.getLength())[0] : g
  if (!(line instanceof LineString)) return null
  const [a, b] = [line.getCoordinateAt(0.49), line.getCoordinateAt(0.51)]
  return { at: new Point(line.getCoordinateAt(0.5)), angle: -Math.atan2(b[1] - a[1], b[0] - a[0]) }
}

/** Zmiana zapisu położenia opisu na wyrównanie tekstu. */
const align = (anchor: string): CanvasTextAlign => (anchor.includes('left') ? 'left' : anchor.includes('right') ? 'right' : 'center')
const baseline = (anchor: string): CanvasTextBaseline => (anchor.startsWith('top') ? 'top' : anchor.startsWith('bottom') ? 'bottom' : 'middle')

/** Funkcja stylu dla obiektów z kafli. `zoomOf`: powiększenie stylu dla rozdzielczości mapy. */
export function tilePainter(src: TileStyleSource, zoomOf: (res: number) => number, edges: WeakMap<Feature, Geometry>) {
  const by = new globalThis.Map<string, DrawLayer[]>()
  for (const l of src.style.layers) by.set(l.from, [...(by.get(l.from) ?? []), l])
  const passed = new WeakMap<Feature, { z: number; layers: DrawLayer[] }>()
  const pen = document.createElement('canvas').getContext('2d')!
  const { sprites } = src

  return (f: Feature, res: number): Style[] => {
    const z = zoomOf(res)
    const g = f.getGeometry()!
    const t = g.getType()
    const c: Ctx = { p: f.getProperties(), z, g: t.endsWith('Point') ? 'Point' : t.endsWith('Polygon') ? 'Polygon' : 'LineString', images: sprites }
    // Filtry liczą powiększenie w pełnych poziomach, więc wynik wystarcza do następnego poziomu.
    const whole = Math.floor(z)
    let hit = passed.get(f)
    if (hit?.z !== whole) {
      const at = { ...c, z: whole }
      hit = { z: whole, layers: (by.get(c.p[LAYER] as string) ?? []).filter((l) => l.min < whole + 1 && l.max > whole && l.filter(at)) }
      passed.set(f, hit)
    }
    const out: Style[] = []
    for (const l of hit.layers) {
      if (z < l.min || z >= l.max) continue
      const v = l.v
      if (l.type === 'fill') {
        if (c.g !== 'Polygon') continue
        const opacity = num(v['fill-opacity'], c, 1)
        const pattern = sprites.get(word(v['fill-pattern'], c, ''))
        let fill: string | CanvasPattern = css(shade(v['fill-color'], c), opacity)
        if (v['fill-pattern']) {
          if (!pattern) continue
          const p = pen.createPattern(pattern.image, 'repeat')!
          p.setTransform(new DOMMatrix().scale(devicePixelRatio / pattern.ratio))
          fill = p
        }
        out.push(new Style({ zIndex: l.order, fill: new Fill({ color: fill }) }))
        if (v['fill-outline-color'] && edges.has(f)) out.push(new Style({ zIndex: l.order, geometry: edges.get(f), stroke: new Stroke({ color: css(shade(v['fill-outline-color'], c), opacity), width: 1 }) }))
      } else if (l.type === 'line') {
        if (c.g === 'Point') continue
        const width = num(v['line-width'], c, 1)
        const paint = css(shade(v['line-color'], c), num(v['line-opacity'], c, 1))
        if (width <= 0) continue
        const dash = v['line-dasharray']?.(c)
        const gap = num(v['line-gap-width'], c, 0)
        const offset = num(v['line-offset'], c, 0)
        const geometry = c.g === 'Polygon' ? edges.get(f) : undefined
        if (c.g === 'Polygon' && !geometry) continue
        // Linia z przerwą w środku to dwie linie odsunięte od osi.
        for (const o of gap > 0 ? [offset - (gap + width) / 2, offset + (gap + width) / 2] : [offset])
          out.push(
            new Style({
              zIndex: l.order,
              geometry,
              stroke: new Stroke({
                color: paint,
                width,
                offset: o || undefined,
                lineCap: word(v['line-cap'], c, 'butt') as CanvasLineCap,
                lineJoin: word(v['line-join'], c, 'miter') as CanvasLineJoin,
                miterLimit: num(v['line-miter-limit'], c, 2),
                lineDash: Array.isArray(dash) && dash.length ? dash.map((x) => Number(x) * width) : undefined,
              }),
            }),
          )
      } else if (l.type === 'circle') {
        const ring = num(v['circle-stroke-width'], c, 0)
        const opacity = num(v['circle-opacity'], c, 1)
        out.push(
          new Style({
            zIndex: l.order,
            image: new Circle({
              radius: num(v['circle-radius'], c, 5),
              fill: new Fill({ color: css(shade(v['circle-color'], c), opacity) }),
              stroke: ring ? new Stroke({ color: css(shade(v['circle-stroke-color'], c), num(v['circle-stroke-opacity'], c, 1)), width: ring }) : undefined,
              declutterMode: 'none',
            }),
          }),
        )
      } else {
        const s = symbol(l, c, g)
        if (s) out.push(s)
      }
    }
    return out
  }

  function symbol(l: DrawLayer, c: Ctx, g: Geometry): Style | null {
    const v = l.v
    const sprite = sprites.get(word(v['icon-image'], c, ''))
    let label = word(v['text-field'], c, '').trim()
    if (!label && !sprite) return null
    const along = word(v['symbol-placement'], c, 'point') !== 'point'
    if (along && c.g === 'Point') return null
    // Tekst wzdłuż linii, chyba że ma znak albo stoi prosto (numery dróg na tabliczkach).
    const upright = word(v['text-rotation-alignment'], c, 'auto') === 'viewport'
    const follow = along && !sprite && !upright
    const mid = along && !follow ? middle(g) : null
    if (along && !follow && !mid) return null
    const style = new Style({ zIndex: l.order, geometry: mid?.at ?? (c.g === 'Polygon' ? inner(g) : undefined) })
    if (sprite) {
      const scale = num(v['icon-size'], c, 1) / sprite.ratio
      const turn = mid && word(v['icon-rotation-alignment'], c, 'auto') !== 'viewport' ? mid.angle : 0
      const anchor = word(v['icon-anchor'], c, 'center')
      const [dx, dy] = pair(v['icon-offset'], c)
      style.setImage(
        new Icon({
          img: sprite.image,
          scale,
          rotation: turn + (num(v['icon-rotate'], c, 0) * Math.PI) / 180,
          anchor: [anchor.includes('left') ? 0 : anchor.includes('right') ? 1 : 0.5, anchor.startsWith('top') ? 0 : anchor.startsWith('bottom') ? 1 : 0.5],
          displacement: [dx * scale * sprite.ratio, -dy * scale * sprite.ratio],
          opacity: num(v['icon-opacity'], c, 1),
          declutterMode: v['icon-allow-overlap']?.(c) === true ? 'none' : 'declutter',
        }),
      )
    }
    if (label) {
      const size = num(v['text-size'], c, 16)
      const how = word(v['text-transform'], c, 'none')
      if (how === 'uppercase') label = label.toLocaleUpperCase()
      if (how === 'lowercase') label = label.toLocaleLowerCase()
      const free = v['text-variable-anchor']?.(c)
      const anchor = Array.isArray(free) && free.length ? String(free[0]) : word(v['text-anchor'], c, 'center')
      let [dx, dy] = pair(v['text-offset'], c)
      const radial = num(v['text-radial-offset'], c, 0)
      if (radial) {
        dx = anchor.includes('left') ? radial : anchor.includes('right') ? -radial : 0
        dy = anchor.startsWith('top') ? radial : anchor.startsWith('bottom') ? -radial : 0
      }
      const halo = num(v['text-halo-width'], c, 0)
      const opacity = num(v['text-opacity'], c, 1)
      style.setText(
        new Text({
          text: follow ? label.replace(/\n/g, ' ') : wrap(label, num(v['text-max-width'], c, 10)),
          font: font(v['text-font']?.(c), size),
          placement: follow ? 'line' : 'point',
          maxAngle: (num(v['text-max-angle'], c, 45) * Math.PI) / 180,
          textAlign: align(anchor),
          textBaseline: baseline(anchor),
          offsetX: dx * size,
          offsetY: dy * size,
          rotation: (num(v['text-rotate'], c, 0) * Math.PI) / 180,
          fill: new Fill({ color: css(shade(v['text-color'], c), opacity) }),
          stroke: halo > 0 ? new Stroke({ color: css(shade(v['text-halo-color'], c, [0, 0, 0, 0]), opacity), width: 2 * halo }) : undefined,
          declutterMode: v['text-allow-overlap']?.(c) === true ? 'none' : 'declutter',
        }),
      )
    }
    return style
  }
}
/** Miejsce na opis wewnątrz powierzchni. */
function inner(g: Geometry) {
  const p = g instanceof MultiPolygon ? g.getPolygons().sort((a, b) => b.getArea() - a.getArea())[0] : (g as Polygon)
  return new Point(p.getInteriorPoint().getCoordinates().slice(0, 2))
}

// --- Kafle ---

interface Tile {
  key: string
  z: number
  x: number
  y: number
}
/** Kafle dla zasięgu w EPSG:3857 i powiększenia stylu. */
export function styleTiles(e: Extent, zoom: number, min: number, max: number): Tile[] {
  const c = [Math.max(e[0], -WM), Math.max(e[1], -WM), Math.min(e[2], WM), Math.min(e[3], WM)]
  if (c[0] >= c[2] || c[1] >= c[3]) return []
  // Trochę poniżej najmniejszego poziomu bierzemy go jeszcze; dużo poniżej kafli byłoby za dużo.
  for (let z = Math.min(max, Math.max(min, Math.floor(zoom))); ; z--) {
    const size = (2 * WM) / 2 ** z
    const [x0, x1] = [Math.floor((c[0] + WM) / size), Math.floor((c[2] + WM) / size - 1e-9)]
    const [y0, y1] = [Math.floor((WM - c[3]) / size), Math.floor((WM - c[1]) / size - 1e-9)]
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MOST) {
      if (z <= min) return []
      continue
    }
    const out: Tile[] = []
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ key: `${z}/${x}/${y}`, z, x, y })
    return out
  }
}
const tileUrl = (t: string, { z, x, y }: Tile) =>
  t.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)).replace('{-y}', String(2 ** z - 1 - y)).replace(/\{([a-c])(-[a-c])?\}/, '$1')

/** Obiekty kafla w układzie mapy. */
function read(format: MVT<Feature>, data: Uint8Array, t: Tile, mapCrs: string, edges: WeakMap<Feature, Geometry>): Feature[] {
  const size = (2 * WM) / 2 ** t.z
  const box = [-WM + t.x * size, WM - (t.y + 1) * size, -WM + (t.x + 1) * size, WM - t.y * size]
  // Mały zapas: na stykach nie widać przerw.
  const cut = buffer(box, size / 4096)
  const out: Feature[] = []
  for (const f of format.readFeatures(data.slice().buffer, { extent: box, featureProjection: 'EPSG:3857' })) {
    f.setId(undefined)
    let g = f.getGeometry()
    if (!g) continue
    if (g instanceof Point) {
      // Punkt z zapasu rysuje sąsiedni kafel.
      const [x, y] = g.getCoordinates()
      if (x < box[0] || x >= box[2] || y < box[1] || y >= box[3]) continue
    } else if (g instanceof Polygon || g instanceof MultiPolygon) {
      const parts = clipPolygons(g instanceof Polygon ? [g.getCoordinates()] : g.getCoordinates(), cut)
      if (!parts.length) continue
      const edge = outlines(parts, cut)
      if (edge.length) edges.set(f, new MultiLineString(edge).transform('EPSG:3857', mapCrs))
      g = parts.length === 1 ? new Polygon(parts[0]) : new MultiPolygon(parts)
      f.setGeometry(g)
    }
    g.transform('EPSG:3857', mapCrs)
    out.push(f)
  }
  return out
}

export function styledTiles(s: WmsService, src: TileStyleSource, mapCrs: string, status: StatusFn): VectorImageLayer {
  const format = new MVT<Feature>({ featureClass: Feature, layers: [...new Set(src.style.layers.map((l) => l.from))], layerName: LAYER })
  const source = new VectorSource({ wrapX: false })
  const edges = new WeakMap<Feature, Geometry>()
  /** Ile metrów w EPSG:3857 przypada na jednostkę mapy w środku widoku. */
  let stretch = 1
  const zoomOf = (res: number) => Math.log2((2 * WM) / 512 / (res * stretch))
  const { background } = src.style
  const layer = new VectorImageLayer({
    // Obraz większy od widoku: przesuwanie nie rysuje obiektów od nowa.
    imageRatio: 1.4,
    source,
    declutter: `styl-${s.id}`,
    renderBuffer: 128,


    style: tilePainter(src, zoomOf, edges) as never,
    background: background && s.tileStyle?.ground !== false ? (res: number) => css(shade(background.color, at(zoomOf(res))), num(background.opacity, at(zoomOf(res)), 1)) : undefined,
  })
  const at = (z: number): Ctx => ({ p: {}, z, g: 'Polygon' })

  const cache = new globalThis.Map<string, Feature[]>()
  /** Kafle na mapie. */
  let shown = new Set<string>()
  let ctrl: AbortController | null = null
  let timer = 0

  async function load(map: Map) {
    const size = map.getSize()
    const res = map.getView().getResolution()
    if (!size || !res || !layer.getVisible()) return
    const view = map.getView().calculateExtent(size)
    const mid = getCenter(view)
    const d = res * 100
    const [a, b] = [transform(mid, mapCrs, 'EPSG:3857'), transform([mid[0] + d, mid[1]], mapCrs, 'EPSG:3857')]
    stretch = Math.hypot(b[0] - a[0], b[1] - a[1]) / d || 1
    const tiles = styleTiles(transformExtent(buffer(view, 0.1 * Math.max(view[2] - view[0], view[3] - view[1])), mapCrs, 'EPSG:3857'), zoomOf(res), src.minZoom, src.maxZoom)
    const want = new Set(tiles.map((t) => t.key))
    ctrl?.abort()
    const { signal } = (ctrl = new AbortController())
    const missing = tiles.filter((t) => !cache.has(t.key))
    let error = ''
    if (missing.length) status({ state: 'loading' })
    const show = (key: string) => {
      if (shown.has(key)) return
      shown.add(key)
      source.addFeatures(cache.get(key)!)
    }
    // Inny poziom kafli: stare zostają, aż przyjdzie komplet nowych, żeby mapa nie mrugała.
    const level = tiles[0]?.z
    const swap = [...shown].some((k) => !k.startsWith(`${level}/`))
    if (!swap) for (const t of tiles) if (cache.has(t.key)) show(t.key)
    for (let i = 0; i < missing.length; i += 6) {
      await Promise.all(
        missing.slice(i, i + 6).map(async (t) => {
          try {
            const r = await request(tileUrl(src.tiles, t), { kind: 'tile', service: s.label, signal, binary: true })
            // Brak kafla (poza zasięgiem danych) to nie błąd.
            if (!r.ok && r.status !== 404) throw new Error(`HTTP ${r.status}`)
            if (signal.aborted) return
            cache.set(t.key, r.ok && r.data?.length ? read(format, r.data, t, mapCrs, edges) : [])
            if (!swap) show(t.key)
          } catch (e) {
            if (!signal.aborted) error = (e as Error).message
          }
        }),
      )
      if (signal.aborted) return
    }
    if (swap) {
      source.clear(true)
      shown = new Set()
      for (const t of tiles) if (cache.has(t.key)) show(t.key)
    } else {
      for (const key of [...shown]) {
        if (want.has(key)) continue
        shown.delete(key)
        source.removeFeatures(cache.get(key) ?? [])
      }
    }
    for (const key of cache.keys()) {
      if (cache.size <= KEEP) break
      if (!want.has(key)) cache.delete(key)
    }
    status(error ? { state: 'error', text: T('Nie udało się wczytać kafli: {0}.', error) } : { state: 'ok', count: source.getFeatures().length })
  }

  layer.set('attach', (map: Map) => {
    const run = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => void load(map), 150)
    }
    const keys = [map.on('moveend', run), layer.on('change:visible', run)]
    // Od razu, bo wydruk czeka tylko na warstwy, które zgłosiły wczytywanie.
    if (layer.getVisible()) status({ state: 'loading' })
    run()
    return () => {
      unByKey(keys as Parameters<typeof unByKey>[0])
      clearTimeout(timer)
      ctrl?.abort()
    }
  })
  layer.set('vector', true)
  return layer
}
