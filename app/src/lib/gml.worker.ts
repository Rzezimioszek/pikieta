// Wątek roboczy przeglądarki z silnikiem warstw. Moduł startowy zna sam GML; pierwszy plik w innym formacie
// dociąga moduł danych (terrio, ok. 7 MB, razem z rastrami i analizą), więc strona startowa go nie płaci.
import init, { LayerEngine } from './wasm/pikieta.js'
import type { GmlSource, OpenOptions } from './gml-engine'
import { decodeText } from './textdecode'

type Engine = Pick<LayerEngine, 'open_text' | 'open_files' | 'call' | 'close'>
type DataEngine = import('./wasm-data/dane.js').LayerEngine

let wasm: { memory: WebAssembly.Memory } | undefined
const main = init().then((w) => {
  wasm = w
  return new LayerEngine()
})
let data: Promise<DataEngine> | undefined
/** Siatka korekt układu 1965: zna ją tylko moduł danych, więc czeka na jego wczytanie. */
let grid: { blob: Blob; etrf89: boolean } | null = null
let applyGrid: ((bytes: Uint8Array | null, etrf89: boolean) => void) | undefined

function dataEngine(report: Report): Promise<DataEngine> {
  if (!data) {
    report(0, 0, 'Pobieranie modułu formatów')
    data = import('./wasm-data/dane.js').then(async (m) => {
      await m.default()
      if (grid) m.set_correction(await bytesOf(grid.blob), grid.etrf89)
      applyGrid = m.set_correction
      return new m.LayerEngine()
    })
    // Bez sieci: następna próba pobiera od nowa.
    data.catch(() => (data = undefined))
  }
  return data
}

type Report = (done: number, total: number, stage: string) => void
/** Silnik i numer dokumentu w nim (oba moduły numerują po swojemu). */
const docs = new Map<string, { engine: Engine; id: string }>()
let next = 0
const add = (engine: Engine, id: string) => {
  const key = `w${next++}`
  docs.set(key, { engine, id })
  return key
}

const isGml = (name: string) => /\.(gml|xml)$/i.test(name)
/** CityGML i LandXML mają tabelę atrybutów i ściany z wysokościami: czyta je moduł danych, jak pozostałe formaty. */
const isCity = async (f: Blob) => /citygml|landxml/i.test(await f.slice(0, 8192).text())
const bytesOf = async (f: Blob) => new Uint8Array(await f.arrayBuffer())

const ops: Record<string, (report: Report, ...args: never[]) => unknown> = {
  async list(report: Report, src: GmlSource) {
    if (!('files' in src) || src.files.length !== 1 || !/\.gpkg$/i.test(src.files[0].name)) return []
    const f = src.files[0]
    return JSON.parse((await dataEngine(report)).list(f.name, await bytesOf(f.file)))
  },
  async open(report: Report, src: GmlSource, options: OpenOptions) {
    if ('path' in src) throw new Error('w przeglądarce plik trzeba wskazać w oknie wyboru')
    // Czasy etapów wracają do wątku głównego (tu nie ma localStorage, więc `note()` nie działa).
    let t = performance.now()
    const lap = () => {
      const now = performance.now()
      const ms = Math.round(now - t)
      t = now
      return ms
    }
    if ('text' in src || (src.files.length === 1 && isGml(src.files[0].name) && !(await isCity(src.files[0].file)))) {
      const engine = options.full ? await dataEngine(report) : await main
      // GML trafia do rdzenia jako napis. Przekazanie bajtów było w pomiarach wolniejsze (88 MB: 3,2–6 s
      // zamiast 2,2 s), bo zmienia układ pamięci alokatora WASM.
      const text = 'text' in src ? src.text : decodeText(await src.files[0].file.arrayBuffer())
      const decode = lap()
      const id = add(engine, engine.open_text(text))
      const wasmMB = Math.round((wasm?.memory.buffer.byteLength ?? 0) / 2 ** 20)
      return { id, timing: { decode, parse: lap(), wasmMB } }
    }
    const engine = await dataEngine(report)
    const load = lap()
    const files = await Promise.all(src.files.map((f) => bytesOf(f.file)))
    const id = add(engine, engine.open_files(src.files.map((f) => f.name), files, JSON.stringify(options), report))
    return { id, timing: { load, parse: lap() } }
  },
  call(report: Report, id: string, op: string, args: string) {
    const d = docs.get(id)
    if (!d) throw new Error('dokument nie jest wczytany')
    const r = d.engine.call(d.id, op, args, report)
    return typeof r === 'string' ? JSON.parse(r) : (r as Uint8Array).buffer
  },
  async correct(_report: Report, blob: Blob | null, etrf89: boolean) {
    grid = blob && { blob, etrf89 }
    // Moduł w trakcie pobierania mógł już minąć miejsce, w którym bierze siatkę.
    await data?.catch(() => {})
    applyGrid?.(blob && (await bytesOf(blob)), etrf89)
  },
  async warm(report: Report) {
    await dataEngine(report)
  },
  close(_report: Report, id: string) {
    const d = docs.get(id)
    docs.delete(id)
    d?.engine.close(d.id)
  },
}

self.onmessage = async (e: MessageEvent<{ seq: number; op: string; args: never[] }>) => {
  const { seq, op, args } = e.data
  try {
    await main
    const result = await ops[op]((...progress) => self.postMessage({ seq, progress }), ...args)
    const transfer = result instanceof ArrayBuffer ? [result] : []
    self.postMessage({ seq, ok: true, result }, { transfer })
  } catch (err) {
    self.postMessage({ seq, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
