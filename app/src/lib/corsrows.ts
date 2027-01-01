// Wiersze karty „O usłudze” o dostępie ze stron internetowych (CORS).
import { T } from './i18n'
import type { Row } from './serviceinfo'

const yes = (v: boolean) => (v ? 'yes' : 'no') as Row['state']

/**
 * Dostęp z przeglądarki. `seen` jest tylko w programie na komputer: nagłówek serwera i odpowiedź na OPTIONS, których
 * strona internetowa nie zobaczy.
 */
export function corsRows(open: boolean, seen?: { allow: string; options: { ok: boolean; status: number; headers: Record<string, string> } | null }): Row[] {
  const rows: Row[] = [{ label: T('Odczyt przez przeglądarkę'), value: open ? '' : T('serwer nie zezwala: usługa działa w pełni tylko w programie na komputer'), state: yes(open) }]
  if (!seen) return rows
  rows.push({ label: 'Access-Control-Allow-Origin', value: seen.allow || T('brak nagłówka') })
  const o = seen.options
  const [methods, names] = ['methods', 'headers'].map((n) => o?.headers[`access-control-allow-${n}`] ?? '')
  const ok = !!o?.ok && !!o.headers['access-control-allow-origin'] && (/post/i.test(methods) || methods.trim() === '*')
  const login = ok && /authorization/i.test(names)
  rows.push({
    label: T('Zapytanie OPTIONS'),
    value: [o ? `HTTP ${o.status}` : T('brak odpowiedzi'), methods && `Allow-Methods: ${methods}`, names && `Allow-Headers: ${names}`].filter(Boolean).join(' · '),
    state: yes(ok),
  })
  rows.push({ label: T('Logowanie z przeglądarki'), value: login ? '' : T('serwer nie przyjmuje nagłówka Authorization ze strony internetowej'), state: yes(login) })
  return rows
}
