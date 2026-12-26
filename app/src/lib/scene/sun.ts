// Położenie słońca (wzory NOAA, dokładność rzędu 0,01°) i kierunek promieni w układzie mapy.

/** Przeliczenie `[wschód, północ]` na `[długość, szerokość]` i z powrotem. */
export interface Degrees {
  to: (c: number[]) => number[]
  from: (c: number[]) => number[]
}

const RAD = Math.PI / 180

/** Azymut od północy geograficznej w prawo i wysokość nad horyzontem [°] (bez refrakcji) dla chwili i miejsca. */
export function sunAt(time: Date, lat: number, lon: number): { azimuth: number; altitude: number } {
  // Stulecia juliańskie od 2000.
  const t = (time.getTime() / 86_400_000 + 2440587.5 - 2451545) / 36525
  const l0 = 280.46646 + t * (36000.76983 + t * 0.0003032)
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t)
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t)
  const c = Math.sin(m * RAD) * (1.914602 - t * (0.004817 + 0.000014 * t)) + Math.sin(2 * m * RAD) * (0.019993 - 0.000101 * t) + Math.sin(3 * m * RAD) * 0.000289
  const node = (125.04 - 1934.136 * t) * RAD
  const lambda = (l0 + c - 0.00569 - 0.00478 * Math.sin(node)) * RAD
  const eps = (23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(node)) * RAD
  const decl = Math.asin(Math.sin(eps) * Math.sin(lambda))
  // Równanie czasu [min].
  const y = Math.tan(eps / 2) ** 2
  const [l, mm] = [l0 * RAD, m * RAD]
  const eq = (4 / RAD) * (y * Math.sin(2 * l) - 2 * e * Math.sin(mm) + 4 * e * y * Math.sin(mm) * Math.cos(2 * l) - 0.5 * y * y * Math.sin(4 * l) - 1.25 * e * e * Math.sin(2 * mm))
  const minutes = (time.getTime() % 86_400_000) / 60_000
  const hour = ((minutes + eq + 4 * lon) / 4 - 180) * RAD
  const p = lat * RAD
  const up = Math.sin(p) * Math.sin(decl) + Math.cos(p) * Math.cos(decl) * Math.cos(hour)
  const east = -Math.cos(decl) * Math.sin(hour)
  const north = Math.sin(decl) * Math.cos(p) - Math.cos(decl) * Math.cos(hour) * Math.sin(p)
  return { azimuth: (Math.atan2(east, north) / RAD + 360) % 360, altitude: Math.asin(Math.min(1, Math.max(-1, up))) / RAD }
}

/** Kierunek do słońca `[wschód, północ, góra]` w układzie mapy: północ mapy różni się od geograficznej o zbieżność południków. */
export function sunDirection(time: Date, at: number[], deg: Degrees): { dir: [number, number, number]; azimuth: number; altitude: number } {
  const [lon, lat] = deg.to(at)
  const s = sunAt(time, lat, lon)
  const n = deg.from([lon, lat + 0.01])
  const turn = Math.atan2(n[0] - at[0], n[1] - at[1])
  const a = s.azimuth * RAD + turn
  const h = s.altitude * RAD
  return { dir: [Math.cos(h) * Math.sin(a), Math.cos(h) * Math.cos(a), Math.sin(h)], ...s }
}
