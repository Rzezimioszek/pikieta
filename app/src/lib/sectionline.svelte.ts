// Rysowanie osi przekroju na mapie i jej podgląd. Osobno od okna (`section/`), bo mapa działa od startu.
export const sectionLine = $state<{
  /** Trwa rysowanie na mapie. */
  drawing: boolean
  ondraw: ((geojson: string) => void) | null
  /** Oś otwartego przekroju [wschód, północ] w układzie projektu; `null`, gdy okno jest zamknięte. */
  axis: [number, number][] | null
  /** Miejsce wskazane na wykresie. */
  at: [number, number] | null
  /** Koniec rysowania: dwuklik, który je kończy, nie wybiera obiektu na mapie. */
  done: number
}>({ drawing: false, ondraw: null, axis: null, at: null, done: 0 })
