// Silnik warstw: dokument żyje poza wątkiem interfejsu, a polecenia są te same dla każdego formatu.
// W przeglądarce to Web Worker z WASM, w aplikacji na komputer natywny Rust (komendy Tauri).
// Lista poleceń: `crates/pikieta-engine` (COMMANDS).
import { coreText, T } from './i18n'
import type { Extract } from './pl/wypis'
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { nextJob } from './jobs'

/** Lista po numerze obiektu; dla dużej warstwy rzadka, wypełniana wycinkami i wierszami tabeli. */
export type ByFeature<T> = { [feature: number]: T }

export interface GmlIndex {
  classes: string[]
  /** Indeks klasy dla każdego obiektu. */
  cls: ByFeature<number>
  label: ByFeature<string>
  /** Stały identyfikator: `gml:id`, klucz GeoPackage albo skrót treści. */
  id: ByFeature<string>
  /** 0 brak, 1 punkt, 2 linia, 3 wielobok, 4 wieloczęściowa. */
  geom: ByFeature<number>
  /** Wariant stylu (bity `VARIANT_*`), np. punkt graniczny dokładny lub stabilizowany. */
  variant: ByFeature<number>
  /** Kody znaków umownych mapy zasadniczej (słownik) i numer kodu dla obiektu. */
  codes: string[]
  code: ByFeature<number>
  epsg: number | null
  /** Nazwa układu, gdy nie ma kodu EPSG. */
  crs?: string | null
  /** Błędy geometrii: numer obiektu → opis. */
  errors: Record<string, string>
  /** Usunięte obiekty (numery zostają, obiekty bez geometrii i atrybutów). */
  deleted?: number[]
  /** Liczba numerów obiektów i obiektów klas (GML liczy je z list). */
  count?: number
  counts?: number[]
  /** Mapa dostaje tylko widoczny wycinek, a listy są rzadkie. */
  windowed?: boolean
  /** Obiekty mają wysokości wierzchołków. */
  z?: boolean
  /** Zmiany można zapisać w pliku źródłowym. */
  saves?: boolean
}

export interface LookReply {
  /** Klasa stylu: dla wszystkich numerów obiektów albo dla `list`. */
  style?: number[]
  /** Numer obiektu i etykieta. */
  labels?: [number, string][]
  /** Numer obiektu i właściwości symbolu z danych (`DATA_KEYS`). */
  vars?: [number, (number | string | null)[]][]
  list?: number[]
  /** Liczba obiektów odrzuconych przez filtr. */
  hidden: number
}

export interface GmlIssue {
  severity: 'error' | 'warning' | 'info'
  feature: number | null
  message: string
}

/** Obiekty jednej klasy na drugim końcu atrybutu `key`; etykiety mają tylko pierwsze z listy. */
export interface LinkGroup {
  key: string
  cls: string
  list: number[]
  labels: string[]
}
/** Powiązania obiektu GML: na co wskazuje, co wskazuje na niego i odwołania do obiektów spoza pliku. */
/** Obiekt dodany (a), zmieniony (c) albo usunięty (d) od wczytania pliku. */
export interface HistoryItem {
  i: number
  k: 'a' | 'c' | 'd'
  c: string
  id: string
  l: string
  /** Zmienione pola. */
  f: string[]
}
/** Pole obiektu GML: nazwa, tekst, odwołanie, jednostka i pola obiektu wpisanego w środku. */
export interface SignData {
  p: Record<string, string>
  g: Record<string, [number, number][][]>
}
export interface SignIndex {
  /** Opisy z `PrezentacjaGraficzna`: prezentacja, numer jej etykiety, obiekt, miejsce, treść, justyfikacja, obrót, odnośnik. */
  texts: { f: number; n: number; t: number | null; x: number; y: number; s: string; j: number; a: number; o: [number, number] | null }[]
  /** Obroty symboli [rad] i litery sieci rzędnych. */
  turns: [number, number][]
  nets: [number, string][]
}
export interface ObjectField {
  n: string
  t: string
  h: string | null
  u: string | null
  c: [string, string][] | null
}
export interface FeatureLinks {
  out: LinkGroup[]
  in: LinkGroup[]
  missing: [string, string][]
}

/** Działka ewidencyjna z pliku EGiB; pola w hektarach. */
export interface RegisterParcel {
  /** Numer obiektu w warstwie. */
  i: number
  id: string
  kw: string
  jr: string
  pole: number | null
  uzytki: { ofu: string; ozu: string; ozk: string; pole: number | null }[]
}
export interface ParcelList {
  srs: string | null
  dzialki: RegisterParcel[]
}
export interface ParcelChange {
  rodzaj: string
  przed: RegisterParcel[]
  po: RegisterParcel[]
  roznica: number
  co: string[]
  uwagi: string[]
}
export interface ParcelChanges {
  przed: number
  po: number
  bez_zmian: number
  zmiany: ParcelChange[]
}
/** Tekst kartograficzny (PrezentacjaGraficzna) w układzie mapy. */
export interface CartoText {
  /** Obiekt prezentacji. */
  f: number
  /** Obiekt opisywany albo null. */
  t: number | null
  /** Wschód, północ. */
  x: number
  y: number
  s: string
  /** Justyfikacja 1–9 jak na klawiaturze numerycznej; 0 brak. */
  j: number
  /** Obrót [rad], przeciwnie do ruchu wskazówek zegara od osi wschodniej. */
  a: number
}

export type FieldKind = 'int' | 'real' | 'text' | 'bool' | 'date' | 'datetime' | 'json' | 'blob'
export interface Fields {
  keys: string[]
  kinds: FieldKind[]
  editable: boolean[]
}
/** Wiersz tabeli: numer, etykieta, identyfikator, rodzaj geometrii, wartości w kolejności pól. */
export type Cells = [feature: number, label: string, id: string, geom: number, values: string[]]

export interface NamedFile {
  name: string
  file: Blob
}
/** Źródło warstwy: ścieżka, tekst GML albo pliki (Shapefile razem z towarzyszącymi). */
export type GmlSource = { files: NamedFile[] } | { path: string } | { text: string }

/** Warstwa w pliku z wieloma warstwami (GeoPackage). */
export interface FileLayer {
  table: string
  geom_type: string
  epsg: number
  count: number
}

export interface OpenOptions {
  /** Tylko te warstwy pliku. */
  only?: string[]
  /** Układ przyjęty dla pliku bez opisu układu. */
  epsg?: number
  /** GML w silniku z pełną bazą układów (przeglądarka: moduł danych). */
  full?: boolean
}

export interface Opened {
  id: string
  index: GmlIndex
  issues: GmlIssue[]
  /** Tylko natywnie: rozmiar pliku w bajtach i data zmiany (ms od 1970) do odcisku źródła. */
  size?: number
  mtime?: number
  /** Tylko wątek roboczy: czasy etapów [ms] i pamięć WASM [MB] do pomiarów. */
  timing?: Record<string, number>
}

/** Zgłoszenie kontroli jakości; `at` i `ring` w układzie kontroli (wschód, północ). */
export interface QualityIssue {
  kind: 'id' | 'id-powtorzony' | 'geometria' | 'duplikat' | 'nakladanie' | 'luka'
  severity: 'blad' | 'ostrzezenie'
  feature: number | null
  other: number | null
  text: string
  at: [number, number]
  ring: [number, number][] | null
}

export interface QualityReport {
  checked: number
  idField: string | null
  /** Pola i liczba obiektów z wartością. */
  fields: [string, number][]
  /** Liczba zgłoszeń według rodzaju (także ponad limit listy). */
  counts: [QualityIssue['kind'], number][]
  issues: QualityIssue[]
}

/** Trwające zadanie: postęp i przerwanie. */
export interface Job {
  /** Wykonane, wszystkie (0: nieznane), etap. */
  onprogress?: (done: number, total: number, stage: string) => void
  /** Przerwanie; działa tylko w silniku natywnym. */
  signal?: AbortSignal
}

/** Przekazanie polecenia do silnika: JSON wraca jako wartość, bajty jako `ArrayBuffer`. */
interface Transport {
  native: boolean
  list(src: GmlSource): Promise<FileLayer[]>
  open(src: GmlSource, options: OpenOptions, job?: Job): Promise<Omit<Opened, 'index' | 'issues'>>
  call(id: string, op: string, args: Record<string, unknown>, job?: Job): Promise<unknown>
  close(id: string): void
  correct(blob: Blob | null, etrf89: boolean): Promise<void>
  warm(): Promise<void>
}

function workerTransport(): Transport {
  const worker = new Worker(new URL('./gml.worker.ts', import.meta.url), { type: 'module' })
  let seq = 0
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; job?: Job }>()
  type Answer = { seq: number; ok?: boolean; result?: unknown; error?: string; progress?: [number, number, string] }
  worker.onmessage = (e: MessageEvent<Answer>) => {
    const p = pending.get(e.data.seq)
    if (!p) return
    if (e.data.progress) return p.job?.onprogress?.(...e.data.progress)
    pending.delete(e.data.seq)
    if (e.data.ok) p.resolve(e.data.result)
    else p.reject(new Error(coreText(e.data.error ?? '')))
  }
  const send = <T>(op: string, args: unknown[], job?: Job) =>
    new Promise<T>((resolve, reject) => {
      const n = ++seq
      pending.set(n, { resolve: resolve as (v: unknown) => void, reject, job })
      worker.postMessage({ seq: n, op, args })
    })
  return {
    native: false,
    list: (src) => send('list', [src]),
    open: (src, options, job) => send('open', [src, options], job),
    // JSON zamiast klonowania: tablice ze stanu Svelte (proxy) nie przechodzą do wątku.
    call: (id, op, args, job) => send('call', [id, op, JSON.stringify(args)], job),
    close: (id) => void send('close', [id]),
    correct: (blob, etrf89) => send('correct', [blob, etrf89]),
    warm: () => send('warm', []),
  }
}

function tauriTransport(): Transport {
  const run = async <T>(cmd: string, args: Record<string, unknown>, job?: Job): Promise<T> => {
    const n = nextJob()
    const progress = new Channel<[number, number, string]>()
    progress.onmessage = (m) => job?.onprogress?.(...m)
    const cancel = () => void invoke('engine_cancel', { job: n })
    if (job?.signal?.aborted) throw new Error(T('Przerwano.'))
    job?.signal?.addEventListener('abort', cancel)
    try {
      return await invoke<T>(cmd, { ...args, job: n, progress })
    } catch (e) {
      throw e instanceof Error ? e : new Error(coreText(String(e)))
    } finally {
      job?.signal?.removeEventListener('abort', cancel)
    }
  }
  /** Treść spoza dysku (archiwum ZIP, projekt, usługa): pliki jeden za drugim, nazwy i rozmiary w nagłówku. */
  const openBytes = async (src: Exclude<GmlSource, { path: string }>, options: OpenOptions) => {
    const files = 'text' in src ? [{ name: 'warstwa.gml', file: new Blob([src.text]) }] : src.files
    const meta = { options, files: files.map((f) => [f.name, f.file.size]) }
    const body = new Uint8Array(await new Blob(files.map((f) => f.file)).arrayBuffer())
    return { id: await invoke<string>('engine_open_bytes', body, { headers: { meta: encodeURIComponent(JSON.stringify(meta)) } }) }
  }
  return {
    native: true,
    list: async (src) => ('path' in src ? invoke<FileLayer[]>('engine_list', { path: src.path }) : []),
    open: async (src, options, job) => {
      if (!('path' in src)) return openBytes(src, options)
      const r = await run<{ id: string; size: number; mtime: number | null }>('engine_open', { path: src.path, options }, job)
      return { id: r.id, size: r.size, mtime: r.mtime ?? undefined }
    },
    call: (id, op, args, job) => run('engine_call', { id, op, args }, job),
    close: (id) => void invoke('engine_close', { id }),
    correct: async (blob, etrf89) => invoke('correction_set', new Uint8Array(blob ? await blob.arrayBuffer() : []), { headers: { etrf89: etrf89 ? '1' : '0' } }),
    warm: async () => {},
  }
}

/**
 * Natywny silnik na komputerze. Na Androidzie okno wyboru zwraca adresy `content://`,
 * których natywny odczyt pliku nie obsłuży, więc tam działa wątek roboczy z WASM.
 */
const android = /Android/i.test(navigator.userAgent)
const transport = isTauri() && !android ? tauriTransport() : workerTransport()

const call = <T>(id: string, op: string, args: Record<string, unknown> = {}, job?: Job) => transport.call(id, op, args, job) as Promise<T>
const numbers = async (p: Promise<ArrayBuffer>) => new Uint32Array(await p)

/** Plik z silnika: długość uwag, uwagi (JSON) i treść. */
function fileOf(buf: ArrayBuffer): { bytes: Uint8Array; notes: string[] } {
  const n = new DataView(buf).getUint32(0, true)
  return { bytes: new Uint8Array(buf, 4 + n), notes: (JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as string[]).map(coreText) }
}

/** Nowe geometrie sąsiadów i liczby obiektów: z pozostawionym wierzchołkiem, pominiętych i takich, w których łuki staną się łamanymi. */
export interface SharedChange {
  list: [number, string][]
  left: number
  broken: number
  arcs: number
}

/** Kontrola pliku przed oddaniem; obiekty podane numerami. */
export interface GmlControl {
  /** Obiekt, liczba łuków, liczba okręgów. */
  arcs: [number, number, number][]
  /** Rzędne bez obiektu z najbliższymi obiektami i odległością [m]. */
  heights: { i: number; near: [number, number][] }[]
  /** Budynek, pole z pliku (puste: brak) i pole konturu. */
  areas: [number, string, string][]
  checked: { objects: number; heights: number; buildings: number }
}
/** Wynik kontroli według schematu; błędy tego samego rodzaju w jednym polu są razem. */
export interface Conformity {
  bases: [name: string, checked: number][]
  archived: number
  /** Klasa, pole, rodzaj, wartość, liczba obiektów i numery pierwszych z nich. */
  found: { c: string; f: string; k: 'noclass' | 'unknown' | 'missing' | 'empty' | 'few' | 'many' | 'order' | 'list' | 'type' | 'ref' | 'class' | 'geometry' | 'old'; v: string; n: number; list: number[] }[]
}
/** Operacje na obiekcie; `to` to drugi obiekt powiązania, `tolerance` odchyłka łamanej [m]. */
export type FeatureOp = 'delete' | 'restore' | 'copy' | 'straighten' | 'unstraighten' | 'link' | 'unlink' | 'revert' | 'unrevert'

export const engine = {
  /** Natywny Rust (Tauri): czyta i zapisuje pliki po ścieżkach. */
  native: transport.native,
  /** Siatka korekt układu 1965 (plik z TRANSPOL-u) albo jej brak. */
  correct: (blob: Blob | null, etrf89: boolean) => transport.correct(blob, etrf89),
  /** Pobiera moduł formatów na zapas, przed wyjściem z zasięgu. */
  warm: () => transport.warm(),
  /** Warstwy do wyboru w pliku; pusta lista, gdy format ich nie ma. */
  list: (src: GmlSource) => transport.list(src),
  async open(src: GmlSource, options: OpenOptions = {}, job?: Job): Promise<Opened> {
    const o = await transport.open(src, options, job)
    const [index, issues] = await Promise.all([call<GmlIndex>(o.id, 'index'), call<GmlIssue[]>(o.id, 'issues')])
    return { ...o, index, issues: issues.map((x) => ({ ...x, message: coreText(x.message) })) }
  },
  index: (id: string) => call<GmlIndex>(id, 'index'),
  render: (id: string, epsg: number) => call<ArrayBuffer>(id, 'render', { epsg }),
  /** Obiekty w prostokącie `bbox` (układ mapy) przy pikselu `res`. */
  window: (id: string, epsg: number, bbox: number[], res: number, job?: Job, looks?: Record<string, object>) => call<ArrayBuffer>(id, 'window', { epsg, bbox, res, looks }, job),
  /** Zasięg warstwy albo podanych obiektów w układzie mapy. */
  extent: (id: string, epsg: number, list?: number[]) => call<number[] | null>(id, 'extent', { epsg, list }),
  texts: (id: string, epsg: number) => call<CartoText[]>(id, 'texts', { epsg }),
  fields: (id: string, cls: string) => call<Fields>(id, 'fields', { class: cls }),
  /** Numery obiektów klasy pasujących do szukania, w kolejności sortowania po polu. */
  rows: (id: string, cls: string, q: { search?: string; sort?: string; desc?: boolean }, job?: Job) =>
    numbers(call<ArrayBuffer>(id, 'rows', { class: cls, ...q }, job)),
  cells: (id: string, list: number[]) => call<Cells[]>(id, 'cells', { list }),
  /** Działki z klasoużytkami (GML EGiB) i ich zmiany względem stanu z `parcels`. */
  parcels: (id: string) => call<ParcelList>(id, 'parcels', {}),
  changes: (id: string, old: ParcelList) => call<ParcelChanges>(id, 'changes', { old }),
  links: (id: string, feature: number) => call<FeatureLinks>(id, 'links', { feature }),
  /** Dane działki do wypisu: użytki, podmioty, budynki i otoczenie. */
  extract: (id: string, feature: number) => call<Extract>(id, 'extract', { feature }),
  properties: (id: string, feature: number) => call<[string, string, boolean][]>(id, 'properties', { feature }),
  /** Numery obiektów o stałych identyfikatorach; `null`, gdy obiektu nie ma. */
  find: (id: string, ids: string[]) => call<(number | null)[]>(id, 'find', { ids }),
  /** Zwraca nową etykietę obiektu. */
  setProperty: (id: string, feature: number, key: string, value: string) => call<string>(id, 'set', { feature, key, value }),
  /** Geometria obiektu jako GeoJSON (wschód, północ) w układzie `epsg`. */
  geometry: async (id: string, feature: number, epsg: number, z = false) => JSON.stringify(await call<object>(id, 'geometry', { feature, epsg, z })),
  /** Nowy obiekt klasy z geometrią (GeoJSON, także z wysokościami) i pustymi atrybutami; zwraca numer. */
  addFeature: (id: string, cls: string, geojson: string, epsg: number) => call<number>(id, 'add', { class: cls, geojson, epsg }),
  /** Geometria z wysokościami dla widoku 3D (`scene/solid.ts`). */
  solid: (id: string, epsg: number, bbox: number[], hidden: string[]) => call<ArrayBuffer>(id, 'solid', { epsg, bbox, hidden }),
  /** Zwraca uwagę dla użytkownika (np. o wysokościach nowych wierzchołków) albo pusty tekst. */
  setGeometry: (id: string, feature: number, geojson: string, epsg: number) => call<string>(id, 'setGeometry', { feature, geojson, epsg }),
  /** Usunięcie, przywrócenie albo powielenie obiektu; zwraca numer obiektu (kopii przy powieleniu). */
  featureOp: (id: string, feature: number, op: FeatureOp, more: { to?: number; tolerance?: number } = {}) => call<number>(id, 'feature', { feature, op, ...more }),
  /** Obiekt według standardu z 2021 r.: pola do formularza, wstawienie i zamiana pola (wycinki XML z `gml2021/build.ts`). */
  /** Obiekty spoza listy, które na nią wskazują. */
  referrers: (id: string, list: number[]) => call<number[]>(id, 'referrers', { list }),
  /** Odwołania do usuniętych obiektów: obiekt, pole, treść. */
  dangling: (id: string) => call<[number, string, string][]>(id, 'dangling', {}),
  /** Dane do znaków umownych (`gml2021/signs.ts`): atrybuty i geometrie pomocnicze obiektów, opisy z pliku. */
  signs: (id: string, epsg: number, list: number[], fields: string[], shapes: string[]) => call<(SignData | null)[]>(id, 'signs', { epsg, list, fields, shapes }),
  signIndex: (id: string, epsg: number) => call<SignIndex>(id, 'signIndex', { epsg }),
  /** Pola `etykieta` prezentacji po przesunięciu opisu `n`; `at` null: bez niego. */
  movedLabel: (id: string, epsg: number, feature: number, n: number, at: [number, number] | null, turn: number) => call<string>(id, 'movedLabel', { epsg, feature, n, at, turn }),
  filePoints: (id: string, epsg: number, points: number[]) => call<{ srs: string; pos: string[] }>(id, 'filePoints', { epsg, points }),
  /** Obiekty GESUT najbliższe rzędnej: numer i odległość. */
  hosts: (id: string, feature: number) => call<[number, number][]>(id, 'hosts', { feature }),
  byPlace: (id: string, feature: number, classes: string[], tolerance: number) => call<number[]>(id, 'byPlace', { feature, classes, tolerance }),
  history: (id: string) => call<HistoryItem[]>(id, 'history', {}),
  versions: (id: string, work: { at: string; survey: string; archive: boolean; only: boolean }) => call<ArrayBuffer>(id, 'versions', work),
  settle: (id: string) => call<null>(id, 'settle', {}),
  object: (id: string, feature: number) => call<{ ns: string | null; fields: ObjectField[] }>(id, 'object', { feature }),
  insert: (id: string, xml: string, geojson: string, epsg: number) => call<number>(id, 'insert', { xml, geojson, epsg }),
  field: (id: string, feature: number, name: string, before: string[], xml: string) => call<{ old: string; label: string }>(id, 'field', { feature, name, before, xml }),
  control: (id: string) => call<GmlControl>(id, 'control'),
  /** Zgodność z opisem standardu baz z 2021 r. (`gml2021/standard.json`). */
  conform: (id: string, standard: object) => call<Conformity>(id, 'conform', { standard }),
  /**
   * Warstwa jako plik: `gml` (dla GML oryginał ze zmianami), `dxf` albo format wymiany; `epsg` to układ
   * projektu, `hidden` klasy do pominięcia.
   */
  exportAs: async (id: string, format: string, epsg: number, hidden: string[], name: string, textHeight = 1, job?: Job, z = false) =>
    fileOf(await call<ArrayBuffer>(id, 'export', { format, epsg, hidden, name, textHeight, z }, job)),
  /** Obiekty klasy dla narzędzi analizy: FlatGeobuf w układzie `epsg`, z filtrem warstwy; `list` ogranicza do podanych. */
  features: async (id: string, cls: string, epsg: number, list?: number[]) => new Uint8Array(await call<ArrayBuffer>(id, 'features', { class: cls, epsg, list })),
  /** Kontrola jakości wieloboków (działek) w układzie `epsg`. */
  quality: (id: string, epsg: number, hidden: string[], tolerance: number) => call<QualityReport>(id, 'quality', { epsg, hidden, tolerance }),
  /** Numery obiektów stykających się z obiektami `selected`. */
  /** Zmiana `before` na `after` przeniesiona na obiekty ze wspólnymi wierzchołkami; niczego nie zapisuje. */
  shared: (id: string, a: { epsg: number; feature?: number; before: string; after: string; tolerance: number; hidden: string[] }) => call<SharedChange>(id, 'shared', a),
  neighbours: (id: string, epsg: number, selected: number[], tolerance: number) =>
    call<number[]>(id, 'neighbours', { epsg, selected, tolerance }),
  /** Ustawia wygląd (`looks`) i podaje klasy stylu oraz etykiety; z `list` tylko dla podanych obiektów. */
  look: (id: string, epsg: number, looks: Record<string, object>, job?: Job) => call<LookReply | null>(id, 'look', { epsg, looks }, job),
  /** Wygląd policzony na bok, bez zmiany tego z ekranu. */
  lookAside: (id: string, epsg: number, looks: Record<string, object>) => call<LookReply | null>(id, 'look', { epsg, looks, aside: true }),
  lookOf: (id: string, epsg: number, list: number[]) => call<LookReply | null>(id, 'look', { epsg, list }),
  /** Sprawdza wyrażenie: pola, których warstwa nie ma, i wynik dla pierwszego obiektu. */
  check: (id: string, cls: string, expr: string, epsg: number) => call<{ missing: string[]; sample: string | null }>(id, 'check', { class: cls, expr, epsg }),
  /** Numery obiektów klasy, które spełniają warunek. */
  matching: (id: string, cls: string, expr: string, epsg: number) => numbers(call<ArrayBuffer>(id, 'matching', { class: cls, expr, epsg })),
  /** Numery obiektów w kolejności, w jakiej daje je `features`. */
  numbers: (id: string, cls: string) => numbers(call<ArrayBuffer>(id, 'numbers', { class: cls })),
  /** Tabela do dołączenia w innej warstwie: `[klucz, wartości]` i liczba powtórzonych kluczy. */
  lookup: (id: string, cls: string, key: string, fields: string[]) => call<{ rows: [string, unknown[]][]; repeated: number }>(id, 'lookup', { class: cls, key, fields }),
  /** Zastępuje dołączone pola; dla każdego złączenia zwraca liczbę dopasowanych i wszystkich obiektów. */
  join: (id: string, joins: object[]) => call<[number, number][]>(id, 'join', { joins }),
  distinct: (id: string, cls: string, expr: string, epsg: number) => call<{ values: [string, number][]; total: number }>(id, 'distinct', { class: cls, expr, epsg }),
  /** Suma wyrażenia `sum` dla każdej wartości `expr`: wartość, liczba obiektów, suma. */
  totals: (id: string, cls: string, expr: string, sum: string, epsg: number) => call<{ values: [string, number, number][]; total: number }>(id, 'distinct', { class: cls, expr, sum, epsg }),
  breaks: (id: string, cls: string, expr: string, epsg: number, method: string, n: number) =>
    call<{ breaks: number[]; counts: number[]; count: number; skipped: number }>(id, 'breaks', { class: cls, expr, epsg, method, n }),
  /** Nowe wartości pola: numer, było, będzie, identyfikator. Niczego nie zapisuje. */
  calculate: (id: string, cls: string, key: string, expr: string, epsg: number, list?: number[], job?: Job) =>
    call<{ changes: [number, string, string, string][]; seen: number }>(id, 'calculate', { class: cls, key, expr, epsg, list }, job),
  setMany: (id: string, key: string, values: [number, string][], job?: Job) => call<{ failed: number[]; why: string }>(id, 'setMany', { key, values }, job),
  addField: (id: string, cls: string, name: string, type: string) => call<null>(id, 'addField', { class: cls, name, type }),
  dropField: (id: string, cls: string, name: string) => call<null>(id, 'dropField', { class: cls, name }),
  /** Tylko natywnie: zapis zmian w pliku źródłowym; GML także do pliku `path`. */
  save: (id: string, path?: string, job?: Job) => call<null>(id, 'save', { path }, job),
  /** Tylko natywnie: rozmiar i data zmiany pliku. */
  async stamp(path: string): Promise<{ size: number; mtime?: number }> {
    const [size, mtime] = await invoke<[number, number | null]>('engine_stamp', { path })
    return { size, mtime: mtime ?? undefined }
  },
  close: (id: string) => transport.close(id),
}
