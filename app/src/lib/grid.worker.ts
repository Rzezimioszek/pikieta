// Wątek roboczy z silnikiem rastrów, chmur punktów i narzędzi analizy (moduł danych, ten sam co dla warstw, pobierany przy pierwszym takim pliku).
// GeoTIFF i COPC czyta kawałkami: polecenie, któremu zabrakło bajtów, mówi których, a wątek je dociąga
// z pliku albo z adresu i powtarza polecenie. Pozostałe formaty trafiają do pamięci w całości.
import init, { GridEngine, set_correction } from './wasm-data/dane.js'

const ready = init().then(() => new GridEngine())

type Source = { blob: Blob } | { url: string } | { files: { name: string; file: Blob }[] }
/** Otwarty dokument i plik, z którego dociąga bajty. */
const docs = new Map<string, { key: string; read: Reader } | null>()
type Reader = (offset: number, length: number) => Promise<Uint8Array>

const inPieces = (name: string) => /\.(tiff?|copc\.laz|evr|pmtiles)$/i.test(name)

/** Długość pliku pod adresem i odczyt zakresów; `whole`, gdy serwer nie obsługuje zakresów. */
async function remote(url: string): Promise<{ size: number; read: Reader } | { whole: Uint8Array }> {
  const part = async (offset: number, length: number) => {
    const res = await fetch(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res
  }
  const first = await part(0, 65536)
  const total = Number(first.headers.get('content-range')?.split('/')[1])
  // Bez nagłówka Content-Range (serwer go nie wysyła albo nie udostępnia stronie) odpowiedź 206 nie mówi, jak długi jest plik.
  if (first.status !== 206 || !Number.isFinite(total)) {
    const res = first.status === 206 ? await fetch(url) : first
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return { whole: new Uint8Array(await res.arrayBuffer()) }
  }
  return { size: total, read: async (o, n) => new Uint8Array(await (await part(o, Math.min(n, total - o))).arrayBuffer()) }
}

/** Najwięcej prób jednego polecenia: każda dociąga to, czego zabrakło poprzedniej. */
const ROUNDS = 200
/** Tyle zakresów naraz pobiera się z sieci. */
const PARALLEL = 6

async function complete<R>(engine: GridEngine, src: { key: string; read: Reader } | null, run: () => R | Promise<R>): Promise<R> {
  if (!src) return run()
  for (let i = 0; i < ROUNDS; i++) {
    let result: R | undefined
    let error: unknown
    try {
      result = await run()
    } catch (e) {
      error = e
    }
    const m = engine.sparse_missing(src.key)
    if (!m.length) {
      if (error) throw error
      return result as R
    }
    const ranges = Array.from({ length: m.length / 2 }, (_, k) => [m[2 * k], m[2 * k + 1]])
    for (let k = 0; k < ranges.length; k += PARALLEL) {
      await Promise.all(ranges.slice(k, k + PARALLEL).map(async ([o, n]) => engine.sparse_insert(src.key, o, await src.read(o, n))))
    }
  }
  throw new Error('Nie udało się odczytać pliku kawałkami.')
}

/** Polecenie na kilku plikach: każdemu może brakować bajtów. */
function across(engine: GridEngine, ids: string[], op: () => unknown): Promise<unknown> {
  let run = async () => op()
  for (const f of ids.map((i) => docs.get(i)).filter((f) => !!f)) {
    const inner = run
    run = () => complete(engine, f, inner)
  }
  return run()
}

const parse = (r: unknown) => (typeof r === 'string' ? JSON.parse(r) : (r as Uint8Array).buffer)

const ops: Record<string, (engine: GridEngine, ...args: never[]) => unknown> = {
  async open(engine: GridEngine, name: string, src: Source, options: string) {
    if ('files' in src) {
      const data = await Promise.all(src.files.map(async (f) => new Uint8Array(await f.file.arrayBuffer())))
      const id = engine.open_files(src.files.map((f) => f.name), data, options)
      docs.set(id, null)
      return id
    }
    let bytes: Uint8Array | undefined
    let read: Reader | undefined
    let size = 0
    if ('url' in src) {
      const r = await remote(src.url)
      if ('whole' in r) bytes = r.whole
      else [size, read] = [r.size, r.read]
    } else {
      size = src.blob.size
      read = async (o, n) => new Uint8Array(await src.blob.slice(o, o + n).arrayBuffer())
    }
    if (!bytes && !inPieces(name)) bytes = await read!(0, size)
    if (bytes) {
      const id = engine.open_bytes(name, bytes, options)
      docs.set(id, null)
      return id
    }
    const key = engine.sparse_new(size)
    const file = { key, read: read! }
    try {
      const id = await complete(engine, file, () => engine.open_sparse(key, name, options))
      docs.set(id, file)
      return id
    } catch (e) {
      engine.sparse_close(key)
      throw e
    }
  },
  async call(engine: GridEngine, id: string, op: string, args: string) {
    return parse(await complete(engine, docs.get(id) ?? null, () => engine.call(id, op, args)))
  },
  async callMany(engine: GridEngine, ids: string[], op: string, args: string) {
    return parse(await across(engine, ids, () => engine.call_many(ids, op, args)))
  },
  /** Narzędzie analizy; `files` to warstwy jako FlatGeobuf. */
  async tool(engine: GridEngine, name: string, args: string, ids: string[], files: Uint8Array[]) {
    return parse(await across(engine, ids, () => engine.tool(name, args, files)))
  },
  /** Siatka korekt układu 1965. */
  async correct(_engine: GridEngine, blob: Blob | null, etrf89: boolean) {
    set_correction(blob && new Uint8Array(await blob.arrayBuffer()), etrf89)
  },
  close(engine: GridEngine, id: string) {
    engine.close(id)
    const f = docs.get(id)
    if (f) engine.sparse_close(f.key)
    docs.delete(id)
  },
}

let correcting: Promise<unknown> = Promise.resolve()

self.onmessage = async (e: MessageEvent<{ seq: number; op: string; args: never[] }>) => {
  const { seq, op, args } = e.data
  try {
    const run = async () => ops[op](await ready, ...args)
    // Polecenia wysłane po siatce czekają na nią, żeby nie liczyć bez poprawek.
    const result = await (op === 'correct' ? (correcting = correcting.then(run, run)) : correcting.then(run, run))
    const transfer = result instanceof ArrayBuffer ? [result] : []
    self.postMessage({ seq, ok: true, result }, { transfer })
  } catch (err) {
    self.postMessage({ seq, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
