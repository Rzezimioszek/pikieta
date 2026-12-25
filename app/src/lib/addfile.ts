// Jeden przycisk „Dodaj plik”: program sam rozpoznaje, czy wskazany plik to warstwa wektorowa, raster, chmura
// punktów czy model 3D, i wczytuje go właściwą drogą. Kilka plików naraz może mieć różne formaty.
import { isTauri } from '@tauri-apps/api/core'
import { T } from './i18n'
import { engine } from './gml-engine'
import { gdalInfo } from './gdal.svelte'
import { importFiles, LAYER_EXT, SIDE_EXT, type Picked } from './gml.svelte'
import { notify } from './project.svelte'
import { addRaster, MODEL_SIDE, RASTER_EXT, show, type RasterLayer } from './raster.svelte'

const ext = (name: string) => name.split('.').pop()?.toLowerCase() ?? ''
/** Modele z teksturami; OBJ też (bryły OBJ jako warstwę wczytasz z archiwum ZIP albo „Wczytaj warstwę”). */
const MODELS = ['obj', 'gltf', 'glb']
/** Rastry, chmury punktów i PLY (chmura albo model: rozstrzyga nagłówek). */
const GRIDS = RASTER_EXT

/** Wszystkie rozszerzenia, które przycisk przyjmuje. */
export const ANY_EXT = [...new Set([...LAYER_EXT, ...GRIDS, ...MODELS])]

/** Okno wyboru plików dowolnego obsługiwanego formatu i wczytanie każdego właściwą drogą. */
export async function addFiles() {
  if (isTauri() && engine.native) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const gdal = await gdalInfo()
    const picked = await open({
      multiple: true,
      filters: [
        { name: T('Wszystkie obsługiwane'), extensions: [...ANY_EXT, ...(gdal ? [...gdal.vector, ...gdal.raster].filter((e) => e !== 'gdb') : [])] },
        { name: T('Warstwy (GML, GeoPackage, Shapefile, DXF, DWG, GeoJSON, KML, GPX, FlatGeobuf, GeoParquet, MapInfo, CSV z WKT, ZIP)'), extensions: LAYER_EXT },
        { name: T('Rastry i chmury punktów (GeoTIFF, siatka ASCII, EVR, LAS, LAZ, E57, PLY)'), extensions: GRIDS },
        { name: T('Modele 3D (OBJ, glTF, GLB, PLY, ZIP)'), extensions: [...MODELS, 'ply'] },
      ],
    })
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : []
    return route(paths.map((path) => ({ name: path.split(/[\\/]/).pop() ?? path, src: { path } })))
  }
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.accept = [...ANY_EXT, ...SIDE_EXT, ...MODEL_SIDE].map((e) => `.${e}`).join(',')
  input.onchange = () => void route([...(input.files ?? [])].map((f) => ({ name: f.name, src: { files: [{ name: f.name, file: f }] } })))
  input.click()
}

/** Rozdziela wskazane pliki według rodzaju; obok modelu w przeglądarce idą jego materiały i tekstury. */
export async function route(picked: Picked[]) {
  const file = (p: Picked) => ('files' in p.src ? p.src.files[0].file : null)
  const models = picked.filter((p) => MODELS.includes(ext(p.name)))
  const grids = picked.filter((p) => GRIDS.includes(ext(p.name)))
  const modelSides = picked.filter((p) => MODEL_SIDE.includes(ext(p.name)) && !LAYER_EXT.includes(ext(p.name)))
  if (modelSides.length && !models.length && picked.every((p) => modelSides.includes(p))) return notify(T('Wśród wybranych plików nie ma modelu (OBJ, glTF, GLB, PLY, ZIP).'), 'error')
  const layers = picked.filter((p) => !models.includes(p) && !grids.includes(p) && !modelSides.includes(p))
  let shown: RasterLayer | null = null
  for (const p of [...grids, ...models]) {
    const f = file(p)
    const isModel = models.includes(p)
    const src = 'path' in p.src ? { path: p.src.path } : isModel ? { files: [{ name: p.name, file: f! }, ...modelSides.map((s) => ({ name: s.name, file: file(s)! }))] } : { blob: f! }
    shown = (await addRaster(p.name, src)) ?? shown
  }
  if (layers.length && layers.every((p) => SIDE_EXT.includes(ext(p.name)))) {
    if (!grids.length && !models.length) notify(T('Wybierz też główny plik .shp, .tab albo .mif (pozostałe tylko go uzupełniają).'), 'error')
  } else if (layers.length) {
    await importFiles(layers)
    return
  }
  if (shown) show(shown)
}
