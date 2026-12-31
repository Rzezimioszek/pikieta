import { limit } from './limits'
import { T } from './i18n'
// Arkusze kalkulacyjne (Excel .xlsx, OpenDocument .ods) jako tekst wykazu: pierwszy niepusty arkusz,
// kolumny rozdzielone tabulatorem, liczby z pełną dokładnością. Oba formaty to archiwa ZIP z XML;
// rozpakowuje je przeglądarka (DecompressionStream), więc moduł WASM nie rośnie. Stary format .xls
// (binarny) nie jest obsługiwany.

/** Najwięcej komórek w wierszu i wierszy (powtórzenia w ODS potrafią sięgać milionów). */
const MAX_COLS = 200
const MAX_ROWS = limit(200_000, 1_048_576)

/** Pliki archiwum ZIP jako tekst: nazwa → zawartość. */
async function unzip(data: Uint8Array, wanted: (name: string) => boolean): Promise<Map<string, string>> {
  const utf8 = new TextDecoder()
  return new Map([...(await unzipBytes(data, wanted))].map(([k, v]) => [k, utf8.decode(v)]))
}

/** Pliki archiwum ZIP: nazwa → bajty (rozpakowywane tylko wybrane). */
export async function unzipBytes(data: Uint8Array, wanted: (name: string) => boolean): Promise<Map<string, Uint8Array>> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  // Koniec katalogu centralnego: sygnatura 0x06054b50 w ostatnich 64 KB.
  let eocd = -1
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error(T('Plik nie jest archiwum ZIP.'))
  const count = view.getUint16(eocd + 10, true)
  let at = view.getUint32(eocd + 16, true)
  const out = new Map<string, Uint8Array>()
  const utf8 = new TextDecoder()
  for (let n = 0; n < count && at + 46 <= data.length; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) break
    const method = view.getUint16(at + 10, true)
    const size = view.getUint32(at + 20, true)
    const nameLen = view.getUint16(at + 28, true)
    const extraLen = view.getUint16(at + 30, true)
    const commentLen = view.getUint16(at + 32, true)
    const local = view.getUint32(at + 42, true)
    const name = utf8.decode(data.subarray(at + 46, at + 46 + nameLen))
    at += 46 + nameLen + extraLen + commentLen
    if (!wanted(name)) continue
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    const raw = data.subarray(start, start + size)
    if (method === 0) out.set(name, raw.slice())
    else if (method === 8) {
      const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      out.set(name, new Uint8Array(await new Response(stream).arrayBuffer()))
    } else throw new Error(T('Nieobsługiwana kompresja w archiwum (metoda {0}).', method))
  }
  return out
}

const xml = (text: string) => new DOMParser().parseFromString(text, 'application/xml')
const byTag = (el: Document | Element, local: string) => [...el.getElementsByTagNameNS('*', local)]
const clean = (s: string) => s.replace(/[\t\r\n]+/g, ' ').trim()

/** Numer kolumny z adresu komórki, np. `C12` → 2. */
function colOf(ref: string): number {
  let n = 0
  for (const ch of ref) {
    const c = ch.charCodeAt(0)
    if (c < 65 || c > 90) break
    n = n * 26 + (c - 64)
  }
  return n - 1
}

async function xlsx(data: Uint8Array): Promise<{ rows: string[][]; sheet: string }> {
  const files = await unzip(data, (n) => n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels' || n === 'xl/sharedStrings.xml' || n.startsWith('xl/worksheets/'))
  const book = files.get('xl/workbook.xml')
  if (!book) throw new Error(T('To nie jest skoroszyt Excel (brak xl/workbook.xml).'))
  const rels = new Map(
    byTag(xml(files.get('xl/_rels/workbook.xml.rels') ?? '<r/>'), 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target') ?? '']),
  )
  const shared = byTag(xml(files.get('xl/sharedStrings.xml') ?? '<s/>'), 'si').map((si) =>
    byTag(si, 't').map((t) => t.textContent ?? '').join(''),
  )
  for (const sh of byTag(xml(book), 'sheet')) {
    const rid = sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? sh.getAttribute('r:id')
    const target = (rels.get(rid) ?? '').replace(/^\/?xl\//, '')
    const text = files.get(`xl/${target}`)
    if (!text) continue
    const rows: string[][] = []
    for (const r of byTag(xml(text), 'row').slice(0, MAX_ROWS)) {
      const row: string[] = []
      for (const c of byTag(r, 'c')) {
        const col = c.getAttribute('r') ? colOf(c.getAttribute('r')!) : row.length
        if (col >= MAX_COLS) continue
        const t = c.getAttribute('t')
        const v = byTag(c, 'v')[0]?.textContent ?? ''
        const value = t === 's' ? (shared[Number(v)] ?? '') : t === 'inlineStr' ? byTag(c, 't').map((x) => x.textContent).join('') : v
        while (row.length < col) row.push('')
        row[col] = clean(value)
      }
      rows.push(row)
    }
    if (rows.some((r) => r.some(Boolean))) return { rows, sheet: sh.getAttribute('name') ?? '' }
  }
  throw new Error(T('Skoroszyt jest pusty.'))
}

async function ods(data: Uint8Array): Promise<{ rows: string[][]; sheet: string }> {
  const content = (await unzip(data, (n) => n === 'content.xml')).get('content.xml')
  if (!content) throw new Error(T('To nie jest arkusz OpenDocument (brak content.xml).'))
  const TABLE = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0'
  const OFFICE = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0'
  for (const table of byTag(xml(content), 'table')) {
    const rows: string[][] = []
    for (const r of byTag(table, 'table-row')) {
      const row: string[] = []
      for (const c of [...r.children].filter((e) => e.localName === 'table-cell' || e.localName === 'covered-table-cell')) {
        const type = c.getAttributeNS(OFFICE, 'value-type')
        const value = type === 'float' || type === 'percentage' || type === 'currency' ? (c.getAttributeNS(OFFICE, 'value') ?? '') : byTag(c, 'p').map((p) => p.textContent).join(' ')
        const repeat = Math.min(Number(c.getAttributeNS(TABLE, 'number-columns-repeated') ?? 1) || 1, MAX_COLS)
        for (let k = 0; k < repeat && row.length < MAX_COLS; k++) row.push(clean(value))
      }
      while (row.length && !row[row.length - 1]) row.pop()
      const repeat = Math.min(Number(r.getAttributeNS(TABLE, 'number-rows-repeated') ?? 1) || 1, MAX_ROWS)
      // Powtórzone puste wiersze (koniec arkusza) pomijamy.
      if (row.length) for (let k = 0; k < repeat && rows.length < MAX_ROWS; k++) rows.push(row)
    }
    if (rows.length) return { rows, sheet: table.getAttributeNS(TABLE, 'name') ?? '' }
  }
  throw new Error(T('Arkusz jest pusty.'))
}

/** Czy nazwa pliku wskazuje arkusz kalkulacyjny. */
export const isSheet = (name: string) => /\.(xlsx|xlsm|ods|xls|xlsb)$/i.test(name)

/** Pierwszy niepusty arkusz jako tekst wykazu (tabulatory) i nazwa arkusza. */
export async function sheetToText(name: string, data: Uint8Array): Promise<{ text: string; sheet: string }> {
  if (/\.(xls|xlsb)$/i.test(name)) throw new Error(T('Stary format Excela (.xls, .xlsb) nie jest obsługiwany; zapisz arkusz jako .xlsx.'))
  const { rows, sheet } = /\.ods$/i.test(name) ? await ods(data) : await xlsx(data)
  const text = rows
    .filter((r) => r.some(Boolean))
    .map((r) => r.join('\t').replace(/\t+$/, ''))
    .join('\n')
  return { text: `${text}\n`, sheet }
}
