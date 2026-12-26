// Piaskownica skryptów: ramka bez pochodzenia (`sandbox`) z zakazem sieci (CSP), a w niej wątek roboczy, więc
// skrypt nie widzi strony, plików, pamięci programu ani internetu, a pętlę bez końca da się przerwać. Z programem
// rozmawia tylko poleceniami, które wykonuje `scripts.svelte.ts`.

/** Kod wątku: obiekty i funkcje dostępne w skrypcie. Nazwy bez polskich znaków. */
const PRELUDE = String.raw`
const waiting = new Map()
let seq = 0
const call = (op, ...args) => new Promise((ok, no) => {
  waiting.set(++seq, [ok, no])
  postMessage({ id: seq, op, args })
})
const plain = (v) => (v instanceof Warstwa || v instanceof Raster ? { ref: v.id, klasa: v.klasa } : Array.isArray(v) ? v.map(plain) : v)
const list = (v) => (Array.isArray(v) ? v : [v])
const text = (v) => {
  if (typeof v === 'string') return v
  try {
    return v instanceof Error ? String(v) : (JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? String(x) : x)) ?? String(v))
  } catch {
    return String(v)
  }
}

class Warstwa {
  constructor(d) {
    this.id = d.id
    this.nazwa = d.nazwa
    this.klasy = d.klasy
    this.liczba = d.liczba
  }
  tylko(klasa) {
    return Object.assign(new Warstwa(this), { klasa })
  }
  pola(klasa) {
    return call('pola', this.id, klasa ?? this.klasa)
  }
  async *kolejne(o = {}) {
    const numery = await call('numery', this.id, { klasa: this.klasa, ...o })
    for (let i = 0; i < numery.length; i += 500) yield* await call('obiekty', this.id, numery.slice(i, i + 500), o.geometria !== false)
  }
  async obiekty(o) {
    const out = []
    for await (const x of this.kolejne(o)) out.push(x)
    return out
  }
  ustaw(nr, pola) {
    const zmiany = Array.isArray(nr) ? nr.map((x) => [x.nr, x.pola]) : [[nr, pola]]
    return call('ustaw', this.id, zmiany)
  }
  ustawGeometrie(nr, geometria) {
    return call('geometria', this.id, nr, geometria)
  }
  async dodaj(obiekty) {
    const nr = await call('dodaj', this.id, this.klasa, list(obiekty))
    return Array.isArray(obiekty) ? nr : nr[0]
  }
  usun(nr) {
    return call('usun', this.id, list(nr))
  }
  dodajPole(nazwa, typ = 'text') {
    return call('dodajPole', this.id, this.klasa, nazwa, typ)
  }
  zaznacz(nr) {
    return call('zaznacz', this.id, list(nr))
  }
}
class Raster {
  constructor(d) {
    this.id = d.id
    this.nazwa = d.nazwa
  }
}
const wrap = (d) => (d.raster ? new Raster(d) : new Warstwa(d))

const api = {
  warstwy: async () => (await call('warstwy')).map(wrap),
  rastry: async () => (await call('rastry')).map(wrap),
  warstwa: async (nazwa) => wrap(await call('warstwa', nazwa)),
  raster: async (nazwa) => wrap(await call('raster', nazwa)),
  nowaWarstwa: async (nazwa, obiekty, o = {}) => wrap(await call('nowaWarstwa', nazwa, obiekty, o.epsg)),
  punkty: () => call('punkty'),
  dodajPunkty: (punkty) => call('dodajPunkty', list(punkty)),
  narzedzie: async (nazwa, ustawienia = {}) => {
    const r = await call('narzedzie', nazwa, Object.fromEntries(Object.entries(ustawienia).map(([k, v]) => [k, plain(v)])))
    return Object.assign(wrap(r.wynik), { uwagi: r.uwagi })
  },
  narzedzia: () => call('narzedzia'),
  wysokosci: (wspolrzedne) => call('wysokosci', wspolrzedne),
  przelicz: (wspolrzedne, z, na) => call('przelicz', wspolrzedne, z, na),
  uklad: () => call('uklad'),
  pytaj: (opis, wartosc = '') => call('pytaj', opis, wartosc),
  wybierzWarstwe: async (opis) => wrap(await call('wybierzWarstwe', opis)),
  wczytajPlik: (opis) => call('wczytajPlik', opis),
  zapiszPlik: (nazwa, tekst) => call('zapiszPlik', nazwa, String(tekst)),
  raport: (tytul, tabela, uwagi) => call('raport', tytul, tabela, uwagi),
  pisz: (...v) => postMessage({ out: v.map(text).join(' ') }),
  tabela: (wiersze) => postMessage({ table: wiersze.slice(0, 1000).map((w) => (Array.isArray(w) ? w.map(text) : Object.fromEntries(Object.entries(w).map(([k, v]) => [k, text(v)])))) , total: wiersze.length }),
}
self.console = { ...console, log: api.pisz, info: api.pisz, warn: api.pisz, error: api.pisz }

onmessage = async ({ data }) => {
  if (data.id) {
    const [ok, no] = waiting.get(data.id) ?? []
    waiting.delete(data.id)
    return data.error === undefined ? ok?.(data.value) : no?.(new Error(data.error))
  }
  try {
    const run = Object.getPrototypeOf(async () => {}).constructor(...Object.keys(api), '"use strict";' + data.code + '\n//# sourceURL=skrypt.js')
    await run(...Object.values(api))
    postMessage({ done: true })
  } catch (e) {
    // Konstruktor funkcji doklada na poczatku dwa wiersze.
    const at = /skrypt\.js:(\d+)/.exec(e?.stack ?? '')
    postMessage({ done: true, error: e instanceof Error ? (e.name === 'Error' ? e.message : e.name + ': ' + e.message) : text(e), line: at ? Number(at[1]) - 2 : null })
  }
}
`

/** Strona ramki: uruchamia wątek i przekazuje wiadomości. */
const PAGE = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:"><script>
addEventListener('message', (first) => {
  if (first.source !== parent) return
  const fail = (e) => parent.postMessage({ done: true, error: (e && e.message) || 'Worker', line: null }, '*')
  try {
    const w = new Worker(URL.createObjectURL(new Blob([first.data.prelude], { type: 'text/javascript' })))
    w.onmessage = (e) => parent.postMessage(e.data, '*')
    w.onerror = fail
    addEventListener('message', (e) => e.source === parent && w.postMessage(e.data))
    w.postMessage({ code: first.data.code })
  } catch (e) { fail(e) }
}, { once: true })
</script>`

export interface FromScript {
  id?: number
  op?: string
  args?: unknown[]
  out?: string
  table?: (string[] | Record<string, string>)[]
  total?: number
  done?: boolean
  error?: string
  line?: number | null
}

/** Uruchamia skrypt; `got` dostaje jego wiadomości. Zwraca odpowiadanie na polecenia i zatrzymanie. */
export function startBox(code: string, got: (m: FromScript) => void): { answer(m: { id: number; value?: unknown; error?: string }): void; stop(): void } {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.style.display = 'none'
  frame.srcdoc = PAGE
  const listen = (e: MessageEvent) => {
    if (e.source === frame.contentWindow) got(e.data as FromScript)
  }
  frame.onload = () => frame.contentWindow?.postMessage({ prelude: PRELUDE, code }, '*')
  window.addEventListener('message', listen)
  document.body.append(frame)
  return {
    answer: (m) => frame.contentWindow?.postMessage(m, '*'),
    stop() {
      window.removeEventListener('message', listen)
      frame.remove()
    },
  }
}
