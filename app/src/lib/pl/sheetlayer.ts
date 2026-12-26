// Arkusze map w programie: ramki w układzie projektu, warstwa z siatką sekcji, godła miejsca i wynik wyszukiwania.
import { transform, transformExtent } from 'ol/proj'
import { ensureCrs, is1965 } from '../crs'
import { addLayer, setLayerStyles } from '../gml.svelte'
import { LOCALE, T } from '../i18n'
import { project } from '../project.svelte'
import { newStyle } from '../style'
import type { SearchHit } from '../search.svelte'
import { parseSheet, SHEET_SCALES, SHEET_ZONES, sheetAt, sheetRing, sheetsIn, zone65, type Box, type Sheet, type SheetGrid } from './sheets'

export const GRID_NAME: Record<SheetGrid, string> = { '1992': 'PL-1992', '2000': 'PL-2000', '1965': T('układ 1965') }
export const scaleText = (s: number) => `1:${s.toLocaleString(LOCALE, { useGrouping: true })}`

/** Mapa umie przeliczać układ ramki; układ 1965 dociąga moduł układów. */
const ready = (epsg: number) => (is1965(epsg) ? ensureCrs(`EPSG:${epsg}`) : Promise.resolve())

/** Ramka w układzie projektu; boki dostają punkty pośrednie, gdy w układzie projektu nie są proste. */
export async function ringOf(s: Sheet): Promise<number[][]> {
  await ready(s.epsg)
  const from = `EPSG:${s.epsg}`
  return from === project.crs ? sheetRing(s, 1) : sheetRing(s, 8).map((p) => transform(p, from, project.crs))
}

/** Strefa dla miejsca w układzie projektu (w 1965 przybliżona). */
export function guessZone(grid: SheetGrid, at: number[]): number {
  const [lon, lat] = transform(at, project.crs, 'EPSG:4326')
  if (grid === '1992') return 0
  if (grid === '2000') return Math.min(8, Math.max(5, Math.round(lon / 3)))
  return zone65(lon, lat)
}
const epsgFor = (grid: SheetGrid, zone: number) => (grid === '1992' ? 4326 : SHEET_ZONES[grid].find(([z]) => z === zone)![1])

/** Arkusze we wszystkich skalach układu w miejscu z mapy. */
export async function sheetsHere(grid: SheetGrid, at: number[], zone = guessZone(grid, at)): Promise<Sheet[]> {
  const epsg = epsgFor(grid, zone)
  await ready(epsg)
  const p = transform(at, project.crs, `EPSG:${epsg}`)
  return SHEET_SCALES[grid].flatMap((k) => sheetAt(grid, k, p, zone) ?? [])
}

/** Arkusze przecinające prostokąt w układzie projektu. */
export async function sheetsOver(grid: SheetGrid, scale: number, extent: number[], zone: number, limit: number): Promise<Sheet[]> {
  const epsg = epsgFor(grid, zone)
  await ready(epsg)
  return sheetsIn(grid, scale, transformExtent(extent, project.crs, `EPSG:${epsg}`, 8) as Box, zone, limit)
}

/** Nowa warstwa z ramkami i godłami. */
export async function sheetLayer(sheets: Sheet[], name: string) {
  const features = await Promise.all(
    sheets.map(async (s) => ({
      type: 'Feature',
      properties: { godlo: s.name, skala: s.scale, uklad: GRID_NAME[s.grid] },
      geometry: { type: 'Polygon', coordinates: [(await ringOf(s)).map((p) => p.map((v) => Math.round(v * 1000) / 1000))] },
    })),
  )
  const fc = { type: 'FeatureCollection', crs: { type: 'name', properties: { name: `urn:ogc:def:crs:EPSG::${project.crs.replace('EPSG:', '')}` } }, features }
  const file = `${name.replace(/[\\/:*?"<>|]/g, '_')}.geojson`
  const layer = await addLayer(file, { files: [{ name: file, file: new Blob([JSON.stringify(fc)], { type: 'application/json' }) }] })
  // Sama ramka z godłem w środku: wypełnienie zasłaniałoby mapę pod arkuszem.
  if (layer?.index) {
    const s = newStyle('one')
    s.base = { ...s.base, fillOpacity: 0, stroke: '#b45309', width: 1.6 }
    s.label = { ...s.label, on: true, expr: '"godlo"' }
    await setLayerStyles(layer, Object.fromEntries(layer.index.classes.map((c) => [c, s])))
  }
  return layer
}

/** Wynik wyszukiwarki dla wpisanego godła. */
export async function sheetHit(text: string): Promise<SearchHit | null> {
  const s = parseSheet(text)
  if (!s) return null
  const ring = await ringOf(s)
  const [xs, ys] = [ring.map((p) => p[0]), ring.map((p) => p[1])]
  return {
    kind: 'arkusz',
    title: T('Arkusz {0}', s.name),
    detail: `${GRID_NAME[s.grid]}, ${scaleText(s.scale)}`,
    wkt: `POLYGON((${ring.map((p) => p.join(' ')).join(',')}))`,
    extent: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    crs: project.crs,
    id: s.name,
  }
}
