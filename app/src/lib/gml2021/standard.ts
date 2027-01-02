// Opis standardu baz danych z 2021 r. Plik `standard.json` powstaje ze schematów GUGiK (`scripts/gml2021.py`).
import raw from './standard.json' with { type: 'json' }

export type BaseName = 'BDOT500' | 'GESUT' | 'EGiB'
/** Nazwa, typ (zapis opisany w skrypcie), najmniej, najwięcej (0: bez ograniczeń), opis. */
export type Field = [name: string, type: string, least: number, most: number, about: string]
export interface StandardClass {
  base?: string
  abstract?: boolean
  object?: boolean
  top?: boolean
  doc?: string
  fields: Field[]
}
export interface Standard {
  namespace: string
  prefix: string
  version: string
  date: string
  law: string
  classes: Record<string, StandardClass>
  lists: Record<string, Record<string, string>>
}
export const STANDARD = raw as unknown as Record<BaseName, Standard>

/** Pola klasy w kolejności z pliku: najpierw odziedziczone. */
export function fieldsOf(base: Standard, cls: string): Field[] {
  const c = base.classes[cls]
  return c ? [...(c.base ? fieldsOf(base, c.base) : []), ...c.fields] : []
}
/** Pole o ścieżce z kropkami, np. `idIIP.lokalnyId`. */
export function fieldAt(base: Standard, cls: string, path: string): Field | undefined {
  let at = cls
  let f: Field | undefined
  for (const name of path.split('.')) {
    f = fieldsOf(base, at).find((x) => x[0] === name)
    at = f?.[1].split(':')[1] ?? ''
  }
  return f
}
/** Baza, z której jest klasa; wspólne nazwy (`PrezentacjaGraficzna`) daje pierwsza z podanych. */
export const baseOf = (cls: string, among = Object.keys(STANDARD) as BaseName[]): BaseName | undefined => among.find((n) => cls in STANDARD[n].classes)
