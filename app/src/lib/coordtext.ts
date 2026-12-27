// Współrzędne jako tekst: kopiowanie i odczyt punktu albo zasięgu. Bez zależności, więc sprawdzają je testy bez
// przeglądarki. Na mapie [wschód, północ]; w kolejności `xy` najpierw X (północ), jak w geodezji.

export type Order = 'xy' | 'en'

/** Punkt albo zasięg na mapie, albo w stopniach (`geo`: długość, szerokość). */
export type Place = { kind: 'point'; at: [number, number]; geo: boolean } | { kind: 'box'; box: [number, number, number, number]; geo: boolean }

const fix = (v: number, d: number) => v.toFixed(d)

/** Punkt (wschód, północ) jako tekst w wybranej kolejności; `h` dopisuje wysokość. */
export function pointText(at: number[], order: Order, d = 2, h?: number | null): string {
  const pair = order === 'xy' ? [at[1], at[0]] : [at[0], at[1]]
  return [...pair, ...(h === null || h === undefined ? [] : [h])].map((v) => fix(v, d)).join(' ')
}
/** Zasięg [minE, minN, maxE, maxN]: w kolejności `en` jak w GIS (przecinki), w `xy` geodezyjnie. */
export function boxText(b: number[], order: Order, d = 2): string {
  return order === 'en' ? b.map((v) => fix(v, d)).join(',') : [b[1], b[0], b[3], b[2]].map((v) => fix(v, d)).join(' ')
}

/** Liczby w tekście. Przecinek jest częścią liczby tylko w tekście bez kropek, w którym liczby dzieli odstęp albo średnik. */
export function numbersIn(text: string): number[] {
  const t = text.trim()
  const comma = !t.includes('.') && /\d,\d/.test(t) && /[\s;]/.test(t.replace(/,\s+/g, ','))
  const found = t.match(comma ? /-?\d+(?:,\d+)?/g : /-?\d+(?:\.\d+)?/g) ?? []
  return found.map((s) => Number(s.replace(',', '.')))
}

/** Oś opisana literą przed liczbą: `X=…`, `N: …`, `lat …`. */
function labelled(text: string): { north: number; east: number } | null {
  const north = /\b(?:X|N|B|lat(?:itude)?|szer(?:okość)?)\s*[=:]?\s*(-?\d+(?:[.,]\d+)?)/i.exec(text)
  const east = /\b(?:Y|E|L|lon(?:gitude)?|lng|dł(?:ugość)?)\s*[=:]?\s*(-?\d+(?:[.,]\d+)?)/i.exec(text)
  if (!north || !east) return null
  const n = (m: RegExpExecArray) => Number(m[1].replace(',', '.'))
  return { north: n(north), east: n(east) }
}

/**
 * Punkt (dwie albo trzy liczby: z wysokością) albo zasięg (cztery). `projected`: układ mapy jest płaski, więc małe
 * liczby z ułamkiem to stopnie (np. skopiowane z mapy internetowej, szerokość pierwsza).
 */
export function readPlace(text: string, order: Order, projected: boolean): Place | null {
  const tag = labelled(text)
  const nums = tag ? [tag.north, tag.east] : numbersIn(text)
  const xy = tag ? 'xy' : order
  const degrees = (v: number[]) => projected && v.every((x) => Math.abs(x) <= 180) && v.some((x) => !Number.isInteger(x))
  if (nums.length === 2 || nums.length === 3) {
    const [a, b] = nums
    if (degrees([a, b])) {
      // Szerokość nie przekracza 90°: zamiana, gdy kolejność wskazywałaby inaczej.
      let [lat, lon] = xy === 'xy' ? [a, b] : [b, a]
      if (Math.abs(lat) > 90) [lat, lon] = [lon, lat]
      return { kind: 'point', at: [lon, lat], geo: true }
    }
    return { kind: 'point', at: xy === 'xy' ? [b, a] : [a, b], geo: false }
  }
  if (nums.length === 4) {
    const [a, b, c, d] = nums
    const [e1, n1, e2, n2] = xy === 'xy' ? [b, a, d, c] : [a, b, c, d]
    if (e1 === e2 || n1 === n2) return null
    return { kind: 'box', box: [Math.min(e1, e2), Math.min(n1, n2), Math.max(e1, e2), Math.max(n1, n2)], geo: degrees(nums) }
  }
  return null
}

/** Skala mapy na ekranie (mianownik) z metrów na piksel: 96 pikseli na cal, jak na wydruku. */
export const scaleOf = (res: number) => (res * 1000 * 96) / 25.4
/** Metry na piksel dla skali. */
export const resOf = (scale: number) => (scale * 25.4) / 96 / 1000
