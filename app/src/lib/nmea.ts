// Zdania NMEA 0183 z odbiornika GNSS: pozycja z jednej epoki złożona z GGA (pozycja, rozwiązanie), GST (błędy),
// GSA (DOP) i RMC/VTG (kierunek ruchu). Bez zależności, żeby dało się sprawdzić osobno.

/** Rodzaj rozwiązania; do pomiaru geodezyjnego nadaje się tylko `fixed`. */
export type Solution = 'fixed' | 'float' | 'dgps' | 'single' | 'other'

export interface Epoch {
  lat: number
  lon: number
  /** Wysokość elipsoidalna anteny [m]; `null`, gdy odbiornik nie podaje odstępu geoidy. */
  ellipsoidal: number | null
  /** Wysokość z geoidy zapisanej w odbiorniku [m]. */
  own: number | null
  solution: Solution
  sats: number
  pdop: number | null
  hdop: number | null
  /** Wiek poprawek [s] i numer stacji. */
  age: number | null
  station: string
  /** Błędy średnie w poziomie i w pionie [m]. */
  acc: number
  accH: number | null
  /** Odbiornik nie podał błędów (GST): oszacowane z rozwiązania i HDOP. */
  estimated: boolean
  /** Kierunek ruchu [°]; `null` w miejscu. */
  heading: number | null
  /** Czas epoki UTC `gg:mm:ss`. */
  utc: string
}

/** Treść zdania bez `$` i sumy kontrolnej; `null`, gdy suma się nie zgadza albo jej nie ma. */
export function check(line: string): string | null {
  const at = line.lastIndexOf('$')
  const m = /^\$([^*]*)\*([0-9a-f]{2})/i.exec(at < 0 ? '' : line.slice(at))
  if (!m) return null
  let sum = 0
  for (let i = 0; i < m[1].length; i++) sum ^= m[1].charCodeAt(i)
  return sum === parseInt(m[2], 16) ? m[1] : null
}

const num = (s: string | undefined) => (s === undefined || s.trim() === '' || !Number.isFinite(Number(s)) ? null : Number(s))
/** `ddmm.mmmm` na stopnie. */
function degrees(v: string | undefined, side: string | undefined): number | null {
  const n = num(v)
  if (n === null || !side) return null
  const d = Math.trunc(n / 100)
  return (d + (n - d * 100) / 60) * (side === 'S' || side === 'W' ? -1 : 1)
}
const SOLUTIONS: Record<string, Solution> = { 1: 'single', 2: 'dgps', 3: 'single', 4: 'fixed', 5: 'float', 9: 'dgps' }
/** Błąd odpowiadający HDOP 1, gdy odbiornik nie podaje własnego [m]. */
const TYPICAL: Record<Solution, number> = { fixed: 0.02, float: 0.4, dgps: 1, single: 3, other: 5 }

export class NmeaReader {
  private rest = ''
  private waiting: string[] | null = null
  private errors: { time: string; acc: number; accH: number | null; at: number } | null = null
  private dop: { pdop: number | null; hdop: number | null } = { pdop: null, hdop: null }
  private move: { heading: number | null; at: number } = { heading: null, at: 0 }
  private timer: ReturnType<typeof setTimeout> | undefined
  /** Poprawne zdania od początku: czy odbiornik w ogóle nadaje NMEA. */
  sentences = 0
  private emit: (e: Epoch | null) => void

  /** `emit` dostaje epokę albo `null`, gdy odbiornik nie ma pozycji. */
  constructor(emit: (e: Epoch | null) => void) {
    this.emit = emit
  }

  push(text: string) {
    const lines = (this.rest + text).split(/\r?\n/)
    this.rest = lines.pop()!.slice(-1024)
    for (const l of lines) this.line(l)
  }
  stop() {
    clearTimeout(this.timer)
    this.waiting = null
  }

  private line(line: string) {
    const body = check(line)
    if (body === null) return
    this.sentences++
    const f = body.split(',')
    const now = Date.now()
    switch (f[0].slice(-3)) {
      case 'GGA':
        this.flush()
        this.waiting = f
        // Błędy i DOP tej samej epoki przychodzą tuż po pozycji.
        this.timer = setTimeout(() => this.flush(), 120)
        break
      case 'GST': {
        const [lat, lon] = [num(f[6]), num(f[7])]
        if (lat !== null && lon !== null) this.errors = { time: f[1], acc: Math.hypot(lat, lon), accH: num(f[8]), at: now }
        break
      }
      case 'GSA':
        this.dop = { pdop: num(f[15]), hdop: num(f[16]) }
        break
      case 'RMC':
        this.turn(num(f[7]), num(f[8]), now)
        break
      case 'VTG':
        this.turn(num(f[5]), num(f[1]), now)
        break
    }
  }
  /** Kierunek tylko w ruchu szybszym niż 0,3 m/s. */
  private turn(knots: number | null, course: number | null, at: number) {
    this.move = { heading: knots !== null && course !== null && knots * 0.514444 > 0.3 ? course : null, at }
  }

  private flush() {
    clearTimeout(this.timer)
    const f = this.waiting
    this.waiting = null
    if (!f) return
    const [lat, lon] = [degrees(f[2], f[3]), degrees(f[4], f[5])]
    if (lat === null || lon === null || f[6] === '0' || !f[6]) return this.emit(null)
    const now = Date.now()
    const solution = SOLUTIONS[f[6]] ?? 'other'
    const hdop = num(f[8]) ?? this.dop.hdop
    const errors = this.errors && (this.errors.time === f[1] || now - this.errors.at < 3000) ? this.errors : null
    const [own, undulation] = [num(f[9]), num(f[11])]
    const guess = TYPICAL[solution] * Math.max(1, hdop ?? 1)
    this.emit({
      lat,
      lon,
      own,
      ellipsoidal: own !== null && undulation !== null ? own + undulation : null,
      solution,
      sats: num(f[7]) ?? 0,
      hdop,
      pdop: this.dop.pdop,
      age: num(f[13]),
      station: f[14] ?? '',
      acc: errors?.acc ?? guess,
      accH: errors ? errors.accH : guess * 1.5,
      estimated: !errors,
      heading: now - this.move.at < 3000 ? this.move.heading : null,
      utc: (f[1] ?? '').replace(/^(\d\d)(\d\d)(\d\d).*/, '$1:$2:$3'),
    })
  }
}
