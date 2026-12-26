// Sposób pokazania warstw w 3D. Osobno od sceny, bo ustawienia we wstążce nie potrzebują biblioteki 3D.
import { gml, type GmlLayer } from '../gml.svelte'
import { view3d, type Mode3d } from '../view3d.svelte'

/** Czy warstwa może stać w 3D sama: ma wysokości albo wieloboki do podniesienia. */
export function modeOf(l: GmlLayer): Exclude<Mode3d, 'auto'> {
  const m = view3d.looks[l.id]?.mode ?? 'auto'
  if (m !== 'auto') return m
  if (view3d.terrain === `g:${l.id}`) return 'hide'
  return l.index?.z ? 'own' : 'drape'
}
/** Warstwa leży na terenie jako obraz. GML ma wysokości zwykle tylko w części obiektów, więc jego mapa zostaje też wtedy, gdy one stoją w 3D. */
export const draped = (l: GmlLayer) => modeOf(l) === 'drape' || (l.isGml && modeOf(l) === 'own')
export const usable = (l: GmlLayer) => l.on && !l.released && l.status === 'ready' && !!l.index
/** Warstwy, które mogą być terenem: wieloboki z wysokościami (TIN, bryły). */
export const surfaces = () => gml.layers.filter((l) => usable(l) && l.index!.z && [3, 4].some((k) => Object.values(l.index!.geom).includes(k)))
