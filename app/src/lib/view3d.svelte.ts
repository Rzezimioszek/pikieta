// Ustawienia widoku 3D. Osobno od sceny, żeby strona startowa nie pobierała biblioteki 3D.

import type { Guide, Live } from './precise'
import { workspace } from './workspace.svelte'

/** `drape`: obraz na terenie, `own`: wysokości z danych, `block`: bryły z obrysów, `hide`: bez warstwy. */
export type Mode3d = 'auto' | 'drape' | 'own' | 'block' | 'hide'
export interface Look3d {
  mode: Mode3d
  /** Wysokość bryły [m], gdy nie ma pola. */
  height: number
  field: string
  /** Przesunięcie w górę [m]. */
  offset: number
}

const KEY = 'pikieta.view3d.v1'
function stored(): Partial<{ looks: Record<string, Look3d>; exaggeration: number; quality: 'low' | 'mid' | 'high' }> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}')
  } catch {
    return {}
  }
}
const old = stored()

export const view3d = $state({
  open: false,
  /** Scena zastąpiła mapę 2D (do tej chwili mapa jest widoczna). */
  shown: false,
  /** Obrót widoku w prawo [rad], jak na mapie 2D. */
  turn: 0,
  /** `auto`: widoczne rastry wysokościowe, `flat`: płaszczyzna, `g:…`: warstwa 3D (TIN). */
  terrain: 'auto',
  /** Mapa 2D jako obraz na terenie. */
  image: true,
  /** Krycie terenu: niższe odsłania przewody i inne obiekty pod ziemią. */
  ground: 1,
  exaggeration: old.exaggeration ?? 1,
  quality: old.quality ?? ('mid' as 'low' | 'mid' | 'high'),
  looks: (old.looks ?? {}) as Record<string, Look3d>,
  tool: 'nav' as 'nav' | 'measure',
  /** Wysokość rysowanych wierzchołków nad trafioną powierzchnią [m]. */
  above: 0,
  /** Gdzie rysuje kursor: na powierzchni, na stałym poziomie albo w pionie nad ostatnim wierzchołkiem. */
  plane: 'surface' as 'surface' | 'level' | 'vertical',
  /** Wpisany poziom [m] albo wysokość ponad ostatnim wierzchołkiem; pusty: według kursora. */
  level: null as number | null,
  /** Wielobok po narysowaniu obrysu dostaje wysokość i staje się bryłą. */
  solid: true,
  /** Wpisana wysokość bryły [m]; pusta: według kursora. */
  rise: null as number | null,
  /** Stan budowania: etap, liczba ukończonych i żądanych przebiegów. */
  busy: '',
  built: 0,
  asked: 0,
  /** Zmienia się, gdy trzeba narysować obraz mapy od nowa (podkład, usługi). */
  mapRev: 0,
  res: 1,
  /** Nie ma danych wysokościowych: teren jest płaszczyzną. */
  flat: false,
  counts: {} as Record<string, number>,
  /** Słońce o podanej dacie i godzinie (czas urządzenia) z cieniami. */
  sun: false,
  date: '',
  /** Minuty od północy. */
  minutes: 720,
  /** Położenie słońca w środku sceny [°]. */
  sunAt: null as { altitude: number; azimuth: number } | null,
})

export function keepView3d() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ looks: view3d.looks, exaggeration: view3d.exaggeration, quality: view3d.quality }))
  } catch {
    // Ustawienia widoku działają do zamknięcia programu.
  }
}

export function setLook(id: string, change: Partial<Look3d>) {
  const now: Look3d = view3d.looks[id] ?? { mode: 'auto', height: 6, field: '', offset: 0 }
  view3d.looks[id] = { ...now, ...change }
  keepView3d()
}

/** Rysowanie na mapie albo w widoku 3D: to samo dla karty „Edycja” i menu. */
export interface Drawing {
  setGuide(g: Guide): void
  placeVertex(): boolean
  undoVertex(): void
  finishDrawing(): boolean
  watchDrawing(w: { live: (v: Live | null) => void; used: () => void } | null): void
}

/** Uchwyt otwartej sceny: ustawienia we wstążce i rysowanie nie pobierają przez to biblioteki 3D. */
export interface SceneHandle {
  takeView(): void
  png(): Promise<void>
  glb(): Promise<void>
  turnNorth(): void
  lockTurn(on: boolean): void
  draw: Drawing
  /** Przelot do mapy 2D; po nim scenę można zamknąć. */
  leave(): Promise<void>
}
class Now {
  v = $state.raw<SceneHandle | null>(null)
}
export const scene3d = new Now()

/** Na czym się teraz rysuje. */
export const canvas = (): Drawing | undefined => (view3d.open ? scene3d.v?.draw : workspace.map)

/** Zamyka widok 3D przelotem do mapy 2D w to samo miejsce. */
export async function close3d() {
  if (view3d.shown) await scene3d.v?.leave()
  view3d.open = false
}
export const toggle3d = () => (view3d.open ? void close3d() : void (view3d.open = true))
