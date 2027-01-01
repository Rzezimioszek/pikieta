// Styl kafli wektorowych (`style.json` MapLibre/Mapbox, także z ArcGIS VectorTileServer): warstwy gotowe do rysowania
// i lista tego, czego program nie odtworzy. Bez OpenLayers, żeby dało się sprawdzać osobno.
import { T } from './i18n'
import { compileFilter, compileValue, Unsupported, type Fn } from './mapexpr'

export interface StyleJson {
  version: number
  name?: string
  sources: Record<string, { type: string; url?: string; tiles?: string[]; minzoom?: number; maxzoom?: number; scheme?: string; attribution?: string }>
  sprite?: string | { id: string; url: string }[]
  layers: RawLayer[]
}
interface RawLayer {
  id: string
  type: string
  source?: string
  'source-layer'?: string
  minzoom?: number
  maxzoom?: number
  filter?: unknown
  ref?: string
  paint?: Record<string, unknown>
  layout?: Record<string, unknown>
}
export type DrawType = 'fill' | 'line' | 'symbol' | 'circle'
export interface DrawLayer {
  id: string
  type: DrawType
  /** Warstwa w kaflu. */
  from: string
  min: number
  max: number
  filter: Fn
  /** Właściwości wyglądu (bez podziału na `paint` i `layout`). */
  v: Record<string, Fn>
  /** Kolejność rysowania. */
  order: number
}
export interface CompiledStyle {
  name: string
  /** Źródło kafli: nazwa w stylu. */
  source: string
  layers: DrawLayer[]
  background?: { color: Fn; opacity: Fn }
  /** Czego program nie odtworzy. */
  notes: string[]
}

export const isStyle = (j: unknown): j is StyleJson => !!j && typeof j === 'object' && Array.isArray((j as StyleJson).layers) && !!(j as StyleJson).sources && typeof (j as StyleJson).sources === 'object'

const DRAWN: Record<DrawType, string[]> = {
  fill: ['fill-color', 'fill-opacity', 'fill-outline-color', 'fill-pattern'],
  line: ['line-color', 'line-opacity', 'line-width', 'line-cap', 'line-join', 'line-miter-limit', 'line-dasharray', 'line-offset', 'line-gap-width'],
  circle: ['circle-color', 'circle-opacity', 'circle-radius', 'circle-stroke-color', 'circle-stroke-width', 'circle-stroke-opacity'],
  symbol: [
    ...['symbol-placement', 'text-field', 'text-font', 'text-size', 'text-color', 'text-opacity', 'text-halo-color', 'text-halo-width', 'text-max-width', 'text-line-height', 'text-anchor', 'text-variable-anchor'],
    ...['text-radial-offset', 'text-offset', 'text-transform', 'text-rotate', 'text-rotation-alignment', 'text-allow-overlap', 'text-justify', 'text-max-angle'],
    ...['icon-image', 'icon-size', 'icon-opacity', 'icon-rotate', 'icon-offset', 'icon-anchor', 'icon-rotation-alignment', 'icon-allow-overlap'],
  ],
}
/** Właściwości bez wpływu na treść mapy: odstępy, wygładzanie, zachowanie przy obrocie. */
const QUIET = /^(visibility$|fill-antialias|.*-sort-key|.*-padding|.*-optional|.*-keep-upright|.*-avoid-edges|.*-ignore-placement|.*-translate-anchor|.*-pitch-.*|symbol-spacing|symbol-z-order|line-round-limit|.*-halo-blur|text-letter-spacing|text-writing-mode|.*-emissive-strength)/
/** Tablica jest tu wartością, nie wyrażeniem. */
const LISTS = new Set(['text-font', 'text-variable-anchor', 'line-dasharray', 'text-offset', 'icon-offset'])
const TOKENS = new Set(['text-field', 'icon-image'])

const list = (names: Iterable<string>, most = 6) => {
  const a = [...new Set(names)]
  return a.slice(0, most).join(', ') + (a.length > most ? T(' i {0} innych', a.length - most) : '')
}

/** Źródło kafli wektorowych, z którego korzysta najwięcej warstw stylu. */
export function mainSource(style: StyleJson): string | undefined {
  const count = new Map<string, number>()
  for (const l of style.layers) if (l.source && style.sources[l.source]?.type === 'vector') count.set(l.source, (count.get(l.source) ?? 0) + 1)
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0]
}

export function compileStyle(style: StyleJson): CompiledStyle {
  const source = mainSource(style) ?? ''
  const out: CompiledStyle = { name: style.name ?? '', source, layers: [], notes: [] }
  const skipped = { type: [] as string[], source: [] as string[], flat: false }
  const props = new Set<string>()
  const ops = new Map<string, Set<string>>()
  const bad = (e: unknown, where: string) => {
    if (!(e instanceof Unsupported)) throw e
    ops.set(e.message, (ops.get(e.message) ?? new Set()).add(where))
  }
  const byId = new Map(style.layers.map((l) => [l.id, l]))
  style.layers.forEach((raw, order) => {
    // Starsze style powtarzają źródło i filtr innej warstwy przez `ref`.
    const base = raw.ref ? byId.get(raw.ref) : undefined
    const l: RawLayer = base ? { ...base, ...raw, layout: { ...base.layout, ...raw.layout } } : raw
    if (l.layout?.visibility === 'none') return
    const all = { ...l.layout, ...l.paint }
    if (l.type === 'background') {
      try {
        out.background = { color: compileValue(all['background-color'] ?? '#000000'), opacity: compileValue(all['background-opacity'] ?? 1) }
      } catch (e) {
        bad(e, l.id)
      }
      if (all['background-pattern']) props.add('background-pattern')
      return
    }
    const solid = l.type === 'fill-extrusion'
    const type = (solid ? 'fill' : l.type) as DrawType
    if (!DRAWN[type]) return void skipped.type.push(`${l.id} (${l.type})`)
    if (l.source !== source || !l['source-layer']) return void skipped.source.push(l.id)
    if (solid) skipped.flat = true
    const draw: DrawLayer = { id: l.id, type, from: l['source-layer'], min: l.minzoom ?? 0, max: l.maxzoom ?? Infinity, filter: () => true, v: {}, order }
    try {
      draw.filter = compileFilter(l.filter)
    } catch (e) {
      // Bez filtra warstwa pokazałaby niewłaściwe obiekty.
      bad(e, l.id)
      return
    }
    for (const [key, value] of Object.entries(all)) {
      const name = solid ? key.replace('fill-extrusion-', 'fill-') : key
      if (!DRAWN[type].includes(name)) {
        if (!QUIET.test(key) && !(solid && /-(height|base|vertical-gradient)$/.test(key))) props.add(key)
        continue
      }
      try {
        draw.v[name] = compileValue(value, TOKENS.has(name), LISTS.has(name))
      } catch (e) {
        bad(e, l.id)
      }
    }
    out.layers.push(draw)
  })
  if (skipped.type.length) out.notes.push(T('Warstwy bez odpowiednika: {0}.', list(skipped.type)))
  if (skipped.source.length) out.notes.push(T('Warstwy z innych źródeł danych niż {0}: {1}.', source, list(skipped.source)))
  if (skipped.flat) out.notes.push(T('Bryły budynków są rysowane płasko.'))
  if (props.size) out.notes.push(T('Właściwości pominięte: {0}.', list(props, 10)))
  for (const [op, where] of ops) out.notes.push(T('Wyrażenie „{0}” nie jest liczone (warstwy: {1}).', op, list(where)))
  return out
}

/** Adres bezwzględny względem pliku stylu, z zachowaniem `{z}`. */
export const resolveUrl = (u: string, base: string) => new URL(u, base).toString().replace(/%7B/gi, '{').replace(/%7D/gi, '}')

/** Zestawy ikon stylu: przedrostek nazwy i adres bez rozszerzenia. */
export function spritesOf(style: StyleJson, base: string): { prefix: string; url: string }[] {
  const s = style.sprite
  if (!s) return []
  return (typeof s === 'string' ? [{ id: 'default', url: s }] : s).map((x) => ({ prefix: x.id === 'default' ? '' : `${x.id}:`, url: resolveUrl(x.url, base) }))
}
/** Adres `nazwa@2x.json` albo `.png`; parametry adresu (klucz) zostają na końcu. */
export function spriteFile(url: string, ratio: number, ext: string) {
  const [path, query] = url.split('?')
  return `${path}${ratio > 1 ? '@2x' : ''}.${ext}${query ? `?${query}` : ''}`
}
