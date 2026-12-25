// Zapis mapy do jednego pliku GeoTIFF: kafle JPEG i piramida. Kafle powstają na płótnach, więc cała mapa nigdy nie
// jest w pamięci nieskompresowana. Obok: pamięć takich plików w przeglądarce i na telefonie.

export const TILE = 512

type Canvas = HTMLCanvasElement
const canvas = (w = TILE, h = TILE): Canvas => {
  const c = document.createElement('canvas')
  ;[c.width, c.height] = [w, h]
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, w, h)
  return c
}
const jpeg = async (c: Canvas, quality: number) => {
  const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', quality))
  if (!b) throw new Error('JPEG')
  return new Uint8Array(await b.arrayBuffer())
}

/** Podpróbkowanie barwy pierwszego kafla (różne przeglądarki kodują różnie); TIFF musi je podać. */
export function subsampling(bytes: Uint8Array): [number, number] {
  for (let i = 2; i + 12 < bytes.length && bytes[i] === 0xff; ) {
    const m = bytes[i + 1]
    if (m >= 0xc0 && m <= 0xc2) return [bytes[i + 11] >> 4, bytes[i + 11] & 15]
    i += 2 + bytes[i + 2] * 256 + bytes[i + 3]
  }
  return [2, 2]
}

interface Level {
  cols: number
  rows: number
  tiles: (Uint8Array | null)[]
  /** Kafle czekające na swoje ćwiartki z poziomu niżej. */
  open: Map<number, { c: Canvas; left: number }>
}

/** Składa mapę z bloków; `origin`: lewy górny róg [wschód, północ]. */
export class MapFile {
  private levels: Level[] = []
  private width: number
  private height: number
  private place: { cell: number; origin: [number, number]; epsg: number; about: string }
  private quality: number
  constructor(width: number, height: number, place: { cell: number; origin: [number, number]; epsg: number; about: string }, quality = 0.85) {
    ;[this.width, this.height, this.place, this.quality] = [width, height, place, quality]
    for (let [w, h] = [width, height]; ; [w, h] = [Math.ceil(w / 2), Math.ceil(h / 2)]) {
      const [cols, rows] = [Math.ceil(w / TILE), Math.ceil(h / TILE)]
      this.levels.push({ cols, rows, tiles: new Array(cols * rows).fill(null), open: new Map() })
      if (cols * rows === 1) break
    }
  }

  /** Blok obrazu od kafla (`col`, `row`); rozmiar bloku to wielokrotność kafla. */
  async add(block: Canvas, col: number, row: number) {
    const l = this.levels[0]
    for (let r = 0; r * TILE < block.height && row + r < l.rows; r++)
      for (let c = 0; c * TILE < block.width && col + c < l.cols; c++) {
        const t = canvas()
        const [w, h] = [Math.min(TILE, this.width - (col + c) * TILE), Math.min(TILE, this.height - (row + r) * TILE)]
        t.getContext('2d')!.drawImage(block, c * TILE, r * TILE, w, h, 0, 0, w, h)
        await this.tile(0, col + c, row + r, t)
      }
  }

  private async tile(level: number, col: number, row: number, t: Canvas) {
    const l = this.levels[level]
    l.tiles[row * l.cols + col] = await jpeg(t, this.quality)
    const up = this.levels[level + 1]
    if (up) {
      const [c, r] = [col >> 1, row >> 1]
      const key = r * up.cols + c
      const now = up.open.get(key) ?? { c: canvas(), left: Math.min(2, l.cols - 2 * c) * Math.min(2, l.rows - 2 * r) }
      up.open.set(key, now)
      const g = now.c.getContext('2d')!
      g.imageSmoothingQuality = 'high'
      g.drawImage(t, ((col & 1) * TILE) / 2, ((row & 1) * TILE) / 2, TILE / 2, TILE / 2)
      if (!--now.left) {
        up.open.delete(key)
        await this.tile(level + 1, c, r, now.c)
      }
    }
    // Pamięć płótna zwalnia się od razu, a nie dopiero przy sprzątaniu.
    t.width = t.height = 0
  }

  finish(): Uint8Array {
    const parts: Uint8Array[] = []
    let size = 8
    const push = (b: Uint8Array) => {
      const at = size
      parts.push(b)
      size += b.length
      if (size % 2) {
        parts.push(new Uint8Array(1))
        size++
      }
      return at
    }
    const sub = subsampling(this.levels[0].tiles.find((t) => t)!)
    const at = this.levels.map((l) =>
      l.tiles.map((t) => {
        if (!t) throw new Error('kafel')
        return [push(t), t.length]
      }),
    )
    const SHORT = 3
    const LONG = 4
    const DOUBLE = 12
    const { cell, origin, epsg } = this.place
    const about = new TextEncoder().encode(`${this.place.about}\0`)
    /** Położenia pól „następny katalog” do uzupełnienia. */
    let first = 0
    let link: { part: Uint8Array; at: number } | null = null
    this.levels.forEach((l, k) => {
      const f = 2 ** k
      const tags: [number, number, number[] | Uint8Array][] = [
        [254, LONG, [k ? 1 : 0]],
        [256, LONG, [Math.ceil(this.width / f)]],
        [257, LONG, [Math.ceil(this.height / f)]],
        [258, SHORT, [8, 8, 8]],
        [259, SHORT, [7]],
        [262, SHORT, [6]],
        ...(k ? [] : ([[270, 2, about]] as [number, number, Uint8Array][])),
        [277, SHORT, [3]],
        [284, SHORT, [1]],
        [322, SHORT, [TILE]],
        [323, SHORT, [TILE]],
        [324, LONG, at[k].map((t) => t[0])],
        [325, LONG, at[k].map((t) => t[1])],
        [530, SHORT, sub],
        ...(k
          ? []
          : ([
              [33550, DOUBLE, [cell, cell, 0]],
              [33922, DOUBLE, [0, 0, 0, origin[0], origin[1], 0]],
              [34735, SHORT, [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsg]],
            ] as [number, number, number[]][])),
      ]
      const bytes = tags.map(([, type, v]) => {
        if (v instanceof Uint8Array) return v
        const n = type === SHORT ? 2 : type === LONG ? 4 : 8
        const b = new Uint8Array(n * v.length)
        const d = new DataView(b.buffer)
        v.forEach((x, i) => (n === 2 ? d.setUint16(i * 2, x, true) : n === 4 ? d.setUint32(i * 4, x, true) : d.setFloat64(i * 8, x, true)))
        return b
      })
      const where = bytes.map((b) => (b.length > 4 ? push(b) : 0))
      const ifd = new Uint8Array(2 + tags.length * 12 + 4)
      const d = new DataView(ifd.buffer)
      d.setUint16(0, tags.length, true)
      tags.forEach(([tag, type, v], i) => {
        const o = 2 + i * 12
        d.setUint16(o, tag, true)
        d.setUint16(o + 2, type, true)
        d.setUint32(o + 4, v.length, true)
        if (where[i]) d.setUint32(o + 8, where[i], true)
        else ifd.set(bytes[i], o + 8)
      })
      const here = push(ifd)
      if (link) new DataView(link.part.buffer).setUint32(link.at, here, true)
      else first = here
      link = { part: ifd, at: ifd.length - 4 }
    })
    const out = new Uint8Array(size)
    out.set([0x49, 0x49, 42, 0])
    new DataView(out.buffer).setUint32(4, first, true)
    let o = 8
    for (const p of parts) {
      out.set(p, o)
      o += p.length
    }
    return out
  }
}

// --- Pamięć map na telefonie i w przeglądarce ---

export interface StoredMap {
  id: string
  name: string
  size: number
  date: string
}
const STORE = 'mapy'
function store<R>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<R>): Promise<R> {
  return new Promise((ok, bad) => {
    const r = indexedDB.open('pikieta-mapy', 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE)
    r.onerror = () => bad(r.error)
    r.onsuccess = () => {
      const db = r.result
      const tx = db.transaction(STORE, mode)
      const q = work(tx.objectStore(STORE))
      tx.oncomplete = () => {
        db.close()
        ok(q.result)
      }
      tx.onerror = tx.onabort = () => {
        db.close()
        bad(tx.error)
      }
    }
  })
}
export async function keepMap(id: string, name: string, blob: Blob) {
  await store('readwrite', (s) => s.put({ id, name, size: blob.size, date: new Date().toISOString(), blob }, id))
  // Bez zgody przeglądarka może skasować dane, gdy brakuje miejsca; odmowa niczego nie psuje.
  await navigator.storage?.persist?.().catch(() => false)
}
export const storedBlob = async (id: string): Promise<Blob | null> => ((await store('readonly', (s) => s.get(id))) as { blob: Blob } | undefined)?.blob ?? null
export const storedMaps = async (): Promise<StoredMap[]> => ((await store('readonly', (s) => s.getAll())) as (StoredMap & { blob: Blob })[]).map(({ id, name, size, date }) => ({ id, name, size, date }))
export const dropMap = (id: string) => store('readwrite', (s) => s.delete(id))
