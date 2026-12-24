// Kolory przezroczyste i maski rastra nakładane na gotowy kafel (mapa i wydruk). Maski są w układzie,
// w którym je utworzono, a kafel w układzie mapy, więc wieloboki przelicza się raz na układ.
import { transform } from 'ol/proj'
import type { ClearColor, RasterMask } from './raster.svelte'

/** `#rrggbb` → [r, g, b]. */
export function rgbOf(color: string): [number, number, number] {
  const h = color.replace('#', '')
  const n = parseInt(h.length === 3 ? [...h].map((c) => c + c).join('') : h.slice(0, 6), 16) || 0
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Piksele w kolorach `clear` (z tolerancją) stają się przezroczyste. */
export function clearColors(img: ImageData, clear: ClearColor[]) {
  if (!clear.length) return
  const list = clear.map((c) => [...rgbOf(c.color), Math.max(0, Math.min(255, c.tol))])
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue
    for (const [r, g, b, t] of list) {
      if (Math.abs(d[i] - r) <= t && Math.abs(d[i + 1] - g) <= t && Math.abs(d[i + 2] - b) <= t) {
        d[i + 3] = 0
        break
      }
    }
  }
}

interface Shape {
  polygons: number[][][][]
  box: number[]
}
const shapes = new WeakMap<RasterMask, Map<string, Shape>>()

/** Wieloboki maski w układzie `crs` i ich zasięg. */
function shapeIn(m: RasterMask, crs: string): Shape {
  let byCrs = shapes.get(m)
  if (!byCrs) shapes.set(m, (byCrs = new Map()))
  let s = byCrs.get(crs)
  if (!s) {
    const box = [Infinity, Infinity, -Infinity, -Infinity]
    const polygons = m.polygons.map((rings) =>
      rings.map((ring) =>
        ring.map((p) => {
          const q = m.crs === crs ? p : transform(p, m.crs, crs)
          box[0] = Math.min(box[0], q[0])
          box[1] = Math.min(box[1], q[1])
          box[2] = Math.max(box[2], q[0])
          box[3] = Math.max(box[3], q[1])
          return q
        }),
      ),
    )
    byCrs.set(crs, (s = { polygons, box }))
  }
  return s
}

const meets = (a: number[], b: number[]) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]

function canvas(w: number, h: number) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

/**
 * Maski na kaflu `img` obejmującym prostokąt `bbox` układu `crs`. Wynik `null`: kafel cały ukryty.
 * Kilka masek „poza”: widać to, co leży w którejkolwiek z nich; maski „wewnątrz” ukrywają swój obszar.
 */
export function applyMasks(img: ImageData, bbox: number[], crs: string, masks: RasterMask[]): ImageData | null {
  const on = masks.filter((m) => m.on && m.polygons.length)
  if (!on.length) return img
  const outside = on.filter((m) => m.hide === 'outside').map((m) => shapeIn(m, crs))
  const inside = on.filter((m) => m.hide === 'inside').map((m) => shapeIn(m, crs)).filter((s) => meets(s.box, bbox))
  if (outside.length && !outside.some((s) => meets(s.box, bbox))) return null
  if (!inside.length && !outside.length) return img
  const { width: w, height: h } = img
  const [x0, y1] = [bbox[0], bbox[3]]
  const [sx, sy] = [w / (bbox[2] - bbox[0]), h / (bbox[3] - bbox[1])]
  const path = (polygon: number[][][]) => {
    const p = new Path2D()
    for (const ring of polygon) {
      ring.forEach((q, i) => (i ? p.lineTo : p.moveTo).call(p, (q[0] - x0) * sx, (y1 - q[1]) * sy))
      p.closePath()
    }
    return p
  }
  const c = canvas(w, h)
  const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
  ctx.putImageData(img, 0, 0)
  if (outside.length) {
    // Suma wieloboków na osobnym płótnie: każdy wielobok z otworami (evenodd), razem bez otworów między nimi.
    const keep = canvas(w, h)
    const k = keep.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
    k.fillStyle = '#000'
    for (const s of outside) for (const p of s.polygons) k.fill(path(p), 'evenodd')
    ctx.globalCompositeOperation = 'destination-in'
    ctx.drawImage(keep, 0, 0)
  }
  ctx.globalCompositeOperation = 'destination-out'
  ctx.fillStyle = '#000'
  for (const s of inside) for (const p of s.polygons) ctx.fill(path(p), 'evenodd')
  return ctx.getImageData(0, 0, w, h)
}

/** Kafel z kolorami przezroczystymi i maskami. */
export function finishTile(img: ImageData | null, bbox: number[], crs: string, clear: ClearColor[], masks: RasterMask[]): ImageData | null {
  if (!img) return null
  clearColors(img, clear)
  return applyMasks(img, bbox, crs, masks)
}
