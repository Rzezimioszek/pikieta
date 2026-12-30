// Duże pliki GML w przeglądarce: ile zmieści się w pamięci i co zrobić, gdy wczytywanie zamknęło stronę.
// Bez tego po odświeżeniu program wczytywałby ten sam plik i zamykał się w kółko.
import { engine } from './gml-engine'

const MB = 2 ** 20
/** Tekst w przeglądarce ma najwyżej 2^29 znaków, więc większy plik nie wczyta się nigdy. */
const FILE_MAX = 500 * MB

/**
 * Ile bajtów GML naraz zmieści przeglądarka. Silnik potrzebuje ok. 4,1 raza tyle, ile mają pliki (zmierzone na
 * EGiB 206 i 412 MB), a cały moduł WASM ma najwyżej 4 GB. `gb` to pamięć urządzenia, gdy przeglądarka ją podaje.
 */
export const gmlBudget = (gb: number | undefined, mobile: boolean) => (mobile ? 250 : gb === undefined ? 500 : gb >= 8 ? 700 : gb >= 4 ? 350 : 200) * MB

const budget = gmlBudget((navigator as { deviceMemory?: number }).deviceMemory, /Android|iPhone|iPad/i.test(navigator.userAgent))

/** Największy plik GML, który da się tu wczytać; na komputerze bez ograniczenia. */
export const gmlMax = engine.native ? Infinity : Math.min(FILE_MAX, budget)

/** Czy plik się nie zmieści: sam (`file`) albo razem z wczytanymi warstwami (`total`). */
export function tooBig(size: number, loaded: number): 'file' | 'total' | null {
  if (engine.native) return null
  return size > gmlMax ? 'file' : size + loaded > budget ? 'total' : null
}

// --- Ślad trwającego wczytywania ---

const KEY = 'pikieta.wczytywanie.'
/** Mapa rysuje warstwę dopiero po wczytaniu i to też może zabraknąć pamięci. */
const SETTLE = 5000
const active = new Set<string>()
const settling = new Map<string, ReturnType<typeof setTimeout>>()
/** Blokady mówią innym kartom, że to wczytywanie trwa, a nie zostało przerwane; znikają razem ze stroną. */
const locks = new Map<string, () => void>()

const drop = (id: string) => {
  clearTimeout(settling.get(id))
  settling.delete(id)
  active.delete(id)
  locks.get(id)?.()
  locks.delete(id)
  localStorage.removeItem(KEY + id)
}
// Zwykłe zamknięcie i odświeżenie strony to nie awaria; po awarii to zdarzenie nie przychodzi.
addEventListener('pagehide', () => [...active].forEach(drop))

/** Zostawia ślad na czas wczytywania warstwy i rysowania jej na mapie. */
export async function guarded<T>(id: string, load: () => Promise<T>): Promise<T> {
  // Poprzednia warstwa jest już wczytana: awaria od teraz jest skutkiem tej.
  for (const x of [...settling.keys()]) drop(x)
  active.add(id)
  try {
    localStorage.setItem(KEY + id, '1')
  } catch {
    // Bez miejsca na ślad warstwa i tak się wczytuje.
  }
  void navigator.locks?.request(KEY + id, { ifAvailable: true }, (l) => l && active.has(id) && new Promise<void>((r) => locks.set(id, r))).catch(() => {})
  try {
    return await load()
  } finally {
    settling.set(id, setTimeout(() => drop(id), SETTLE))
  }
}

/** Warstwy, których wczytywanie zamknęło poprzednio program. Ślad usuwa `forgetCrash`, gdy stan warstwy jest już zapisany. */
export async function crashedLoads(): Promise<Set<string>> {
  const held = new Set((await navigator.locks?.query().catch(() => null))?.held?.map((l) => l.name))
  return new Set(Object.keys(localStorage).filter((k) => k.startsWith(KEY) && !held.has(k)).map((k) => k.slice(KEY.length)).filter((id) => !active.has(id)))
}
export const forgetCrash = (id: string) => localStorage.removeItem(KEY + id)
