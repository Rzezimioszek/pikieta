// Pomiar odległości i powierzchni na mapie: wartości w układzie mapy (siatka odwzorowania) i, gdy
// układ jest obsługiwany przez rdzeń, zredukowane na elipsoidę GRS 80.
import { LOCALE, T } from './i18n'
import { epsgOf, lineReduction, polygonArea, type XY } from './core'

export const measure = $state<{ kind: 'line' | 'area' | null }>({ kind: null })

const fmt = (v: number, d = 2) => v.toLocaleString(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d })

/** Długość w metrach albo kilometrach. */
function length(m: number): string {
  return m >= 10_000 ? `${fmt(m / 1000, 3)} km` : `${fmt(m)} m`
}

function area(m2: number): string {
  const ha = m2 / 10_000
  return m2 >= 1_000_000 ? `${fmt(m2 / 1_000_000, 4)} km² · ${fmt(ha, 2)} ha` : `${fmt(m2, 1)} m² · ${fmt(ha, 4)} ha`
}

/** Opis pomiaru dla wierzchołków `coords` (wschód, północ) w układzie mapy `crs`. */
export function measureLabel(coords: number[][], crs: string): string {
  const epsg = epsgOf(crs)
  // Pikieta: x północ, y wschód.
  const pts: XY[] = coords.map((c) => ({ x: c[1], y: c[0] }))
  const seg = (a: XY, b: XY) => Math.hypot(b.x - a.x, b.y - a.y)
  let grid = 0
  let ell: number | null = 0
  const closed = measure.kind === 'area'
  const n = pts.length
  for (let i = 0; i + 1 < n + (closed ? 1 : 0); i++) {
    const a = pts[i]
    const b = pts[(i + 1) % n]
    grid += seg(a, b)
    if (ell !== null) {
      const r = lineReduction(epsg, a, b)
      ell = r ? ell + r.ellipsoidal : null
    }
  }
  if (!closed) {
    const last = n > 2 ? '\n' + T('ostatni odcinek {0}', length(seg(pts[n - 2], pts[n - 1]))) : ''
    const e = ell !== null && Math.abs(ell - grid) >= 0.005 ? '\n' + T('na elipsoidzie {0}', length(ell)) : ''
    return `${length(grid)}${e}${last}`
  }
  if (n < 3) return length(grid)
  const a = polygonArea(epsg, pts)
  const g = a?.grid ?? Math.abs(pts.reduce((s, p, i) => s + p.y * pts[(i + 1) % n].x - pts[(i + 1) % n].y * p.x, 0) / 2)
  const e = a && Math.abs(a.ellipsoidal - g) >= 0.05 ? '\n' + T('na elipsoidzie {0}', area(Math.abs(a.ellipsoidal))) : ''
  return T('{0}{1}\nobwód {2}', area(Math.abs(g)), e, length(grid))
}
