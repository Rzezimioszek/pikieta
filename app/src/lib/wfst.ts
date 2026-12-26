// WFS-T bez interfejsu: opis typu obiektów, zapis geometrii w GML i zapytanie Transaction (WFS 1.0, 1.1 i 2.0).
// Współrzędne w programie są zawsze wschód, północ; `north` mówi, że serwer podaje i czyta je odwrotnie.

export type Version = '1.0.0' | '1.1.0' | '2.0.0'
export const versionOf = (v: string | undefined): Version => (v === '1.0.0' ? v : v?.startsWith('1') ? '1.1.0' : '2.0.0')

export type FieldKind = 'int' | 'real' | 'bool' | 'text'
export interface TypeInfo {
  /** Przestrzeń nazw elementów. */
  ns: string
  /** Pola proste i geometria w kolejności ze schematu. */
  fields: { name: string; kind: FieldKind; required: boolean }[]
  geometry: { name: string; type: string } | null
  /** Pole geometrii stoi przed polem o tym numerze. */
  geometryAt: number
  /** Pola złożone, których program nie zapisuje. */
  complex: string[]
}

const KINDS: [RegExp, FieldKind][] = [
  [/^(byte|short|int|integer|long|unsigned\w+|(non)?(positive|negative)\w*)$/i, 'int'],
  [/^(decimal|double|float)$/i, 'real'],
  [/^boolean$/i, 'bool'],
]
const local = (n: string) => n.split(':').pop()!

/** Odczytuje odpowiedź DescribeFeatureType; błąd, gdy typu w niej nie ma. */
export function readType(xml: string, typeName: string): TypeInfo | null {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  const root = doc.documentElement
  if (local(root.nodeName) !== 'schema') return null
  const kids = (e: Element, n: string) => [...e.children].filter((c) => c.localName === n)
  const find = (n: string, name: string) => kids(root, n).find((e) => e.getAttribute('name') === name)
  const el = find('element', local(typeName))
  const type = el && (kids(el, 'complexType')[0] ?? find('complexType', local(el.getAttribute('type') ?? '')))
  if (!type) return null
  const out: TypeInfo = { ns: root.getAttribute('targetNamespace') ?? '', fields: [], geometry: null, geometryAt: 0, complex: [] }
  for (const e of type.querySelectorAll('*')) {
    if (e.localName !== 'element') continue
    const name = e.getAttribute('name')
    if (!name) continue
    const base = e.querySelector('*|restriction')?.getAttribute('base')
    const t = e.getAttribute('type') ?? base ?? ''
    if (/^gml:|PropertyType$/.test(t)) {
      if (!out.geometry && /Property|Geometry/.test(t)) {
        out.geometry = { name, type: local(t) }
        out.geometryAt = out.fields.length
      } else out.complex.push(name)
      continue
    }
    const simple = base !== undefined || (e.lookupNamespaceURI(t.includes(':') ? t.split(':')[0] : null) ?? '') === 'http://www.w3.org/2001/XMLSchema'
    if (!simple) {
      // Typ prosty nazwany w tym samym schemacie (np. słownik).
      const r = find('simpleType', local(t))?.querySelector('*|restriction')?.getAttribute('base')
      if (!r) {
        out.complex.push(name)
        continue
      }
      out.fields.push({ name, kind: KINDS.find(([re]) => re.test(local(r)))?.[1] ?? 'text', required: needed(e) })
      continue
    }
    out.fields.push({ name, kind: KINDS.find(([re]) => re.test(local(t)))?.[1] ?? 'text', required: needed(e) })
  }
  return out
}
const needed = (e: Element) => e.getAttribute('minOccurs') !== '0' && e.getAttribute('nillable') !== 'true'

/** Wartość atrybutu z tekstu odpowiedzi według typu pola. */
export function typed(v: unknown, kind: FieldKind): string | number | boolean | null {
  if (v === undefined || v === null || v === '') return null
  const s = String(v)
  if (kind === 'text') return s
  if (kind === 'bool') return s === 'true' || s === '1'
  const n = Number(s)
  // Liczba, której nie da się zapisać dokładnie (np. długi identyfikator), zostaje tekstem.
  return Number.isFinite(n) && (kind !== 'int' || Number.isSafeInteger(n)) ? n : s
}

/** Tekst z tabeli programu jako wartość dla serwera; `null` oznacza pustą. */
export function valueText(s: string, kind: FieldKind): string | null {
  if (s === '') return null
  if (kind === 'bool') return /^(tak|true|1)$/i.test(s) ? 'true' : 'false'
  return kind === 'text' ? s : s.replace(',', '.')
}

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type GeoJson = { type: string; coordinates: any }

export interface GeometryOptions {
  version: Version
  srs: string
  north: boolean
  /** Typ geometrii ze schematu, np. `MultiSurfacePropertyType`. */
  type: string
}

/** Geometria w GML; pojedyncza staje się wieloczęściową (albo odwrotnie), gdy tego chce schemat. */
export function toGml(g: GeoJson, o: GeometryOptions): string {
  const v1 = o.version === '1.0.0'
  let id = 0
  // GML 3.2 wymaga identyfikatora każdej geometrii.
  const gid = () => (o.version === '2.0.0' ? ` gml:id="g${++id}"` : '')
  const pt = (p: number[]) => {
    const [a, b] = o.north ? [p[1], p[0]] : p
    const z = p.length > 2 && Number.isFinite(p[2]) ? [p[2]] : []
    return [a, b, ...z].join(v1 ? ',' : ' ')
  }
  const list = (c: number[][]) => {
    const dim = c[0]?.length > 2 && !v1 ? ' srsDimension="3"' : ''
    return v1 ? `<gml:coordinates>${c.map(pt).join(' ')}</gml:coordinates>` : `<gml:posList${dim}>${c.map(pt).join(' ')}</gml:posList>`
  }
  const point = (c: number[], s = '') => `<gml:Point${s}${gid()}>${v1 ? `<gml:coordinates>${pt(c)}</gml:coordinates>` : `<gml:pos>${pt(c)}</gml:pos>`}</gml:Point>`
  const line = (c: number[][], s = '') => `<gml:LineString${s}${gid()}>${list(c)}</gml:LineString>`
  const [ext, int] = v1 ? ['outerBoundaryIs', 'innerBoundaryIs'] : ['exterior', 'interior']
  const polygon = (c: number[][][], s = '') =>
    `<gml:Polygon${s}${gid()}>${c.map((r, i) => `<gml:${i ? int : ext}><gml:LinearRing>${list(r)}</gml:LinearRing></gml:${i ? int : ext}>`).join('')}</gml:Polygon>`
  const srs = ` srsName="${esc(o.srs)}"`
  const wantsMulti = /Multi/.test(o.type)
  const anything = /^(Geometry|Abstract)/.test(o.type)
  const multi = g.type.startsWith('Multi')
  const parts: unknown[] = multi ? g.coordinates : [g.coordinates]
  const kind = g.type.replace('Multi', '')
  const one = (c: unknown, s?: string) => (kind === 'Point' ? point(c as number[], s) : kind === 'LineString' ? line(c as number[][], s) : polygon(c as number[][][], s))
  if (wantsMulti || (multi && (parts.length > 1 || anything))) {
    if (kind === 'Point') return `<gml:MultiPoint${srs}${gid()}>${parts.map((c) => `<gml:pointMember>${one(c)}</gml:pointMember>`).join('')}</gml:MultiPoint>`
    // Nazwa według schematu; GML 3.2 nie zna już MultiLineString ani MultiPolygon.
    const old = kind === 'LineString' ? /MultiLineString/.test(o.type) : /MultiPolygon/.test(o.type)
    const [tag, member] =
      kind === 'LineString' ? (v1 || (old && o.version === '1.1.0') ? ['MultiLineString', 'lineStringMember'] : ['MultiCurve', 'curveMember']) : v1 || (old && o.version === '1.1.0') ? ['MultiPolygon', 'polygonMember'] : ['MultiSurface', 'surfaceMember']
    return `<gml:${tag}${srs}${gid()}>${parts.map((c) => `<gml:${member}>${one(c)}</gml:${member}>`).join('')}</gml:${tag}>`
  }
  return one(parts[0], srs)
}

export interface Changes {
  insert: { values: Record<string, string | null>; geometry: GeoJson | null }[]
  /** `geometry` bez wartości: bez zmian. */
  update: { id: string; values: Record<string, string | null>; geometry?: GeoJson | null }[]
  remove: string[]
}

export interface Target {
  version: Version
  /** Nazwa z przedrostkiem albo bez, jak w usłudze. */
  typeName: string
  info: TypeInfo
  srs: string
  north: boolean
}

/** Zapytanie WFS Transaction z wszystkimi zmianami naraz: serwer przyjmuje całość albo nic. */
export function transaction(t: Target, c: Changes): string {
  const v2 = t.version === '2.0.0'
  const prefix = t.typeName.includes(':') ? t.typeName.split(':')[0] : 'dane'
  const name = `${prefix}:${local(t.typeName)}`
  const geom = (g: GeoJson) => toGml(g, { version: t.version, srs: t.srs, north: t.north, type: t.info.geometry?.type ?? '' })
  const filter = (ids: string[]) =>
    v2
      ? `<fes:Filter>${ids.map((i) => `<fes:ResourceId rid="${esc(i)}"/>`).join('')}</fes:Filter>`
      : `<ogc:Filter>${ids.map((i) => `<ogc:FeatureId fid="${esc(i)}"/>`).join('')}</ogc:Filter>`
  const inserts = c.insert.map((f, i) => {
    const parts = t.info.fields.map((x) => {
      const v = f.values[x.name]
      return v === null || v === undefined ? '' : `<${prefix}:${x.name}>${esc(v)}</${prefix}:${x.name}>`
    })
    if (f.geometry && t.info.geometry) parts.splice(t.info.geometryAt, 0, `<${prefix}:${t.info.geometry.name}>${geom(f.geometry)}</${prefix}:${t.info.geometry.name}>`)
    return `<${name}${v2 ? ` gml:id="nowy.${i + 1}"` : ''}>${parts.join('')}</${name}>`
  })
  const ref = v2 ? 'wfs:ValueReference' : 'wfs:Name'
  const property = (n: string, v: string | null) => `<wfs:Property><${ref}>${v2 ? `${prefix}:` : ''}${esc(n)}</${ref}>${v === null ? '' : `<wfs:Value>${v}</wfs:Value>`}</wfs:Property>`
  const updates = c.update.map((u) => {
    const list = Object.entries(u.values).map(([n, v]) => property(n, v === null ? null : esc(v)))
    if (u.geometry !== undefined && t.info.geometry) list.push(property(t.info.geometry.name, u.geometry && geom(u.geometry)))
    return `<wfs:Update typeName="${esc(name)}">${list.join('')}${filter([u.id])}</wfs:Update>`
  })
  const removes = c.remove.length ? [`<wfs:Delete typeName="${esc(name)}">${filter(c.remove)}</wfs:Delete>`] : []
  const wfs = v2 ? 'http://www.opengis.net/wfs/2.0' : 'http://www.opengis.net/wfs'
  const gml = v2 ? 'http://www.opengis.net/gml/3.2' : 'http://www.opengis.net/gml'
  const flt = v2 ? 'xmlns:fes="http://www.opengis.net/fes/2.0"' : 'xmlns:ogc="http://www.opengis.net/ogc"'
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<wfs:Transaction service="WFS" version="${t.version}" xmlns:wfs="${wfs}" xmlns:gml="${gml}" ${flt} xmlns:${prefix}="${esc(t.info.ns)}">` +
    (inserts.length ? `<wfs:Insert${v2 ? '' : t.version === '1.1.0' ? ` srsName="${esc(t.srs)}"` : ''}>${inserts.join('')}</wfs:Insert>` : '') +
    updates.join('') +
    removes.join('') +
    '</wfs:Transaction>'
  )
}

export interface Result {
  /** Komunikat serwera, gdy odmówił. */
  error: string
  /** Liczby z podsumowania; WFS 1.0 ich nie podaje. */
  inserted?: number
  updated?: number
  deleted?: number
}
/** Odpowiedź na Transaction. */
export function readResult(xml: string): Result {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  const all = [...doc.querySelectorAll('*')]
  const text = (n: string) => all.find((e) => e.localName === n)?.textContent?.trim()
  const root = doc.documentElement.localName
  if (/Exception/.test(root)) return { error: text('ExceptionText') || text('ServiceException') || 'ExceptionReport' }
  if (/TransactionResponse$/.test(root) && !all.some((e) => e.localName === 'FAILED')) {
    const n = (k: string) => (text(k) === undefined ? undefined : Number(text(k)))
    return { error: '', inserted: n('totalInserted'), updated: n('totalUpdated'), deleted: n('totalDeleted') }
  }
  return { error: text('Message') || doc.documentElement.textContent?.trim().slice(0, 300) || root }
}
