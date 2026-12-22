// Źródła poza usługami z warstwami (jak w Power OGC): kanały ATOM (usługi pobierania INSPIRE)
// i katalogi CSW (wyszukiwanie metadanych i usług).
import { T } from './i18n'
import { request } from './net.svelte'

const kids = (el: Element | null | undefined, name: string) => (el ? [...el.children].filter((c) => c.localName === name) : [])
const kid = (el: Element | null | undefined, name: string) => kids(el, name)[0]
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
/** Pierwszy element o nazwie lokalnej w poddrzewie. */
const first = (el: Element | Document | null | undefined, name: string): Element | undefined =>
  el ? ([...el.getElementsByTagNameNS('*', name)][0] ?? undefined) : undefined

function xml(t: string): Document {
  const doc = new DOMParser().parseFromString(t, 'text/xml')
  if (doc.querySelector('parsererror')) throw new Error(T('Odpowiedź nie jest poprawnym dokumentem XML.'))
  return doc
}

// --- ATOM ---

export interface AtomLink {
  href: string
  type: string
  title: string
  /** Rozmiar w bajtach, jeśli kanał go podaje. */
  length: number
}

export interface AtomEntry {
  title: string
  summary: string
  /** Kanał zbioru danych (kolejny poziom), jeśli wpis go wskazuje. */
  feed: string
  /** Pliki do pobrania. */
  files: AtomLink[]
  crs: string[]
  updated: string
}

export interface AtomFeed {
  url: string
  title: string
  subtitle: string
  entries: AtomEntry[]
}

const isFeedLink = (l: AtomLink) => /atom\+xml/i.test(l.type) || (!l.type && /(\.atom|atom\.xml)$/i.test(l.href))

/** Czy tekst wygląda na kanał ATOM. */
export const looksLikeAtom = (t: string) => /<feed[\s>]/.test(t.slice(0, 3000)) && /w3\.org\/2005\/Atom/.test(t.slice(0, 3000))

export function parseAtom(t: string, url: string): AtomFeed {
  const doc = xml(t)
  const root = doc.documentElement
  if (root.localName !== 'feed') throw new Error(T('To nie jest kanał ATOM (element główny <{0}>).', root.localName))
  const entries = kids(root, 'entry').map((e): AtomEntry => {
    const links = kids(e, 'link')
      .map((l) => {
        const href = l.getAttribute('href')?.trim() ?? ''
        if (!href) return null
        let abs = href
        try {
          abs = new URL(href, url).toString()
        } catch {
          /* zostaje jak jest */
        }
        return {
          href: abs,
          rel: l.getAttribute('rel') ?? 'alternate',
          type: l.getAttribute('type') ?? '',
          title: l.getAttribute('title') ?? '',
          length: Number(l.getAttribute('length')) || 0,
        }
      })
      .filter((l): l is AtomLink & { rel: string } => !!l)
    const data = links.filter((l) => ['alternate', 'section', 'enclosure', ''].includes(l.rel))
    return {
      title: text(kid(e, 'title')) || text(kid(e, 'spatial_dataset_identifier_code')) || '?',
      summary: text(kid(e, 'summary')) || text(kid(e, 'content')),
      feed: data.find(isFeedLink)?.href ?? '',
      files: data.filter((l) => !isFeedLink(l)),
      crs: kids(e, 'category').map((c) => c.getAttribute('label') || c.getAttribute('term') || '').filter(Boolean),
      updated: text(kid(e, 'updated')),
    }
  })
  return { url, title: text(kid(root, 'title')), subtitle: text(kid(root, 'subtitle')), entries }
}

export async function fetchAtom(url: string, signal?: AbortSignal): Promise<AtomFeed> {
  const res = await request(url, { kind: 'capabilities', service: 'ATOM', signal })
  if (!res.ok) throw new Error(T('Serwer odpowiedział błędem HTTP {0}.', res.status))
  return parseAtom(res.text, url)
}

/** Plik nadaje się do wczytania jako warstwa GML. */
export const isGmlFile = (l: AtomLink) =>
  /gml|application\/xml|text\/xml/i.test(l.type) || /\.(gml|xml)(\?|$)/i.test(l.href)

export function fileName(l: AtomLink): string {
  let name = ''
  try {
    name = decodeURIComponent(new URL(l.href).pathname.split('/').pop() ?? '')
  } catch {
    /* nic */
  }
  // Adres skryptu (np. `gml.php`) albo bez rozszerzenia: nazwa z tytułu odnośnika.
  if (!/\.\w{2,5}$/.test(name) || (isGmlFile(l) && !/\.(gml|xml)$/i.test(name))) {
    name = `${(l.title || name || 'dane').slice(0, 80)}${isGmlFile(l) ? '.gml' : ''}`
  }
  return name.replace(/[\\/:*?"<>|]+/g, '_')
}

export const sizeText = (n: number) =>
  !n ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} kB` : `${(n / 1048576).toFixed(1)} MB`

// --- CSW ---

export type LinkKind = 'WMS' | 'WMTS' | 'WFS' | 'WCS' | 'CSW' | 'ATOM' | 'OGC API' | 'XYZ' | 'WWW'

/** Rodzaj odnośnika z protokołu w metadanych albo z adresu (jak w Power OGC). */
export function classifyLink(url: string, protocol = ''): LinkKind {
  const p = protocol.toUpperCase()
  const u = url.toUpperCase()
  for (const k of ['WMTS', 'WMS', 'WFS', 'WCS', 'CSW'] as const) {
    if (p.includes(`OGC:${k}`) || u.includes(`SERVICE=${k}`) || new RegExp(`[/_.-]${k}([/?_.-]|$)`).test(u)) return k
  }
  if (p.includes('ATOM') || u.includes('ATOM')) return 'ATOM'
  if (p.replace(/\s/g, '').includes('OGCAPI') || u.includes('/COLLECTIONS')) return 'OGC API'
  if (u.includes('{Z}') && u.includes('{X}')) return 'XYZ'
  return 'WWW'
}

export interface CswLink {
  url: string
  kind: LinkKind
  name: string
}

export interface CswRecord {
  id: string
  title: string
  abstract: string
  /** `service`, `dataset`, `series`… */
  type: string
  organisation: string
  links: CswLink[]
}

export interface CswResult {
  url: string
  total: number
  next: number
  records: CswRecord[]
  /** Serwer nie filtruje po rodzaju rekordu: pokazano wszystkie. */
  unfiltered?: boolean
}

const GMD = 'http://www.isotc211.org/2005/gmd'

/** Tekst ISO 19139: pierwszy CharacterString/Anchor w elemencie. */
function cs(el: Element | undefined): string {
  if (!el) return ''
  for (const n of ['CharacterString', 'Anchor', 'URL']) {
    const c = first(el, n)
    if (c && text(c)) return text(c)
  }
  return text(el)
}

function linkKey(u: string): string {
  try {
    const x = base(u)
    return x.toString().replace(/\?$/, '').toLowerCase()
  } catch {
    return u.toLowerCase()
  }
}

function isoRecord(md: Element): CswRecord {
  const ident = first(md, 'MD_DataIdentification') ?? first(md, 'SV_ServiceIdentification')
  const citation = first(ident, 'CI_Citation')
  const links = new Map<string, CswLink>()
  const add = (url: string, protocol = '', name = '') => {
    const u = url.trim()
    if (!/^https?:\/\//i.test(u)) return
    // Ten sam adres usługi z parametrami GetCapabilities i bez nich to jeden odnośnik.
    const key = linkKey(u)
    const kind = classifyLink(u, protocol)
    const had = links.get(key)
    // Zostaje odnośnik z rozpoznanym rodzajem usługi, a nie „strona” pod tym samym adresem.
    if (had && (had.kind !== 'WWW' || kind === 'WWW')) return
    links.set(key, { url: u, kind, name })
  }
  for (const r of md.getElementsByTagNameNS('*', 'CI_OnlineResource')) {
    add(cs(first(r, 'linkage')), cs(first(r, 'protocol')), cs(first(r, 'name')))
  }
  // Rekord usługi: rodzaj z `serviceType` (view: WMS, download: WFS), gdy adres go nie zdradza.
  const serviceType = cs(first(md, 'serviceType')).toLowerCase()
  const hint = serviceType === 'view' ? 'OGC:WMS' : serviceType === 'download' ? 'OGC:WFS' : ''
  for (const c of md.getElementsByTagNameNS('*', 'connectPoint')) add(cs(c), hint)
  const scope = first(kid(md, 'hierarchyLevel'), 'MD_ScopeCode')
  return {
    id: cs(kid(md, 'fileIdentifier')),
    title: cs(first(citation, 'title')) || cs(first(md, 'title')),
    abstract: cs(first(ident, 'abstract')),
    type: scope?.getAttribute('codeListValue') ?? '',
    organisation: cs(first(first(ident, 'CI_ResponsibleParty') ?? first(md, 'CI_ResponsibleParty'), 'organisationName')),
    links: [...links.values()],
  }
}

function dcRecord(r: Element): CswRecord {
  const all = (n: string) => [...r.getElementsByTagNameNS('*', n)]
  const links = new Map<string, CswLink>()
  for (const e of [...all('URI'), ...all('references')]) {
    const u = text(e)
    if (/^https?:\/\//i.test(u) && !links.has(linkKey(u))) links.set(linkKey(u), { url: u, kind: classifyLink(u, e.getAttribute('protocol') ?? e.getAttribute('scheme') ?? ''), name: e.getAttribute('name') ?? '' })
  }
  return {
    id: text(all('identifier')[0]),
    title: text(all('title')[0]),
    abstract: text(all('abstract')[0] ?? all('description')[0]),
    type: text(all('type')[0]),
    organisation: text(all('publisher')[0] ?? all('creator')[0]),
    links: [...links.values()],
  }
}

export function parseCsw(t: string, url: string): CswResult {
  const doc = xml(t)
  const root = doc.documentElement
  if (/Exception/.test(root.localName)) {
    throw new Error([...root.getElementsByTagNameNS('*', 'ExceptionText')].map(text).join('; ') || T('Katalog zgłosił błąd.'))
  }
  if (root.localName !== 'GetRecordsResponse') throw new Error(T('Nieznana odpowiedź katalogu (<{0}>).', root.localName))
  const sr = first(doc, 'SearchResults')
  const md = [...doc.getElementsByTagNameNS('*', 'MD_Metadata')]
  const records = md.length
    ? md.map(isoRecord)
    : [...doc.getElementsByTagNameNS('*', 'Record'), ...doc.getElementsByTagNameNS('*', 'SummaryRecord'), ...doc.getElementsByTagNameNS('*', 'BriefRecord')].map(dcRecord)
  return {
    url,
    total: Number(sr?.getAttribute('numberOfRecordsMatched')) || records.length,
    next: Number(sr?.getAttribute('nextRecord')) || 0,
    records,
  }
}

/** Adres usługi bez parametrów OGC (SERVICE, REQUEST, VERSION). */
function base(url: string): URL {
  const u = new URL(url.trim())
  for (const k of [...u.searchParams.keys()]) {
    if (/^(service|request|version|acceptversions)$/i.test(k)) u.searchParams.delete(k)
  }
  return u
}

export function cswUrl(url: string, query: string, servicesOnly: boolean, start = 1, iso = true, max = 30): string {
  const lit = query.replace(/[<>&]/g, '').trim()
  const conds: string[] = []
  if (lit) {
    conds.push(
      `<PropertyIsLike wildCard="%" singleChar="_" escapeChar="\\"><PropertyName>AnyText</PropertyName><Literal>%${lit}%</Literal></PropertyIsLike>`,
    )
  }
  if (servicesOnly) conds.push('<PropertyIsEqualTo><PropertyName>Type</PropertyName><Literal>service</Literal></PropertyIsEqualTo>')
  const u = base(url)
  const p: [string, string][] = [
    ['SERVICE', 'CSW'],
    ['VERSION', '2.0.2'],
    ['REQUEST', 'GetRecords'],
    ['RESULTTYPE', 'results'],
    ['ELEMENTSETNAME', 'full'],
    ['MAXRECORDS', String(max)],
    ['STARTPOSITION', String(start)],
  ]
  if (iso) p.push(['TYPENAMES', 'gmd:MD_Metadata'], ['NAMESPACE', `xmlns(gmd=${GMD})`], ['OUTPUTSCHEMA', GMD])
  else p.push(['TYPENAMES', 'csw:Record'])
  if (conds.length) {
    const body = conds.length > 1 ? `<And>${conds.join('')}</And>` : conds[0]
    p.push(
      ['CONSTRAINTLANGUAGE', 'FILTER'],
      ['CONSTRAINT_LANGUAGE_VERSION', '1.1.0'],
      ['CONSTRAINT', `<Filter xmlns="http://www.opengis.net/ogc">${body}</Filter>`],
    )
  }
  for (const [k, v] of p) u.searchParams.set(k, v)
  return u.toString()
}

/**
 * Szuka w katalogu CSW: ISO 19139, potem Dublin Core, a na końcu bez filtra rodzaju (jak w Power OGC).
 * Kolejny wariant próbujemy także po pustym wyniku: katalog Geoportalu zwraca 0 rekordów dla
 * `gmd:MD_Metadata` i dla połączenia tekstu z rodzajem (And), choć każdy warunek osobno działa.
 */
export async function searchCsw(url: string, query: string, servicesOnly: boolean, start = 1, signal?: AbortSignal): Promise<CswResult> {
  const attempts: [boolean, boolean][] = [
    [true, servicesOnly],
    [false, servicesOnly],
  ]
  if (servicesOnly && query.trim()) attempts.push([false, false])
  let last = ''
  let empty: CswResult | null = null
  for (const [iso, svc] of attempts) {
    const res = await request(cswUrl(url, query, svc, start, iso), { kind: 'capabilities', service: 'CSW', signal })
    try {
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const r = parseCsw(res.text, url)
      const out = servicesOnly && !svc ? { ...r, unfiltered: true } : r
      if (r.records.length || r.total) return out
      empty ??= out
    } catch (e) {
      last = e instanceof Error ? e.message : String(e)
    }
  }
  if (empty) return empty
  throw new Error(T('Katalog nie odpowiedział na wyszukiwanie: {0}', last))
}

/** Czy tekst to opis usługi CSW (GetCapabilities). */
export const looksLikeCsw = (t: string) => /<(\w+:)?Capabilities[\s>]/.test(t.slice(0, 3000)) && /opengis\.net\/cat\/csw/.test(t.slice(0, 3000))

export async function probeCsw(url: string, signal?: AbortSignal): Promise<string> {
  const u = base(url)
  u.searchParams.set('SERVICE', 'CSW')
  u.searchParams.set('REQUEST', 'GetCapabilities')
  const res = await request(u.toString(), { kind: 'capabilities', service: 'CSW', signal })
  if (!res.ok || !looksLikeCsw(res.text)) throw new Error(T('To nie jest katalog CSW.'))
  return text(first(xml(res.text), 'Title')) || T('Katalog CSW')
}
