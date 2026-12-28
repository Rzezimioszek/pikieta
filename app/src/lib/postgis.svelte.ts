// Warstwy z bazy PostGIS (tylko komputer): tabela albo jej część trafia do pliku GeoPackage i stamtąd na mapę,
// a zmiany w tym pliku można zapisać z powrotem w bazie. Połączenia są zapamiętane bez hasła; hasło trzyma Rust i systemowy magazyn haseł.
import { Channel, invoke } from '@tauri-apps/api/core'
import { epsgOf } from './core'
import { converting } from './gdal.svelte'
import { engine } from './gml-engine'
import { closeForReload, mapView, openGpkg, reloadLayer, saveSource, type GmlLayer } from './gml.svelte'
import { coreText, T } from './i18n'
import { notify, project } from './project.svelte'
import { nextJob } from './jobs'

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
  const part = { bbox: o.view ? (mapView.get?.()?.extent ?? null) : null, epsg: epsgOf(project.crs), filter: o.filter }
  if (!(await copy($state.snapshot(postgis.current)!, $state.snapshot(t) as Table, part, out))) return false
  return !!(await openGpkg(out.split(/[\\/]/).pop() ?? out, { path: out }))
}

interface Part {
  bbox: number[] | null
  epsg: number
  filter: string
}
/** Kopiuje tabelę do pliku z paskiem postępu; `false`, gdy się nie udało albo nic nie spełnia warunków. */
async function copy(connection: Connection, table: Table, part: Part, out: string): Promise<boolean> {
  const { job, progress } = begin(table.name)
  try {
    const notes = await invoke<string[]>('postgis_copy', { connection, table, part, out, job, progress })
    if (notes.length) notify(T('{0}: GDAL zgłosił uwagi: {1}', table.name, notes.slice(0, 3).join(' ')), 'info')
    if (!(await engine.list({ path: out })).some((l) => l.count > 0)) {
      notify(T('{0}: żaden obiekt nie spełnia warunków.', table.name), 'error')
      return false
    }
    return true
  } catch (e) {
    notify(`${table.name}: ${fail(e).message}`, 'error')
    return false
  } finally {
    end()
  }
}
function begin(name: string) {
  const job = nextJob()
  converting.name = name
  converting.percent = 0
  converting.cancel = () => void invoke('engine_cancel', { job })
  const progress = new Channel<[number, number, string]>()
  progress.onmessage = ([p]) => (converting.percent = p)
  return { job, progress }
}
function end() {
  converting.name = ''
  converting.cancel = null
}

// --- Zapis do bazy ---

export interface Source {
  connection: Connection
  table: Table
  part: Part
}
interface Count {
  changed: number
  added: number
  removed: number
  extra: string[]
}
const pathOf = (l: GmlLayer) => ('path' in l.origin ? l.origin.path : null)

/** Tabela, z której jest kopia w tej warstwie; `null` dla zwykłego pliku. */
export async function sourceOfLayer(l: GmlLayer): Promise<Source | null> {
  const path = pathOf(l)
  return path && /\.gpkg$/i.test(path) ? invoke<Source | null>('postgis_source', { path }).catch(() => null) : null
}

/** Pobiera tabelę od nowa do tego samego pliku. */
export async function refreshFromBase(l: GmlLayer, s: Source): Promise<boolean> {
  const path = pathOf(l)
  if (!path || converting.name) return false
  if (l.dirty && !confirm(T('Warstwa {0} ma zmiany niezapisane w bazie. Wczytać tabelę od nowa i je odrzucić?', l.name))) return false
  // Windows nie podmieni pliku, który jest otwarty.
  await closeForReload(l)
  const ok = await copy(s.connection, s.table, s.part, path)
  await reloadLayer(l)
  return ok
}

/** Zapisuje zmiany warstwy w tabeli bazy i wczytuje ją od nowa, z numerami nadanymi przez bazę. */
export async function saveToBase(l: GmlLayer, s: Source): Promise<void> {
  const path = pathOf(l)
  if (!path || converting.name) return
  const name = `${s.table.schema}.${s.table.name}`
  try {
    // Zmiany liczą się z pliku, więc najpierw muszą do niego trafić.
    if (l.dirty) await saveSource(l)
    if (l.dirty) return
    const n = await invoke<Count>('postgis_changes', { path, save: false })
    if (!n.changed && !n.added && !n.removed) return notify(T('{0}: nie ma zmian do zapisania w bazie.', l.name))
    const extra = n.extra.length ? '\n\n' + T('Tabela nie ma pól: {0}. Ich wartości nie trafią do bazy.', n.extra.join(', ')) : ''
    if (!confirm(T('Zapisać w tabeli {0}: zmienione {1}, nowe {2}, usunięte {3}?', name, n.changed, n.added, n.removed) + extra)) return
    await invoke<Count>('postgis_changes', { path, save: true })
    notify(T('Zapisano w tabeli {0}: zmienione {1}, nowe {2}, usunięte {3}.', name, n.changed, n.added, n.removed))
  } catch (e) {
    return notify(T('Nie zapisano w bazie: {0}', fail(e).message), 'error')
  }
  if (!(await refreshFromBase(l, s))) notify(T('Zmiany są w bazie, ale tabeli nie udało się wczytać od nowa. Zrób to przed następnym zapisem.'), 'error')
}

/** Nowa tabela w połączonej bazie z warstwy, w układzie projektu. */
export async function createTable(l: GmlLayer, schema: string, name: string): Promise<boolean> {
  const connection = $state.snapshot(postgis.current)
  if (!connection || converting.name) return false
  const { job, progress } = begin(name)
  try {
    await invoke<string[]>('postgis_create', { connection, id: l.doc, epsg: epsgOf(project.crs), schema, name, job, progress })
    notify(T('Utworzono tabelę {0} w bazie {1}.', `${schema}.${name}`, nameOf(connection)))
    return true
  } catch (e) {
    notify(T('Nie zapisano w bazie: {0}', fail(e).message), 'error')
    return false
  } finally {
    end()
  }
}
