// Narzędzia rysowania i edycji geometrii: te same na karcie „Edycja” i na pasku telefonu.
import { T } from './i18n'
import type { IconName } from './icons'
import { cad, editing, editTools, takesMixed, type CadOp } from './geomedit.svelte'
import { gmlSelection, type DrawKind, type GmlLayer } from './gml.svelte'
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

/** Do czego przyciągnął się kursor. */
export const SNAP_NAMES: Record<SnapKind, string> = { vertex: T('wierzchołek'), cross: T('przecięcie'), middle: T('środek'), perp: T('prostopadle'), edge: T('krawędź') }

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

/** Co teraz kliknąć przy zmianie obiektów; pusty tekst poza nią. */
export function opHint(layer: GmlLayer): string {
  const count = [...gmlSelection].filter((k) => k.startsWith(`${layer.id}:`)).length
  switch (cad.op) {
    case 'offset':
      if (count !== 1) return T('Kliknij linię albo wielobok do odsunięcia')
      return cad.distance > 0 ? T('Kliknij stronę, po której ma powstać kopia, albo inny obiekt') : T('Kliknij miejsce, przez które ma przejść kopia, albo inny obiekt')
    case 'trim':
      return T('Kliknij część linii, która ma zniknąć')
    case 'extend':
      return T('Kliknij linię bliżej końca, który ma się wydłużyć')
    case 'close':
      return T('Kliknij lukę między końcami dwóch linii')
    case 'array':
      return count ? T('Kliknij linię albo brzeg wieloboku, wzdłuż których mają stanąć kopie ({0} zaznaczonych)', count) : T('Kliknij obiekt do powielenia')
    case 'fillet':
    case 'chamfer':
      return cad.first ? T('Kliknij drugą linię, po stronie, która ma zostać') : T('Kliknij narożnik albo pierwszą z dwóch linii')
  }
  return ''
}
/** Podpowiedź bieżącej czynności: zmiany obiektów, rysowanego kształtu albo edycji wierzchołków. */
export function editHint(layer: GmlLayer): string {
  if (!editing.draw) return MODES.find(([m]) => m === editTools.mode)![3]
  if (editing.split) return T('Narysuj linię podziału przez obiekt, od granicy do granicy (dwuklik kończy)')
  if (editing.draw === 'Point' && !cad.op) return T('Kliknij miejsce nowego punktu')
  return opHint(layer) || ([...LINES, ...AREAS].find(([k]) => k === cad.shape)?.[3] ?? '')
}
