// Wątek roboczy z rdzeniem WASM: wczytywanie i przetwarzanie GML bez blokowania interfejsu.
import init, { GmlDoc } from './wasm/pikieta.js'
import type { GmlSource } from './gml-engine'
import { decodeText } from './textdecode'

let wasm: { memory: WebAssembly.Memory } | undefined
const ready = init().then((w) => (wasm = w))
const docs = new Map<string, GmlDoc>()
let next = 0

/**
 * Plik trafia do rdzenia jako napis. Przekazanie bajtów (`GmlDoc.from_bytes`) było w pomiarach
 * wolniejsze (88 MB: 3,2–6 s zamiast 2,2 s), bo zmienia układ pamięci alokatora WASM.
 */
async function textOf(src: GmlSource): Promise<string> {
  if ('text' in src) return src.text
  if (!('file' in src)) throw new Error('w przeglądarce plik trzeba wskazać w oknie wyboru')
  return decodeText(await src.file.arrayBuffer())
}

function doc(id: string): GmlDoc {
  const d = docs.get(id)
  if (!d) throw new Error('dokument nie jest wczytany')
  return d
}

const ops: Record<string, (...args: never[]) => unknown> = {
  async open(src: GmlSource) {
    // Czasy etapów wracają do wątku głównego (tu nie ma localStorage, więc `note()` nie działa).
    let t = performance.now()
    const lap = () => {
      const now = performance.now()
      const ms = Math.round(now - t)
      t = now
      return ms
    }
    const text = await textOf(src)
    const decode = lap()
    const d = new GmlDoc(text)
    const parse = lap()
    const id = `w${next++}`
    docs.set(id, d)
    const index = JSON.parse(d.index_json())
    const issues = JSON.parse(d.issues_json())
    const indexMs = lap()
    const wasmMB = Math.round((wasm?.memory.buffer.byteLength ?? 0) / 2 ** 20)
    return { id, index, issues, timing: { decode, parse, index: indexMs, wasmMB } }
  },
  render: (id: string, epsg: number) => doc(id).render_buffer(epsg).buffer,
  texts: (id: string, epsg: number) => JSON.parse(doc(id).texts_json(epsg)),
  classTable: (id: string, cls: string) => JSON.parse(doc(id).class_table_json(cls)),
  properties: (id: string, feature: number) => JSON.parse(doc(id).properties_json(feature)),
  setProperty: (id: string, feature: number, key: string, value: string) => doc(id).set_property(feature, key, value),
  xml: (id: string) => doc(id).to_xml(),
  dxf: (id: string, epsg: number, textHeight: number, hidden: string[]) => doc(id).to_dxf(epsg, textHeight, hidden).buffer,
  exportAs: (id: string, format: string, epsg: number, hidden: string[], name: string) =>
    doc(id).export(format, epsg, hidden, name).buffer,
  geometry: (id: string, feature: number, epsg: number) => doc(id).geometry_geojson(feature, epsg),
  setGeometry: (id: string, feature: number, geojson: string, epsg: number) => doc(id).set_geometry(feature, geojson, epsg),
  featureOp(id: string, feature: number, op: string) {
    const d = doc(id)
    if (op === 'delete') d.delete_feature(feature)
    else if (op === 'restore') d.restore_feature(feature)
    else return d.copy_feature(feature)
    return feature
  },
  index: (id: string) => JSON.parse(doc(id).index_json()),
  quality: (id: string, epsg: number, hidden: string[], tolerance: number) =>
    JSON.parse(doc(id).quality_json(epsg, hidden, tolerance)),
  neighbours: (id: string, epsg: number, selected: number[], tolerance: number) =>
    [...doc(id).neighbours(epsg, new Uint32Array(selected), tolerance)],
  close(id: string) {
    docs.get(id)?.free()
    docs.delete(id)
  },
}

self.onmessage = async (e: MessageEvent<{ seq: number; op: string; args: never[] }>) => {
  const { seq, op, args } = e.data
  try {
    await ready
    const result = await ops[op](...args)
    const transfer = result instanceof ArrayBuffer ? [result] : []
    self.postMessage({ seq, ok: true, result }, { transfer })
  } catch (err) {
    self.postMessage({ seq, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
