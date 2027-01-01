// Paczka terenowa: spakowanie na komputerze, otwarcie na telefonie i odesłanie zmian.
import { isTauri } from '@tauri-apps/api/core'
import { epsgOf } from '../crs'
import { basename, projectFile, saveBytes } from '../files.svelte'
import { engine } from '../gml-engine'
import { copySize, findLayer, gml, layersForProject, storedCopy, type GmlLayer, type ProjectLayer } from '../gml.svelte'
import { gps, loadRecords } from '../gps.svelte'
import { T } from '../i18n'
import { keepMap, storedBlob } from '../offline'
import { isPhoto, putPhoto, readPhoto } from '../photostore'
import { notify, project } from '../project.svelte'
import { openDoc, projectDoc } from '../projectfile.svelte'
import { rasters, type RasterLayer } from '../raster.svelte'
import { zipStore } from '../rastertiles.svelte'
import type { Pt } from '../core'
import { meets, windows } from '../webmap/collect.svelte'
import { workspace } from '../workspace.svelte'
import { FORMAT, hashOf, openPack, PACK, VERSION, type Manifest, type Opened, type PackLayer, type Result } from './format'
import { drop, get, put } from './store'

const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer())
const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v))
const plain = (name: string) => name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '_')

// --- Komputer: spakowanie ---

export const packable = () => gml.layers.filter((l) => l.status === 'ready' && !l.released)
/** Mapy, które pojadą w paczce: GeoTIFF z dysku albo z pamięci programu. */
export const maps = () => rasters.layers.filter((l) => l.info.kind === 'raster' && !('url' in l.source) && /\.tiff?$/i.test(nameOf(l)))
const nameOf = (l: RasterLayer) => ('path' in l.source ? basename(l.source.path) : 'files' in l.source ? l.source.files[0].name : l.name)

async function mapBlob(l: RasterLayer): Promise<Blob | null> {
  if ('blob' in l.source) return l.source.blob
  if ('files' in l.source) return l.source.files[0].file
  if (l.stored) return storedBlob(l.stored)
  if (!('path' in l.source) || !isTauri()) return null
  const { invoke } = await import('@tauri-apps/api/core')
  return new Blob([await invoke<ArrayBuffer>('raster_read', { path: l.source.path })])
}

export interface Choice {
  layers: string[]
  maps: string[]
  photos: boolean
  /** Tylko obiekty z widoku na ekranie; GML zawsze jedzie w całości. */
  view: boolean
}

/** Numery obiektów, które widać na ekranie. */
async function inView(l: GmlLayer): Promise<number[]> {
  const box = workspace.map!.viewExtent().extent
  if (l.index?.windowed) return [...new Set((await windows(l, box, new AbortController().signal)).flatMap((d) => [...(d.nums ?? [])]))].sort((a, b) => a - b)
  const d = l.decoded
  if (!d) return []
  const gone = new Set(l.index?.deleted)
  return Array.from({ length: d.count }, (_, i) => i).filter((i) => !gone.has(i) && meets(d, i, box))
}

/** Nazwa pliku warstwy: od niej zależy nazwa klasy, więc jest ta sama przy pakowaniu i otwieraniu. */
const fileName = (name: string) => plain(name) || 'dane'

const only = <V>(v: Record<string, V> | undefined, from: string, to: string) => (v?.[from] ? { [to]: v[from] } : undefined)

/** Warstwa jako pliki paczki; tabela z wieloma klasami dzieli się na osobne warstwy. */
async function packLayer(l: GmlLayer, view: boolean, files: [string, Uint8Array][], number: () => number): Promise<PackLayer[]> {
  const mark = { source: l.source && $state.snapshot(l.source), edits: l.edits.length, hash: await hashOf($state.snapshot(l.edits) as GmlLayer['edits']) }
  const look: ProjectLayer = $state.snapshot({ id: l.id, name: l.name, visible: l.visible, opacity: l.opacity, styles: l.styles, forms: l.forms, hidden: l.hidden, links: l.links.length ? l.links : undefined }) as ProjectLayer
  if (l.isGml) {
    const file = `warstwy/${number()}.gml`
    files.push([file, (await engine.exportAs(l.doc, 'gml', 0, [], l.name)).bytes])
    return [{ id: l.id, name: l.name, cls: '', as: '', file, keys: [], mark, layer: look }]
  }
  const out: PackLayer[] = []
  const wanted = view ? new Set(await inView(l)) : null
  const epsg = l.epsg ?? epsgOf(project.crs)
  for (const cls of l.classes.map(([c]) => c)) {
    const numbers = (await engine.numbers(l.doc, cls)).filter((n) => !wanted || wanted.has(n))
    const many = l.classes.length > 1
    if (!numbers.length) {
      // Pusta warstwa utworzona w programie jedzie jako opis pól; pusta klasa z pliku nie ma czego wieźć.
      const copy = l.origin.made && !many ? await storedCopy(l.id) : null
      if (!Array.isArray(copy)) continue
      const file = `warstwy/${number()}.pikw`
      files.push([file, await bytesOf(copy[0].file)])
      // Pola dodane później są w dzienniku, nie w opisie.
      out.push({ id: l.id, name: l.name, cls, as: cls, file, keys: [], mark, layer: { ...look, made: { ...l.origin.made!, path: undefined }, edits: ($state.snapshot(l.edits) as GmlLayer['edits']).filter((e) => !Array.isArray(e) && 'field' in e) } })
      continue
    }
    const bytes = await engine.features(l.doc, cls, epsg, [...numbers])
    const keys: [number, string][] = []
    for (let k = 0; k < numbers.length; k += 5000) for (const [n, , id] of await engine.cells(l.doc, [...numbers.slice(k, k + 5000)])) keys.push([n, id])
    const at = new Map(keys.map(([n, id]) => [n, id]))
    // Nazwę klasy w nowym pliku zna dopiero silnik, a style i zasady pól są zapisane właśnie pod nią.
    const o = await engine.open({ files: [{ name: `${fileName(many ? cls : l.name)}.fgb`, file: new Blob([bytes as BlobPart]) }] }, { epsg })
    const [got, as] = [o.index.count ?? 0, o.index.classes[0]]
    engine.close(o.id)
    if (got !== numbers.length) throw new Error(T('{0}: nie udało się spakować wszystkich obiektów ({1} z {2}).', l.name, got, numbers.length))
    const file = `warstwy/${number()}.fgb`
    files.push([file, bytes])
    out.push({
      id: l.id,
      name: many ? `${l.name}: ${cls}` : l.name,
      cls,
      as,
      file,
      keys: [...numbers].map((n) => [n, at.get(n) ?? '']),
      mark,
      layer: { ...look, id: many ? `${l.id}/${cls}` : l.id, name: many ? `${plain(l.name)}: ${cls}` : plain(l.name), styles: only(look.styles, cls, as), forms: only(look.forms, cls, as), hidden: [], epsg, links: many ? undefined : look.links },
    })
  }
  return out
}

/** Nazwy zdjęć, do których odwołują się obiekty warstwy. */
async function photosOf(l: GmlLayer, numbers: number[]): Promise<string[]> {
  const out: string[] = []
  for (let k = 0; k < numbers.length; k += 5000) for (const [, , , , values] of await engine.cells(l.doc, numbers.slice(k, k + 5000))) out.push(...values.filter((v) => v && isPhoto(v)))
  return out
}

export async function makePack(c: Choice, progress: (text: string) => void): Promise<{ name: string; size: number } | null> {
  const files: [string, Uint8Array][] = []
  let n = 0
  const layers: PackLayer[] = []
  const photos = new Set<string>()
  for (const id of c.layers) {
    const l = findLayer(id)
    if (!l) continue
    progress(T('Pakuję: {0}', l.name))
    const made = await packLayer(l, c.view, files, () => n++)
    layers.push(...made)
    if (c.photos) for (const p of made) for (const name of await photosOf(l, p.keys.map(([k]) => k))) photos.add(name)
  }
  for (const name of photos) {
    const b = await readPhoto(name)
    if (b) files.push([`zdjecia/${name}`, await bytesOf(b)])
  }
  const doc = JSON.parse(JSON.stringify(projectDoc())) as Manifest['project']
  const packed: Manifest['maps'] = []
  for (const id of c.maps) {
    const l = rasters.layers.find((r) => r.id === id)
    if (!l) continue
    progress(T('Pakuję: {0}', l.name))
    const b = await mapBlob(l)
    if (!b) throw new Error(T('Nie udało się odczytać mapy {0}.', l.name))
    const file = `mapy/${n++}.tif`
    files.push([file, await bytesOf(b)])
    packed.push({ file, name: l.name, raster: { id: l.id, name: l.name, crs: l.crs, visible: l.visible, opacity: l.opacity, ...($state.snapshot({ style: l.style, clear: l.clear, masks: l.masks, plain: l.plain }) as object) } })
  }
  // Rastry, które nie jadą, telefon próbowałby otworzyć z dysku komputera.
  if (doc.map) doc.map.rasters = (doc.map.rasters ?? []).filter((r) => r.url)
  const id = `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const name = plain(projectFile.name) || T('projekt')
  const manifest: Manifest = { format: FORMAT, version: VERSION, id, name, created: new Date().toISOString(), project: doc, layers, maps: packed }
  progress(T('Zapisuję plik…'))
  const zip = zipStore([['paczka.json', json(manifest)], ...files])
  const saved = await saveBytes(`${name}_teren.pikteren`, zip, PACK)
  return saved ? { name: basename(saved), size: zip.length } : null
}

// --- Telefon: otwarcie i odesłanie ---

/** Paczka otwarta na tym urządzeniu. Klucz kasuje otwarcie innego projektu (`openDoc`). */
const ACTIVE = 'pikieta.paczka'
interface Active {
  id: string
  name: string
  zip: Blob
  /** Warstwa na telefonie → numer warstwy paczki. */
  layers: Record<string, number>
}
export async function activePack(): Promise<Active | null> {
  const id = localStorage.getItem(ACTIVE)
  if (!id) return null
  const a = await get<Active>('otwarta').catch(() => undefined)
  return a?.id === id ? a : null
}

/** Otwiera paczkę z komputera jako projekt. */
export async function openField({ manifest, files }: Opened): Promise<Pt[] | null> {
  const busy = project.points.length + project.calcs.length + project.report.length + gml.layers.length + rasters.layers.length > 0
  const mine = await activePack()
  if (mine?.id === manifest.id) {
    if (!confirm(T('Ta paczka jest już otwarta. Otworzyć ją od nowa? Zmiany zrobione w terenie, których nie odesłano, przepadną.'))) return null
  } else if (busy && !confirm(T('Otworzyć {0}? Bieżący projekt zostanie zastąpiony.', manifest.name))) return null
  for (const [name, b] of files) if (name.startsWith('zdjecia/')) await putPhoto(name.slice(8), new Blob([await b.arrayBuffer()], { type: 'image/jpeg' }))
  const stored: NonNullable<NonNullable<Manifest['project']['map']>['rasters']> = []
  for (const m of manifest.maps) {
    const key = `${manifest.id}-${m.file.replace(/\W+/g, '-')}`
    await keepMap(key, `${m.name}.tif`.replace(/(\.tiff?)\.tif$/i, '$1'), new Blob([await files.get(m.file)!.arrayBuffer()], { type: 'image/tiff' }))
    stored.push({ ...m.raster, stored: key })
  }
  const list: ProjectLayer[] = []
  for (const [i, l] of manifest.layers.entries()) {
    const b = files.get(l.file)!
    const rec: ProjectLayer = { ...l.layer, id: `paczka-${i}` }
    if (l.cls === '') list.push({ ...rec, text: await b.text() })
    else list.push({ ...rec, files: [{ name: `${fileName(l.layer.id?.includes('/') ? l.cls : l.name)}.${l.file.split('.').pop()}`, data: new Blob([await b.arrayBuffer()]) }] })
  }
  // Powiązania między warstwami i drzewo używają identyfikatorów z komputera.
  const own = new Map(manifest.layers.map((l, i) => [l.layer.id ?? l.id, `paczka-${i}`]))
  const classes = new Map(manifest.layers.filter((l) => l.cls).map((l) => [`${l.layer.id ?? l.id} ${l.cls}`, l.as]))
  const renamed = (layer: string, cls: string) => classes.get(`${layer} ${cls}`) ?? cls
  for (const [i, r] of list.entries())
    if (r.links) r.links = r.links.flatMap((k) => (own.has(k.layer) ? [{ ...k, cls: renamed(manifest.layers[i].id, k.cls), layer: own.get(k.layer)!, toCls: renamed(k.layer, k.toCls) }] : []))
  const doc = JSON.parse(JSON.stringify(manifest.project), (_, v) => (typeof v === 'string' && v.startsWith('g:') && own.has(v.slice(2)) ? `g:${own.get(v.slice(2))}` : v)) as Manifest['project']
  if (doc.map) doc.map.rasters = [...(doc.map.rasters ?? []), ...stored]
  const before = new Set(gml.layers.map((l) => l.id))
  const pts = await openDoc({ ...doc, gml: list }, { name: `${manifest.name}.pikieta` }, true)
  if (!pts) return null
  const fresh = gml.layers.filter((l) => !before.has(l.id))
  const layers = Object.fromEntries(fresh.map((l, i) => [l.id, i]))
  // Oryginał zostaje do porównania; map w nim nie trzeba, bo nie wracają.
  const keep = new Map([...files].filter(([n]) => !n.startsWith('mapy/') && !n.startsWith('zdjecia/')))
  const zip = new Blob([zipStore(await Promise.all([...keep].map(async ([n, b]): Promise<[string, Uint8Array]> => [n, await bytesOf(b)]))) as BlobPart])
  await put('otwarta', { id: manifest.id, name: manifest.name, zip, layers } satisfies Active)
  localStorage.setItem(ACTIVE, manifest.id)
  return pts
}

const PHOTOS = /[^"\\/]+_[0-9a-f]{8}\.jpg/g
/** Co wróci na komputer. */
export async function collectResult(a: Active): Promise<{ result: Result; changes: number }> {
  const edits: Result['edits'] = {}
  const extra: GmlLayer[] = []
  // Dziennik warstwy, która się jeszcze wczytuje, nie jest pełny.
  while (gml.layers.some((l) => l.status === 'loading' && !l.released)) await new Promise((ok) => setTimeout(ok, 200))
  const pack = await openPack(a.zip)
  const seen = new Set<number>()
  for (const l of gml.layers) {
    const i = a.layers[l.id]
    const base = i === undefined ? undefined : pack.files.get(pack.manifest.layers[i].file)
    const copy = base ? await storedCopy(l.id) : undefined
    // Warstwa z podmienionym plikiem nie ma już wspólnego początku z paczką: wraca jako osobna.
    if (base && (!copy || copySize(copy) === base.size)) {
      seen.add(i)
      const given = pack.manifest.layers[i].layer.edits?.length ?? 0
      edits[i] = $state.snapshot(l.edits).slice(given) as GmlLayer['edits']
    } else extra.push(l)
  }
  await loadRecords()
  const from = Date.parse(pack.manifest.created)
  const records = $state.snapshot(gps.records).filter((r) => r.time >= from).map(({ photo: _, ...r }) => r)
  const doc = projectDoc()
  const result: Result = JSON.parse(JSON.stringify({ saved: new Date().toISOString(), crs: project.crs, points: doc.points, notes: doc.notes, calcs: doc.calcs, edits, missing: pack.manifest.layers.flatMap((_, i) => (seen.has(i) ? [] : [i])), extra: extra.length ? await layersForProject(extra) : [], records }))
  return { result, changes: Object.values(edits).reduce((s, e) => s + e.length, 0) }
}
export async function sendBack(a: Active): Promise<string | null> {
  const { result } = await collectResult(a)
  const pack = await openPack(a.zip)
  const out: [string, Uint8Array][] = [['wynik.json', json(result)]]
  for (const [n, b] of pack.files) if (n !== 'wynik.json') out.push([n, await bytesOf(b)])
  for (const name of new Set(JSON.stringify([result.edits, result.extra.map((l) => l.edits)]).match(PHOTOS) ?? [])) {
    const b = await readPhoto(name)
    if (b) out.push([`zdjecia/${name}`, await bytesOf(b)])
  }
  for (const r of gps.records) if (r.photo && result.records.some((x) => x.id === r.id)) out.push([`zapisy/${r.id}.jpg`, await bytesOf(r.photo)])
  const saved = await saveBytes(`${plain(a.name)}_z_terenu.pikteren`, zipStore(out), PACK)
  return saved && basename(saved)
}
/** Koniec pracy z paczką: projekt zostaje na telefonie jako zwykły. */
export async function leavePack() {
  localStorage.removeItem(ACTIVE)
  await drop('otwarta')
}

/** Otwiera wskazany plik: z komputera jako projekt, z telefonu jako listę zmian. */
export async function openPackFile(zip: Blob): Promise<Pt[] | null> {
  try {
    const p = await openPack(zip)
    if (!p.result) return await openField(p)
    const { packs } = await import('./open.svelte')
    packs.review = p
  } catch (e) {
    notify(T('Nie udało się otworzyć paczki: {0}', e instanceof Error ? e.message : String(e)), 'error')
  }
  return null
}
