// Zaznaczanie po atrybutach: warunki z listy zamieniane na wyrażenie silnika.
import { T } from './i18n'

export type Op = '=' | '<>' | '<' | '<=' | '>' | '>=' | 'has' | 'starts' | 'lacks' | 'empty' | 'filled'
export interface Condition {
  /** Pole albo zmienna geometrii (`$area`). */
  field: string
  op: Op
  value: string
}
export const OPS: [Op, string][] = [
  ['=', T('równa się')],
  ['<>', T('różni się od')],
  ['<', '<'],
  ['<=', '≤'],
  ['>', '>'],
  ['>=', '≥'],
  ['has', T('zawiera tekst')],
  ['starts', T('zaczyna się od')],
  ['lacks', T('nie zawiera tekstu')],
  ['empty', T('jest puste')],
  ['filled', T('ma wartość')],
]

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`
/** Znaki `%` i `_` w szukanym tekście są zwykłymi znakami. */
const plain = (s: string) => s.replace(/[\\%_]/g, '\\$&')

function one(c: Condition): string {
  const f = c.field.startsWith('$') ? c.field : `"${c.field.replace(/"/g, '""')}"`
  const v = c.value.trim()
  switch (c.op) {
    case 'empty':
      return `(${f} IS NULL OR ${f} = '')`
    case 'filled':
      return `(${f} IS NOT NULL AND ${f} <> '')`
    case 'has':
      return v && `${f} ILIKE ${quote(`%${plain(v)}%`)}`
    case 'starts':
      return v && `${f} ILIKE ${quote(`${plain(v)}%`)}`
    case 'lacks':
      return v && `(${f} IS NULL OR ${f} NOT ILIKE ${quote(`%${plain(v)}%`)})`
    // Obiekt bez wartości też „różni się od” podanej.
    case '<>':
      return v && `(${f} IS NULL OR ${f} <> ${quote(v)})`
    default:
      // Tekst w cudzysłowie: silnik porównuje liczbowo, gdy obie strony są liczbami, a „007” zostaje kodem.
      return v && `${f} ${c.op} ${quote(v)}`
  }
}

/** Wyrażenie z listy warunków; pusty tekst, gdy któremuś brakuje pola albo wartości. */
export function conditionText(list: Condition[], every: boolean): string {
  const parts = list.map((c) => (c.field ? one(c) : ''))
  return parts.every(Boolean) ? parts.join(every ? ' AND ' : ' OR ') : ''
}
