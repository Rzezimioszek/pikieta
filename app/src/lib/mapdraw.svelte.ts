// Jednorazowe rysowanie na mapie dla okien (przekrój, adnotacje): kształt, podpowiedź i co zrobić z wynikiem.
import type { CadShape } from './maptools'

export interface Drawing {
  kind: 'Point' | 'LineString' | 'Polygon'
  shape?: CadShape
  /** Podpowiedź na pasku trybu. */
  text: string
  ondraw: (geojson: string) => void
}
/** `at`: koniec rysowania; dwuklik, który je kończy, nie wybiera obiektu na mapie. */
export const mapDraw = $state<{ now: Drawing | null; at: number }>({ now: null, at: 0 })

export function finishMapDraw(geojson: string) {
  const d = mapDraw.now
  mapDraw.now = null
  mapDraw.at = Date.now()
  d?.ondraw(geojson)
}
