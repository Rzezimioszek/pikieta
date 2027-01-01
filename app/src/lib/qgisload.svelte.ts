// Przeniesienie projektu QGIS do Pikiety: wczytanie warstw, wyglądu, filtrów, kolejności i grup.
import { tick } from 'svelte'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { ensureCrs } from './crs'
import { convert, needsGdal } from './gdal.svelte'
import { engine, type NamedFile } from './gml-engine'
import { addLayer, DATA_EXT, gml, importFiles, persistLayer, setLayerStyles, type GmlLayer } from './gml.svelte'
import { formFromQml } from './forms'
import { T } from './i18n'
import { addService, arrangeLayers, fitTo, nextColor } from './layers.svelte'
import { NetError } from './net.svelte'
import { probe, type Probe } from './ogc'
import { project, ui } from './project.svelte'
import { openProjectText } from './projectfile.svelte'
import { fileName, resolvePath, type QLayer, type QNode, type QProject, type Source } from './qgisproject'
import { addRaster, persistRaster, rasters } from './raster.svelte'
import { isRaster, type WmsService } from './services'
import { draftService } from './servicedraft'
import { stem } from './sides.svelte'
import { importStyleOf } from './styleimport'
import { POINTS, type TreeNode } from './tree.svelte'

type FileSource = Extract<Source, { kind: 'file' }>
const ext = (n: string) => n.split('.').pop()?.toLowerCase() ?? ''

/** Gdzie są dane warstwy: ścieżka na dysku, wskazane pliki albo `null`, gdy ich brakuje. */
export type Found = { path: string } | { files: NamedFile[] } | null

/** Szuka plików warstw: na komputerze pod ścieżką z projektu, a potem wśród wskazanych po nazwie. */
export async function findFiles(layers: QLayer[], projectPath: string | undefined, given: (NamedFile & { path?: string })[]): Promise<Map<string, Found>> {
  const out = new Map<string, Found>()
  const list = layers.filter((l): l is QLayer & { source: FileSource } => l.source.kind === 'file')
  const paths = projectPath ? list.map((l) => resolvePath(l.source.path, projectPath)) : []
  const there = paths.length ? await invoke<boolean[]>('files_exist', { paths }).catch(() => paths.map(() => true)) : []
  list.forEach((l, i) => {
    if (there[i]) return void out.set(l.id, { path: paths[i] })
    const want = fileName(l.source.path).toLowerCase()
    const main = given.find((f) => f.name.toLowerCase() === want)
    if (!main) return void out.set(l.id, null)
    if (main.path) return void out.set(l.id, { path: main.path })
    const sides = given.filter((f) => f !== main && stem(f.name).toLowerCase() === stem(want))
    out.set(l.id, { files: [main, ...sides] })
  })
  return out
}

export interface Report {
  /** Warstwy na mapie i uwagi do nich. */
  done: number
  notes: { layer: string; text: string[] }[]
}

/**
 * Wczytuje wybrane warstwy. `replace`: najpierw czyści bieżący projekt (po zgodzie użytkownika).
 * Zwraca `null`, gdy użytkownik się rozmyślił.
 */
export async function loadQgis(p: QProject, name: string, chosen: Set<string>, found: Map<string, Found>, o: { replace: boolean; progress: (text: string) => void }): Promise<Report | null> {
  const notes: Report['notes'] = []
  const say = (layer: string, ...text: string[]) => text.length && notes.push({ layer, text })
  let crs = o.replace ? p.crs : undefined
  if (crs)
    try {
      await ensureCrs(crs)
    } catch (e) {
      say(T('Układ projektu'), e instanceof Error ? e.message : String(e))
      crs = undefined
    }
  if (o.replace) {
    const empty = { format: 'pikieta-projekt', version: 2, points: [], crs: crs ?? project.crs, map: { basemap: 'none', layers: [], services: [], rasters: [], tree: [] } }
    if (!(await openProjectText({ name: name.replace(/\.qg[sz]$/i, '.pikieta'), text: JSON.stringify(empty) }))) return null
    await tick()
  }

  const refs = new Map<string, string[]>()
  // Od spodu, żeby domyślna kolejność też się zgadzała.
  const list = order(p.tree).reverse().flatMap((id) => p.layers.find((l) => l.id === id && chosen.has(id)) ?? [])
  const probes = new Map<string, Promise<Probe>>()
  // Opisy usług pobierają się równolegle; ta sama usługa raz.
  for (const l of list) if (l.source.kind === 'service' && l.source.service !== 'xyz') ask(probes, l.source).catch(() => {})
  let done = 0
  for (const [i, l] of list.entries()) {
    o.progress(T('{0} z {1}: {2}', i + 1, list.length, l.name))
    const own = [...l.notes]
    try {
      const got = l.source.kind === 'file' ? await file(l, l.source, found.get(l.id) ?? null, own) : l.source.kind === 'service' ? [await service(l, l.source, probes, own)] : []
      refs.set(l.id, got)
      if (got.length) done++
    } catch (e) {
      own.unshift(T('nie wczytano: {0}', e instanceof Error ? e.message : String(e)))
    }
    say(l.name, ...own)
  }

  // Warstwy, których nie dało się zaznaczyć, też są różnicą względem QGIS.
  for (const l of p.layers) {
    if (chosen.has(l.id)) continue
    if (l.source.kind === 'none') say(l.name, l.source.why)
    else if (l.source.kind === 'file' && !found.get(l.id)) say(l.name, T('brak pliku {0}', fileName(l.source.path)))
  }

  arrangeLayers()
  const nodes = build(p.tree, refs)
  const mine = new Set([...refs.values()].flat())
  const drop = (list: TreeNode[]): TreeNode[] => list.flatMap((n) => (mine.has(n.ref) ? [] : n.items ? [{ ...n, items: drop(n.items) }] : [n]))
  const rest = drop(ui.tree)
  const at = rest.findIndex((n) => n.ref === POINTS) + 1
  ui.tree = [...rest.slice(0, at), ...nodes, ...rest.slice(at)]
  arrangeLayers()
  if (p.extent && p.crs) fitTo(p.extent, p.crs)
  if (p.notes.length) say(T('Projekt'), ...p.notes)
  return { done, notes }
}

const order = (nodes: QNode[]): string[] => nodes.flatMap((n) => ('layer' in n ? [n.layer] : order(n.items)))
function build(nodes: QNode[], refs: Map<string, string[]>): TreeNode[] {
  return nodes.flatMap((n): TreeNode[] => {
    if ('layer' in n) return (refs.get(n.layer) ?? []).map((ref) => ({ ref }))
    const items = build(n.items, refs)
    return items.length ? [{ ref: `t:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: n.group, visible: n.visible, open: n.open, items }] : []
  })
}

/** Warstwa z pliku; zwraca odnośniki do drzewa. */
async function file(l: QLayer, s: FileSource, found: Found, notes: string[]): Promise<string[]> {
  if (!found) throw new Error(T('brak pliku {0}', fileName(s.path)))
  if (s.raster) {
    const path = 'path' in found ? (needsGdal(found.path) ? (await convert(found.path))?.path : found.path) : undefined
    const r = await addRaster(l.name, path ? { path } : 'files' in found ? { blob: found.files[0].file } : { path: '' }, { quiet: true, crs: l.crs })
    if (!r) throw new Error(T('plik {0} się nie otworzył', fileName(s.path)))
    r.visible = l.visible
    r.opacity = l.opacity
    persistRaster()
    const type = l.xml.querySelector('pipe > rasterrenderer')?.getAttribute('type')
    if (type && !/multibandcolor/.test(type)) notes.push(T('barwy rastra ustaw w jego właściwościach'))
    return [`r:${r.id}`]
  }
  const e = ext(s.path)
  const fresh: GmlLayer[] = []
  if (DATA_EXT.includes(e) || e === 'gml' || e === 'xml') {
    const one = await addLayer(l.name, found, e === 'gpkg' ? s.table : undefined, false, undefined, false)
    if (one) fresh.push(one)
  } else {
    const before = new Set(gml.layers)
    await importFiles([{ name: fileName(s.path), src: found }], false)
    fresh.push(...gml.layers.filter((x) => !before.has(x)))
    for (const x of fresh) x.zoomOnLoad = false
    if (fresh.length === 1) fresh[0].name = l.name
  }
  if (!fresh.length) throw new Error(T('plik {0} się nie otworzył', fileName(s.path)))
  for (const x of fresh) {
    x.visible = l.visible
    await dress(x, l, s, notes)
    persistLayer(x)
  }
  return fresh.map((x) => `g:${x.id}`)
}

/** Wygląd, filtr, krycie i zasady pól. */
async function dress(x: GmlLayer, l: QLayer, s: FileSource, notes: string[]) {
  const names = x.classes.map(([c]) => c)
  // Plik z wieloma klasami (GML): warstwa QGIS pokazuje jedną z nich.
  const one = names.length > 1 && s.table ? names.find((c) => c === s.table || c.split(':').pop() === s.table) : undefined
  const mine = one ? [one] : names
  if (one) x.hidden = names.filter((c) => c !== one)
  const opacity = Number(l.xml.querySelector(':scope > layerOpacity')?.textContent ?? 1)
  if (opacity < 1) x.opacity = opacity
  try {
    const r = importStyleOf(l.xml)
    if (s.filter) r.style.filter = s.filter
    notes.push(...r.notes)
    await setLayerStyles(x, { ...x.styles, ...Object.fromEntries(mine.map((c) => [c, structuredClone(r.style)])) })
    if (x.lookError) notes.push(T('filtr albo wyrażenie stylu: {0}', x.lookError))
  } catch (e) {
    notes.push(e instanceof Error ? e.message : String(e))
    if (s.filter) notes.push(T('filtr „{0}”', s.filter))
  }
  const rules = formFromQml(new XMLSerializer().serializeToString(l.xml))
  if (Object.keys(rules).length) x.forms = { ...x.forms, ...Object.fromEntries(mine.map((c) => [c, rules])) }
}

type ServiceSource = Extract<Source, { kind: 'service' }>
function ask(probes: Map<string, Promise<Probe>>, s: ServiceSource) {
  const url = s.style ?? s.url
  const key = `${s.service} ${url}`
  let p = probes.get(key)
  if (!p) probes.set(key, (p = probe(s.service, url, s.version)))
  return p
}

async function service(l: QLayer, s: ServiceSource, probes: Map<string, Promise<Probe>>, notes: string[]): Promise<string> {
  const color = vectorColor(l.xml) ?? nextColor()
  let d: WmsService | undefined
  if (s.service !== 'xyz')
    try {
      const p = await ask(probes, s)
      const bare = (n: string) => n.split(':').pop()
      const offers = s.names.flatMap((n) => p.offers.find((x) => x.name === n) ?? p.offers.find((x) => bare(x.name) === bare(n)) ?? [])
      if (offers.length < s.names.length) notes.push(T('usługa nie ma już warstw: {0}', s.names.filter((n) => !offers.some((x) => bare(x.name) === bare(n))).join(', ')))
      if (offers.length || !s.names.length) d = draftService(p, offers, { name: l.name, color })
    } catch (e) {
      notes.push(T('usługa nie odpowiedziała przy otwieraniu: {0}', e instanceof NetError || e instanceof Error ? e.message : String(e)))
    }
  const host = new URL(s.url.replace(/\{[^}]+\}/g, '0')).hostname
  d ??= {
    id: '',
    kind: s.service,
    group: T('Dodane usługi'),
    label: l.name,
    url: s.url,
    layers: s.names.join(','),
    format: s.format === 'image/jpeg' ? 'image/jpeg' : 'image/png',
    crs: s.service === 'xyz' || s.service === 'mvt' ? ['EPSG:3857'] : s.crs ? [s.crs] : undefined,
    maxZoom: s.maxZoom,
    cors: false,
    attribution: host,
    color: isRaster(s.service) ? undefined : color,
  }
  if (s.maxZoom) d.maxZoom = s.maxZoom
  if (s.format === 'image/png' || s.format === 'image/jpeg') d.format = s.format
  const { id: _, user: __, ...rest } = d
  const added = addService(rest, 'overlay')
  const entry = ui.layers.find((x) => x.id === added.id)!
  entry.visible = l.visible
  entry.opacity = l.opacity
  const styles = Object.fromEntries(s.names.map((n, i) => [n, s.styles[i] ?? '']).filter(([, v]) => v))
  if (s.service === 'wms' && Object.keys(styles).length) entry.parts = { styles }
  if (s.filter) notes.push(T('filtr „{0}”', s.filter))
  if (s.login) notes.push(T('logowanie: podaj użytkownika i hasło w ustawieniach warstwy'))
  if (!isRaster(s.service) && s.service !== 'mvt') notes.push(T('wygląd obiektów z usługi uproszczono do jednego koloru'))
  return `s:${added.id}`
}
/** Barwa warstwy wektorowej z usługi: linia albo wypełnienie pierwszego symbolu. */
function vectorColor(xml: Element): string | undefined {
  try {
    const { style } = importStyleOf(xml)
    const s = style.kind === 'one' ? style.base : (style.classes[0]?.symbol ?? style.base)
    return s.fill ?? s.stroke ?? undefined
  } catch {
    return undefined
  }
}

/** Dodatkowe pliki wskazane przez użytkownika; na komputerze ze ścieżkami. */
export async function pickData(folder: boolean): Promise<(NamedFile & { path?: string })[]> {
  if (isTauri() && engine.native) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const r = await open({ multiple: true })
    return (Array.isArray(r) ? r : r ? [r] : []).map((path) => ({ name: fileName(path), path, file: new Blob() }))
  }
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    if (folder) input.webkitdirectory = true
    input.onchange = () => resolve([...(input.files ?? [])].map((file) => ({ name: file.name, file })))
    input.oncancel = () => resolve([])
    input.click()
  })
}
export const usesPaths = () => isTauri() && engine.native
export const loadedAny = () => gml.layers.length + ui.layers.length + rasters.layers.length + project.points.length + project.calcs.length > 0
