// Kalibracja skanu od strony mapy: wskazywanie miejsca punktu i obrys. Osobno, bo mapa działa od startu,
// a okno kalibracji (`scan.svelte.ts`) pobiera się dopiero po otwarciu.
import type { PinPick } from './portals.svelte'

/** Punkt dostosowania: miejsce na skanie i cel, czyli numer punktu projektu albo „X Y” w układzie skanu. */
export interface ScanPoint {
  col: number
  row: number
  target: string
  use: boolean
}
export interface ScanMark {
  at: number[]
  ring: number[][] | null
  error: boolean
  line: boolean
}

export const scanMap = $state<{
  /** Punkt, który czeka na wskazanie na mapie, i jego numer na liście. */
  picking: ScanPoint | null
  number: number
  /** Chwila ostatniego wskazania: kliknięcie, które je kończy, nie jest zwykłym kliknięciem mapy. */
  at: number
  onpick: ((p: PinPick) => void) | null
  /** Cele punktów i obrys skanu; `null`, gdy okno kalibracji jest zamknięte. */
  marks: ScanMark[] | null
  crs: string
}>({ picking: null, number: 0, at: 0, onpick: null, marks: null, crs: '' })
