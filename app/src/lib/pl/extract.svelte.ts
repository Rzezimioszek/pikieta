// Okno wypisu z pliku EGiB: dla jednej albo kilku zaznaczonych działek.
import type { GmlLayer } from '../gml.svelte'

export const PARCEL = 'EGB_DzialkaEwidencyjna'
/** Najwięcej działek na jednym wydruku. */
export const MAX_PARCELS = 100

export const extracting = $state<{ job: { layer: GmlLayer; list: number[] } | null }>({ job: null })

export const isParcel = (layer: GmlLayer, n: number) => layer.isGml && layer.classOf(n) === PARCEL

/** Otwiera wypis dla działek spośród podanych obiektów. */
export function openExtract(layer: GmlLayer, features: number[]) {
  const list = features.filter((n) => isParcel(layer, n))
  if (list.length) extracting.job = { layer, list }
}
