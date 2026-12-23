// Moduł „Polska”: usługi GUGiK, EZiUDP, ULDK i TERYT, polskie portale, katalog i układy na liście wyboru.
// Kod jest w katalogu `pl/`. Moduł można wyłączyć na wstążce: reszta programu działa wtedy bez nawiązań
// do Polski i nie wysyła zapytań do polskich usług. Wybór działa od wczytania programu, jak język.
import { lang } from './i18n'

const KEY = 'pikieta.pl'

function read(): boolean {
  try {
    const v = localStorage.getItem(KEY)
    if (v) return v === '1'
    return lang === 'pl' || !!localStorage.getItem('pikieta.ui.v1')
  } catch {
    return lang === 'pl'
  }
}
export const POLAND: boolean = read()

export function setPoland(on: boolean) {
  localStorage.setItem(KEY, on ? '1' : '0')
  location.reload()
}
