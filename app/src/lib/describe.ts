// Pobiera dokumenty opisujące usługę i zamienia je na opis dla karty „O usłudze” (`serviceinfo.ts`).
import { T } from './i18n'
import { corsRows } from './corsrows'
import { nativeHttp, request } from './net.svelte'
import { allowOf, baseUrl, corsOf, getText, ProbeError, withParams, type AutoKind } from './ogc'
import { fromOgcApi, fromXml, openApiUrl, type Section, type XmlKind } from './serviceinfo'

export interface Description {
  sections: Section[]
  /** Adres dokumentu do otwarcia w przeglądarce; pusty dla kafli. */
  source: string
}

const XML: XmlKind[] = ['wms', 'wmts', 'wfs', 'wcs', 'csw']
const isXml = (k: AutoKind): k is XmlKind => (XML as string[]).includes(k)

/** Adres GetCapabilities. */
export function capabilitiesUrl(kind: XmlKind, url: string): string {
  const version = { wms: '1.3.0', wmts: '1.0.0', csw: '2.0.2', wfs: '', wcs: '' }[kind]
  return withParams(baseUrl(url), { SERVICE: kind.toUpperCase(), REQUEST: 'GetCapabilities', ...(version ? { VERSION: version } : {}) })
}

const landingOf = (url: string) => baseUrl(url).replace(/\/(collections|conformance|api|openapi|tiles)(\/.*)?$/, '').replace(/\/$/, '')
const json = (u: string) => getText(u).then((t) => JSON.parse(t) as unknown)

/** Zapytanie OPTIONS, jakie przeglądarka wysyła przed zapytaniem z hasłem albo ze zmianami WFS-T (tylko komputer). */
const preflight = (url: string) =>
  request(url, {
    kind: 'other',
    method: 'OPTIONS',
    read: false,
    timeout: 10,
    headers: { Origin: 'https://example.com', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' },
  }).then((r) => ({ ok: r.ok, status: r.status, headers: r.headers ?? {} }), () => null)

/** `maxZoom` i `layers` są znane tylko z odczytu kafli. */
export async function describe(kind: AutoKind, url: string, more: { maxZoom?: number; layers?: number } = {}): Promise<Description> {
  let sections: Section[]
  let source: string
  if (isXml(kind)) {
    source = capabilitiesUrl(kind, url)
    const doc = new DOMParser().parseFromString(await getText(source), 'text/xml')
    if (doc.querySelector('parsererror')) throw new ProbeError(T('Odpowiedź serwera nie jest poprawnym dokumentem XML.'))
    sections = fromXml(doc, kind)
  } else if (kind === 'oapif' || kind === 'oapim') {
    const base = landingOf(url)
    source = withParams(base, { f: 'json' })
    const landing = await json(source).catch(() => null)
    const api = openApiUrl(landing)
    // Każdy z tych dokumentów bywa niedostępny: opis pokazuje to, co udało się odczytać.
    const rest = await Promise.all([
      json(withParams(`${base}/conformance`, { f: 'json' })).catch(() => null),
      api ? json(new URL(api, base).toString()).catch(() => null) : null,
      json(withParams(`${base}/collections`, { f: 'json' })).catch(() => null),
    ])
    if (!landing && rest.every((r) => !r)) throw new ProbeError(T('Nie udało się pobrać opisu usługi.'))
    sections = fromOgcApi(landing, ...rest)
  } else {
    source = kind === 'atom' ? url : ''
    sections = [
      {
        title: T('Opis i dostawca'),
        rows: [
          { label: T('Rodzaj'), value: kind === 'mvt' ? T('kafle wektorowe') : kind === 'xyz' ? T('kafle obrazowe') : T('kanał plików ATOM') },
          ...(more.layers ? [{ label: T('Warstwy'), value: String(more.layers) }] : []),
          ...(more.maxZoom ? [{ label: T('Najwyższy poziom powiększenia'), value: String(more.maxZoom) }] : []),
          { label: T('Adres'), value: url },
        ],
      },
    ]
  }
  // Przeglądarka już odczytała odpowiedź; w programie na komputer mówi o tym nagłówek serwera.
  const open = corsOf(source || url)
  sections.push({
    title: T('Dostęp ze stron internetowych (CORS)'),
    rows: corsRows(open, nativeHttp ? { allow: allowOf(source || url), options: await preflight(source || url) } : undefined),
  })
  return { sections, source }
}
