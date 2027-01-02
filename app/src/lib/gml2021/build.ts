// Nowy obiekt według standardu: rodzaje do wyboru z kodami znaków i zapis pól do XML. Bez stanu programu,
// żeby obiekt każdej klasy dało się sprawdzić testem.
import { fieldsOf, STANDARD, type BaseName, type Field, type Standard } from './standard'

/** Jedno powtórzenie pola: tekst (`u`: jednostka), odwołanie albo obiekt wpisany w środku. */
export interface Item {
  t?: string
  u?: string
  h?: string
  c?: Record<string, string>
}
export type Values = Record<string, Item[]>
export type Shape = 'Point' | 'LineString' | 'Polygon'

/** Co można utworzyć: klasa i, gdy klasa go ma, rodzaj ze słownika. */
export interface Kind {
  key: string
  base: BaseName
  cls: string
  field?: string
  value?: string
  name: string
  /** Kod znaku z mapy zasadniczej, np. `OTKJ`; pusty, gdy klasa go nie ma. */
  code: string
  /** Kształty do wyboru; pusta lista: obiekt bez geometrii. */
  shapes: Shape[]
}

const NET: Record<string, string> = { Wodociagow: 'W', Kanalizacyjn: 'K', Elektroenergetyczn: 'E', Gazow: 'G', Cieplownicz: 'C', Telekomunikacyjn: 'T', Specjaln: 'S', Niezidentyfikowan: 'N' }
const FIXED: Record<string, string> = {
  EGB_JednostkaEwidencyjna: 'EGJE', EGB_ObrebEwidencyjny: 'EGOE', EGB_DzialkaEwidencyjna: 'EGDE', EGB_PunktGraniczny: 'EGPG', EGB_KonturUzytkuGruntowego: 'EGUG', EGB_KonturKlasyfikacyjny: 'EGKK',
  EGB_Budynek: 'EGBU', OT_BudynekNiewykazanyWEGIB: 'OTBU', GES_UrzadzeniaTechniczneSieciSpecjalnej: 'SUSU', GES_UrzadzenieNiezidentyfikowane: 'SUNU',
}
const GROUP: Record<string, string> = {
  EGB_BlokBudynku: 'EGB', EGB_ObiektTrwaleZwiazanyZBudynkiem: 'EGB', OT_BlokBudynku: 'OTB', OT_ObiektTrwaleZwiazanyZBudynkami: 'OTB', OT_Budowle: 'OTD', OT_Ogrodzenia: 'OTO', OT_Komunikacja: 'OTK',
  OT_SportIRekreacja: 'OTS', OT_ZagospodarowanieTerenu: 'OTZ', OT_Wody: 'OTW', OT_Skarpa: 'OTR', OT_Rzedna: 'OTR', GES_InneUrzadzeniaTowarzyszace: 'SUP', GES_UrzadzeniaTowarzyszczaceLiniowe: 'SUL',
}
/** Ten sam kod, który silnik nadaje obiektom z pliku (`symbol_code` w `pikieta-gml`). */
function codeOf(cls: string, value = ''): string {
  if (FIXED[cls]) return FIXED[cls]
  const last = /^[a-z]$/i.test(value) ? value.toUpperCase() : ''
  const net = Object.entries(NET).find(([k]) => cls.includes(k))?.[1]
  if (cls.startsWith('GES_Przewod')) return net ? `SU${net}P` : ''
  if (cls.startsWith('GES_UrzadzeniaSiec')) return net ? `SU${net}${last || 'U'}` : ''
  return GROUP[cls] && last ? GROUP[cls] + last : ''
}

/** `wiezaCisnien` → `wieza cisnien`. */
export const words = (s: string) => s.replace(/^[A-Z]{2,3}_/, '').replace(/([a-ząćęłńóśźż])([A-Z])/g, '$1 $2').toLowerCase()

const SHAPES: Record<string, Shape[]> = { P: ['Point'], L: ['LineString'], ML: ['LineString'], A: ['Polygon'], MA: ['Polygon'], '*': ['Point', 'LineString', 'Polygon'] }
/** Opisy na mapie mają osobne narzędzie (znaki umowne). */
const SKIP = new Set(['PrezentacjaGraficzna', 'Etykieta'])

export function kindsOf(base: BaseName): Kind[] {
  const s = STANDARD[base]
  return Object.entries(s.classes).flatMap(([cls, c]): Kind[] => {
    if (c.abstract || c.object || SKIP.has(cls) || !fieldsOf(s, cls).some((f) => f[0] === 'idIIP')) return []
    const fields = fieldsOf(s, cls)
    const shapes = SHAPES[fields.find((f) => f[0] === 'geometria')?.[1].split(':')[1] ?? ''] ?? []
    const by = GROUP[cls] || cls.startsWith('GES_Urzadzeni') ? fields.find((f) => /^rodzaj/i.test(f[0]) && f[1].startsWith('l:') && f[2] > 0) : undefined
    if (!by) return [{ key: cls, base, cls, name: words(cls), code: codeOf(cls), shapes }]
    return Object.entries(s.lists[by[1].slice(2)]).map(([value, label]) => ({ key: `${cls}:${value}`, base, cls, field: by[0], value, name: words(label), code: codeOf(cls, value), shapes }))
  })
}

const plain = (s: string) => s.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '')
/** Wyszukiwanie po nazwie, klasie i kodzie; kod podany w całości jest pierwszy. */
export function findKinds(list: Kind[], text: string): Kind[] {
  const q = plain(text).split(/\s+/).filter(Boolean)
  const hit = list.filter((k) => {
    const all = plain(`${k.name} ${words(k.cls)} ${k.code}`)
    return q.every((w) => all.includes(w))
  })
  const exact = (k: Kind) => Number(k.code.toLowerCase() === text.trim().toLowerCase())
  return hit.sort((a, b) => exact(b) - exact(a))
}

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const filled = (i: Item) => !!(i.t?.trim() || i.h?.trim() || (i.c && Object.values(i.c).some((v) => v.trim())))
/** Pola zapisywane przez program, a nie wpisywane w formularzu. */
export const OWN = new Set(['idIIP', 'startObiekt', 'startWersjaObiekt', 'koniecWersjaObiekt', 'koniecObiekt'])
export const typed = (f: Field) => !OWN.has(f[0]) && !f[1].startsWith('g:')

/** Powierzchnie działek i użytków są w hektarach, pozostałe w metrach. */
export const unitOf = (name: string) => (name === 'poleEwidencyjne' || name === 'powierzchnia' ? 'ha' : 'm2')

/** Elementy jednego pola; puste powtórzenia znikają. */
export function fieldXml(s: Standard, f: Field, items: Item[]): string {
  const [kind, of] = f[1].split(':')
  const el = (name: string, body: string, more = '') => `<${s.prefix}:${name}${more}>${body}</${s.prefix}:${name}>`
  return items
    .filter(filled)
    .map((i) => {
      if (kind === 'r') return `<${s.prefix}:${f[0]} xlink:href="${esc(i.h!.trim())}"/>`
      if (kind === 'x') return el(f[0], `<gmd:CI_OnlineResource><gmd:linkage><gmd:URL>${esc(i.t!.trim())}</gmd:URL></gmd:linkage></gmd:CI_OnlineResource>`)
      if (kind === 'o') return el(f[0], el(of, fieldsOf(s, of).map((g) => fieldXml(s, g, [{ t: i.c?.[g[0]] ?? '' }])).join('')))
      return el(f[0], esc(i.t!.trim()), kind === 'm' ? ` uom="${esc(i.u || unitOf(f[0]))}"` : '')
    })
    .join('')
}

/** Element z deklaracjami przestrzeni nazw, w którym silnik dostaje wycinki. */
export const wrap = (s: Standard, body: string) =>
  `<w xmlns:${s.prefix}="${s.namespace}" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:gmd="http://www.isotc211.org/2005/gmd">${body}</w>`

export interface Identity {
  /** `PL.PZGiK.1234.GESUT` */
  space: string
  uuid: string
  /** Chwila utworzenia, czas miejscowy: `2026-01-31T12:00:00`. */
  at: string
}
export const gmlId = (i: Identity) => `${i.space}_${i.uuid}_${i.at.replace(/:/g, '-')}`
export const stamp = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
export const SPACE = /^PL\.[A-Za-z]{1,6}\.\d{1,6}\.[A-Za-z0-9]{1,8}$/

/** Obiekt z pustą geometrią, którą wstawia silnik. */
export function objectXml(s: Standard, cls: string, id: Identity, values: Values): string {
  const own: Values = { idIIP: [{ c: { lokalnyId: id.uuid, przestrzenNazw: id.space, wersjaId: id.at } }], startObiekt: [{ t: id.at }], startWersjaObiekt: [{ t: id.at }] }
  const body = fieldsOf(s, cls).map((f) => (f[0] === 'geometria' ? `<${s.prefix}:geometria/>` : f[1].startsWith('g:') ? '' : fieldXml(s, f, own[f[0]] ?? values[f[0]] ?? [])))
  return wrap(s, `<${s.prefix}:${cls} gml:id="${esc(gmlId(id))}">${body.join('')}</${s.prefix}:${cls}>`)
}

/** Nazwy pól, którym brakuje wymaganej liczby wartości. */
export const lacking = (s: Standard, cls: string, values: Values): string[] =>
  fieldsOf(s, cls)
    .filter((f) => typed(f) && f[2] > (values[f[0]] ?? []).filter(filled).length)
    .map((f) => f[0])

const DIGITS = /^[+-]?\d+$/
/** Czy wpisana wartość pasuje do typu pola; puste pole jest osobną sprawą. */
export function fits(f: Field, text: string): boolean {
  const t = text.trim()
  if (!t) return true
  const kind = f[1].split(':')[0]
  if (kind === 'i') return DIGITS.test(t)
  if (kind === 'd' || kind === 'm') return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)
  if (kind === 'D') return /^\d{4}-\d\d-\d\d$/.test(t) && !Number.isNaN(Date.parse(t))
  return true
}
/** Liczba z przecinkiem dziesiętnym zapisuje się z kropką. */
export const tidy = (f: Field, text: string) => (/^[dm]$/.test(f[1]) ? text.trim().replace(',', '.') : text)

/** Warstwa przyjmuje linię i wielobok, a schemat czasem chce ich zbioru. */
export function multi(s: Standard, cls: string, geojson: string): string {
  const of = fieldsOf(s, cls).find((f) => f[0] === 'geometria')?.[1].split(':')[1]
  const g = JSON.parse(geojson) as { type: string; coordinates: unknown }
  const to = { MA: ['Polygon', 'MultiPolygon'], ML: ['LineString', 'MultiLineString'] }[of ?? '']
  return to && g.type === to[0] ? JSON.stringify({ type: to[1], coordinates: [g.coordinates] }) : geojson
}

/** Wartości nowego obiektu, które da się zgadnąć: rodzaj, pomiar bezpośredni, obiekt istniejący. */
export function starting(k: Kind): Values {
  const out: Values = {}
  for (const f of fieldsOf(STANDARD[k.base], k.cls)) {
    if (!typed(f) || !f[2]) continue
    const list = f[1].startsWith('l:') ? STANDARD[k.base].lists[f[1].slice(2)] : undefined
    if (f[0] === k.field) out[f[0]] = [{ t: k.value }]
    else if (f[0] === 'zrodlo') out.zrodlo = [{ t: 'O' }]
    else if (f[0] === 'status' && list?.i) out.status = [{ t: 'i' }]
    else if (list && Object.keys(list).length === 1) out[f[0]] = [{ t: Object.keys(list)[0] }]
    else if (f[1] === 'b') out[f[0]] = [{ t: 'false' }]
  }
  return out
}

/** Klasa wraz z tymi, które po niej dziedziczą: na nie wolno wskazać. */
export const allowed = (s: Standard, cls: string): string[] => [cls, ...Object.keys(s.classes).filter((c) => s.classes[c].base === cls).flatMap((c) => allowed(s, c))]

export interface Coded {
  id: string
  x: number
  y: number
  h: number | null
  code: string
}
export interface Assigned {
  kind: string
  shape: Shape
}
/** Pierwsze słowo kodu mówi, co to jest, reszta to numer obiektu: `SUWP 2` to drugi przewód. */
export const codeName = (code: string) => code.trim().split(/[\s._-]+/)[0].toUpperCase()
/**
 * Obiekty z punktów pomiaru: punkt z każdego punktu, a linia i wielobok z kolejnych punktów o tym samym pełnym kodzie.
 * `short`: kody, które mają za mało punktów na linię albo wielobok.
 */
export function fromCodes(points: Coded[], codes: Record<string, Assigned>) {
  const made: { kind: string; geojson: string; h: number | null }[] = []
  const short: string[] = []
  const groups = new Map<string, Coded[]>()
  for (const p of points) {
    const a = codes[codeName(p.code)]
    if (!p.code.trim() || !a) continue
    if (a.shape === 'Point') made.push({ kind: a.kind, geojson: JSON.stringify({ type: 'Point', coordinates: [p.y, p.x] }), h: p.h })
    else {
      const key = p.code.trim().toUpperCase().split(/[\s._-]+/).join(' ')
      groups.set(key, [...(groups.get(key) ?? []), p])
    }
  }
  for (const [key, list] of groups) {
    const { kind, shape } = codes[codeName(key)]
    const at = list.map((p) => [p.y, p.x]).filter((p, i, all) => !i || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1])
    const closed = at.length > 1 && at[0][0] === at.at(-1)![0] && at[0][1] === at.at(-1)![1]
    if (at.length - (closed && shape === 'Polygon' ? 1 : 0) < (shape === 'Polygon' ? 3 : 2)) short.push(key)
    else made.push({ kind, geojson: JSON.stringify(shape === 'Polygon' ? { type: 'Polygon', coordinates: [closed ? at : [...at, at[0]]] } : { type: 'LineString', coordinates: at }), h: null })
  }
  return { made, short }
}
