// Paczka z terenu na komputerze: lista zmian obok obecnego stanu i przyjęcie wybranych.
import { epsgOf, transformXY, type Pt } from '../core'
import { ensureCrs } from '../crs'
import { engine } from '../gml-engine'
import { addFeature, addProjectLayers, deleteFeatures, findLayer, gml, newField, replay, setFeatureGeometry, setGmlProperty, type Edit, type GmlLayer } from '../gml.svelte'
import { takeRecords } from '../gps.svelte'
import { grouped } from '../history.svelte'
import { T } from '../i18n'
import type { MapNote } from '../notes'
import { putPhoto } from '../photostore'
import { project, type CalcSession } from '../project.svelte'
import { compare, compareLists, type Change, type ItemChange, type State } from './merge'
import { hashOf, type Opened, type PackLayer } from './format'
import { get, put } from './store'

export interface Row {
  key: string
  label: string
  change: Change
  /** Obiekt na komputerze; `null`: nowy albo nieodnaleziony. */
  n: number | null
  field: State | null
  /** Powód, dla którego programu nie da się użyć do przeniesienia tej zmiany. */
  blocked: string
}
export interface Group {
  i: number
  name: string
  layer: GmlLayer | null
  rows: Row[]
  /** Nowe pola założone w terenie. */
  fields: { name: string; type: string }[]
  /** Zmiany dziennika, których nie dało się odtworzyć. */
  failed: number
}
export interface Review {
  groups: Group[]
  points: ItemChange<Pt>[]
  notes: ItemChange<MapNote>[]
  calcs: ItemChange<CalcSession>[]
  extra: string[]
  records: number
  missing: string[]
  /** Stan list, od którego liczą się zmiany. */
  lists: Lists
}
type Lists = { points: Pt[]; notes: MapNote[]; calcs: CalcSession[] }

/** Obiekty przyjęte wcześniej z tej samej paczki: numer na komputerze i treść, od której liczą się następne zmiany. */
type Taken = Record<string, { n: number | null; state: State | null }>
const takenKey = (o: Opened) => `przyjete:${o.manifest.id}`

/** Obiekty, których dotyczy dziennik; `add` i `copy` zakładają nowe. */
export function touched(edits: Edit[]): { numbers: Set<number>; added: Set<number> } {
  const [numbers, added] = [new Set<number>(), new Set<number>()]
  for (const e of edits) {
    if (Array.isArray(e)) numbers.add(e[0])
    else if ('g' in e) numbers.add(e.g)
    else if ('op' in e) {
      if (e.op === 'add' || e.op === 'copy') {
        if (e.n !== undefined) added.add(e.n)
      } else numbers.add(e.f)
    }
  }
  for (const n of added) numbers.add(n)
  return { numbers, added }
}

async function stateOf(doc: string, n: number | null, epsg: number, gone?: ReadonlySet<number>): Promise<State | null> {
  if (n === null || gone?.has(n)) return null
  try {
    const props = Object.fromEntries((await engine.properties(doc, n)).filter(([, , own]) => own).map(([k, v]) => [k, v]))
    const geo = await engine.geometry(doc, n, epsg, true).catch(() => '')
    return { props, geo: geo === 'null' ? '' : geo }
  } catch {
    return null
  }
}

/** Warstwa projektu dla warstwy paczki: ta sama, a po ponownym otwarciu projektu z pliku jedyna o tej nazwie. */
export function guess(p: PackLayer): GmlLayer | null {
  const same = findLayer(p.id)
  if (same?.status === 'ready' && !same.released) return same
  const named = gml.layers.filter((l) => l.status === 'ready' && !l.released && l.name === (p.cls && p.name.endsWith(`: ${p.cls}`) && p.layer.id?.includes('/') ? p.name.slice(0, -p.cls.length - 2) : p.name) && l.isGml === (p.cls === ''))
  return named.length === 1 ? named[0] : null
}

async function group(o: Opened, i: number, layer: GmlLayer | null, taken: Taken): Promise<Group> {
  const p = o.manifest.layers[i]
  const edits = (o.result!.edits[i] ?? []) as Edit[]
  const out: Group = { i, name: p.name, layer, rows: [], fields: edits.flatMap((e) => (!Array.isArray(e) && 'field' in e ? [{ name: e.field, type: e.type }] : [])), failed: 0 }
  if (!layer || !edits.length) return out
  const epsg = epsgOf(project.crs)
  const file = o.files.get(p.file)!
  const src = p.cls === '' ? { text: await file.text() } : { files: [{ name: `dane.${p.file.split('.').pop()}`, file: new Blob([await file.arrayBuffer()]) }] }
  const full = { full: true, epsg: p.layer.epsg ?? epsg }
  const [base, field] = [await engine.open(src, full), await engine.open(src, full)]
  try {
    const before = (p.layer.edits ?? []) as Edit[]
    if (before.length) for (const d of [base, field]) await replay(d.id, before)
    const copies = new Map<number, number>()
    out.failed = await replay(field.id, renameAll(edits, field.index.classes, p.as), copies)
    const { numbers, added } = touched(edits)
    // Czy numery obiektów na komputerze wciąż znaczą to samo co przy pakowaniu.
    const mine = $state.snapshot(layer.edits) as Edit[]
    const same = mine.length >= p.mark.edits && JSON.stringify(layer.source ?? null) === JSON.stringify(p.mark.source ?? null) && (await hashOf(mine.slice(0, p.mark.edits))) === p.mark.hash
    const since = same ? touched(mine.slice(p.mark.edits)).numbers : null
    const gone = new Set(layer.index?.deleted)
    const list = [...numbers].sort((a, b) => a - b)
    const ids = new Map<number, string>()
    if (p.cls === '') for (const [n, , id] of await engine.cells(base.id, list.filter((n) => !added.has(n)))) ids.set(n, id)
    for (const n of list) {
      const key = `${i}:${n}`
      const known = taken[key]
      const old = known ? known.state : added.has(n) ? null : await stateOf(base.id, n, epsg)
      const now = await stateOf(field.id, copies.get(n) ?? n, epsg)
      if (!old && !now) continue
      let pc: number | null = null
      if (known) pc = known.n
      else if (!added.has(n)) {
        const [k, id] = p.cls === '' ? [null, ids.get(n) ?? ''] : (p.keys[n] ?? [null, ''])
        pc = same && k !== null ? k : id ? ((await engine.find(layer.doc, [id]))[0] ?? null) : null
      }
      // Nietknięty na komputerze: odczyt innym formatem nie udaje wtedy zmiany.
      const fresh = !known && since && pc !== null && !since.has(pc)
      const state = added.has(n) && !known ? null : fresh ? old : await stateOf(layer.doc, pc, epsg, gone)
      const change = compare(old, now, state)
      if (!change) continue
      const label = (await engine.cells(now ? field.id : base.id, [now ? (copies.get(n) ?? n) : n]))[0]?.[1] || T('obiekt {0}', n + 1)
      const blocked = layer.isGml && (change.kind === 'new' || change.gone) ? T('nowych obiektów GML nie da się jeszcze przenieść') : ''
      out.rows.push({ key, label, change, n: state ? pc : null, field: now, blocked })
    }
  } finally {
    engine.close(base.id)
    engine.close(field.id)
  }
  return out
}
/** Klasa w pliku bywa nazwana od pliku, a dziennik z telefonu zna tamtejszą nazwę. */
const renameAll = (edits: Edit[], classes: string[], as: string): Edit[] => edits.map((e) => (!Array.isArray(e) && 'cls' in e && classes.length === 1 && (e.cls === as || !classes.includes(e.cls)) ? { ...e, cls: classes[0] } : e))

export async function makeReview(o: Opened, layers: (GmlLayer | null)[], progress: (t: string) => void): Promise<Review> {
  const r = o.result!
  const taken = (await get<Taken>(takenKey(o))) ?? {}
  const groups: Group[] = []
  for (const [i, p] of o.manifest.layers.entries()) {
    if (r.missing.includes(i)) continue
    progress(T('Porównuję: {0}', p.name))
    groups.push(await group(o, i, layers[i], taken))
  }
  await Promise.all([...new Set([r.crs, o.manifest.project.crs ?? r.crs, project.crs])].map(ensureCrs))
  const here = (list: Pt[] | undefined, crs: string) => (list ?? []).flatMap((p) => {
    if (crs === project.crs) return [p]
    const q = transformXY(epsgOf(crs), epsgOf(project.crs), p)
    return q ? [{ ...p, x: Math.round(q.x * 1000) / 1000, y: Math.round(q.y * 1000) / 1000 }] : []
  })
  const samePoint = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 0.0015 && Math.abs(a.y - b.y) < 0.0015 && (a.h ?? null) === (b.h ?? null) && (a.code ?? '') === (b.code ?? '')
  const was = o.manifest.project
  const now = $state.snapshot({ points: project.points, notes: project.notes, calcs: project.calcs }) as Pick<typeof project, 'points' | 'notes' | 'calcs'>
  // Kolejna wersja tej samej paczki: liczy się od tego, co przyjęto poprzednio.
  const lists = (await get<Lists>(`${takenKey(o)}:listy`)) ?? { points: here(was.points, was.crs ?? r.crs), notes: was.notes ?? [], calcs: was.calcs ?? [] }
  return {
    lists,
    groups,
    points: compareLists(lists.points, here(r.points, r.crs), now.points, samePoint),
    notes: compareLists(lists.notes, r.notes ?? [], now.notes),
    calcs: compareLists(lists.calcs, r.calcs ?? [], now.calcs, (a, b) => JSON.stringify(a.data) === JSON.stringify(b.data) && a.name === b.name),
    extra: r.extra.map((l) => l.name).filter((_, k) => !taken[`nowa:${k}:${r.extra[k].name}`]),
    records: r.records.length,
    missing: r.missing.map((i) => o.manifest.layers[i].name),
  }
}

/** Przyjmuje wybrane zmiany jednym krokiem cofania na warstwę; zwraca liczbę przyjętych i opisy tych, które się nie udały. */
export async function applyReview(o: Opened, review: Review, chosen: ReadonlySet<string>, progress: (t: string) => void): Promise<{ done: number; failed: string[] }> {
  const r = o.result!
  const taken = (await get<Taken>(takenKey(o))) ?? {}
  const failed: string[] = []
  let done = 0
  for (const [name, b] of o.files) if (name.startsWith('zdjecia/')) await putPhoto(name.slice(8), new Blob([await b.arrayBuffer()], { type: 'image/jpeg' }))
  for (const g of review.groups) {
    const layer = g.layer
    const rows = g.rows.filter((x) => chosen.has(x.key) && !x.blocked)
    if (!layer || !rows.length) continue
    const cls = o.manifest.layers[g.i].cls || layer.classes[0]?.[0]
    await grouped(T('zmiany z terenu ({0})', layer.name), async () => {
      if (g.fields.length && !layer.isGml) {
        const have = new Set((await engine.fields(layer.doc, cls)).keys)
        for (const f of g.fields) if (!have.has(f.name)) await newField(layer, cls, f.name, f.type)
      }
      for (const [k, x] of rows.entries()) {
        if (k % 20 === 0) progress(T('{0}: {1} z {2}', layer.name, k + 1, rows.length))
        try {
          const n = await put1(layer, cls, x)
          taken[x.key] = { n, state: x.field }
          done++
        } catch (e) {
          failed.push(`${layer.name}, ${x.label}: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
    })
    layer.attrRev++
  }
  const pick = <I extends { id: string }>(kind: string, list: ItemChange<I>[], now: I[]): I[] => {
    const on = list.filter((x) => chosen.has(`${kind}:${x.id}`))
    done += on.length
    const put = new Map(on.map((x) => [x.id, x.field]))
    return [...now.flatMap((x) => (put.has(x.id) ? (put.get(x.id) ? [put.get(x.id)!] : []) : [x])), ...on.filter((x) => x.field && !x.pc).map((x) => x.field!)]
  }
  if (review.points.some((x) => chosen.has(`punkt:${x.id}`))) project.points = pick('punkt', review.points, project.points)
  if (review.notes.some((x) => chosen.has(`adnotacja:${x.id}`))) project.notes = pick('adnotacja', review.notes, project.notes)
  if (review.calcs.some((x) => chosen.has(`obliczenie:${x.id}`))) project.calcs = pick('obliczenie', review.calcs, project.calcs)
  const fresh = r.extra.filter((l, k) => chosen.has(`nowa:${k}:${l.name}`))
  if (fresh.length) {
    addProjectLayers(fresh)
    done += fresh.length
    for (const [k, l] of r.extra.entries()) if (fresh.includes(l)) taken[`nowa:${k}:${l.name}`] = { n: null, state: null }
  }
  if (chosen.has('zapisy') && r.records.length) {
    const list = await Promise.all(r.records.map(async (x) => {
      const b = o.files.get(`zapisy/${x.id}.jpg`)
      return { ...x, photo: b ? new Blob([await b.arrayBuffer()], { type: 'image/jpeg' }) : null }
    }))
    await takeRecords(list)
  }
  await put(takenKey(o), taken)
  // Przyjęte wpisy są odtąd wspólne: następne odesłanie tej paczki porównuje się z nimi.
  const next = <I extends { id: string }>(kind: string, base: I[], list: ItemChange<I>[]) => {
    const on = list.filter((x) => chosen.has(`${kind}:${x.id}`))
    return [...base.filter((x) => !on.some((y) => y.id === x.id)), ...on.flatMap((x) => (x.field ? [x.field] : []))]
  }
  const { lists } = review
  await put(`${takenKey(o)}:listy`, { points: next('punkt', lists.points, review.points), notes: next('adnotacja', lists.notes, review.notes), calcs: next('obliczenie', lists.calcs, review.calcs) } satisfies Lists)
  return { done, failed }
}

async function put1(layer: GmlLayer, cls: string, x: Row): Promise<number | null> {
  const fail = () => {
    throw new Error(T('program nie przyjął zmiany'))
  }
  if (x.change.kind === 'delete') {
    await deleteFeatures(layer, [x.n!], true)
    return null
  }
  // Nowy albo usunięty na komputerze: powstaje od zera, ze wszystkimi polami.
  if (x.n === null) {
    if (!x.field!.geo) throw new Error(T('obiekt nie ma geometrii'))
    const n = (await addFeature(layer, cls, x.field!.geo)) ?? fail()!
    for (const [k, v] of Object.entries(x.field!.props)) if (v !== '') (await setGmlProperty(layer, n, k, v)) || fail()
    return n
  }
  if (x.change.geo) (await setFeatureGeometry(layer, x.n, x.field!.geo)) || fail()
  for (const f of x.change.fields) (await setGmlProperty(layer, x.n, f.key, f.field)) || fail()
  return x.n
}
