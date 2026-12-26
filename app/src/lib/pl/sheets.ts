// Podział na arkusze map w układach 1992, 2000 i 1965: godło → ramka, miejsce → godło, siatka dla obszaru.
// Same obliczenia, bez sieci. Zgodność z usługami GUGiK (PUWG1992, PUWG2000, PUWG1965) sprawdzona 26.12.2026
// na 130 losowych miejscach w Polsce (`tests/godla.spec.ts`).

export type SheetGrid = '1992' | '2000' | '1965'
export type Box = [west: number, south: number, east: number, north: number]
export interface Sheet {
  grid: SheetGrid
  name: string
  /** Mianownik skali. */
  scale: number
  /** Układ ramki: stopnie (4326) dla 1992, strefa PL-2000 albo 1965. */
  epsg: number
  box: Box
}

export const SHEET_SCALES: Record<SheetGrid, number[]> = {
  '1992': [1_000_000, 500_000, 200_000, 100_000, 50_000, 25_000, 10_000, 5000, 2500, 1250],
  '2000': [10_000, 5000, 2000, 1000, 500],
  '1965': [100_000, 50_000, 25_000, 10_000, 5000, 2000, 1000, 500],
}
/** Strefy układu: numer w godle → EPSG. */
export const SHEET_ZONES: Record<SheetGrid, [number, number][]> = {
  '1992': [],
  '2000': [[5, 2176], [6, 2177], [7, 2178], [8, 2179]],
  '1965': [[1, 3120], [2, 2172], [3, 2173], [4, 2174], [5, 2175]],
}

/** Początek (zachód, północ) podziału 1965 w metrach: narożnik arkusza 1:100 000 o cyfrach 0 i 0. */
const START65: Record<number, [number, number]> = { 1: [4_352_000, 5_680_000], 2: [4_352_000, 6_000_000], 3: [3_264_000, 6_160_000], 4: [3_520_000, 5_800_000], 5: [128_000, 1_000_000] }

/**
 * Środki stref 1965 [długość, szerokość] i wagi dobrane na odpowiedziach usługi GUGiK. Granice stref idą po dawnych
 * województwach, więc to tylko podpowiedź: na 108 miejsc trafna w 102.
 */
const CENTRES65: [zone: number, lon: number, lat: number, weight: number][] = [[1, 21.0833, 50.625, 1.04], [2, 21.5028, 53.0019, -0.81], [3, 17.0083, 53.5833, 0.27], [4, 16.6722, 51.6708, 1.35], [5, 18.9583, 50.3, -0.44]]
export const zone65 = (lon: number, lat: number) =>
  CENTRES65.map(([z, x, y, w]) => [z, ((x - lon) * 0.62) ** 2 + (y - lat) ** 2 - w]).sort((a, b) => a[1] - b[1])[0][0]

/** Część `[wiersz, kolumna]` ramki podzielonej na `n` × `n`, wiersze od północy. */
const part = ([w, s, e, n]: Box, k: number, row: number, col: number): Box => {
  const [dx, dy] = [(e - w) / k, (n - s) / k]
  return [w + col * dx, n - (row + 1) * dy, w + (col + 1) * dx, n - row * dy]
}
/** Znak części: litera albo cyfra, od zachodu, wierszami od północy. */
interface Step {
  scale: number
  n: number
  write: (i: number) => string
  read: (s: string) => number
}
const digit = (scale: number): Step => ({ scale, n: 2, write: (i) => String(i + 1), read: (s) => (/^[1-4]$/.test(s) ? Number(s) - 1 : -1) })
const letter = (scale: number, first: string): Step => ({ scale, n: 2, write: (i) => String.fromCharCode(first.charCodeAt(0) + i), read: (s) => ({ a: 0, b: 1, c: 2, d: 3 })[s.toLowerCase()] ?? -1 })
const FIFTH: Step = { scale: 2000, n: 5, write: (i) => String(i + 1).padStart(2, '0'), read: (s) => (/^\d\d$/.test(s) && Number(s) >= 1 && Number(s) <= 25 ? Number(s) - 1 : -1) }

const pick = (box: Box, step: Step, i: number) => part(box, step.n, Math.floor(i / step.n), i % step.n)

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI', 'XXII', 'XXIII', 'XXIV', 'XXV', 'XXVI', 'XXVII', 'XXVIII', 'XXIX', 'XXX', 'XXXI', 'XXXII', 'XXXIII', 'XXXIV', 'XXXV', 'XXXVI']
const STEPS92 = [letter(50_000, 'A'), letter(25_000, 'a'), digit(10_000), digit(5000), digit(2500), digit(1250)]

function parse92(name: string): Sheet | null {
  const [band, zone, ...rest] = name.split('-')
  const row = band.toUpperCase().charCodeAt(0) - 65
  const col = Number(zone) - 31
  if (!/^[A-V]$/i.test(band) || !(col >= 0 && col < 30)) return null
  let box: Box = [col * 6, row * 4, col * 6 + 6, row * 4 + 4]
  const out = [band.toUpperCase(), zone]
  const done = (scale: number): Sheet => ({ grid: '1992', name: out.join('-'), scale, epsg: 4326, box })
  if (!rest.length) return done(1_000_000)
  const [first, ...parts] = rest
  if (/^[A-D]$/i.test(first)) {
    if (parts.length) return null
    box = pick(box, letter(500_000, 'A'), letter(500_000, 'A').read(first))
    out.push(first.toUpperCase())
    return done(500_000)
  }
  const roman = ROMAN.indexOf(first.toUpperCase())
  if (roman >= 0) {
    if (parts.length) return null
    box = part(box, 6, Math.floor(roman / 6), roman % 6)
    out.push(ROMAN[roman])
    return done(200_000)
  }
  const n = Number(first) - 1
  if (!/^\d{1,3}$/.test(first) || n < 0 || n >= 144 || parts.length > STEPS92.length) return null
  box = part(box, 12, Math.floor(n / 12), n % 12)
  out.push(String(n + 1))
  let scale = 100_000
  for (const [i, p] of parts.entries()) {
    const k = STEPS92[i].read(p)
    if (k < 0) return null
    box = pick(box, STEPS92[i], k)
    out.push(STEPS92[i].write(k))
    scale = STEPS92[i].scale
  }
  return done(scale)
}

/** Część godła po arkuszu 1:10 000 (1965 i 2000): jedna cyfra to 1:5000, dwie 1:2000, trzy 1:1000, cztery 1:500. */
function below(box: Box, tail: string): { box: Box; scale: number } | null {
  if (!tail) return { box, scale: 10_000 }
  const steps = tail.length === 1 ? [[digit(5000), tail] as const] : ([[FIFTH, tail.slice(0, 2)], [digit(1000), tail[2]], [digit(500), tail[3]]] as const).filter((x) => x[1])
  let scale = 0
  for (const [st, s] of steps) {
    const k = st.read(s)
    if (k < 0) return null
    box = pick(box, st, k)
    scale = st.scale
  }
  return { box, scale }
}

function parse00(name: string): Sheet | null {
  const m = /^([5-8])\.(\d{3})\.(\d{1,2})(?:\.(\d{1,2}(?:\.\d){0,2}))?$/.exec(name)
  if (!m || /^\d\.\d/.test(m[4] ?? '')) return null
  const [zone, row, col] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const w = zone * 1e6 + 332_000 + col * 8000
  const s = 4_920_000 + row * 5000
  const r = below([w, s, w + 8000, s + 5000], (m[4] ?? '').replace(/\./g, ''))
  // Słup poniżej 10 bez zera, jak w usłudze GUGiK; na wejściu może być z zerem.
  return r && { grid: '2000', name: [zone, m[2], col, ...(m[4] ? [m[4]] : [])].join('.'), epsg: 2171 + zone, ...r }
}

function parse65(name: string): Sheet | null {
  const m = /^([1-5])(\d)(\d)(?:\.([1-4]{1,3})(?:\.(\d{1,3})(?:\.?([1-4]))?)?)?$/.exec(name)
  if (!m) return null
  const [zone, a, b, quads, tail] = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ?? '', (m[5] ?? '') + (m[6] ?? '')]
  if (tail && (quads.length < 3 || (m[6] && tail.length !== 4))) return null
  const [w, n] = [START65[zone][0] + b * 64_000, START65[zone][1] - a * 40_000]
  let box: Box = [w, n - 40_000, w + 64_000, n]
  for (const q of quads) box = pick(box, digit(0), Number(q) - 1)
  const r = quads.length === 3 ? below(box, tail) : { box, scale: [100_000, 50_000, 25_000][quads.length] }
  // Skala 1:500 z kropką przed ostatnią cyfrą, jak w usłudze GUGiK.
  return r && { grid: '1965', name: tail.length === 4 ? `${name.slice(0, 7)}.${tail.slice(0, 3)}.${tail[3]}` : name, epsg: SHEET_ZONES['1965'][zone - 1][1], ...r }
}

/** Arkusz o podanym godle; `null`, gdy to nie godło żadnego z trzech układów. */
export function parseSheet(text: string): Sheet | null {
  const t = text.trim().replace(/[\s_–]+/g, '-').replace(/-+/g, '-')
  if (/^[A-V]-\d{2}(-|$)/i.test(t)) return parse92(t)
  const dots = text.trim().replace(/[\s\-_]+/g, '.')
  return parse00(dots) ?? parse65(dots)
}

const FIND = /(?<![A-Za-z0-9])[M-N]-3[3-5](?:-(?:[IVX]+|\d{1,3}(?:-[A-D](?:-[a-d](?:-[1-4]){0,4})?)?|[A-D]))?(?![A-Za-z0-9])|(?<![\d.])[5-8]\.\d{3}\.\d{1,2}(?:\.\d{2}(?:\.[1-4]){0,2}|\.[1-4])?(?![\d])|(?<![\d.])[1-5]\d{2}\.[1-4]{3}(?:\.\d{2,3}\.[1-4]|\.\d{1,4})?(?![\d])/gi

/** Godła z dowolnego tekstu: listy, tabeli, nazw plików albo odnośników. Bez powtórzeń, w kolejności z tekstu. */
export function findSheets(text: string): Sheet[] {
  const out = new Map<string, Sheet>()
  for (const [m] of text.matchAll(FIND)) {
    const s = parseSheet(m)
    if (s) out.set(`${s.grid}|${s.name}`, s)
  }
  return [...out.values()]
}

/** Godło miejsca: stopnie (długość, szerokość) dla 1992, metry (wschód, północ) w strefie dla 2000 i 1965. */
export function sheetAt(grid: SheetGrid, scale: number, p: number[], zone = 0): Sheet | null {
  /** Numer części, w której leży punkt. */
  const inside = ([w, s, e, n]: Box, k: number) => {
    const at = (v: number) => Math.min(k - 1, Math.max(0, Math.floor(v * k)))
    return at((n - p[1]) / (n - s)) * k + at((p[0] - w) / (e - w))
  }
  if (grid === '1992') {
    const [row, col] = [Math.floor(p[1] / 4), Math.floor(p[0] / 6)]
    if (row < 0 || row > 21 || col < 0 || col > 29) return null
    const base = `${String.fromCharCode(65 + row)}-${col + 31}`
    const box: Box = [col * 6, row * 4, col * 6 + 6, row * 4 + 4]
    if (scale === 1_000_000) return parse92(base)
    if (scale === 500_000) return parse92(`${base}-${'ABCD'[inside(box, 2)]}`)
    if (scale === 200_000) return parse92(`${base}-${ROMAN[inside(box, 6)]}`)
    let s = parse92(`${base}-${inside(box, 12) + 1}`)!
    for (const st of STEPS92) {
      if (s.scale <= scale) break
      s = parse92(`${s.name}-${st.write(inside(s.box, 2))}`)!
    }
    return s
  }
  let s: Sheet | null
  if (grid === '2000') {
    const [col, row] = [Math.floor((p[0] - zone * 1e6 - 332_000) / 8000), Math.floor((p[1] - 4_920_000) / 5000)]
    if (col < 0 || col > 99 || row < 0 || row > 999) return null
    s = parse00(`${zone}.${String(row).padStart(3, '0')}.${col}`)
  } else {
    const start = START65[zone]
    if (!start) return null
    const [b, a] = [Math.floor((p[0] - start[0]) / 64_000), Math.floor((start[1] - p[1]) / 40_000)]
    if (a < 0 || a > 9 || b < 0 || b > 9) return null
    s = parse65(`${zone}${a}${b}`)
    while (s && s.scale > scale && s.scale > 10_000) s = parse65(`${s.name}${s.scale === 100_000 ? '.' : ''}${inside(s.box, 2) + 1}`)
  }
  if (!s || s.scale <= scale) return s
  const read = grid === '2000' ? parse00 : parse65
  if (scale === 5000) return read(`${s.name}.${inside(s.box, 2) + 1}`)
  s = read(`${s.name}.${FIFTH.write(inside(s.box, 5))}`)
  while (s && s.scale > scale) s = read(`${s.name}${grid === '2000' || s.scale === 1000 ? '.' : ''}${inside(s.box, 2) + 1}`)
  return s
}

/** Arkusze przecinające prostokąt (w układzie jak w `sheetAt`), od północnego zachodu; najwyżej `limit` + 1. */
export function sheetsIn(grid: SheetGrid, scale: number, box: Box, zone = 0, limit = 5000): Sheet[] {
  const first = sheetAt(grid, scale, [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], zone)
  if (!first) return []
  const [dx, dy] = [first.box[2] - first.box[0], first.box[3] - first.box[1]]
  // Środki arkuszy co stały odstęp: błąd zaokrągleń nie przeskoczy na sąsiada.
  const [cx, cy] = [(first.box[0] + first.box[2]) / 2, (first.box[1] + first.box[3]) / 2]
  const eps = 1e-9 * Math.max(1, Math.abs(cx))
  const range = (lo: number, hi: number, c: number, d: number) => [Math.floor((lo + eps - c) / d + 0.5), Math.ceil((hi - eps - c) / d - 0.5)]
  const [i0, i1] = range(box[0], box[2], cx, dx)
  const [j0, j1] = range(box[1], box[3], cy, dy)
  const out: Sheet[] = []
  for (let j = j1; j >= j0; j--)
    for (let i = i0; i <= i1; i++) {
      const s = sheetAt(grid, scale, [cx + i * dx, cy + j * dy], zone)
      if (s) out.push(s)
      if (out.length > limit) return out
    }
  return out
}

/** Ramka jako pierścień (domknięty). W układzie 1992 boki to równoleżniki i południki, więc dostają punkty pośrednie. */
export function sheetRing(s: Sheet, parts = s.grid === '1992' ? 8 : 1): [number, number][] {
  const [w, b, e, n] = s.box
  const corners: [number, number][] = [[w, b], [e, b], [e, n], [w, n]]
  const out = corners.flatMap((p, i) => {
    const q = corners[(i + 1) % 4]
    return Array.from({ length: parts }, (_, k): [number, number] => [p[0] + ((q[0] - p[0]) * k) / parts, p[1] + ((q[1] - p[1]) * k) / parts])
  })
  return [...out, corners[0]]
}
