// Pozycja z odbiornika GPS pokazana na mapie. Osobno od okna (`gps.svelte.ts`), bo mapa działa od startu.

/** Pomiar z urządzenia przeliczony do układu `crs`. */
export interface Fix {
  /** Północ i wschód. */
  x: number
  y: number
  crs: string
  /** Dokładność w poziomie (68%) [m]. */
  acc: number
  /** Kierunek ruchu [°]; `null`, gdy urządzenie stoi. */
  heading: number | null
  time: number
}

export const position = $state<{ fix: Fix | null; on: boolean }>({ fix: null, on: false })
