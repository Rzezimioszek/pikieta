// Cofanie i ponawianie (Ctrl+Z, Ctrl+Y): wspólny stos kroków projektu (punkty, obliczenia, raport,
// układ) i zmian atrybutów GML. Krok wie, jak się cofnąć i ponowić; ten moduł nie zna szczegółów.

export interface Step {
  /** Co zmieniono, np. „punkty” albo „atrybut NUMER_DZIALKI”. */
  label: string
  /** Przybliżony rozmiar w pamięci (znaki), do limitu historii. */
  size: number
  /** Warstwa, której dotyczy krok. */
  layer?: string
  undo(): void | Promise<void>
  redo(): void | Promise<void>
}

/** Najwięcej kroków i łączny rozmiar (ok. 80 MB przy 2 bajtach na znak). */
const MAX_STEPS = 100
const MAX_SIZE = 40_000_000

const done: Step[] = []
const undone: Step[] = []

/** Stan dla przycisków: opisy kroków do cofnięcia i ponowienia (puste, gdy brak). */
export const history = $state({ undo: '', redo: '', busy: false })

/** Zapis odroczonych zmian przed cofnięciem (ustawia projekt), żeby ostatnia zmiana też była krokiem. */
let flush: (() => void) | null = null
export const setHistoryFlush = (f: () => void) => (flush = f)

function sync() {
  history.undo = done.at(-1)?.label ?? ''
  history.redo = undone.at(-1)?.label ?? ''
}

/** Kroki zbierane w jeden (`grouped`). */
let group: Step[] | null = null

/** Zmiany z `work` cofają się i ponawiają razem, jako jeden krok. */
export async function grouped<R>(label: string, work: () => Promise<R>): Promise<R> {
  if (group) return work()
  const steps: Step[] = (group = [])
  try {
    return await work()
  } finally {
    group = null
    if (steps.length)
      record({
        label,
        layer: steps[0].layer,
        size: steps.reduce((s, x) => s + x.size, 0),
        undo: async () => {
          for (const s of [...steps].reverse()) await s.undo()
        },
        redo: async () => {
          for (const s of steps) await s.redo()
        },
      })
  }
}

/** Nowa zmiana: trafia na stos cofania i kasuje możliwość ponowienia. Podczas cofania nic nie zapisuje. */
export function record(step: Step) {
  if (history.busy) return
  if (group) return void group.push(step)
  done.push(step)
  undone.length = 0
  let size = done.reduce((s, x) => s + x.size, 0)
  while (done.length > 1 && (done.length > MAX_STEPS || size > MAX_SIZE)) size -= done.shift()!.size
  sync()
}

/** Kroki idą po kolei: Ctrl+Y wciśnięte w trakcie cofania czeka na jego koniec. */
let last: Promise<unknown> = Promise.resolve()
function move(from: Step[], to: Step[], dir: 'undo' | 'redo'): Promise<string | null> {
  const next = last.then(() => step(from, to, dir))
  last = next.catch(() => {})
  return next
}

async function step(from: Step[], to: Step[], dir: 'undo' | 'redo'): Promise<string | null> {
  flush?.()
  const s = from.pop()
  if (!s) return null
  history.busy = true
  try {
    await s[dir]()
    to.push(s)
    return s.label
  } finally {
    // Krok, którego nie da się wykonać (wyjątek), znika z historii.
    history.busy = false
    sync()
  }
}

export const undo = () => move(done, undone, 'undo')
export const redo = () => move(undone, done, 'redo')

/** Czyści historię (np. po otwarciu innego projektu z pliku, gdy cofanie nie miałoby sensu). */
export function clearHistory() {
  done.length = 0
  undone.length = 0
  sync()
}

/** Usuwa kroki warstwy (np. po zapisie, który nadał obiektom nowe numery). */
export function forget(layer: string) {
  for (const list of [done, undone]) list.splice(0, list.length, ...list.filter((s) => s.layer !== layer))
  sync()
}
