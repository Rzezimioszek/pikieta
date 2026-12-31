// Cięcie rastra na kafle: siatka kwadratów o wybranym boku pojawia się na mapie jako warstwa. Kafle można
// usuwać (zaznaczenie i „Usuń”) albo zmniejszać zaznaczone (dalej kwadraty, od lewego górnego rogu). „Tnij”
// zapisuje każdy pozostały kafel jako osobny GeoTIFF: na komputerze do folderu, w przeglądarce w archiwum ZIP.
import { limit } from './limits'
import { T } from './i18n'
import { epsgOf } from './crs'
import { engine } from './gml-engine'
import { addLayer, findLayer, gmlSelection, removeLayer, setFeatureGeometry, type GmlLayer } from './gml.svelte'
import { grids } from './grid-engine'
import { notify, project } from './project.svelte'
import type { RasterLayer } from './raster.svelte'
import { transformExtent } from 'ol/proj'

/** Najwięcej kafli w jednej siatce. */
export const MAX_TILES = limit(5000, 100_000)

/** Siatka kafli rastra: warstwa z kwadratami (numer warstwy GML według rastra). */
export const tileGrids = $state<Record<string, string>>({})
export const tiling = $state({ busy: '', done: 0, total: 0 })

/** Zasięg rastra w układzie projektu. */
function extentOf(r: RasterLayer): number[] {
  return r.crs === project.crs ? r.extent : transformExtent(r.extent, r.crs, project.crs, 16)
}

/** Liczba kafli siatki o boku `side` [m]. */
export function tileCount(r: RasterLayer, side: number): number {
  if (!(side > 0)) return 0
  const e = extentOf(r)
  return Math.ceil((e[2] - e[0]) / side) * Math.ceil((e[3] - e[1]) / side)
}

const square = (x: number, n: number, side: number) => [
  [
    [x, n - side],
    [x + side, n - side],
    [x + side, n],
    [x, n],
    [x, n - side],
  ],
]

/** Nowa siatka kafli na rastrze (poprzednią tego rastra zastępuje), od lewego górnego rogu zasięgu. */
export async function makeGrid(r: RasterLayer, side: number) {
  const n = tileCount(r, side)
  if (!n) return notify(T('Podaj dodatni bok kafla.'), 'error')
  if (n > MAX_TILES) return notify(T('Wyszłoby {0} kafli, najwięcej {1}. Zwiększ bok kafla.', n, MAX_TILES), 'error')
  const e = extentOf(r)
  const cols = Math.ceil((e[2] - e[0]) / side)
  const rows = Math.ceil((e[3] - e[1]) / side)
  const features = []
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      features.push({
        type: 'Feature',
        properties: { nr: j * cols + i + 1, wiersz: j + 1, kolumna: i + 1, bok: side },
        geometry: { type: 'Polygon', coordinates: square(e[0] + i * side, e[3] - j * side, side) },
      })
    }
  }
  const name = `${r.name.replace(/\.\w+$/, '')}_kafle.geojson`
  const text = JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: project.crs } }, features })
  const old = tileGrids[r.id] && findLayer(tileGrids[r.id])
  if (old) removeLayer(old, false)
  const l = await addLayer(name, { files: [{ name, file: new Blob([text], { type: 'application/json' }) }] })
  if (!l) return
  tileGrids[r.id] = l.id
  notify(T('Siatka {0} kafli. Zbędne zaznacz i usuń, wybrane możesz zmniejszyć; potem „Tnij”.', n))
}

/** Siatka rastra, gdy jest wczytana. */
export const gridOf = (r: RasterLayer): GmlLayer | null => {
  const id = tileGrids[r.id]
  const l = id ? findLayer(id) : undefined
  return l && l.status === 'ready' && !l.released ? l : null
}

/** Numery zaznaczonych kafli siatki. */
export const selectedTiles = (g: GmlLayer) => [...gmlSelection].filter((k) => k.startsWith(`${g.id}:`)).map((k) => Number(k.split(':')[1]))

/** Prostokąt kafla w układzie projektu. */
async function boxOf(g: GmlLayer, i: number): Promise<number[] | null> {
  const ext = await engine.extent(g.doc, epsgOf(project.crs), [i]).catch(() => null)
  return ext && ext.every(Number.isFinite) && ext[2] > ext[0] && ext[3] > ext[1] ? ext : null
}

/** Zmniejsza zaznaczone kafle do kwadratu o boku `side`, od ich lewego górnego rogu. */
export async function shrinkTiles(g: GmlLayer, side: number) {
  const list = selectedTiles(g)
  if (!list.length) return notify(T('Zaznacz kafle na mapie albo w tabeli.'), 'error')
  if (!(side > 0)) return notify(T('Podaj dodatni bok kafla.'), 'error')
  let changed = 0
  for (const i of list) {
    const b = await boxOf(g, i)
    if (!b) continue
    const s = Math.min(side, b[2] - b[0], b[3] - b[1])
    const ok = await setFeatureGeometry(g, i, JSON.stringify({ type: 'Polygon', coordinates: square(b[0], b[3], s) }))
    if (ok) changed++
  }
  if (changed) notify(T('Zmniejszono {0} kafli do boku {1} m.', changed, side))
}

/** Pozostałe kafle siatki: numer obiektu i prostokąt. */
async function tilesOf(g: GmlLayer): Promise<{ i: number; box: number[] }[]> {
  const gone = new Set(g.index?.deleted ?? [])
  const out = []
  // Numery obiektów: także usunięte zajmują miejsce, więc liczy się długość indeksu, a nie liczba obiektów.
  const all = (g.index?.cls as ArrayLike<number> | undefined)?.length ?? g.count
  for (let i = 0; i < all; i++) {
    if (gone.has(i)) continue
    const box = await boxOf(g, i)
    if (box) out.push({ i, box })
  }
  return out
}

/** Tnie raster na kafle siatki: osobny GeoTIFF na kafel. */
export async function cutTiles(r: RasterLayer, g: GmlLayer) {
  const tiles = await tilesOf(g)
  if (!tiles.length) return notify(T('Siatka nie ma kafli.'), 'error')
  const base = r.name.replace(/\.\w+$/, '')
  const names = await engine.cells(g.doc, tiles.map((t) => t.i)).catch(() => [])
  const nameOf = (k: number) => {
    const nr = names[k]?.[4]?.[0] || String(tiles[k].i + 1)
    return `${base}_${String(nr).padStart(String(tiles.length).length, '0')}.tif`
  }
  const epsg = epsgOf(project.crs)
  tiling.total = tiles.length
  tiling.done = 0
  tiling.busy = T('Tnę raster…')
  let skipped = 0
  try {
    if (grids.native) {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const dir = await open({ directory: true, title: T('Folder na kafle') })
      if (typeof dir !== 'string') return
      const sep = dir.includes('\\') ? '\\' : '/'
      for (const [k, t] of tiles.entries()) {
        try {
          await grids.process(r.doc, 'clip', { epsg, bbox: t.box }, `${dir}${sep}${nameOf(k)}`)
        } catch {
          skipped++
        }
        tiling.done = k + 1
      }
      notify(T('Zapisano {0} kafli w folderze {1}.', tiles.length - skipped, dir) + (skipped ? ' ' + T('Pominięto {0} poza rastrem.', skipped) : ''))
      return
    }
    const files: [string, Uint8Array][] = []
    for (const [k, t] of tiles.entries()) {
      try {
        files.push([nameOf(k), (await grids.process(r.doc, 'clip', { epsg, bbox: t.box })).bytes])
      } catch {
        skipped++
      }
      tiling.done = k + 1
    }
    const { saveBytes } = await import('./files.svelte')
    const saved = await saveBytes(`${base}_kafle.zip`, zipStore(files), { name: 'ZIP', extensions: ['zip'], mime: 'application/zip' })
    if (saved) notify(T('Zapisano {0} kafli w archiwum {1}.', files.length, saved) + (skipped ? ' ' + T('Pominięto {0} poza rastrem.', skipped) : ''))
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  } finally {
    tiling.busy = ''
  }
}

// --- Archiwum ZIP bez kompresji (GeoTIFF jest już skompresowany) ---

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(b: Uint8Array) {
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** Pliki w archiwum ZIP (metoda „bez kompresji”). */
export function zipStore(files: [string, Uint8Array][]): Uint8Array {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let at = 0
  for (const [name, data] of files) {
    const n = enc.encode(name)
    const crc = crc32(data)
    const head = new Uint8Array(30 + n.length)
    const v = new DataView(head.buffer)
    v.setUint32(0, 0x04034b50, true)
    v.setUint16(4, 20, true)
    v.setUint16(6, 0x0800, true)
    v.setUint32(14, crc, true)
    v.setUint32(18, data.length, true)
    v.setUint32(22, data.length, true)
    v.setUint16(26, n.length, true)
    head.set(n, 30)
    const c = new Uint8Array(46 + n.length)
    const w = new DataView(c.buffer)
    w.setUint32(0, 0x02014b50, true)
    w.setUint16(4, 20, true)
    w.setUint16(6, 20, true)
    w.setUint16(8, 0x0800, true)
    w.setUint32(16, crc, true)
    w.setUint32(20, data.length, true)
    w.setUint32(24, data.length, true)
    w.setUint16(28, n.length, true)
    w.setUint32(42, at, true)
    c.set(n, 46)
    parts.push(head, data)
    central.push(c)
    at += head.length + data.length
  }
  const size = central.reduce((s, c) => s + c.length, 0)
  const end = new Uint8Array(22)
  const e = new DataView(end.buffer)
  e.setUint32(0, 0x06054b50, true)
  e.setUint16(8, files.length, true)
  e.setUint16(10, files.length, true)
  e.setUint32(12, size, true)
  e.setUint32(16, at, true)
  const out = new Uint8Array(at + size + 22)
  let o = 0
  for (const p of [...parts, ...central, end]) {
    out.set(p, o)
    o += p.length
  }
  return out
}
