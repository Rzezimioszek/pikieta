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
