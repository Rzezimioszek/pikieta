// Pomiary czasów w konsoli, włączane wpisem `localStorage.setItem('pikieta.debug', '1')`.

let on = false
try {
  on = localStorage.getItem('pikieta.debug') === '1'
} catch {
  // Brak dostępu do pamięci przeglądarki (np. wątek roboczy): pomiary wyłączone.
}

/** Pomiary włączone (np. do wystawienia narzędzi pomiarowych w konsoli). */
export const perfEnabled = on

/** Mierzy czas wykonania funkcji i wypisuje go w konsoli, gdy pomiary są włączone. */
export function timed<T>(label: string, fn: () => T): T {
  if (!on) return fn()
  const t = performance.now()
  const out = fn()
  console.info(`[pikieta] ${label}: ${Math.round(performance.now() - t)} ms`)
  return out
}

/** Wpis w konsoli bez czasu (np. czasy zmierzone gdzie indziej). */
export function perfLog(text: string) {
  if (on) console.info(`[pikieta] ${text}`)
}

export function note(label: string, since: number) {
  if (on) console.info(`[pikieta] ${label}: ${Math.round(performance.now() - since)} ms`)
}

/**
 * Czas od `since` do narysowania następnej klatki: obejmuje efekty Svelte, przeliczenie
 * mapy i rysowanie, czyli to, co użytkownik odczuwa jako zacięcie.
 */
export function untilFrame(label: string, since = performance.now()) {
  if (!on) return
  requestAnimationFrame(() => requestAnimationFrame(() => note(label, since)))
}
