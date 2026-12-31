// Edycja obiektów usługi WFS (WFS-T). Obiekty z widoku trafiają do zwykłej warstwy projektu, w której działają
// wszystkie narzędzia edycji, a „Wyślij zmiany” porównuje ją z pobraną kopią i wysyła same różnice jednym
// zapytaniem Transaction. Przed wysłaniem program sprawdza, czy nikt nie zmienił tych samych obiektów.
import { limit } from './limits'
import type Feature from 'ol/Feature'
import GeoJSON from 'ol/format/GeoJSON'
import WFS from 'ol/format/WFS'
import { epsgOf } from './crs'
import { engine } from './gml-engine'
import { addLayer, mapView, originalFile, persistLayer, replaceSource, type GmlLayer } from './gml.svelte'
import { T } from './i18n'
import { refreshService } from './layers.svelte'
import { request } from './net.svelte'
import { withParams } from './ogc'
import { notify, project } from './project.svelte'
import { requestCrs, type Condition, type WmsService } from './services'
import { transformExtent } from 'ol/proj'
import { readResult, readType, transaction, typed, valueText, versionOf, type Changes, type GeoJson, type TypeInfo, type Version } from './wfst'

/** Skąd są obiekty warstwy: zapamiętane razem z nią. */
export interface WfsOrigin {
  service: string
  label: string
  url: string
  typeName: string
  version: Version
  srs: string
  north: boolean
  axis?: 'auto' | 'en' | 'ne'
  info: TypeInfo
  bbox: number[]
  where?: Condition[]
}
/** Najwięcej obiektów pobieranych do edycji. */
const MOST = limit(5000, 50_000)
/** Pole z identyfikatorem obiektu w usłudze. */
const ID = 'gml_id'

export const wfst = $state({ busy: '' })
/** Dane logowania tylko do zamknięcia programu. */
const logins = new Map<string, string>()
const host = (url: string) => new URL(url).host
export const hasLogin = (url: string) => logins.has(host(url))
export function setLogin(url: string, user: string, password: string) {
  if (!user) return void logins.delete(host(url))
  logins.set(host(url), `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${password}`)))}`)
}
const headers = (url: string): Record<string, string> => {
  const a = logins.get(host(url))
  return a ? { Authorization: a } : {}
}

async function get(url: string, label: string): Promise<string> {
  const r = await request(url, { kind: 'features', service: label, headers: headers(url) })
  if (r.status === 401 || r.status === 403) throw new Error(T('Serwer wymaga logowania albo odmówił dostępu (HTTP {0}).', r.status))
  if (!r.ok) throw new Error(T('Serwer odpowiedział błędem HTTP {0}.', r.status))
  return r.text
}

interface Original {
  id: string
  props: Record<string, string | number | boolean | null>
  geometry: GeoJson | null
}
const geo = new GeoJSON()
function original(f: Feature, info: TypeInfo, north: boolean): Original {
  const p = f.getProperties()
  const g = info.geometry ? (p[info.geometry.name] ?? f.getGeometry()) : null
  const geometry = g ? (geo.writeGeometryObject(g, { decimals: 9 }) as GeoJson) : null
  if (geometry && north) swap(geometry.coordinates)
  return { id: String(f.getId()), props: Object.fromEntries(info.fields.map((x) => [x.name, typed(p[x.name], x.kind)])), geometry }
}
function swap(c: unknown[]) {
  if (typeof c[0] === 'number') [c[0], c[1]] = [c[1], c[0]]
  else for (const x of c) swap(x as unknown[])
}
const toFile = (list: Original[], srs: string) =>
  new Blob([
    JSON.stringify({
      type: 'FeatureCollection',
      crs: { type: 'name', properties: { name: `urn:ogc:def:crs:EPSG::${epsgOf(srs)}` } },
      features: list.map((o) => ({ type: 'Feature', id: o.id, properties: { [ID]: o.id, ...o.props }, geometry: o.geometry })),
    }),
  ])

/** Obiekty z prostokąta (układ usługi). */
async function download(o: Omit<WfsOrigin, 'north'>): Promise<{ list: Original[]; north: boolean }> {
  const { wfsQuery } = await import('./vectorlayers')
  // GML, a nie GeoJSON: tylko z niego widać, w jakiej kolejności serwer podaje współrzędne.
  const s = { id: '', label: o.label, group: '', url: o.url, layers: o.typeName, cors: true, attribution: '', version: o.version, axis: o.axis, where: o.where } as WmsService
  const query = wfsQuery(s, o.srs, o.srs, headers(o.url))
  const list = new Map<string, Original>()
  let north = false
  let page = await query(o.bbox, 1000, new AbortController().signal)
  for (;;) {
    const before = list.size
    north ||= !!page.swapped
    for (const f of page.features) if (f.getId() !== undefined) list.set(String(f.getId()), original(f, o.info, false))
    if (page.features.length && list.size === before) break
    if (list.size > MOST) throw new Error(T('W widoku jest ponad {0} obiektów. Przybliż mapę albo dodaj warunek.', MOST))
    if (!page.next) break
    page = await page.next()
  }
  return { list: [...list.values()], north }
}

/** Pobiera obiekty usługi z widoku do nowej warstwy, z której można wysłać zmiany. */
export async function editService(s: WmsService, where?: Condition[]): Promise<GmlLayer | null> {
  const extent = mapView.get?.()?.extent
  if (!extent || wfst.busy) return null
  wfst.busy = T('Pobieranie obiektów…')
  try {
    const version = versionOf(s.version)
    const srs = requestCrs(s, project.crs) ?? project.crs
    const about = await get(withParams(s.url, { SERVICE: 'WFS', VERSION: version, REQUEST: 'DescribeFeatureType', [version === '2.0.0' ? 'TYPENAMES' : 'TYPENAME']: s.layers }), s.label)
    const info = readType(about, s.layers)
    if (!info) throw new Error(T('Usługa nie podaje opisu pól tej warstwy (DescribeFeatureType).'))
    if (!info.geometry) throw new Error(T('Warstwa usługi nie ma pola geometrii.'))
    const o = { service: s.id, label: s.label, url: s.url, typeName: s.layers, version, srs, axis: s.axis, info, bbox: transformExtent(extent, project.crs, srs), where: where?.length ? where : undefined }
    const { list, north } = await download(o)
    if (!list.length) throw new Error(T('W widoku nie ma obiektów z identyfikatorem.'))
    const name = `${s.label.replace(/[\\/:*?"<>|]/g, '_')}_edycja.geojson`
    const layer = await addLayer(name, { files: [{ name, file: toFile(list, srs) }] })
    if (!layer) return null
    layer.origin = { ...layer.origin, wfs: { ...o, north } }
    persistLayer(layer)
    notify(T('Pobrano do edycji {0} obiektów. Zmiany wyślesz do usługi we właściwościach warstwy, w części „Usługa WFS”.', list.length))
    if (info.complex.length) notify(T('Pól złożonych program nie zmienia: {0}.', info.complex.join(', ')))
    return layer
  } catch (e) {
    notify(`${s.label}: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return null
  } finally {
    wfst.busy = ''
  }
}

const near = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => near(x, b[i])) : typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 : a === b
const sameGeometry = (a: GeoJson | null, b: GeoJson | null) => (a && b ? a.type === b.type && near(a.coordinates, b.coordinates) : !a === !b)
/** Pojedyncza i wieloczęściowa z jedną częścią to ta sama geometria. */
const plain = (g: GeoJson | null): GeoJson | null => (g?.type.startsWith('Multi') && g.coordinates.length === 1 ? { type: g.type.slice(5), coordinates: g.coordinates[0] } : g)

/** Różnice między warstwą a pobraną kopią i obiekty kopii, których dotyczą. */
export async function changesOf(l: GmlLayer): Promise<{ changes: Changes; touched: Original[] }> {
  const o = l.origin.wfs!
  const file = await originalFile(l)
  if (!file) throw new Error(T('Brak kopii pobranych obiektów. Pobierz je od nowa.'))
  const source = (JSON.parse(await file.text()) as { features: { id: string; properties: Original['props']; geometry: GeoJson | null }[] }).features
  const epsg = epsgOf(o.srs)
  const index = l.index!
  const total = (index.cls as ArrayLike<number>).length
  const gone = new Set(index.deleted ?? [])
  const edited = new Set((await engine.find(l.doc, l.editedIds())).filter((n) => n !== null))
  for (const n of l.editedNumbers()) edited.add(n)
  const own = (i: number): Original => ({ id: source[i].id, props: source[i].properties, geometry: source[i].geometry })
  const changes: Changes = { insert: [], update: [], remove: [] }
  const touched: Original[] = []
  const live: number[] = []
  for (let i = 0; i < total; i++) {
    if (gone.has(i)) {
      if (i < source.length) {
        changes.remove.push(source[i].id)
        touched.push(own(i))
      }
    } else if (i >= source.length || edited.has(i)) live.push(i)
  }
  const { keys } = await engine.fields(l.doc, index.classes[0])
  const rows = live.length ? await engine.cells(l.doc, live) : []
  for (const [i, , , geom, cells] of rows) {
    const values: Record<string, string | null> = {}
    const before = i < source.length ? own(i) : null
    for (const f of o.info.fields) {
      const k = keys.indexOf(f.name)
      if (k < 0) continue
      const now = valueText(cells[k], f.kind)
      const was = before && before.props[f.name] !== null ? String(before.props[f.name]) : null
      if (!before || now !== was) values[f.name] = now
    }
    const z = !!before && JSON.stringify(before.geometry?.coordinates ?? []).match(/\[[^[\]]*\]/)?.[0].split(',').length === 3
    const geometry = geom ? (JSON.parse(await engine.geometry(l.doc, i, epsg, z || (!before && !!index.z))) as GeoJson) : null
    if (!before) {
      const lacking = o.info.fields.filter((f) => f.required && values[f.name] === null)
      if (lacking.length) throw new Error(T('Nowy obiekt nie ma wymaganych pól: {0}.', lacking.map((f) => f.name).join(', ')))
      changes.insert.push({ values, geometry })
      continue
    }
    const moved = !sameGeometry(plain(geometry), plain(before.geometry))
    if (!moved && !Object.keys(values).length) continue
    changes.update.push({ id: before.id, values, ...(moved ? { geometry } : {}) })
    touched.push(before)
  }
  return { changes, touched }
}

/** Obiekty, które ktoś zmienił albo usunął w usłudze od pobrania. */
async function conflicts(o: WfsOrigin, touched: Original[]): Promise<string[]> {
  const out: string[] = []
  const v2 = o.version === '2.0.0'
  for (let k = 0; k < touched.length; k += 40) {
    const part = touched.slice(k, k + 40)
    const text = await get(
      withParams(o.url, { SERVICE: 'WFS', VERSION: o.version, REQUEST: 'GetFeature', [v2 ? 'TYPENAMES' : 'TYPENAME']: o.typeName, SRSNAME: o.srs, [v2 ? 'RESOURCEID' : 'FEATUREID']: part.map((t) => t.id).join(',') }),
      o.label,
    )
    const refused = readResult(text)
    if (/Exception/.test(text.slice(0, 600))) throw new Error(refused.error)
    const now = new Map((new WFS({ version: o.version }).readFeatures(text) as Feature[]).map((f) => [String(f.getId()), original(f, o.info, o.north)]))
    for (const t of part) {
      const n = now.get(t.id)
      if (!n || !sameGeometry(plain(n.geometry), plain(t.geometry)) || o.info.fields.some((f) => n.props[f.name] !== t.props[f.name])) out.push(t.id)
    }
  }
  return out
}

/** Pobiera obiekty tego samego obszaru od nowa. */
export async function refreshFromService(l: GmlLayer, ask = true): Promise<boolean> {
  const o = l.origin.wfs
  if (!o || wfst.busy) return false
  if (ask && l.dirty && !confirm(T('Warstwa {0} ma zmiany niewysłane do usługi. Pobrać obiekty od nowa i je odrzucić?', l.name))) return false
  wfst.busy = T('Pobieranie obiektów…')
  try {
    const { list, north } = await download(o)
    l.origin = { ...l.origin, wfs: { ...o, north: north || (!list.length && o.north) } }
    const name = 'file' in l.origin && l.origin.file ? l.origin.file : l.name
    await replaceSource(l, [{ name, file: toFile(list, o.srs) }])
    return true
  } catch (e) {
    notify(`${o.label}: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return false
  } finally {
    wfst.busy = ''
  }
}

/** Wysyła zmiany warstwy do usługi i pobiera obiekty od nowa, z numerami nadanymi przez serwer. */
export async function sendToService(l: GmlLayer): Promise<void> {
  const o = l.origin.wfs
  if (!o || wfst.busy) return
  let n = [0, 0, 0]
  wfst.busy = T('Sprawdzanie zmian…')
  try {
    const { changes, touched } = await changesOf(l)
    n = [changes.update.length, changes.insert.length, changes.remove.length]
    if (n.every((x) => !x)) return notify(T('{0}: nie ma zmian do wysłania.', l.name))
    const lost = await conflicts(o, touched)
    if (lost.length)
      throw new Error(T('Od pobrania ktoś zmienił albo usunął w usłudze: {0}. Zapisz swoją warstwę do pliku, pobierz obiekty od nowa i nanieś zmiany jeszcze raz.', lost.slice(0, 5).join(', ') + (lost.length > 5 ? '…' : '')))
    if (!confirm(T('Wysłać do usługi {0} (warstwa {1}): zmienione {2}, nowe {3}, usunięte {4}? Tego nie da się cofnąć z programu.', host(o.url), o.typeName, ...n))) return
    wfst.busy = T('Wysyłanie…')
    const body = transaction({ version: o.version, typeName: o.typeName, info: o.info, srs: o.srs, north: o.north }, changes)
    const r = await request(o.url, { kind: 'features', service: o.label, method: 'POST', body, headers: { 'Content-Type': 'text/xml; charset=UTF-8', ...headers(o.url) } })
    if (r.status === 401 || r.status === 403) throw new Error(T('Serwer wymaga logowania albo odmówił dostępu (HTTP {0}).', r.status))
    const done = r.text ? readResult(r.text) : { error: `HTTP ${r.status}` }
    if (done.error || !r.ok) throw new Error(done.error || `HTTP ${r.status}`)
    const got = [done.updated, done.inserted, done.deleted]
    // Część serwerów pomija po cichu obiekty, do których użytkownik nie ma prawa.
    const short = got.some((v, i) => v !== undefined && v < n[i])
    if (short) notify(T('Serwer przyjął tylko część zmian: zmienione {0}, nowe {1}, usunięte {2}.', ...got.map((v) => v ?? '?')), 'error')
    else notify(T('Wysłano do usługi: zmienione {0}, nowe {1}, usunięte {2}.', ...n))
  } catch (e) {
    return notify(T('Nie wysłano zmian: {0}', e instanceof Error ? e.message : String(e)), 'error')
  } finally {
    wfst.busy = ''
  }
  refreshService(o.service)
  if (!(await refreshFromService(l, false))) notify(T('Zmiany są w usłudze, ale obiektów nie udało się pobrać od nowa. Zrób to przed następnym wysłaniem.'), 'error')
}
