// Wątek roboczy z silnikiem rastrów i chmur punktów (osobny moduł, pobierany przy pierwszym takim pliku).
// GeoTIFF i COPC czyta kawałkami: polecenie, któremu zabrakło bajtów, mówi których, a wątek je dociąga
// z pliku albo z adresu i powtarza polecenie. Pozostałe formaty trafiają do pamięci w całości.
import init, { GridEngine } from './wasm-grid/rastry.js'

const ready = init().then(() => new GridEngine())

type Source = { blob: Blob } | { url: string }
/** Otwarty dokument i plik, z którego dociąga bajty. */
const docs = new Map<string, { key: string; read: Reader } | null>()
type Reader = (offset: number, length: number) => Promise<Uint8Array>

const inPieces = (name: string) => /\.(tiff?|copc\.laz)$/i.test(name)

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

async function complete<R>(engine: GridEngine, src: { key: string; read: Reader } | null, run: () => R): Promise<R> {
  if (!src) return run()
  for (let i = 0; i < ROUNDS; i++) {
    let result: R | undefined
    let error: unknown
    try {
      result = run()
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

const parse = (r: unknown) => (typeof r === 'string' ? JSON.parse(r) : (r as Uint8Array).buffer)

const ops: Record<string, (engine: GridEngine, ...args: never[]) => unknown> = {
  async open(engine: GridEngine, name: string, src: Source, options: string) {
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
    // Każdemu rastrowi może brakować bajtów z innego pliku.
    const files = ids.map((i) => docs.get(i)).filter((f) => !!f)
    let run = () => Promise.resolve(engine.call_many(ids, op, args))
    for (const f of files) {
      const inner = run
      run = async () => {
        for (let i = 0; i < ROUNDS; i++) {
          let result: unknown
          let error: unknown
          try {
            result = await inner()
          } catch (e) {
            error = e
          }
          const m = engine.sparse_missing(f.key)
          if (!m.length) {
            if (error) throw error
            return result
          }
          for (let k = 0; k < m.length; k += 2) engine.sparse_insert(f.key, m[k], await f.read(m[k], m[k + 1]))
        }
        throw new Error('Nie udało się odczytać pliku kawałkami.')
      }
    }
    return parse(await run())
  },
  close(engine: GridEngine, id: string) {
    engine.close(id)
    const f = docs.get(id)
    if (f) engine.sparse_close(f.key)
    docs.delete(id)
  },
}

self.onmessage = async (e: MessageEvent<{ seq: number; op: string; args: never[] }>) => {
  const { seq, op, args } = e.data
  try {
    const result = await ops[op](await ready, ...args)
    const transfer = result instanceof ArrayBuffer ? [result] : []
    self.postMessage({ seq, ok: true, result }, { transfer })
  } catch (err) {
    self.postMessage({ seq, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
