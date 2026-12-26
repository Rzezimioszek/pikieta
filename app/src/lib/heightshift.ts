// Różnica wysokości PL-EVRF2007-NH minus PL-KRON86-NH według modeli GUGiK (PL-geoid-2011, CC BY 4.0).
// Siatkę co 0,01° robi `tools/roznice_wysokosci.py`; wczytuje się przy pierwszym przeliczeniu.

export interface ShiftGrid {
  west: number
  north: number
  dx: number
  dy: number
  cols: number
  rows: number
  /** Różnice w 0,1 mm, wierszami od północy; -32768 to brak danych. */
  v: Int16Array
}

export async function readShift(packed: Uint8Array): Promise<ShiftGrid> {
  const raw = new Uint8Array(await new Response(new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())
  const head = new DataView(raw.buffer, 0, 48)
  const [west, north, dx, dy, cols, rows] = [0, 1, 2, 3, 4, 5].map((i) => head.getFloat64(8 * i, true))
  const n = cols * rows
  if (raw.length !== 48 + 2 * n) throw new Error('kron-evrf')
  const v = new Int16Array(n)
  for (let j = 0; j < rows; j++) {
    let last = 0
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i
      last = ((last + (raw[48 + k] | (raw[48 + n + k] << 8))) << 16) >> 16
      v[k] = last
    }
  }
  return { west, north, dx, dy, cols, rows, v }
}

/** Ile dodać do wysokości w PL-KRON86-NH, żeby dostać PL-EVRF2007-NH [m]; `null` poza zasięgiem modelu. */
export function shiftAt(g: ShiftGrid, lon: number, lat: number): number | null {
  const [x, y] = [(lon - g.west) / g.dx, (g.north - lat) / g.dy]
  const [i, j] = [Math.min(g.cols - 2, Math.floor(x)), Math.min(g.rows - 2, Math.floor(y))]
  if (!(x >= 0 && y >= 0 && x <= g.cols - 1 && y <= g.rows - 1)) return null
  const at = (di: number, dj: number) => g.v[(j + dj) * g.cols + i + di]
  const c = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)]
  if (c.includes(-32768)) return null
  const [u, w] = [x - i, y - j]
  return ((c[0] * (1 - u) + c[1] * u) * (1 - w) + (c[2] * (1 - u) + c[3] * u) * w) / 10000
}

let grid: Promise<ShiftGrid> | null = null
export function loadShift(): Promise<ShiftGrid> {
  grid ??= fetch(new URL('./kron-evrf.bin', import.meta.url).href).then(async (r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return readShift(new Uint8Array(await r.arrayBuffer()))
  })
  grid.catch(() => (grid = null))
  return grid
}
