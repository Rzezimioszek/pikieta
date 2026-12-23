// Typowana nakładka na rdzeń Pikiety (Rust → WebAssembly).
// Funkcji wolno używać dopiero po rozstrzygnięciu `coreReady`.
import { env } from './project.svelte'
import { geoNow } from './crs'
import init, * as raw from './wasm/pikieta.js'
import { coreText, lang } from './i18n'

/** Rdzeń; poza wersją polską jego błędy są tłumaczone. */
const w =
  lang === 'pl'
    ? raw
    : new Proxy(raw, {
        get(target, key) {
          const f = target[key as keyof typeof raw] as unknown
          if (typeof f !== 'function' || /^[A-Z]/.test(String(key))) return f
          return (...args: unknown[]) => {
            try {
              return f(...args)
            } catch (e) {
              throw typeof e === 'string' ? coreText(e) : e instanceof Error ? new Error(coreText(e.message)) : e
            }
          }
        },
      })

/** Punkt w konwencji geodezyjnej: x na północ, y na wschód. */
export interface XY {
  x: number
  y: number
}

export interface Pt extends XY {
  id: string
  h: number | null
  code: string
}

/** Rozstrzyga się wersją rdzenia, gdy moduł WASM jest gotowy. */
export const coreReady: Promise<string> = init().then(() => {
  // Flaga jest reaktywna: widoki sformatowane przed wczytaniem rdzenia odświeżą się.
  env.core = true
  return w.core_version()
})

/** Zaokrąglenie regułą „do parzystej” (rdzeń); przed wczytaniem rdzenia zwykłe toFixed. */
export function fmt(value: number, decimals: number): string {
  return env.core ? w.fmt(value, decimals) : value.toFixed(decimals)
}

/** Stałe napisy raportu składanego w Rust. */
const REPORT_EN: [RegExp, string][] = [
  [/<html lang="pl">/, '<html lang="en">'],
  [/<dt>Data<\/dt>/, '<dt>Date</dt>'],
  [/<dt>Układ współrzędnych<\/dt>/, '<dt>Coordinate system</dt>'],
  // W tekście nazwy pól są wyrównane do najdłuższej.
  [/^Data:/m, 'Date:'],
  [/^Układ współrzędnych:/m, 'Coordinate system:'.padEnd(20)],
  [/\(rysunek w raporcie HTML i PDF\)/g, '(drawing in the HTML and PDF report)'],
  [/Rysunek w skali 1:(\d+) \(przy druku A4 w skali 100 %\)\./g, 'Drawing at scale 1:$1 (when printed on A4 at 100 %).'],
  [/<title>Rysunek w skali/g, '<title>Drawing at scale'],
  [/ Układ ([^<]*?), północ siatki \(oś X\) u góry\./g, ' System $1, grid north (X axis) at the top.'],
  [/ Północ siatki \(oś X\) u góry\./g, ' Grid north (X axis) at the top.'],
  [/ Czerwone: punkty wyznaczone\./g, ' Red: determined points.'],
  [/aria-label="Północ"/g, 'aria-label="North"'],
  [/aria-label="Podziałka"/g, 'aria-label="Scale bar"'],
]

export function renderReport(report: object, format: 'txt' | 'html'): string {
  const out = w.render_report(JSON.stringify(report), format)
  return lang === 'pl' ? out : REPORT_EN.reduce((t, [from, to]) => t.replace(from, to), out)
}

export { epsgOf } from './crs'

const xy = (a: Float64Array | undefined, i = 0): XY | null => (a ? { x: a[i], y: a[i + 1] } : null)
const flat = (pts: XY[]) => pts.flatMap((p) => [p.x, p.y])

export function azimuthDistance(a: XY, b: XY): { azimuth: number; distance: number } | null {
  const r = w.azimuth_distance(a.x, a.y, b.x, b.y)
  if (!r) return null
  const out = { azimuth: r.azimuth_grad, distance: r.distance }
  r.free()
  return out
}

export function lineReduction(epsg: number, a: XY, b: XY) {
  const r = w.line_reduction(epsg, a.x, a.y, b.x, b.y) ?? geoNow()?.crs_line(epsg, a.y, a.x, b.y, b.x)
  return r ? { scale: r[0], ellipsoidal: r[1], convergence: r[2] } : null
}

/** Przeliczenie (wschód, północ) modułem układów; `null`, gdy się nie da albo modułu jeszcze nie ma. */
function between(from: number, to: number, e: number, n: number): [number, number] | null {
  try {
    const q = geoNow()?.crs_transform(from, to, new Float64Array([e, n]))
    return q && Number.isFinite(q[0]) && Number.isFinite(q[1]) ? [q[0], q[1]] : null
  } catch {
    return null
  }
}

export function transformXY(from: number, to: number, p: XY): XY | null {
  const own = xy(w.transform(from, to, p.x, p.y))
  if (own) return own
  const q = between(from, to, p.y, p.x)
  return q && { x: q[1], y: q[0] }
}

export function toGeodetic(epsg: number, p: XY): { lat: number; lon: number } | null {
  const g = w.to_geodetic(epsg, p.x, p.y)
  if (g) return { lat: g[0], lon: g[1] }
  const q = between(epsg, 4326, p.y, p.x)
  return q && { lat: q[1], lon: q[0] }
}

export function polar(station: XY, azimuthGrad: number, distance: number): XY {
  return xy(w.polar(station.x, station.y, azimuthGrad, distance))!
}

export function lineOffset(a: XY, b: XY, p: XY): { along: number; offset: number } | null {
  const r = w.line_offset(a.x, a.y, b.x, b.y, p.x, p.y)
  return r ? { along: r[0], offset: r[1] } : null
}

export function pointFromOffset(a: XY, b: XY, along: number, offset: number): XY | null {
  return xy(w.point_from_offset(a.x, a.y, b.x, b.y, along, offset))
}

export function lineIntersection(a: XY, b: XY, c: XY, d: XY): XY | null {
  return xy(w.line_intersection(flat([a, b, c, d])))
}

/** Wcięcie kątowe w przód z kątów wewnętrznych α (przy A) i β (przy B) [g]. */
export function angleIntersection(a: XY, b: XY, alpha: number, beta: number, left: boolean): XY | null {
  return xy(w.angle_intersection(flat([a, b]), alpha, beta, left))
}

export type IntObs = { kind: 'dist'; from: XY; d: number } | { kind: 'angle'; at: XY; ref: XY; angle: number }

/** Wcięcie z wyrównaniem z kątów [g] i długości [m]; poprawki w cc (kąty) i mm (długości). */
export function intersectionLsq(obs: IntObs[], sigmaCc: number, sigmaMm: number, pick: number) {
  const flatObs = obs.flatMap((o) =>
    o.kind === 'dist' ? [0, o.from.x, o.from.y, 0, 0, o.d] : [1, o.at.x, o.at.y, o.ref.x, o.ref.y, o.angle],
  )
  const r = JSON.parse(w.intersection_lsq(new Float64Array(flatObs), sigmaCc, sigmaMm, pick))
  return {
    p: { x: r.x, y: r.y } as XY,
    residuals: r.residuals as number[],
    m0: r.m0 as number | null,
    mx: r.mx as number,
    my: r.my as number,
    solutions: (r.solutions as [number, number][]).map(([x, y]) => ({ x, y })),
  }
}

const pointList = (a: Float64Array | number[]): XY[] => {
  const out: XY[] = []
  for (let i = 0; i + 1 < a.length; i += 2) out.push({ x: a[i], y: a[i + 1] })
  return out
}

/** Przecięcie prostej A→B z okręgiem o środku C (0, 1 albo 2 punkty, wzdłuż prostej od A). */
export function lineCircle(a: XY, b: XY, c: XY, r: number): XY[] {
  return pointList(w.line_circle(flat([a, b, c]), r))
}

/** Przecięcie prostej równoległej do A→B (odsunięcie w prawo dodatnie) z prostą C→D. */
export function parallelIntersection(a: XY, b: XY, offset: number, c: XY, d: XY): XY | null {
  return xy(w.parallel_intersection(flat([a, b, c, d]), offset))
}

/** Podział odcinka A→B na n części albo co `step` m (gdy step > 0). */
export function divideSegment(a: XY, b: XY, n: number, step: number): XY[] {
  return pointList(w.divide_segment(flat([a, b]), n, step))
}

/** Spodek prostopadłej z P na prostą A→B. */
export function perpendicularFoot(a: XY, b: XY, p: XY): XY | null {
  return xy(w.perpendicular_foot(flat([a, b, p])))
}

export function distanceIntersection(a: XY, ra: number, b: XY, rb: number): { left: XY; right: XY } | null {
  const r = w.distance_intersection(a.x, a.y, ra, b.x, b.y, rb)
  return r ? { left: xy(r, 0)!, right: xy(r, 2)! } : null
}

export function polygonArea(epsg: number, pts: XY[]): { grid: number; ellipsoidal: number } | null {
  const r = w.polygon_area(epsg, flat(pts))
  if (r) return { grid: r[0], ellipsoidal: r[1] }
  const ell = geoNow()?.crs_area(epsg, new Float64Array(pts.flatMap((p) => [p.y, p.x])))
  if (ell === undefined) return null
  const grid = Math.abs(pts.reduce((s, p, i) => s + (p.y - pts[0].y) * (pts[(i + 1) % pts.length].x - pts.at(i - 1)!.x), 0) / 2)
  return { grid, ellipsoidal: ell }
}

export interface TraverseOut {
  /** Wierzchołki od początkowego (zamknięty bez powtórzenia początku). */
  points: XY[]
  /** Azymuty boków po wyrównaniu [g]. */
  azimuths: number[]
  angleCorrections: number[]
  dxCorrections: number[]
  dyCorrections: number[]
  angularMisclosure: number | null
  fx: number | null
  fy: number | null
  length: number
}

const TRAVERSE_KIND = { connected: 0, closed: 1, open: 2 } as const

/** Ciąg poligonowy z wyrównaniem przybliżonym (rdzeń). Kąty w gradach. Rzuca wyjątek z opisem błędu. */
export function traverse(
  kind: keyof typeof TRAVERSE_KIND,
  known: { back: XY; start: XY; end?: XY; forward?: XY },
  anglesGrad: number[],
  distances: number[],
  right: boolean,
): TraverseOut {
  const k = [known.back, known.start, known.end, known.forward].flatMap((p) => (p ? [p.x, p.y] : [NaN, NaN]))
  const r = JSON.parse(
    w.traverse(
      TRAVERSE_KIND[kind],
      new Float64Array(k),
      new Float64Array(anglesGrad),
      new Float64Array(distances),
      right,
    ),
  )
  const pts: XY[] = []
  for (let i = 0; i < r.points.length; i += 2) pts.push({ x: r.points[i], y: r.points[i + 1] })
  return { ...r, points: pts }
}

/** Orientacja stanowiska: stała [g] i dla każdego nawiązania odchyłka [g] oraz długość celowej. */
export function tachyOrientation(station: XY, refs: { p: XY; hz: number }[]) {
  const r = w.tachy_orientation(station.x, station.y, new Float64Array(refs.flatMap((x) => [x.p.x, x.p.y, x.hz])))
  return {
    constant: r[0],
    refs: refs.map((_, i) => ({ residual: r[1 + 2 * i], distance: r[2 + 2 * i] })),
  }
}

export interface TachyShot {
  p: XY
  azimuth: number
  horizontal: number
  reduced: number
  dh: number | null
  h: number | null
}

/** Pikieta ze stanowiska zorientowanego stałą [g]. Kąty w gradach; brak wartości jako null. */
export function tachyShot(
  station: XY & { h: number | null; instrument: number },
  constant: number,
  m: { hz: number; zenith: number | null; distance: number; target: number },
  o: { curvature: boolean; toEllipsoid: boolean; scale: number },
): TachyShot {
  const r = w.tachy_shot(
    station.x,
    station.y,
    station.h ?? NaN,
    station.instrument,
    constant,
    m.hz,
    m.zenith ?? NaN,
    m.distance,
    m.target,
    o.curvature,
    o.toEllipsoid,
    o.scale,
  )
  const n = (v: number) => (Number.isNaN(v) ? null : v)
  return { p: { x: r[0], y: r[1] }, azimuth: r[2], horizontal: r[3], reduced: r[4], dh: n(r[5]), h: n(r[6]) }
}

/** Elementy tyczenia [g, m]; null, gdy punkty się pokrywają. */
export function stakeout(station: XY, reference: XY, refReading: number, target: XY) {
  const r = w.stakeout(flat([station, reference, target]), refReading)
  return r ? { azimuth: r[0], reading: r[1], angle: r[2], grid: r[3] } : null
}

/** Długość w układzie na długość do odmierzenia w terenie. */
export function gridToTerrain(grid: number, scale: number, height: number | null): number {
  return w.grid_to_terrain(grid, scale, height ?? NaN)
}

/** Wcięcie wstecz z odczytów [g] na co najmniej trzy punkty znane. Rzuca wyjątek z opisem błędu. */
export function resection(obs: { p: XY; reading: number }[]) {
  const r = w.resection(new Float64Array(obs.flatMap((o) => [o.p.x, o.p.y, o.reading])))
  const n = (v: number) => (Number.isNaN(v) ? null : v)
  return {
    p: { x: r[0], y: r[1] },
    orientation: r[2],
    m0cc: n(r[3]),
    mx: n(r[4]),
    my: n(r[5]),
    danger: r[6],
    residualsCc: Array.from(r.slice(7)),
  }
}

/** Ocena obserwacji po wyrównaniu sieci: poprawka i błąd założony w cc albo mm. */
export interface NetCheck {
  wiersz: number
  rodzaj?: 'kierunek' | 'kat' | 'dlugosc' | 'dx' | 'dy' | 'x' | 'y'
  v: number
  sigma: number
  /** Część nadliczbowa 0–1. */
  r: number
  /** Poprawka standaryzowana; `null`, gdy obserwacji nic nie kontroluje. */
  w: number | null
}
export interface NetQuality {
  nadliczbowe: number
  m0: number | null
  m0_od: number | null
  m0_do: number | null
  podejrzana: number | null
  swobodna: boolean
}
export interface NetworkResult {
  punkty: (XY & { id: string; staly: boolean; mx: number; my: number; mp: number; a: number; b: number; azymut: number })[]
  obserwacje: NetCheck[]
  ocena: NetQuality
  /** Obrót i skala wektorów GNSS, gdy były wyznaczane. */
  gnss: { obrot_cc: number; m_obrot_cc: number; skala_ppm: number; m_skala_ppm: number } | null
}
export interface LevellingResult {
  punkty: { id: string; staly: boolean; h: number; mh: number }[]
  obserwacje: NetCheck[]
  ocena: NetQuality
}

/** Wyrównanie sieci poziomej; `epsg` to układ punktów, `reduce` włącza redukcję odwzorowawczą długości. Rzuca wyjątek z opisem błędu. */
export function adjustNetwork(
  input: {
    punkty: { id: string; x?: number; y?: number; h?: number | null; staly: boolean }[]
    obserwacje: { st: string; cel: string; seria: string; kierunek: number | null; dlugosc: number | null }[]
    /** Wektory GNSS: ΔX, ΔY, ΔZ geocentryczne [m] i ich dokładność (3 błędy średnie [m] albo 6 kowariancji [m²]). */
    wektory: { od: string; do: string; d: number[]; s?: number[]; cov?: number[] }[]
    pozycje: { id: string; x: number; y: number; mm?: number }[]
    bledy: { kierunek_cc: number; dlugosc_mm: number; ppm: number; gnss_mm: number; gnss_ppm: number; gnss_mnoznik: number; pozycja_mm: number }
    gnss_dopasuj: boolean
    geoida: number
  },
  epsg: number,
  reduce: boolean,
): NetworkResult {
  return JSON.parse(w.adjust_network(JSON.stringify(input), epsg, reduce))
}

/** Położenie warstwy z wpasowania: `at` to wschód, północ i wysokość, kąty w gradach, odchyłki w metrach. */
export interface PlaceFit {
  at: [number, number, number | null]
  turn: number
  tilt: [number, number]
  scale: number
  m0: number | null
  m0h: number | null
  /** `v`: odchyłki (wschód, północ, wysokość); `bez`: odległość od wpasowania na pozostałe punkty. */
  punkty: { v: [number, number, number | null]; bez: number | null }[]
}
/** Wpasowanie chmury albo modelu 3D na punkty dostosowania. Rzuca wyjątek z opisem błędu. */
export function fitPlace(input: { punkty: { plik: number[]; e: number; n: number; h: number | null }[]; skala: boolean; pochylenie: boolean; yUp: boolean }): PlaceFit {
  try {
    return JSON.parse(w.fit_place(JSON.stringify(input)))
  } catch (e) {
    throw new Error(coreText(e instanceof Error ? e.message : String(e)))
  }
}

/** Wyrównanie sieci niwelacyjnej. Rzuca wyjątek z opisem błędu. */
export function adjustLevelling(input: {
  repery: { id: string; h: number | null; staly: boolean }[]
  odcinki: { od: string; do: string; dh: number; km: number }[]
  mm_km: number
}): LevellingResult {
  return JSON.parse(w.adjust_levelling(JSON.stringify(input)))
}

export function parsePoints(text: string, yx: boolean): { points: Pt[]; errors: string[] } {
  const r = w.parse_points(text, yx)
  const [ids, coords, codes, errors] = [r.ids, r.coords, r.codes, r.errors]
  r.free()
  const points = ids.map((id, i) => {
    const h = coords[3 * i + 2]
    return { id, x: coords[3 * i], y: coords[3 * i + 1], h: Number.isNaN(h) ? null : h, code: codes[i] }
  })
  return { points, errors: errors.map(coreText) }
}

export function writePoints(points: Pt[], yx: boolean, decimals: number): string {
  return w.write_points(
    points.map((p) => p.id),
    points.flatMap((p) => [p.x, p.y, p.h ?? NaN]),
    points.map((p) => p.code),
    yx,
    decimals,
  )
}

/** Punkty jako DXF (R12, Windows-1250): znak, numer, wysokość i kod na osobnych warstwach. */
export function pointsDxf(points: Pt[], textHeight: number, heights: boolean, codes: boolean): Uint8Array {
  return w.points_dxf(
    points.map((p) => p.id),
    points.flatMap((p) => [p.x, p.y, p.h ?? NaN]),
    points.map((p) => p.code),
    textHeight,
    heights,
    codes,
  )
}

/** Transformacja płaska z punktów dostosowania i przeliczenie punktów (Helmert albo afiniczna). */
export function planeTransform(kind: 'helmert' | 'affine', from: XY[], to: XY[], points: XY[], hausbrandt: boolean) {
  const r = w.plane_transform(kind === 'helmert' ? 0 : 1, flat(from), flat(to), flat(points), hausbrandt)
  const n = from.length
  return {
    m0: Number.isNaN(r[0]) ? null : r[0],
    scale: { x: r[1], y: r[2] },
    /** Obrót osi x i y [g], zgodnie z ruchem wskazówek zegara. */
    rotation: { x: r[3], y: r[4] },
    residuals: pointList(r.slice(5, 5 + 2 * n)),
    /** Kontrola bez punktu: odległość od transformacji z pozostałych punktów i odchyłka dopuszczalna
     *  [m]; `null`, gdy bez punktu zostaje za mało obserwacji nadliczbowych. */
    checks: pointList(r.slice(5 + 2 * n, 5 + 4 * n)).map((c) =>
      Number.isNaN(c.x) ? null : { misfit: c.x, limit: c.y, suspect: c.x > c.y },
    ),
    points: pointList(r.slice(5 + 4 * n)),
  }
}

/** Podział działki: równolegle do prostej A→B (`dir`) albo z wierzchołka o indeksie `start`. */
export function divideParcel(poly: XY[], dir: [XY, XY] | null, start: number, parts: number[]) {
  const r = JSON.parse(w.divide_parcel(flat(poly), flat(dir ?? []), start, new Float64Array(parts))) as {
    cuts: [number, number][][]
    areas: number[]
    outside: boolean
  }
  return { cuts: r.cuts.map((c) => c.map(([x, y]) => ({ x, y }))), areas: r.areas, outside: r.outside }
}

/** Rozrzucenie odchyłki pola na części proporcjonalnie, zaokrąglone do `unit` z zachowaniem sumy. */
export function distributeArea(total: number, parts: number[], unit: number): number[] {
  return Array.from(w.distribute_area(total, new Float64Array(parts), unit))
}
