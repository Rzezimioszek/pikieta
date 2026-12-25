// Zasady pól warstwy: lista dozwolonych wartości, pole wymagane, zakres, wartość początkowa i podpis.
// Zapisują się z warstwą, jak style; plik źródłowy ich nie zna.
import { T } from './i18n'

export interface FieldRule {
  /** Podpis w formularzu zamiast nazwy pola. */
  label?: string
  /** Dozwolone wartości i ich opisy. */
  list?: [value: string, text: string][]
  required?: boolean
  min?: number
  max?: number
  /** Wartość nowego obiektu; `$dzis` i `$teraz` wstawiają datę i czas. */
  initial?: string
}
export type FormRules = Record<string, FieldRule>

const number = (v: string) => (v.trim() === '' ? NaN : Number(v.trim().replace(',', '.')))

/** Powód, dla którego wartość nie spełnia zasady; pusty, gdy spełnia. */
export function broken(rule: FieldRule | undefined, value: string): string {
  if (!rule) return ''
  if (value.trim() === '') return rule.required ? T('pole jest wymagane') : ''
  if (rule.list?.length && !rule.list.some(([v]) => v === value)) return T('wartości „{0}” nie ma na liście', value)
  if (rule.min !== undefined || rule.max !== undefined) {
    const n = number(value)
    if (!Number.isFinite(n)) return T('to nie jest liczba')
    if (rule.min !== undefined && n < rule.min) return T('najmniej {0}', rule.min)
    if (rule.max !== undefined && n > rule.max) return T('najwięcej {0}', rule.max)
  }
  return ''
}

/** Wartość początkowa nowego obiektu. */
export function initialOf(rule: FieldRule, now = new Date()): string {
  const two = (v: number) => String(v).padStart(2, '0')
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
  return (rule.initial ?? '').replaceAll('$dzis', day).replaceAll('$teraz', `${day}T${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`)
}

/** Lista z pola tekstowego: w wierszu wartość i po średniku opis. */
export const listFrom = (text: string): [string, string][] =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf(';')
      const v = (i < 0 ? l : l.slice(0, i)).trim()
      return [v, i < 0 ? v : l.slice(i + 1).trim() || v]
    })
export const listText = (list: [string, string][] | undefined) => (list ?? []).map(([v, t]) => (t === v ? v : `${v}; ${t}`)).join('\n')

/** Zasada bez pustych ustawień; `null`, gdy nic nie zostało. */
export function tidy(r: FieldRule): FieldRule | null {
  const out: FieldRule = {}
  if (r.label?.trim()) out.label = r.label.trim()
  if (r.list?.length) out.list = r.list
  if (r.required) out.required = true
  if (Number.isFinite(r.min)) out.min = r.min
  if (Number.isFinite(r.max)) out.max = r.max
  if (r.initial?.trim()) out.initial = r.initial.trim()
  return Object.keys(out).length ? out : null
}

/** Zasady z projektu: klasa → pole → zasada, bez nieznanych wartości. */
export function readForms(v: unknown): Record<string, FormRules> {
  const out: Record<string, FormRules> = {}
  if (!v || typeof v !== 'object') return out
  for (const [cls, fields] of Object.entries(v)) {
    const rules: FormRules = {}
    for (const [k, r] of Object.entries((fields ?? {}) as Record<string, Partial<FieldRule> | null>)) {
      if (!r || typeof r !== 'object') continue
      const list = Array.isArray(r.list) ? r.list.filter((p) => Array.isArray(p) && p.length === 2).map((p): [string, string] => [String(p[0]), String(p[1])]) : undefined
      const t = tidy({ label: typeof r.label === 'string' ? r.label : undefined, list, required: r.required === true, min: r.min as number, max: r.max as number, initial: typeof r.initial === 'string' ? r.initial : undefined })
      if (t) rules[k] = t
    }
    if (Object.keys(rules).length) out[cls] = rules
  }
  return out
}

/** Zasady z pliku QML: listy wartości, pola wymagane, wartości domyślne i aliasy. */
export function formFromQml(text: string): FormRules {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  const out: FormRules = {}
  const rule = (k: string | null) => (k ? (out[k] ??= {}) : {})
  const option = (e: Element | null | undefined, name: string) => [...(e?.children ?? [])].find((c) => c.getAttribute('name') === name)
  for (const f of doc.querySelectorAll('fieldConfiguration > field')) {
    const w = f.querySelector('editWidget')
    const top = w?.querySelector('config > Option')
    if (w?.getAttribute('type') === 'ValueMap') {
      const map = option(top, 'map')
      // Nowsze pliki: lista słowników z jedną parą opis → wartość; starsze: jeden słownik.
      const pairs = [...(map?.querySelectorAll('Option[value]') ?? [])]
      const list = pairs.map((o): [string, string] => [o.getAttribute('value') ?? '', o.getAttribute('name') ?? '']).filter(([v]) => v !== '' && !/^\{2839923C-/.test(v))
      if (list.length) rule(f.getAttribute('name')).list = list
    } else if (w?.getAttribute('type') === 'Range') {
      const [lo, hi] = ['Min', 'Max'].map((k) => Number(option(top, k)?.getAttribute('value')))
      if (Number.isFinite(lo)) rule(f.getAttribute('name')).min = lo
      if (Number.isFinite(hi)) rule(f.getAttribute('name')).max = hi
    }
  }
  for (const c of doc.querySelectorAll('constraints > constraint')) if (Number(c.getAttribute('notnull_strength')) > 0) rule(c.getAttribute('field')).required = true
  for (const a of doc.querySelectorAll('aliases > alias')) if (a.getAttribute('name')) rule(a.getAttribute('field')).label = a.getAttribute('name')!
  for (const d of doc.querySelectorAll('defaults > default')) {
    const e = d.getAttribute('expression')?.trim() ?? ''
    // Z wyrażeń domyślnych da się przenieść stałą i bieżącą datę.
    const text = /^'((?:[^']|'')*)'$/.exec(e)
    const value = text ? text[1].replaceAll("''", "'") : /^-?\d+(\.\d+)?$/.test(e) ? e : /^now\(\)$/i.test(e) ? '$teraz' : /^(\$now|to_date\(\s*now\(\)\s*\)|current_date)$/i.test(e) ? '$dzis' : ''
    if (value) rule(d.getAttribute('field')).initial = value
  }
  for (const [k, r] of Object.entries(out)) {
    const t = tidy(r)
    if (t) out[k] = t
    else delete out[k]
  }
  return out
}
