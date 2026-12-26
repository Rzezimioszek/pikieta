// Odwzorowanie Gaussa-Krügera układów PL-2000 i PL-1992 dla mapy: szeregi Krügera na elipsoidzie GRS80, jak w rdzeniu
// (`pikieta-crs`). Zastępuje bibliotekę proj4, która ważyłaby na starcie ok. 40 kB, a z tylu układów potrzebne są te.
const A = 6378137
const F = 1 / 298.257222101
const N = F / (2 - F)
const E = Math.sqrt(F * (2 - F))
/** Promień prostowania południka. */
const R = (A / (1 + N)) * (1 + N ** 2 / 4 + N ** 4 / 64)
const FORWARD = [
  N / 2 - (2 / 3) * N ** 2 + (5 / 16) * N ** 3 + (41 / 180) * N ** 4,
  (13 / 48) * N ** 2 - (3 / 5) * N ** 3 + (557 / 1440) * N ** 4,
  (61 / 240) * N ** 3 - (103 / 140) * N ** 4,
  (49561 / 161280) * N ** 4,
]
const BACK = [
  N / 2 - (2 / 3) * N ** 2 + (37 / 96) * N ** 3 - (1 / 360) * N ** 4,
  (1 / 48) * N ** 2 + (1 / 15) * N ** 3 - (437 / 1440) * N ** 4,
  (17 / 480) * N ** 3 - (37 / 840) * N ** 4,
  (4397 / 161280) * N ** 4,
]
const RAD = Math.PI / 180

export interface Strip {
  /** Południk osiowy [°]. */
  lon: number
  scale: number
  east: number
  north: number
}

/** Długość i szerokość [°] na wschód i północ [m]. */
export function project([lon, lat]: number[], s: Strip): number[] {
  // Najkrótszą drogą od południka osiowego, także za 180°.
  const l = (((((lon - s.lon + 180) % 360) + 360) % 360) - 180) * RAD
  const sin = Math.sin(Math.max(-89.999999, Math.min(89.999999, lat)) * RAD)
  const t = Math.sinh(Math.atanh(sin) - E * Math.atanh(E * sin))
  const xi = Math.atan2(t, Math.cos(l))
  const eta = Math.asinh(Math.sin(l) / Math.hypot(t, Math.cos(l)))
  let [x, y] = [xi, eta]
  FORWARD.forEach((a, i) => {
    const k = 2 * (i + 1)
    x += a * Math.sin(k * xi) * Math.cosh(k * eta)
    y += a * Math.cos(k * xi) * Math.sinh(k * eta)
  })
  return [s.east + s.scale * R * y, s.north + s.scale * R * x]
}

/** Wschód i północ [m] na długość i szerokość [°]. */
export function unproject([e, n]: number[], s: Strip): number[] {
  const x = (n - s.north) / (s.scale * R)
  const y = (e - s.east) / (s.scale * R)
  let [xi, eta] = [x, y]
  BACK.forEach((b, i) => {
    const k = 2 * (i + 1)
    xi -= b * Math.sin(k * x) * Math.cosh(k * y)
    eta -= b * Math.cos(k * x) * Math.sinh(k * y)
  })
  const l = Math.atan2(Math.sinh(eta), Math.cos(xi))
  // Szerokość z tangensa szerokości konforemnej, metodą Newtona (Karney).
  const want = Math.sin(xi) / Math.hypot(Math.sinh(eta), Math.cos(xi))
  let t = want
  for (let i = 0; i < 5; i++) {
    const h = Math.hypot(1, t)
    const sg = Math.sinh(E * Math.atanh((E * t) / h))
    const now = t * Math.hypot(1, sg) - sg * h
    const d = ((want - now) * (1 + (1 - E * E) * t * t)) / ((1 - E * E) * h * Math.hypot(1, now))
    t += d
    if (Math.abs(d) < 1e-15 * Math.max(1, Math.abs(t))) break
  }
  return [s.lon + l / RAD, Math.atan(t) / RAD]
}
