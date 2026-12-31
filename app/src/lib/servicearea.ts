// Zasięg usługi z jej opisu w układzie zapytań: opisy bywają na wyrost (cały świat), więc jest przycinany.
import { applyTransform, buffer, containsExtent, getIntersection, isEmpty } from 'ol/extent'
import { get as getProjection, getTransform, transformExtent } from 'ol/proj'

/** `undefined`, gdy z zasięgu nie da się skorzystać. */
export function areaIn(bbox: number[] | undefined, crs: string): number[] | undefined {
  if (!bbox?.every(Number.isFinite)) return undefined
  const world = getProjection(crs)?.getExtent()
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
