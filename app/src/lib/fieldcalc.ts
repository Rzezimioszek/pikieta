// Obliczenia terenowe z modułu układów (wczytywanego przy pierwszym użyciu): dane i wyniki jak w `pikieta_calc::field_json`.
import { geoNow } from './crs'
import { coreText } from './i18n'
import type { MeasuredRow } from './calcs'

const call = <R>(name: string, data: object): R => {
  try {
    return JSON.parse(geoNow()!.field_calc(name, JSON.stringify(data))) as R
  } catch (e) {
    throw new Error(coreText(e instanceof Error ? e.message : String(e)))
  }
}
const num = (s: string) => {
  const t = s.trim().replace(',', '.')
  const v = Number(t)
  return t !== '' && Number.isFinite(v) ? v : null
}

export interface Averaged {
  id: string
  n: number
  x: number
  y: number
  h: number | null
  mx: number | null
  my: number | null
  mh: number | null
  dl: number[]
  dh: (number | null)[]
  /** Numery pomiarów (z listy wejściowej) poza tolerancją i wszystkich. */
  poza: number[]
  pomiary: number[]
  kody: string[]
}
export interface Compared {
  pary: { a: string; b: string; ia: number; ib: number; dx: number; dy: number; dl: number; dh: number | null; kod_a: string; kod_b: string }[]
  tylko_a: string[]
  tylko_b: string[]
  ocena: { n: number; dx: number | null; dy: number | null; dh: number | null; ml: number | null; mh: number | null; mp: number | null; najwieksza: { para: number; dl: number } | null }
}
interface Measured {
  id: string
  x: number
  y: number
  h: number | null
  kod: string
}

/** Wiersze z kompletem liczb; `at` to ich numery w tabeli. */
export function measured(rows: MeasuredRow[]): { points: Measured[]; at: number[]; bad: Set<number> } {
  const out: { points: Measured[]; at: number[]; bad: Set<number> } = { points: [], at: [], bad: new Set() }
  rows.forEach((r, i) => {
    if (!`${r.id}${r.x}${r.y}${r.h}`.trim()) return
    const [x, y, h] = [num(r.x), num(r.y), num(r.h)]
    if (!r.id.trim() || x === null || y === null || (r.h.trim() && h === null)) return void out.bad.add(i)
    out.points.push({ id: r.id.trim(), x, y, h, kod: r.code.trim() })
    out.at.push(i)
  })
  return out
}
export const average = (punkty: Measured[], tol: number | null, tolH: number | null) => call<{ punkty: Averaged[] }>('srednie', { punkty, tolerancja: tol, tolerancja_h: tolH }).punkty
export const compareSets = (a: Measured[], b: Measured[], radius: number | null) => call<Compared>('porownanie', { a, b, ...(radius === null ? {} : { wedlug: 'polozenie', promien: radius }) })

type P3 = { x: number; y: number; h: number | null }
export const rodPoint = (a: P3, b: P3, dist: number, ab: number | null) => call<P3 & { ab: number; odchylka: number | null }>('punkt_ukryty', { sposob: 'tyczka', a, b, do_punktu: dist, ab })
export const offsetPoint = (stanowisko: P3, cel: P3, dalej: number, w_prawo: number, wyzej: number) => call<P3>('punkt_ukryty', { sposob: 'mimosrod', stanowisko, cel, dalej, w_prawo, wyzej })

export interface Reading {
  st?: string
  seria?: string
  cel?: string
  hi?: number | null
  hc?: number | null
  hz?: number | null
  v?: number | null
  s?: number | null
  kod?: string
}
export interface Aim {
  cel: string
  n: number
  polozenia: 'I' | 'II' | 'I+II'
  hz: number | null
  z: number | null
  s: number | null
  d: number | null
  dh: number | null
  hc: number | null
  c2: number | null
  i: number | null
  dhz: number | null
  ds: number | null
  kod: string
}
export interface StationResult {
  st: string
  hi: number | null
  serie: number
  cele: Aim[]
  m_kier: number | null
  bez_orientacji: number
}
export const reduceBook = (odczyty: Reading[]) => call<{ stanowiska: StationResult[] }>('dziennik', { odczyty }).stanowiska
export interface BookFile {
  format: string
  odczyty: Reading[]
  punkty: { id: string; x: number; y: number; h: number | null; kod: string }[]
  pominiete: number
}
export function readBook(text: string): BookFile {
  try {
    return JSON.parse(geoNow()!.read_fieldbook(text)) as BookFile
  } catch (e) {
    throw new Error(coreText(e instanceof Error ? e.message : String(e)))
  }
}
