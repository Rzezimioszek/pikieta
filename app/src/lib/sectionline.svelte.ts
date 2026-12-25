// Oś przekroju pokazana na mapie. Osobno od okna (`section/`), bo mapa działa od startu.
export const sectionLine = $state<{
  /** Oś otwartego przekroju [wschód, północ] w układzie projektu; `null`, gdy okno jest zamknięte. */
  axis: [number, number][] | null
  /** Miejsce wskazane na wykresie. */
  at: [number, number] | null
}>({ axis: null, at: null })
