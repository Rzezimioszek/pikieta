// Znak programu na siatce 512×512: tyczka geodezyjna z okrągłym lustrem.
// Te same kształty i kolory idą do ikon (`scripts/ikony.mjs`).

export const MARK = {
  /** Obręcz lustra z tyczką zakończoną szpicem; środek obręczy jest wycięty. */
  pole: 'M228 288.6A118 118 0 1 1 284 288.6V394L256 456L228 394ZM189 174a67 67 0 1 0 134 0a67 67 0 1 0-134 0Z',
  /** Lustro: środek i promień. */
  prism: [256, 174, 32],
} as const

/** Tło to akcent jasnego motywu, lustro to akcent ciemnego. */
export const MARK_COLORS = { tile: '#a3480a', pole: '#ffffff', prism: '#fbbf24' } as const
