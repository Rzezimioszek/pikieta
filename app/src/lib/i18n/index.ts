// Język interfejsu. Kluczem słownika jest polski tekst z kodu, więc polska wersja nie potrzebuje słownika,
// a brak tłumaczenia pokazuje tekst polski. Słowniki: `en.json` (interfejs) i `en-core.json` (komunikaty
// rdzenia w Rust, z wartościami w miejscach `{0}`). Zmiana języka wczytuje program od nowa, dlatego `T`
// działa też w stałych modułów. Kompletność sprawdza `npm run i18n`.

export type Lang = 'pl' | 'en'
export const LANGUAGES: { id: Lang; name: string }[] = [
  { id: 'pl', name: 'Polski' },
  { id: 'en', name: 'English' },
]
const KEY = 'pikieta.lang'

function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved === 'pl' || saved === 'en') return saved
    // Kto używał programu, zanim miał wybór języka, zostaje przy polskim.
    if (localStorage.getItem('pikieta.ui.v1')) return 'pl'
  } catch {
    // Tryb prywatny: decydują języki przeglądarki.
  }
  return navigator.languages.some((l) => /^pl\b/i.test(l)) ? 'pl' : 'en'
}

export const lang: Lang = detect()
/** Zapis liczb i dat w interfejsie. */
export const LOCALE = lang === 'pl' ? 'pl-PL' : 'en-GB'

type Dict = Record<string, string>
let ui: Dict = {}
let core: Dict = {}
let patterns: { re: RegExp; to: string }[] = []

/** Wczytuje słownik; musi się skończyć, zanim ruszą moduły z tekstami. */
export async function loadLanguage() {
  document.documentElement.lang = lang
  if (lang === 'pl') return
  const [a, b] = await Promise.all([import('./en.json'), import('./en-core.json')])
  ui = a.default
  core = b.default
  patterns = Object.entries(core)
    .filter(([k]) => /\{\d\}/.test(k))
    // Dłuższe wzorce są dokładniejsze: „{0}: samoprzecięcie” przed „{0} …”.
    .sort((x, y) => y[0].length - x[0].length)
    .map(([k, to]) => ({
      re: new RegExp('^' + k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\d)\}/g, '([^]*?)') + '$'),
      to,
    }))
}

/** Wstawia wartości: `{0}` albo odmiana `{0|object|objects}` według liczby. */
const fill = (text: string, args: unknown[]) =>
  text.replace(/\{(\d)(?:\|([^|}]*)\|([^|}]*))?\}/g, (_, i, one, many) =>
    one === undefined ? String(args[i]) : String(args[i]) === '1' ? one : many,
  )

/** Tekst interfejsu w wybranym języku. */
export function T(key: string, ...args: unknown[]): string {
  if (lang === 'pl') return args.length ? fill(key, args) : key
  const to = ui[key] ?? key
  // Wartością bywa komunikat rdzenia, np. „Nie udało się wczytać {0}: {1}”.
  return args.length ? fill(to, args.map((a) => (typeof a === 'string' && a.length > 5 && a.includes(' ') ? coreText(a) : a))) : to
}

const seen = new Map<string, string>()
/** Komunikat rdzenia (błąd, uwaga, etap wczytywania) w wybranym języku; nieznany zostaje bez zmian. */
export function coreText(text: string): string {
  if (lang === 'pl' || !text) return text
  const exact = core[text] ?? ui[text]
  if (exact) return exact
  let out = seen.get(text)
  if (out === undefined) {
    out = text
    for (const { re, to } of patterns) {
      const m = re.exec(text)
      if (!m) continue
      out = fill(to, m.slice(1).map((x) => (x === text ? x : coreText(x))))
      break
    }
    if (seen.size > 5000) seen.clear()
    seen.set(text, out)
  }
  return out
}

/** Liczba dziesiętna z polskim przecinkiem albo kropką. */
export const decimal = (v: number | string) => (lang === 'pl' ? String(v).replace('.', ',') : String(v))

/** Zapisuje wybór i wczytuje program od nowa (stan zapisuje się przy zamykaniu strony). */
export function setLanguage(to: Lang) {
  if (to === lang) return
  localStorage.setItem(KEY, to)
  location.reload()
}
