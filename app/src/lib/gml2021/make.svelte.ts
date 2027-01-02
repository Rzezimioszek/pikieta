// Kartowanie według standardu z 2021 r.: co jest tworzone, wartości pól nowego obiektu i zapis do warstwy.
import { engine, type ObjectField } from '../gml-engine'
import { addLayer, addObjects, featureGeometry, featureKey, findLayer, gmlSelection, layerTab, openFull, setPart, type Fresh, type GmlLayer } from '../gml.svelte'
import { startNew } from '../geomedit.svelte'
import { grouped } from '../history.svelte'
import { T } from '../i18n'
import { notify, project, selection } from '../project.svelte'
import { allowed, codeName, fieldXml, fits, fromCodes, kindsOf, multi, objectXml, SPACE, stamp, starting, wrap, type Assigned, type Item, type Kind, type Shape, type Values } from './build'
import { baseOf, fieldsOf, STANDARD, type BaseName, type Field } from './standard'

const CODES = 'pikieta.gml2021.codes'
const SPACES = 'pikieta.gml2021.space'
function read<V>(key: string): Record<string, V> {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

export const KINDS = (Object.keys(STANDARD) as BaseName[]).flatMap(kindsOf)
export const kindAt = (key: string) => KINDS.find((k) => k.key === key)

/** Wybór i wartości pól zostają po zmianie karty i warstwy. */
export const maker = $state({
  base: 'BDOT500' as BaseName,
  kind: '',
  shape: 'Point' as Shape,
  /** Wartości pól nowych obiektów każdej klasy. */
  values: {} as Record<string, Values>,
  /** Przestrzeń nazw identyfikatorów każdej bazy, np. `PL.PZGiK.1234.GESUT`. */
  spaces: read<string>(SPACES),
  /** Kod punktu → rodzaj obiektu. */
  codes: read<Assigned>(CODES),
})
export const spaceOk = (b: BaseName) => SPACE.test(maker.spaces[b] ?? '')

export function setSpace(b: BaseName, v: string) {
  maker.spaces[b] = v.trim()
  if (spaceOk(b)) localStorage.setItem(SPACES, JSON.stringify(maker.spaces))
}
export function assign(code: string, a: Assigned | null) {
  if (a) maker.codes[code] = a
  else delete maker.codes[code]
  localStorage.setItem(CODES, JSON.stringify(maker.codes))
}

export function choose(k: Kind) {
  maker.base = k.base
  maker.kind = k.key
  maker.values[k.cls] = valuesOf(k)
  if (!k.shapes.includes(maker.shape)) maker.shape = k.shapes[0] ?? 'Point'
}
/** Wpisane wcześniej wartości klasy z wybranym teraz rodzajem. */
const valuesOf = (k: Kind): Values => ({ ...starting(k), ...maker.values[k.cls], ...(k.field ? { [k.field]: [{ t: k.value }] } : {}) })

/** Powiat z obiektów, które już są w pliku. */
export async function learnSpace(layer: GmlLayer, b: BaseName) {
  const first = layer.classes.find(([c]) => c in STANDARD[b].classes && STANDARD[b].classes[c].base)
  if (!first || (!layer.full && !engine.native)) return
  const [n] = await engine.rows(layer.doc, first[0], {})
  if (n === undefined) return
  const id = (await engine.object(layer.doc, n)).fields.find((f) => f.n === 'idIIP')?.c?.find(([k]) => k === 'przestrzenNazw')?.[1]
  if (id && SPACE.test(id)) setSpace(b, id)
}
/** Baza, do której należą obiekty pliku. */
export const baseIn = (layer: GmlLayer) => layer.classes.map(([c]) => baseOf(c)).find((b) => b)

function fresh(k: Kind, geojson: string, values: Values): Fresh {
  const space = maker.spaces[k.base] ?? ''
  if (!SPACE.test(space)) throw new Error(T('podaj przestrzeń nazw identyfikatorów, np. PL.PZGiK.1234.{0}', k.base))
  const s = STANDARD[k.base]
  return { cls: k.cls, geo: geojson && multi(s, k.cls, geojson), xml: objectXml(s, k.cls, { space, uuid: crypto.randomUUID(), at: stamp() }, values) }
}
/** Obiekt rysowany na mapie (`addFeature`). */
export function compose(_: GmlLayer, cls: string, geojson: string): Fresh {
  const k = kindAt(maker.kind)
  if (!k || k.cls !== cls) throw new Error(T('wybierz najpierw rodzaj obiektu w karcie „Kartowanie”'))
  return fresh(k, geojson, $state.snapshot(valuesOf(k)) as Values)
}

/** Obiekty wstawia tylko moduł danych; warstwa wczytana przed włączeniem modułu otwiera się w nim ponownie. */
async function ready(layer: GmlLayer) {
  if (!engine.native && !layer.full) await openFull(layer)
  return layer.status === 'ready'
}
export async function draw(layer: GmlLayer) {
  const k = kindAt(maker.kind)
  if (k && (await ready(layer))) startNew(layer, k.cls, maker.shape)
}

async function add(layer: GmlLayer, list: () => Fresh[]) {
  if (!(await ready(layer))) return
  try {
    const fresh = list()
    // Nowe rzędne i ich powiązania to jeden krok cofania.
    const made = await grouped(T('nowe obiekty: {0} ({1})', fresh.length, layer.name), async () => {
      const made = await addObjects(layer, fresh)
      await (await import('./relations.svelte')).hostHeights(layer, made)
      return made
    })
    gmlSelection.clear()
    for (const n of made) gmlSelection.add(featureKey(layer.id, n))
    notify(T('Dodano obiektów: {0}.', made.length))
  } catch (e) {
    notify(T('Nie udało się dodać obiektu: {0}', e instanceof Error ? e.message : String(e)), 'error')
  }
}
/** Obiekt części opisowej, bez miejsca na mapie. */
export const addPlain = (layer: GmlLayer) => add(layer, () => [fresh(kindAt(maker.kind)!, '', $state.snapshot(valuesOf(kindAt(maker.kind)!)) as Values)])

/** Rzędna przejmuje wysokość punktu. */
const withHeight = (k: Kind, v: Values, h: number | null): Values => (h !== null && Number.isFinite(h) && /_Rzedna$/.test(k.cls) ? { ...v, rzedna: [{ t: h.toFixed(2) }] } : v)

type Json = { type: string; coordinates: unknown[]; geometries?: Json[] }
const parts = (g: Json): Json[] => (g.geometries ? g.geometries.flatMap(parts) : g.type.startsWith('Multi') ? g.coordinates.map((c) => ({ type: g.type.slice(5), coordinates: c as unknown[] })) : [g])

/** Zaznaczone punkty projektu i obiekty innych warstw. */
export const chosen = (layer: GmlLayer) => ({
  points: project.points.filter((p) => selection.has(p.id)),
  features: [...gmlSelection].map((k) => [k.slice(0, k.lastIndexOf(':')), Number(k.slice(k.lastIndexOf(':') + 1))] as const).filter(([id]) => id !== layer.id),
})
export async function addChosen(layer: GmlLayer) {
  const k = kindAt(maker.kind)
  if (!k) return
  const { points, features } = chosen(layer)
  const shape = maker.shape
  const got = points.length ? fromCodes(points.map((p) => ({ ...p, code: 'X' })), { X: { kind: k.key, shape } }).made.map(({ geojson, h }) => ({ geojson, h })) : []
  for (const [id, n] of features) {
    const l = findLayer(id)
    if (l?.status !== 'ready' || l.released) continue
    for (const g of parts(JSON.parse(await featureGeometry(l, n)))) if (g.type === shape) got.push({ geojson: JSON.stringify(g), h: null })
  }
  if (!got.length) return notify(T('W zaznaczeniu nie ma geometrii, z której da się utworzyć ten obiekt.'), 'error')
  const values = $state.snapshot(valuesOf(k)) as Values
  await add(layer, () => got.map((g) => fresh(k, g.geojson, withHeight(k, values, g.h))))
}

export interface CodeRow {
  code: string
  n: number
  to?: Assigned
}
/** Kody punktów projektu; kod znaku z mapy zasadniczej (np. `OTKJ`) przypisuje się sam. */
export function codeRows(): CodeRow[] {
  const rows = new Map<string, { n: number; each: Map<string, number> }>()
  for (const p of project.points) {
    const c = codeName(p.code)
    if (!c) continue
    const r = rows.get(c) ?? { n: 0, each: new Map() }
    r.n++
    r.each.set(p.code.trim(), (r.each.get(p.code.trim()) ?? 0) + 1)
    rows.set(c, r)
  }
  return [...rows].map(([code, r]) => {
    const own = maker.codes[code]
    if (own && kindAt(own.kind)) return { code, n: r.n, to: own }
    const k = KINDS.find((x) => x.code === code)
    if (!k?.shapes.length) return { code, n: r.n }
    const least = Math.min(...r.each.values())
    const guess: Shape = least > 2 ? 'Polygon' : least > 1 ? 'LineString' : 'Point'
    return { code, n: r.n, to: { kind: k.key, shape: k.shapes.includes(guess) ? guess : k.shapes[0] } }
  })
}
export async function addCoded(layer: GmlLayer) {
  const { made, short } = fromCodes(project.points, Object.fromEntries(codeRows().flatMap((r) => (r.to ? [[r.code, r.to]] : []))))
  if (short.length) notify(T('Za mało punktów na linię albo wielobok: {0}.', short.slice(0, 10).join(', ')), 'error')
  if (made.length)
    await add(layer, () =>
      made.map((m) => {
        const k = kindAt(m.kind)!
        return fresh(k, m.geojson, withHeight(k, $state.snapshot(valuesOf(k)) as Values, m.h))
      }),
    )
}

/** Identyfikatory zaznaczonych obiektów tej warstwy, na które pole może wskazywać. */
export async function targets(layer: GmlLayer, b: BaseName, cls: string, except?: number): Promise<string[]> {
  const ok = allowed(STANDARD[b], cls)
  const list = [...gmlSelection].filter((k) => k.startsWith(`${layer.id}:`)).map((k) => Number(k.slice(layer.id.length + 1)))
  return (await engine.cells(layer.doc, list.filter((n) => n !== except && ok.includes(layer.classOf(n))))).map((c) => c[2])
}

/** Obiekty, które pasują do pola położeniem: punkty na granicy, budynek bloku, działka pod budynkiem. */
export async function placed(layer: GmlLayer, b: BaseName, cls: string, feature: number): Promise<string[]> {
  const list = await engine.byPlace(layer.doc, feature, allowed(STANDARD[b], cls), 0.01)
  return (await engine.cells(layer.doc, list)).map((c) => c[2])
}

/** Pola obiektu z pliku jako wartości formularza. */
export function toValues(fields: ObjectField[]): Values {
  const out: Values = {}
  for (const f of fields) (out[f.n] ??= []).push({ t: f.t, h: f.h ?? undefined, u: f.u ?? undefined, c: f.c ? Object.fromEntries(f.c) : undefined })
  return out
}
/** Zapisuje pole istniejącego obiektu na miejscu wynikającym ze schematu. */
export function putField(layer: GmlLayer, feature: number, b: BaseName, f: Field, items: Item[]) {
  const all = fieldsOf(STANDARD[b], layer.classOf(feature))
  const before = all.slice(0, all.findIndex((x) => x[0] === f[0])).map((x) => x[0])
  return setPart(layer, feature, f[0], before, wrap(STANDARD[b], fieldXml(STANDARD[b], f, items)), f[1].startsWith('l:'))
}
export const allFit = (b: BaseName, cls: string, v: Values) => fieldsOf(STANDARD[b], cls).every((f) => (v[f[0]] ?? []).every((i) => fits(f, i.t ?? '')))

/** Nowy, pusty plik GML. */
export async function newFile(name: string): Promise<GmlLayer | null> {
  const text = `<?xml version="1.0" encoding="UTF-8"?>\n<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink" gml:id="pikieta.${crypto.randomUUID()}">\n</gml:FeatureCollection>\n`
  const layer = await addLayer(name, { text }, undefined, true, undefined, false, true)
  if (layer) layerTab.id = 'make'
  return layer
}
