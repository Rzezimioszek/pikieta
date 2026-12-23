// Wpasowanie chmury punktów albo modelu 3D na punkty projektu: wskazywanie punktów pliku na mapie
// i w widoku 3D. Dopasowanie liczy rdzeń (`pikieta_calc::place`).
import { T } from './i18n'
import { epsgOf, fitPlace, transformXY, type PlaceFit } from './core'
import type { Place } from './grid-engine'
import { grids } from './grid-engine'
import type { PinPick } from './portals.svelte'
import { findPoint, notify, project } from './project.svelte'
import type { FitPair, RasterLayer } from './raster.svelte'

/** Wiersz, który czeka na wskazanie punktu pliku; `at` to czas ostatniego wskazania, które nie jest zwykłym kliknięciem. */
export const placing = $state<{ layer: RasterLayer | null; pair: FitPair | null; at: number }>({ layer: null, pair: null, at: 0 })

export function stopPlacing() {
  placing.layer = placing.pair = null
}

/** Trzy liczby rozdzielone odstępami, średnikami albo przecinkiem z odstępem. */
export function parseLocal(text: string): [number, number, number] | null {
  const v = text
    .trim()
    .split(/[\s;]+/)
    .filter(Boolean)
    .map((t) => Number(t.replace(/,$/, '').replace(',', '.')))
  return v.length === 3 && v.every(Number.isFinite) ? (v as [number, number, number]) : null
}
export const localText = (p: number[]) => p.map((v) => +v.toFixed(4)).join(' ')

/** Zapisuje w czekającym wierszu punkt pliku spod wskazania; `h` tylko z widoku 3D. */
async function take(at: [number, number], radius: number, h?: number) {
  const { layer, pair } = placing
  placing.at = Date.now()
  if (!layer || !pair) return
  try {
    const p = await grids.pick(layer.doc, epsgOf(project.crs), at, radius, h)
    if (!p) return notify(T('W tym miejscu nie ma punktu warstwy {0}. Przybliż mapę i spróbuj ponownie.', layer.name), 'error')
    pair.local = localText(p)
    stopPlacing()
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  }
}
export const onPlacePick = (p: PinPick) => void take([p.p0[0], p.p0[1]], 6 * p.resolution)

export function onScenePick(hit: { at: number[]; layer?: string }) {
  if (hit.layer !== `r:${placing.layer?.id}`) return notify(T('Kliknij punkt warstwy {0}.', placing.layer?.name ?? ''), 'error')
  void take([hit.at[0], hit.at[1]], 0, hit.at[2])
}

export interface Fitted {
  place: Place
  fit: PlaceFit
  /** Pary użyte w obliczeniu, w kolejności odchyłek. */
  used: FitPair[]
}

/** Wpasowanie na wypełnione i włączone pary; `null`, gdy jest ich za mało. Błąd danych jest wyjątkiem. */
export function solve(layer: RasterLayer, scale: boolean, tilt: boolean): Fitted | null {
  const used: FitPair[] = []
  const punkty = []
  const [from, to] = [epsgOf(project.crs), epsgOf(layer.crs)]
  for (const pair of layer.pairs) {
    const p = findPoint(pair.id)
    const plik = parseLocal(pair.local)
    if (!pair.use || !p || !plik) continue
    const q = from === to ? p : transformXY(from, to, p)
    if (!q) throw new Error(T('Punktu {0} nie da się przeliczyć do układu warstwy.', p.id))
    used.push(pair)
    punkty.push({ plik, e: q.y, n: q.x, h: p.h })
  }
  if (used.length < (tilt ? 3 : 2)) return null
  const now = layer.place
  const fit = fitPlace({ punkty, skala: scale, pochylenie: tilt, yUp: now.yUp })
  const r = (v: number, d: number) => +v.toFixed(d)
  return {
    fit,
    used,
    place: {
      at: [r(fit.at[0], 5), r(fit.at[1], 5), r(fit.at[2] ?? now.at[2], 5)],
      turn: r(((fit.turn % 400) + 400) % 400, 9),
      tilt: [r(fit.tilt[0], 9), r(fit.tilt[1], 9)],
      scale: r(fit.scale, 10),
      yUp: now.yUp,
    },
  }
}
