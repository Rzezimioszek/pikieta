// Warstwy GML. Dokument żyje w silniku (Web Worker z WASM albo natywny Rust w Tauri),
// tu jest tylko lekki indeks, uwagi walidacji i bufor geometrii dla mapy.
import { SvelteSet } from 'svelte/reactivity'
import { epsgOf, type Pt, type XY } from './core'
import { engine, type CartoText, type GmlIndex, type GmlIssue, type GmlSource } from './gml-engine'
import { decode, parts, vertices, type Decoded } from './gmlbuf'
import { decodeText } from './textdecode'
import { saveBytes, saveText, type FileType } from './files.svelte'
import { note, perfLog } from './perf'
import { record } from './history.svelte'
import { addPoints, findPoint, notify, project, ui } from './project.svelte'
import { convert_layer, dxf_to_gml, points_to_gml, shp_to_gml } from './wasm/pikieta.js'
import { unzipBytes } from './sheets'
import { invoke } from '@tauri-apps/api/core'

export type { GmlIssue } from './gml-engine'

export const GML: FileType = { name: 'GML', extensions: ['gml', 'xml'], mime: 'application/gml+xml' }

/** Skąd warstwa się wczytuje po ponownym uruchomieniu. */
type Origin = { path: string } | { stored: true }

/** Edycja atrybutu, odtwarzana po ponownym wczytaniu źródła. */
type AttrEdit = [feature: number, key: string, value: string]
/** Nowa geometria obiektu (GeoJSON w układzie `epsg`, wschód, północ). */
type GeomEdit = { g: number; geo: string; epsg: number }
/** Usunięcie, przywrócenie albo powielenie obiektu. */
type OpEdit = { op: 'delete' | 'restore' | 'copy'; f: number }
/** Zmiana dokumentu, odtwarzana po kolei po ponownym wczytaniu źródła. */
type Edit = AttrEdit | GeomEdit | OpEdit

/** Nakłada zmianę na dokument w silniku; zwraca nową etykietę przy zmianie atrybutu. */
async function replayEdit(doc: string, e: Edit): Promise<string | null> {
  if (Array.isArray(e)) return engine.setProperty(doc, e[0], e[1], e[2])
  if ('g' in e) await engine.setGeometry(doc, e.g, e.geo, e.epsg)
  else await engine.featureOp(doc, e.f, e.op)
  return null
}

/**
 * Odcisk źródła: rozmiar i data zmiany pliku z chwili, gdy powstały zmiany atrybutów.
 * Edycje są zapisane po numerze obiektu, więc na innej wersji pliku trafiłyby w inne obiekty.
 */
export interface SourceMark {
  size: number
  mtime?: number
}

const sameSource = (a: SourceMark, b: SourceMark) =>
  a.size === b.size && (a.mtime === undefined || b.mtime === undefined || a.mtime === b.mtime)

export class GmlLayer {
  readonly id: string
  name = $state('')
  visible = $state(true)
  hidden = $state<string[]>([])
  /** Zmiany atrybutów niewyeksportowane do pliku GML (same zmiany są zapisane w programie). */
  dirty = $state(false)
  status = $state<'loading' | 'ready' | 'error'>('loading')
  /** Zwolniona z pamięci: jest na liście z ustawieniami i zmianami, ale bez dokumentu w silniku. */
  released = $state(false)
  /** Odcisk źródła (rozmiar pokazywany w panelu). */
  source = $state.raw<SourceMark | undefined>(undefined)
  /** Źródło zmieniło się od czasu zmian atrybutów; zmian nie nałożono (odcisk nowego źródła). */
  conflict = $state.raw<SourceMark | null>(null)
  /** Kopia pliku zapisana w programie (przeglądarka); bez niej nie wolno zwolnić warstwy. */
  copyOk = $state(true)
  error = $state('')
  index = $state.raw<GmlIndex | null>(null)
  issues = $state.raw<GmlIssue[]>([])
  /** Zmienia się po każdym nowym buforze geometrii (dla mapy). */
  geomRev = $state(0)
  /** Zmienia się po cofnięciu albo ponowieniu zmiany atrybutu: tabela i widok pobierają wartości od nowa. */
  attrRev = $state(0)
  /** Dokument w silniku. */
  doc = ''
  origin = $state.raw<Origin>({ stored: true })
  edits: Edit[] = []
  decoded: Decoded | null = null
  /** Teksty kartograficzne (PrezentacjaGraficzna) w układzie mapy. */
  texts: CartoText[] = []
  renderedEpsg = 0
  /** Trwające przeliczenie (dokument i układ): drugie wywołanie czeka na nie zamiast liczyć od nowa. */
  rendering: { doc: string; epsg: number; done: Promise<void> } | null = null
  /** Przybliżyć mapę do warstwy po pierwszym narysowaniu (świeżo wczytana). */
  zoomOnLoad = false

  constructor(id: string, name: string, origin: Origin) {
    this.id = id
    this.name = name
    this.origin = origin
  }

  get count() {
    return this.index?.cls.length ?? 0
  }

  get classes(): [string, number][] {
    const idx = this.index
    if (!idx) return []
    const n = new Array(idx.classes.length).fill(0)
    for (const c of idx.cls) n[c]++
    for (const i of idx.deleted ?? []) n[idx.cls[i]]--
    return idx.classes
      .map((c, i): [string, number] => [c, n[i]])
      .sort((a, b) => classOrder(a[0]) - classOrder(b[0]) || a[0].localeCompare(b[0]))
  }

  get epsg() {
    return this.index?.epsg ?? null
  }

  classOf(i: number) {
    return this.index ? this.index.classes[this.index.cls[i]] : ''
  }
}

const ORDER = [
  'EGB_PunktGraniczny',
  'EGB_Budynek',
  'EGB_DzialkaEwidencyjna',
  'EGB_KonturUzytkuGruntowego',
  'EGB_KonturKlasyfikacyjny',
  'EGB_ObrebEwidencyjny',
  'EGB_JednostkaEwidencyjna',
]
export const classOrder = (c: string) => {
  const i = ORDER.indexOf(c)
  return i < 0 ? ORDER.length : i
}

const CLASS_NAMES: Record<string, string> = {
  EGB_DzialkaEwidencyjna: 'Działki',
  EGB_PunktGraniczny: 'Punkty graniczne',
  EGB_Budynek: 'Budynki',
  EGB_KonturUzytkuGruntowego: 'Kontury użytków',
  EGB_KonturKlasyfikacyjny: 'Kontury klasyfikacyjne',
  EGB_ObrebEwidencyjny: 'Obręby',
  EGB_JednostkaEwidencyjna: 'Jednostki ewidencyjne',
  EGB_Lokal: 'Lokale',
}
export const className = (c: string) => CLASS_NAMES[c] ?? c

export const gml = $state<{ layers: GmlLayer[] }>({ layers: [] })
/** Zaznaczone obiekty GML: klucze `warstwa:numer`. */
export const gmlSelection = new SvelteSet<string>()
export const featureKey = (layer: string, i: number) => `${layer}:${i}`
/** Klasa pokazywana w tabeli obiektów dla każdej warstwy. */
export const gmlTableClass = $state<Record<string, string>>({})

/** Powiadomienia dla mapy (ustawia App). */
export const gmlHooks: {
  label?: (layer: string, i: number, label: string) => void
  /** Geometria obiektu zmieniona cofnięciem albo ponowieniem (GeoJSON w układzie projektu). */
  geometry?: (layer: string, i: number, geojson: string) => void
} = {}

export const findLayer = (id: string) => gml.layers.find((l) => l.id === id)

/** Rozmiar pliku do panelu, np. „210 MB”. */
export function sizeText(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} kB`
  const mb = bytes / (1024 * 1024)
  return `${mb < 10 ? mb.toFixed(1).replace('.', ',') : Math.round(mb)} MB`
}

/** Skąd jest warstwa: ścieżka na dysku albo kopia w programie. */
export const sourceText = (l: GmlLayer) => ('path' in l.origin ? l.origin.path : 'kopia pliku w programie')

// --- IndexedDB: ustawienia warstw i źródła plików (localStorage jest za mały) ---

interface Meta {
  id: string
  name: string
  visible: boolean
  hidden: string[]
  dirty: boolean
  order: number
  origin: Origin
  edits: Edit[]
  released?: boolean
  source?: SourceMark
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('pikieta', 2)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('gml')) db.createObjectStore('gml', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('gmlsrc')) db.createObjectStore('gmlsrc')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function tx<T>(store: string, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  try {
    const db = await openDb()
    return await new Promise((resolve, reject) => {
      const t = db.transaction(store, 'readwrite')
      const req = fn(t.objectStore(store))
      t.oncomplete = () => resolve(req ? req.result : undefined)
      t.onerror = () => reject(t.error)
    })
  } catch {
    // Brak IndexedDB (np. tryb prywatny): warstwy działają do zamknięcia strony.
    return undefined
  }
}

export function persistLayer(l: GmlLayer) {
  const meta: Meta = {
    id: l.id,
    name: l.name,
    visible: l.visible,
    hidden: [...l.hidden],
    dirty: l.dirty,
    order: gml.layers.indexOf(l),
    origin: $state.snapshot(l.origin) as Origin,
    edits: l.edits,
    released: l.released || undefined,
    source: l.source,
  }
  return tx('gml', (s) => s.put(meta))
}

/** Kopia pliku zapisana w programie; `copyOk` mówi, czy zapis się udał. */
async function storeCopy(layer: GmlLayer, blob: Blob) {
  layer.copyOk = (await tx('gmlsrc', (s) => s.put(blob, layer.id))) !== undefined
}

const storedCopy = (id: string) => tx<Blob>('gmlsrc', (s) => s.get(id) as IDBRequest<Blob>)

// --- Wczytywanie ---

/** Odcisk źródła: rozmiar i data zmiany pliku (z silnika natywnego albo z pliku w przeglądarce). */
function markOf(src: GmlSource, opened: { size?: number; mtime?: number }): SourceMark | undefined {
  if (opened.size !== undefined) return { size: opened.size, mtime: opened.mtime }
  if ('file' in src) return { size: src.file.size, mtime: src.file instanceof File ? src.file.lastModified : undefined }
  return undefined
}

/**
 * Otwiera źródło w silniku i nakłada zapisane zmiany atrybutów, gdy źródło się nie zmieniło.
 * `replaced`: nowe źródło wskazane przez użytkownika (zmiany nakładane tylko przy zgodnym odcisku).
 */
async function load(layer: GmlLayer, src: GmlSource, replaced = false) {
  layer.status = 'loading'
  layer.conflict = null
  try {
    const t0 = performance.now()
    const opened = await engine.open(src)
    note('wczytanie i parsowanie GML (silnik)', t0)
    if (opened.timing) perfLog(`etapy wczytania GML w wątku [ms, MB]: ${JSON.stringify(opened.timing)}`)
    layer.doc = opened.id
    const index = opened.index
    const mark = markOf(src, opened)
    const old = layer.source
    // Plik w programie się nie zmienia; plik na dysku i nowo wskazany plik trzeba sprawdzić.
    const checked = replaced || 'path' in src
    const changed =
      layer.edits.length > 0 &&
      checked &&
      (replaced ? !old || !mark || !sameSource(old, mark) : !!old && !!mark && !sameSource(old, mark))
    if (changed) layer.conflict = mark ?? { size: 0 }
    else {
      let structural = false
      for (const e of layer.edits) {
        const label = await replayEdit(opened.id, e)
        if (Array.isArray(e)) index.label[e[0]] = label!
        else structural = true
      }
      // Zmiany geometrii i obiektów: indeks od nowa (z zachowaniem etykiet po zmianach atrybutów).
      if (structural) Object.assign(index, await engine.index(opened.id))
      // Odcisk zostaje ten, na którym powstały zmiany; bez zmian (albo bez odcisku) bierzemy nowy.
      if (mark && (!layer.edits.length || !old)) layer.source = mark
    }
    layer.index = index
    layer.issues = opened.issues
    layer.status = 'ready'
    if (changed)
      notify(
        `Plik ${layer.name} zmienił się od czasu zmian w warstwie (${layer.edits.length}). ` +
          'Nie nałożono ich, bo mogłyby trafić w inne obiekty. Wybierz w widoku warstwy, co z nimi zrobić.',
        'error',
      )
    await render(layer)
  } catch (e) {
    layer.status = 'error'
    layer.error = e instanceof Error ? e.message : String(e)
  }
}

/** Źródło warstwy do ponownego wczytania: plik na dysku albo kopia w programie. */
async function sourceOf(layer: GmlLayer): Promise<GmlSource | null> {
  if ('path' in layer.origin) return { path: layer.origin.path }
  const blob = await storedCopy(layer.id)
  return blob ? { file: blob } : null
}

const NO_SOURCE = 'Brak zapisanego źródła warstwy. Wskaż plik albo usuń warstwę.'

/** Geometria w układzie projektu; po zmianie układu wywoływana ponownie. */
export async function render(layer: GmlLayer) {
  if (layer.status !== 'ready' || layer.released || !layer.doc) return
  const epsg = epsgOf(project.crs)
  if (layer.decoded && layer.renderedEpsg === epsg) return
  const doc = layer.doc
  // Wczytanie i efekt zmiany układu wołają to naraz, gdy warstwa staje się gotowa.
  if (layer.rendering?.doc === doc && layer.rendering.epsg === epsg) return layer.rendering.done
  const done = (async () => {
    const t0 = performance.now()
    const [buf, texts] = await Promise.all([engine.render(doc, epsg), engine.texts(doc, epsg)])
    note('bufor geometrii i teksty (silnik)', t0)
    // W międzyczasie warstwę zwolniono, wczytano ponownie albo zmieniono układ.
    if (layer.doc !== doc || epsgOf(project.crs) !== epsg) return
    layer.decoded = decode(buf)
    layer.texts = texts
    layer.renderedEpsg = epsg
    layer.geomRev++
  })()
  layer.rendering = { doc, epsg, done }
  try {
    await done
  } finally {
    if (layer.rendering?.done === done) layer.rendering = null
  }
}

const newId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`

/** Wybrany plik: ścieżka w Tauri, plik w przeglądarce. */
type Picked = { name: string; src: GmlSource }

const LAYER_EXT = ['gml', 'xml', 'dxf', 'shp', 'zip', 'geojson', 'json', 'kml', 'kmz', 'gpx', 'csv', 'gpkg', 'fgb', 'parquet']
/** Formaty zamieniane na GML przez rdzeń (`pikieta-formats`). */
const CONVERTED = ['geojson', 'json', 'kml', 'gpx', 'csv', 'fgb', 'parquet', 'geoparquet']

/** Okno wyboru plików warstw (GML, DXF, Shapefile, ZIP); w przeglądarce także pliki towarzyszące SHP. */
async function pickSources(): Promise<Picked[]> {
  if (engine.native) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const paths = await open({
      multiple: true,
      filters: [
        { name: 'Warstwy (GML, DXF, Shapefile, GeoPackage, GeoParquet, FlatGeobuf, GeoJSON, KML, GPX, CSV z WKT, ZIP)', extensions: LAYER_EXT },
        { name: GML.name, extensions: GML.extensions },
        { name: 'Rysunek DXF', extensions: ['dxf'] },
        { name: 'Shapefile', extensions: ['shp'] },
        { name: 'Archiwum ZIP z Shapefile', extensions: ['zip'] },
      ],
    })
    const list = Array.isArray(paths) ? paths : paths ? [paths] : []
    return list.map((path) => ({ name: path.split(/[\\/]/).pop() ?? path, src: { path } }))
  }
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.accept = '.gml,.xml,.dxf,.shp,.dbf,.prj,.cpg,.shx,.zip,.geojson,.json,.kml,.kmz,.gpx,.csv,.fgb,.parquet'
    input.onchange = () => resolve([...(input.files ?? [])].map((f) => ({ name: f.name, src: { file: f } })))
    input.oncancel = () => resolve([])
    input.click()
  })
}

function summary(l: GmlLayer) {
  const errors = l.issues.filter((i) => i.severity === 'error').length
  const warnings = l.issues.filter((i) => i.severity === 'warning').length
  return (
    `${l.name}: ${l.count} obiektów` +
    (errors || warnings ? `, błędy: ${errors}, ostrzeżenia: ${warnings}.` : ', bez błędów.')
  )
}

/** Bajty wybranego pliku (desktop: polecenie rdzenia, które dopuszcza tylko pliki warstw i rastrów). */
async function bytesOf(src: GmlSource): Promise<Uint8Array> {
  if ('path' in src) return new Uint8Array(await invoke<ArrayBuffer>('raster_read', { path: src.path }))
  if ('file' in src) return new Uint8Array(await src.file.arrayBuffer())
  return new TextEncoder().encode(src.text)
}

const ext = (name: string) => name.split('.').pop()?.toLowerCase() ?? ''
const stem = (name: string) => name.replace(/\.[^.\\/]+$/, '')

/** Wczytuje pliki GML, rysunki DXF i Shapefile (także w ZIP) jako nowe warstwy (w tle). */
export async function importGml(): Promise<GmlLayer | null> {
  const picked = await pickSources()
  let last: GmlLayer | null = null
  // Pliki towarzyszące SHP (przeglądarka): według nazwy bez rozszerzenia.
  const side = new Map(picked.filter((p) => ['dbf', 'prj', 'cpg'].includes(ext(p.name))).map((p) => [stem(p.name).toLowerCase() + '.' + ext(p.name), p.src]))
  for (const p of picked) {
    const e = ext(p.name)
    if (e === 'dxf') last = (await importDxf(p.name, p.src)) ?? last
    else if (e === 'shp') last = (await importShp(p.name, p.src, side)) ?? last
    else if (e === 'zip') last = (await importZip(p.name, p.src)) ?? last
    else if (e === 'kmz') last = (await importKmz(p.name, p.src)) ?? last
    else if (e === 'gpkg') await openGpkg(p.name, p.src)
    else if (CONVERTED.includes(e)) last = (await importConvertedFile(p.name, p.src)) ?? last
    else if (e === 'gml' || e === 'xml') last = (await addLayer(p.name, p.src)) ?? last
    else if (!['dbf', 'prj', 'cpg', 'shx'].includes(e)) notify(`${p.name}: nieobsługiwany rodzaj pliku.`, 'error')
  }
  if (picked.length && picked.every((p) => ['dbf', 'prj', 'cpg', 'shx'].includes(ext(p.name)))) {
    notify('Wybierz też plik .shp (pliki .dbf, .prj, .cpg tylko go uzupełniają).', 'error')
  }
  return last
}

/** Warstwa z GML przygotowanego przez rdzeń z innego formatu (DXF, Shapefile). */
async function addConverted(name: string, convert: () => { gml(): string; summary(): string; free(): void }, note: string) {
  let gmlText: string
  let summary: string
  try {
    const r = convert()
    gmlText = r.gml()
    summary = r.summary()
    r.free()
  } catch (e) {
    notify(`${name}: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return null
  }
  const layer = await addLayer(name, { text: gmlText })
  if (layer) notify(`${name} (${note}): ${summary}.`)
  return layer
}

/**
 * Shapefile jako warstwa: rdzeń czyta SHP z DBF (atrybuty), PRJ (układ) i CPG (kodowanie).
 * W desktopie pliki towarzyszące są obok pliku .shp; w przeglądarce wybiera się je razem z nim.
 */
async function importShp(name: string, src: GmlSource, side: Map<string, GmlSource>): Promise<GmlLayer | null> {
  const base = stem(name)
  const sibling = async (e: string): Promise<Uint8Array | null> => {
    try {
      if ('path' in src) return await bytesOf({ path: `${stem(src.path)}.${e}` })
      const s = side.get(`${base.toLowerCase()}.${e}`)
      return s ? await bytesOf(s) : null
    } catch {
      return null
    }
  }
  let shp: Uint8Array
  try {
    shp = await bytesOf(src)
  } catch (e) {
    notify(`Nie udało się odczytać ${name}: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return null
  }
  const [dbf, prj, cpg] = await Promise.all([sibling('dbf'), sibling('prj'), sibling('cpg')])
  const text = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : '')
  if (!dbf) notify(`${name}: brak pliku ${base}.dbf, warstwa bez atrybutów.`, 'error')
  return addConverted(`${base}.shp`, () => shp_to_gml(base, shp, dbf ?? new Uint8Array(), text(prj), text(cpg), epsgOf(project.crs)), 'Shapefile')
}

// --- GeoPackage (tylko desktop: SQLite w rdzeniu natywnym) ---

export interface GpkgLayer {
  table: string
  geom_type: string
  epsg: number
  count: number
  extent: [number, number, number, number] | null
}

/** Okno wyboru warstw GeoPackage (otwarte, gdy nie `null`). */
export const gpkgDraft = $state<{ draft: { name: string; path: string; layers: GpkgLayer[] } | null }>({ draft: null })

async function openGpkg(name: string, src: GmlSource) {
  if (!engine.native || !('path' in src)) {
    notify(`${name}: GeoPackage wczytuje tylko aplikacja na komputer (baza SQLite).`, 'error')
    return
  }
  try {
    const layers = await invoke<GpkgLayer[]>('gpkg_layers', { path: src.path })
    if (!layers.length) return notify(`${name}: w pliku nie ma warstw z geometrią.`, 'error')
    gpkgDraft.draft = { name, path: src.path, layers }
  } catch (e) {
    notify(`${name}: ${e instanceof Error ? e.message : String(e)}`, 'error')
  }
}

/**
 * Wybrane warstwy GeoPackage jako warstwy Pikiety: rdzeń zapisuje GML w katalogu podręcznym
 * aplikacji. `bbox` (w układzie warstwy) zawęża odczyt do obszaru, np. widoku mapy.
 */
export async function importGpkgLayers(path: string, name: string, picked: { layer: GpkgLayer; bbox: number[] | null }[]) {
  gpkgDraft.draft = null
  for (const { layer, bbox } of picked) {
    try {
      notify(`${name}: wczytuję ${layer.table}…`)
      const r = await invoke<{ path: string; summary: string }>('gpkg_convert', { path, table: layer.table, bbox, epsg: epsgOf(project.crs) })
      const added = await addLayer(`${name.replace(/\.gpkg$/i, '')}: ${layer.table}`, { path: r.path })
      if (added) notify(`${layer.table} (GeoPackage): ${r.summary}.`)
    } catch (e) {
      notify(`${layer.table}: ${e instanceof Error ? e.message : String(e)}`, 'error')
    }
  }
}

/** GeoJSON, KML, GPX, CSV z WKT: rdzeń zamienia plik na GML w układzie projektu. */
async function importConvertedFile(name: string, src: GmlSource, bytes?: Uint8Array): Promise<GmlLayer | null> {
  let data: Uint8Array
  try {
    data = bytes ?? (await bytesOf(src))
  } catch (e) {
    notify(`Nie udało się odczytać ${name}: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return null
  }
  return addConverted(name, () => convert_layer(name, data, epsgOf(project.crs)), name.split('.').pop()!.toUpperCase())
}

/** KMZ: archiwum z dokumentem KML (zwykle `doc.kml`). */
async function importKmz(name: string, src: GmlSource): Promise<GmlLayer | null> {
  try {
    const files = await unzipBytes(await bytesOf(src), (n) => /\.kml$/i.test(n))
    const [kml] = [...files].sort(([a], [b]) => Number(b === 'doc.kml') - Number(a === 'doc.kml'))
    if (!kml) throw new Error('w archiwum KMZ nie ma pliku KML')
    return importConvertedFile(name.replace(/\.kmz$/i, '.kml'), src, kml[1])
  } catch (e) {
    notify(`${name}: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return null
  }
}

/** Archiwum ZIP: każdy Shapefile (z plikami towarzyszącymi) i każdy GML w nim jako osobna warstwa. */
async function importZip(name: string, src: GmlSource): Promise<GmlLayer | null> {
  let files: Map<string, Uint8Array>
  try {
    files = await unzipBytes(await bytesOf(src), (n) => /\.(shp|dbf|prj|cpg|gml|dxf|geojson|json|kml|gpx|csv|fgb|parquet)$/i.test(n))
  } catch (e) {
    notify(`${name}: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return null
  }
  const side = new Map([...files].filter(([n]) => /\.(dbf|prj|cpg)$/i.test(n)).map(([n, b]) => [n.toLowerCase(), { file: new Blob([b as BlobPart]) } as GmlSource]))
  let last: GmlLayer | null = null
  let any = false
  for (const [n, b] of files) {
    const short = n.split('/').pop() ?? n
    const e = ext(n)
    if (e === 'shp') {
      any = true
      const s = new Map([...side].filter(([k]) => k.startsWith(stem(n).toLowerCase() + '.')).map(([k, v]) => [k.split('/').pop()!, v]))
      last = (await importShp(short, { file: new Blob([b as BlobPart]) }, s)) ?? last
    } else if (e === 'dxf') {
      any = true
      last = (await importDxf(short, { file: new Blob([b as BlobPart]) })) ?? last
    } else if (e === 'gml') {
      any = true
      last = (await addLayer(short, { file: new Blob([b as BlobPart]) })) ?? last
    } else if (CONVERTED.includes(e)) {
      any = true
      last = (await importConvertedFile(short, { file: new Blob([b as BlobPart]) }, b)) ?? last
    }
  }
  if (!any) notify(`${name}: w archiwum nie ma plików warstw (.shp, .gml, .dxf, .geojson, .kml, .gpx, .csv, .fgb, .parquet).`, 'error')
  return last
}

/**
 * Rysunek DXF jako warstwa: rdzeń zamienia go na GML (klasa to warstwa DXF). DXF nie zapisuje
 * układu, więc przyjmowany jest układ projektu.
 */
export async function importDxf(name: string, src: GmlSource): Promise<GmlLayer | null> {
  let bytes: Uint8Array
  try {
    bytes = await bytesOf(src)
  } catch (e) {
    notify(`Nie udało się odczytać ${name}: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return null
  }
  return addConverted(name, () => dxf_to_gml(bytes, epsgOf(project.crs)), 'DXF')
}

export async function addLayer(name: string, src: GmlSource): Promise<GmlLayer | null> {
  const origin: Origin = 'path' in src ? { path: src.path } : { stored: true }
  const layer = new GmlLayer(newId(), name, origin)
  layer.zoomOnLoad = true
  gml.layers.push(layer)
  ui.active = { kind: 'gml', id: layer.id }
  ui.tableTab = layer.id
  if ('file' in src) storeCopy(layer, src.file)
  if ('text' in src) storeCopy(layer, new Blob([src.text], { type: 'application/gml+xml' }))
  persistLayer(layer)
  await load(layer, src)
  if (layer.status === 'error') {
    notify(`${name}: ${layer.error}`, 'error')
    return null
  }
  notify(summary(layer), layer.issues.some((i) => i.severity === 'error') ? 'error' : 'info')
  return layer
}

export async function restoreLayers() {
  const metas = ((await tx<Meta[]>('gml', (s) => s.getAll() as IDBRequest<Meta[]>)) ?? []).sort(
    (a, b) => a.order - b.order,
  )
  for (const m of metas) {
    // Wpisy z wcześniejszej wersji (bez `origin`) są pomijane.
    if (!m.origin) {
      tx('gml', (s) => s.delete(m.id))
      continue
    }
    if (findLayer(m.id)) continue
    const layer = new GmlLayer(m.id, m.name, m.origin)
    layer.visible = m.visible
    layer.hidden = m.hidden
    layer.dirty = m.dirty
    layer.edits = m.edits ?? []
    layer.released = !!m.released
    layer.source = m.source
    gml.layers.push(layer)
  }
  // Wczytywanie po kolei, w tle; interfejs działa w tym czasie. Zwolnione czekają na „Wczytaj do pamięci”.
  for (const layer of gml.layers.filter((l) => l.status === 'loading' && !l.doc && !l.released)) {
    const src = await sourceOf(layer)
    if (src) await load(layer, src)
    else {
      layer.copyOk = false
      layer.status = 'error'
      layer.error = NO_SOURCE
    }
  }
  // Rozmiar kopii zwolnionych warstw (bez odcisku) i sprawdzenie, że kopia wciąż jest.
  for (const layer of gml.layers.filter((l) => l.released && !('path' in l.origin))) {
    const blob = await storedCopy(layer.id)
    layer.copyOk = !!blob
    if (blob && !layer.source) layer.source = { size: blob.size }
  }
}

/** Zamyka dokument w silniku i czyści wszystko, co z niego wynika (warstwa zostaje na liście). */
function unload(layer: GmlLayer) {
  if (layer.doc) engine.close(layer.doc)
  layer.doc = ''
  layer.index = null
  layer.issues = []
  layer.decoded = null
  layer.texts = []
  layer.renderedEpsg = 0
  layer.conflict = null
  for (const k of [...gmlSelection]) if (k.startsWith(`${layer.id}:`)) gmlSelection.delete(k)
  delete gmlTableClass[layer.id]
  if (ui.tableTab === layer.id) ui.tableTab = 'points'
}

/** Powód, dla którego warstwy nie da się zwolnić; `null`, gdy można. */
export function cannotRelease(layer: GmlLayer): string | null {
  if (layer.status === 'loading') return 'Warstwa się wczytuje.'
  if (layer.conflict) return 'Najpierw zdecyduj, co zrobić ze zmianami atrybutów.'
  if (!('path' in layer.origin) && !layer.copyOk)
    return 'Przeglądarka nie zapisała kopii pliku. Po zwolnieniu nie dałoby się wczytać warstwy ponownie.'
  return null
}

/** Zwalnia warstwę z pamięci: znika z mapy, zostaje na liście z ustawieniami i zmianami atrybutów. */
export async function releaseLayer(layer: GmlLayer) {
  const why = cannotRelease(layer)
  if (why) return notify(why, 'error')
  if (!('path' in layer.origin)) {
    const blob = await storedCopy(layer.id)
    if (!blob) {
      layer.copyOk = false
      return notify(cannotRelease(layer)!, 'error')
    }
    layer.source ??= { size: blob.size }
  }
  // Najpierw trwały zapis stanu, potem zwolnienie: po błędzie zapisu warstwa zostaje wczytana.
  layer.released = true
  if ((await persistLayer(layer)) === undefined && !engine.native) {
    layer.released = false
    return notify('Nie udało się zapisać stanu warstwy w programie; warstwa zostaje w pamięci.', 'error')
  }
  unload(layer)
  notify(`Zwolniono z pamięci: ${layer.name}.`)
}

/** Wczytuje zwolnioną warstwę z jej źródła. */
export async function reloadLayer(layer: GmlLayer) {
  if (layer.status === 'loading' && !layer.released) return
  const src = await sourceOf(layer)
  layer.released = false
  persistLayer(layer)
  if (!src) {
    layer.copyOk = false
    layer.status = 'error'
    layer.error = NO_SOURCE
    return
  }
  await load(layer, src)
  if (layer.status === 'error') notify(`${layer.name}: ${layer.error}`, 'error')
}

/** Nowe źródło warstwy (plik przeniesiony albo usunięty); zmiany nakładane tylko na ten sam plik. */
export async function relinkLayer(layer: GmlLayer) {
  const picked = (await pickSources()).find((p) => /\.(gml|xml)$/i.test(p.name))
  if (!picked) return
  unload(layer)
  layer.released = false
  if ('path' in picked.src) layer.origin = { path: picked.src.path }
  else if ('file' in picked.src) {
    layer.origin = { stored: true }
    await storeCopy(layer, picked.src.file)
  }
  persistLayer(layer)
  await load(layer, picked.src, true)
  if (layer.status === 'error') notify(`${layer.name}: ${layer.error}`, 'error')
  else {
    layer.zoomOnLoad = true
    persistLayer(layer)
  }
}

/** Porzuca zmiany atrybutów, których nie nałożono na zmieniony plik. */
export function discardEdits(layer: GmlLayer) {
  if (!layer.conflict) return
  layer.edits = []
  layer.dirty = false
  layer.source = layer.conflict.size ? layer.conflict : undefined
  layer.conflict = null
  persistLayer(layer)
  notify(`Porzucono zmiany warstwy ${layer.name}.`)
}

/** Nakłada zmiany atrybutów na zmieniony plik (na odpowiedzialność użytkownika). */
export async function applyEditsAnyway(layer: GmlLayer) {
  const idx = layer.index
  if (!layer.conflict || !idx) return
  let failed = 0
  let structural = false
  for (const e of layer.edits) {
    try {
      const label = await replayEdit(layer.doc, e)
      if (Array.isArray(e) && idx.label[e[0]] !== label) {
        idx.label[e[0]] = label!
        gmlHooks.label?.(layer.id, e[0], label!)
      } else if (!Array.isArray(e)) structural = true
    } catch {
      failed++
    }
  }
  layer.index = structural ? await engine.index(layer.doc) : { ...idx }
  if (structural) await refreshGeometry(layer)
  layer.source = layer.conflict.size ? layer.conflict : layer.source
  layer.conflict = null
  persistLayer(layer)
  notify(
    failed
      ? `Nałożono zmiany; ${failed} nie pasowało do obiektów nowej wersji pliku.`
      : `Nałożono zmiany warstwy ${layer.name}.`,
    failed ? 'error' : 'info',
  )
}

const samePath = (a: string, b: string) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase()

export async function exportGml(layer: GmlLayer) {
  const suggested = layer.name.toLowerCase().endsWith('.gml') ? layer.name : `${layer.name}.gml`
  try {
    if (engine.native) {
      const { save } = await import('@tauri-apps/plugin-dialog')
      const path = await save({ defaultPath: suggested, filters: [{ name: GML.name, extensions: GML.extensions }] })
      if (!path) return
      await engine.save(layer.doc, path)
      notify(`Zapisano ${path.split(/[\\/]/).pop()}.`)
      // Zapis do pliku źródłowego: zmiany są już w pliku, a odcisk trzeba wziąć od nowa.
      if ('path' in layer.origin && samePath(layer.origin.path, path)) {
        layer.edits = []
        layer.source = undefined
      }
    } else {
      const name = await saveText(suggested, await engine.xml(layer.doc), GML)
      if (!name) return
      notify(`Zapisano ${name}.`)
    }
    layer.dirty = false
    persistLayer(layer)
  } catch (e) {
    notify(`Nie udało się zapisać: ${e instanceof Error ? e.message : String(e)}`, 'error')
  }
}

export function removeLayer(layer: GmlLayer, ask = true) {
  if (
    ask &&
    layer.dirty &&
    !confirm(`Warstwa ${layer.name} ma zmiany niewyeksportowane do pliku GML. Usunąć ją mimo to?`)
  )
    return
  unload(layer)
  gml.layers = gml.layers.filter((l) => l !== layer)
  if (ui.active?.kind === 'gml' && ui.active.id === layer.id) ui.active = null
  tx('gml', (s) => s.delete(layer.id))
  tx('gmlsrc', (s) => s.delete(layer.id))
}

/** Zmienia atrybut obiektu; zwraca `false`, gdy rdzeń odmówi. Zmiana trafia do historii cofania. */
export async function setGmlProperty(layer: GmlLayer, feature: number, key: string, value: string, recordStep = true): Promise<boolean> {
  let old: string | undefined
  if (recordStep) {
    try {
      old = (await engine.properties(layer.doc, feature)).find(([k]) => k === key)?.[1]
    } catch {
      old = undefined
    }
  }
  try {
    const label = await engine.setProperty(layer.doc, feature, key, value)
    if (layer.index && layer.index.label[feature] !== label) {
      layer.index.label[feature] = label
      layer.index = { ...layer.index }
      gmlHooks.label?.(layer.id, feature, label)
    }
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
    return false
  }
  layer.edits.push([feature, key, value])
  layer.dirty = true
  persistLayer(layer)
  if (recordStep && old !== undefined && old !== value) {
    const id = layer.id
    const apply = async (v: string) => {
      // Warstwa mogła zniknąć albo zostać zwolniona z pamięci od czasu zmiany.
      const l = gml.layers.find((x) => x.id === id)
      if (!l || l.released || l.status !== 'ready') throw new Error(`Warstwa ${layer.name} nie jest wczytana; tej zmiany nie da się cofnąć.`)
      if (!(await setGmlProperty(l, feature, key, v, false))) throw new Error(`Nie udało się zmienić atrybutu ${key}.`)
      l.attrRev++
    }
    record({ label: `atrybut ${key} (${layer.name})`, size: key.length + value.length + old.length + 64, undo: () => apply(old!), redo: () => apply(value) })
  }
  return true
}

// --- Plik projektu ---

export interface ProjectLayer {
  name: string
  text?: string
  path?: string
  visible?: boolean
  hidden?: string[]
  dirty?: boolean
  edits?: Edit[]
  /** Zwolniona z pamięci: po otwarciu projektu zostaje na liście bez wczytywania. */
  released?: boolean
  source?: SourceMark
}

const MAX_PROJECT_TEXT = 30_000_000

/** Opis warstw do pliku projektu: ścieżka (desktop) albo treść, gdy plik jest mały. */
export async function layersForProject(): Promise<ProjectLayer[]> {
  const out: ProjectLayer[] = []
  const tooBig = (l: GmlLayer) =>
    notify(`${l.name} jest za duży, żeby zapisać go w pliku projektu; wczytaj go osobno.`, 'error')
  for (const l of gml.layers) {
    const base = { name: l.name, visible: l.visible, hidden: [...l.hidden], dirty: l.dirty }
    if ('path' in l.origin)
      out.push({ ...base, path: l.origin.path, edits: l.edits, released: l.released || undefined, source: l.source })
    else if (l.released) {
      // Zwolniona: oryginał z kopii w programie i osobno zmiany atrybutów (silnik nie ma dokumentu).
      const blob = await storedCopy(l.id)
      if (!blob) {
        notify(`${l.name}: brak kopii pliku w programie, warstwa nie trafi do pliku projektu.`, 'error')
        continue
      }
      if (blob.size > MAX_PROJECT_TEXT) {
        tooBig(l)
        continue
      }
      out.push({ ...base, text: decodeText(await blob.arrayBuffer()), edits: l.edits, released: true })
    } else if (l.status === 'ready') {
      const text = await engine.xml(l.doc)
      if (text.length <= MAX_PROJECT_TEXT) out.push({ ...base, text })
      else tooBig(l)
    }
  }
  return out
}

/** Zastępuje warstwy warstwami z pliku projektu. */
export function replaceLayers(list: ProjectLayer[]) {
  for (const l of [...gml.layers]) removeLayer(l, false)
  for (const rec of list) {
    const src: GmlSource | null = rec.path ? { path: rec.path } : rec.text !== undefined ? { text: rec.text } : null
    if (!src) continue
    const layer = new GmlLayer(newId(), rec.name, rec.path ? { path: rec.path } : { stored: true })
    layer.visible = rec.visible ?? true
    layer.hidden = rec.hidden ?? []
    layer.dirty = rec.dirty ?? false
    layer.edits = rec.edits ?? []
    layer.released = !!rec.released
    layer.source = rec.source
    gml.layers.push(layer)
    const copy = rec.text !== undefined ? new Blob([rec.text]) : null
    if (copy && rec.released) layer.source = { size: copy.size }
    const stored = copy ? storeCopy(layer, copy) : Promise.resolve()
    persistLayer(layer)
    if (!layer.released) load(layer, src)
    else
      stored.then(
        () => !layer.copyOk && notify(`${layer.name}: nie udało się zapisać kopii pliku w programie.`, 'error'),
      )
  }
}

// --- Punkty ---

/** Wierzchołki obiektu w układzie projektu (np. do przybliżenia). */
export function featureXY(layer: GmlLayer, i: number): XY[] {
  return layer.decoded ? vertices(layer.decoded, i) : []
}

/** Przenosi punkty graniczne EGiB do punktów projektu (numer: część identyfikatora po ostatniej kropce). */
export function boundaryPointsToProject(layer: GmlLayer) {
  const idx = layer.index
  const d = layer.decoded
  if (!idx || !d) return
  const ci = idx.classes.indexOf('EGB_PunktGraniczny')
  const pts: Pt[] = []
  for (let i = 0; i < idx.cls.length; i++) {
    if (idx.cls[i] !== ci) continue
    const p = parts(d, i)[0]
    if (p?.t !== 'point') continue
    pts.push({ id: idx.label[i], x: d.coords[2 * p.c + 1], y: d.coords[2 * p.c], h: null, code: 'PG' })
  }
  if (pts.length === 0) return notify('Warstwa nie ma punktów granicznych.', 'error')
  const fresh = pts.filter((p) => !findPoint(p.id))
  addPoints(fresh)
  notify(
    `Dodano ${fresh.length} punktów granicznych` +
      (pts.length > fresh.length ? `; pominięto ${pts.length - fresh.length} o numerach już istniejących.` : '.'),
  )
}

export async function exportPointsGml() {
  if (project.points.length === 0) return notify('Brak punktów do eksportu.', 'error')
  const text = points_to_gml(
    project.points.map((p) => p.id),
    project.points.flatMap((p) => [p.x, p.y, p.h ?? NaN]),
    project.points.map((p) => p.code),
    epsgOf(project.crs),
    project.precision.coord,
  )
  const name = await saveText('punkty.gml', text, GML)
  if (name) notify(`Zapisano ${project.points.length} pkt do ${name}.`)
}

/** Warstwa GML jako rysunek DXF w układzie projektu (bez ukrytych klas). */
export async function exportLayerDxf(layer: GmlLayer, textHeight: number, scale: number) {
  if (layer.released || layer.status !== 'ready') return notify('Warstwa nie jest wczytana do pamięci.', 'error')
  try {
    const buf = await engine.dxf(layer.doc, epsgOf(project.crs), textHeight, layer.hidden)
    const name = layer.name.replace(/\.(gml|xml)$/i, '') + '.dxf'
    const saved = await saveBytes(name, new Uint8Array(buf), { name: 'Rysunek DXF', extensions: ['dxf'], mime: 'application/dxf' })
    if (saved) {
      const hidden = layer.hidden.length ? `; pominięte ukryte klasy: ${layer.hidden.length}` : ''
      notify(`Zapisano ${layer.name} do ${saved.split(/[\\/]/).pop()} (klasy na osobnych warstwach, opisy dla skali 1:${scale}${hidden}).`)
    }
  } catch (e) {
    notify(`Nie udało się zapisać DXF: ${e instanceof Error ? e.message : String(e)}`, 'error')
  }
}

/** Formaty eksportu warstwy: kod, opis, rozszerzenie (jak `pikieta_formats::EXPORT_FORMATS`). */
export const EXPORT_FORMATS: [string, string, string][] = [
  ['geojson', 'GeoJSON (WGS 84)', 'geojson'],
  ['kml', 'KML (Google Earth, WGS 84)', 'kml'],
  ['gpx', 'GPX (odbiorniki GNSS, WGS 84)', 'gpx'],
  ['csv', 'CSV z geometrią WKT (układ projektu)', 'csv'],
  ['shp', 'Shapefile w ZIP (układ projektu)', 'zip'],
  ['fgb', 'FlatGeobuf (układ projektu)', 'fgb'],
  ['parquet', 'GeoParquet (układ projektu)', 'parquet'],
  ['gpkg', 'GeoPackage (układ projektu, aplikacja desktopowa)', 'gpkg'],
]

/** Zapis warstwy w formacie wymiany (bez ukrytych klas). */
export async function exportLayerAs(layer: GmlLayer, format: string) {
  if (layer.released || layer.status !== 'ready') return notify('Warstwa nie jest wczytana do pamięci.', 'error')
  const f = EXPORT_FORMATS.find(([k]) => k === format)
  if (!f) return
  const base = layer.name.replace(/\.(gml|xml)$/i, '')
  try {
    const buf = await engine.exportAs(layer.doc, format, epsgOf(project.crs), layer.hidden, base)
    const saved = await saveBytes(`${base}.${f[2]}`, new Uint8Array(buf), { name: f[1], extensions: [f[2]], mime: 'application/octet-stream' })
    if (saved) notify(`Zapisano ${layer.name} jako ${f[1]}: ${saved.split(/[\\/]/).pop()}.`)
  } catch (e) {
    notify(`Nie udało się zapisać: ${e instanceof Error ? e.message : String(e)}`, 'error')
  }
}

// --- Edycja geometrii i obiektów ---

/** Po zmianie geometrii albo obiektów: indeks i bufor mapy od nowa. */
export async function refreshGeometry(layer: GmlLayer) {
  layer.index = await engine.index(layer.doc)
  layer.decoded = null
  layer.rendering = null
  layer.renderedEpsg = 0
  await render(layer)
}

const live = (id: string, name: string) => {
  const l = gml.layers.find((x) => x.id === id)
  if (!l || l.released || l.status !== 'ready') throw new Error(`Warstwa ${name} nie jest wczytana; tej zmiany nie da się cofnąć.`)
  return l
}

/** Zapisuje zmianę: dziennik zmian (odtwarzany po wczytaniu), znacznik zmian, kopia w programie. */
function logEdit(layer: GmlLayer, e: Edit) {
  layer.edits.push(e)
  layer.dirty = true
  persistLayer(layer)
}

/** Geometria obiektu jako GeoJSON w układzie projektu (wschód, północ). */
export function featureGeometry(layer: GmlLayer, i: number): Promise<string> {
  return engine.geometry(layer.doc, i, epsgOf(project.crs))
}

/** Nowa geometria obiektu (GeoJSON w układzie projektu); krok cofania. */
export async function setFeatureGeometry(layer: GmlLayer, i: number, geojson: string, recordStep = true): Promise<boolean> {
  const epsg = epsgOf(project.crs)
  let old: string | null = null
  try {
    if (recordStep) old = await engine.geometry(layer.doc, i, epsg).catch(() => null)
    await engine.setGeometry(layer.doc, i, geojson, epsg)
  } catch (e) {
    notify(`Nie udało się zmienić geometrii: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return false
  }
  logEdit(layer, { g: i, geo: geojson, epsg })
  await refreshGeometry(layer)
  if (!recordStep) gmlHooks.geometry?.(layer.id, i, geojson)
  if (recordStep && old !== null && old !== geojson) {
    const id = layer.id
    const was = old
    const apply = async (g: string) => {
      if (!(await setFeatureGeometry(live(id, layer.name), i, g, false))) throw new Error('Nie udało się zmienić geometrii.')
    }
    record({ label: `geometria ${layer.index?.label[i] ?? ''} (${layer.name})`, size: was.length + geojson.length + 64, undo: () => apply(was), redo: () => apply(geojson) })
  }
  return true
}

async function featureOp(layer: GmlLayer, i: number, op: OpEdit['op']): Promise<number | null> {
  try {
    const n = await engine.featureOp(layer.doc, i, op)
    logEdit(layer, { op, f: i })
    await refreshGeometry(layer)
    return n
  } catch (e) {
    notify(`${op === 'copy' ? 'Powielenie' : op === 'delete' ? 'Usunięcie' : 'Przywrócenie'} obiektu nie powiodło się: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return null
  }
}

/** Usuwa obiekty warstwy (krok cofania przywraca je). */
export async function deleteFeatures(layer: GmlLayer, list: number[]) {
  const done: number[] = []
  for (const i of list) if ((await featureOp(layer, i, 'delete')) !== null) done.push(i)
  for (const i of done) gmlSelection.delete(featureKey(layer.id, i))
  if (!done.length) return
  const id = layer.id
  const each = async (op: OpEdit['op']) => {
    const l = live(id, layer.name)
    for (const i of done) if ((await featureOp(l, i, op)) === null) throw new Error('Nie udało się cofnąć zmiany obiektów.')
  }
  record({ label: `usunięcie ${done.length} obiektów (${layer.name})`, size: 64 * done.length, undo: () => each('restore'), redo: () => each('delete') })
  notify(`Usunięto ${done.length} obiektów z warstwy ${layer.name} (Ctrl+Z cofa).`)
}

/** Powiela obiekt; zwraca numer kopii (krok cofania usuwa kopię). */
export async function copyFeature(layer: GmlLayer, i: number, recordStep = true): Promise<number | null> {
  const n = await featureOp(layer, i, 'copy')
  if (n === null || !recordStep) return n
  const id = layer.id
  record({
    label: `nowy obiekt (${layer.name})`,
    size: 128,
    undo: async () => void (await featureOp(live(id, layer.name), n, 'delete')),
    redo: async () => void (await featureOp(live(id, layer.name), n, 'restore')),
  })
  return n
}
