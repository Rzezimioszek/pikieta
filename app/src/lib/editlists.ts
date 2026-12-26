// Narzędzia rysowania i edycji geometrii: te same na karcie „Edycja” i na pasku telefonu.
import { T } from './i18n'
import type { IconName } from './icons'
import { takesMixed, type CadOp, type editTools } from './geomedit.svelte'
import type { DrawKind, GmlLayer } from './gml.svelte'
import type { CadShape } from './maptools'
import type { SnapKind } from './precise'

type Item<K> = [K, IconName, string, string]

export const MODES: Item<typeof editTools.mode>[] = [
  ['vertex', 'pencil', T('Wierzchołki'), T('Przeciągnij wierzchołek albo krawędź (nowy wierzchołek); Alt+klik usuwa wierzchołek')],
  ['delete', 'trash', T('Usuwanie'), T('Kliknięty wierzchołek znika')],
  ['move', 'pan', T('Przesuń obiekt'), T('Przeciągnij obiekt w nowe miejsce')],
]
const LINES: Item<CadShape>[] = [
  ['polyline', 'pencil', T('Polilinia'), T('Kolejne wierzchołki; dwuklik albo Enter kończy')],
  ['line', 'ruler', T('Linia'), T('Odcinek z dwóch punktów: kończy się sam')],
  ['arc', 'arc', T('Łuk'), T('Łuk przez trzy punkty: początek, punkt na łuku, koniec')],
  ['circle', 'circle', T('Okrąg'), T('Środek, a potem punkt na okręgu')],
]
const AREAS: Item<CadShape>[] = [
  ['polygon', 'area', T('Wielobok'), T('Kolejne wierzchołki; dwuklik albo Enter kończy')],
  ['rectangle', 'rectangle', T('Prostokąt'), T('Dwa przeciwległe narożniki')],
  ['disc', 'circle', T('Koło'), T('Środek, a potem punkt na okręgu')],
]
const OPS: Item<CadOp>[] = [
  ['offset', 'parallel', T('Odsuń'), T('Równoległa kopia: kliknij obiekt, potem stronę')],
  ['trim', 'cut', T('Przytnij'), T('Kliknięta część linii znika do najbliższych krawędzi')],
  ['extend', 'extend', T('Wydłuż'), T('Koniec linii bliższy kliknięciu sięga do najbliższej krawędzi')],
  ['fillet', 'fillet', T('Zaokrąglij'), T('Kliknij narożnik albo dwie linie, które mają się w nim spotkać')],
  ['chamfer', 'chamfer', T('Zetnij'), T('Ścięcie narożnika odcinkiem: kliknij narożnik albo dwie linie')],
  ['close', 'close', T('Domknij lukę'), T('Kliknij między końcami dwóch linii: jedna dojdzie do końca drugiej')],
  ['array', 'array', T('Szyk'), T('Kopie zaznaczonych obiektów co podany odstęp wzdłuż klikniętej linii')],
]
export const SNAPS: [SnapKind, string][] = [
  ['vertex', T('wierzchołki i punkty')],
  ['cross', T('przecięcia')],
  ['middle', T('środki odcinków')],
  ['perp', T('prostopadle do krawędzi')],
  ['edge', T('krawędzie')],
]

/**
 * Kształty do rysowania. W warstwie linii (rysunku) także wieloboki, chyba że format pliku ich nie łączy
 * albo nowy obiekt powstaje na wzór innego (`template`).
 */
export function shapesOf(layer: GmlLayer, base: DrawKind | null, template: boolean): Item<CadShape>[] {
  if (!base || base === 'Point') return []
  if (base === 'Polygon') return AREAS
  return !template && takesMixed(layer) ? [...LINES, ...AREAS.slice(0, 2)] : LINES
}
/** Zmiany obiektów: punkty można tylko powielić w szyku. */
export const opsOf = (layer: GmlLayer, base: DrawKind | null): Item<CadOp>[] => (layer.isGml ? [] : base && base !== 'Point' ? OPS : OPS.filter(([k]) => k === 'array'))
