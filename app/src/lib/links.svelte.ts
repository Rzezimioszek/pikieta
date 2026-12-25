// Dołączone pola: po zmianie jednej z powiązanych warstw silnik dostaje jej wartości od nowa.
import { engine } from './gml-engine'
import { gml, joined, openFull, relook, type GmlLayer } from './gml.svelte'
import { oneOf, type Link } from './links'

export const targetOf = (k: Link) => gml.layers.find((l) => l.id === k.layer)
export const usable = (l: GmlLayer | undefined): l is GmlLayer => !!l && l.status === 'ready' && !l.released && !!l.doc

/** Stan złączenia: dopasowane obiekty, wszystkie i powtórzone klucze w drugiej warstwie. */
export interface LinkState {
  matched: number
  total: number
  repeated: number
  error: string
}
/** Rozwinięte powiązanie: przenoszenie warstwy do modułu danych na chwilę zamyka panel. */
export const linkUi = $state({ opened: '' })
export const linkStates = $state<Record<string, LinkState>>({})

/** Od czego zależą dołączone wartości. */
function signOf(l: GmlLayer): string {
  const parts = l.links.flatMap((k) => {
    const t = targetOf(k)
    return k.fields.length && usable(t) ? [JSON.stringify([k, t.doc, t.attrRev, t.dataRev, t.count])] : []
  })
  return parts.length ? `${l.doc}\n${parts.join('\n')}` : ''
}

const asked = new WeakMap<GmlLayer, string>()

async function join(l: GmlLayer, sign: string) {
  const doc = l.doc
  const current = () => asked.get(l) === sign && l.doc === doc
  const joins: object[] = []
  const of: [Link, number][] = []
  for (const k of l.links) {
    const t = targetOf(k)
    if (!k.fields.length || !usable(t) || !l.index?.classes.includes(k.cls)) continue
    try {
      const r = await engine.lookup(t.doc, k.toCls, k.to, k.fields)
      const { keys } = await engine.fields(doc, k.cls)
      if (!keys.includes(k.key)) throw new Error(`Warstwa nie ma pola ${k.key}.`)
      joins.push({ class: k.cls, key: k.key, names: k.fields.map((f) => k.prefix + f), rows: r.rows })
      of.push([k, r.repeated])
    } catch (e) {
      linkStates[k.id] = { matched: 0, total: 0, repeated: 0, error: e instanceof Error ? e.message : String(e) }
    }
    if (!current()) return
  }
  const counts = await engine.join(doc, joins)
  of.forEach(([k, repeated], i) => (linkStates[k.id] = { matched: counts[i][0], total: counts[i][1], repeated, error: '' }))
  if (current()) await relook(l)
}

/** Warstwy przenoszone właśnie do modułu danych. */
const moving = new Set<GmlLayer>()
const narrow = (l: GmlLayer) => l.isGml && !engine.native && !l.full

$effect.root(() => {
  $effect(() => {
    for (const l of gml.layers) {
      if (!usable(l)) continue
      if (narrow(l) && joined(l)) {
        if (moving.has(l)) continue
        moving.add(l)
        openFull(l).finally(() => moving.delete(l))
        continue
      }
      if (l.links.some((k) => k.fields.length && moving.has(targetOf(k)!))) continue
      const sign = signOf(l)
      if ((asked.get(l) ?? '') === sign) continue
      asked.set(l, sign)
      join(l, sign).catch((e) => console.error(e))
    }
  })
})

/** Najwięcej wartości w jednym pytaniu o powiązane obiekty. */
const MAX_KEYS = 2000

/** Wartości pola `key` obiektów `list`, bez pustych i powtórzeń. */
export async function keysOf(l: GmlLayer, cls: string, key: string, list: number[]): Promise<string[]> {
  const at = (await engine.fields(l.doc, cls)).keys.indexOf(key)
  if (at < 0) return []
  const cells = await engine.cells(l.doc, list.filter((n) => l.classOf(n) === cls).slice(0, MAX_KEYS))
  return [...new Set(cells.map((c) => (c[4][at] ?? '').trim()).filter(Boolean))]
}

/** Numery obiektów klasy, w których pole ma jedną z wartości. */
export async function having(l: GmlLayer, cls: string, field: string, values: string[]): Promise<number[]> {
  return values.length ? [...(await engine.matching(l.doc, cls, oneOf(field, values), 0))] : []
}
