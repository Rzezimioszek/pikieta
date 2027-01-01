// Logowanie do usług sieciowych (HTTP Basic). Hasło jest przypisane do serwera i trafia tylko do niego. Na komputerze
// można je zapamiętać w systemowym magazynie haseł; w przeglądarce znika po zamknięciu strony.
import { invoke, isTauri } from '@tauri-apps/api/core'

/** Serwery, których hasło jest w magazynie: serwer → użytkownik. Same hasła nie są tu zapisywane. */
const KEY = 'pikieta.logins.v1'
/** Android nie ma magazynu haseł dla programu. */
export const canRemember = isTauri() && !/Android/i.test(navigator.userAgent)

function readSaved(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}
/** Użytkownik dla serwera: zalogowany teraz albo z hasłem w magazynie. */
export const logins = $state<Record<string, { user: string; saved: boolean }>>(
  canRemember ? Object.fromEntries(Object.entries(readSaved()).map(([o, user]) => [o, { user: String(user), saved: true }])) : {},
)
/** Nagłówek dla serwera; `Promise`, bo hasło z magazynu czyta się dopiero przy pierwszym zapytaniu. */
const headers = new Map<string, Promise<string | undefined>>()

export function originOf(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return ''
  }
}
export const loginOf = (url: string) => logins[originOf(url)]
export const hasLogin = (url: string) => !!loginOf(url)
const basic = (user: string, password: string) => `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${password}`)))}`
const keyOf = (origin: string, user: string) => `${user}@${origin}`
const save = () => {
  if (canRemember) localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(logins).flatMap(([o, l]) => (l.saved ? [[o, l.user]] : [])))))
}

/** Nagłówek `Authorization` dla adresu albo `undefined`. */
export function authFor(url: string): Promise<string | undefined> | undefined {
  const origin = originOf(url)
  const l = logins[origin]
  if (!l) return undefined
  let h = headers.get(origin)
  if (!h && l.saved) {
    h = invoke<string | null>('login_read', { key: keyOf(origin, l.user) }).then((p) => (p === null ? undefined : basic(l.user, p)), () => undefined)
    headers.set(origin, h)
  }
  return h
}

/** Zapamiętuje dane dla serwera. Zwraca opis kłopotu z magazynem haseł (logowanie działa wtedy do zamknięcia programu). */
export async function setLogin(url: string, user: string, password: string, remember = false): Promise<string> {
  const origin = originOf(url)
  await forgetLogin(url)
  headers.set(origin, Promise.resolve(basic(user, password)))
  let problem = ''
  let saved = false
  if (remember && canRemember) {
    try {
      await invoke('login_write', { key: keyOf(origin, user), password })
      saved = true
    } catch (e) {
      problem = String(e)
    }
  }
  logins[origin] = { user, saved }
  save()
  return problem
}

/** Usuwa dane serwera, także z magazynu haseł. */
export async function forgetLogin(url: string) {
  const origin = originOf(url)
  const l = logins[origin]
  if (!l) return
  delete logins[origin]
  headers.delete(origin)
  save()
  if (l.saved) await invoke('login_forget', { key: keyOf(origin, l.user) }).catch(() => {})
}
