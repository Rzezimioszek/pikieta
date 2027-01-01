// Okna paczki terenowej; same okna pobierają się przy pierwszym użyciu.
import type { Opened } from './format'

class Packs {
  open = $state(false)
  /** Paczka z terenu do przejrzenia; bez opakowania, bo jej pliki idą do silnika. */
  review = $state.raw<Opened | null>(null)
}
export const packs = new Packs()
