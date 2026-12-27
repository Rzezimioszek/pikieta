// Wskazanie miejsca na mapie, którego współrzędne trafiają do schowka. Osobno od paska, bo sprawdza to kliknięcie mapy.
import { copyText } from './copy'
import { pointText } from './coordtext'
import type { XY } from './core'
import { project, ui } from './project.svelte'
import { hasHeights, heightsAt } from './raster.svelte'

export const coordPick = $state({ on: false })

/** Kliknięte miejsce do schowka (z wysokością, gdy jest raster wysokościowy). */
export async function copyPicked(p: XY) {
  coordPick.on = false
  const h = hasHeights() ? (await heightsAt([p]))[0]?.h : null
  await copyText(pointText([p.y, p.x], ui.coordOrder, project.precision.coord, h ?? null))
}
