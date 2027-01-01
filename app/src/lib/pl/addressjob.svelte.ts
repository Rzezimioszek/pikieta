// Zamiana wykazu adresów na punkty: plik, kolejka zapytań do lokalizatora GUGiK, poprawki i warstwa wynikowa.
import { isTauri } from '@tauri-apps/api/core'
import { saveText } from '../files.svelte'
import { addLayer } from '../gml.svelte'
import { T } from '../i18n'
import { request } from '../net.svelte'
import { notify } from '../project.svelte'
import { isSheet, sheetToText } from '../sheets'
import { decodeText } from '../textdecode'
import { addressTable } from './addressopen.svelte'
import { addressOf, candidates, guessColumns, judge, queries, splitRows, type Address, type Candidate, type Columns, type State } from './addresses'

const UUG = 'https://services.gugik.gov.pl/uug/'
/** Tyle zapytań naraz: szybko, a usługa publiczna tego nie odczuje. */
const AT_ONCE = 4

export interface Line {
  cells: string[]
  address: Address
  /** Tekst do wyszukania poprawiony ręcznie. */
  query: string
  state: State | 'wait'
  list: Candidate[]
  /** Wybrany kandydat; -1: wiersz bez punktu. */
  pick: number
  /** Wybrany przez użytkownika, a nie przez program. */
  byHand?: boolean
}

export const job = new (class {
  name = $state('')
  rows = $state.raw<string[][]>([])
  header = $state(true)
  columns = $state.raw<Columns>({})
  lines = $state<Line[]>([])
  running = $state(false)
  done = $state(0)
})()
let stop: AbortController | null = null

export async function openTable() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.csv,.txt,.xlsx,.xlsm,.ods'
  if (isTauri()) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const path = await open({ multiple: false, filters: [{ name: T('Tabela z adresami'), extensions: ['csv', 'txt', 'xlsx', 'xlsm', 'ods'] }] })
    if (!path) return
    const { readFile } = await import('@tauri-apps/plugin-fs')
    return loadTable(path.split(/[\\/]/).pop() ?? path, await readFile(path))
  }
  input.onchange = async () => {
    const f = input.files?.[0]
    if (f) await loadTable(f.name, new Uint8Array(await f.arrayBuffer()))
  }
  input.click()
}

export async function loadTable(name: string, data: Uint8Array) {
  try {
    const rows = splitRows(isSheet(name) ? (await sheetToText(name, data)).text : decodeText(data))
    if (!rows.length) throw new Error(T('Plik jest pusty.'))
    const g = guessColumns(rows)
    Object.assign(job, { name, rows, header: g.header, columns: g.columns, lines: [], done: 0 })
    addressTable.open = true
  } catch (e) {
    notify(T('Nie udało się wczytać pliku: {0}', e instanceof Error ? e.message : String(e)), 'error')
  }
}

const cache = new Map<string, Candidate[]>()
async function ask(text: string, signal: AbortSignal): Promise<Candidate[]> {
  const had = cache.get(text)
  if (had) return had
  const u = new URL(UUG)
  for (const [k, v] of Object.entries({ request: 'GetAddress', address: text, srid: '2180' })) u.searchParams.set(k, v)
  const r = await request(u.toString(), { kind: 'features', service: T('UUG: lokalizator'), signal })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const list = candidates(r.text)
  cache.set(text, list)
  return list
}

async function find(l: Line, signal: AbortSignal) {
  try {
    let best: { state: State; list: Candidate[] } = { state: 'none', list: [] }
    for (const q of queries(l.address)) {
      const got = await ask(q.text, signal)
      // Sama ulica jest tylko podpowiedzią: nie zastąpi budynku bez zgody użytkownika.
      const j = q.street ? { state: 'none' as State, list: got.slice(0, 5) } : judge(l.address, got)
      if (j.list.length) {
        best = j
        break
      }
    }
    l.list = best.list
    l.state = best.state
    l.pick = best.state === 'found' ? 0 : -1
  } catch {
    // Powód błędu jest w dzienniku sieci.
    if (signal.aborted) return
    l.state = 'error'
    l.list = []
  }
}

/** Szuka wierszy, które jeszcze czekają albo skończyły się błędem sieci. */
export async function run() {
  if (!job.lines.length)
    job.lines = job.rows.slice(job.header ? 1 : 0).map((cells) => {
      const address = addressOf(cells, job.columns)
      return { cells, address, query: queries(address)[0]?.text ?? '', state: 'wait', list: [], pick: -1 }
    })
  const list = job.lines.filter((l) => l.state === 'wait' || l.state === 'error')
  for (const l of list) l.state = 'wait'
  stop = new AbortController()
  const { signal } = stop
  job.running = true
  job.done = job.lines.length - list.length
  let at = 0
  const worker = async () => {
    while (at < list.length && !signal.aborted) {
      await find(list[at++], signal)
      if (!signal.aborted) job.done++
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
  job.running = false
}
export const cancel = () => stop?.abort()

/** Ponowne wyszukanie jednego wiersza po poprawce. */
export async function retry(l: Line) {
  try {
    const got = await ask(l.query.trim(), new AbortController().signal)
    l.list = got
    l.state = got.length ? 'check' : 'none'
    l.pick = -1
    if (got.length === 1 && !got[0].whole) {
      l.pick = 0
      l.byHand = true
    }
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  }
}

const headers = () => {
  const width = Math.max(...job.rows.map((r) => r.length))
  const used = new Set<string>()
  return Array.from({ length: width }, (_, i) => {
    const base = (job.header && job.rows[0][i]) || T('kolumna {0}', i + 1)
    let name = base
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base} ${k}`
    used.add(name.toLowerCase())
    return name
  })
}

export async function toMap() {
  const names = headers()
  const list = job.lines.filter((l) => l.pick >= 0)
  const features = list.map((l) => {
    const c = l.list[l.pick]
    return {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [c.e, c.n] },
      properties: {
        ...Object.fromEntries(names.map((n, i) => [n, l.cells[i] ?? ''])),
        adres_gugik: c.title,
        gmina_gugik: c.commune,
        kod_gugik: c.code,
        sposob: c.whole ? T('środek ulicy') : l.byHand ? T('wskazany ręcznie') : T('automatycznie'),
      },
    }
  })
  const text = JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2180' } }, features })
  const title = T('Adresy: {0}', job.name.replace(/\.[^.]+$/, ''))
  if (await addLayer(title, { files: [{ name: 'adresy.geojson', file: new Blob([text]) }] })) addressTable.open = false
}

/** Wiersze bez punktu do poprawienia w arkuszu. */
export function saveRest() {
  const q = (s: string) => (/[;"\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s)
  const why: Record<string, string> = { none: T('nie znaleziono'), many: T('kilka miejsc'), check: T('do sprawdzenia'), error: T('błąd sieci'), wait: T('nie sprawdzono'), found: '' }
  const rows = [[...headers(), T('powód')], ...job.lines.filter((l) => l.pick < 0).map((l) => [...headers().map((_, i) => l.cells[i] ?? ''), why[l.state]])]
  return saveText(`${job.name.replace(/\.[^.]+$/, '')}-reszta.csv`, `\ufeff${rows.map((r) => r.map(q).join(';')).join('\r\n')}\r\n`, { name: 'CSV', extensions: ['csv'], mime: 'text/csv' })
}
