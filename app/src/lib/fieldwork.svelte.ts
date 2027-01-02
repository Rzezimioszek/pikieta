// Zbieranie obiektów w terenie: rozpoczęcie, wierzchołki, zapis obiektu, zdjęcie i odrzucenie.
import { epsgOf, transformXY } from './core'
import { ensureCrs } from './crs'
import { field, keepDraft, readDraft } from './field.svelte'
import { fieldGeojson, photoField, type FieldKindOf, type Vertex } from './fieldgeom'
import { addDrawn, layerKind, takesMixed } from './geomedit.svelte'
import { engine } from './gml-engine'
import { deleteFeatures, findLayer, gml, layersListed, newField, setGmlProperty, type GmlLayer } from './gml.svelte'
import { T } from './i18n'
import { stopModes } from './modes.svelte'
import { createLayer } from './newlayer.svelte'
import { isPhoto, keepPhoto } from './photostore'
import { env, notify, project } from './project.svelte'

/** Warstwy, do których da się dopisać obiekt. GML ma własne zasady tworzenia obiektów. */
export const targets = () => gml.layers.filter((l) => !l.isGml && l.status === 'ready' && !l.released)
/** Warstwa jeszcze się wczytuje (np. po ponownym uruchomieniu programu). */
export const loading = (l?: GmlLayer) => !!l && !l.isGml && l.status === 'loading' && !l.released
export const clsOf = (l: GmlLayer) => l.classes[0]?.[0] ?? l.name
/** Rodzaje, które warstwa przyjmie. */
export const kindsOf = (l: GmlLayer): FieldKindOf[] => (takesMixed(l) ? ['Point', 'LineString', 'Polygon'] : [layerKind(l, clsOf(l)) as FieldKindOf])

export async function startField() {
  stopModes()
  if (!field.layer && !readDraft()) field.from = env.touch || env.phone ? 'gps' : 'cross'
  await layersListed
  const list = targets()
  // Na wczytywaną warstwę się czeka: inaczej obiekt trafiłby po cichu do innej.
  if (!list.some((l) => l.id === field.layer) && !loading(findLayer(field.layer))) {
    // Warstwy z poprzedniego razu już nie ma: wierzchołki zostają, zmienia się tylko cel.
    field.layer = ''
    if (list.length) pickLayer(list[0].id)
  }
  if (field.at.length && field.crs !== project.crs) {
    await Promise.all([ensureCrs(field.crs), ensureCrs(project.crs)]).catch(() => {})
    const moved = field.at.map((v) => ({ v, p: transformXY(epsgOf(field.crs), epsgOf(project.crs), v) }))
    // Wierzchołki w układzie, którego nie da się przeliczyć, trafiłyby w złe miejsce.
    if (moved.every((m) => m.p)) field.at = moved.map(({ v, p }) => ({ ...v, x: p!.x, y: p!.y }))
    else {
      field.at = []
      notify(T('Niedokończonego obiektu nie da się przeliczyć do układu projektu.'), 'error')
    }
  }
  field.crs = project.crs
  field.made = null
  field.on = true
}
export function pickLayer(id: string) {
  const l = findLayer(id)
  if (!l) return
  field.layer = id
  const kinds = kindsOf(l)
  const own = layerKind(l, clsOf(l)) as FieldKindOf
  if (!field.at.length || !kinds.includes(field.kind)) field.kind = own
  keepDraft()
}
export async function makeLayer(name: string, kind: FieldKindOf) {
  const l = await createLayer({
    name,
    geometry: kind,
    z: false,
    format: 'gpkg',
    fields: [
      { name: T('opis'), kind: 'text' },
      { name: T('zdjecie'), kind: 'text' },
      { name: T('czas'), kind: 'text' },
      { name: T('dokladnosc'), kind: 'real' },
    ],
  }, false)
  if (!l) return
  field.kind = kind
  pickLayer(l.id)
}

export function addVertex(v: Vertex) {
  field.at.push(v)
  keepDraft()
}
export function dropVertex() {
  field.at.pop()
  keepDraft()
}

/** Zapisuje obiekt od razu, zanim ktoś wypełni formularz: zamknięcie programu go nie zgubi. */
export async function finishField(): Promise<boolean> {
  const l = findLayer(field.layer)
  if (!l || l.status !== 'ready') {
    notify(T('Warstwa nie jest wczytana.'), 'error')
    return false
  }
  const at = $state.snapshot(field.at)
  const names = new Set((await engine.fields(l.doc, clsOf(l))).keys)
  const now = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}:${two(now.getMinutes())}`
  const acc = at.every((v) => v.acc !== null) ? Math.max(...at.map((v) => v.acc!)) : null
  const first: [string, string][] = []
  if (names.has(T('czas')) && !l.forms[clsOf(l)]?.[T('czas')]?.initial) first.push([T('czas'), stamp])
  if (acc !== null && names.has(T('dokladnosc'))) first.push([T('dokladnosc'), String(Math.round(acc * 1000) / 1000)])
  const n = await addDrawn(l, clsOf(l), fieldGeojson(field.kind, at), first)
  if (n === null) return false
  field.at = []
  field.made = n
  keepDraft()
  return true
}

/** Zdjęcie do pola obiektu; gdy warstwa nie ma na nie pola, dostaje nowe. */
export async function attachPhoto(l: GmlLayer, n: number, file: File) {
  const cls = l.classOf(n)
  const attrs = (await engine.properties(l.doc, n)).map(([k, v]): [string, string] => [k, v])
  const keys = (await engine.fields(l.doc, cls)).keys
  let key = photoField([...attrs, ...keys.map((k): [string, string] => [k, ''])], isPhoto)
  const name = await keepPhoto(file.name, file)
  if (!key) {
    key = T('zdjecie')
    await newField(l, cls, key, 'text')
  }
  if (await setGmlProperty(l, n, key, name)) l.attrRev++
}

export async function discardMade() {
  const l = findLayer(field.layer)
  if (l && field.made !== null) await deleteFeatures(l, [field.made])
  field.made = null
}
