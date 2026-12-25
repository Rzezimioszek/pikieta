// Wykaz usług Geoportalu Krajowego: lista wbudowana w program, a w aplikacji na komputer odświeżana z serwera
// (w przeglądarce serwer GUGiK odrzuca zapytania z innych stron).
import { T } from '../i18n'
import { nativeHttp, request } from '../net.svelte'
import type { AutoKind } from '../ogc'
import bundled from './register.json'
import { CATALOGS, LIST_URL, readCatalog, unique } from './register-read.js'

export interface Listed {
  kind: AutoKind
  group: string
  name: string
  url: string
}
type Saved = { date: string; list: [string, string, string, string][] }

const KEY = 'pikieta.wykaz-gugik.v1'
function stored(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null
    // Nowsza wersja programu może mieć świeższy wykaz niż zapisany kiedyś.
    return s && Array.isArray(s.list) && s.date > bundled.date ? s : null
  } catch {
    return null
  }
}
const open = (s: Saved) => ({ date: s.date, list: s.list.map(([kind, group, name, url]): Listed => ({ kind: kind as AutoKind, group, name, url })) })

export const register = $state<{ now: ReturnType<typeof open>; busy: boolean; error: string }>({ now: open(stored() ?? (bundled as Saved)), busy: false, error: '' })
/** Czy wykaz da się odświeżyć z serwera. */
export const canRefresh = nativeHttp

export async function refreshRegister() {
  register.busy = true
  register.error = ''
  try {
    const lists = await Promise.all(
      CATALOGS.map(async ([name, kind]) => {
        const r = await request(LIST_URL(name), { kind: 'other' })
        const list = r.ok ? readCatalog(JSON.parse(r.text), kind) : []
        // Pusty katalog to raczej awaria serwera niż koniec usług: stary wykaz zostaje.
        if (!list.length) throw new Error(`${name}: HTTP ${r.status}`)
        return list
      }),
    )
    const s: Saved = { date: new Date().toISOString().slice(0, 10), list: unique(lists.flat()) }
    register.now = open(s)
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch (e) {
    register.error = T('Nie udało się odświeżyć wykazu: {0}', e instanceof Error ? e.message : String(e))
  } finally {
    register.busy = false
  }
}
