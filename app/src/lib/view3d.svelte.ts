// Ustawienia widoku 3D. Osobno od sceny, żeby strona startowa nie pobierała biblioteki 3D.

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
