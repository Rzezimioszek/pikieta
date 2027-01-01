// Zbieranie obiektów w terenie: stan. Mapa i podpowiedź trybu czytają go od startu, okno (`FieldBar`) wczytuje się na żądanie.
import { type FieldKindOf, type Vertex } from './fieldgeom'

export const field = $state<{
  on: boolean
  /** Warstwa, do której trafiają obiekty. */
  layer: string
  kind: FieldKindOf
  /** Skąd wierzchołki: położenie urządzenia albo krzyż na środku mapy. */
  from: 'gps' | 'cross'
  at: Vertex[]
  crs: string
  /** Zapisany obiekt, którego formularz jest otwarty. */
  made: number | null
}>({ on: false, layer: '', kind: 'Point', from: 'gps', at: [], crs: '', made: null })

const KEY = 'pikieta.teren.v1'
/** Niedokończony obiekt przetrwa zamknięcie programu przez system telefonu. */
export function keepDraft() {
  const { layer, kind, from, at, crs } = field
  try {
    localStorage.setItem(KEY, JSON.stringify({ layer, kind, from, at, crs }))
  } catch {
    // Bez pamięci przeglądarki obiekt zostaje tylko do zamknięcia programu.
  }
}
/** `false`, gdy niczego nie było. */
export function readDraft(): boolean {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (!d || !Array.isArray(d.at) || !['Point', 'LineString', 'Polygon'].includes(d.kind)) return false
    const at = (d.at as Vertex[]).filter((v) => Number.isFinite(v?.x) && Number.isFinite(v?.y)).map((v) => ({ x: v.x, y: v.y, h: Number.isFinite(v.h) ? v.h : null, acc: Number.isFinite(v.acc) ? v.acc : null }))
    Object.assign(field, { layer: String(d.layer), kind: d.kind, from: d.from === 'cross' ? 'cross' : 'gps', at, crs: String(d.crs) })
    return true
  } catch {
    // Uszkodzony zapis: zaczynamy od nowa.
    return false
  }
}
