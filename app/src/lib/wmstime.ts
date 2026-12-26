// Wymiar czasu usług WMS (`<Dimension name="time">`): lista dat i przedziały `od/do/krok` z opisu usługi.
import { LOCALE } from './i18n'

/** Więcej dat nie zmieści się na suwaku; zostają najnowsze. */
const MAX_STEPS = 5000

const isPresent = (s: string) => /^(present|current|now)$/i.test(s)
const parse = (s: string, now: Date) => (isPresent(s) ? now : new Date(/^\d{4}$/.test(s) ? `${s}-01-01` : /^\d{4}-\d{2}$/.test(s) ? `${s}-01` : s))

/** Krok ISO 8601 (`P1M`, `P1Y`, `PT15M`); `null`, gdy nieczytelny albo zerowy. */
export function period(s: string): { months: number; ms: number } | null {
  const m = /^P(?:([\d.]+)Y)?(?:([\d.]+)M)?(?:([\d.]+)W)?(?:([\d.]+)D)?(?:T(?:([\d.]+)H)?(?:([\d.]+)M)?(?:([\d.]+)S)?)?$/.exec(s.trim())
  if (!m) return null
  const n = m.slice(1).map((x) => Number(x ?? 0))
  const months = n[0] * 12 + n[1]
  const ms = ((n[2] * 7 + n[3]) * 24 * 3600 + n[4] * 3600 + n[5] * 60 + n[6]) * 1000
  return months + ms > 0 && Number.isInteger(months) ? { months, ms } : null
}

/** Daty z opisu usługi, od najstarszej, zapisane tak, jak podaje je usługa. */
export function timeSteps(extent: string, now = new Date()): string[] {
  const out: string[] = []
  for (const part of extent.split(',').map((x) => x.trim()).filter(Boolean)) {
    const [from, to, step] = part.split('/')
    if (!to) {
      if (!Number.isNaN(parse(from, now).getTime())) out.push(from)
      continue
    }
    const [a, b, p] = [parse(from, now), parse(to, now), period(step ?? '') ?? { months: 0, ms: 86_400_000 }]
    if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || a > b) continue
    // Zapis kolejnych dat jak w dacie początkowej: sama data albo z godziną.
    const text = (d: Date) => (/T/.test(from) ? (/\.\d+Z?$/.test(from) ? d.toISOString() : d.toISOString().replace(/\.\d+/, '')) : d.toISOString().slice(0, 10))
    // Przedział dłuższy niż limit liczymy od końca: najnowsze daty są potrzebne częściej.
    const count = p.months ? ((b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth()) / p.months : (b.getTime() - a.getTime()) / p.ms
    for (let i = Math.max(0, Math.floor(count) - MAX_STEPS); i <= Math.floor(count) + 1; i++) {
      const d = new Date(a.getTime() + i * p.ms)
      if (p.months) {
        d.setTime(a.getTime())
        d.setUTCDate(1)
        d.setUTCMonth(a.getUTCMonth() + i * p.months)
        // 31 stycznia plus miesiąc to koniec lutego, a nie początek marca.
        const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
        d.setUTCDate(Math.min(a.getUTCDate(), last))
      }
      if (d <= b) out.push(text(d))
    }
  }
  const at = (s: string) => parse(s, now).getTime()
  return [...new Set(out)].sort((a, b) => at(a) - at(b)).slice(-MAX_STEPS)
}

/** Data do pokazania: miesiąc i rok, gdy kroki są miesięczne, dzień albo dzień z godziną. */
export function timeLabel(step: string, all: string[]): string {
  const d = parse(step, new Date())
  if (Number.isNaN(d.getTime())) return step
  const near = (ms: number) => all.length > 1 && Math.abs(parse(all[1], d).getTime() - parse(all[0], d).getTime()) >= ms
  const day = 86_400_000
  if (near(360 * day)) return String(d.getUTCFullYear())
  if (near(28 * day)) return d.toLocaleDateString(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  if (near(day) || !/T/.test(step)) return d.toLocaleDateString(LOCALE, { timeZone: 'UTC' })
  return d.toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' })
}

/** Numer kroku najbliższego dacie, nie późniejszego (a gdy wszystkie są późniejsze, pierwszego). */
export function stepAt(steps: string[], value: string): number {
  const t = parse(value, new Date()).getTime()
  let k = 0
  steps.forEach((s, i) => parse(s, new Date()).getTime() <= t && (k = i))
  return k
}

/** Numer kroku oddalonego o rok. */
export function yearOff(steps: string[], i: number, by: 1 | -1): number {
  const d = parse(steps[i], new Date())
  d.setUTCFullYear(d.getUTCFullYear() + by)
  const k = stepAt(steps, d.toISOString())
  return k === i ? Math.min(steps.length - 1, Math.max(0, i + by)) : k
}
