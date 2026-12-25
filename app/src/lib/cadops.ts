// Narzędzia CAD wskazywane na mapie: odsunięcie, przycięcie, wydłużenie i zaokrąglenie obiektów warstwy.
// Krawędzie tnące i cele wydłużania to linie i wieloboki wszystkich widocznych warstw z plików.
import { T } from './i18n'
import { edgesOf, extend, filletCorner, filletLines, freeEnd, nearest, offset, offsetPolygon, sideOf, trim, type Edge, type Pt } from './cad'
import type { XY } from './core'
import { epsgOf } from './crs'
import { cad, copyWith, editing, replaceWith } from './geomedit.svelte'
import { engine } from './gml-engine'
import { featureKey, findLayer, gmlSelection, setFeatureGeometry, type GmlLayer } from './gml.svelte'
import { grouped } from './history.svelte'
import { notify, project } from './project.svelte'
import { workspace } from './workspace.svelte'

/** Najwięcej obiektów, których krawędzie są sprawdzane. */
const MAX_EDGES_FROM = 3000

type Geo = { type: string; coordinates: unknown }
const read = async (l: GmlLayer, i: number, z = true) => JSON.parse(await engine.geometry(l.doc, i, epsgOf(project.crs), z)) as Geo
const lineOf = (g: Geo) => (g.type === 'LineString' ? (g.coordinates as Pt[]) : null)
const line = (coordinates: Pt[]) => ({ type: 'LineString', coordinates })
const fail = (text: string) => notify(text, 'error')

function select(l: GmlLayer, i: number) {
  gmlSelection.clear()
  gmlSelection.add(featureKey(l.id, i))
}

/** Krawędzie obiektów w prostokącie, bez obiektu `skip`. */
async function edgesIn(extent: number[], skip: string): Promise<Edge[]> {
  const keys = workspace.map!.gmlIn(extent).filter((k) => k !== skip)
  if (keys.length > MAX_EDGES_FROM) fail(T('W tym miejscu jest {0} obiektów, sprawdzam {1}. Przybliż mapę albo wyłącz zbędne warstwy.', keys.length, MAX_EDGES_FROM))
  const list = await Promise.all(
    keys.slice(0, MAX_EDGES_FROM).map((k) => {
      const [id, i] = k.split(':')
      const l = findLayer(id)
      return l ? read(l, Number(i), false).then(edgesOf, () => []) : []
    }),
  )
  return list.flat()
}

const extentOf = (l: Pt[]) => l.reduce((e, p) => [Math.min(e[0], p[0]), Math.min(e[1], p[1]), Math.max(e[2], p[0]), Math.max(e[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity])

/** Kliknięcie na mapie przy wybranym narzędziu. Następne czeka, aż skończy się poprzednie. */
export async function cadClick(p: XY, touch: boolean) {
  const layer = editing.layer ? findLayer(editing.layer) : undefined
  const map = workspace.map
  if (!layer || !map || cad.busy) return
  cad.busy = true
  try {
    const at: Pt = [p.y, p.x]
    const near = (touch ? 14 : 8) * map.viewNow().res
    // Linia albo wielobok edytowanej warstwy pod kursorem; punkty i inne warstwy nie przeszkadzają.
    const hit = map
      .pickGml(p, touch, [layer.id], false)
      .map((k) => Number(k.split(':')[1]))
      .find((i) => [2, 3].includes(layer.index?.geom[i] ?? 0))
    if (cad.op === 'offset') await offsetAt(layer, hit, at, near)
    else if (hit === undefined) fail(T('Kliknij linię warstwy {0}.', layer.name))
    else if (cad.op === 'trim') await trimAt(layer, hit, at)
    else if (cad.op === 'extend') await extendAt(layer, hit, at)
    else if (cad.op === 'fillet') await filletAt(layer, hit, at, near)
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e))
  } finally {
    cad.busy = false
  }
}

const multi = () => fail(T('Obiekt jest wieloczęściowy: najpierw użyj „Rozbij”.'))

async function offsetAt(layer: GmlLayer, hit: number | undefined, at: Pt, near: number) {
  const chosen = [...gmlSelection].filter((k) => k.startsWith(`${layer.id}:`)).map((k) => Number(k.split(':')[1]))
  const now = chosen.length === 1 ? chosen[0] : undefined
  // Kliknięcie na linii wybiera obiekt, a obok niej (także w środku wieloboku) wskazuje stronę.
  if (hit !== undefined && hit !== now) {
    const rings = edgesOf(await read(layer, hit, false))
    if (now === undefined || rings.some(([a, b]) => nearest([a, b], at).d <= near)) return select(layer, hit)
  }
  if (now === undefined) return fail(T('Kliknij obiekt, który odsunąć, a potem stronę.'))
  const g = await read(layer, now)
  let made: Geo[]
  if (g.type === 'LineString') {
    const l = g.coordinates as Pt[]
    const d = cad.distance > 0 ? cad.distance : nearest(l, at).d
    made = offset(l, d * sideOf(l, at)).map(line)
  } else if (g.type === 'Polygon') {
    const rings = g.coordinates as Pt[][]
    const shell = rings[0]
    const d = cad.distance > 0 ? cad.distance : nearest(shell, at).d
    // Na lewo od pierścienia idącego w lewo jest wnętrze.
    const left = shell.slice(1).reduce((s, q, i) => s + (shell[i][0] - at[0]) * (q[1] - at[1]) - (q[0] - at[0]) * (shell[i][1] - at[1]), 0) > 0
    const inside = (sideOf(shell, at) > 0) === left
    made = offsetPolygon(rings, inside ? -d : d).map((coordinates) => ({ type: 'Polygon', coordinates }))
  } else return multi()
  if (!made.length) return fail(T('Przy tym odsunięciu nic nie zostaje: zmniejsz odległość.'))
  await grouped(T('odsunięcie ({0})', layer.name), async () => {
    for (const m of made) await copyWith(layer, now, m)
  })
  // Pierwowzór zostaje zaznaczony: można kliknąć drugą stronę.
  select(layer, now)
}

async function trimAt(layer: GmlLayer, i: number, at: Pt) {
  const l = lineOf(await read(layer, i))
  if (!l) return fail(T('Przyciąć i wydłużyć można tylko linię (bez wieloczęściowych).'))
  const parts = trim(l, at, await edgesIn(extentOf(l), featureKey(layer.id, i)))
  if (!parts?.length) return fail(T('Tej linii nic tu nie przecina. Krawędzią jest każda widoczna linia i wielobok.'))
  await grouped(T('przycięcie ({0})', layer.name), () => replaceWith(layer, i, parts.map(line)))
}

async function extendAt(layer: GmlLayer, i: number, at: Pt) {
  const l = lineOf(await read(layer, i))
  if (!l) return fail(T('Przyciąć i wydłużyć można tylko linię (bez wieloczęściowych).'))
  // Droga od końca linii do brzegu widoku.
  const { from, end } = freeEnd(l, at)
  const view = workspace.map!.viewNow().extent
  const reach = Math.hypot(view[2] - view[0], view[3] - view[1])
  const step = reach / (Math.hypot(end[0] - from[0], end[1] - from[1]) || 1)
  const far = [end[0] + (end[0] - from[0]) * step, end[1] + (end[1] - from[1]) * step]
  const longer = extend(l, at, await edgesIn(extentOf([end, far]), featureKey(layer.id, i)))
  if (!longer) return fail(T('Na przedłużeniu tego końca nie ma widocznej linii ani wieloboku.'))
  await setFeatureGeometry(layer, i, JSON.stringify(line(longer)))
}

async function filletAt(layer: GmlLayer, i: number, at: Pt, near: number) {
  const g = await read(layer, i)
  const radius = Math.max(0, cad.radius || 0)
  const small = () => fail(T('Promień {0} m się tu nie mieści: ramiona narożnika są za krótkie.', radius))
  const rings = g.type === 'LineString' ? [g.coordinates as Pt[]] : g.type === 'Polygon' ? (g.coordinates as Pt[][]) : null
  if (!rings) return multi()
  if (!cad.first) {
    // Narożnik polilinii albo wieloboku: wystarczy jedno kliknięcie.
    let best = { d: near, ring: -1, k: -1 }
    rings.forEach((r, ring) =>
      r.forEach((q, k) => {
        const d = Math.hypot(q[0] - at[0], q[1] - at[1])
        const inner = g.type === 'Polygon' || (k > 0 && k < r.length - 1)
        if (inner && d < best.d) best = { d, ring, k }
      }),
    )
    if (best.k >= 0) {
      if (!radius) return fail(T('Podaj promień większy od zera.'))
      const r = filletCorner(rings[best.ring], best.k, radius)
      if (!r) return small()
      const coordinates = g.type === 'Polygon' ? rings.map((x, n) => (n === best.ring ? r : x)) : r
      select(layer, i)
      return void (await setFeatureGeometry(layer, i, JSON.stringify({ type: g.type, coordinates })))
    }
    if (g.type === 'Polygon') return fail(T('Kliknij narożnik wieloboku.'))
    cad.first = { feature: i, at }
    return select(layer, i)
  }
  const { feature: a, at: from } = cad.first
  cad.first = null
  if (a === i) return fail(T('Wskaż dwie różne linie albo kliknij narożnik polilinii.'))
  const other = lineOf(await read(layer, a))
  if (!other || g.type !== 'LineString') return fail(T('Zaokrąglić można narożnik wieloboku, narożnik polilinii albo dwie linie.'))
  const r = filletLines(other, from, rings[0], at, radius)
  if (r === 'radius') return small()
  if (r === 'parallel') return fail(T('Te linie są równoległe i nie mają wspólnego narożnika.'))
  if (r === 'middle') return fail(T('Te linie spotykają się na swoim środku. Rozbij je albo przytnij.'))
  await grouped(T('zaokrąglenie ({0})', layer.name), async () => {
    if (!(await setFeatureGeometry(layer, a, JSON.stringify(line(r.a))))) return
    if (!(await setFeatureGeometry(layer, i, JSON.stringify(line(r.b))))) return
    if (r.arc) await copyWith(layer, a, line(r.arc))
  })
  gmlSelection.clear()
}
