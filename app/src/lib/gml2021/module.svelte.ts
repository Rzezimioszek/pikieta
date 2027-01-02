// Przełącznik modułu „GML 2021”: kontrola i kartowanie EGiB, GESUT i BDOT500 według standardu z 2021 r.
// W programie startowym jest tylko ten plik; kod i opis standardu pobierają się po włączeniu.
import { POLAND } from '../poland'

const KEY = 'pikieta.gml2021'
function read() {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}
class Module {
  #on = $state(read())
  /** Moduł dotyczy polskich baz, więc bez modułu „Polska” jest wyłączony. */
  get on() {
    return POLAND && this.#on
  }
  set on(v: boolean) {
    this.#on = v
    localStorage.setItem(KEY, v ? '1' : '0')
  }
}
export const gml2021 = new Module()

const SIGNS = 'pikieta.gml2021.signs'
/** Ustawienie znaków: według skali widoku (0), jak na mapie w stałej skali albo wyłączone. */
function readSigns() {
  try {
    const v = JSON.parse(localStorage.getItem(SIGNS) ?? '{}') as { on?: boolean; sheet?: number }
    return { on: v.on !== false, sheet: [500, 1000, 2000, 5000].includes(v.sheet ?? 0) ? v.sheet! : 0 }
  } catch {
    return { on: true, sheet: 0 }
  }
}
export const signing = $state({ ...readSigns(), /** Przeciąganie obraca opis zamiast go przesuwać. */ turning: false })
export function setSigns(v: { on?: boolean; sheet?: number }) {
  Object.assign(signing, v)
  localStorage.setItem(SIGNS, JSON.stringify({ on: signing.on, sheet: signing.sheet }))
}
/** Mianownik skali, od której zamiast pełnych znaków są uproszczone; 0: pełnych znaków nie ma. */
export const signReach = () => (!gml2021.on || !signing.on ? 0 : Math.min(7500, signing.sheet * 3 || 7500))
