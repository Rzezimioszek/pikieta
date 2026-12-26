// Odpowiedzi WMS GetFeatureInfo: które formaty da się pokazać i jak odczytać z nich atrybuty. Bez OpenLayers i sieci.
export interface XmlFeature {
  title: string
  props: [string, string][]
}

/** Formaty z opisu usługi, które program umie pokazać; obrazy i pliki binarne odpadają. */
export const displayable = (formats: string[]): string[] =>
  [...new Set(formats.map((f) => f.trim()))].filter((f) => /json|html|xml|gml|^text\//i.test(f) && !/^image\//i.test(f))

export type Body = 'json' | 'html' | 'xml' | 'text'
/** Rodzaj odpowiedzi według treści, bo serwery odsyłają czasem co innego, niż zamówiono. */
export function bodyKind(text: string): Body {
  const t = text.trimStart().slice(0, 2000)
  if (/^[{[]/.test(t)) return 'json'
  if (/<html[\s>]|<!doctype html|<(table|body|div|p|ul|h\d)[\s>]/i.test(t) && !/^<\?xml(?![\s\S]*<html)/i.test(t)) return 'html'
  return /^<(\?xml|!DOCTYPE|[A-Za-z_])/.test(t) ? 'xml' : 'text'
}

/** Wartość z wklejonym HTML-em (KIEG: raport i kod QR działki) jako tekst; adresy odnośników i obrazów zostają. */
export const plain = (v: string): string =>
  v
    .replace(/<a\s[^>]*?href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, '$2 $1 ')
    .replace(/<img\s[^>]*?src=["']([^"']*)["'][^>]*>/gi, '$1 ')
    .replace(/<\/?[a-z][^<>]*>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const SKIP = /^(boundedBy|Box|coordinates|coord|lowerCorner|upperCorner|posList|pos|null)$/

/**
 * Atrybuty z XML-a, który nie jest zwykłym GML-em: `<Attribute Name="…">` (usługi GUGiK i Geomedia), `<FIELDS …/>`
 * i `<Field>` (ArcGIS), a poza nimi elementy z samym tekstem, zebrane według elementu nadrzędnego.
 */
export function xmlFeatures(text: string): XmlFeature[] {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  if (doc.getElementsByTagName('parsererror').length) return []
  const all = [...doc.getElementsByTagNameNS('*', '*')]
  const out = new Map<Element, XmlFeature>()
  const put = (at: Element, title: string, key: string, value: string) => {
    value = plain(value)
    if (!value) return
    const f = out.get(at) ?? { title, props: [] }
    f.props.push([key, value])
    out.set(at, f)
  }
  const named = (e: Element) => e.getAttribute('Name') ?? e.getAttribute('name') ?? e.localName
  for (const e of all) {
    const parent = e.parentElement
    if (e.localName === 'Attribute' && parent && e.hasAttribute('Name')) put(parent, named(parent), e.getAttribute('Name')!, e.textContent ?? '')
    else if (e.localName === 'FIELDS') for (const a of e.attributes) put(e, parent ? named(parent) : '', a.name, a.value)
    else if (e.localName === 'Field' && parent) {
      const part = (n: string) => [...e.children].find((c) => c.localName === n)?.textContent ?? ''
      if (part('FieldName')) put(parent, named(parent), part('FieldName'), part('FieldValue'))
    }
  }
  if (!out.size)
    for (const e of all) {
      if (e.children.length || !e.parentElement || SKIP.test(e.localName) || e.closest('ServiceExceptionReport')) continue
      if (/opengis\.net\/gml/.test(e.namespaceURI ?? '') && e.localName !== 'name') continue
      put(e.parentElement, named(e.parentElement), e.localName, e.textContent ?? '')
    }
  return [...out.values()]
}
