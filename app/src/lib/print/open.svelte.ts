// Otwarcie edytora wydruków; sam edytor pobiera się przy pierwszym użyciu.
export const prints = $state<{ open: boolean; layout: string }>({ open: false, layout: '' })
export const openPrints = () => (prints.open = true)
