// Nowa wersja strony, gdy karta jest otwarta: części programu pobierają się przy pierwszym użyciu, a po publikacji
// dawnych plików nie ma już na serwerze. Bez tego okno narzędzia otwierałoby się puste.
import { nativeHttp } from './net.svelte'

class Update {
  /** `new`: opublikowano nową wersję; `offline`: nie udało się pobrać części programu, bo nie ma połączenia. */
  state = $state<'new' | 'offline' | null>(null)
}
export const update = new Update()

const entryOf = (html: string) => /assets\/index-[\w-]+\.js/.exec(html)?.[0]
/** Plik startowy na serwerze; `null`, gdy serwer nie odpowiada. */
async function published(): Promise<string | null> {
  try {
    const r = await fetch(location.pathname, { cache: 'no-store' })
    return r.ok ? (entryOf(await r.text()) ?? null) : null
  } catch {
    return null
  }
}

async function check(failed: boolean) {
  const here = entryOf(document.querySelector<HTMLScriptElement>('script[src*="assets/index-"]')?.src ?? '')
  if (!here) return
  const there = await published()
  if (there && there !== here) update.state = 'new'
  else if (failed) update.state = there ? 'new' : 'offline'
}

/** Tylko strona: aplikacja na komputerze i Androidzie ma wszystkie pliki u siebie. */
export function watchUpdates() {
  if (nativeHttp) return
  addEventListener('vite:preloadError', () => void check(true))
  let last = Date.now()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - last < 60_000) return
    last = Date.now()
    void check(false)
  })
}

/** Stan zapisuje się z opóźnieniem do 0,4 s, więc przeładowanie chwilę czeka. */
export const reload = () => setTimeout(() => location.reload(), 600)
