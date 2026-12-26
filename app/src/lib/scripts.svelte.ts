// Skrypty w JavaScripcie: lista zapisana w programie, uruchamianie w piaskownicy (`scriptbox.ts`) i polecenia,
// które skrypt może wydać. Wszystkie zmiany jednego uruchomienia cofa jedno Ctrl+Z.
import { crsLabel, epsgOf, geoNow, loadGeo } from './crs'
import { transformXY } from './core'
import { openText, saveText, type FileType } from './files.svelte'
import { engine } from './gml-engine'
import { addFeatures, addLayer, deleteFeatures, featureKey, featureXY, fillField, findLayer, gml, gmlSelection, newField, setFeatureGeometry, type GmlLayer } from './gml.svelte'
import { grouped } from './history.svelte'
import { LOCALE, T } from './i18n'
import { addPoints, addReport, flushProjectSave, notify, project } from './project.svelte'
import { heightsAt, rasters } from './raster.svelte'
import { startBox, type FromScript } from './scriptbox'
import { findTool, POINTS, runTool, TOOLS, type LayerRef } from './tools.svelte'
import { zoomTo } from './workspace.svelte'

export interface Script {
  id: string
  name: string
  code: string
}
const KEY = 'pikieta.scripts.v1'
const FILE: FileType = { name: T('Skrypt JavaScript'), extensions: ['js'], mime: 'text/javascript' }
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

function stored(): Script[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Script[]
    return list.filter((s) => typeof s?.id === 'string' && typeof s.name === 'string' && typeof s.code === 'string')
  } catch {
    return []
  }
}
export type Line = { text: string; tone?: 'error' | 'info' } | { head: string[]; rows: string[][]; more: number }
export interface Question {
  label: string
  kind: 'text' | 'choice' | 'layer' | 'open' | 'save'
  value: string
  options: [string, string][]
  answer(v: string | null): void
}
export const scripts = $state<{ list: Script[]; open: string; running: string; lines: Line[]; ask: Question | null; error: { line: number | null } | null }>({ list: stored(), open: '', running: '', lines: [], ask: null, error: null })

export function saveScripts() {
  try {
    localStorage.setItem(KEY, JSON.stringify(scripts.list))
  } catch {
    notify(T('Brak miejsca na zapis skryptu. Zapisz go do pliku.'), 'error')
  }
}
export function addScript(name: string, code: string) {
  const s = { id: newId(), name, code }
  scripts.list.push(s)
  scripts.open = s.id
  saveScripts()
}
export function removeScript(s: Script) {
  if (!confirm(T('Usunąć skrypt {0}?', s.name))) return
  scripts.list = scripts.list.filter((x) => x.id !== s.id)
  scripts.open = ''
  saveScripts()
}
export async function importScript() {
  const f = await openText(FILE)
  if (f) addScript(f.name.replace(/\.js$/i, ''), f.text)
}
export async function exportScript(s: Script) {
  const name = await saveText(`${s.name.replace(/[\\/:*?"<>|]/g, '_')}.js`, s.code, FILE)
  if (name) notify(T('Zapisano {0}.', name))
}

// --- Polecenia ---

const describe = (l: GmlLayer) => ({ id: l.id, nazwa: l.name, klasy: l.classes.map(([c]) => c), liczba: l.count })
const describeRaster = (r: { id: string; name: string }) => ({ id: r.id, nazwa: r.name, raster: true })
function layer(id: unknown): GmlLayer {
  const l = findLayer(String(id))
  if (!l || l.status !== 'ready' || l.released) throw new Error(T('Warstwy {0} nie ma już w projekcie.', String(id)))
  return l
}
const bare = (n: string) => n.toLowerCase().replace(/\.\w+$/, '')
/** Element o podanej nazwie, także bez rozszerzenia. */
function named<R extends { name: string }>(list: R[], name: unknown): R {
  const n = String(name)
  const found = list.find((l) => l.name === n) ?? list.find((l) => bare(l.name) === bare(n))
  if (!found) throw new Error(T('Nie ma warstwy {0}. Są: {1}.', n, list.map((l) => l.name).join(', ') || '–'))
  return found
}
const ready = () => gml.layers.filter((l) => l.status === 'ready' && !l.released)
const classOf = (l: GmlLayer, cls: unknown) => {
  const c = cls === undefined || cls === null ? l.index!.classes[0] : String(cls)
  if (!l.index!.classes.includes(c)) throw new Error(T('Warstwa {0} nie ma klasy {1}.', l.name, c))
  return c
}
const cellText = (v: unknown) => (v === null || v === undefined ? '' : v === true ? 'tak' : v === false ? 'nie' : String(v))
function number(v: unknown): number {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v)
  if (v === null || v === '' || !Number.isFinite(n)) throw new Error(T('„{0}” nie jest liczbą', String(v)))
  return n
}
const geometryText = (g: unknown) => {
  if (!g || typeof g !== 'object' || !('type' in g) || !('coordinates' in g)) throw new Error(T('Geometria musi być obiektem GeoJSON z polami type i coordinates.'))
  return JSON.stringify(g)
}
const ask = (q: Omit<Question, 'answer' | 'options'> & { options?: [string, string][] }) =>
  new Promise<string>((ok, no) => {
    scripts.ask = {
      options: [],
      ...q,
      answer(v) {
        scripts.ask = null
        if (v === null) no(new Error(T('Przerwano.')))
        else ok(v)
      },
    }
  })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ops: Record<string, (...a: any[]) => unknown> = {
  warstwy: () => ready().map(describe),
  rastry: () => rasters.layers.map(describeRaster),
  warstwa: (name) => describe(named(ready(), name)),
  raster: (name) => describeRaster(named(rasters.layers, name)),
  async pola(id, cls) {
    const l = layer(id)
    const f = await engine.fields(l.doc, classOf(l, cls))
    return f.keys.map((nazwa, i) => ({ nazwa, typ: f.kinds[i] ?? 'text' }))
  },
  async numery(id, o: { klasa?: string; zaznaczone?: boolean; warunek?: string }) {
    const l = layer(id)
    const list: number[] = []
    for (const c of o.klasa === undefined ? l.index!.classes : [classOf(l, o.klasa)])
      list.push(...(o.warunek ? await engine.matching(l.doc, c, String(o.warunek), epsgOf(project.crs)) : await engine.rows(l.doc, c, {})))
    list.sort((a, b) => a - b)
    return o.zaznaczone ? list.filter((n) => gmlSelection.has(featureKey(l.id, n))) : list
  },
  async obiekty(id, list: number[], withGeometry: boolean) {
    const l = layer(id)
    const epsg = epsgOf(project.crs)
    const fields = new Map<string, Awaited<ReturnType<typeof engine.fields>>>()
    const out = []
    for (const [nr, , , geom, values] of await engine.cells(l.doc, list)) {
      const klasa = l.classOf(nr)
      if (!fields.has(klasa)) fields.set(klasa, await engine.fields(l.doc, klasa))
      const f = fields.get(klasa)!
      const pola = Object.fromEntries(
        f.keys.map((k, i) => {
          const v = values[i] ?? ''
          const kind = f.kinds[i]
          return [k, v === '' ? null : kind === 'int' || kind === 'real' ? Number(v) : kind === 'bool' ? v === 'tak' : v]
        }),
      )
      out.push({ nr, klasa, pola, geometria: withGeometry && geom ? JSON.parse(await engine.geometry(l.doc, nr, epsg, !!l.index?.z)) : null })
    }
    return out
  },
  async ustaw(id, changes: [number, Record<string, unknown>][]) {
    const l = layer(id)
    const by = new Map<string, [number, string][]>()
    for (const [nr, pola] of changes) for (const [k, v] of Object.entries(pola ?? {})) by.set(k, [...(by.get(k) ?? []), [Number(nr), cellText(v)]])
    for (const [k, list] of by) {
      const r = await fillField(l, k, list)
      if (r.failed.length) throw new Error(T('Pole {0} nie przyjęło {1} wartości. {2}', k, r.failed.length, r.why))
    }
    return changes.length
  },
  async geometria(id, nr, g) {
    if (!(await setFeatureGeometry(layer(id), Number(nr), geometryText(g)))) throw new Error(T('Nie udało się zmienić geometrii obiektu {0}.', nr))
  },
  async dodaj(id, cls, list: { geometria: unknown; pola?: Record<string, unknown> }[]) {
    const l = layer(id)
    const made = await addFeatures(l, classOf(l, cls), list.map((o) => geometryText(o?.geometria)))
    const values = made.flatMap((nr, i) => (list[i].pola ? [[nr, list[i].pola] as [number, Record<string, unknown>]] : []))
    if (values.length) await ops.ustaw(id, values)
    return made
  },
  async usun(id, list: number[]) {
    await deleteFeatures(layer(id), list.map(Number), true)
  },
  async dodajPole(id, cls, name, type) {
    const types: Record<string, string> = { tekst: 'text', liczba: 'real', calkowita: 'int', data: 'date', logiczne: 'bool' }
    const l = layer(id)
    await newField(l, classOf(l, cls), String(name), types[type] ?? String(type))
  },
  zaznacz(id, list: number[]) {
    const l = layer(id)
    for (const k of [...gmlSelection]) if (k.startsWith(`${l.id}:`)) gmlSelection.delete(k)
    for (const n of list) gmlSelection.add(featureKey(l.id, Number(n)))
    const xy = list.slice(0, 1000).flatMap((n) => featureXY(l, Number(n)))
    if (xy.length) zoomTo(xy)
  },
  async nowaWarstwa(name, list: { geometria: unknown; pola?: Record<string, unknown> }[], epsg = epsgOf(project.crs)) {
    if (!Array.isArray(list) || !list.length) throw new Error(T('Nowa warstwa musi mieć co najmniej jeden obiekt.'))
    const features = list.map((o) => ({ type: 'Feature', properties: o?.pola ?? {}, geometry: JSON.parse(geometryText(o?.geometria)) }))
    const crs = { type: 'name', properties: { name: `urn:ogc:def:crs:EPSG::${Number(epsg)}` } }
    const file = `${String(name).replace(/[\\/:*?"<>|]/g, '_')}.geojson`
    const l = await addLayer(file, { files: [{ name: file, file: new Blob([JSON.stringify({ type: 'FeatureCollection', crs, features })]) }] }, undefined, false)
    if (!l) throw new Error(T('Nie udało się utworzyć warstwy: {0}', file))
    return describe(l)
  },
  punkty: () => project.points.map((p) => ({ nr: p.id, x: p.x, y: p.y, h: p.h, kod: p.code })),
  dodajPunkty(list: { nr: unknown; x: unknown; y: unknown; h?: unknown; kod?: unknown }[]) {
    const pts = list.map((p) => {
      const id = String(p?.nr ?? '').trim()
      if (!id) throw new Error(T('Punkt nie ma numeru.'))
      return { id, x: number(p.x), y: number(p.y), h: p.h === null || p.h === undefined || p.h === '' ? null : number(p.h), code: String(p.kod ?? '') }
    })
    return { dodane: pts.length, zastapione: addPoints(pts) }
  },
  narzedzia: () => TOOLS.map((t) => ({ nazwa: t.name, opis: t.title, ustawienia: t.params.map((p) => ({ nazwa: p.name, opis: p.label, domyslnie: p.default })) })),
  async narzedzie(name, settings: Record<string, unknown>) {
    const tool = findTool(String(name))
    if (!tool) throw new Error(T('Nie ma narzędzia {0}.', String(name)))
    const values: Record<string, unknown> = {}
    const ref = (v: unknown): LayerRef => {
      if (v === 'punkty') return { layer: POINTS, cls: '' }
      const r = v as { ref?: string; klasa?: string }
      const l = r?.ref ? layer(r.ref) : named(ready(), v)
      return { layer: l.id, cls: classOf(l, r?.klasa) }
    }
    for (const [k, v] of Object.entries(settings)) {
      const p = tool.params.find((p) => p.name === k)
      if (!p) throw new Error(T('Narzędzie {0} nie ma ustawienia {1}. Są: {2}.', tool.name, k, tool.params.map((p) => p.name).join(', ')))
      const many = (Array.isArray(v) ? v : [v]) as unknown[]
      const grid = (x: unknown) => (x as { ref?: string })?.ref ?? named(rasters.layers, x).id
      values[k] = p.kind.type === 'layer' ? ref(v) : p.kind.type === 'layers' ? many.map(ref) : p.kind.type === 'raster' ? grid(v) : p.kind.type === 'rasters' ? many.map(grid) : v
    }
    const e = await runTool(tool, values)
    const id = e.layer!.slice(2)
    return { wynik: e.layer!.startsWith('r:') ? describeRaster(rasters.layers.find((r) => r.id === id)!) : describe(layer(id)), uwagi: $state.snapshot(e.notes) }
  },
  wysokosci: async (list: number[][]) => (await heightsAt(list.map(([e, n]) => ({ x: number(n), y: number(e) })))).map((h) => h?.h ?? null),
  async przelicz(list: number[][], from, to) {
    await loadGeo()
    const code = (v: unknown) => Number(String(v ?? epsgOf(project.crs)).replace(/^EPSG:/i, ''))
    const [a, b] = [code(from), code(to)]
    const geo = geoNow()
    if (geo) {
      const flat = geo.crs_transform(a, b, new Float64Array(list.flatMap(([e, n]) => [number(e), number(n)])))
      return list.map((_, i) => (Number.isFinite(flat[2 * i]) ? [flat[2 * i], flat[2 * i + 1]] : null))
    }
    return list.map(([e, n]) => {
      const q = transformXY(a, b, { x: n, y: e })
      return q && [q.y, q.x]
    })
  },
  uklad: () => ({ epsg: epsgOf(project.crs), nazwa: crsLabel(project.crs) }),
  async pytaj(label, value) {
    if (Array.isArray(value)) return ask({ label: String(label), kind: 'choice', value: String(value[0] ?? ''), options: value.map((v) => [String(v), String(v)]) })
    const v = await ask({ label: String(label), kind: 'text', value: cellText(value) })
    return typeof value === 'number' ? number(v) : v
  },
  async wybierzWarstwe(label) {
    const list = ready()
    if (!list.length) throw new Error(T('W projekcie nie ma wczytanej warstwy.'))
    const id = await ask({ label: String(label ?? T('Warstwa')), kind: 'layer', value: list.at(-1)!.id, options: list.map((l) => [l.id, l.name]) })
    return describe(layer(id))
  },
  async wczytajPlik(label) {
    await ask({ label: String(label ?? T('Wskaż plik tekstowy')), kind: 'open', value: '' })
    const f = await openText({ name: T('Plik tekstowy'), extensions: ['txt', 'csv', 'json', 'geojson', 'xyz', 'gml', 'xml'], mime: 'text/plain' })
    if (!f) throw new Error(T('Przerwano.'))
    return { nazwa: f.name, tekst: f.text }
  },
  async zapiszPlik(name, text) {
    await ask({ label: T('Skrypt chce zapisać plik {0} ({1} znaków).', String(name), text.length.toLocaleString(LOCALE)), kind: 'save', value: '' })
    const ext = /\.(\w+)$/.exec(String(name))?.[1] ?? 'txt'
    return saveText(String(name), text, { name: ext.toUpperCase(), extensions: [ext], mime: 'text/plain' })
  },
  raport(title, table: { kolumny?: unknown[]; wiersze?: unknown[][] } | undefined, notes) {
    const rows = (table?.wiersze ?? []).map((r) => r.map(cellText))
    addReport({
      title: String(title),
      ...(rows.length ? { table: { head: (table!.kolumny ?? rows[0].map((_, i) => i + 1)).map(cellText), rows, right: rows[0].map((_, i) => rows.every((r) => r[i] === '' || Number.isFinite(Number(r[i])))) } } : {}),
      ...(notes ? { notes: (Array.isArray(notes) ? notes : [notes]).map(String) } : {}),
      drawing: undefined,
    })
  },
}

// --- Uruchomienie ---

let stop: ((why: string) => void) | null = null
export const stopScript = () => stop?.(T('Zatrzymano.'))
const MAX_LINES = 2000

export async function runScript(s: Script): Promise<void> {
  if (scripts.running) return
  Object.assign(scripts, { running: s.id, lines: [], error: null, ask: null })
  const say = (l: Line) => {
    if (scripts.lines.length < MAX_LINES) scripts.lines.push(l)
    else if (scripts.lines.length === MAX_LINES) scripts.lines.push({ text: T('Dalszych wyników program nie pokazuje.'), tone: 'info' })
  }
  const t0 = performance.now()
  /** Polecenia idą po kolei, także wydane naraz: zmiany warstw nie mogą się przeplatać. */
  let queue: Promise<unknown> = Promise.resolve()
  let ended = false
  // Zmiana sprzed uruchomienia nie należy do kroku skryptu.
  flushProjectSave()
  await grouped(T('skrypt {0}', s.name), async () => {
    const finish = await new Promise<{ error?: string; line?: number | null }>((ok) => {
      const box = startBox(s.code, (m: FromScript) => {
        if (ended) return
        if (m.out !== undefined) return say({ text: String(m.out).slice(0, 20_000) })
        if (m.table) {
          const head = Array.isArray(m.table[0]) ? [] : [...new Set(m.table.flatMap((r) => Object.keys(r)))]
          return say({ head, rows: m.table.map((r) => (Array.isArray(r) ? r : head.map((h) => r[h] ?? ''))), more: (m.total ?? 0) - m.table.length })
        }
        if (m.done) return end({ error: m.error, line: m.line })
        const { id, op, args } = m
        if (id === undefined || !op) return
        queue = queue.then(async () => {
          if (ended) return
          try {
            const run = Object.hasOwn(ops, op) ? ops[op] : null
            if (!run) throw new Error(op)
            const value = await run(...(args ?? []))
            if (!ended) box.answer({ id, value: $state.snapshot(value) })
          } catch (e) {
            if (!ended) box.answer({ id, error: e instanceof Error ? e.message : String(e) })
          }
        })
      })
      const end = (r: { error?: string; line?: number | null }) => {
        ended = true
        box.stop()
        scripts.ask?.answer(null)
        ok(r)
      }
      stop = (why) => end({ error: why })
    })
    // Rozpoczęte polecenie (np. narzędzie) kończy się w tym samym kroku cofania.
    await queue
    flushProjectSave()
    if (finish.error) {
      scripts.error = { line: finish.line ?? null }
      say({ text: finish.line ? T('Wiersz {0}: {1}', finish.line, finish.error) : finish.error, tone: 'error' })
    } else say({ text: T('Gotowe w {0} s.', ((performance.now() - t0) / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 })), tone: 'info' })
  })
  stop = null
  scripts.running = ''
}

