// Zbiera dane przekroju: teren z rastrów, punkty chmur, ściany i dachy, przecięte przewody i działki.
import { limit } from '../limits'
import { epsgOf } from '../core'
import { engine } from '../gml-engine'
import { className, gml, type GmlLayer } from '../gml.svelte'
import { grids } from '../grid-engine'
import { T } from '../i18n'
import { project as state } from '../project.svelte'
import { rasters } from '../raster.svelte'
import { colors, flatBodies } from '../scene/scene.svelte'
import { usable } from '../scene/modes'
import { decodeSolid, type Body } from '../scene/solid'
import type { Rgb } from '../scene/stage'
import { heightOn, type Section } from './draw'
import { crossBody, lengthOf, project, samples, type Axis } from './geometry'

export interface Options {
  /** Odstęp próbek terenu [m]; 0: dobrany. */
  step: number
  /** Połowa szerokości pasa, z którego brane są punkty i chmury [m]. */
  near: number
  /** Pominięte warstwy: `g:…` i `r:…`. */
  skip: string[]
}
/** Najwięcej próbek terenu i opisanych przecięć. */
const MAX_SAMPLES = 5000
const MAX_MARKS = 300
const MAX_POINTS = limit(1_500_000, 6_000_000)
const LINES = ['#8a5a2b', '#5b8c5a', '#7a6fb0', '#b0713a', '#3a7f9e']

const hex = (c: Rgb) => `#${c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`
/** Opis obiektu: etykieta ze stylu warstwy, nazwa z pliku albo klasa. */
function labeller(l: GmlLayer): (b: Body) => string {
  const own = new Map(l.look?.labels ?? [])
  return (b) => own.get(b.n)?.split('\n')[0] || l.index!.label?.[b.n] || className(l.index!.classes[b.cls] ?? '')
}

/** Warstwy, które mogą być na przekroju. */
export const sources = () => [
  ...rasters.layers.filter((r) => r.on && (r.heights || r.info.kind === 'cloud')).map((r) => ({ key: `r:${r.id}`, name: r.name })),
  ...gml.layers.filter(usable).map((l) => ({ key: `g:${l.id}`, name: l.name })),
]

export async function collect(axis: Axis, names: string[], o: Options): Promise<{ section: Section; notes: string[] }> {
  const notes: string[] = []
  const epsg = epsgOf(state.crs)
  const length = lengthOf(axis)
  const step = Math.max(o.step || length / 1000, length / MAX_SAMPLES, 0.01)
  const at = samples(axis, step)
  const s: Section = { length, nodes: axis.d.map((d, i) => ({ d, name: names[i] ?? '' })), terrain: [], points: [], faces: [], marks: [], strips: [] }
  const wanted = (key: string) => !o.skip.includes(key)

  for (const r of [...rasters.layers].reverse()) {
    if (!r.on || !r.heights || !wanted(`r:${r.id}`)) continue
    const v = await grids.values(r.doc, 1, at.flatMap((p) => p.at), epsg)
    if (v.some(Number.isFinite)) s.terrain.push({ name: r.name, color: LINES[s.terrain.length % LINES.length], line: at.map((p, i) => ({ d: p.d, h: v[i] })) })
  }

  for (const r of rasters.layers) {
    if (!r.on || r.info.kind !== 'cloud' || !wanted(`r:${r.id}`)) continue
    for (let i = 0; i + 1 < axis.at.length; i++) {
      const [p, q] = [axis.at[i], axis.at[i + 1]]
      const box = [Math.min(p[0], q[0]) - o.near, Math.min(p[1], q[1]) - o.near, Math.max(p[0], q[0]) + o.near, Math.max(p[1], q[1]) + o.near]
      const { xyz, rgb } = await grids.points(r.doc, epsg, box, MAX_POINTS, r.style)
      const one: Axis = { at: [p, q], d: [axis.d[i], axis.d[i + 1]] }
      for (let k = 0; k < rgb.length; k += 3) {
        const m = project(one, [xyz[k], xyz[k + 1]])
        if (Math.abs(m.off) <= o.near) s.points.push({ d: m.d, z: xyz[k + 2], color: `#${((1 << 24) | (rgb[k] << 16) | (rgb[k + 1] << 8) | rgb[k + 2]).toString(16).slice(1)}` })
      }
    }
  }

  const xs = axis.at.map((p) => p[0])
  const ys = axis.at.map((p) => p[1])
  const box = [Math.min(...xs) - o.near, Math.min(...ys) - o.near, Math.max(...xs) + o.near, Math.max(...ys) + o.near]
  for (const l of [...gml.layers].reverse()) {
    if (!usable(l) || !wanted(`g:${l.id}`)) continue
    let bodies: Body[] = []
    if (l.index!.z) {
      const r = decodeSolid(await engine.solid(l.doc, epsg, box, [...l.hidden]))
      bodies = r.bodies
      if (r.skipped) notes.push(T('{0}: przekrój pokazuje część obiektów, pominięte: {1}.', l.name, r.skipped))
    }
    // Obiekty bez wysokości z tej samej warstwy: płaska geometria z mapy.
    const known = new Set(bodies.map((b) => b.n))
    bodies.push(...flatBodies(l, box).filter((b) => !known.has(b.n)))
    const color = colors(l)
    const label = labeller(l)
    const spans: Section['strips'][number]['spans'] = []
    for (const b of bodies) {
      const c = crossBody(axis, b.shapes, o.near)
      if (!c.marks.length && !c.faces.length && !c.spans.length) continue
      const k = color(b)
      const text = label(b)
      for (const m of c.marks) s.marks.push({ ...m, color: hex(b.shapes[0].t === 'point' ? k.dot : k.line), text, guess: !Number.isFinite(m.z) })
      // Jasne wypełnienie dachu znika na papierze, więc przekrój bryły ma barwę obrysu.
      for (const [a, z] of c.faces) s.faces.push({ a, b: z, color: hex(k.line) })
      for (const [from, to] of c.spans) spans.push({ from, to, text, color: hex(k.line) })
    }
    if (spans.length) s.strips.push({ name: l.name.replace(/\.\w+$/, ''), spans: spans.sort((a, b) => a.from - b.from) })
  }

  if (!s.terrain.length && s.faces.length) {
    // Teren z siatki trójkątów: najwyższa ściana nad każdym miejscem.
    const line = at.map((p) => ({ d: p.d, h: NaN }))
    for (const f of s.faces) {
      const [a, b] = f.a.d <= f.b.d ? [f.a, f.b] : [f.b, f.a]
      for (let i = line.findIndex((p) => p.d >= a.d - 1e-9); i >= 0 && i < line.length && line[i].d <= b.d + 1e-9; i++) {
        const z = b.d - a.d > 1e-9 ? a.z + ((b.z - a.z) * (line[i].d - a.d)) / (b.d - a.d) : Math.max(a.z, b.z)
        if (!(line[i].h >= z)) line[i].h = z
      }
    }
    s.terrain.push({ name: T('powierzchnia'), color: LINES[0], line })
  }
  if (s.marks.length > MAX_MARKS) {
    notes.push(T('Opisane jest pierwsze {0} z {1} przecięć. Wyłącz zbędne warstwy.', MAX_MARKS, s.marks.length))
    s.marks = s.marks.sort((a, b) => a.d - b.d).slice(0, MAX_MARKS)
  }
  // Obiekt bez rzędnej stoi na terenie, z pustym kółkiem.
  for (const m of s.marks) if (m.guess) m.z = heightOn(s.terrain[0]?.line ?? [], m.d)
  for (const m of s.marks) if (!m.guess) m.text = `${m.text}  ${(m.top ?? m.z).toFixed(2)}${m.top === undefined ? '' : `/${m.z.toFixed(2)}`}`
  const guessed = s.marks.filter((m) => m.guess).length
  if (guessed) notes.push(T('Bez rzędnej, narysowane na terenie (puste kółka): {0}', guessed))
  return { section: s, notes }
}
