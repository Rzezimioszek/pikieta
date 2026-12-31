// Zasięg usługi z jej opisu w układzie zapytań: opisy bywają na wyrost (cały świat), więc jest przycinany.
import { applyTransform, buffer, containsExtent, getIntersection, isEmpty } from 'ol/extent'
import { get as getProjection, getTransform, transformExtent } from 'ol/proj'
import { isPolish } from './crs'

/** Polska z zapasem [zachód, południe, wschód, północ]. */
const POLAND_BOX = [13, 48.5, 25, 56]
/** Obszar, w którym układ ma sens. Polskie układy i ETRS89 nie mają go w opisie dla OpenLayers. */
export function worldIn(crs: string): number[] | undefined {
  const own = getProjection(crs)?.getExtent()
  if (own) return own
  if (crs === 'EPSG:4258') return [-180, -90, 180, 90]
  return isPolish(crs) ? transformExtent(POLAND_BOX, 'EPSG:4326', crs, 16) : undefined
}

/** `undefined`, gdy z zasięgu nie da się skorzystać. */
export function areaIn(bbox: number[] | undefined, crs: string): number[] | undefined {
  if (!bbox?.every(Number.isFinite)) return undefined
  const world = worldIn(crs)
  if (!world) return undefined
  const all = transformExtent(world, crs, 'EPSG:4326', 16)
  if (containsExtent(bbox, all)) return world
  const cut = getIntersection(bbox, all)
  if (isEmpty(cut)) return undefined
  const to = getTransform('EPSG:4326', crs)
  if (!to) return undefined
  const e = applyTransform(cut, to, undefined, 16)
  if (!e.every(Number.isFinite) || isEmpty(e)) return undefined
  // Zaokrąglone zasięgi ucinają skrajne obiekty.
  return buffer(e, 0.01 * Math.max(e[2] - e[0], e[3] - e[1]))
}
