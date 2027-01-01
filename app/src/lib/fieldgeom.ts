// Obiekt zbierany w terenie: geometria z wierzchołków, jej długość i pole, pole na zdjęcie. Bez stanu programu.
export type FieldKindOf = 'Point' | 'LineString' | 'Polygon'
/** Północ i wschód; `h` tylko z odbiornika, `acc` tylko z pomiaru położenia. */
export interface Vertex {
  x: number
  y: number
  h: number | null
  acc: number | null
}
export const NEEDS: Record<FieldKindOf, number> = { Point: 1, LineString: 2, Polygon: 3 }

/** GeoJSON (wschód, północ). Wysokości są tylko wtedy, gdy mają je wszystkie wierzchołki. */
export function fieldGeojson(kind: FieldKindOf, at: Vertex[]): string {
  const z = at.every((v) => v.h !== null)
  const c = at.map((v) => (z ? [v.y, v.x, v.h!] : [v.y, v.x]))
  return JSON.stringify({ type: kind, coordinates: kind === 'Point' ? c[0] : kind === 'LineString' ? c : [[...c, c[0]]] })
}

type At = { x: number; y: number }
export function lengthOf(at: At[], closed: boolean): number {
  let d = 0
  for (let i = 1; i < at.length; i++) d += Math.hypot(at[i].x - at[i - 1].x, at[i].y - at[i - 1].y)
  if (closed && at.length > 2) d += Math.hypot(at[0].x - at[at.length - 1].x, at[0].y - at[at.length - 1].y)
  return d
}
export function areaOf(at: At[]): number {
  let s = 0
  // Względem pierwszego wierzchołka: współrzędne w milionach metrów zjadłyby dokładność.
  for (let i = 1; i + 1 < at.length; i++) s += (at[i].x - at[0].x) * (at[i + 1].y - at[0].y) - (at[i + 1].x - at[0].x) * (at[i].y - at[0].y)
  return Math.abs(s) / 2
}

/** Czy boki wieloboku się przecinają (pominięty wierzchołek albo zła kolejność). */
export function crosses(at: At[]): boolean {
  const n = at.length
  const side = (a: At, b: At, p: At) => Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x))
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      const [a, b, c, d] = [at[i], at[i + 1], at[j], at[(j + 1) % n]]
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true
    }
  return false
}

const PHOTO = /^(zdj|foto|photo|picture|image|obraz)/i
/** Pole na zdjęcie: to, które już jakieś ma, a potem pole o takiej nazwie. */
export const photoField = (fields: [name: string, value: string][], isPhoto: (v: string) => boolean): string | undefined => (fields.find(([, v]) => isPhoto(v)) ?? fields.find(([k]) => PHOTO.test(k)))?.[0]
