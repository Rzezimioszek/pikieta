// Co usługa potrafi: odczyt GetCapabilities (WMS, WMTS, WFS, WCS, CSW) i dokumentów OGC API. Przeniesione z wtyczki
// autora Power OGC (`service_info.py`, GPL-3.0); testy porównują wynik z tą wtyczką na odpowiedziach prawdziwych serwerów.
import { T } from './i18n'

/** `yes` działa, `no` nie, `warn` działa z zastrzeżeniem, `unknown` usługa tego nie podaje. */
export type State = 'yes' | 'no' | 'warn' | 'unknown'
export interface Row {
  label: string
  value: string
  state?: State
}
export interface Section {
  title: string
  rows: Row[]
}
export type XmlKind = 'wms' | 'wmts' | 'wfs' | 'wcs' | 'csw'

export const STATE_LABEL: Record<State, string> = { yes: T('działa'), no: T('nie działa'), warn: T('uwaga'), unknown: T('nie podano') }

/** Wiersz bez wartości i bez stanu niczego nie mówi, więc się nie pojawia. */
class Part implements Section {
  rows: Row[] = []
  readonly title: string
  constructor(title: string) {
    this.title = title
  }
  add(label: string, value: string | number | null | undefined = '', state?: State) {
    const v = String(value ?? '').split(/\s+/).filter(Boolean).join(' ')
    if (v || state) this.rows.push({ label, value: v, state })
  }
}

const flag = (v: boolean | null): State => (v === null ? 'unknown' : v ? 'yes' : 'no')
const join = (list: Iterable<string>) => [...new Set([...list].filter(Boolean))].join(', ')
const kids = (el: Element | undefined, name: string) => (el ? [...el.children].filter((c) => c.localName === name) : [])
const kid = (el: Element | undefined, ...path: string[]) => path.reduce<Element | undefined>((e, n) => kids(e, n)[0], el)
const own = (el: Element | undefined) => el?.textContent?.trim() ?? ''
const text = (el: Element | undefined, name: string) => own(kid(el, name))
const texts = (el: Element | undefined, name: string) => kids(el, name).map(own).filter(Boolean)
/** Element i wszystkie elementy pod nim o tej nazwie. */
const deep = (el: Element | undefined, name: string) => (el ? [...(el.localName === name ? [el] : []), ...el.getElementsByTagNameNS('*', name)] : [])
const href = (el: Element | undefined) => [...(el?.attributes ?? [])].find((a) => a.localName === 'href')?.value.trim() ?? ''
const int = (v: unknown) => (/^\s*[+-]?\d+\s*$/.test(String(v ?? '')) ? Number(v) : null)
const num = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ' ')

/** `urn:ogc:def:crs:EPSG::2180` i `http://www.opengis.net/def/crs/EPSG/0/2180` → `EPSG:2180`. */
export function crsName(raw: string): string {
  const c = raw.trim()
  if (/CRS:?84$/i.test(c)) return 'OGC:CRS84'
  const m = /EPSG[:/]+(?:[\d.]*[:/]+)?(\d+)\s*$/i.exec(c)
  return m ? `EPSG:${m[1]}` : c
}

type Domain = { value: string; values: string[] }
interface Operation {
  methods: string[]
  encodings: string[]
  params: Map<string, Domain>
}

/** Operacje, parametry i ograniczenia: `OperationsMetadata` albo `Capability/Request` w WMS i starszych wersjach. */
class Ows {
  readonly ops = new Map<string, Operation>()
  readonly params = new Map<string, Domain>()
  readonly limits = new Map<string, Domain>()

  constructor(root: Element) {
    const om = kid(root, 'OperationsMetadata')
    for (const op of kids(om, 'Operation')) {
      const o = this.op(op.getAttribute('name') ?? '')
      for (const m of ['Get', 'Post'])
        for (const el of deep(op, m)) {
          o.methods.push(m.toUpperCase())
          for (const c of kids(el, 'Constraint')) if (/^getencoding$/i.test(c.getAttribute('name') ?? '')) o.encodings.push(...Ows.domain(c).values)
        }
      for (const p of kids(op, 'Parameter')) o.params.set(p.getAttribute('name') ?? '', Ows.domain(p))
      for (const c of kids(op, 'Constraint')) this.limit(c)
    }
    for (const p of kids(om, 'Parameter')) this.params.set(p.getAttribute('name') ?? '', Ows.domain(p))
    for (const c of kids(om, 'Constraint')) this.limit(c)
    for (const op of kid(root, 'Capability', 'Request')?.children ?? []) {
      const o = this.op(op.localName)
      for (const m of ['Get', 'Post']) if (deep(op, m).length) o.methods.push(m.toUpperCase())
      const formats = [...texts(op, 'Format'), ...kids(op, 'ResultFormat').flatMap((r) => [...r.children].map((x) => x.localName))]
      if (formats.length) o.params.set('format', { value: '', values: formats })
    }
    for (const conf of deep(root, 'Conformance')) for (const c of kids(conf, 'Constraint')) this.limit(c)
  }

  private op(name: string): Operation {
    let o = this.ops.get(name)
    if (!o) this.ops.set(name, (o = { methods: [], encodings: [], params: new Map() }))
    return o
  }
  private limit(el: Element) {
    const k = (el.getAttribute('name') ?? '').toLowerCase()
    if (!this.limits.has(k)) this.limits.set(k, Ows.domain(el))
  }
  /** Wartość domyślna i dozwolone. */
  private static domain(el: Element): Domain {
    const out: Domain = { value: '', values: [] }
    for (const e of [el, ...el.getElementsByTagName('*')]) {
      if (e.localName === 'DefaultValue') out.value = own(e)
      else if (e.localName === 'Value' && own(e)) out.values.push(own(e))
      else if (e.localName === 'Range') out.values.push(`${text(e, 'MinimumValue')}…${text(e, 'MaximumValue')}`)
    }
    return out
  }

  /** `null`, gdy usługa tego nie podaje. */
  flag(name: string): boolean | null {
    const d = this.limits.get(name.toLowerCase())
    const v = (d?.value || d?.values[0] || '').toUpperCase()
    return v === 'TRUE' ? true : v === 'FALSE' ? false : null
  }
  number(...names: string[]): number | null {
    for (const n of names) {
      const d = this.limits.get(n.toLowerCase())
      const v = d && int(d.value || d.values[0])
      if (v) return v
    }
    return null
  }
  param(op: string, ...names: string[]): string[] {
    for (const pool of [this.ops.get(op)?.params, this.params])
      for (const [k, d] of pool ?? []) if (names.includes(k.toLowerCase())) return d.values.length ? d.values : d.value ? [d.value] : []
    return []
  }
  section(): Section {
    const out = new Part(T('Operacje i parametry zapytań'))
    const show = (d: Domain) => join(d.values.length ? d.values : [d.value])
    for (const [name, o] of this.ops) {
      const how = [...o.methods, ...o.encodings]
      const params = [...o.params].map(([k, d]) => (show(d) ? `${k}: ${show(d)}` : k))
      out.add(name, [...(how.length ? [[...new Set(how)].join(' / ')] : []), ...params].join(' · ') || '–')
    }
    if (this.params.size) out.add(T('Wszystkie operacje'), [...this.params].map(([k, d]) => `${k} = ${show(d)}`).join(' · '))
    return out
  }
}

/** Tytuł, dostawca, kontakt i warunki. */
function general(root: Element, version: string): Section {
  const out = new Part(T('Opis i dostawca'))
  const ident = kid(root, 'ServiceIdentification')
  const svc = ident ?? kid(root, 'Service')
  const provider = kid(root, 'ServiceProvider')
  const contact = kid(svc, 'ContactInformation')
  out.add(T('Wersja'), version)
  out.add(T('Obsługiwane wersje'), join(texts(ident, 'ServiceTypeVersion').flatMap((v) => v.split(/[,\s]+/))))
  out.add(T('Opis'), text(svc, 'Abstract') || text(svc, 'description'))
  const words = ['Keywords', 'KeywordList', 'keywords'].flatMap((n) => kids(svc, n)).flatMap((b) => (b.children.length ? [...b.children].map(own) : own(b).split(',')))
  out.add(T('Słowa kluczowe'), join(words.map((w) => w.trim())))
  const list = (el: Element, tag: string) => join(deep(el, tag).map(own))
  if (provider) {
    out.add(T('Dostawca'), text(provider, 'ProviderName'))
    out.add(T('Strona internetowa'), href(kid(provider, 'ProviderSite')))
    out.add(T('Kontakt'), list(provider, 'IndividualName'))
    out.add(T('E-mail'), list(provider, 'ElectronicMailAddress'))
    out.add(T('Telefon'), list(provider, 'Voice'))
  } else if (contact) {
    out.add(T('Dostawca'), list(contact, 'ContactOrganization'))
    out.add(T('Kontakt'), list(contact, 'ContactPerson'))
    out.add(T('E-mail'), list(contact, 'ContactElectronicMailAddress'))
    out.add(T('Telefon'), list(contact, 'ContactVoiceTelephone'))
  }
  out.add(T('Opłaty'), join([text(svc, 'Fees'), text(svc, 'fees')]))
  out.add(T('Ograniczenia dostępu'), join([text(svc, 'AccessConstraints'), text(svc, 'accessConstraints')]))
  out.add(T('Numer zmiany opisu'), root.getAttribute('updateSequence') ?? '')
  return out
}

function inspire(root: Element): Section {
  const out = new Part('INSPIRE')
  const ext = [...deep(root, 'ExtendedCapabilities'), ...deep(root, 'ExtendedCapabilities_Type')].find((e) => /inspire/i.test(e.namespaceURI ?? ''))
  if (!ext) return out
  const list = (tag: string) => join(deep(ext, tag).map(own))
  out.add(T('Rodzaj usługi'), list('SpatialDataServiceType'))
  out.add(T('Języki'), list('Language'))
  out.add(T('Metadane usługi'), join([...deep(ext, 'MetadataUrl'), ...deep(ext, 'MetadataURL')].map((e) => text(e, 'URL'))))
  out.add(T('Zgodność'), list('Degree'))
  return out
}

/** Układy wspólne dla największej liczby warstw są pierwsze. */
function systems(layers: string[][], out: Part) {
  const n = new Map<string, number>()
  for (const l of layers) for (const c of new Set(l.map(crsName).filter(Boolean))) n.set(c, (n.get(c) ?? 0) + 1)
  if (n.size) out.add(T('Układy współrzędnych ({0})', n.size), [...n].sort((a, b) => b[1] - a[1]).map(([c]) => c).join(', '))
}

const OPERATORS: Record<string, string> = {
  equalto: '=', notequalto: '≠', lessthan: '<', greaterthan: '>', lessthanequalto: '≤', lessthanorequalto: '≤',
  greaterthanequalto: '≥', greaterthanorequalto: '≥', nullcheck: 'Null', simple_comparisons: '=, ≠, <, >, ≤, ≥',
}

function filters(root: Element, out: Part) {
  const caps = deep(root, 'Filter_Capabilities')[0]
  if (!caps) return
  const [comp, spatial, temporal, funcs]: string[][] = [[], [], [], []]
  for (const e of caps.getElementsByTagName('*')) {
    const name = e.getAttribute('name') ?? ''
    if (e.localName === 'ComparisonOperator') comp.push(name || own(e))
    else if (e.localName === 'SpatialOperator') spatial.push(name)
    else if (e.localName === 'TemporalOperator') temporal.push(name)
    else if (['Function', 'FunctionName', 'Function_Name'].includes(e.localName)) funcs.push(name || own(e))
    // WFS 1.0: nazwy operatorów są nazwami elementów.
    else if (e.localName === 'Spatial_Operators') spatial.push(...[...e.children].map((x) => x.localName))
    else if (e.localName === 'Comparison_Operators') comp.push(...[...e.children].map((x) => x.localName))
  }
  const plain = comp.map((c) => c.replace(/^PropertyIs/, ''))
  out.add(T('Filtry po atrybutach'), join(plain.map((c) => OPERATORS[c.toLowerCase()] ?? c)), flag(comp.length > 0))
  out.add(T('Filtry po położeniu'), join(spatial), flag(spatial.length > 0))
  out.add(T('Filtry po czasie'), join(temporal), flag(temporal.length > 0))
  if (funcs.length) out.add(T('Funkcje w filtrach'), join(funcs), 'yes')
}

function wfs(root: Element, ows: Ows): Section[] {
  const [f, lim] = [new Part(T('Możliwości')), new Part(T('Limity i formaty'))]
  const version = root.getAttribute('version') ?? ''
  const v2 = version.startsWith('2')
  const paging = ows.flag('ImplementsResultPaging')
  const page = ows.number('CountDefault', 'DefaultMaxFeatures')
  if (paging) f.add(T('Stronicowanie'), page ? T('domyślna strona: {0} obiektów', num(page)) : '', 'yes')
  else if (paging === false || !v2)
    f.add(T('Stronicowanie'), page ? T('serwer zwraca najwyżej {0} obiektów na zapytanie, duże warstwy mogą być niepełne', num(page)) : v2 ? '' : T('WFS {0} nie zna stronicowania', version), page ? 'warn' : 'no')
  else f.add(T('Stronicowanie'), '', 'unknown')
  filters(root, f)
  const sorting = ows.flag('ImplementsSorting')
  if (v2 || sorting !== null) f.add(T('Sortowanie'), '', flag(sorting))
  if (v2) {
    const joins = [
      [T('po atrybutach'), 'ImplementsStandardJoins'],
      [T('po położeniu'), 'ImplementsSpatialJoins'],
      [T('po czasie'), 'ImplementsTemporalJoins'],
    ].filter(([, n]) => ows.flag(n))
    f.add(T('Złączenia warstw'), join(joins.map(([l]) => l)), flag(joins.length > 0))
    f.add(T('Zapytania zapisane na serwerze'), '', flag(ows.ops.has('ListStoredQueries')))
  }
  f.add(T('Edycja (WFS-T)'), '', flag(ows.flag('ImplementsTransactionalWFS') ?? ows.ops.has('Transaction')))
  f.add(T('Blokowanie obiektów'), '', flag(!!ows.flag('ImplementsLockingWFS') || ows.ops.has('LockFeature')))
  if (v2) f.add(T('Wersje obiektów'), '', flag(!!(ows.flag('ImplementsFeatureVersioning') || ows.flag('ImplementsVersionNav'))))
  const types = kids(kid(root, 'FeatureTypeList'), 'FeatureType').filter((t) => text(t, 'Name'))
  lim.add(T('Warstwy'), types.length)
  lim.add(T('Limit obiektów na zapytanie'), page ? num(page) : '')
  lim.add(T('Wersje protokołu'), join(ows.param('GetCapabilities', 'acceptversions')))
  const formats = ows.param('GetFeature', 'outputformat', 'format')
  lim.add(T('Formaty wyniku'), join(formats.length ? formats : types.flatMap((t) => texts(kid(t, 'OutputFormats'), 'Format'))))
  systems(types.map((t) => [...t.children].filter((c) => ['DefaultCRS', 'DefaultSRS', 'SRS', 'OtherCRS', 'OtherSRS'].includes(c.localName)).map(own)), lim)
  return [f, lim]
}

function wms(root: Element, ows: Ows): Section[] {
  const [f, lim] = [new Part(T('Możliwości')), new Part(T('Limity i formaty'))]
  const layers = deep(root, 'Layer').filter((l) => text(l, 'Name'))
  const some = (n: number) => T('{0} z {1} warstw', n, layers.length)
  const asked = layers.filter((l) => /^(1|true)$/i.test(l.getAttribute('queryable') ?? '')).length
  const info = ows.ops.has('GetFeatureInfo')
  f.add(T('Informacja o obiekcie (GetFeatureInfo)'), info ? some(asked) : '', info ? (asked ? 'yes' : 'warn') : 'no')
  const legends = layers.filter((l) => kids(l, 'Style').some((s) => deep(s, 'LegendURL').length)).length
  f.add(T('Legenda'), legends ? some(legends) : '', flag(legends > 0 || ows.ops.has('GetLegendGraphic')))
  const formats = texts(kid(root, 'Capability', 'Request', 'GetMap'), 'Format')
  const clear = formats.filter((x) => /png|gif/i.test(x))
  f.add(T('Przezroczyste tło'), join(clear), flag(clear.length > 0))
  const dims = new Map<string, string>()
  for (const e of [...deep(root, 'Dimension'), ...deep(root, 'Extent')]) {
    const k = (e.getAttribute('name') ?? '').toLowerCase()
    if (!dims.get(k)) dims.set(k, own(e))
  }
  f.add(T('Wymiar czasu'), '', flag(dims.has('time')))
  const other = [...dims.keys()].filter((d) => d && d !== 'time')
  if (other.length) f.add(T('Inne wymiary'), join(other), 'yes')
  f.add(T('Własne style (SLD)'), '', flag(/^(1|true)$/i.test(deep(root, 'UserDefinedSymbolization')[0]?.getAttribute('SupportSLD') ?? '')))
  f.add(T('Gotowe kafle (WMS-C)'), '', flag(deep(root, 'TileSet').length > 0))
  const scaled = layers.filter((l) => ['MinScaleDenominator', 'MaxScaleDenominator', 'ScaleHint'].some((t) => kid(l, t))).length
  if (scaled) f.add(T('Zakres skal'), T('{0} z {1} warstw: poza zakresem są niewidoczne', scaled, layers.length), 'warn')

  const svc = kid(root, 'Service')
  const [w, h] = [int(text(svc, 'MaxWidth')), int(text(svc, 'MaxHeight'))]
  lim.add(T('Warstwy'), layers.length)
  lim.add(T('Największy obraz'), w || h ? `${w || '–'} × ${h || '–'} px` : '')
  lim.add(T('Warstwy w jednym zapytaniu'), text(svc, 'LayerLimit'))
  lim.add(T('Formaty obrazu'), join(formats))
  lim.add(T('Formaty informacji o obiekcie'), join(ows.param('GetFeatureInfo', 'format')))
  lim.add(T('Zakres dat'), dims.get('time'))
  const crs: string[][] = []
  const walk = (l: Element, above: string[]) => {
    const all = [...above, ...[...l.children].filter((c) => c.localName === 'CRS' || c.localName === 'SRS').flatMap((c) => own(c).split(/\s+/))]
    if (text(l, 'Name')) crs.push(all)
    for (const s of kids(l, 'Layer')) walk(s, all)
  }
  for (const l of kids(kid(root, 'Capability'), 'Layer')) walk(l, [])
  systems(crs, lim)
  return [f, lim]
}

function wmts(root: Element, ows: Ows): Section[] {
  const [f, lim, sets] = [new Part(T('Możliwości')), new Part(T('Limity i formaty')), new Part(T('Siatki kafli'))]
  const contents = kid(root, 'Contents')
  const layers = kids(contents, 'Layer')
  const enc = [...ows.ops.values()].flatMap((o) => o.encodings.map((e) => e.toUpperCase()))
  f.add(T('Zapytania z parametrami (GetTile)'), '', flag(enc.includes('KVP') || (ows.ops.has('GetTile') && !enc.length)))
  f.add(T('Adresy REST'), '', flag(enc.some((e) => e.startsWith('REST')) || layers.some((l) => kid(l, 'ResourceURL'))))
  f.add(T('Informacja o obiekcie (GetFeatureInfo)'), '', flag(ows.ops.has('GetFeatureInfo') || layers.some((l) => kid(l, 'InfoFormat'))))
  const legends = layers.filter((l) => kids(l, 'Style').some((s) => deep(s, 'LegendURL').length)).length
  f.add(T('Legenda'), legends ? T('{0} z {1} warstw', legends, layers.length) : '', flag(legends > 0))
  const dims = join(layers.flatMap((l) => kids(l, 'Dimension').map((d) => text(d, 'Identifier'))))
  f.add(T('Wymiary (np. czas)'), dims, flag(!!dims))
  const byId = new Map<string, string>()
  for (const t of kids(contents, 'TileMatrixSet')) {
    const crs = crsName(text(t, 'SupportedCRS'))
    byId.set(text(t, 'Identifier'), crs)
    const levels = kids(t, 'TileMatrix')
    const sizes = join(levels.map((m) => `${text(m, 'TileWidth')}×${text(m, 'TileHeight')}`))
    const scales = levels.map((m) => parseFloat(text(m, 'ScaleDenominator'))).filter(Number.isFinite)
    const one = (v: number) => `1:${String(Math.round(v)).replace(/\B(?=(\d{3})+$)/g, ' ')}`
    sets.add(text(t, 'Identifier'), [crs, T('{0} poziomów', levels.length), sizes && `${sizes} px`, scales.length ? `${one(Math.max(...scales))} – ${one(Math.min(...scales))}` : ''].filter(Boolean).join(' · '))
  }
  f.add(T('Siatka map internetowych (EPSG:3857)'), '', flag([...byId.values()].some((c) => c === 'EPSG:3857' || c === 'EPSG:900913')))
  lim.add(T('Warstwy'), layers.length)
  lim.add(T('Formaty obrazu'), join(layers.flatMap((l) => texts(l, 'Format'))))
  lim.add(T('Formaty informacji o obiekcie'), join(layers.flatMap((l) => texts(l, 'InfoFormat'))))
  systems(layers.map((l) => kids(l, 'TileMatrixSetLink').map((k) => byId.get(text(k, 'TileMatrixSet')) ?? '')), lim)
  return [f, lim, sets]
}

function wcs(root: Element, ows: Ows): Section[] {
  const [f, lim] = [new Part(T('Możliwości')), new Part(T('Limity i formaty'))]
  const formats = texts(kid(root, 'ServiceMetadata'), 'formatSupported')
  const profiles = texts(kid(root, 'ServiceIdentification'), 'Profile').map((p) => p.toLowerCase())
  if (profiles.length) {
    const has = (part: string) => profiles.some((p) => p.includes(part))
    f.add(T('Pobranie wycinka'), '', flag(has('wcs/2.0/conf/core') || has('wcs_2.0')))
    f.add(T('Przeliczenie do innego układu'), '', flag(has('service-extension_crs')))
    f.add(T('Zmiana rozdzielczości'), '', flag(has('service-extension_scaling')))
    f.add(T('Wybór kanałów'), '', flag(has('range-subsetting')))
    f.add(T('Interpolacja'), '', flag(has('service-extension_interpolation')))
    f.add('GeoTIFF', '', flag(has('geotiff-coverage') || formats.some((x) => /tif/i.test(x))))
    f.add(T('Obliczenia na serwerze (WCPS)'), '', flag(has('processcoverages')))
    f.add(T('Edycja (WCS-T)'), '', flag(has('transaction')))
  } else {
    f.add(T('Pobranie wycinka'), '', flag(ows.ops.has('GetCoverage')))
    f.add('DescribeCoverage', '', flag(ows.ops.has('DescribeCoverage')))
  }
  const list = [...deep(kid(root, 'Contents'), 'CoverageSummary').filter((c) => text(c, 'CoverageId') || text(c, 'Identifier')), ...kids(kid(root, 'ContentMetadata'), 'CoverageOfferingBrief').filter((c) => text(c, 'name'))]
  lim.add(T('Pokrycia'), list.length)
  lim.add(T('Formaty wyniku'), join(formats.length ? formats : list.flatMap((c) => texts(c, 'SupportedFormat'))))
  const crs = [...new Set(deep(root, 'crsSupported').map((e) => crsName(own(e))).filter(Boolean))]
  if (crs.length) lim.add(T('Układy współrzędnych ({0})', crs.length), crs.join(', '))
  else systems(list.map((c) => texts(c, 'SupportedCRS')), lim)
  lim.add(T('Interpolacja'), join([...deep(root, 'InterpolationSupported'), ...deep(root, 'interpolationMethod')].map((e) => own(e).split('/').pop() ?? '')))
  return [f, lim]
}

function csw(root: Element, ows: Ows): Section[] {
  const [f, lim] = [new Part(T('Możliwości')), new Part(T('Limity i formaty'))]
  const schemas = ows.param('GetRecords', 'outputschema')
  f.add(T('Rekordy ISO 19139'), '', flag(schemas.length ? schemas.some((s) => s.includes('gmd')) : null))
  const langs = ows.param('GetRecords', 'constraintlanguage')
  f.add(T('Zapytania CQL'), '', flag(langs.length ? langs.some((x) => /cql/i.test(x)) : null))
  filters(root, f)
  f.add(T('Rekord po identyfikatorze'), '', flag(ows.ops.has('GetRecordById')))
  f.add(T('Pobieranie z innych katalogów'), '', flag(ows.ops.has('Harvest')))
  f.add(T('Edycja (CSW-T)'), '', flag(ows.ops.has('Transaction')))
  lim.add(T('Formaty wyniku'), join(ows.param('GetRecords', 'outputformat')))
  lim.add(T('Schematy rekordów'), join(schemas))
  lim.add(T('Rodzaje rekordów'), join(ows.param('GetRecords', 'typenames')))
  const fields = [...ows.limits].filter(([k]) => k.includes('queryables')).flatMap(([, d]) => d.values)
  lim.add(T('Pola wyszukiwania ({0})', fields.length), join(fields))
  return [f, lim]
}

/** Opis z dokumentu GetCapabilities. */
export function fromXml(doc: Document, kind: XmlKind): Section[] {
  const root = doc.documentElement
  const ows = new Ows(root)
  const main = { wms, wmts, wfs, wcs, csw }[kind](root, ows)
  return [...main, ows.section(), general(root, root.getAttribute('version') ?? ''), inspire(root)].filter((s) => s.rows.length)
}

// --- OGC API ---

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** Klasy zgodności rozpoznawane po adresie. */
const CLASSES: [string, RegExp][] = [
  [T('Obiekty (dane wektorowe)'), /ogcapi-features-1\/.*conf\/core/i],
  [T('Układy inne niż WGS 84'), /ogcapi-features-2\/.*conf\/crs/i],
  [T('Filtry po atrybutach (queryables)'), /ogcapi-features-3\/.*conf\/queryables/i],
  [T('Filtry CQL2'), /(cql2.*conf\/|ogcapi-features-3\/.*conf\/(features-)?filter)/i],
  [T('Edycja (dodawanie, zmiana, usuwanie)'), /ogcapi-features-4\/.*conf\//i],
  [T('Sortowanie'), /conf\/.*sort/i],
  ['GeoJSON', /ogcapi-features-1\/.*conf\/geojson/i],
  ['GML', /ogcapi-features-1\/.*conf\/gmlsf/i],
  [T('Kafle'), /ogcapi-tiles-1\/.*conf\/(core|tileset)/i],
  [T('Kafle wektorowe (MVT)'), /ogcapi-tiles-1\/.*conf\/mvt/i],
  [T('Mapy (obrazy)'), /ogcapi-maps-1\/.*conf\/core/i],
  [T('Pokrycia (dane rastrowe)'), /ogcapi-coverages-1\/.*conf\/(core|geodata-coverage)/i],
  [T('Style'), /ogcapi-styles-1\/.*conf\/core/i],
  [T('Rekordy (katalog)'), /ogcapi-records-1\/.*conf\//i],
  [T('EDR (dane środowiskowe)'), /ogcapi-edr-1\/.*conf\/core/i],
  [T('Procesy'), /ogcapi-processes-1\/.*conf\/core/i],
]

/** Adres dokumentu OpenAPI (JSON) ze strony startowej; pusty, gdy go nie ma. */
export function openApiUrl(landing: unknown): string {
  const links = arr(obj(landing).links).map(obj).filter((l) => l.rel === 'service-desc' && l.href)
  return String((links.find((l) => String(l.type ?? '').includes('json')) ?? links[0])?.href ?? '')
}

/** Opis ze strony startowej, `/conformance`, OpenAPI i `/collections`; każdego z nich może brakować. */
export function fromOgcApi(landing: unknown, conformance: unknown, openapi: unknown, collections: unknown): Section[] {
  const [land, api] = [obj(landing), obj(openapi)]
  const [f, lim, about, std] = [new Part(T('Możliwości')), new Part(T('Limity i formaty')), new Part(T('Opis i dostawca')), new Part(T('Klasy zgodności'))]
  const listed = arr(obj(conformance).conformsTo)
  const classes = (listed.length ? listed : arr(land.conformsTo)).filter((c): c is string => typeof c === 'string')

  // Odwołania wewnątrz dokumentu; po zewnętrznym zostaje sama nazwa parametru.
  const resolve = (v: unknown): Json => {
    const n = obj(v)
    if (typeof n.$ref !== 'string') return n
    if (n.$ref.startsWith('#/')) {
      const to = n.$ref.slice(2).split('/').reduce<unknown>((o, k) => obj(o)[k], api)
      if (to && typeof to === 'object') return obj(to)
    }
    return { name: n.$ref.split('/').pop() }
  }
  const [seen, defaults, most] = [new Map<string, number>(), new Set<number>(), new Set<number>()]
  let paths = 0
  for (const [path, item] of Object.entries(obj(api.paths))) {
    if (!path.replace(/\/+$/, '').endsWith('/items')) continue
    paths++
    for (const raw of arr(obj(obj(item).get).parameters)) {
      const p = resolve(raw)
      const name = String(p.name ?? '').replace(/\.(ya?ml|json)$/, '')
      if (!name || (p.in ?? 'query') !== 'query') continue
      seen.set(name, (seen.get(name) ?? 0) + 1)
      if (name !== 'limit') continue
      const s = resolve(p.schema)
      const [d, m] = [int(s.default), int(s.maximum)]
      if (d) defaults.add(d)
      if (m) most.add(m)
    }
  }
  const span = (v: Set<number>) => {
    const s = [...v].sort((a, b) => a - b)
    return !s.length ? '' : s[0] === s[s.length - 1] ? String(s[0]) : `${s[0]}–${s[s.length - 1]}`
  }
  if (seen.has('limit') || classes.some((c) => CLASSES[0][1].test(c)))
    f.add(T('Stronicowanie'), [span(defaults) && T('domyślna strona: {0} obiektów', span(defaults)), span(most) && T('najwięcej: {0}', span(most))].filter(Boolean).join(', '), 'yes')
  if (classes.length) for (const [label, rx] of CLASSES) f.add(label, '', flag(classes.some((c) => rx.test(c))))
  else f.add(T('Klasy zgodności'), '', 'unknown')
  const cols = arr(obj(collections).collections).map(obj).filter((c) => c.id)
  lim.add(T('Kolekcje'), cols.length || '')
  // Parametr jednej kolekcji to jej atrybut: zostają wspólne dla większości.
  lim.add(T('Parametry zapytań'), join([...seen].filter(([, k]) => k * 2 >= paths).map(([n]) => n)))
  systems(cols.map((c) => arr(c.crs).filter((x): x is string => typeof x === 'string')), lim)

  const info = obj(api.info)
  const [contact, license] = [obj(info.contact), obj(info.license)]
  const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? v : '')
  about.add(T('Wersja'), str(info.version))
  about.add(T('Opis'), str(land.description) || str(info.description))
  const words = arr(info['x-keywords'])
  about.add(T('Słowa kluczowe'), join((words.length ? words : arr(land.keywords)).map(String)))
  about.add(T('Dostawca'), str(contact.name))
  about.add(T('E-mail'), str(contact.email))
  about.add(T('Strona internetowa'), str(contact.url))
  about.add(T('Licencja'), str(license.name))
  about.add(T('Warunki korzystania'), str(info.termsOfService))
  const groups = new Map<string, string[]>()
  for (const c of classes) {
    const m = /\/spec\/([^/]+)\/([^/]+)\/(?:conf|req)\/(.+)$/.exec(c)
    const key = m ? `${m[1]} ${m[2]}` : T('Inne')
    groups.set(key, [...(groups.get(key) ?? []), m ? m[3] : c])
  }
  for (const [k, v] of groups) std.add(k, v.join(', '))
  return [f, lim, about, std].filter((s) => s.rows.length)
}

/** Opis jako tekst do skopiowania. */
export function asText(title: string, url: string, sections: Section[]): string {
  const row = (r: Row) => `${r.label}: ${[r.state && STATE_LABEL[r.state], r.value].filter(Boolean).join(', ')}`
  return [title, url, ...sections.map((s) => `\n${s.title}\n${s.rows.map((r) => `- ${row(r)}`).join('\n')}`)].join('\n')
}
