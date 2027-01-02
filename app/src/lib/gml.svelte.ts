// Warstwy wektorowe z plików: GML i pozostałe formaty. Dokument żyje w silniku (Web Worker z WASM albo
// natywny Rust w Tauri), tu jest lekki indeks, uwagi, dziennik zmian i bufor geometrii dla mapy.
import { broken, readForms, type FormRules } from './forms'
import { readLinks, type Link } from './links'
import { convert, gdal as gdalState, gdalInfo, gdalMissing, needsGdal, pickGeodatabase } from './gdal.svelte'
import { coreText, LOCALE, T, decimal } from './i18n'
import { groupOn } from './tree.svelte'
import { gml2021 } from './gml2021/module.svelte'
import { engineLook, readStyle, type LayerStyle } from './style'
import { SvelteSet } from 'svelte/reactivity'
import { epsgOf, type Pt, type XY } from './core'
import { askSides, lacking } from './sides.svelte'
import { engine, type CartoText, type FeatureOp, type FileLayer, type GmlIndex, type GmlIssue, type GmlSource, type Job, type LookReply, type NamedFile } from './gml-engine'
import { decode, parts, vertices, type Decoded } from './gmlbuf'
import { crashedLoads, forgetCrash, gmlMax, guarded, tooBig } from './loadguard'
import { decodeText } from './textdecode'
import { isPolish, note1965 } from './crs'
import { NORTH_FIRST } from './vectorshared'
import { saveBytes, type FileType, saveText } from './files.svelte'
import { note, perfLog } from './perf'
import { forget, record } from './history.svelte'
import { addPoints, closeLayerDoc, findPoint, notify, openLayerDoc, project, ui } from './project.svelte'
import { points_to_gml } from './wasm/pikieta.js'
import { unzipBytes } from './sheets'
import { invoke } from '@tauri-apps/api/core'

export type { GmlIssue } from './gml-engine'

export const GML: FileType = { name: 'GML', extensions: ['gml', 'xml'], mime: 'application/gml+xml' }

/**
 * Skąd warstwa się wczytuje po ponownym uruchomieniu: plik na dysku albo kopia w programie. `file` to nazwa
 * pliku w kopii (bez niej GML), `table` warstwa pliku, `epsg` układ przyjęty dla pliku bez opisu układu.
 */
type Origin = ({ path: string } | { stored: true; file?: string }) & {
  table?: string
  epsg?: number
  /** Plik `.gml` z bryłami miasta: ma tabelę i wysokości, a nie znaki mapy zasadniczej. */
  city?: boolean
  /** Warstwa utworzona w programie. */
  made?: Made
  /** Obiekty pobrane do edycji z usługi WFS (`wfst.svelte.ts`). */
  wfs?: import('./wfst.svelte').WfsOrigin
}
/** Rodzaj geometrii i format nowej warstwy; `path` to plik ostatniego zapisu (komputer). */
export interface Made {
  geometry: DrawKind
  z: boolean
  format: string
  path?: string
}
export type DrawKind = 'Point' | 'LineString' | 'Polygon'

/**
 * Zmiany w warstwie, odtwarzane po kolei po ponownym wczytaniu źródła. Każda ma stały identyfikator obiektu
 * (`id`); numer służy tylko zmianom zapisanym przez starsze wersje i obiektom powielonym wcześniejszą zmianą.
 */
type AttrEdit = [feature: number, key: string, value: string, id?: string]
/** Nowa geometria obiektu (GeoJSON w układzie `epsg`, wschód, północ). */
type GeomEdit = { g: number; geo: string; epsg: number; id?: string }
/** Usunięcie, przywrócenie albo powielenie obiektu (`n`: numer kopii). */
/** Nowe pole klasy. */
type FieldEdit = { field: string; type: string; cls: string }
/** Obiekt narysowany w programie; `n`: jego numer. */
type AddEdit = { op: 'add'; f: -1; id?: undefined; n: number; cls: string; geo: string; epsg: number }
/** Obiekt według standardu z 2021 r. i zamiana jego pola: gotowe wycinki XML (`gml2021/build.ts`). */
type InsertEdit = { op: 'insert'; f: -1; id?: undefined; n: number; xml: string; geo: string; epsg: number }
type PartEdit = { op: 'part'; f: number; id?: string; name: string; before: string[]; xml: string }
type OpEdit = { op: FeatureOp; f: number; id?: string; n?: number; to?: number; toId?: string; tolerance?: number }
export type Edit = AttrEdit | GeomEdit | OpEdit | AddEdit | FieldEdit | InsertEdit | PartEdit
/** Zmiany, które zna tylko moduł danych. */
const needsFull = (e: Edit) => !Array.isArray(e) && 'op' in e && (e.op === 'insert' || e.op === 'part')

const editFeature = (e: Exclude<Edit, FieldEdit>) => (Array.isArray(e) ? e[0] : 'g' in e ? e.g : e.f)
const editId = (e: Edit) => (Array.isArray(e) ? e[3] : 'field' in e ? undefined : e.id)

/**
 * Nakłada zmiany po kolei. Zwraca liczbę zmian, których obiektu nie ma już w źródle albo których nie przyjął silnik.
 * `copies`: numery obiektów dodanych zmianami, dawny → obecny.
 */
export async function replay(doc: string, edits: Edit[], copies = new Map<number, number>()): Promise<number> {
  const ids = [...new Set(edits.flatMap((e) => [editId(e), 'toId' in e ? e.toId : undefined]).filter((x) => x !== undefined))]
  const found = new Map((await engine.find(doc, ids)).map((n, i) => [ids[i], n]))
  let failed = 0
  // Kolejne zmiany tego samego pola (kalkulator) idą do silnika jednym poleceniem.
  let batch: { key: string; values: [number, string][] } = { key: '', values: [] }
  const send = async () => {
    const { key, values } = batch
    batch = { key: '', values: [] }
    if (values.length) failed += (await engine.setMany(doc, key, values).catch(() => ({ failed: values }))).failed.length
  }
  for (const e of edits) {
    if (!Array.isArray(e) || e[1] !== batch.key) await send()
    if (!Array.isArray(e) && 'field' in e) {
      await engine.addField(doc, e.cls, e.field, e.type).catch(() => failed++)
      continue
    }
    if (!Array.isArray(e) && 'op' in e && e.op === 'add') {
      await engine.addFeature(doc, e.cls, e.geo, e.epsg).then((n) => copies.set(e.n, n), () => failed++)
      continue
    }
    if (!Array.isArray(e) && 'op' in e && e.op === 'insert') {
      await engine.insert(doc, e.xml, e.geo, e.epsg).then((n) => copies.set(e.n, n), () => failed++)
      continue
    }
    const [old, id] = [editFeature(e), editId(e)]
    const n = copies.get(old) ?? (id === undefined ? old : found.get(id))
    if (n === null || n === undefined) {
      failed++
      continue
    }
    try {
      if (Array.isArray(e)) {
        batch.key = e[1]
        batch.values.push([n, e[2]])
      } else if ('g' in e) await engine.setGeometry(doc, n, e.geo, e.epsg)
      else if (e.op === 'part') await engine.field(doc, n, e.name, e.before, e.xml)
      else {
        const to = e.to === undefined ? undefined : (copies.get(e.to) ?? (e.toId === undefined ? e.to : found.get(e.toId)))
        if (to === null) throw new Error()
        const r = await engine.featureOp(doc, n, e.op, { to, tolerance: e.tolerance })
        if (e.op === 'copy' && e.n !== undefined) copies.set(e.n, r)
      }
    } catch {
      failed++
    }
  }
  await send()
  return failed
}

/**
 * Odcisk źródła: rozmiar i data zmiany pliku z chwili, gdy powstały zmiany atrybutów.
 * Na zmienionym pliku zmiany trzeba nałożyć świadomie: ktoś mógł poprawić te same obiekty.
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
  /** Etap wczytywania z procentem, np. „Klucze obiektów 40%”. */
  stage = $state('')
  /** Przerywa wczytywanie (tylko aplikacja na komputer). */
  abort: AbortController | null = null
  /** Dokument jest w silniku, który zna wszystkie układy (GML w module startowym zna tylko polskie). */
  full = false
  /** GML w przeglądarce otwarty w module danych, bo ma trafić do GeoPackage albo kafli. */
  tables = false
  /** Opis ostatniego wycinka mapy dużej warstwy. */
  shown = $state.raw<{ matched: number; simplified: number } | null>(null)
  visible = $state(true)
  /** Krycie 0–1 (rysunek; etykiety zostają pełne). */
  opacity = $state(1)
  hidden = $state<string[]>([])
  /** Zmiany atrybutów niewyeksportowane do pliku GML (same zmiany są zapisane w programie). */
  dirty = $state(false)
  status = $state<'loading' | 'ready' | 'error'>('loading')
  /** Zwolniona z pamięci: jest na liście z ustawieniami i zmianami, ale bez dokumentu w silniku. */
  released = $state(false)
  /** Dlaczego program sam nie wczytał warstwy (za duża albo poprzednio zamknęła program). */
  held = $state('')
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
  /** Zmienia się po każdej zmianie wartości, także z tabeli: warstwy powiązane pobierają je od nowa. */
  dataRev = $state(0)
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
  /** Zasięg dużej warstwy w układzie mapy (mniejsze mają go z bufora). */
  extent: number[] | null = null
  /** Prostokąt i piksel ostatniego wycinka. */
  window: { bbox: number[]; res: number } | null = null
  /** Przybliżyć mapę do warstwy po pierwszym narysowaniu (świeżo wczytana). */
  zoomOnLoad = false

  constructor(id: string, name: string, origin: Origin) {
    this.id = id
    this.name = name
    this.origin = origin
  }

  /** Obiekty, których dotyczą zmiany: stałe identyfikatory i numery ze zmian zapisanych bez nich. */
  editedIds = () => [...new Set(this.edits.map(editId).filter((x) => x !== undefined))]
  editedNumbers = () => this.edits.flatMap((e) => ((!Array.isArray(e) && 'field' in e) || editId(e) !== undefined ? [] : [editFeature(e as Exclude<Edit, FieldEdit>)]))

  /** Style użytkownika według klasy obiektów; klasa bez wpisu ma wygląd automatyczny. */
  styles = $state.raw<Record<string, LayerStyle>>({})
  /** Zasady pól według klasy obiektów. */
  forms = $state.raw<Record<string, FormRules>>({})
  /** Powiązania z innymi warstwami i pola z nich dołączone. */
  links = $state.raw<Link[]>([])
  /** Przydział do klas stylu i etykiety z silnika (dużą warstwę opisują wycinki). */
  look: LookReply | null = null
  /** Liczba obiektów ukrytych filtrem i błąd ustawienia stylu. */
  filtered = $state(0)
  lookError = $state('')
  /** Zmienia się po każdym ustawieniu filtra: tabela pobiera wiersze od nowa. */
  lookRev = $state(0)
  /** Wygląd ustawiony w silniku: sama zmiana koloru nie wymaga liczenia. */
  lookKey = ''

  /** Widoczna na mapie: włączona razem ze wszystkimi grupami nad nią. */
  get on() {
    return this.visible && groupOn(`g:${this.id}`)
  }

  /** Warstwa GML: ma identyfikatory `gml:id`, walidację i zapis oryginału bajt w bajt. */
  get isGml() {
    if (this.origin.city) return false
    return 'path' in this.origin ? /\.(gml|xml)$/i.test(this.origin.path) : !this.origin.file
  }

  get count() {
    if (this.index?.counts) return this.index.counts.reduce((a, b) => a + b, 0)
    return (this.index?.cls as number[] | undefined)?.length ?? 0
  }

  get classes(): [string, number][] {
    const idx = this.index
    if (!idx) return []
    if (idx.counts) return idx.classes.map((c, i): [string, number] => [c, idx.counts![i]])
      // Nowa warstwa jest pusta, ale ma klasę i pola.
      .filter(([, n]) => n > 0 || !!this.origin.made)
    const n = new Array(idx.classes.length).fill(0)
    for (const c of idx.cls as number[]) n[c]++
    for (const i of idx.deleted ?? []) n[idx.cls[i]]--
    return idx.classes
      .map((c, i): [string, number] => [c, n[i]])
      .sort((a, b) => classOrder(a[0]) - classOrder(b[0]) || a[0].localeCompare(b[0]))
  }

  get epsg() {
    return this.index?.epsg ?? null
  }

  classOf(i: number) {
    return this.index?.classes[this.index.classes.length === 1 ? 0 : this.index.cls[i]] ?? ''
  }

  /** Dopisuje opis obiektów do rzadkich list dużej warstwy (wycinek mapy, wiersze tabeli). */
  learn(list: Iterable<readonly [i: number, label: string, id: string, geom: number, cls?: number | string[]]>) {
    const x = this.index
    if (!x?.windowed) return
    for (const [i, label, id, geom, cls] of list) {
      x.label[i] = label
      x.id[i] = id
      x.geom[i] = geom
      // Wiersze tabeli mają w tym miejscu wartości pól, a nie numer klasy.
      if (typeof cls === 'number') x.cls[i] = cls
    }
  }
}

/** Stały identyfikator obiektu do dziennika zmian. */
async function idOf(layer: GmlLayer, i: number): Promise<string | undefined> {
  const known = layer.index?.id[i]
  if (known) return known
  const cells = await engine.cells(layer.doc, [i])
  layer.learn(cells)
  return cells[0]?.[2]
}

/** Opis obiektu dużej warstwy, zanim interfejs o niego zapyta. */
export async function describeFeature(layer: GmlLayer, i: number) {
  if (layer.index?.windowed && layer.index.geom[i] === undefined) layer.learn(await engine.cells(layer.doc, [i]))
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
  EGB_DzialkaEwidencyjna: T('Działki'),
  EGB_PunktGraniczny: T('Punkty graniczne'),
  EGB_Budynek: T('Budynki'),
  EGB_KonturUzytkuGruntowego: T('Kontury użytków'),
  EGB_KonturKlasyfikacyjny: T('Kontury klasyfikacyjne'),
  EGB_ObrebEwidencyjny: T('Obręby'),
  EGB_JednostkaEwidencyjna: T('Jednostki ewidencyjne'),
  EGB_Lokal: T('Lokale'),
  EGB_LokalSamodzielny: T('Lokale'),
  EGB_PomieszczeniePrzynalezneDoLokalu: T('Pomieszczenia przynależne'),
  EGB_BlokBudynku: T('Bloki budynków'),
  EGB_ObiektTrwaleZwiazanyZBudynkiem: T('Obiekty związane z budynkami'),
  EGB_JednostkaRejestrowaGruntow: T('Jednostki rejestrowe gruntów'),
  EGB_JednostkaRejestrowaBudynkow: T('Jednostki rejestrowe budynków'),
  EGB_JednostkaRejestrowaLokali: T('Jednostki rejestrowe lokali'),
  EGB_UdzialWeWlasnosci: T('Udziały we własności'),
  EGB_UdzialWeWladaniu: T('Udziały we władaniu'),
  EGB_OsobaFizyczna: T('Osoby fizyczne'),
  EGB_Malzenstwo: T('Małżeństwa'),
  EGB_Instytucja: T('Instytucje'),
  EGB_PodmiotGrupowy: T('Podmioty grupowe'),
  EGB_WspolnotaGruntowa: T('Wspólnoty gruntowe'),
  EGB_AdresNieruchomosci: T('Adresy nieruchomości'),
  EGB_AdresZameldowania: T('Adresy zameldowania'),
  EGB_AdresStalegoPobytu: T('Adresy stałego pobytu'),
  EGB_AdresPodmiotu: T('Adresy podmiotów'),
  EGB_Zmiana: T('Zmiany'),
  EGB_Dokument: T('Dokumenty'),
  EGB_OperatTechniczny: T('Operaty techniczne'),
}
export const className = (c: string) => CLASS_NAMES[c] ?? c

/** Karta widoku warstwy: dane albo styl. */
/** Karta właściwości warstwy: zaznaczony obiekt, warstwa, styl, kontrola danych. */
export const layerTab = $state<{ id: 'object' | 'data' | 'style' | 'check' | 'make' }>({ id: 'data' })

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
  return `${mb < 10 ? decimal(mb.toFixed(1)) : Math.round(mb)} MB`
}

/** Skąd jest warstwa: ścieżka na dysku albo kopia w programie. */
export const sourceText = (l: GmlLayer) => ('path' in l.origin ? l.origin.path : l.origin.made ? T('utworzona w programie') : T('kopia pliku w programie'))

// --- IndexedDB: ustawienia warstw i źródła plików (localStorage jest za mały) ---

interface Meta {
  id: string
  name: string
  visible: boolean
  opacity?: number
  styles?: Record<string, LayerStyle>
  forms?: Record<string, FormRules>
  links?: Link[]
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
    opacity: l.opacity,
    styles: l.styles,
    forms: l.forms,
    links: l.links,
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

/** Kopia plików zapisana w programie; `copyOk` mówi, czy zapis się udał. */
async function storeCopy(layer: GmlLayer, copy: Blob | NamedFile[]) {
  layer.copyOk = (await tx('gmlsrc', (s) => s.put(copy, layer.id))) !== undefined
}

export const storedCopy = (id: string) => tx<Blob | NamedFile[]>('gmlsrc', (s) => s.get(id) as IDBRequest<Blob | NamedFile[]>)
export const copySize = (c: Blob | NamedFile[]) => (Array.isArray(c) ? c.reduce((n, f) => n + f.file.size, 0) : c.size)

// --- Wczytywanie ---

/** Odcisk źródła: rozmiar i data zmiany pliku (z silnika natywnego albo z pliku w przeglądarce). */
function markOf(src: GmlSource, opened: { size?: number; mtime?: number }): SourceMark | undefined {
  if (opened.size !== undefined) return { size: opened.size, mtime: opened.mtime }
  if (!('files' in src)) return undefined
  const [f] = src.files
  return { size: src.files.reduce((n, x) => n + x.file.size, 0), mtime: f.file instanceof File ? f.file.lastModified : undefined }
}

/** Listy dużej warstwy: wypełniane w miarę oglądania. */
const sparse = () => ({ cls: {}, label: {}, id: {}, geom: {}, variant: {}, code: {} })

/** Zadanie wczytywania: postęp do panelu warstwy i możliwość przerwania. */
function jobOf(layer: GmlLayer): Job {
  layer.stage = ''
  layer.abort = engine.native ? new AbortController() : null
  return {
    signal: layer.abort?.signal,
    onprogress: (done, total, stage) => (layer.stage = total ? `${coreText(stage)} ${Math.round((100 * done) / total)}%` : coreText(stage)),
  }
}

/** Warstwa bierze udział w dołączaniu pól, które w przeglądarce zna tylko moduł danych. */
export const joined = (layer: GmlLayer) => gml.layers.some((l) => l.links.some((k) => k.fields.length > 0 && (l === layer || k.layer === layer.id)))

/** GML otwarty w module startowym przechodzi do modułu danych, razem ze zmianami. */
export async function openFull(layer: GmlLayer) {
  const src = await sourceOf(layer)
  if (!src) return notify(T('{0}: brak kopii pliku, więc nie da się go otworzyć w module danych.', layer.name), 'error')
  engine.close(layer.doc)
  layer.decoded = null
  await load(layer, src)
}

const bytesIn = (src: GmlSource) => ('files' in src ? src.files.reduce((n, f) => n + f.file.size, 0) : 0)

/** Dlaczego GML nie zmieści się w pamięci przeglądarki obok wczytanych warstw; `null`, gdy się zmieści. */
function noRoom(src: GmlSource, self?: GmlLayer): string | null {
  const size = bytesIn(src)
  const loaded = gml.layers.reduce((n, l) => (l !== self && l.isGml && l.doc && !l.released ? n + (l.source?.size ?? 0) : n), 0)
  const why = tooBig(size, loaded)
  if (why === 'file')
    return T('Plik ma {0}, a w tej przeglądarce wczyta się GML do {1}. Otwórz go w wersji Pikiety na komputer.', sizeText(size), sizeText(gmlMax))
  if (why === 'total')
    return T('Plik ma {0} i nie zmieści się w pamięci razem z wczytanymi warstwami GML ({1}). Zwolnij z pamięci inną warstwę albo użyj wersji Pikiety na komputer.', sizeText(size), sizeText(loaded))
  return null
}

/** Zostawia warstwę na liście bez wczytywania, z powodem. */
function hold(layer: GmlLayer, why: string) {
  layer.released = true
  layer.held = why
  notify(`${layer.name}: ${why}`, 'error')
  return persistLayer(layer)
}

/** Wczytuje źródło, jeśli się zmieści; ślad na czas wczytywania chroni przed zamykaniem programu w kółko. */
async function load(layer: GmlLayer, src: GmlSource, replaced = false) {
  const why = layer.isGml ? noRoom(src, layer) : null
  if (why) {
    layer.source ??= { size: bytesIn(src) }
    await hold(layer, why)
    return
  }
  layer.held = ''
  await guarded(layer.id, () => loadNow(layer, src, replaced))
}

/**
 * Otwiera źródło w silniku i nakłada zapisane zmiany, gdy źródło się nie zmieniło.
 * `replaced`: nowe źródło wskazane przez użytkownika (zmiany nakładane tylko przy zgodnym odcisku).
 */
async function loadNow(layer: GmlLayer, src: GmlSource, replaced: boolean) {
  layer.status = 'loading'
  layer.conflict = null
  try {
    const t0 = performance.now()
    const { table, epsg } = layer.origin
    layer.full = !isPolish(project.crs) || joined(layer) || layer.tables || (layer.isGml && (gml2021.on || layer.edits.some(needsFull)))
    const open = () => engine.open(src, { full: layer.full, only: table ? [table] : undefined, epsg: epsg ?? epsgOf(project.crs) }, jobOf(layer))
    let opened = await open()
    // GML w układzie spoza polskich (np. 1965) przeliczy tylko moduł z pełną bazą układów.
    if (layer.isGml && !engine.native && !layer.full && opened.index.epsg && !isPolish(`EPSG:${opened.index.epsg}`)) {
      engine.close(opened.id)
      layer.full = true
      opened = await open()
    }
    note('wczytanie i parsowanie warstwy (silnik)', t0)
    if (opened.timing) perfLog(`etapy wczytania warstwy w wątku [ms, MB]: ${JSON.stringify(opened.timing)}`)
    layer.doc = opened.id
    let index = opened.index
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
      if (layer.edits.length) {
        const failed = await replay(opened.id, layer.edits)
        if (failed) notify(T('{0}: nie udało się odtworzyć zmian: {1} z {2}.', layer.name, failed, layer.edits.length), 'error')
        index = await engine.index(opened.id)
      }
      // Odcisk zostaje ten, na którym powstały zmiany; bez zmian (albo bez odcisku) bierzemy nowy.
      if (mark && (!layer.edits.length || !old)) layer.source = mark
    }
    if (index.windowed) Object.assign(index, sparse())
    layer.index = index
    layer.issues = opened.issues
    layer.lookKey = ''
    layer.status = 'ready'
    if (changed)
      notify(
        T('Plik {0} zmienił się od czasu zmian w warstwie ({1}).', layer.name, layer.edits.length) + ' ' +
          T('Nie nałożono ich, bo ktoś mógł poprawić te same obiekty. Wybierz w widoku warstwy, co z nimi zrobić.'),
        'error',
      )
    await render(layer)
  } catch (e) {
    layer.status = 'error'
    layer.error = e instanceof Error ? e.message : String(e)
    // Silnik w WASM po nieudanym przydziale pamięci zgłasza tylko „unreachable”.
    if (bytesIn(src) > 50 * 2 ** 20 && /unreachable|out of memory|allocation/i.test(layer.error))
      layer.error = T('Zabrakło pamięci na ten plik. Odśwież stronę i wczytaj go bez innych warstw albo w wersji Pikiety na komputer.')
  } finally {
    layer.stage = ''
    layer.abort = null
  }
}

/** Źródło z kopii w programie: sam plik to GML, a pliki innych formatów mają nazwy. */
const storedSource = (copy: Blob | NamedFile[]): GmlSource => ({ files: Array.isArray(copy) ? copy : [{ name: 'warstwa.gml', file: copy }] })

/** Źródło warstwy do ponownego wczytania: plik na dysku albo kopia w programie. */
async function sourceOf(layer: GmlLayer): Promise<GmlSource | null> {
  if ('path' in layer.origin) return { path: layer.origin.path }
  const copy = await storedCopy(layer.id)
  return copy ? storedSource(copy) : null
}

/** Działki warstwy EGiB z pliku, bez zmian zrobionych w programie. */
export async function sourceParcels(layer: GmlLayer) {
  const src = await sourceOf(layer)
  if (!src) throw new Error(T('{0}: brak kopii pliku sprzed zmian.', layer.name))
  const why = noRoom(src)
  if (why) throw new Error(why)
  const { id } = await engine.open(src, { full: layer.full, epsg: layer.origin.epsg ?? epsgOf(project.crs) }, jobOf(layer))
  try {
    return await engine.parcels(id)
  } finally {
    engine.close(id)
  }
}

const NO_SOURCE = T('Brak zapisanego źródła warstwy. Wskaż plik albo usuń warstwę.')

const readStyles = (v: Record<string, unknown> | undefined): Record<string, LayerStyle> =>
  Object.fromEntries(Object.entries(v ?? {}).flatMap(([c, s]) => ((s = readStyle(s)), s ? [[c, s as LayerStyle]] : [])))

/** Rodzaj geometrii klasy: 1 punkty, 2 linie, 3 wieloboki (najczęstszy wśród znanych obiektów). */
export function geomKind(layer: GmlLayer, cls: string): number {
  const x = layer.index
  if (!x) return 3
  const c = x.classes.indexOf(cls)
  const n = [0, 0, 0, 0, 0]
  let seen = 0
  for (const k in x.geom) {
    if (x.classes.length > 1 && x.cls[k] !== c) continue
    n[x.geom[k]]++
    if (++seen === 500) break
  }
  const best = n.indexOf(Math.max(n[1], n[2], n[3]), 1)
  return Math.max(n[1], n[2], n[3]) ? best : 3
}

/** Opis wyglądu dla silnika. Klasy, której już nie ma w pliku, silnik by nie przyjął. */
export const looksOf = (layer: GmlLayer, styles: Record<string, LayerStyle>): Record<string, object> =>
  Object.fromEntries(Object.entries(styles).flatMap(([c, s]) => (layer.index?.classes.includes(c) ? [[c, engineLook(s)]] : [])))

/** Ustawia w silniku filtr, klasy stylu i etykiety; nic nie robi, gdy się nie zmieniły. */
async function setLook(layer: GmlLayer) {
  const epsg = epsgOf(project.crs)
  const looks = looksOf(layer, layer.styles)
  const key = Object.keys(looks).length ? `${epsg}${JSON.stringify(looks)}` : ''
  if (key === layer.lookKey) return
  const doc = layer.doc
  try {
    const r = await engine.look(doc, epsg, looks)
    if (layer.doc !== doc) return
    layer.look = r
    layer.filtered = r?.hidden ?? 0
    layer.lookError = ''
  } catch (e) {
    layer.look = null
    layer.filtered = 0
    layer.lookError = e instanceof Error ? e.message : String(e)
  }
  layer.lookKey = key
  layer.window = null
  layer.lookRev++
}

/** Zmienia styl klasy obiektów (`null`: wygląd automatyczny), odświeża mapę i zapisuje. */
export function setLayerStyle(layer: GmlLayer, cls: string, style: LayerStyle | null) {
  const styles = { ...layer.styles }
  if (style) styles[cls] = style
  else delete styles[cls]
  return setLayerStyles(layer, styles)
}

/** Zmienia style wszystkich klas naraz. */
export async function setLayerStyles(layer: GmlLayer, styles: Record<string, LayerStyle>) {
  layer.styles = styles
  const before = layer.lookRev
  await setLook(layer)
  if (layer.index?.windowed && layer.lookRev !== before) await renderWindow(layer)
  else if (layer.decoded) layer.geomRev++
  persistLayer(layer)
}

/** Po zmianie dołączonych pól: przydział do klas stylu, etykiety, tabela i formularz od nowa. */
export async function relook(layer: GmlLayer) {
  if (layer.lookKey) {
    layer.lookKey = ' '
    await setLook(layer)
    if (layer.index?.windowed) await renderWindow(layer)
    else if (layer.decoded) layer.geomRev++
  } else layer.lookRev++
}

/** Po zmianie wartości: klasy stylu i etykiety zmienionych obiektów (silnik ma je już przeliczone). */
async function refreshLook(layer: GmlLayer, list: number[]) {
  if (!layer.lookKey) return
  if (layer.index?.windowed) {
    layer.window = null
    return renderWindow(layer)
  }
  const r = await engine.lookOf(layer.doc, epsgOf(project.crs), list)
  if (!r || !layer.look?.style) return
  r.list?.forEach((n, k) => (layer.look!.style![n] = r.style![k]))
  const labels = new Map(layer.look.labels ?? [])
  for (const [n, t] of r.labels ?? []) labels.set(n, t)
  layer.look.labels = [...labels]
  if (r.vars?.length) {
    const vars = new Map(layer.look.vars ?? [])
    for (const [n, v] of r.vars) vars.set(n, v)
    layer.look.vars = [...vars]
  }
  layer.filtered = r.hidden
  layer.geomRev++
}

/** Geometria w układzie projektu; po zmianie układu wywoływana ponownie. */
export async function render(layer: GmlLayer) {
  if (layer.status !== 'ready' || layer.released || !layer.doc) return
  await setLook(layer)
  if (layer.index?.windowed) return renderWindow(layer)
  if (layer.isGml && !engine.native && !layer.full && !isPolish(project.crs)) {
    const src = await sourceOf(layer)
    if (!src) return notify(T('{0}: brak kopii pliku, warstwa nie przeliczy się do nowego układu.', layer.name), 'error')
    engine.close(layer.doc)
    layer.decoded = null
    return load(layer, src)
  }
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

/** Rysuje warstwę od nowa, gdy zmienił się sposób przeliczania układu. */
export function redraw(layer: GmlLayer) {
  layer.renderedEpsg = 0
  layer.extent = null
  render(layer).catch((e) => notify(`${layer.name}: ${e instanceof Error ? e.message : String(e)}`, 'error'))
}

/** Widok mapy (ustawia App): zasięg i piksel w układzie projektu. */
export const mapView: { get: (() => { extent: number[]; res: number }) | null } = { get: null }

/** Wycinek pobierany z zapasem, żeby małe przesunięcie nie wymagało nowego. */
const MARGIN = 0.4
/** Trwające i następne pobranie wycinka każdej warstwy: najwyżej jedno naraz, liczy się ostatni widok. */
const windows = new Map<string, { again: boolean; abort: AbortController }>()

/** Czy ostatni wycinek wystarcza na widok (obejmuje go i ma podobną dokładność). */
function covers(w: { bbox: number[]; res: number } | null, v: { extent: number[]; res: number }) {
  if (!w) return false
  const [a, b] = [w.bbox, v.extent]
  return a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3] && v.res <= w.res * 1.01 && v.res >= w.res / 1.6
}

/** Geometria widocznej części dużej warstwy. */
async function renderWindow(layer: GmlLayer) {
  const epsg = epsgOf(project.crs)
  if (!layer.extent || layer.renderedEpsg !== epsg) {
    layer.extent = await engine.extent(layer.doc, epsg)
    layer.renderedEpsg = epsg
    layer.window = null
  }
  // Świeżo wczytana warstwa: mapa przybliży się do niej, więc pierwszy wycinek jest dla całego zasięgu.
  const e = layer.extent
  const v = layer.zoomOnLoad && e ? { extent: e, res: Math.max(e[2] - e[0], e[3] - e[1]) / 800 } : mapView.get?.()
  if (!v || (layer.decoded && covers(layer.window, v))) return
  const busy = windows.get(layer.id)
  if (busy) {
    busy.again = true
    busy.abort.abort()
    return
  }
  const doc = layer.doc
  const run = { again: false, abort: new AbortController() }
  windows.set(layer.id, run)
  try {
    const [dx, dy] = [(v.extent[2] - v.extent[0]) * MARGIN, (v.extent[3] - v.extent[1]) * MARGIN]
    const bbox = [v.extent[0] - dx, v.extent[1] - dy, v.extent[2] + dx, v.extent[3] + dy]
    const t0 = performance.now()
    const d = decode(await engine.window(doc, epsg, bbox, v.res, { signal: run.abort.signal }))
    note(`wycinek warstwy (${d.count} obiektów)`, t0)
    if (layer.doc !== doc || epsgOf(project.crs) !== epsg) return
    const info = d.info!
    layer.learn(info.id.flatMap((id, k) => (id ? [[d.nums![k], info.label[k], id, info.geom[k], info.cls[k]] as const] : [])))
    layer.decoded = d
    layer.window = { bbox, res: v.res }
    layer.shown = { matched: info.matched, simplified: info.simplified }
    layer.geomRev++
  } catch (err) {
    // Przerwane przez nowszy widok; inny błąd trafia do panelu warstwy.
    if (!run.abort.signal.aborted) notify(`${layer.name}: ${err instanceof Error ? err.message : String(err)}`, 'error')
  } finally {
    windows.delete(layer.id)
  }
  if (run.again && layer.doc) await renderWindow(layer)
}

/** Po przesunięciu mapy: nowe wycinki dużych warstw. */
export function viewChanged() {
  for (const l of gml.layers) if (l.index?.windowed && l.on && l.status === 'ready' && !l.released && !l.zoomOnLoad) renderWindow(l)
}

const newId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`

/** Wybrany plik: ścieżka w Tauri, plik w przeglądarce. */
export type Picked = { name: string; src: GmlSource }

/** Formaty czytane przez `pikieta-data` (moduł danych). */
export const DATA_EXT = ['obj', 'pikw', 'geojson', 'json', 'kml', 'kmz', 'gpx', 'csv', 'shp', 'fgb', 'gpkg', 'mbtiles', 'pmtiles', 'parquet', 'geoparquet', 'dxf', 'dwg', 'mif', 'tab']
/** Pliki towarzyszące Shapefile i MapInfo: w przeglądarce wybiera się je razem z głównym. */
export const SIDE_EXT = ['dbf', 'prj', 'cpg', 'shx', 'mid', 'dat', 'map', 'id']
export const LAYER_EXT = ['gml', 'xml', ...DATA_EXT, 'zip']

/** Okno wyboru plików warstw; w przeglądarce także pliki towarzyszące. */
async function pickSources(): Promise<Picked[]> {
  if (engine.native) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const gdal = await gdalInfo()
    const paths = await open({
      multiple: true,
      filters: [
        { name: T('Warstwy (GML, GeoPackage, Shapefile, DXF, DWG, GeoJSON, KML, GPX, FlatGeobuf, GeoParquet, MapInfo, CSV z WKT, ZIP)'), extensions: LAYER_EXT },
        { name: GML.name, extensions: GML.extensions },
        { name: 'GeoPackage', extensions: ['gpkg'] },
        { name: 'Shapefile', extensions: ['shp', 'zip'] },
        { name: T('Rysunki DXF i DWG'), extensions: ['dxf', 'dwg'] },
        { name: T('Bryły i powierzchnie 3D (CityGML, CityJSON, OBJ, LandXML)'), extensions: ['gml', 'xml', 'json', 'obj'] },
        ...(gdal ? [{ name: T('Inne, przez GDAL (DGN, OSM, S-57)'), extensions: gdal.vector.filter((e) => e !== 'gdb') }] : []),
      ],
    })
    const list = Array.isArray(paths) ? paths : paths ? [paths] : []
    return list.map((path) => ({ name: path.split(/[\\/]/).pop() ?? path, src: { path } }))
  }
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.accept = [...LAYER_EXT, ...SIDE_EXT].map((e) => `.${e}`).join(',')
    input.onchange = () => resolve([...(input.files ?? [])].map((f) => ({ name: f.name, src: { files: [{ name: f.name, file: f }] } })))
    input.oncancel = () => resolve([])
    input.click()
  })
}

function summary(l: GmlLayer) {
  if (!l.count) return T('{0}: w pliku nie ma obiektów warstwy. Chmurę punktów albo model z archiwum ZIP rozpakuj i wczytaj osobno.', l.name)
  const errors = l.issues.filter((i) => i.severity === 'error').length
  const warnings = l.issues.filter((i) => i.severity === 'warning').length
  const notes = l.isGml ? [] : l.issues.map((i) => i.message)
  return (
    T('{0}: {1} obiektów', l.name, l.count.toLocaleString(LOCALE)) +
    (errors || warnings ? T(', błędy: {0}, ostrzeżenia: {1}.', errors, warnings) : l.isGml ? T(', bez błędów.') : notes.length ? `. ${notes.join('. ')}.` : '.')
  )
}

const ext = (name: string) => name.split('.').pop()?.toLowerCase() ?? ''
const stem = (name: string) => name.replace(/\.[^.\\/]+$/, '')
/** Nazwa warstwy bez rozszerzenia formatu (do nazw zapisywanych plików). */
const baseName = (name: string) => (LAYER_EXT.includes(ext(name)) ? stem(name) : name)

/** Wczytuje pliki warstw (także z archiwum ZIP) jako nowe warstwy, w tle. */
export async function importGml(): Promise<GmlLayer | null> {
  const picked = await pickSources()
  if (picked.length && picked.every((p) => SIDE_EXT.includes(ext(p.name)))) {
    notify(T('Wybierz też główny plik .shp, .tab albo .mif (pozostałe tylko go uzupełniają).'), 'error')
    return null
  }
  return importFiles(picked)
}

export async function importFiles(picked: Picked[], ask = true): Promise<GmlLayer | null> {
  // Na dysku rdzeń sam znajduje pliki obok; przeglądarka zna tylko wskazane, więc prosi o resztę.
  const short = ask ? lacking(picked.filter((p) => 'files' in p.src).map((p) => p.name)) : []
  if (short.length) {
    const more = await askSides(short)
    picked = more ? [...picked, ...more.map((f) => ({ name: f.name, src: { files: [f] } }))] : picked.filter((p) => !short.some((l) => l.name === p.name))
  }
  let last: GmlLayer | null = null
  for (const p of picked) {
    const e = ext(p.name)
    if (SIDE_EXT.includes(e)) continue
    if (e === 'zip') last = (await importZip(p.name, p.src)) ?? last
    else if (e === 'gpkg') last = (await openGpkg(p.name, p.src)) ?? last
    else if (e === 'gml' || e === 'xml') last = (await addLayer(p.name, p.src)) ?? last
    else if (DATA_EXT.includes(e)) last = (await addLayer(p.name, withSides(p, picked))) ?? last
    else if (needsGdal(p.name)) last = (await viaGdal(p)) ?? last
    else notify(T('{0}: nieobsługiwany rodzaj pliku.', p.name), 'error')
  }
  return last
}

/** Plik w formacie dla GDAL: zamiana na GeoPackage i wczytanie wyniku. */
async function viaGdal(p: Picked): Promise<GmlLayer | null> {
  if (!('path' in p.src)) {
    notify(gdalMissing(p.name), 'error')
    return null
  }
  const r = await convert(p.src.path)
  if (!r) return null
  if (r.raster) {
    const { openRasterPath } = await import('./raster.svelte')
    await openRasterPath(r.path)
    return null
  }
  return openGpkg(r.path.split(/[\\/]/).pop() ?? r.path, { path: r.path })
}

/** Geobaza Esri (katalog .gdb), tylko w wersji na komputer. */
export async function importGeodatabase() {
  if (!(await gdalInfo())) {
    gdalState.open = true
    return
  }
  const dir = await pickGeodatabase()
  if (dir) await viaGdal({ name: dir.split(/[\\/]/).pop() ?? dir, src: { path: dir } })
}

/** Plik razem z towarzyszącymi o tej samej nazwie (na dysku rdzeń znajduje je sam). */
function withSides(p: Picked, all: Picked[]): GmlSource {
  if (!('files' in p.src)) return p.src
  const base = stem(p.name).toLowerCase()
  const sides = all.filter((x) => SIDE_EXT.includes(ext(x.name)) && stem(x.name).toLowerCase() === base)
  return { files: [p, ...sides].flatMap((x) => ('files' in x.src ? x.src.files : [])) }
}

// --- GeoPackage: wybór warstw pliku ---

/** Okno wyboru warstw GeoPackage (otwarte, gdy nie `null`). */
export const gpkgDraft = new (class {
  draft = $state.raw<{ name: string; src: GmlSource; layers: FileLayer[] } | null>(null)
})()

/** Otwiera GeoPackage: jedyną warstwę od razu, a z wielu pyta, które. */
export async function openGpkg(name: string, src: GmlSource): Promise<GmlLayer | null> {
  // Z archiwum na komputerze: wszystkie warstwy naraz, jako klasy jednej warstwy.
  if (engine.native && !('path' in src)) return addLayer(name, src)
  try {
    if (!engine.native) notify(T('{0}: czytam plik…', name))
    const layers = (await engine.list(src)).filter((l) => l.count > 0)
    if (!layers.length) notify(T('{0}: w pliku nie ma warstw z geometrią.', name), 'error')
    else if (layers.length === 1) return await addLayer(name, src, layers[0].table)
    else gpkgDraft.draft = { name, src, layers }
  } catch (e) {
    notify(`${name}: ${e instanceof Error ? e.message : String(e)}`, 'error')
  }
  return null
}

/** Wybrane warstwy GeoPackage, każda jako osobna warstwa Pikiety. */
export async function importGpkgLayers(name: string, src: GmlSource, tables: string[]) {
  gpkgDraft.draft = null
  for (const t of tables) await addLayer(`${stem(name)}: ${t}`, src, t)
}

/** Archiwum ZIP: każdy plik warstwy w nim (z towarzyszącymi) jako osobna warstwa. */
async function importZip(name: string, src: GmlSource): Promise<GmlLayer | null> {
  try {
    const bytes =
      'path' in src ? new Uint8Array(await invoke<ArrayBuffer>('raster_read', { path: src.path })) : new Uint8Array(await (src as { files: NamedFile[] }).files[0].file.arrayBuffer())
    const files = await unzipBytes(bytes, (n) => [...LAYER_EXT, ...SIDE_EXT].includes(ext(n)) && ext(n) !== 'zip' && !n.startsWith('__MACOSX/'))
    const list = [...files].map(([n, b]): Picked => {
      const short = n.split('/').pop() ?? n
      return { name: short, src: { files: [{ name: short, file: new Blob([b as BlobPart]) }] } }
    })
    if (list.every((p) => SIDE_EXT.includes(ext(p.name)))) throw new Error(T('w archiwum nie ma plików warstw ({0})', LAYER_EXT.filter((e) => e !== 'zip').join(', ')))
    return await importFiles(list, false)
  } catch (e) {
    notify(`${name}: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return null
  }
}

/** Czy plik `.gml` albo `.xml` to CityGML albo LandXML: deklaracja przestrzeni nazw jest na początku. */
async function isCity(src: GmlSource): Promise<boolean> {
  try {
    if ('path' in src) return /\.(gml|xml)$/i.test(src.path) && (await invoke<boolean>('is_citygml', { path: src.path }))
    return 'files' in src && /citygml|landxml/i.test(await src.files[0].file.slice(0, 8192).text())
  } catch {
    // Nieczytelny plik: powód poda wczytywanie.
    return false
  }
}

/**
 * Plik warstwy urósł (trwa pobieranie do niego): czyta go od nowa, a na mapie do końca zostaje poprzedni stan.
 * `false`, gdy warstwy nie wolno teraz ruszać, bo ma zmiany użytkownika albo nie jest wczytana.
 */
export async function growLayer(layer: GmlLayer): Promise<boolean> {
  const { origin } = layer
  if (!('path' in origin) || !gml.layers.includes(layer) || layer.status !== 'ready' || layer.released || !layer.doc || layer.edits.length) return false
  const src = { path: origin.path }
  const opened = await engine.open(src, { full: layer.full, only: origin.table ? [origin.table] : undefined, epsg: origin.epsg ?? epsgOf(project.crs) })
  // W tym czasie warstwę usunięto, zwolniono albo zaczęto edytować.
  if (!gml.layers.includes(layer) || layer.status !== 'ready' || layer.released || layer.edits.length) {
    engine.close(opened.id)
    return false
  }
  const [doc, was, index] = [layer.doc, layer.index, opened.index]
  if (index.windowed) {
    Object.assign(index, sparse())
    if (was?.windowed) for (const k of ['cls', 'label', 'id', 'geom'] as const) Object.assign(index, { [k]: was[k] })
    else layer.decoded = null
  }
  layer.doc = opened.id
  layer.index = index
  layer.issues = opened.issues
  layer.source = markOf(src, opened)
  layer.extent = null
  layer.renderedEpsg = 0
  layer.lookKey = ' '
  try {
    await render(layer)
  } finally {
    engine.close(doc)
  }
  persistLayer(layer)
  return true
}

/**
 * Dodaje warstwę ze źródła; `table` wybiera warstwę pliku, a bez `show` otwarty panel się nie zmienia.
 * Bez `zoom` mapa zostaje tam, gdzie jest.
 */
export async function addLayer(name: string, src: GmlSource, table?: string, show = true, made?: Made, zoom = true, blank = !!made): Promise<GmlLayer | null> {
  const epsg = epsgOf(project.crs)
  const file = 'files' in src && !['gml', 'xml'].includes(ext(src.files[0].name)) ? src.files[0].name : undefined
  const city = 'text' in src || file ? false : await isCity(src)
  const origin: Origin = { ...('path' in src ? { path: src.path } : { stored: true as const, file: file ?? (city ? name : undefined) }), table, epsg, ...(city ? { city } : {}), ...(made ? { made } : {}) }
  const layer = new GmlLayer(newId(), name, origin)
  // Przed zapisaniem kopii: za duży plik nie trafia ani na listę, ani do pamięci przeglądarki.
  const why = layer.isGml ? noRoom(src) : null
  if (why) {
    notify(`${name}: ${why}`, 'error')
    return null
  }
  layer.zoomOnLoad = zoom
  gml.layers.push(layer)
  if (show) openLayerDoc('gml', layer.id)
  ui.tableTab = layer.id
  if ('files' in src) storeCopy(layer, file || city ? src.files : src.files[0].file)
  if ('text' in src) storeCopy(layer, new Blob([src.text], { type: 'application/gml+xml' }))
  persistLayer(layer)
  await load(layer, src)
  if (layer.status === 'error') {
    notify(`${name}: ${layer.error}`, 'error')
    return null
  }
  // Nowa warstwa do rysowania jest pusta celowo.
  if (layer.count || !blank) notify(summary(layer), layer.issues.some((i) => i.severity === 'error') ? 'error' : 'info')
  const note = note1965(layer.epsg, project.crs)
  if (note) notify(note)
  return layer
}

let listedNow = () => {}
/** Warstwy z poprzedniego razu są już na liście (wczytują się dalej w tle). */
export const layersListed = new Promise<void>((r) => (listedNow = r))

export async function restoreLayers() {
  try {
    await listLayers()
  } finally {
    listedNow()
  }
  await loadListed()
}
async function listLayers() {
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
    layer.opacity = m.opacity ?? 1
    layer.styles = readStyles(m.styles)
    layer.forms = readForms(m.forms)
    layer.links = readLinks(m.links)
    layer.hidden = m.hidden
    layer.dirty = m.dirty
    layer.edits = m.edits ?? []
    layer.released = !!m.released
    layer.source = m.source
    gml.layers.push(layer)
  }
}
async function loadListed() {
  const crashed = await crashedLoads()
  for (const layer of gml.layers)
    if (crashed.has(layer.id) && !layer.released)
      await hold(layer, T('poprzednim razem program zamknął się w trakcie wczytywania tej warstwy, prawdopodobnie z braku pamięci, więc teraz jej nie wczytał.'))
  // Dopiero po zapisie: szybkie ponowne odświeżenie nie może wczytać jej od nowa.
  crashed.forEach(forgetCrash)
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
    const copy = await storedCopy(layer.id)
    layer.copyOk = !!copy
    if (copy && !layer.source) layer.source = { size: copySize(copy) }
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
  layer.extent = null
  layer.window = null
  layer.shown = null
  layer.look = null
  layer.lookKey = ''
  layer.conflict = null
  for (const k of [...gmlSelection]) if (k.startsWith(`${layer.id}:`)) gmlSelection.delete(k)
  delete gmlTableClass[layer.id]
  if (ui.tableTab === layer.id) ui.tableTab = 'points'
}

/** Powód, dla którego warstwy nie da się zwolnić; `null`, gdy można. */
export function cannotRelease(layer: GmlLayer): string | null {
  if (layer.status === 'loading') return T('Warstwa się wczytuje.')
  if (layer.conflict) return T('Najpierw zdecyduj, co zrobić ze zmianami atrybutów.')
  if (!('path' in layer.origin) && !layer.copyOk)
    return T('Przeglądarka nie zapisała kopii pliku. Po zwolnieniu nie dałoby się wczytać warstwy ponownie.')
  return null
}

/** Zwalnia warstwę z pamięci: znika z mapy, zostaje na liście z ustawieniami i zmianami atrybutów. */
export async function releaseLayer(layer: GmlLayer) {
  const why = cannotRelease(layer)
  if (why) return notify(why, 'error')
  if (!('path' in layer.origin)) {
    const copy = await storedCopy(layer.id)
    if (!copy) {
      layer.copyOk = false
      return notify(cannotRelease(layer)!, 'error')
    }
    layer.source ??= { size: copySize(copy) }
  }
  // Najpierw trwały zapis stanu, potem zwolnienie: po błędzie zapisu warstwa zostaje wczytana.
  layer.released = true
  if ((await persistLayer(layer)) === undefined && !engine.native) {
    layer.released = false
    return notify(T('Nie udało się zapisać stanu warstwy w programie; warstwa zostaje w pamięci.'), 'error')
  }
  unload(layer)
  notify(T('Zwolniono z pamięci: {0}.', layer.name))
}

/** Zamyka plik warstwy przed jego podmianą; zmiany są już zapisane albo odrzucone. Potem `reloadLayer`. */
export async function closeForReload(layer: GmlLayer) {
  for (const k of [...gmlSelection]) if (k.startsWith(`${layer.id}:`)) gmlSelection.delete(k)
  forget(layer.id)
  unload(layer)
  layer.edits = []
  layer.dirty = false
  layer.source = undefined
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
  const all = await pickSources()
  const wanted = layer.isGml ? ['gml', 'xml'] : DATA_EXT
  const main = all.find((p) => wanted.includes(ext(p.name)))
  if (!main) {
    if (all.length) notify(T('Wskaż plik w formacie: {0}.', wanted.join(', ')), 'error')
    return
  }
  const src = withSides(main, all)
  unload(layer)
  layer.released = false
  const { table, epsg } = layer.origin
  if ('path' in src) layer.origin = { path: src.path, table, epsg }
  else if ('files' in src) {
    layer.origin = { stored: true, file: layer.isGml ? undefined : main.name, table, epsg }
    await storeCopy(layer, layer.isGml ? src.files[0].file : src.files)
  }
  persistLayer(layer)
  await load(layer, src, true)
  if (layer.status === 'error') notify(`${layer.name}: ${layer.error}`, 'error')
  else {
    layer.zoomOnLoad = true
    persistLayer(layer)
  }
}

/** Plik, z którego jest warstwa zapisana w programie, bez późniejszych zmian. */
export async function originalFile(layer: GmlLayer): Promise<Blob | null> {
  const copy = await storedCopy(layer.id)
  return copy ? (Array.isArray(copy) ? copy[0].file : copy) : null
}

/** Podmienia treść warstwy zapisanej w programie (nowa wersja tych samych danych); zmiany przepadają. */
export async function replaceSource(layer: GmlLayer, files: NamedFile[]) {
  const table = ui.tableTab
  await closeForReload(layer)
  await storeCopy(layer, files)
  await load(layer, { files }, true)
  ui.tableTab = table
  persistLayer(layer)
}

/** Porzuca zmiany atrybutów, których nie nałożono na zmieniony plik. */
export function discardEdits(layer: GmlLayer) {
  if (!layer.conflict) return
  layer.edits = []
  layer.dirty = false
  layer.source = layer.conflict.size ? layer.conflict : undefined
  layer.conflict = null
  persistLayer(layer)
  notify(T('Porzucono zmiany warstwy {0}.', layer.name))
}

/** Nakłada zmiany na zmieniony plik: po stałych identyfikatorach obiektów. */
export async function applyEditsAnyway(layer: GmlLayer) {
  if (!layer.conflict || !layer.index) return
  const failed = await replay(layer.doc, layer.edits)
  await refreshGeometry(layer)
  layer.attrRev++
  layer.source = layer.conflict.size ? layer.conflict : layer.source
  layer.conflict = null
  persistLayer(layer)
  notify(
    failed
      ? T('Nałożono zmiany; {0} z {1} nie pasowało do obiektów nowej wersji pliku.', failed, layer.edits.length)
      : T('Nałożono zmiany warstwy {0}.', layer.name),
    failed ? 'error' : 'info',
  )
}

const samePath = (a: string, b: string) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase()

/** Zapis przeszedł do pliku źródłowego: dziennik zmian jest pusty, odcisk nowy. */
async function savedInPlace(layer: GmlLayer, path: string) {
  layer.edits = []
  layer.dirty = false
  if (layer.isGml) await engine.settle(layer.doc).catch(() => {})
  layer.source = await engine.stamp(path).catch(() => undefined)
}

/** Czy zmiany można zapisać w pliku, z którego jest warstwa. */
export const canSaveSource = (layer: GmlLayer) =>
  engine.native && 'path' in layer.origin && layer.status === 'ready' && !layer.conflict && (layer.isGml || !!layer.index?.saves)

/** Zapisuje zmiany w pliku źródłowym (GML bajt w bajt poza zmianami, GeoPackage w jednej transakcji). */
export async function saveSource(layer: GmlLayer) {
  if (!canSaveSource(layer) || !('path' in layer.origin)) return
  const path = layer.origin.path
  try {
    if (layer.isGml) {
      const now = await engine.stamp(path)
      if (layer.source && !sameSource(layer.source, now)) throw new Error(T('plik zmienił się na dysku od wczytania. Wczytaj warstwę ponownie, żeby nałożyć na niego zmiany'))
      await engine.save(layer.doc, path)
      await savedInPlace(layer, path)
    } else {
      await engine.save(layer.doc)
      await savedInPlace(layer, path)
      // Po zapisie obiekty mają nowe numery: zaznaczenie i kroki cofania wskazywałyby inne.
      for (const k of [...gmlSelection]) if (k.startsWith(`${layer.id}:`)) gmlSelection.delete(k)
      forget(layer.id)
      await refreshGeometry(layer)
      layer.attrRev++
    }
    persistLayer(layer)
    notify(T('Zapisano zmiany w pliku {0}.', path.split(/[\\/]/).pop()))
  } catch (e) {
    notify(T('Nie zapisano zmian: {0}', e instanceof Error ? e.message : String(e)), 'error')
  }
}

export async function exportGml(layer: GmlLayer) {
  const suggested = `${baseName(layer.name)}.gml`
  try {
    if (engine.native && layer.isGml) {
      const { save } = await import('@tauri-apps/plugin-dialog')
      const path = await save({ defaultPath: suggested, filters: [{ name: GML.name, extensions: GML.extensions }] })
      if (!path) return
      await engine.save(layer.doc, path)
      notify(T('Zapisano {0}.', path.split(/[\\/]/).pop()))
      // Zapis do pliku źródłowego: zmiany są już w pliku, a odcisk trzeba wziąć od nowa.
      if ('path' in layer.origin && samePath(layer.origin.path, path)) await savedInPlace(layer, path)
    } else {
      const { bytes, notes } = await engine.exportAs(layer.doc, 'gml', epsgOf(project.crs), [], baseName(layer.name))
      const name = await saveBytes(suggested, bytes, GML)
      if (!name) return
      notify([T('Zapisano {0}.', name), ...notes].join(' '))
    }
    // Dla innych formatów GML to kopia, a nie zapis zmian w źródle.
    if (layer.isGml) layer.dirty = false
    persistLayer(layer)
  } catch (e) {
    notify(T('Nie udało się zapisać: {0}', e instanceof Error ? e.message : String(e)), 'error')
  }
}

export function removeLayer(layer: GmlLayer, ask = true) {
  if (
    ask &&
    layer.dirty &&
    !confirm(T('Warstwa {0} ma zmiany niezapisane w pliku. Usunąć ją mimo to?', layer.name))
  )
    return
  unload(layer)
  gml.layers = gml.layers.filter((l) => l !== layer)
  closeLayerDoc('gml', layer.id)
  tx('gml', (s) => s.delete(layer.id))
  tx('gmlsrc', (s) => s.delete(layer.id))
}

/** Zmienia atrybut obiektu; zwraca `false`, gdy rdzeń odmówi. Zmiana trafia do historii cofania. */
export async function setGmlProperty(layer: GmlLayer, feature: number, key: string, value: string, recordStep = true): Promise<boolean> {
  // Cofanie przywraca każdą dawną wartość, także niezgodną z zasadami.
  const why = recordStep ? broken(layer.forms[layer.classOf(feature)]?.[key], value) : ''
  if (why) {
    notify(T('Pole {0}: {1}.', key, why), 'error')
    return false
  }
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
  layer.edits.push([feature, key, value, await idOf(layer, feature)])
  layer.dataRev++
  refreshLook(layer, [feature])
  layer.dirty = true
  persistLayer(layer)
  if (recordStep && old !== undefined && old !== value) {
    const id = layer.id
    const apply = async (v: string) => {
      // Warstwa mogła zniknąć albo zostać zwolniona z pamięci od czasu zmiany.
      const l = gml.layers.find((x) => x.id === id)
      if (!l || l.released || l.status !== 'ready') throw new Error(T('Warstwa {0} nie jest wczytana; tej zmiany nie da się cofnąć.', layer.name))
      if (!(await setGmlProperty(l, feature, key, v, false))) throw new Error(T('Nie udało się zmienić atrybutu {0}.', key))
      l.attrRev++
    }
    record({ layer: id, label: T('atrybut {0} ({1})', key, layer.name), size: key.length + value.length + old.length + 64, undo: () => apply(old!), redo: () => apply(value) })
  }
  return true
}

// --- Plik projektu ---

export interface ProjectLayer {
  /** Identyfikator z chwili zapisu: miejsce warstwy w drzewie (od wersji 2). */
  id?: string
  name: string
  text?: string
  path?: string
  visible?: boolean
  opacity?: number
  styles?: Record<string, LayerStyle>
  forms?: Record<string, FormRules>
  links?: Link[]
  hidden?: string[]
  dirty?: boolean
  edits?: Edit[]
  city?: boolean
  wfs?: Origin['wfs']
  made?: Made
  /** Zwolniona z pamięci: po otwarciu projektu zostaje na liście bez wczytywania. */
  released?: boolean
  source?: SourceMark
  /** Formaty inne niż GML: pliki źródła (base64), warstwa pliku i układ przyjęty przy wczytaniu. */
  files?: { name: string; data: string | Blob }[]
  table?: string
  epsg?: number
}

const toBase64 = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve((r.result as string).split(',')[1] ?? '')
    r.onerror = () => reject(r.error)
    r.readAsDataURL(b)
  })
const fromBase64 = (s: string) => new Blob([Uint8Array.from(atob(s), (c) => c.charCodeAt(0))])

const MAX_PROJECT_TEXT = 30_000_000

/** Opis warstw do pliku projektu: ścieżka (desktop) albo treść, gdy plik jest mały. */
export async function layersForProject(only = gml.layers): Promise<ProjectLayer[]> {
  const out: ProjectLayer[] = []
  const tooBig = (l: GmlLayer) =>
    notify(T('{0} jest za duży, żeby zapisać go w pliku projektu; wczytaj go osobno.', l.name), 'error')
  for (const l of only) {
    const base = { id: l.id, name: l.name, visible: l.visible, opacity: l.opacity, styles: Object.keys(l.styles).length ? l.styles : undefined, forms: Object.keys(l.forms).length ? l.forms : undefined, links: l.links.length ? l.links : undefined, hidden: [...l.hidden], dirty: l.dirty, table: l.origin.table, epsg: l.isGml ? undefined : l.origin.epsg, city: l.origin.city, made: l.origin.made && { ...l.origin.made, path: undefined }, wfs: l.origin.wfs }
    if ('path' in l.origin)
      out.push({ ...base, path: l.origin.path, edits: l.edits, released: l.released || undefined, source: l.source })
    else if (!l.isGml) {
      // Pliki źródła i dziennik zmian: po otwarciu projektu zmiany odtwarzają się na oryginale.
      const copy = await storedCopy(l.id)
      if (!copy || !Array.isArray(copy)) {
        notify(T('{0}: brak kopii pliku w programie, warstwa nie trafi do pliku projektu.', l.name), 'error')
        continue
      }
      if (copySize(copy) * 1.34 > MAX_PROJECT_TEXT) {
        tooBig(l)
        continue
      }
      const files = await Promise.all(copy.map(async (f) => ({ name: f.name, data: await toBase64(f.file) })))
      out.push({ ...base, files, edits: l.edits, released: l.released || undefined, source: l.source })
    } else if (l.released) {
      // Zwolniona: oryginał z kopii w programie i osobno zmiany atrybutów (silnik nie ma dokumentu).
      const blob = await storedCopy(l.id)
      if (!blob || Array.isArray(blob)) {
        notify(T('{0}: brak kopii pliku w programie, warstwa nie trafi do pliku projektu.', l.name), 'error')
        continue
      }
      if (blob.size > MAX_PROJECT_TEXT) {
        tooBig(l)
        continue
      }
      out.push({ ...base, text: decodeText(await blob.arrayBuffer()), edits: l.edits, released: true })
    } else if (l.status === 'ready') {
      const text = new TextDecoder().decode((await engine.exportAs(l.doc, 'gml', 0, [], l.name)).bytes)
      if (text.length <= MAX_PROJECT_TEXT) out.push({ ...base, text })
      else tooBig(l)
    }
  }
  return out
}

/** Zastępuje warstwy warstwami z pliku projektu; zwraca nowe identyfikatory według tych z pliku. */
export function replaceLayers(list: ProjectLayer[]): Map<string, string> {
  for (const l of [...gml.layers]) removeLayer(l, false)
  return addProjectLayers(list)
}
/** Dodaje warstwy z pliku projektu do obecnych. */
export function addProjectLayers(list: ProjectLayer[]): Map<string, string> {
  const ids = new Map<string, string>()
  for (const rec of list) {
    const { table, epsg } = rec
    const more = { ...(rec.city ? { city: true } : {}), ...(rec.made ? { made: rec.made } : {}), ...(rec.wfs?.url ? { wfs: rec.wfs } : {}) }
    const files = rec.files?.map((f) => ({ name: f.name, file: typeof f.data === 'string' ? fromBase64(f.data) : f.data }))
    const src: GmlSource | null = rec.path ? { path: rec.path } : files?.length ? { files } : rec.text !== undefined ? { text: rec.text } : null
    if (!src) continue
    const origin: Origin = rec.path ? { path: rec.path, table, epsg, ...more } : { stored: true, file: files?.[0].name, table, epsg, ...more }
    const layer = new GmlLayer(newId(), rec.name, origin)
    if (rec.id) ids.set(rec.id, layer.id)
    layer.visible = rec.visible ?? true
    layer.opacity = rec.opacity ?? 1
    layer.styles = readStyles(rec.styles)
    layer.forms = readForms(rec.forms)
    layer.hidden = rec.hidden ?? []
    layer.dirty = rec.dirty ?? false
    layer.edits = rec.edits ?? []
    layer.released = !!rec.released
    layer.source = rec.source
    gml.layers.push(layer)
    const copy = files ?? (rec.text !== undefined ? new Blob([rec.text]) : null)
    if (copy && rec.released) layer.source = { size: copySize(copy) }
    const stored = copy ? storeCopy(layer, copy) : Promise.resolve()
    persistLayer(layer)
    if (!layer.released) load(layer, src)
    else
      stored.then(
        () => !layer.copyOk && notify(T('{0}: nie udało się zapisać kopii pliku w programie.', layer.name), 'error'),
      )
  }
  // Powiązania dopiero teraz: znane są nowe identyfikatory wszystkich warstw.
  for (const rec of list) {
    const layer = rec.links && gml.layers.find((l) => l.id === ids.get(rec.id ?? ''))
    if (!layer) continue
    layer.links = readLinks(rec.links, (id) => ids.get(id))
    persistLayer(layer)
  }
  return ids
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
  if (!idx || !d || idx.windowed) return
  const ci = idx.classes.indexOf('EGB_PunktGraniczny')
  const pts: Pt[] = []
  for (let i = 0; i < layer.count; i++) {
    if (idx.cls[i] !== ci) continue
    const p = parts(d, i)[0]
    if (p?.t !== 'point') continue
    pts.push({ id: idx.label[i], x: d.coords[2 * p.c + 1], y: d.coords[2 * p.c], h: null, code: 'PG' })
  }
  if (pts.length === 0) return notify(T('Warstwa nie ma punktów granicznych.'), 'error')
  const fresh = pts.filter((p) => !findPoint(p.id))
  addPoints(fresh)
  notify(
    T('Dodano {0} punktów granicznych', fresh.length) +
      (pts.length > fresh.length ? T('; pominięto {0} o numerach już istniejących.', pts.length - fresh.length) : '.'),
  )
}

export async function exportPointsGml() {
  if (project.points.length === 0) return notify(T('Brak punktów do eksportu.'), 'error')
  const text = points_to_gml(
    project.points.map((p) => p.id),
    project.points.flatMap((p) => [p.x, p.y, p.h ?? NaN]),
    project.points.map((p) => p.code),
    epsgOf(project.crs),
    project.precision.coord,
    NORTH_FIRST.includes(project.crs),
  )
  const name = await saveText('punkty.gml', text, GML)
  if (name) notify(T('Zapisano {0} pkt do {1}.', project.points.length, name))
}

/** Warstwa GML jako rysunek DXF w układzie projektu (bez ukrytych klas). */
export async function exportLayerDxf(layer: GmlLayer, textHeight: number, scale: number) {
  if (layer.released || layer.status !== 'ready') return notify(T('Warstwa nie jest wczytana do pamięci.'), 'error')
  try {
    const base = baseName(layer.name)
    const { bytes } = await engine.exportAs(layer.doc, 'dxf', epsgOf(project.crs), layer.hidden, base, textHeight)
    const saved = await saveBytes(`${base}.dxf`, bytes, { name: T('Rysunek DXF'), extensions: ['dxf'], mime: 'application/dxf' })
    if (saved) {
      const hidden = layer.hidden.length ? T('; pominięte ukryte klasy: {0}', layer.hidden.length) : ''
      notify(T('Zapisano {0} do {1} (klasy na osobnych warstwach, opisy dla skali 1:{2}{3}).', layer.name, saved.split(/[\\/]/).pop(), scale, hidden))
    }
  } catch (e) {
    notify(T('Nie udało się zapisać DXF: {0}', e instanceof Error ? e.message : String(e)), 'error')
  }
}

/** Formaty eksportu warstwy: kod, opis, rozszerzenie (jak `pikieta_formats::EXPORT_FORMATS`). */
export const EXPORT_FORMATS: [string, string, string][] = [
  ['geojson', 'GeoJSON (WGS 84)', 'geojson'],
  ['kml', 'KML (Google Earth, WGS 84)', 'kml'],
  ['gpx', T('GPX (odbiorniki GNSS, WGS 84)'), 'gpx'],
  ['csv', T('CSV z geometrią WKT (układ projektu)'), 'csv'],
  ['shp', T('Shapefile w ZIP (układ projektu)'), 'zip'],
  ['fgb', T('FlatGeobuf (układ projektu)'), 'fgb'],
  ['parquet', T('GeoParquet (układ projektu)'), 'parquet'],
  ['gpkg', T('GeoPackage (układ projektu)'), 'gpkg'],
  ['mbtiles', T('Kafle wektorowe MBTiles (Web Mercator)'), 'mbtiles'],
  ['pmtiles', T('Kafle wektorowe PMTiles (Web Mercator)'), 'pmtiles'],
  ['obj', T('OBJ (bryły 3D, układ projektu)'), 'obj'],
  ['landxml', T('LandXML (powierzchnie TIN, układ projektu)'), 'xml'],
  ['dxf3d', T('DXF z wysokościami (układ projektu)'), 'dxf'],
]
/** Formaty, które zapisuje tylko moduł danych. */
const TABLE_FORMATS = ['gpkg', 'mbtiles', 'pmtiles']
/** Formaty, które mają sens tylko dla warstwy z wysokościami. */
export const SOLID_FORMATS = ['obj', 'dxf3d', 'landxml']

/** Zapisuje warstwę utworzoną w programie w jej formacie; na komputerze ponownie do tego samego pliku. */
export async function saveMade(layer: GmlLayer) {
  const made = layer.origin.made
  const f = EXPORT_FORMATS.find(([k]) => k === made?.format)
  if (!made || !f) return
  if (!layer.count) return notify(T('Warstwa jest pusta. Najpierw narysuj obiekty.'), 'error')
  try {
    const { bytes, notes } = await engine.exportAs(layer.doc, f[0], epsgOf(project.crs), [], baseName(layer.name))
    let to = engine.native ? made.path : undefined
    if (to) {
      const { writeFile } = await import('@tauri-apps/plugin-fs')
      await writeFile(to, bytes).catch(() => (to = undefined))
    }
    // Po ponownym uruchomieniu okno nie ma już prawa do dawnego pliku: trzeba go wskazać jeszcze raz.
    to ??= (await saveBytes(`${baseName(layer.name)}.${f[2]}`, bytes, { name: f[1], extensions: [f[2]], mime: 'application/octet-stream' })) ?? undefined
    if (!to) return
    layer.origin = { ...layer.origin, made: { ...made, path: engine.native ? to : undefined } }
    layer.dirty = false
    persistLayer(layer)
    notify([T('Zapisano {0}.', to.split(/[\\/]/).pop()), ...notes.map((n) => `${n}.`)].join(' '), notes.length ? 'error' : 'info')
  } catch (e) {
    notify(T('Nie udało się zapisać: {0}', e instanceof Error ? e.message : String(e)), 'error')
  }
}

/** Zapis warstwy w formacie wymiany (bez ukrytych klas). */
export async function exportLayerAs(layer: GmlLayer, format: string) {
  if (layer.released || layer.status !== 'ready') return notify(T('Warstwa nie jest wczytana do pamięci.'), 'error')
  const f = EXPORT_FORMATS.find(([k]) => k === format)
  if (!f) return
  const base = baseName(layer.name)
  if (layer.isGml && !engine.native && !layer.full && TABLE_FORMATS.includes(format)) {
    notify(T('Pobieram moduł zapisu i otwieram w nim warstwę {0}…', layer.name))
    layer.tables = true
    await openFull(layer)
    if ((layer.status as string) !== 'ready' || !layer.full) {
      layer.tables = false
      return
    }
  }
  try {
    const { bytes, notes } = await engine.exportAs(layer.doc, format, epsgOf(project.crs), layer.hidden, base)
    const saved = await saveBytes(`${base}.${f[2]}`, bytes, { name: f[1], extensions: [f[2]], mime: 'application/octet-stream' })
    // Czego format nie pomieścił, widać od razu, a nie po otwarciu pliku u odbiorcy.
    if (saved) notify([T('Zapisano {0} jako {1}: {2}.', layer.name, f[1], saved.split(/[\\/]/).pop()), ...notes.map((n) => `${n}.`)].join(' '), notes.length ? 'error' : 'info')
  } catch (e) {
    notify(T('Nie udało się zapisać: {0}', e instanceof Error ? e.message : String(e)), 'error')
  }
}

// --- Edycja geometrii i obiektów ---

/** Po zmianie geometrii albo obiektów: indeks i bufor mapy od nowa. */
export async function refreshGeometry(layer: GmlLayer) {
  const old = layer.index
  const index = await engine.index(layer.doc)
  if (index.windowed && old?.windowed) Object.assign(index, { cls: old.cls, label: old.label, id: old.id, geom: old.geom, variant: old.variant, code: old.code })
  // Puste listy z silnika są tablicami; rzadkie potrzebują obiektów.
  else if (index.windowed) Object.assign(index, sparse())
  layer.index = index
  layer.window = null
  layer.decoded = null
  layer.rendering = null
  layer.renderedEpsg = 0
  // Obiekty mogły dojść, zniknąć albo zmienić pole powierzchni.
  layer.lookKey = ''
  await render(layer)
}

const live = (id: string, name: string) => {
  const l = gml.layers.find((x) => x.id === id)
  if (!l || l.released || l.status !== 'ready') throw new Error(T('Warstwa {0} nie jest wczytana; tej zmiany nie da się cofnąć.', name))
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

/** Nowa geometria jednego obiektu. */
interface GeomChange {
  layer: GmlLayer
  i: number
  geojson: string
}
/** Zmiany geometrii idą po kolei. */
let editQueue: Promise<unknown> = Promise.resolve()
const why = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Zapisuje geometrie w silniku i dzienniku, a mapę odświeża raz na warstwę. Zwraca dawne geometrie; po błędzie cofa to, co już zmienił. */
async function putGeometries(list: GeomChange[], quiet = false): Promise<GeomChange[]> {
  const epsg = epsgOf(project.crs)
  const old: GeomChange[] = []
  try {
    for (const { layer, i, geojson } of list) {
      // Z wysokościami: cofnięcie ma je przywrócić.
      const was = await engine.geometry(layer.doc, i, epsg, true).catch(() => null)
      const id = await idOf(layer, i)
      const hint = await engine.setGeometry(layer.doc, i, geojson, epsg)
      if (hint && !quiet) notify(hint)
      logEdit(layer, { g: i, geo: geojson, epsg, id })
      if (was !== null) old.push({ layer, i, geojson: was })
    }
  } catch (e) {
    for (const { layer, i, geojson } of old.reverse()) {
      await engine.setGeometry(layer.doc, i, geojson, epsg).then(
        async () => logEdit(layer, { g: i, geo: geojson, epsg, id: await idOf(layer, i) }),
        () => {},
      )
    }
    throw e
  } finally {
    for (const layer of new Set(list.map((x) => x.layer))) await refreshGeometry(layer)
  }
  return old
}

/** Krok cofania dla zmienionych geometrii. */
function recordGeometries(main: GmlLayer, label: string, old: GeomChange[], now: GeomChange[]) {
  const keep = (l: GeomChange[]) => l.map((x) => ({ id: x.layer.id, name: x.layer.name, i: x.i, geojson: x.geojson }))
  const apply = (l: ReturnType<typeof keep>) => {
    const next = editQueue.then(async () => {
      await putGeometries(l.map((x) => ({ layer: live(x.id, x.name), i: x.i, geojson: x.geojson })), true)
      for (const x of l) gmlHooks.geometry?.(x.id, x.i, x.geojson)
    })
    editQueue = next.catch(() => {})
    return next
  }
  const [was, is] = [keep(old), keep(now)]
  record({ layer: main.id, label, size: [...was, ...is].reduce((s, x) => s + x.geojson.length, 64), undo: () => apply(was), redo: () => apply(is) })
}

/** Nowa geometria obiektu (GeoJSON w układzie projektu); krok cofania. */
export async function setFeatureGeometry(layer: GmlLayer, i: number, geojson: string, recordStep = true): Promise<boolean> {
  const now = [{ layer, i, geojson }]
  let old: GeomChange[]
  try {
    old = await putGeometries(now)
  } catch (e) {
    notify(T('Nie udało się zmienić geometrii: {0}', why(e)), 'error')
    return false
  }
  if (!recordStep) gmlHooks.geometry?.(layer.id, i, geojson)
  else if (old.length && old[0].geojson !== geojson) recordGeometries(layer, T('geometria {0} ({1})', layer.index?.label[i] ?? '', layer.name), old, now)
  return true
}

/** Wierzchołki bliżej siebie niż tyle metrów są wspólne. */
const SHARED = 0.002

/**
 * Zmiana geometrii z mapy razem z obiektami, które mają te same wierzchołki (`ui.shared`: w tej warstwie
 * albo we wszystkich widocznych). Zmiany idą po kolei: następna musi widzieć wynik poprzedniej.
 */
export function editGeometry(layer: GmlLayer, i: number, geojson: string): Promise<void> {
  const run = async () => {
    if (ui.shared === 'off') return void (await setFeatureGeometry(layer, i, geojson))
    const now: GeomChange[] = [{ layer, i, geojson }]
    const count = { left: 0, broken: 0, arcs: 0 }
    try {
      const epsg = epsgOf(project.crs)
      const before = await engine.geometry(layer.doc, i, epsg)
      const layers = ui.shared === 'all' ? gml.layers.filter((l) => l === layer || (l.on && l.status === 'ready' && !l.released)) : [layer]
      for (const l of layers) {
        const r = await engine.shared(l.doc, { epsg, feature: l === layer ? i : undefined, before, after: geojson, tolerance: SHARED, hidden: [...l.hidden] })
        now.push(...r.list.map(([n, g]) => ({ layer: l, i: n, geojson: g })))
        count.left += r.left
        count.broken += r.broken
        count.arcs += r.arcs
      }
      const old = await putGeometries(now, now.length > 1)
      const name = T('geometria {0} ({1})', layer.index?.label[i] ?? '', layer.name)
      if (old.length && (now.length > 1 || old[0].geojson !== geojson)) recordGeometries(layer, now.length > 1 ? T('{0} i {1} sąsiednich', name, now.length - 1) : name, old, now)
    } catch (e) {
      gmlHooks.geometry?.(layer.id, i, await engine.geometry(layer.doc, i, epsgOf(project.crs)).catch(() => geojson))
      return notify(T('Nie udało się zmienić geometrii: {0}', why(e)), 'error')
    }
    const notes = [
      now.length > 1 && T('Zmieniono też obiekty o wspólnych wierzchołkach: {0}.', now.length - 1),
      count.arcs && T('W {0} z nich łuki zapisano jako łamane.', count.arcs),
      count.left && T('W {0} obiektach usunięty wierzchołek został, bo łączy inne granice.', count.left),
      count.broken && T('Pominięto {0} obiektów, które ta zmiana by zwinęła.', count.broken),
    ].filter(Boolean)
    if (notes.length) notify(notes.join(' '), count.broken || count.arcs ? 'error' : undefined)
  }
  const next = editQueue.then(run)
  editQueue = next.catch(() => {})
  return next
}

/** Dodaje narysowany obiekt (GeoJSON w układzie projektu, także z wysokościami); zwraca jego numer. */
export async function addFeature(layer: GmlLayer, cls: string, geojson: string): Promise<number | null> {
  let n: number
  try {
    const fresh: Fresh = { cls, geo: geojson }
    if (layer.isGml) Object.assign(fresh, (await import('./gml2021/make.svelte')).compose(layer, cls, geojson))
    n = await putNew(layer, fresh)
  } catch (e) {
    notify(T('Nie udało się dodać obiektu: {0}', e instanceof Error ? e.message : String(e)), 'error')
    return null
  }
  layer.dirty = true
  persistLayer(layer)
  await refreshGeometry(layer)
  layer.attrRev++
  const id = layer.id
  record({
    layer: id,
    label: T('nowy obiekt ({0})', layer.name),
    size: geojson.length + 128,
    undo: async () => void (await featureOp(live(id, layer.name), n, 'delete')),
    redo: async () => void (await featureOp(live(id, layer.name), n, 'restore')),
  })
  return n
}

/** `refresh`: przy wielu obiektach naraz mapę odświeża wywołujący, raz na końcu. */
export async function featureOp(layer: GmlLayer, i: number, op: OpEdit['op'], refresh = true): Promise<number | null> {
  try {
    const id = await idOf(layer, i)
    const n = await engine.featureOp(layer.doc, i, op)
    logEdit(layer, { op, f: i, id, n: op === 'copy' ? n : undefined })
    if (refresh) await refreshGeometry(layer)
    return n
  } catch (e) {
    notify(T('{0} obiektu nie powiodło się: {1}', op === 'copy' ? T('Powielenie') : op === 'delete' ? T('Usunięcie') : T('Przywrócenie'), e instanceof Error ? e.message : String(e)), 'error')
    return null
  }
}

/** Odwrotność operacji z kontroli pliku. */
const REVERSE = { straighten: 'unstraighten', unstraighten: 'straighten', link: 'unlink', unlink: 'link', revert: 'unrevert', unrevert: 'revert', restore: 'delete', delete: 'restore' } as const
export interface Op {
  f: number
  op: keyof typeof REVERSE
  to?: number
  tolerance?: number
}

/** Wykonuje operacje jednym krokiem cofania; zwraca liczbę udanych. */
export async function applyOps(layer: GmlLayer, list: Op[], label: string): Promise<number> {
  const run = async (l: GmlLayer, ops: Op[]) => {
    const done: Op[] = []
    let why = ''
    for (const o of ops) {
      try {
        const [id, toId] = [await idOf(l, o.f), o.to === undefined ? undefined : await idOf(l, o.to)]
        await engine.featureOp(l.doc, o.f, o.op, { to: o.to, tolerance: o.tolerance })
        l.edits.push({ ...o, id, toId })
        done.push(o)
      } catch (e) {
        why ||= e instanceof Error ? e.message : String(e)
      }
    }
    if (done.length) {
      l.dirty = true
      persistLayer(l)
      if (done.some((o) => o.tolerance !== undefined || /revert|restore|delete/.test(o.op))) await refreshGeometry(l)
      l.attrRev++
    }
    return { done, why }
  }
  const { done, why } = await run(layer, list)
  if (why) notify(T('Nie zmieniono {0} obiektów: {1}', list.length - done.length, why), 'error')
  if (!done.length) return 0
  const { id, name } = layer
  const again = async (ops: Op[]) => {
    const r = await run(live(id, name), ops)
    if (r.why) throw new Error(r.why)
  }
  record({
    layer: id,
    label,
    size: 64 * done.length,
    undo: () => again(done.map((o) => ({ ...o, op: REVERSE[o.op] })).reverse()),
    redo: () => again(done),
  })
  return done.length
}

/** Usuwa obiekty warstwy (krok cofania przywraca je). */
/** Pyta, gdy na usuwane obiekty wskazują inne. */
async function mayDelete(layer: GmlLayer, list: number[]): Promise<boolean> {
  const from = await engine.referrers(layer.doc, list).catch(() => [])
  if (!from.length) return true
  const names = from.slice(0, 5).map((i) => `${className(layer.classOf(i))} ${layer.index?.label[i] ?? ''}`.trim())
  return confirm(T('Na usuwane obiekty wskazują inne ({0}): {1}. Po usunięciu ich odwołania będą puste. Usunąć mimo to?', from.length, names.join(', ') + (from.length > 5 ? '…' : '')))
}
export async function deleteFeatures(layer: GmlLayer, list: number[], quiet = false) {
  if (!quiet && layer.isGml && !(await mayDelete(layer, list))) return
  const done: number[] = []
  for (const i of list) if ((await featureOp(layer, i, 'delete', false)) !== null) done.push(i)
  if (!done.length) return
  await refreshGeometry(layer)
  for (const i of done) gmlSelection.delete(featureKey(layer.id, i))
  const id = layer.id
  const each = async (op: OpEdit['op']) => {
    const l = live(id, layer.name)
    let ok = true
    for (const i of done) ok = (await featureOp(l, i, op, false)) !== null && ok
    await refreshGeometry(l)
    if (!ok) throw new Error(T('Nie udało się cofnąć zmiany obiektów.'))
  }
  record({ layer: id, label: T('usunięcie {0} obiektów ({1})', done.length, layer.name), size: 64 * done.length, undo: () => each('restore'), redo: () => each('delete') })
  if (!quiet) notify(T('Usunięto {0} obiektów z warstwy {1} (Ctrl+Z cofa).', done.length, layer.name))
}

/** Powiela obiekt; zwraca numer kopii (krok cofania usuwa kopię). */
export async function copyFeature(layer: GmlLayer, i: number, recordStep = true): Promise<number | null> {
  const n = await featureOp(layer, i, 'copy')
  if (n === null || !recordStep) return n
  const id = layer.id
  record({
    layer: id,
    label: T('nowy obiekt ({0})', layer.name),
    size: 128,
    undo: async () => void (await featureOp(live(id, layer.name), n, 'delete')),
    redo: async () => void (await featureOp(live(id, layer.name), n, 'restore')),
  })
  return n
}

// --- Kalkulator pól ---

/** Zmienia pole wielu obiektów jednym krokiem cofania. Wartości, których pole nie przyjmie, pomija. */
async function setValues(layer: GmlLayer, key: string, list: [number, string, string][]): Promise<{ failed: number[]; why: string }> {
  const r = await engine.setMany(layer.doc, key, list.map(([n, v]) => [n, v]))
  const bad = new Set(r.failed)
  for (const [n, v, id] of list) if (!bad.has(n)) layer.edits.push([n, key, v, id])
  layer.dirty = true
  layer.attrRev++
  if (layer.index?.windowed) {
    layer.window = null
    await renderWindow(layer)
  } else {
    // Etykiety automatyczne i klasy stylu mogły zależeć od pola.
    layer.index = await engine.index(layer.doc)
    if (layer.lookKey) await refreshLook(layer, list.map(([n]) => n))
    else layer.geomRev++
  }
  persistLayer(layer)
  return r
}

export interface Calculation {
  cls: string
  key: string
  expr: string
  /** Typ nowego pola; brak: pole istnieje. */
  type?: string
  /** Tylko te obiekty; brak: wszystkie przechodzące przez filtr. */
  list?: number[]
}

/** Liczy pole z wyrażenia i zapisuje w warstwie; zwraca liczbę zmienionych obiektów. */
export async function calculateField(layer: GmlLayer, c: Calculation): Promise<number> {
  const epsg = epsgOf(project.crs)
  if (c.type) await engine.addField(layer.doc, c.cls, c.key, c.type)
  let r: Awaited<ReturnType<typeof engine.calculate>>
  let out: { failed: number[]; why: string }
  try {
    r = await engine.calculate(layer.doc, c.cls, c.key, c.expr, epsg, c.list)
    if (c.type) layer.edits.push({ field: c.key, type: c.type, cls: c.cls })
    out = await setValues(layer, c.key, r.changes.map(([n, , v, id]) => [n, v, id]))
  } catch (e) {
    // Bez wyniku nowe puste pole byłoby tylko śmieciem.
    if (c.type) await engine.dropField(layer.doc, c.cls, c.key).catch(() => {})
    throw e
  }
  const bad = new Set(out.failed)
  const done = r.changes.filter(([n]) => !bad.has(n))
  const id = layer.id
  const each = (k: 1 | 2) => setValues(live(id, layer.name), c.key, done.map((x) => [x[0], x[k], x[3]]))
  record({
    layer: id,
    label: T('kalkulator: {0} ({1})', c.key, layer.name),
    size: done.reduce((s, x) => s + x[1].length + x[2].length + 32, 64),
    undo: async () => {
      if (!c.type) return void (await each(1))
      const l = live(id, layer.name)
      await engine.dropField(l.doc, c.cls, c.key)
      // Pole i jego wartości były ostatnimi zmianami.
      const own = new Set(done.map((x) => x[3]))
      l.edits = l.edits.filter((e) => !(Array.isArray(e) ? e[1] === c.key && own.has(e[3] ?? '') : 'field' in e && e.field === c.key && e.cls === c.cls))
      l.attrRev++
      l.lookKey = ''
      await refreshGeometry(l)
      persistLayer(l)
    },
    redo: async () => {
      if (c.type) {
        const l = live(id, layer.name)
        await engine.addField(l.doc, c.cls, c.key, c.type)
        l.edits.push({ field: c.key, type: c.type, cls: c.cls })
      }
      await each(2)
    },
  })
  if (out.failed.length) notify(T('Pole {0} nie przyjęło {1} wartości. {2}', c.key, out.failed.length, out.why), 'error')
  return done.length
}

// --- Zmiany wielu obiektów naraz (skrypty) ---

/** Wartości jednego pola: numer i nowa wartość. Zwraca numery, których pole nie przyjęło, i powód. */
export async function fillField(layer: GmlLayer, key: string, list: [number, string][]): Promise<{ failed: number[]; why: string }> {
  const cells = await engine.cells(layer.doc, list.map(([n]) => n))
  const at = new Map<string, number>()
  const all: [number, string, string, string][] = []
  for (const [k, [n, , id, , values]] of cells.entries()) {
    const cls = layer.classOf(n)
    if (!at.has(cls)) at.set(cls, (await engine.fields(layer.doc, cls)).keys.indexOf(key))
    const i = at.get(cls)!
    if (i < 0) throw new Error(T('Warstwa {0} nie ma pola {1}.', layer.name, key))
    if (values[i] !== list[k][1]) all.push([n, values[i], list[k][1], id])
  }
  if (!all.length) return { failed: [], why: '' }
  const r = await setValues(layer, key, all.map(([n, , v, id]) => [n, v, id]))
  const bad = new Set(r.failed)
  const done = all.filter(([n]) => !bad.has(n))
  const id = layer.id
  const each = (k: 1 | 2) => async () => void (await setValues(live(id, layer.name), key, done.map((x) => [x[0], x[k], x[3]])))
  if (done.length) record({ layer: id, label: T('atrybut {0} ({1})', key, layer.name), size: done.reduce((s, x) => s + x[1].length + x[2].length + 32, 64), undo: each(1), redo: each(2) })
  return r
}

/** Nowe pole klasy. */
export async function newField(layer: GmlLayer, cls: string, key: string, type: string) {
  const id = layer.id
  const add = async (l: GmlLayer) => {
    await engine.addField(l.doc, cls, key, type)
    l.edits.push({ field: key, type, cls })
    l.dirty = true
    l.attrRev++
    persistLayer(l)
  }
  await add(layer)
  record({
    layer: id,
    label: T('nowe pole {0} ({1})', key, layer.name),
    size: 128,
    undo: async () => {
      const l = live(id, layer.name)
      await engine.dropField(l.doc, cls, key)
      l.edits = l.edits.filter((e) => Array.isArray(e) || !('field' in e) || e.field !== key || e.cls !== cls)
      l.attrRev++
      persistLayer(l)
    },
    redo: () => add(live(id, layer.name)),
  })
}

/** Nowe obiekty (GeoJSON w układzie projektu); zwraca ich numery. */
export const addFeatures = (layer: GmlLayer, cls: string, list: string[]) => addObjects(layer, list.map((geo) => ({ cls, geo })))

/** Nowy obiekt: klasa z geometrią, a w GML gotowy wycinek XML. */
export interface Fresh {
  cls: string
  geo: string
  xml?: string
}
async function putNew(layer: GmlLayer, { cls, geo, xml }: Fresh): Promise<number> {
  const epsg = epsgOf(project.crs)
  const n = xml === undefined ? await engine.addFeature(layer.doc, cls, geo, epsg) : await engine.insert(layer.doc, xml, geo, epsg)
  layer.edits.push(xml === undefined ? { op: 'add', f: -1, n, cls, geo, epsg } : { op: 'insert', f: -1, n, xml, geo, epsg })
  return n
}

/** Zamienia pole obiektu GML na podane elementy; krok cofania przywraca poprzednie. `redraw`: pole zmienia znak na mapie. */
export async function setPart(layer: GmlLayer, feature: number, name: string, before: string[], xml: string, redraw: boolean, step = true): Promise<boolean> {
  let old: string
  try {
    const r = await engine.field(layer.doc, feature, name, before, xml)
    old = r.old
    logEdit(layer, { op: 'part', f: feature, id: await idOf(layer, feature), name, before, xml })
    if (layer.index && layer.index.label[feature] !== r.label) {
      layer.index.label[feature] = r.label
      layer.index = { ...layer.index }
      gmlHooks.label?.(layer.id, feature, r.label)
    }
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
    return false
  }
  layer.dataRev++
  layer.attrRev++
  if (redraw) await refreshGeometry(layer)
  if (step) {
    const { id, name: title } = layer
    const apply = async (v: string) => {
      if (!(await setPart(live(id, title), feature, name, before, v, redraw, false))) throw new Error(T('Nie udało się zmienić atrybutu {0}.', name))
    }
    record({ layer: id, label: T('atrybut {0} ({1})', name, title), size: xml.length + old.length + 64, undo: () => apply(old), redo: () => apply(xml) })
  }
  return true
}

export async function addObjects(layer: GmlLayer, list: Fresh[]): Promise<number[]> {
  const made: number[] = []
  try {
    for (const f of list) made.push(await putNew(layer, f))
  } finally {
    if (made.length) {
      layer.dirty = true
      persistLayer(layer)
      await refreshGeometry(layer)
      layer.attrRev++
      const id = layer.id
      const each = (op: OpEdit['op']) => async () => {
        const l = live(id, layer.name)
        for (const n of made) await featureOp(l, n, op, false)
        await refreshGeometry(l)
      }
      record({ layer: id, label: T('nowe obiekty: {0} ({1})', made.length, layer.name), size: list.reduce((s, f) => s + f.geo.length + (f.xml?.length ?? 0), 128), undo: each('delete'), redo: each('restore') })
    }
  }
  return made
}
