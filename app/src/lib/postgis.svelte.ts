// Warstwy z bazy PostGIS (tylko komputer, tylko odczyt): tabela albo jej część trafia do pliku GeoPackage
// i stamtąd na mapę. Połączenia są zapamiętane bez hasła; hasło trzyma Rust i systemowy magazyn haseł.
import { Channel, invoke } from '@tauri-apps/api/core'
import { epsgOf } from './core'
import { converting } from './gdal.svelte'
import { engine } from './gml-engine'
import { mapView, openGpkg } from './gml.svelte'
import { coreText, T } from './i18n'
import { notify, project } from './project.svelte'

export interface Connection {
  host: string
  port: number
  database: string
  user: string
  ssl: string
}
export interface Table {
  schema: string
  name: string
  column: string
  kind: string
  srid: number
  count: number | null
}
export const newConnection = (): Connection => ({ host: '', port: 5432, database: '', user: '', ssl: 'prefer' })
export const nameOf = (c: Connection) => `${c.user}@${c.host}:${c.port}/${c.database}`

const KEY = 'pikieta.postgis.v1'
function read(): Connection[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Partial<Connection>[]
    return list.filter((c) => c.host && c.database && c.user).map((c) => ({ ...newConnection(), ...c }))
  } catch {
    return []
  }
}
export const postgis = $state<{ open: boolean; connections: Connection[]; tables: Table[] | null; current: Connection | null }>({
  open: false,
  connections: read(),
  tables: null,
  current: null,
})
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(postgis.connections))
  } catch {
    // Brak miejsca: połączenie działa do zamknięcia programu.
  }
}

const fail = (e: unknown) => new Error(coreText(e instanceof Error ? e.message : String(e)))

/** Łączy się i czyta listę tabel; udane połączenie trafia na początek listy. */
export async function connect(connection: Connection, password: string, remember: boolean): Promise<{ saved: boolean }> {
  postgis.tables = null
  const c = { ...connection, host: connection.host.trim(), database: connection.database.trim(), user: connection.user.trim() }
  try {
    const r = await invoke<{ tables: Table[]; saved: boolean; problem: string | null }>('postgis_tables', { connection: c, password, remember })
    postgis.tables = r.tables
    postgis.current = c
    postgis.connections = [c, ...postgis.connections.filter((x) => nameOf(x) !== nameOf(c))]
    save()
    if (r.problem) notify(T('Połączono, ale hasła nie udało się zapisać w systemowym magazynie: {0}', r.problem), 'error')
    return { saved: r.saved }
  } catch (e) {
    throw fail(e)
  }
}

/** Usuwa połączenie z listy razem z hasłem. */
export async function forget(c: Connection) {
  postgis.connections = postgis.connections.filter((x) => nameOf(x) !== nameOf(c))
  if (postgis.current && nameOf(postgis.current) === nameOf(c)) postgis.current = postgis.tables = null
  save()
  try {
    await invoke('postgis_forget', { connection: $state.snapshot(c) })
  } catch (e) {
    notify(T('Nie udało się usunąć hasła z systemowego magazynu: {0}', fail(e).message), 'error')
  }
}

let jobs = 5 << 28
/** Kopiuje tabelę do pliku i otwiera ją jako warstwę. `false`, gdy użytkownik zrezygnował albo się nie udało. */
export async function loadTable(t: Table, o: { view: boolean; filter: string }): Promise<boolean> {
  if (converting.name) {
    notify(T('Poprzednia zamiana jeszcze trwa.'), 'error')
    return false
  }
  const { save: ask } = await import('@tauri-apps/plugin-dialog')
  notify(T('Wskaż, gdzie zapisać {0} jako {1}.', t.name, 'GeoPackage'))
  const out = await ask({ defaultPath: `${t.name.replace(/[\\/:*?"<>|]/g, '_')}.gpkg`, filters: [{ name: 'GeoPackage', extensions: ['gpkg'] }] })
  if (!out) return false
  const job = ++jobs
  converting.name = t.name
  converting.percent = 0
  converting.cancel = () => void invoke('engine_cancel', { job })
  const progress = new Channel<[number, number, string]>()
  progress.onmessage = ([p]) => (converting.percent = p)
  try {
    const part = { bbox: o.view ? (mapView.get?.()?.extent ?? null) : null, epsg: epsgOf(project.crs), filter: o.filter }
    const notes = await invoke<string[]>('postgis_copy', { connection: $state.snapshot(postgis.current), table: $state.snapshot(t), part, out, job, progress })
    if (notes.length) notify(T('{0}: GDAL zgłosił uwagi: {1}', t.name, notes.slice(0, 3).join(' ')), 'info')
    if (!(await engine.list({ path: out })).some((l) => l.count > 0)) {
      notify(T('{0}: żaden obiekt nie spełnia warunków.', t.name), 'error')
      return false
    }
  } catch (e) {
    notify(`${t.name}: ${fail(e).message}`, 'error')
    return false
  } finally {
    converting.name = ''
    converting.cancel = null
  }
  return !!(await openGpkg(out.split(/[\\/]/).pop() ?? out, { path: out }))
}
