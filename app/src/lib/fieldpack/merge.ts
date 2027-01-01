// Porównanie trzech stanów obiektu: z chwili spakowania (`base`), z telefonu (`field`) i obecnego na komputerze (`pc`).
// Bez stanu programu, żeby każdy przypadek dało się sprawdzić testem.

export interface State {
  props: Record<string, string>
  /** GeoJSON w układzie projektu; pusty napis: obiekt bez geometrii. */
  geo: string
}
export interface FieldChange {
  key: string
  base: string
  field: string
  pc: string
  /** Po obu stronach wpisano co innego. */
  conflict: boolean
}
export interface Change {
  kind: 'new' | 'edit' | 'delete'
  fields: FieldChange[]
  /** Zmiana geometrii; `conflict`: na komputerze też ją zmieniono. */
  geo: { conflict: boolean } | null
  conflict: boolean
  /** Obiekt zmieniony w terenie, a na komputerze usunięty. */
  gone: boolean
}

const EMPTY = /^(null)?$/i
const YES = /^(true|t|tak)$/i
const NO = /^(false|f|nie)$/i
/** Ta sama wartość, także zapisana inaczej przez inny format: `1.50` i `1.5`, `true` i `1`, `null` i nic. */
export function sameValue(a: string, b: string): boolean {
  ;[a, b] = [a.trim(), b.trim()]
  if (a === b || (EMPTY.test(a) && EMPTY.test(b))) return true
  if (EMPTY.test(a) || EMPTY.test(b)) return false
  // „007” i „7” to różne numery, więc liczby z zerem na początku porównujemy jak tekst.
  const number = /^-?(0|[1-9]\d*)(\.\d+)?(e[-+]?\d+)?$/i
  if (number.test(a) && number.test(b)) return Number(a) === Number(b)
  const bool = (v: string) => (YES.test(v) ? '1' : NO.test(v) ? '0' : v)
  return (YES.test(a) || NO.test(a) || YES.test(b) || NO.test(b)) && bool(a) === bool(b)
}

type Nested = number[] | Nested[]
const isPoint = (c: Nested): c is number[] => typeof c[0] === 'number'
/** Milimetr: tyle gubi zapis i przeliczenie układu. */
const NEAR = 0.001
const near = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) <= NEAR && Math.abs(a[1] - b[1]) <= NEAR && (a[2] === undefined || b[2] === undefined || Math.abs(a[2] - b[2]) <= NEAR)
const line = (a: number[][], b: number[][]) => a.length === b.length && a.every((p, i) => near(p, b[i]))
/** Pierścień może zaczynać się w innym wierzchołku i iść w drugą stronę: to ten sam obszar. */
function ring(a: number[][], b: number[][]): boolean {
  if (a.length !== b.length) return false
  if (line(a, b)) return true
  const [p, q] = [a.slice(0, -1), b.slice(0, -1)]
  const n = p.length
  for (let s = 0; s < n; s++) {
    if (!near(p[0], q[s])) continue
    if (p.every((v, i) => near(v, q[(s + i) % n])) || p.every((v, i) => near(v, q[(s - i + n) % n]))) return true
  }
  return false
}
function flat(g: { type: string; coordinates?: Nested; geometries?: unknown[] }): { kind: 'P' | 'L' | 'A'; c: Nested }[] {
  if (g.geometries) return g.geometries.flatMap((x) => flat(x as Parameters<typeof flat>[0]))
  const c = g.coordinates as Nested[] | undefined
  if (!c?.length) return []
  const kind = g.type.includes('Point') ? 'P' : g.type.includes('Line') ? 'L' : 'A'
  return g.type.startsWith('Multi') ? c.map((x) => ({ kind, c: x })) : [{ kind, c }]
}
/** Ta sama geometria: wieloczęściowa z jedną częścią to to samo co zwykła. */
export function sameGeo(a: string, b: string): boolean {
  if (a === b) return true
  const [x, y] = [a, b].map((s) => (s ? flat(JSON.parse(s) ?? { type: '' }) : []))
  return (
    x.length === y.length &&
    x.every(({ kind, c }, i) => {
      const o = y[i]
      if (o.kind !== kind) return false
      if (kind === 'P') return isPoint(c) && isPoint(o.c) && near(c, o.c)
      if (kind === 'L') return line(c as number[][], o.c as number[][])
      return c.length === o.c.length && (c as number[][][]).every((r, k) => ring(r, (o.c as number[][][])[k]))
    })
  )
}

/** Co z telefonu trzeba przenieść na komputer; `null`, gdy nic (bez zmian albo już tam jest). */
export function compare(base: State | null, field: State | null, pc: State | null): Change | null {
  if (!field) {
    // Usunięty w terenie; jeśli nie ma go też na komputerze, nie ma czego robić.
    if (!base || !pc) return null
    const touched = !sameGeo(base.geo, pc.geo) || Object.keys(pc.props).some((k) => !sameValue(pc.props[k], base.props[k] ?? ''))
    return { kind: 'delete', fields: [], geo: null, conflict: touched, gone: false }
  }
  if (!base) return { kind: 'new', fields: Object.entries(field.props).filter(([, v]) => v !== '').map(([key, v]) => ({ key, base: '', field: v, pc: '', conflict: false })), geo: field.geo ? { conflict: false } : null, conflict: false, gone: false }
  const fields: FieldChange[] = []
  for (const key of new Set([...Object.keys(base.props), ...Object.keys(field.props)])) {
    const [b, f] = [base.props[key] ?? '', field.props[key] ?? '']
    if (sameValue(b, f)) continue
    const p = pc ? (pc.props[key] ?? '') : b
    if (pc && sameValue(p, f)) continue
    fields.push({ key, base: b, field: f, pc: p, conflict: !sameValue(p, b) })
  }
  const moved = !sameGeo(base.geo, field.geo) && !(pc && sameGeo(pc.geo, field.geo))
  if (!fields.length && !moved) return null
  const geo = moved ? { conflict: !!pc && !sameGeo(pc.geo, base.geo) } : null
  return { kind: 'edit', fields, geo, conflict: !pc || !!geo?.conflict || fields.some((x) => x.conflict), gone: !pc }
}

export interface ItemChange<I> {
  kind: 'new' | 'edit' | 'delete'
  id: string
  field: I | null
  pc: I | null
  conflict: boolean
}
/** To samo dla list projektu (punkty, adnotacje, obliczenia): cały wpis naraz, po identyfikatorze. */
export function compareLists<I extends { id: string }>(base: I[], field: I[], pc: I[], same: (a: I, b: I) => boolean = (a, b) => JSON.stringify(a) === JSON.stringify(b)): ItemChange<I>[] {
  const [b, f, p] = [base, field, pc].map((l) => new Map(l.map((x) => [x.id, x])))
  const out: ItemChange<I>[] = []
  for (const [id, x] of f) {
    const [old, mine] = [b.get(id), p.get(id)]
    if ((old && same(old, x)) || (mine && same(mine, x))) continue
    // Nowy wpis o numerze, który na komputerze ma już co innego, to też konflikt.
    out.push({ kind: old ? 'edit' : 'new', id, field: x, pc: mine ?? null, conflict: old ? !mine || !same(mine, old) : !!mine })
  }
  for (const [id, old] of b) {
    const mine = p.get(id)
    if (!f.has(id) && mine) out.push({ kind: 'delete', id, field: null, pc: mine, conflict: !same(mine, old) })
  }
  return out
}
