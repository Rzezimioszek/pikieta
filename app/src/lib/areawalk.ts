// Pobieranie obiektów usługi pole po polu, po kilka naraz. Pole z wieloma obiektami dzieli się na cztery, bo dalekie
// strony odpowiedzi są coraz wolniejsze, a część serwerów w ogóle nie stronicuje. Korzysta z tego warstwa na mapie
// (`vectorlayers.ts`) i zapis całej usługi do pliku (`servicefile.ts`).
import type Feature from 'ol/Feature'
import { containsExtent, getCenter, type Extent } from 'ol/extent'
import { cellExtent, cellKey, Coverage, quarters, type Cell } from './areacells'
import { NetError } from './net.svelte'
import { RetryError, type Page, type Query } from './vectorlayers'

/** Rozmiar strony w zapytaniu WFS i OGC API. */
export const PAGE = 1000
/** Zapytania do jednego serwera naraz. */
const AT_ONCE = 4
/** Więcej stron w jednym polu: pole dzieli się na cztery. */
const PAGES = 5
/** Najmniejsze pole [m], żeby podział zawsze się kończył. */
const SMALLEST = 4

/**
 * Rozpoznanie obiektu pobranego drugi raz (leży na granicy pól). Bez identyfikatora, albo gdy serwer nadaje go
 * losowo w każdej odpowiedzi (GeoServer: `fid-…`), rozstrzyga treść.
 */
function identity(f: Feature): string {
  const id = f.getId()
  if (id !== undefined && !/\bfid-+[0-9a-f]+_[0-9a-f_-]+$/i.test(String(id))) return String(id)
  const props = Object.entries(f.getProperties()).filter(([k, v]) => k !== f.getGeometryName() && typeof v !== 'object')
  return JSON.stringify([f.getGeometry()?.getExtent(), props])
}

export interface WalkEvents {
  /** Nowe obiekty (bez powtórzeń); następne pole czeka na zakończenie. */
  add: (fresh: Feature[], page: Page) => void | Promise<void>
  /** Wszystkie pola pobrane. */
  idle: () => void
  error: (e: Error) => void
}

export class AreaWalk {
  readonly covered = new Coverage()
  private queue: Cell[] = []
  private running = new Map<string, { cell: Cell; ctrl: AbortController }>()
  /** Czy serwer odpowiedział już poprawnie: wtedy pojedynczy błąd to powód do ponowienia, a nie do przerwania. */
  private works = false
  /** Zakresy, o które nikt już nie pyta. */
  wanted: ((e: Extent) => boolean) | null = null

  constructor(
    private query: Query,
    public on: WalkEvents,
    /** Obiekty już pobrane. */
    readonly seen = new Set<string>(),
  ) {}

  get busy() {
    return this.running.size + this.queue.length > 0
  }

  /** Ustawia pola do pobrania; te, których już nikt nie chce, przerywa. */
  go(cells: Cell[], center?: number[]) {
    for (const [k, r] of this.running)
      if (this.wanted && !this.wanted(cellExtent(r.cell))) {
        r.ctrl.abort()
        this.running.delete(k)
      }
    const inRun = (c: Cell) => [...this.running.values()].some(({ cell: r }) => r.l >= c.l && c.x >> (r.l - c.l) === r.x && c.y >> (r.l - c.l) === r.y)
    this.queue = cells.flatMap((c) => this.covered.missing(c)).filter((c) => !inRun(c))
    if (center) {
      const far = (c: Cell) => {
        const [x, y] = getCenter(cellExtent(c))
        return Math.hypot(x - center[0], y - center[1])
      }
      this.queue.sort((a, b) => far(a) - far(b))
    }
    this.pump()
  }

  /** Po usunięciu obiektów poza `near`: zostają `stay`, a pobrane są tylko pola, które mieszczą się w `near`. */
  forget(stay: Feature[], near: Extent) {
    this.seen.clear()
    for (const f of stay) this.seen.add(identity(f))
    this.covered.keep((c) => containsExtent(near, cellExtent(c)))
  }

  stop() {
    this.queue = []
    for (const r of this.running.values()) r.ctrl.abort()
    this.running.clear()
  }

  private pump() {
    while (this.running.size < AT_ONCE && this.queue.length) {
      const cell = this.queue.shift()!
      const ctrl = new AbortController()
      const k = cellKey(cell)
      this.running.set(k, { cell, ctrl })
      this.load(cell, ctrl.signal).then(
        (parts) => {
          if (ctrl.signal.aborted) return
          this.running.delete(k)
          this.works = true
          if (parts) this.queue.push(...parts.filter((c) => !this.wanted || this.wanted(cellExtent(c))))
          else this.covered.add(cell)
          this.next()
        },
        (e: Error) => {
          if (ctrl.signal.aborted) return
          this.stop()
          this.on.error(e)
        },
      )
    }
  }
  private next() {
    if (this.queue.length) this.pump()
    else if (!this.running.size) this.on.idle()
  }

  /** Strona; po zerwaniu połączenia albo błędzie serwera jeszcze dwie próby. */
  private async page(get: () => Promise<Page>, signal: AbortSignal): Promise<Page> {
    for (let k = 1; ; k++) {
      try {
        return await get()
      } catch (e) {
        if (signal.aborted || e instanceof RetryError || k > 2 || !this.works) throw e
        if (!(e instanceof NetError) && !/HTTP (429|5\d\d)/.test((e as Error).message)) throw e
        await new Promise((r) => setTimeout(r, 1500 * k))
        signal.throwIfAborted()
      }
    }
  }

  /** Obiekty pola; zwraca mniejsze pola, gdy jest ich za dużo na jedno zapytanie. */
  private async load(cell: Cell, signal: AbortSignal, again = false): Promise<Cell[] | null> {
    try {
      return await this.pages(cellExtent(cell), signal, cell.l > Math.log2(SMALLEST) ? () => quarters(cell) : null)
    } catch (e) {
      // Serwer wymaga innego zapytania (np. z sortowaniem): od nowa, raz.
      if (e instanceof RetryError && !again && !signal.aborted) return this.load(cell, signal, true)
      throw e
    }
  }

  private async pages(extent: Extent | null, signal: AbortSignal, split: (() => Cell[]) | null): Promise<Cell[] | null> {
    let page = await this.page(() => this.query(extent, PAGE, signal), signal)
    let first: string | null = null
    for (let n = 1, got = 0; ; n++) {
      signal.throwIfAborted()
      const ids = page.features.map(identity)
      // Serwer, który nie stronicuje, oddaje w kółko tę samą stronę.
      const stuck = n > 1 && ids.length > 0 && ids[0] === first
      first ??= ids[0] ?? null
      got += ids.length
      const fresh = page.features.filter((_, i) => !this.seen.has(ids[i]) && !!this.seen.add(ids[i]))
      if (fresh.length) await this.on.add(fresh, page)
      signal.throwIfAborted()
      if (stuck) return split?.() ?? null
      if (!page.next) return null
      const left = page.matched === undefined ? Infinity : page.matched - got
      if (split && (n >= PAGES || (page.matched !== undefined && left > PAGES * ids.length))) return split()
      const { next } = page
      page = await this.page(next, signal)
    }
  }

  /** Cała usługa jednym ciągiem stron, bez podziału na pola: gdy zasięg nie jest znany. */
  async everything(signal: AbortSignal, again = false): Promise<void> {
    try {
      await this.pages(null, signal, null)
    } catch (e) {
      if (e instanceof RetryError && !again && !signal.aborted) return this.everything(signal, true)
      throw e
    }
  }
}
