// Narzędzia CAD wskazywane na mapie: odsunięcie, przycięcie, wydłużenie, zaokrąglenie,
// ścięcie, domknięcie luki i szyk wzdłuż linii.
// Krawędzie tnące i cele wydłużania to linie i wieloboki wszystkich widocznych warstw z plików.
import { T } from './i18n'
import { arrayAlong, edgesOf, extend, filletCorner, filletLines, freeEnd, nearest, offset, offsetPolygon, placed, sideOf, trim, type Edge, type Pt } from './cad'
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
    else if (cad.op === 'array') await arrayAt(layer, p, at, touch)
    else if (cad.op === 'close') await closeAt(layer, at, 6 * near)
    else if (hit === undefined) fail(T('Kliknij linię warstwy {0}.', layer.name))
    else if (cad.op === 'trim') await trimAt(layer, hit, at)
    else if (cad.op === 'extend') await extendAt(layer, hit, at)
    else if (cad.op === 'fillet' || cad.op === 'chamfer') await filletAt(layer, hit, at, near)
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
  const flat = cad.op === 'chamfer'
  const g = await read(layer, i)
  const radius = Math.max(0, cad.radius || 0)
  const small = () => fail(flat ? T('Ścięcie {0} m się tu nie mieści: ramiona narożnika są za krótkie.', radius) : T('Promień {0} m się tu nie mieści: ramiona narożnika są za krótkie.', radius))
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
      if (!radius) return fail(flat ? T('Podaj długość ścięcia większą od zera.') : T('Podaj promień większy od zera.'))
      const r = filletCorner(rings[best.ring], best.k, radius, flat)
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
  if (!other || g.type !== 'LineString') return fail(T('Zaokrąglić albo ściąć można narożnik wieloboku, narożnik polilinii albo dwie linie.'))
  const r = filletLines(other, from, rings[0], at, radius, flat)
  if (r === 'radius') return small()
  if (r === 'parallel') return fail(T('Te linie są równoległe i nie mają wspólnego narożnika.'))
  if (r === 'middle') return fail(T('Te linie spotykają się na swoim środku. Rozbij je albo przytnij.'))
  await grouped(flat ? T('ścięcie narożnika ({0})', layer.name) : T('zaokrąglenie ({0})', layer.name), async () => {
    if (!(await setFeatureGeometry(layer, a, JSON.stringify(line(r.a))))) return
    if (!(await setFeatureGeometry(layer, i, JSON.stringify(line(r.b))))) return
    if (r.arc) await copyWith(layer, a, line(r.arc))
  })
  gmlSelection.clear()
}

/** Najwięcej kopii w jednym szyku. */
const MAX_COPIES = 2000

/** Kopie zaznaczonych obiektów warstwy wzdłuż klikniętej linii dowolnej widocznej warstwy (także brzegu wieloboku). */
async function arrayAt(layer: GmlLayer, p: XY, at: Pt, touch: boolean) {
  const chosen = [...gmlSelection].filter((k) => k.startsWith(`${layer.id}:`)).map((k) => Number(k.split(':')[1]))
  if (!chosen.length) {
    const own = workspace.map!.pickGml(p, touch, [layer.id], false)[0]
    return own ? select(layer, Number(own.split(':')[1])) : fail(T('Kliknij najpierw obiekt do powielenia.'))
  }
  const step = Number(cad.step)
  if (!(step > 0)) return fail(T('Podaj odstęp większy od zera.'))
  let path: Pt[] | null = null
  for (const k of workspace.map!.pickGml(p, touch, null, false)) {
    const [id, i] = k.split(':')
    const l = findLayer(id)
    if (!l || gmlSelection.has(k) || ![2, 3].includes(l.index?.geom[Number(i)] ?? 0)) continue
    const g = await read(l, Number(i), false)
    const rings = (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiPolygon' ? (g.coordinates as Pt[][][]).flat() : g.coordinates) as Pt[][]
    path = rings.reduce((a, b) => (nearest(b, at).d < nearest(a, at).d ? b : a))
    break
  }
  if (!path) return fail(T('Kliknij linię albo brzeg wieloboku, wzdłuż których mają stanąć kopie.'))
  const shapes = await Promise.all(chosen.map((i) => read(layer, i)))
  const all: Pt[] = []
  const walk = (c: unknown): unknown => (typeof (c as Pt)[0] === 'number' ? all.push(c as Pt) : (c as unknown[]).forEach(walk))
  shapes.forEach((g) => walk(g.coordinates))
  const e = extentOf(all)
  // Środek całego zaznaczenia: kilka obiektów powiela się razem, w tym samym układzie.
  const places = arrayAlong(path, [(e[0] + e[2]) / 2, (e[1] + e[3]) / 2], at, step, cad.beside, cad.turn)
  if (!places.length) return fail(T('Przy tym odstępie nie mieści się żadna kopia.'))
  const total = places.length * chosen.length
  if (total > MAX_COPIES) return fail(T('To byłoby {0} kopii, a najwięcej może być {1}. Zwiększ odstęp.', total, MAX_COPIES))
  let made = 0
  await grouped(T('szyk wzdłuż linii ({0})', layer.name), async () => {
    for (const where of places) for (const [n, i] of chosen.entries()) if ((await copyWith(layer, i, placed(shapes[n], where))) !== null) made++
  })
  gmlSelection.clear()
  for (const i of chosen) gmlSelection.add(featureKey(layer.id, i))
  notify(T('Dodano kopii: {0} (Ctrl+Z cofa wszystkie).', made))
}

/** Domyka lukę: koniec linii warstwy najbliższy kliknięciu dochodzi do najbliższego innego końca linii. */
async function closeAt(layer: GmlLayer, at: Pt, reach: number) {
  const box = [at[0] - reach, at[1] - reach, at[0] + reach, at[1] + reach]
  type End = { layer: GmlLayer; i: number; line: Pt[]; last: boolean; p: Pt; d: number }
  const ends: End[] = []
  for (const k of workspace.map!.gmlIn(box).slice(0, MAX_EDGES_FROM)) {
    const [id, n] = k.split(':')
    const [l, i] = [findLayer(id), Number(n)]
    if (!l || l.index?.geom[i] !== 2) continue
    const c = lineOf(await read(l, i))
    if (!c || Math.hypot(c[0][0] - c[c.length - 1][0], c[0][1] - c[c.length - 1][1]) < 1e-6) continue
    for (const last of [false, true]) {
      const p = last ? c[c.length - 1] : c[0]
      const d = Math.hypot(p[0] - at[0], p[1] - at[1])
      if (d <= reach) ends.push({ layer: l, i, line: c, last, p, d })
    }
  }
  ends.sort((a, b) => a.d - b.d)
  const gap = (a: End, b: End) => Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1])
  // Koniec, który już z czymś się styka, nie ma luki.
  const free = ends.filter((a) => !ends.some((b) => b !== a && gap(a, b) < 1e-6))
  const from = free.find((x) => x.layer === layer)
  const to = from && free.find((x) => x !== from && !(x.layer === from.layer && x.i === from.i && x.line.length < 3))
  if (!from || !to) return fail(T('Obok kliknięcia nie ma dwóch wolnych końców linii. Kliknij bliżej luki albo przybliż mapę.'))
  // Wysokość zostaje taka jak w drugiej linii, a gdy jej nie ma, jak na domykanym końcu.
  const p = from.p.length > 2 ? [to.p[0], to.p[1], to.p[2] ?? from.p[2]] : to.p.slice(0, 2)
  if (!(await setFeatureGeometry(layer, from.i, JSON.stringify(line(from.last ? [...from.line, p] : [p, ...from.line]))))) return
  select(layer, from.i)
  notify(T('Domknięto lukę {0} m.', gap(from, to).toFixed(2)))
}
