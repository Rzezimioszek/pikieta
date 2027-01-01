// Paczka terenowa `.pikteren`: archiwum ZIP z projektem, warstwami, zdjęciami i mapami offline. Ta sama paczka
// wraca z telefonu bez map, za to z plikiem `wynik.json`: dziennikami zmian i obecnymi punktami.
import type { FileType } from '../files.svelte'
import type { Edit, ProjectLayer, SourceMark } from '../gml.svelte'
import type { FieldRecord } from '../gps.svelte'
import { T } from '../i18n'
import type { Doc } from '../projectfile.svelte'
import type { SavedRaster } from '../raster.svelte'
import { readZip } from './zip'

export const PACK: FileType = { name: T('Paczka terenowa Pikiety'), extensions: ['pikteren'], mime: 'application/zip' }
export const FORMAT = 'pikieta-paczka'
export const VERSION = 1

export interface PackLayer {
  /** Warstwa na komputerze i jej klasa (pusta: cała warstwa, GML). */
  id: string
  name: string
  cls: string
  /** Nazwa tej klasy w pliku paczki. */
  as: string
  file: string
  /** Numer i stały identyfikator obiektu na komputerze, w kolejności obiektów pliku; GML ma własne identyfikatory. */
  keys: [n: number, id: string][]
  /** Stan warstwy w chwili spakowania: czy numery obiektów wciąż się zgadzają. */
  mark: { source?: SourceMark; edits: number; hash: string }
  /** Opis warstwy dla telefonu, bez danych. */
  layer: ProjectLayer
}
export interface Manifest {
  format: string
  version: number
  id: string
  name: string
  created: string
  project: Doc
  layers: PackLayer[]
  maps: { file: string; name: string; raster: SavedRaster }[]
}
export interface Result {
  /** Kolejne odesłanie tej samej paczki ma późniejszą datę. */
  saved: string
  crs: string
  points: Doc['points']
  notes: Doc['notes']
  calcs: Doc['calcs']
  /** Zmiany warstw paczki: numer warstwy → dziennik. */
  edits: Record<number, Edit[]>
  /** Warstwy usunięte w terenie ze swojego projektu: nic z nich nie wraca. */
  missing: number[]
  /** Warstwy założone w terenie. */
  extra: ProjectLayer[]
  /** Zapisy pomiarów GPS; zdjęcia są osobno, w `zapisy/<id>.jpg`. */
  records: Omit<FieldRecord, 'photo'>[]
}

export interface Opened {
  manifest: Manifest
  result: Result | null
  files: Map<string, Blob>
}
export async function openPack(zip: Blob): Promise<Opened> {
  const files = await readZip(zip)
  const json = async <R>(name: string): Promise<R | null> => {
    const b = files.get(name)
    return b ? (JSON.parse(await b.text()) as R) : null
  }
  const manifest = await json<Manifest>('paczka.json')
  if (manifest?.format !== FORMAT || !Array.isArray(manifest.layers)) throw new Error(T('To nie jest paczka terenowa Pikiety.'))
  if (manifest.version > VERSION) throw new Error(T('Paczka pochodzi z nowszej wersji Pikiety. Zaktualizuj program.'))
  for (const l of manifest.layers) if (!files.has(l.file)) throw new Error(T('Plik jest niekompletny: przerwane kopiowanie albo pobieranie.'))
  return { manifest, result: await json<Result>('wynik.json'), files }
}

/** Krótki odcisk dziennika zmian. */
export async function hashOf(edits: Edit[]): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(edits))))
  return [...h.subarray(0, 8)].map((x) => x.toString(16).padStart(2, '0')).join('')
}
