// Silnik rastrów i chmur punktów: w przeglądarce osobny wątek roboczy z WASM, w aplikacji na komputer
// natywny Rust. Lista poleceń: `GRID_COMMANDS` w `crates/pikieta-engine`.
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { coreText, T } from './i18n'
import type { Job } from './gml-engine'
import { request } from './net.svelte'
import { nextJob } from './jobs'

export interface RasterBand {
  type: string
  nodata: number | null
  name: string | null
}
export interface RasterInfo {
  kind: 'raster'
  width: number
  height: number
  bands: RasterBand[]
  epsg: number | null
  crs: string | null
  /** Plik nie podaje układu; można go zmienić. */
  assumed: boolean
  extent: number[]
  cell: [number, number]
  overviews: number
  palette: boolean
  alpha: number | null
  format: string
}
export interface CloudInfo {
  kind: 'cloud'
  count: number
  epsg: number | null
  crs: string | null
  assumed: boolean
  extent: number[]
  z: [number, number]
  density: number
  format: string
  /** Podgląd to próbka: plik bez indeksu przestrzennego ma więcej punktów. */
  sampled: boolean
  classes: [number, number][]
  rgb: boolean
  heights: [number, number] | null
  intensities: [number, number] | null
  /** Wysokość nad gruntem i zmiana między pomiarami, gdy plik je ma (wynik obróbki). */
  above: [number, number] | null
  change: [number, number] | null
  /** Współrzędne bliskie zera: chmurę trzeba ustawić na mapie. */
  local: boolean
  place: Place
}
/** Położenie chmury albo modelu 3D w układzie warstwy: przesunięcie (wschód, północ, wysokość), obrót w prawo [g], skala. */
export interface Place {
  at: [number, number, number]
  turn: number
  scale: number
  /** Pochylenie wokół osi x i y pliku [g]. */
  tilt?: [number, number]
  /** Oś Y pliku pionowa (glTF); inaczej Z. */
  yUp: boolean
}
export interface ModelInfo {
  kind: 'model'
  epsg: number | null
  crs: string | null
  assumed: boolean
  extent: number[]
  z: [number, number]
  faces: number
  vertices: number
  textures: number
  colors: boolean
  format: string
  notes: string[]
  /** Współrzędne bliskie zera: model trzeba ustawić na mapie. */
  local: boolean
  place: Place
}
/** Model dla sceny 3D: trójkąty od `origin`, części z barwą i obrazem tekstury. */
export interface ModelScene {
  origin: [number, number, number]
  position: Float32Array
  uv: Float32Array | null
  color: Uint8Array | null
  index: Uint32Array
  parts: { start: number; count: number; color: [number, number, number, number]; image: number | null }[]
  images: Blob[]
}
/** Skan do kalibracji: obraz w pikselach. */
export interface ScanInfo {
  kind: 'scan'
  width: number
  height: number
  bands: number
}
export type GridInfo = RasterInfo | CloudInfo | ModelInfo

export type GridSource = { path: string } | { url: string } | { blob: Blob } | { files: { name: string; file: Blob }[] }

/** Wejście narzędzia analizy: warstwa z silnika (`doc`, tylko natywnie) albo kolejny z plików. */
export interface ToolCall {
  params: Record<string, unknown>
  epsg: number
  layers: { param: string; name: string; doc?: string; class?: string; list?: number[] }[]
  rasters: { param: string; name: string; id: string }[]
  /** Ścieżka wyniku rastrowego (tylko komputer). */
  out?: string
  /** Gdy plik `out` istnieje, silnik dobiera wolną nazwę i podaje ją w `path`. */
  fresh?: boolean
  /** Zamiast warstwy: pozycje wybranych obiektów wejścia (u32), tylko narzędzie „wybierz”. */
  pick?: boolean
  /** Model użytkownika zamiast narzędzia z rejestru. */
  model?: object
}
export interface ToolResult {
  ext: string
  name: string
  count: number
  notes: string[]
  path?: string | null
  bytes: Uint8Array
}

interface Transport {
  open(name: string, src: GridSource, options: object): Promise<string>
  call(ids: string[], op: string, args: object, many: boolean): Promise<unknown>
  tool(name: string, args: ToolCall, files: Uint8Array[], job?: Job): Promise<unknown>
  close(id: string): void
  correct(blob: Blob | null, etrf89: boolean): Promise<unknown>
}

function workerTransport(): Transport {
  let worker: Worker | null = null
  let grid: { blob: Blob; etrf89: boolean } | null = null
  let seq = 0
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  const start = () => {
    const w = new Worker(new URL('./grid.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<{ seq: number; ok: boolean; result?: unknown; error?: string }>) => {
      const p = pending.get(e.data.seq)
      pending.delete(e.data.seq)
      if (e.data.ok) p?.resolve(e.data.result)
      else p?.reject(new Error(coreText(e.data.error ?? '')))
    }
    // Modułu nie udało się pobrać: wszystkie zadania kończą się błędem, a następne próbuje od nowa.
    w.onerror = () => {
      worker = null
      for (const p of pending.values()) p.reject(new Error(T('Nie udało się pobrać modułu rastrów. Sprawdź połączenie.')))
      pending.clear()
    }
    return w
  }
  const send = (op: string, args: unknown[]) =>
    new Promise<unknown>((resolve, reject) => {
      const n = ++seq
      pending.set(n, { resolve, reject })
      if (!worker) {
        worker = start()
        // Odpowiedź o tym numerze nikogo nie obchodzi: treść pliku sprawdził już moduł układów.
        if (grid && op !== 'correct') worker.postMessage({ seq: -1, op: 'correct', args: [grid.blob, grid.etrf89] })
      }
      worker.postMessage({ seq: n, op, args })
    })
  return {
    open: (name, src, options) => send('open', [name, src, JSON.stringify(options)]) as Promise<string>,
    call: (ids, op, args, many) => (many ? send('callMany', [ids, op, JSON.stringify(args)]) : send('call', [ids[0], op, JSON.stringify(args)])),
    tool: (name, args, files) => send('tool', [name, JSON.stringify(args), args.rasters.map((r) => r.id), files]),
    close: (id) => void send('close', [id]),
    // Bez wątku nie ma czego poprawiać: siatkę dostanie przy starcie.
    async correct(blob, etrf89) {
      grid = blob && { blob, etrf89 }
      if (worker) await send('correct', [blob, etrf89])
    },
  }
}

/** Komputer: plik z dysku czyta Rust. Adres i treść spoza dysku dociąga interfejs, kawałkami. */
function tauriTransport(): Transport {
  type Reader = (offset: number, length: number) => Promise<Uint8Array>
  const files = new Map<string, { key: string; read: Reader }>()
  const fail = (e: unknown) => (e instanceof Error ? e : new Error(coreText(String(e))))
  async function complete<R>(f: { key: string; read: Reader }, run: () => Promise<R>): Promise<R> {
    for (let i = 0; i < 200; i++) {
      let result: R | undefined
      let error: unknown
      try {
        result = await run()
      } catch (e) {
        error = e
      }
      const missing = await invoke<[number, number][]>('sparse_missing', { key: f.key })
      if (!missing.length) {
        if (error) throw error
        return result as R
      }
      for (let k = 0; k < missing.length; k += 6) {
        await Promise.all(
          missing.slice(k, k + 6).map(async ([o, n]) => invoke('sparse_insert', await f.read(o, n), { headers: { key: f.key, offset: String(o) } })),
        )
      }
    }
    throw new Error(T('Nie udało się odczytać pliku kawałkami.'))
  }
  /** Polecenie na kilku plikach: każdemu może brakować bajtów. */
  async function across(ids: string[], run: () => Promise<unknown>) {
    try {
      let go = run
      for (const f of ids.map((i) => files.get(i)).filter((f) => !!f)) {
        const inner = go
        go = () => complete(f, inner)
      }
      return await go()
    } catch (e) {
      throw fail(e)
    }
  }
  /** Numery zadań z innego zakresu niż w `gml-engine.ts`: lista trwających jest wspólna. */
  async function remote(url: string): Promise<{ size: number; read: Reader }> {
    const part = async (o: number, n: number) => {
      const r = await request(url, { kind: 'other', binary: true, headers: { Range: `bytes=${o}-${o + n - 1}` } })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return r
    }
    const first = await part(0, 65536)
    const total = Number(first.headers?.['content-range']?.split('/')[1])
    if (first.status !== 206 || !Number.isFinite(total)) {
      const all = first.data!
      return { size: all.length, read: async (o, n) => all.subarray(o, o + n) }
    }
    return { size: total, read: async (o, n) => (await part(o, Math.min(n, total - o))).data! }
  }
  return {
    async open(name, src, options) {
      try {
        if ('path' in src) return await invoke<string>('grid_open', { path: src.path, options })
        if ('files' in src) throw new Error(T('Wskaż plik modelu z dysku.'))
        const { size, read } =
          'url' in src ? await remote(src.url) : { size: src.blob.size, read: async (o: number, n: number) => new Uint8Array(await src.blob.slice(o, o + n).arrayBuffer()) }
        const key = await invoke<string>('sparse_new', { len: size })
        const f = { key, read }
        const id = await complete(f, () => invoke<string>('grid_open', { key, name, options }))
        files.set(id, f)
        return id
      } catch (e) {
        throw fail(e)
      }
    },
    call: (ids, op, args, many) => across(ids, () => invoke<unknown>('grid_call', { ids, op, args, many })),
    async tool(name, args, _, job) {
      const id = nextJob()
      const progress = new Channel<[number, number, string]>()
      progress.onmessage = ([done, total, stage]) => job?.onprogress?.(done, total, coreText(stage))
      const stop = () => void invoke('engine_cancel', { job: id })
      job?.signal?.addEventListener('abort', stop)
      try {
        return await across(args.rasters.map((r) => r.id), () => invoke<unknown>('engine_tool', { name, args, job: id, progress }))
      } finally {
        job?.signal?.removeEventListener('abort', stop)
      }
    },
    close(id) {
      void invoke('grid_close', { id })
      const f = files.get(id)
      if (f) void invoke('sparse_close', { key: f.key })
      files.delete(id)
    },
    correct: async () => {},
  }
}

const native = isTauri() && !/android/i.test(navigator.userAgent)
const transport = native ? tauriTransport() : workerTransport()
const call = <R>(id: string, op: string, args: object = {}) => transport.call([id], op, args, false) as Promise<R>

/** Opis (JSON) i treść pliku z odpowiedzi silnika. */
function split<H>(buf: ArrayBuffer): { head: H; bytes: Uint8Array } {
  const n = new DataView(buf).getUint32(0, true)
  return { head: JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as H, bytes: new Uint8Array(buf, 4 + n) }
}
/** Wynik operacji: rozszerzenie pliku i treść (pusta, gdy silnik zapisał plik sam). */
function made(buf: ArrayBuffer): { ext: string; bytes: Uint8Array; notes: string[] } {
  const { head, bytes } = split<string[]>(buf)
  return { ext: head[0], bytes, notes: head.slice(1).map(coreText) }
}

export const grids = {
  /** Rust czyta i zapisuje pliki po ścieżkach. */
  native,
  open: (name: string, src: GridSource, epsg: number) => transport.open(name, src, { epsg }),
  /** Skan do kalibracji; kafle w pikselach obrazu, `[kolumna, −wiersz]`. */
  openScan: (name: string, src: GridSource) => transport.open(name, src, { scan: true }),
  scanInfo: (id: string) => call<ScanInfo>(id, 'info'),
  info: (id: string) => call<GridInfo>(id, 'info'),
  /** Styl domyślny świeżo wczytanego rastra. */
  paint: (id: string) => call<object>(id, 'paint'),
  stats: (id: string, band: number) => call<{ min: number; max: number; low: number; high: number; exact: boolean }>(id, 'stats', { band }),
  /** Kafel RGBA albo `null` poza zasięgiem. */
  async tile(id: string, epsg: number, bbox: number[], width: number, height: number, style: object): Promise<ImageData | null> {
    const b = await call<ArrayBuffer>(id, 'tile', { epsg, bbox, width, height, style })
    return b.byteLength ? new ImageData(new Uint8ClampedArray(b), width, height) : null
  },
  /** Wartości kanału w punktach (wschód, północ po kolei) układu `epsg`; `NaN` poza rastrem. */
  values: async (id: string, band: number, points: number[], epsg: number) => new Float64Array(await call<ArrayBuffer>(id, 'values', { band, points, epsg })),
  /** Punkty chmury w prostokącie, z wysokością i kolorem według stylu; najwyżej `max`. */
  async points(id: string, epsg: number, bbox: number[], max: number, style: object): Promise<{ xyz: Float64Array; rgb: Uint8Array }> {
    const b = await call<ArrayBuffer>(id, 'points', { epsg, bbox, max, style })
    const n = b.byteLength ? new DataView(b).getUint32(0, true) : 0
    return { xyz: new Float64Array(b, n ? 8 : 0, 3 * n), rgb: new Uint8Array(b, n ? 8 + 24 * n : 0, 3 * n) }
  },
  /** Współrzędne w pliku punktu spod wskazania (wschód, północ); z `h` dokładnie to miejsce. */
  pick: (id: string, epsg: number, at: [number, number], radius: number, h?: number) => call<[number, number, number] | null>(id, 'pick', { epsg, at, radius, h }),
  place: (id: string, place: Place) => call<null>(id, 'place', { place }),
  async scene(id: string, epsg: number): Promise<ModelScene> {
    interface Head extends Pick<ModelScene, 'origin' | 'parts'> {
      vertices: number
      faces: number
      uv: boolean
      colors: boolean
      images: { mime: string; size: number }[]
    }
    const { head, bytes } = split<Head>(await call<ArrayBuffer>(id, 'scene', { epsg }))
    let at = bytes.byteOffset
    // Tablice liczb muszą zaczynać się od wielokrotności czterech bajtów, więc są kopiowane.
    const take = (n: number) => bytes.buffer.slice(at, (at += n)) as ArrayBuffer
    return {
      origin: head.origin,
      parts: head.parts,
      position: new Float32Array(take(head.vertices * 12)),
      uv: head.uv ? new Float32Array(take(head.vertices * 8)) : null,
      color: head.colors ? new Uint8Array(take(head.vertices * 4)) : null,
      index: new Uint32Array(take(head.faces * 12)),
      images: head.images.map((i) => new Blob([take(i.size)], { type: i.mime })),
    }
  },
  setEpsg: (id: string, epsg: number) => call<null>(id, 'setEpsg', { epsg }),
  /** Operacja na jednym pliku; `out` to ścieżka wyniku (tylko komputer). */
  process: async (id: string, op: string, args: object, out?: string) => made(await call<ArrayBuffer>(id, 'process', { op, args, out })),
  processMany: async (ids: string[], op: string, args: object, out?: string) => made((await transport.call(ids, op, { args, out }, true)) as ArrayBuffer),
  /** Narzędzie analizy z `pikieta-tools` (opisy: `tools.json`). */
  async tool(name: string, args: ToolCall, files: Uint8Array[], job?: Job): Promise<ToolResult> {
    const { head, bytes } = split<Omit<ToolResult, 'bytes'>>((await transport.tool(name, args, files, job)) as ArrayBuffer)
    return { ...head, notes: head.notes.map(coreText), bytes }
  },
  close: (id: string) => transport.close(id),
  /** Siatka korekt układu 1965; na komputerze ustawia ją już silnik warstw w tym samym procesie. */
  correct: (blob: Blob | null, etrf89: boolean) => transport.correct(blob, etrf89),
}
