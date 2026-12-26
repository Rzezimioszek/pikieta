// Porównanie dwóch map przesuwaną linią. Działa, dopóki otwarte jest narzędzie (bąbelek) „Porównanie”.
import { BASEMAPS } from './services'
import { ui } from './project.svelte'

export const compare = $state({
  /** Linia pozioma (mapy jedna nad drugą) zamiast pionowej. */
  rows: false,
  /** Położenie linii: część szerokości albo wysokości mapy. */
  at: 0.5,
  /** Druga mapa: `b:` podkład, `v:` zapisany widok. */
  what: '',
  /** Daty drugiej mapy, niezależne od pierwszej. */
  times: {} as Record<string, string>,
  /** Przy innym podkładzie: te same warstwy co na pierwszej mapie. */
  layers: true,
})

export const comparing = () => ui.bubbles.includes('compare')

/** Domyślna druga mapa: ortofotomapa archiwalna albo pierwszy inny podkład. */
export function defaultOther(): string {
  const old = BASEMAPS.find((b) => b.id === 'orto-czas')
  return `b:${(old ?? BASEMAPS.find((b) => b.id !== ui.basemap) ?? BASEMAPS[0]).id}`
}
