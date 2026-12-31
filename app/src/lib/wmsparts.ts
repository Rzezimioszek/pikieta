// Warstwy składowe nakładki WMS: które widać, które odpowiadają na kliknięcie i jaki mają styl
// (nazwany styl serwera albo własny, wysyłany jako SLD w zapytaniu o obraz).
import type { WmsService } from './services'

export type PartKind = 'polygon' | 'line' | 'point'
export interface PartStyle {
  kind: PartKind
  stroke: string
  /** Grubość linii [px]. */
  width: number
  fill: string
  /** Krycie wypełnienia 0–1; 0: sam obrys. */
  alpha: number
  /** Średnica znaku punktu [px]. */
  size: number
}
/** Ustawienia składowych; brak wpisu: widoczna, z informacjami, w stylu domyślnym serwera. */
export interface WmsParts {
  off?: string[]
  mute?: string[]
  styles?: Record<string, string>
  own?: Record<string, PartStyle>
}

export const DEFAULT_STYLE: PartStyle = { kind: 'polygon', stroke: '#e11d48', width: 1.5, fill: '#e11d48', alpha: 0.2, size: 8 }

/** Nazwy składowych od spodniej; pusta lista, gdy usługa jest dodana ze wszystkimi (`*`). */
export const partNames = (s: WmsService): string[] =>
  (s.kind ?? 'wms') !== 'wms' || s.layers.trim() === '*' ? [] : s.layers.split(',').map((n) => n.trim()).filter(Boolean)

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const css = (k: string, v: string | number) => `<CssParameter name="${k}">${v}</CssParameter>`

function symbolizer(s: PartStyle): string {
  const stroke = s.width > 0 ? `<Stroke>${css('stroke', s.stroke)}${css('stroke-width', s.width)}</Stroke>` : ''
  const fill = s.alpha > 0 ? `<Fill>${css('fill', s.fill)}${css('fill-opacity', s.alpha)}</Fill>` : ''
  if (s.kind === 'line') return `<LineSymbolizer>${stroke}</LineSymbolizer>`
  if (s.kind === 'point')
    return `<PointSymbolizer><Graphic><Mark><WellKnownName>circle</WellKnownName>${fill}${stroke}</Mark><Size>${s.size}</Size></Graphic></PointSymbolizer>`
  return `<PolygonSymbolizer>${fill}${stroke}</PolygonSymbolizer>`
}

/** SLD z własnymi stylami; składowe bez wpisu serwer rysuje po swojemu. */
export function sldBody(names: string[], own: Record<string, PartStyle> = {}): string | undefined {
  const list = names.filter((n) => own[n])
  if (!list.length) return undefined
  const layer = (n: string) =>
    `<NamedLayer><Name>${esc(n)}</Name><UserStyle><Name>pikieta</Name><IsDefault>1</IsDefault><FeatureTypeStyle><Rule>${symbolizer(own[n])}</Rule></FeatureTypeStyle></UserStyle></NamedLayer>`
  return `<StyledLayerDescriptor version="1.0.0" xmlns="http://www.opengis.net/sld">${list.map(layer).join('')}</StyledLayerDescriptor>`
}

/** Parametry GetMap i warstwy do pytania o obiekty dla składowych `all` (od spodniej). */
export function partParams(all: string[], p: WmsParts = {}) {
  const shown = all.filter((n) => !p.off?.includes(n))
  const named = shown.map((n) => (p.own?.[n] ? '' : (p.styles?.[n] ?? '')))
  return {
    params: { LAYERS: shown.join(','), STYLES: named.some(Boolean) ? named.join(',') : '', SLD_BODY: sldBody(shown, p.own) },
    query: shown.filter((n) => !p.mute?.includes(n)),
  }
}

/** Styl początkowy z opisu stylu serwera (GetStyles): pierwsze kolory, które coś znaczą. */
export function styleFrom(sld: string): PartStyle | null {
  const doc = new DOMParser().parseFromString(sld, 'text/xml')
  const all = (tag: string) => [...doc.getElementsByTagNameNS('*', tag)]
  const param = (tag: string, name: string) =>
    all(tag)
      .flatMap((e) => [...e.children])
      .filter((c) => c.getAttribute('name') === name)
      .map((c) => c.textContent?.trim() ?? '')
  const kind: PartKind | null = all('PolygonSymbolizer').length ? 'polygon' : all('LineSymbolizer').length ? 'line' : all('PointSymbolizer').length ? 'point' : null
  if (!kind) return null
  const hex = (list: string[]) => list.find((c) => /^#[0-9a-f]{6}$/i.test(c) && !/^#ffffff$/i.test(c))
  const [stroke, fill] = [hex(param('Stroke', 'stroke')), hex(param('Fill', 'fill'))]
  const width = Number(param('Stroke', 'stroke-width')[0])
  const line = stroke ?? fill ?? DEFAULT_STYLE.stroke
  return { ...DEFAULT_STYLE, kind, stroke: line, fill: fill ?? line, alpha: fill ? 0.5 : 0, width: width > 0 ? width : 1 }
}

const HEX = /^#[0-9a-f]{6}$/i
/** Ustawienia odczytane z pliku projektu: tylko znane pola i wartości, które można bezpiecznie wstawić do SLD. */
export function cleanParts(v: WmsParts): WmsParts {
  const strings = (x: unknown) => (Array.isArray(x) ? x.filter((n): n is string => typeof n === 'string') : [])
  const entries = (x: unknown) => (x && typeof x === 'object' ? Object.entries(x as Record<string, unknown>) : [])
  const num = (x: unknown, d: number, max: number) => (typeof x === 'number' && x >= 0 && x <= max ? x : d)
  const own: Record<string, PartStyle> = {}
  for (const [n, x] of entries(v.own)) {
    const s = (x ?? {}) as Partial<PartStyle>
    const d = DEFAULT_STYLE
    own[n] = {
      kind: s.kind === 'line' || s.kind === 'point' ? s.kind : 'polygon',
      stroke: HEX.test(String(s.stroke)) ? s.stroke! : d.stroke,
      fill: HEX.test(String(s.fill)) ? s.fill! : d.fill,
      width: num(s.width, d.width, 50),
      alpha: num(s.alpha, d.alpha, 1),
      size: num(s.size, d.size, 200),
    }
  }
  const styles = Object.fromEntries(entries(v.styles).filter((e): e is [string, string] => typeof e[1] === 'string'))
  return { off: strings(v.off), mute: strings(v.mute), styles, own }
}
