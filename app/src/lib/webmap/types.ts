// Dane mapy w pliku HTML: wspólne dla programu, który je zapisuje, i przeglądarki map z pliku.
import type { ChartConf } from '../chart'
import type { ClassStyle } from '../gmlstyle'

/** Ciągi współrzędnych: rodzaj (1 punkt, 2 linia, 3 pierścień zewnętrzny, 4 otwór), początek i przyrosty [mm od `origin`]. */
export type WebGeometry = number[][]

export interface WebFeature {
  /** Numer stylu i klasy. */
  s: number
  c: number
  g: WebGeometry
  /** Nazwa obiektu i wartości wybranych pól klasy. */
  n?: string
  a?: string[]
  /** Opis na mapie i jego przesunięcie [m]. */
  l?: string
  m?: [number, number]
  /** Obrót znaku w prawo [stopnie]. */
  r?: number
  /** Wartości wykresu. */
  v?: number[]
}

export interface WebText {
  s: string
  x: number
  y: number
  a: number
  /** Wyrównanie 1–9 jak na klawiaturze numerycznej. */
  j: number
  style: number
}

export interface WebLayer {
  name: string
  on: boolean
  opacity: number
  origin: [number, number]
  /** Style klas; `point.image.art` to już gotowy obraz (`data:`). */
  styles: ClassStyle[]
  classes: string[]
  /** Nazwy wybranych pól każdej klasy. */
  fields: string[][]
  charts: (ChartConf | null)[]
  legend: { label: string; head?: boolean; svg?: string }[]
  features: WebFeature[]
  texts: WebText[]
}

export interface WebMap {
  title: string
  /** Opis układu współrzędnych i data zapisu. */
  crs: string
  date: string
  lang: string
  locale: string
  extent: number[]
  /** Obraz tła z zasięgiem. */
  back?: { url: string; extent: number[]; credit: string }
  /** Tło z internetu (WMS 1.1.1) w układzie mapy. */
  live?: { url: string; credit: string; label: string }
  /** Od spodu. */
  layers: WebLayer[]
  photos: Record<string, string>
  /** Teksty interfejsu. */
  t: Record<'layers' | 'close' | 'zoomIn' | 'zoomOut' | 'home' | 'back' | 'nothing' | 'made' | 'more' | 'bad', string>
}
