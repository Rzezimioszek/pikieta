// Otwarcie edytora wydruków; sam edytor pobiera się przy pierwszym użyciu.
export const prints = $state<{ open: boolean; layout: string }>({ open: false, layout: '' })
/** Okno zapisu mapy jako strony HTML. */
export const webMap = $state({ open: false })
export const openPrints = () => (prints.open = true)
