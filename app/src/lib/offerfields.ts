// Pola warstwy przed dodaniem: ze schematu WFS (DescribeFeatureType), JSON Schema (OGC API) albo z przykładowego obiektu.
import { T } from './i18n'

export interface OfferField {
  name: string
  /** Typ podany przez serwer, np. `xsd:int`. */
  type: string
  geometry?: boolean
}

const kids = (el: Element, name: string) => [...el.children].filter((c) => c.localName === name)
const local = (q: string | null | undefined) => (q ?? '').replace(/^.*:/, '')
const isGeometry = (type: string) => /^(\w+:)?(Geometry|Point|Multi\w+|LineString|Curve|Polygon|Surface|Solid)\w*PropertyType$/.test(type) || /^geometry/i.test(type)

/**
 * Pola jednego typu obiektów. Serwery zwracają nieraz schemat wszystkich typów naraz (GDOŚ), więc pola bierzemy
 * z typu wskazanego przez element o nazwie warstwy, razem z typem, który on rozszerza.
 */
export function schemaFields(xml: string, layer: string): OfferField[] {
  const root = new DOMParser().parseFromString(xml, 'text/xml').documentElement
  if (root.localName !== 'schema') return []
  const types = new Map(kids(root, 'complexType').map((t) => [t.getAttribute('name') ?? '', t]))
  const el = kids(root, 'element').find((e) => e.getAttribute('name') === local(layer))
  const start = el ? (kids(el, 'complexType')[0] ?? types.get(local(el.getAttribute('type')))) : undefined
  const read = (type: Element | undefined, seen: Element[]): OfferField[] => {
    if (!type || seen.includes(type)) return []
    const ext = type.getElementsByTagNameNS('*', 'extension')[0]
    const parent = read(types.get(local(ext?.getAttribute('base'))), [...seen, type])
    // Elementy samego typu, bez zagnieżdżonych w typach złożonych pól.
    const own: OfferField[] = []
    const walk = (node: Element) => {
      for (const c of node.children) {
        if (c.localName !== 'element') {
          walk(c)
          continue
        }
        const base = c.getElementsByTagNameNS('*', 'restriction')[0]?.getAttribute('base')
        const kind = c.getAttribute('type') ?? base ?? ''
        const name = c.getAttribute('name') ?? local(c.getAttribute('ref'))
        if (name) own.push({ name, type: kind, ...(isGeometry(kind) ? { geometry: true } : {}) })
      }
    }
    walk(type)
    return [...parent, ...own]
  }
  return read(start, [])
}

interface JsonProp {
  type?: string | string[]
  format?: string
  $ref?: string
  title?: string
  'x-ogc-role'?: string
}

/** Pola z JSON Schema kolekcji (`/schema`, `/queryables`). */
export function jsonSchemaFields(j: { properties?: Record<string, JsonProp> }): OfferField[] {
  return Object.entries(j.properties ?? {}).map(([name, p]) => {
    const type = [p.type].flat().filter((t) => t && t !== 'null').join(', ')
    const geometry = /geometry/.test(p['x-ogc-role'] ?? '') || /^geometry/.test(p.format ?? '') || /geojson\.org\/schema/.test(p.$ref ?? '')
    if (geometry) return { name, type: p.format ?? 'geometry', geometry: true }
    return { name, type: p.format && /^date/.test(p.format) ? p.format : type }
  })
}

/** Pola z atrybutów przykładowego obiektu GeoJSON; pusta wartość nie zdradza typu. */
export const sampleFields = (properties: Record<string, unknown>): OfferField[] =>
  Object.entries(properties).map(([name, v]) => ({ name, type: v === null || v === undefined ? '' : typeof v }))

/** Nazwa typu dla człowieka; nieznany typ zostaje taki, jak podał go serwer. */
export function typeText(f: OfferField): string {
  if (f.geometry) {
    const t = local(f.type)
    if (/point/i.test(t)) return T('geometria: punkty')
    if (/line|curve/i.test(t)) return T('geometria: linie')
    if (/polygon|surface/i.test(t)) return T('geometria: powierzchnie')
    return T('geometria')
  }
  const t = local(f.type).toLowerCase()
  if (!t) return T('nie podano')
  if (/^(int|integer|long|short|byte|(non|un)\w*(integer|int|long|short|byte)|positiveinteger)$/.test(t)) return T('liczba całkowita')
  if (/^(double|float|decimal|number)$/.test(t)) return T('liczba')
  if (/^(string|normalizedstring|token|anyuri)$/.test(t)) return T('tekst')
  if (t === 'date') return T('data')
  if (/^date-?time$/.test(t)) return T('data i godzina')
  if (t === 'boolean') return T('tak albo nie')
  return local(f.type)
}
