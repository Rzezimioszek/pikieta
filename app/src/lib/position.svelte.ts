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
  /** Tylko z odbiornika: wysokość punktu pod anteną i to, co mówi o jakości pomiaru. */
  h?: number | null
  gnss?: Gnss
}
export interface Gnss {
  solution: import('./nmea').Solution
  sats: number
  pdop: number | null
  /** Wiek poprawek [s] i stacja. */
  age: number | null
  station: string
  /** Błąd wysokości [m]. */
  accH: number | null
  /** Błędy oszacowane z rozwiązania i HDOP: odbiornik ich nie podaje. */
  estimated: boolean
}

export const position = $state<{ fix: Fix | null; on: boolean }>({ fix: null, on: false })
