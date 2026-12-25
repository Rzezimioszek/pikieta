// Wykres z atrybutów warstwy na arkuszu: słupki poziome (porównanie wielkości) albo koło (udziały kilku grup).
import { LOCALE, T } from '../i18n'
import type { Box, ChartItem } from './layout'

export interface ChartRow {
  name: string
  value: number
  /** Barwa klasy ze stylu warstwy, gdy styl dzieli obiekty według tego samego pola. */
  color?: string
}
/** Jedna barwa słupków i stały porządek barw koła, rozróżnialny także przy ślepocie barw. */
const BAR = '#2a78d6'
const PIE = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300']
const REST = '#b5b5b0'
const [INK, SOFT] = ['#111', '#555']
/** Tyle grup pokazuje koło; więcej wycinków nie da się porównać. */
export const MAX_SLICES = 6

const f = (v: number) => String(Math.round(v * 1000) / 1000)
type Text = (x: number, y: number, t: string, mm: number, o?: { bold?: boolean; anchor?: string; color?: string }) => string

/** Największe grupy, a pozostałe razem na końcu. */
export function topRows(rows: ChartRow[], n: number): (ChartRow & { rest?: boolean })[] {
  const list = rows.filter((r) => Number.isFinite(r.value) && r.value > 0).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name))
  if (list.length <= n) return list
  const tail = list.slice(Math.max(0, n - 1))
  return [...list.slice(0, Math.max(0, n - 1)), { name: T('pozostałe ({0})', tail.length), value: tail.reduce((s, r) => s + r.value, 0), rest: true }]
}

export function drawChart(i: ChartItem, rows: ChartRow[] | string | undefined, text: Text, width: (t: string, bold: boolean) => number): string {
  const mm = (i.size * 25.4) / 72
  let out = ''
  const b: Box = { x: i.x, y: i.y, w: i.w, h: i.h }
  if (i.title) {
    out += text(b.x, b.y + mm * 1.3, i.title, mm * 1.25, { bold: true })
    b.y += mm * 2.3
    b.h -= mm * 2.3
  }
  if (typeof rows !== 'object') return out + text(b.x, b.y + mm, rows ?? T('Wybierz warstwę i pole.'), mm, { color: SOFT })
  const total = rows.reduce((s, r) => s + Math.max(0, r.value || 0), 0)
  if (!(total > 0)) return out + text(b.x, b.y + mm, T('Brak wartości do pokazania.'), mm, { color: SOFT })
  const digits = total >= 1000 ? 0 : total >= 10 ? 1 : 2
  const whole = rows.every((r) => Number.isInteger(r.value))
  const show = (v: number) => {
    const n = `${v.toLocaleString(LOCALE, { maximumFractionDigits: whole ? 0 : digits })}${i.unit ? ` ${i.unit}` : ''}`
    return i.percent ? `${n} (${((v / total) * 100).toLocaleString(LOCALE, { maximumFractionDigits: 1 })}%)` : n
  }
  /** Tekst skrócony do szerokości. */
  const cut = (t: string, w: number) => {
    if (width(t, false) * mm <= w) return t
    let s = t
    while (s.length > 1 && width(`${s}…`, false) * mm > w) s = s.slice(0, -1)
    return `${s}…`
  }
  const row = mm * 1.75

  if (i.kind === 'pie') {
    const list = topRows(rows, Math.min(MAX_SLICES, Math.max(2, Math.floor(b.h / row))))
    const r = Math.max(2, Math.min(b.h, b.w * 0.45) / 2)
    const [cx, cy] = [b.x + r, b.y + r]
    let from = -Math.PI / 2
    const at = (a: number) => `${f(cx + r * Math.cos(a))} ${f(cy + r * Math.sin(a))}`
    // Barwy z mapy tylko, gdy mają je wszystkie wycinki.
    const own = i.mapColors && list.every((s) => s.rest || s.color)
    list.forEach((s, k) => {
      const turn = (s.value / total) * 2 * Math.PI
      const color = s.rest ? REST : own ? s.color! : PIE[k]
      out +=
        list.length === 1
          ? `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${color}"/>`
          : `<path d="M${f(cx)} ${f(cy)}L${at(from)}A${f(r)} ${f(r)} 0 ${turn > Math.PI ? 1 : 0} 1 ${at(from + turn)}z" fill="${color}" stroke="#fff" stroke-width="0.5" stroke-linejoin="round"/>`
      from += turn
      const [x, y] = [cx + r + mm * 1.5, b.y + k * row]
      out += `<rect x="${f(x)}" y="${f(y + row * 0.5 - mm * 0.4)}" width="${f(mm * 0.8)}" height="${f(mm * 0.8)}" rx="0.3" fill="${color}"/>`
      const value = show(s.value)
      const room = b.x + b.w - (x + mm * 1.3) - width(value, false) * mm - mm
      out += text(x + mm * 1.3, y + row * 0.5 + mm * 0.35, cut(s.name, Math.max(mm * 2, room)), mm) + text(b.x + b.w, y + row * 0.5 + mm * 0.35, value, mm, { anchor: 'end', color: SOFT })
    })
    return out
  }

  const list = topRows(rows, Math.max(1, Math.floor(b.h / row)))
  const names = Math.min(b.w * 0.4, Math.max(...list.map((r) => width(r.name, false) * mm)) + 0.1)
  const values = Math.max(...list.map((r) => width(show(r.value), false) * mm))
  const [x0, long] = [b.x + names + mm * 0.6, Math.max(2, b.w - names - values - mm * 1.4)]
  const most = Math.max(...list.map((r) => r.value))
  const thick = Math.min(row * 0.6, 6)
  list.forEach((s, k) => {
    const mid = b.y + (k + 0.5) * row
    const w = Math.max(0.2, (s.value / most) * long)
    const r = Math.min(0.8, w / 2, thick / 2)
    // Zaokrąglony tylko koniec z wartością; początek stoi na osi.
    out += `<path d="M${f(x0)} ${f(mid - thick / 2)}h${f(w - r)}a${f(r)} ${f(r)} 0 0 1 ${f(r)} ${f(r)}v${f(thick - 2 * r)}a${f(r)} ${f(r)} 0 0 1 ${f(-r)} ${f(r)}h${f(r - w)}z" fill="${s.rest ? REST : i.mapColors && s.color ? s.color : BAR}"/>`
    out += text(x0 - mm * 0.6, mid + mm * 0.35, cut(s.name, names), mm, { anchor: 'end' }) + text(x0 + w + mm * 0.5, mid + mm * 0.35, show(s.value), mm, { color: SOFT })
  })
  return `${out}<path d="M${f(x0)} ${f(b.y)}v${f(list.length * row)}" stroke="${INK}" stroke-width="0.2"/>`
}
