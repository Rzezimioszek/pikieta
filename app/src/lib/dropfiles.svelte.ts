// Pliki upuszczone na okno programu: warstwy, rastry, modele i skany jak z „Dodaj plik”, projekt się otwiera,
// a wykaz współrzędnych trafia do okna podglądu punktów.
import { isTauri } from '@tauri-apps/api/core'
import { route } from './addfile'
import { basename, openPointFile } from './files.svelte'
import { engine } from './gml-engine'
import type { Picked } from './gml.svelte'
import { T } from './i18n'
import { isQgis, openQgis } from './qgisdraft.svelte'
import { notify } from './project.svelte'
import { openProjectText } from './projectfile.svelte'
import { zoomTo } from './workspace.svelte'

/** Nad oknem wisi przeciągany plik. */
export const drop = $state({ over: false })

const ext = (name: string) => name.split('.').pop()?.toLowerCase() ?? ''
/** Wykazy współrzędnych; CSV jest też formatem warstw, więc rozstrzyga kolumna z geometrią. */
const POINTS = ['txt', 'xlsx', 'ods', 'csv']

interface Dropped {
  picked: Picked
  bytes: () => Promise<Uint8Array>
}

async function take(files: Dropped[]) {
  const qgis = files.find((f) => isQgis(f.picked.name))
  if (qgis) {
    const src = qgis.picked.src
    openQgis({
      name: qgis.picked.name,
      data: await qgis.bytes(),
      path: 'path' in src ? src.path : undefined,
      files: files.filter((f) => f !== qgis).map((f) => ({ name: f.picked.name, file: 'files' in f.picked.src ? f.picked.src.files[0].file : new Blob(), ...('path' in f.picked.src ? { path: f.picked.src.path } : {}) })),
    })
    return
  }
  const pack = files.find((f) => ext(f.picked.name) === 'pikteren')
  if (pack) {
    const pts = await (await import('./fieldpack/pack.svelte')).openPackFile(new Blob([(await pack.bytes()) as BlobPart]))
    if (pts?.length) zoomTo(pts)
    return
  }
  const projects = files.filter((f) => ext(f.picked.name) === 'pikieta')
  if (projects.length) {
    if (files.length > 1) return notify(T('Projekt upuść osobno, bez innych plików.'), 'error')
    const pts = await openProjectText({ name: projects[0].picked.name, text: new TextDecoder().decode(await projects[0].bytes()) })
    if (pts?.length) zoomTo(pts)
    return
  }
  const rest: Picked[] = []
  for (const f of files) {
    const { name } = f.picked
    if (POINTS.includes(ext(name))) {
      const data = await f.bytes()
      const isLayer = ext(name) === 'csv' && /wkt|geom|(POINT|LINESTRING|POLYGON)\s*Z?\s*\(/i.test(new TextDecoder().decode(data.subarray(0, 4000)))
      if (!isLayer) {
        await openPointFile(name, data)
        continue
      }
    }
    rest.push(f.picked)
  }
  if (rest.length) await route(rest)
}

const run = (files: Dropped[]) => void take(files).catch((e) => notify(T('Nie udało się wczytać pliku: {0}', e instanceof Error ? e.message : String(e)), 'error'))

/** Nasłuch całego okna; zwraca funkcję, która go kończy. */
export function watchDrops(): () => void {
  if (isTauri() && engine.native) {
    // Okno programu na komputer dostaje ścieżki, więc warstwa pamięta plik i wróci po ponownym uruchomieniu.
    const off = import('@tauri-apps/api/webview').then((m) =>
      m.getCurrentWebview().onDragDropEvent(({ payload: p }) => {
        if (p.type === 'enter') drop.over = p.paths.length > 0
        else if (p.type === 'leave') drop.over = false
        else if (p.type === 'drop') {
          drop.over = false
          run(
            p.paths.map((path) => ({
              picked: { name: basename(path), src: { path } },
              bytes: async () => (await import('@tauri-apps/plugin-fs')).readFile(path),
            })),
          )
        }
      }),
    )
    return () => void off.then((f) => f())
  }
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
  const over = (e: DragEvent) => {
    if (!hasFiles(e)) return
    // Bez tego przeglądarka otworzyłaby plik zamiast strony.
    e.preventDefault()
    drop.over = true
  }
  const leave = (e: DragEvent) => {
    if (!e.relatedTarget) drop.over = false
  }
  const down = (e: DragEvent) => {
    drop.over = false
    // Pole, które samo przyjęło pliki (np. okno godeł).
    if (!hasFiles(e) || e.defaultPrevented) return
    e.preventDefault()
    run([...e.dataTransfer!.files].map((file) => ({ picked: { name: file.name, src: { files: [{ name: file.name, file }] } }, bytes: async () => new Uint8Array(await file.arrayBuffer()) })))
  }
  window.addEventListener('dragover', over)
  window.addEventListener('dragleave', leave)
  window.addEventListener('drop', down)
  return () => {
    window.removeEventListener('dragover', over)
    window.removeEventListener('dragleave', leave)
    window.removeEventListener('drop', down)
  }
}
