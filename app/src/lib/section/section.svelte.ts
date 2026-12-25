// Stan okna „Przekrój”: oś, ustawienia i zapis rysunku.
import { T } from '../i18n'
import { epsgOf } from '../core'
import { findLayer, gmlSelection } from '../gml.svelte'
import { engine } from '../gml-engine'
import { env, notify, project, selection } from '../project.svelte'
import { projectFile } from '../files.svelte'
import { mapDraw } from '../mapdraw.svelte'
import type { Drawing } from './draw'
import { svgOf } from './draw'

export interface SectionSpec {
  /** Wierzchołki [wschód, północ] w układzie `crs` i ich nazwy. */
  at: [number, number][]
  names: string[]
  crs: string
  h: number
  v: number
  near: number
  step: number
  skip: string[]
}
export const section = $state<SectionSpec>({ at: [], names: [], crs: project.crs, h: 0, v: 0, near: 1, step: 0, skip: [] })

function set(at: [number, number][], names: string[] = []) {
  Object.assign(section, { at, names, crs: project.crs })
}
export function drawAxis() {
  mapDraw.now = {
    kind: 'LineString',
    text: env.touch || env.phone ? T('Linia przekroju: dotykaj wierzchołków') : T('Linia przekroju: klikaj wierzchołki, dwuklik kończy'),
    ondraw: (json) => set((JSON.parse(json) as { coordinates: number[][] }).coordinates.map((c) => [c[0], c[1]])),
  }
}
/** Oś przez zaznaczone punkty projektu, w kolejności tabeli. */
export function axisFromPoints() {
  const list = project.points.filter((p) => selection.has(p.id))
  if (list.length < 2) return notify(T('Zaznacz co najmniej dwa punkty projektu.'), 'error')
  set(list.map((p) => [p.y, p.x]), list.map((p) => p.id))
}
/** Oś z zaznaczonej linii warstwy. */
export async function axisFromLine() {
  for (const key of gmlSelection) {
    const i = key.lastIndexOf(':')
    const l = findLayer(key.slice(0, i))
    if (!l) continue
    const g = JSON.parse(await engine.geometry(l.doc, Number(key.slice(i + 1)), epsgOf(project.crs))) as { type: string; coordinates: number[][] | number[][][] }
    const line = g.type === 'LineString' ? (g.coordinates as number[][]) : g.type === 'MultiLineString' ? (g.coordinates as number[][][])[0] : null
    if (line) return set(line.map((c) => [c[0], c[1]]))
  }
  notify(T('Zaznacz na mapie linię warstwy.'), 'error')
}
/** Nazwa wierzchołka: numer punktu albo litera. */
export const nameAt = (i: number) => section.names[i] || String.fromCharCode(65 + (i % 26))

const base = () => `${(projectFile.name.replace(/\.pikieta$/, '') || 'pikieta').replace(/[\\/:*?"<>|]+/g, '_')}_przekroj`
export async function saveSvg(d: Drawing) {
  const { saveText } = await import('../files.svelte')
  const name = await saveText(`${base()}.svg`, svgOf(d), { name: 'SVG', extensions: ['svg'], mime: 'image/svg+xml' })
  if (name) notify(T('Zapisano {0}.', name))
}
/** PDF w skali: strona dopasowana do rysunku. */
export async function savePdfOf(d: Drawing) {
  const { onePage } = await import('../print/print.svelte')
  const { saveBytes } = await import('../files.svelte')
  const name = await saveBytes(`${base()}.pdf`, await onePage(svgOf(d), d.w, d.h, T('Przekrój')), { name: 'PDF', extensions: ['pdf'], mime: 'application/pdf' })
  if (name) notify(T('Zapisano {0}.', name))
}
