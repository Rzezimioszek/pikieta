// Odczyt projektu QGIS (`.qgs`, `.qgz`): warstwy, źródła danych, kolejność, grupy, układ i zasięg.
// Sam odczyt, bez wczytywania danych; zapis do QGIS nie jest przewidziany.
import { T } from './i18n'
import { unzipBytes } from './sheets'
import type { ServiceKind } from './services'

/** Skąd wziąć dane warstwy. */
export type Source =
  | { kind: 'file'; /** Ścieżka zapisana w projekcie. */ path: string; table?: string; filter?: string; raster: boolean }
  | { kind: 'service'; service: ServiceKind; url: string; names: string[]; styles: string[]; crs?: string; format?: string; maxZoom?: number; version?: string; style?: string; filter?: string; login?: boolean }
  /** Nie da się przenieść: powód. */
  | { kind: 'none'; why: string }

export interface QLayer {
  id: string
  name: string
  visible: boolean
  crs?: string
  source: Source
  /** Krycie rastra albo usługi obrazowej. */
  opacity: number
  /** Opis warstwy z wyglądem (te same znaczniki co w pliku QML). */
  xml: Element
  /** Czego z tej warstwy nie przeniesiono. */
  notes: string[]
}
export type QNode = { layer: string } | { group: string; visible: boolean; open: boolean; items: QNode[] }
export interface QProject {
  title: string
  version: string
  crs?: string
  extent?: number[]
  layers: QLayer[]
  /** Od wierzchu. */
  tree: QNode[]
  notes: string[]
}

const kids = (e: Element | null | undefined, name: string) => [...(e?.children ?? [])].filter((c) => c.localName === name)
const at = (e: Element | null | undefined, ...path: string[]) => path.reduce<Element | null | undefined>((x, p) => kids(x, p)[0], e)
const textOf = (e: Element | null | undefined, ...path: string[]) => at(e, ...path)?.textContent?.trim() ?? ''
const authid = (e: Element | null | undefined) => {
  const a = textOf(e, 'spatialrefsys', 'authid')
  return /^EPSG:\d+$/.test(a) ? a : undefined
}

export async function readQgis(name: string, data: Uint8Array): Promise<QProject> {
  let text: string
  if (/\.qgz$/i.test(name) || (data[0] === 0x50 && data[1] === 0x4b)) {
    const files = await unzipBytes(data, (n) => /\.qgs$/i.test(n))
    const first = [...files.values()][0]
    if (!first) throw new Error(T('W archiwum {0} nie ma projektu QGIS (.qgs).', name))
    text = new TextDecoder().decode(first)
  } else text = new TextDecoder().decode(data)
  // Nagłówek DOCTYPE starszych plików nie jest potrzebny, a przeglądarki różnie na niego reagują.
  const doc = new DOMParser().parseFromString(text.replace(/<!DOCTYPE[^>]*>/, ''), 'text/xml')
  const root = doc.documentElement
  if (root?.localName !== 'qgis' || doc.getElementsByTagName('parsererror').length || !at(root, 'projectlayers')) throw new Error(T('{0} nie jest projektem QGIS.', name))

  const layers = kids(at(root, 'projectlayers'), 'maplayer').map(readLayer)
  const known = new Map(layers.map((l) => [l.id, l]))
  const notes: string[] = []
  const walk = (e: Element | undefined | null): QNode[] =>
    [...(e?.children ?? [])].flatMap((c): QNode[] => {
      const on = c.getAttribute('checked') !== 'Qt::Unchecked'
      if (c.localName === 'layer-tree-layer') {
        const l = known.get(c.getAttribute('id') ?? '')
        if (!l) return []
        l.visible = on
        l.name = c.getAttribute('name') || l.name
        return [{ layer: l.id }]
      }
      if (c.localName !== 'layer-tree-group') return []
      const items = walk(c)
      return items.length ? [{ group: c.getAttribute('name') || T('Grupa'), visible: on, open: c.getAttribute('expanded') !== '0', items }] : []
    })
  const top = at(root, 'layer-tree-group')
  const tree = walk(top)
  // Warstwy spoza drzewa (ukryte przez wtyczki) też są częścią projektu.
  const placed = new Set<string>()
  const mark = (list: QNode[]) => list.forEach((n) => ('layer' in n ? placed.add(n.layer) : mark(n.items)))
  mark(tree)
  for (const l of layers) if (!placed.has(l.id)) tree.push({ layer: l.id })
  if (at(top, 'custom-order')?.getAttribute('enabled') === '1') notes.push(T('Własna kolejność rysowania: użyto kolejności z listy warstw.'))

  const count = (n: number, text: string) => n && notes.push(`${text} (${n}).`)
  count(at(root, 'Layouts')?.children.length ?? 0, T('Kompozycje wydruku'))
  count(at(root, 'relations')?.children.length ?? 0, T('Relacje między warstwami'))
  count(at(root, 'visibility-presets')?.children.length ?? 0, T('Motywy mapy'))
  count(at(root, 'Bookmarks')?.children.length ?? 0, T('Zakładki przestrzenne'))
  count((at(root, 'main-annotation-layer', 'items') ?? at(root, 'Annotations'))?.children.length ?? 0, T('Adnotacje'))

  const keys = ['xmin', 'ymin', 'xmax', 'ymax']
  const e = at(root, 'mapcanvas', 'extent')
  // Projekt zapisany bez okna mapy ma tylko zasięg początkowy.
  const first = at(root, 'ProjectViewSettings', 'DefaultViewExtent')
  const extent = keys.map((k) => Number((e ? textOf(e, k) : first?.getAttribute(k)) || NaN))
  return {
    title: textOf(root, 'title') || root.getAttribute('projectname') || '',
    version: (root.getAttribute('version') ?? '').split('-')[0],
    crs: authid(at(root, 'projectCrs')) ?? authid(at(root, 'mapcanvas', 'destinationsrs')),
    extent: extent.every(Number.isFinite) && extent[2] > extent[0] ? extent : undefined,
    layers,
    tree,
    notes,
  }
}

function readLayer(e: Element): QLayer {
  const notes: string[] = []
  const provider = textOf(e, 'provider')
  const raw = textOf(e, 'datasource')
  if (kids(at(e, 'vectorjoins'), 'join').length) notes.push(T('złączenia z innymi tabelami'))
  const opacity = Number(at(e, 'pipe', 'rasterrenderer')?.getAttribute('opacity') ?? 1)
  return {
    id: textOf(e, 'id'),
    name: textOf(e, 'layername') || T('Warstwa'),
    visible: true,
    crs: authid(at(e, 'srs')),
    source: sourceOf(e.getAttribute('type') ?? 'vector', provider, raw),
    opacity: Number.isFinite(opacity) ? opacity : 1,
    xml: e,
    notes,
  }
}

/** Pary `klucz='wartość'` z opisu źródła QGIS. */
function pairs(s: string): Map<string, string> {
  const m = new Map<string, string>()
  for (const [, k, a, b] of s.matchAll(/(\w+)=(?:'((?:[^'\\]|\\.)*)'|(\S+))/g)) m.set(k.toLowerCase(), (a ?? b).replace(/\\(.)/g, '$1'))
  return m
}

export function sourceOf(type: string, provider: string, raw: string): Source {
  switch (provider) {
    case 'ogr': {
      const [path, ...rest] = raw.split('|')
      if (/^https?:/i.test(path) || /^\/vsicurl/.test(path)) return { kind: 'none', why: T('plik pod adresem internetowym') }
      const p = new Map(rest.map((x) => [x.split('=')[0].toLowerCase(), x.slice(x.indexOf('=') + 1)]))
      // Plik w archiwum: otwieramy całe archiwum.
      const zip = /^\/vsizip\/\{?(.+?\.(?:zip|kmz))/i.exec(path)
      return { kind: 'file', path: zip ? zip[1] : path, table: p.get('layername'), filter: p.get('subset') || undefined, raster: false }
    }
    case 'gdal':
      return /^(\w{2,}:|\/vsi)/.test(raw) ? { kind: 'none', why: T('raster wewnątrz innego pliku albo usługi') } : { kind: 'file', path: raw.split('|')[0], raster: true }
    case 'pdal':
    case 'copc':
    case 'ept':
      return /\.(las|laz)$/i.test(raw) ? { kind: 'file', path: raw, raster: true } : { kind: 'none', why: T('chmura punktów w formacie {0}', provider) }
    case 'wms': {
      const q = new URLSearchParams(raw)
      const url = q.get('url') ?? ''
      const login = q.has('username') || q.has('authcfg')
      if (q.get('type') === 'xyz') {
        const zoom = Number(q.get('zmax') || NaN)
        if (!/\{z\}/.test(url)) return { kind: 'none', why: T('kafle o adresie innym niż {z}/{x}/{y}') }
        return { kind: 'service', service: 'xyz', url, names: [], styles: [], maxZoom: Number.isFinite(zoom) ? zoom : undefined, login }
      }
      if (!/^https?:/i.test(url)) return { kind: 'none', why: T('usługa spoza sieci') }
      return { kind: 'service', service: q.has('tileMatrixSet') ? 'wmts' : 'wms', url, names: q.getAll('layers'), styles: q.getAll('styles'), crs: q.get('crs') ?? undefined, format: q.get('format') ?? undefined, login }
    }
    case 'WFS':
    case 'OAPIF': {
      if (/^https?:/i.test(raw)) {
        const u = new URL(raw)
        const get = (k: string) => [...u.searchParams].find(([n]) => n.toLowerCase() === k)?.[1]
        return { kind: 'service', service: 'wfs', url: raw, names: [get('typename') ?? get('typenames') ?? ''].filter(Boolean), styles: [], version: get('version') }
      }
      const p = pairs(raw)
      const version = p.get('version')
      const url = p.get('url') ?? ''
      if (!/^https?:/i.test(url)) return { kind: 'none', why: T('usługa spoza sieci') }
      return {
        kind: 'service',
        service: provider === 'OAPIF' || version === 'OGC_API_FEATURES' ? 'oapif' : 'wfs',
        url,
        names: [p.get('typename') ?? ''].filter(Boolean),
        styles: [],
        version: version && /^\d/.test(version) ? version : undefined,
        filter: p.get('sql') || p.get('filter') || undefined,
        login: p.has('username') || p.has('authcfg'),
      }
    }
    case 'xyzvectortiles':
    case 'arcgisvectortileservice':
    case 'vectortile': {
      const q = new URLSearchParams(raw)
      const url = q.get('url') ?? ''
      const style = q.get('styleUrl') || (provider === 'arcgisvectortileservice' ? url : '')
      return /^https?:/i.test(url) ? { kind: 'service', service: 'mvt', url, names: [], styles: [], style: style || undefined, maxZoom: Number(q.get('zmax')) || undefined } : { kind: 'none', why: T('kafle wektorowe z pliku') }
    }
    case 'postgres':
      return { kind: 'none', why: T('tabela w bazie PostGIS: wczytaj ją z karty Usługi (wersja na komputer)') }
    case 'memory':
      return { kind: 'none', why: T('warstwa tymczasowa: projekt QGIS nie zawiera jej danych') }
    case 'delimitedtext':
      return { kind: 'none', why: T('tekst z współrzędnymi: wczytaj go jako wykaz punktów') }
  }
  return { kind: 'none', why: type === 'vectortile' ? sourceWhy('vectortile') : sourceWhy(provider || type) }
}
const sourceWhy = (what: string) => T('źródło rodzaju „{0}”', what)

/** Ścieżka danych względem położenia projektu; ścieżki bezwzględne zostają. */
export function resolvePath(path: string, project: string): string {
  const p = path.replace(/^file:\/\/(?=\/)/, '')
  if (/^([A-Za-z]:[\\/]|[\\/])/.test(p)) return p
  const back = project.includes('\\')
  const dir = project.split(/[\\/]/).slice(0, -1)
  for (const part of p.split(/[\\/]/)) {
    if (part === '..') dir.pop()
    else if (part && part !== '.') dir.push(part)
  }
  return dir.join(back ? '\\' : '/')
}
export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path
