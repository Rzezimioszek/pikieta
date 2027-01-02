// Zmiany, które ruszają relacje obiektów: podział, nowy obiekt na wzór, rzędna z obiektem i odwołania bez celu.
import { epsgOf } from '../core'
import { engine } from '../gml-engine'
import { addObjects, applyOps, deleteFeatures, editGeometry, featureGeometry, featureKey, gmlSelection, type Fresh, type GmlLayer } from '../gml.svelte'
import { grouped } from '../history.svelte'
import { LOCALE, T } from '../i18n'
import { notify, project } from '../project.svelte'
import type { Pt } from '../cad'
import { gmlId, multi, objectXml, OWN, stamp, type Identity, type Item, type Values } from './build'
import { away, cutBy, inside, linesOf, withVertex, type Shape } from './cutgeom'
import { putField, toValues } from './make.svelte'
import { fieldsOf, STANDARD, type BaseName } from './standard'

interface Known {
  base: BaseName
  cls: string
  space: string
  values: Values
}
/** Obiekt standardu z 2021 r.; `null` dla innych klas i starszych plików. */
async function known(layer: GmlLayer, i: number): Promise<Known | null> {
  const { ns, fields } = await engine.object(layer.doc, i)
  const cls = layer.classOf(i)
  const base = (Object.keys(STANDARD) as BaseName[]).find((b) => STANDARD[b].namespace === ns && cls in STANDARD[b].classes)
  const values = toValues(fields)
  const space = values.idIIP?.[0]?.c?.przestrzenNazw
  return base && space ? { base, cls, space, values } : null
}
const shapeOf = async (layer: GmlLayer, i: number): Promise<Shape | null> => {
  const text = await engine.geometry(layer.doc, i, epsgOf(project.crs)).catch(() => 'null')
  return JSON.parse(text) as Shape | null
}
const middle = (g: Shape): Pt => {
  const all = linesOf(g).flat()
  const [x, y] = all[0]
  return all.reduce((s, p) => [s[0] + (p[0] - x) / all.length, s[1] + (p[1] - y) / all.length], [x, y])
}
/** Części, do których należy obiekt `g`. `many`: wszystkie, na których leży; inaczej najbliższa. */
function partsFor(g: Shape, parts: Shape[], many: boolean): number[] {
  const at = middle(g)
  const d = parts.map((p) => away(at, p))
  const least = Math.min(...d)
  const near = parts.map((_, n) => n).filter((n) => d[n] <= least + 0.005)
  if (!many) return near.slice(0, 1)
  // Budynek po obu stronach linii podziału stoi na obu działkach; wierzchołek na samej linii nie przesądza.
  const on = parts.map((_, n) => n).filter((n) => g.type.endsWith('Polygon') && parts[n].type === 'Polygon' && linesOf(g).flat().some((p) => inside(p, linesOf(parts[n])) && Math.min(...linesOf(parts[n]).map((l) => away(p, { type: 'LineString', coordinates: l }))) > 0.01))
  return on.length ? on : near
}

/** Czy odwołanie `href` wskazuje na obiekt o `gml:id` i numerze z rejestru. */
function pointsTo(href: string | undefined, id: string, register?: string): boolean {
  const h = (href ?? '').trim().replace(/^#/, '')
  return h === id || (!!register && (h === `urn:pzgik:id:${register}` || h.startsWith(`urn:pzgik:id:${register}:`)))
}
const registerOf = (v: Values) => {
  const c = v.idIIP?.[0]?.c
  return c ? `${c.przestrzenNazw}:${c.lokalnyId}` : undefined
}
const idAt = async (layer: GmlLayer, i: number) => (await engine.cells(layer.doc, [i]))[0]?.[2] ?? ''

/** Pola, których nowy obiekt nie przejmuje: tożsamość, przyjęcie do zasobu i operat poprzedniej pracy. */
const DROP = new Set([...OWN, 'dataPrzyjeciaDoZasobu', 'numerOperatu'])
const copied = (k: Known): Values => Object.fromEntries(Object.entries(k.values).filter(([n]) => !DROP.has(n)))
function made(k: Known, values: Values, geojson: string): { fresh: Fresh; id: Identity } {
  const s = STANDARD[k.base]
  const id: Identity = { space: k.space, uuid: crypto.randomUUID(), at: stamp() }
  return { fresh: { cls: k.cls, geo: multi(s, k.cls, geojson), xml: objectXml(s, k.cls, id, values) }, id }
}

function choose(layer: GmlLayer, list: number[]) {
  gmlSelection.clear()
  for (const n of list) gmlSelection.add(featureKey(layer.id, n))
}

/** Nowy obiekt z atrybutami wzoru: własny identyfikator, bez odwołań do obiektów z innego miejsca. */
export async function addAlike(layer: GmlLayer, i: number, geojson: string): Promise<number | null> {
  const k = await known(layer, i)
  if (!k) return null
  const values = copied(k)
  const { out } = await engine.links(layer.doc, i)
  for (const g of out) if (layer.index?.geom[g.list[0]]) delete values[g.key]
  const [n] = await addObjects(layer, [made(k, values, geojson).fresh])
  await hostHeights(layer, [n])
  choose(layer, [n])
  return n
}

/** Dzieli obiekt linią narysowaną na mapie: każda część to nowy obiekt, pierwotny się kończy, odwołania przechodzą na części. */
export async function splitObject(layer: GmlLayer, i: number, cutting: string) {
  try {
    const k = await known(layer, i)
    if (!k) return notify(T('Podzielić można obiekt według standardu z 2021 r., z identyfikatorem idIIP.'), 'error')
    // Ta sama zasada co przy edycji wierzchołków: łuków nie zamienia się po cichu.
    const g = JSON.parse(await featureGeometry(layer, i)) as Shape
    let cut: ReturnType<typeof cutBy>
    try {
      cut = cutBy(g, (JSON.parse(cutting) as { coordinates: Pt[] }).coordinates)
    } catch {
      return notify(T('Linia podziału przecina samą siebie.'), 'error')
    }
    if (!cut) return notify(T('Ta linia nie dzieli obiektu: musi przejść przez niego od granicy do granicy.'), 'error')
    const { parts, added } = cut
    const moved = { to: 0, unsure: 0 }
    const fresh = await grouped(T('podział obiektu ({0})', layer.name), async () => {
      // Sąsiedzi dostają wierzchołki w miejscach cięcia, inaczej na granicy powstałyby szczeliny.
      // Po jednym i zawsze na geometrii z pliku: sąsiedzi przejmują jedno wstawienie naraz.
      for (const p of added) await editGeometry(layer, i, JSON.stringify(withVertex((await shapeOf(layer, i))!, p)))
      const [links, id, register] = [await engine.links(layer.doc, i), await idAt(layer, i), registerOf(k.values)]
      const each = parts.map(() => copied(k))
      for (const group of links.out) {
        if (!each[0][group.key]) continue
        for (const t of group.list) {
          const at = await shapeOf(layer, t)
          if (at?.type !== 'Point') continue
          const [own, reg] = [await idAt(layer, t), registerOf(toValues((await engine.object(layer.doc, t)).fields))]
          const keep = partsFor(at, parts, true)
          each.forEach((v, n) => !keep.includes(n) && (v[group.key] = (v[group.key] ?? []).filter((x) => !pointsTo(x.h, own, reg))))
        }
      }
      const all = parts.map((p, n) => made(k, each[n], JSON.stringify(p)))
      const list = await addObjects(layer, all.map((x) => x.fresh))
      for (const group of links.in)
        for (const s of group.list) {
          const from = await known(layer, s)
          const f = from && fieldsOf(STANDARD[from.base], from.cls).find((x) => x[0] === group.key)
          const items = from?.values[group.key]
          if (!from || !f || !items?.some((x) => pointsTo(x.h, id, register))) {
            moved.unsure++
            continue
          }
          const many = f[3] !== 1
          const place = await shapeOf(layer, s)
          if (!place && !many) moved.unsure++
          const to = place ? partsFor(place, parts, many) : many ? parts.map((_, n) => n) : [0]
          const next = items.flatMap((x): Item[] => {
            if (!pointsTo(x.h, id, register)) return [x]
            const urn = x.h!.trim().startsWith('urn:')
            return to.map((n) => ({ ...x, h: urn ? `urn:pzgik:id:${all[n].id.space}:${all[n].id.uuid}` : `${x.h!.trim().startsWith('#') ? '#' : ''}${gmlId(all[n].id)}` }))
          })
          if (await putField(layer, s, from.base, f, next)) moved.to++
        }
      await deleteFeatures(layer, [i], true)
      return list
    })
    choose(layer, fresh)
    notify(
      [
        T('Podzielono na {0} obiekty (Ctrl+Z cofa). Atrybuty są skopiowane: popraw numer, pole powierzchni i inne, które się zmieniły.', fresh.length),
        moved.to && T('Przepięte odwołania: {0}.', moved.to),
        moved.unsure && T('Do sprawdzenia: {0} obiektów, których odwołania nie da się przypisać do części.', moved.unsure),
      ]
        .filter(Boolean)
        .join(' '),
      moved.unsure ? 'error' : 'info',
    )
  } catch (e) {
    notify(T('Nie udało się podzielić obiektu: {0}', e instanceof Error ? e.message : String(e)), 'error')
  }
}

/** Rzędna dalej od obiektu niż tyle metrów nie wiąże się sama. */
const TOUCH = 0.05
/** Nowe rzędne GESUT od razu dostają obiekt, na którym leżą. */
export async function hostHeights(layer: GmlLayer, list: number[]) {
  const heights = list.filter((n) => layer.classOf(n) === 'GES_Rzedna')
  if (!heights.length) return
  const ops: { f: number; op: 'link'; to: number }[] = []
  for (const f of heights) {
    const [first] = await engine.hosts(layer.doc, f)
    if (first && first[1] <= TOUCH) ops.push({ f, op: 'link', to: first[0] })
  }
  if (ops.length) await applyOps(layer, ops, T('powiązanie rzędnej ({0})', layer.name))
  const left = heights.length - ops.length
  if (left) notify(T('Rzędne bez obiektu GESUT: {0}. Powiążesz je na karcie Kontrola.', left.toLocaleString(LOCALE)), 'error')
}

/** Usuwa odwołania do obiektów, których już nie ma. Zwraca liczbę tych, których nie dało się usunąć. */
export async function dropDangling(layer: GmlLayer, list: [number, string, string][]): Promise<number> {
  let left = 0
  await grouped(T('puste odwołania ({0})', layer.name), async () => {
    for (const [i, key] of new Map(list.map(([i, key]) => [`${i} ${key}`, [i, key] as const])).values()) {
      const gone = new Set(list.filter((x) => x[0] === i && x[1] === key).map((x) => x[2]))
      const k = await known(layer, i)
      const f = k && fieldsOf(STANDARD[k.base], k.cls).find((x) => x[0] === key)
      if (!k || !f || !(await putField(layer, i, k.base, f, (k.values[key] ?? []).filter((x) => !x.h || !gone.has(x.h))))) left += gone.size
    }
  })
  return left
}
