// Adresy z tabeli: podział wierszy, rozpoznanie kolumn, zapytanie do lokalizatora GUGiK i ocena odpowiedzi.

/** Komórki tabeli z tekstu: średnik, tabulator albo przecinek, pola w cudzysłowach. */
export function splitRows(text: string): string[][] {
  const first = text.replace(/"[^"]*"/g, '').split(/\r?\n/).find((l) => l.trim()) ?? ''
  const sep = ['\t', ';', ','].map((c) => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0]
  // Jedna kolumna z całym adresem: przecinek należy do adresu.
  const by = sep[1] === 1 || (sep[0] === ',' && !text.includes('"') && !uniform(text)) ? '' : sep[0]
  const rows: string[][] = []
  let [row, cell, quoted] = [[] as string[], '', false]
  const src = text.replace(/^\ufeff/, '')
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (src[i + 1] === '"') (cell += '"'), i++
      else quoted = false
    } else if (c === '"' && !cell.trim()) (quoted = true), (cell = '')
    else if (by && c === by) row.push(cell.trim()), (cell = '')
    else if (c === '\n') {
      row.push(cell.trim())
      if (row.some(Boolean)) rows.push(row)
      ;[row, cell] = [[], '']
    } else if (c !== '\r') cell += c
  }
  row.push(cell.trim())
  if (row.some(Boolean)) rows.push(row)
  return rows
}
/** Przecinek rozdziela kolumny, gdy w każdym wierszu jest ich tyle samo i nagłówek nie wygląda na adres. */
function uniform(text: string) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 50)
  const n = lines.map((l) => l.split(',').length)
  return n.every((x) => x === n[0]) && !/\d/.test(lines[0])
}

export type Role = 'whole' | 'city' | 'street' | 'number' | 'code' | 'commune'
export const ROLES: Role[] = ['whole', 'city', 'street', 'number', 'code', 'commune']
export type Columns = Partial<Record<Role, number>>

const plain = (s: string) =>
  s
    .toLowerCase()
    .replaceAll(String.fromCharCode(0x142), 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
const NAMES: [Role, RegExp][] = [
  ['code', /kod|postal|zip/],
  ['commune', /gmina|commune|municipal/],
  ['city', /miejsc|miasto|city|town|wies/],
  ['number', /^(nr|numer)|dom|budyn|number|house/],
  ['street', /ulic|^ul|street/],
  ['whole', /adres|address|lokaliz/],
]
/** Kolumny po nazwach z nagłówka, a bez nagłówka po zawartości. */
export function guessColumns(rows: string[][]): { header: boolean; columns: Columns } {
  const columns: Columns = {}
  for (const [role, re] of NAMES) {
    const i = (rows[0] ?? []).findIndex((h, k) => !/\d/.test(h) && re.test(plain(h)) && !Object.values(columns).includes(k))
    if (i >= 0) columns[role] = i
  }
  if (columns.city !== undefined) delete columns.whole
  if (Object.keys(columns).length && (columns.city !== undefined || columns.whole !== undefined)) return { header: true, columns }
  const sample = rows.slice(0, 20)
  const width = Math.max(0, ...sample.map((r) => r.length))
  // Cały adres w jednej komórce: litery i na końcu albo przed przecinkiem numer.
  for (let i = 0; i < width; i++) if (sample.filter((r) => /\p{L}{3}.*\s\d+\s*\p{L}?(\/\d+)?\s*(,|$)/u.test(r[i] ?? '')).length > sample.length / 2) return { header: !/\d/.test(rows[0]?.[i] ?? ''), columns: { whole: i } }
  return { header: false, columns: {} }
}

export interface Address {
  city: string
  street: string
  number: string
  code: string
  commune: string
}
const CODE = /\b\d{2}-\d{3}\b/
const TAIL = /^(.*?)[\s,]+(\d+\s?\p{L}?(?:\s?[/-]\s?\d+\s?\p{L}?)?)$/u
const FLAT = /\s*(?:\bm\.?|\blok\.?|\bmieszk\w*|\/?\s*m\.)\s*\d+\s*\p{L}?\s*$/iu

/** Rozkłada adres zapisany jednym ciągiem: „ul. Długa 5, 05-250 Radzymin”, „Radzymin, Długa 5”, „Dąbrowa 12”. */
export function parseAddress(text: string): Address {
  const out: Address = { city: '', street: '', number: '', code: CODE.exec(text)?.[0] ?? '', commune: '' }
  const parts = text
    .replace(CODE, ',')
    .split(/[,;]|(?<=\S)\s+(?=(?:ul|al|pl|os)\.)/)
    .map((s) => s.trim().replace(FLAT, ''))
    .filter(Boolean)
  const at = parts.findIndex((s) => TAIL.test(s))
  const m = at >= 0 ? TAIL.exec(parts[at]) : null
  const rest = parts.filter((_, i) => i !== at)
  if (m) {
    out.number = m[2].replace(/\s/g, '')
    if (rest.length) [out.city, out.street] = [rest[0], m[1].trim()]
    else out.city = m[1].trim()
  } else [out.city, out.street] = [rest[0] ?? '', rest[1] ?? '']
  return out
}

export function addressOf(row: string[], c: Columns): Address {
  const cell = (r: Role) => (c[r] === undefined ? '' : (row[c[r]!] ?? '').trim())
  if (c.whole !== undefined) {
    const a = parseAddress(cell('whole'))
    return { ...a, city: cell('city') || a.city, code: cell('code') || a.code, commune: cell('commune') }
  }
  const a: Address = { city: cell('city'), street: cell('street'), number: cell('number'), code: CODE.exec(cell('code'))?.[0] ?? '', commune: cell('commune') }
  // Numer bywa w kolumnie z ulicą.
  if (!a.number) {
    const m = TAIL.exec(a.street.replace(FLAT, ''))
    if (m) [a.street, a.number] = [m[1].trim(), m[2].replace(/\s/g, '')]
  }
  a.number = a.number.replace(FLAT, '').replace(/\s/g, '')
  return a
}

/** Zapytania po kolei: pełne, bez numeru lokalu, sama ulica. */
export function queries(a: Address): { text: string; street?: boolean }[] {
  if (!a.city) return []
  const street = a.street.replace(/^(ul|ulica)\.?\s+/i, '').trim()
  // „ul. Brak”, „-” i nazwa wsi powtórzona w kolumnie ulicy.
  const named = street && !/^(brak|-+|nd\.?)$/i.test(street) && plain(street) !== plain(a.city) ? street : ''
  const full = (n: string) => (named ? `${a.city}, ${named} ${n}` : `${a.city} ${n}`)
  const list: { text: string; street?: boolean }[] = []
  if (a.number) {
    list.push({ text: full(a.number) })
    const short = a.number.replace(/\/.*$/, '')
    if (short !== a.number) list.push({ text: full(short) })
  }
  if (named) list.push({ text: `${a.city}, ${named}`, street: true })
  return list
}

export interface Candidate {
  title: string
  detail: string
  /** PL-1992, wschód i północ. */
  e: number
  n: number
  code: string
  commune: string
  street: string
  number: string
  city: string
  accuracy: number
  /** Położenie całej ulicy, a nie budynku. */
  whole: boolean
}
interface Raw {
  city?: string
  street?: string | null
  number?: string | null
  code?: string | null
  jednostka?: string | null
  x?: string
  y?: string
  accuracy?: string
}
/** Odpowiedź lokalizatora UUG. */
export function candidates(text: string): Candidate[] {
  const doc = JSON.parse(text) as { type?: string; results?: Record<string, Raw> | null }
  return Object.values(doc.results ?? {}).flatMap((r): Candidate[] => {
    const [e, n] = [Number(r.x), Number(r.y)]
    if (!r.city || !r.x || !Number.isFinite(e) || !Number.isFinite(n)) return []
    const units = (r.jednostka ?? '').replace(/^\{|\}$/g, '').split(',').map((s) => s.trim().replace(/^"|"$/g, ''))
    const [county, commune] = units.length === 4 ? units.slice(2) : ['', '']
    const street = r.street ?? ''
    return [
      {
        title: street ? `${r.city}, ${street}${r.number ? ` ${r.number}` : ''}` : `${r.city}${r.number ? ` ${r.number}` : ''}`,
        detail: [r.code, commune && `gm. ${commune}`, county && county !== commune && `pow. ${county}`].filter(Boolean).join(', '),
        e,
        n,
        code: r.code ?? '',
        commune,
        street,
        number: r.number ?? '',
        city: r.city,
        accuracy: Number(r.accuracy) || 0,
        whole: !r.number,
      },
    ]
  })
}

export type State = 'found' | 'many' | 'check' | 'none' | 'error'
const words = (s: string) => plain(s).split(/[^\p{L}\d]+/u).filter((w) => w && !['ul', 'ulica', 'al', 'aleja', 'aleje', 'pl', 'plac', 'os', 'osiedle', 'im', 'sw', 'gen', 'ks', 'dr', 'prof', 'swietego', 'swietej'].includes(w))

/** Ocena odpowiedzi: ta sama miejscowość, numer i słowa nazwy ulicy; kod i gmina rozstrzygają między miejscowościami. */
export function judge(a: Address, list: Candidate[]): { state: State; list: Candidate[] } {
  if (!list.length) return { state: 'none', list }
  const number = (s: string) => plain(s).replace(/\s/g, '')
  const wanted = [number(a.number), number(a.number.replace(/\/.*$/, ''))]
  const same = (c: Candidate) =>
    !c.whole &&
    plain(c.city) === plain(a.city) &&
    wanted.includes(number(c.number)) &&
    (words(a.street).every((w) => words(c.street).includes(w)) || (!c.street && plain(a.street) === plain(a.city)))
  const strong = list.filter(same)
  const order = (l: Candidate[]) => [...l, ...list.filter((c) => !l.includes(c))]
  if (!strong.length) return { state: 'check', list }
  const by = (l: Candidate[], ok: (c: Candidate) => boolean) => (l.some(ok) ? l.filter(ok) : l)
  let left = strong
  if (a.commune) left = by(left, (c) => plain(c.commune) === plain(a.commune))
  if (a.code) left = by(left, (c) => c.code === a.code)
  // Dokładna nazwa przed dłuższą („Kościuszki” i „Kościuszki Boczna”).
  left = by(left, (c) => words(c.street).length === words(a.street).length)
  const near = left.every((c) => Math.hypot(c.e - left[0].e, c.n - left[0].n) < 30)
  // Jedyne trafienie, ale kod z tabeli wskazuje inną miejscowość o tej nazwie (inny początek kodu).
  if (near && a.code && left[0].code && a.code.slice(0, 2) !== left[0].code.slice(0, 2)) return { state: 'check', list: order(left) }
  return { state: near ? 'found' : 'many', list: order(left) }
}
