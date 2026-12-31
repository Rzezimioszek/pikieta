// Obrys widocznych pikseli rastra (po kolorach przezroczystych i maskach) jako nowa warstwa wieloboków.
import { limit } from './limits'
import { transform } from 'ol/proj'
import { epsgOf } from './crs'
import { addLayer, type GmlLayer } from './gml.svelte'
import { grids } from './grid-engine'
import { T } from './i18n'
import { area, assemble, cleanMask, traceMask } from './maskpoly'
import { project } from './project.svelte'
import type { RasterLayer } from './raster.svelte'
import { finishTile } from './rasterfx'

/** Najwięcej pikseli maski: na stronie tyle, ile mieści się w pamięci także na telefonie. */
const MAX_PIXELS = limit(16_000_000, 64_000_000)
/** Kafel do odczytu [px]. */
const BLOCK = 1024

/** Najmniejsza sensowna komórka maski [m]: własna rastra albo większa, gdy raster ma za dużo pikseli. */
export function outlineCell(l: RasterLayer): number {
  if (l.info.kind !== 'raster') return 1
  const [x0, y0, x1, y1] = l.extent
  const own = Math.max(l.info.cell[0], l.info.cell[1])
  return Math.max(own, Math.sqrt(((x1 - x0) * (y1 - y0)) / MAX_PIXELS))
}

/** `cell` [m] i najmniejsza plamka `min` [m²]; `step` podaje postęp 0–1. */
export async function outlineRaster(l: RasterLayer, cell: number, min: number, step?: (done: number) => void): Promise<GmlLayer | null> {
  const c = Math.max(cell, outlineCell(l))
  const [x0, y0, x1, y1] = l.extent
  const [w, h] = [Math.max(1, Math.ceil((x1 - x0) / c - 1e-9)), Math.max(1, Math.ceil((y1 - y0) / c - 1e-9))]
  const mask = new Uint8Array(w * h)
  const epsg = epsgOf(l.crs)
  const blocks = Math.ceil(w / BLOCK) * Math.ceil(h / BLOCK)
  let done = 0
  for (let by = 0; by < h; by += BLOCK)
    for (let bx = 0; bx < w; bx += BLOCK) {
      const [bw, bh] = [Math.min(BLOCK, w - bx), Math.min(BLOCK, h - by)]
      const box = [x0 + bx * c, y1 - (by + bh) * c, x0 + (bx + bw) * c, y1 - by * c]
      // To, co widać na mapie: kolory przezroczyste, maski i brak danych.
      const img = finishTile(await grids.tile(l.doc, epsg, box, bw, bh, l.style), box, l.crs, l.clear, l.masks)
      if (img) for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (img.data[4 * (y * bw + x) + 3] > 127) mask[(by + y) * w + bx + x] = 1
      step?.(++done / blocks)
    }
  cleanMask(mask, w, h, Math.round(min / (c * c)))
  const rings = traceMask(mask, w, h)
  if (!rings.length) throw new Error(T('Raster nie ma widocznych pikseli.'))
  const same = l.crs === project.crs
  const place = ([i, j]: number[]) => {
    const p = [x0 + i * c, y1 - j * c]
    return same ? p : transform(p, l.crs, project.crs)
  }
  const polygons = assemble(rings.map((r) => r.map(place)))
  const round = (v: number) => Math.round(v * 1000) / 1000
  const features = polygons.map((p) => ({
    type: 'Feature',
    properties: { pole_m2: round(p.reduce((s, r) => s + area(r), 0)) },
    geometry: { type: 'Polygon', coordinates: p.map((r) => r.map((q) => q.map(round))) },
  }))
  const crs = { type: 'name', properties: { name: `urn:ogc:def:crs:EPSG::${epsgOf(project.crs)}` } }
  const name = `${l.name.replace(/\.[^.]+$/, '')}_obrys.geojson`
  return addLayer(name, { files: [{ name, file: new Blob([JSON.stringify({ type: 'FeatureCollection', crs, features })]) }] })
}
