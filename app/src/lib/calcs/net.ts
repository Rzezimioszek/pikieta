// Wspólne części wyrównania sieci poziomej i niwelacyjnej.
import { T } from '../i18n'
import { fmt, type NetCheck, type NetQuality } from '../core'

/** Poprawka standaryzowana, od której obserwacja jest podejrzana (test Baardy, 0,1%). */
export const SUSPECT = 3.29

export const mm = (v: number) => fmt(v * 1000, 1)

/** Ocena m₀: czy założone błędy średnie zgadzają się z poprawkami. */
export function verdict(q: NetQuality): { text: string; bad: boolean } {
  if (q.m0 === null) return { text: T('brak obserwacji nadliczbowych'), bad: false }
  if (q.m0 > q.m0_do!) return { text: T('poprawki większe niż założone błędy'), bad: true }
  if (q.m0 < q.m0_od!) return { text: T('poprawki mniejsze niż założone błędy'), bad: false }
  return { text: T('zgodny z założonymi błędami'), bad: false }
}
export const m0Text = (q: NetQuality) => (q.m0 === null ? '—' : T('{0} (oczekiwane {1}–{2})', fmt(q.m0, 2), fmt(q.m0_od!, 2), fmt(q.m0_do!, 2)))

/** Opis obserwacji w tabeli: podejrzana, do sprawdzenia w drugiej kolejności albo bez kontroli. */
export function mark(checks: (NetCheck | undefined)[], suspect: NetCheck | undefined): { status: string; tone?: 'error' | 'muted' } {
  const list = checks.filter((c) => c !== undefined)
  if (suspect && list.includes(suspect)) return { status: T('sprawdź'), tone: 'error' }
  if (list.some((c) => (c.w ?? 0) > SUSPECT)) return { status: T('duża poprawka'), tone: 'muted' }
  if (list.length && list.some((c) => c.w === null)) return { status: T('brak kontroli'), tone: 'muted' }
  return { status: '' }
}

export const NOTES = {
  method: () => T('Wyrównanie ścisłe metodą najmniejszych kwadratów. Błędy średnie policzone z m₀ po wyrównaniu.'),
  noCheck: () => T('Bez obserwacji nadliczbowych: błędy średnie wynikają tylko z założonej dokładności.'),
  free: () => T('Sieć swobodna: punkty przesunięte najmniej, jak to możliwe, względem współrzędnych w projekcie.'),
}
