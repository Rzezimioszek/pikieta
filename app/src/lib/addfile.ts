// Jeden przycisk „Dodaj plik”: program sam rozpoznaje, czy wskazany plik to warstwa wektorowa, raster, chmura
// punktów czy model 3D, i wczytuje go właściwą drogą. Kilka plików naraz może mieć różne formaty.
import { isTauri } from '@tauri-apps/api/core'
import { T } from './i18n'
import { engine } from './gml-engine'
import { gdalInfo } from './gdal.svelte'
import { importFiles, LAYER_EXT, SIDE_EXT, type Picked } from './gml.svelte'
import { fitTo } from './layers.svelte'
import { mapView } from './gml.svelte'
import { notify, project } from './project.svelte'
import { transformExtent } from 'ol/proj'
import { addRaster, MODEL_SIDE, PICTURE_EXT, RASTER_EXT, show, WORLD_EXT, type RasterLayer } from './raster.svelte'

const ext = (name: string) => name.split('.').pop()?.toLowerCase() ?? ''
/** Modele z teksturami; OBJ też (bryły OBJ jako warstwę wczytasz z archiwum ZIP albo „Wczytaj warstwę”). */
const MODELS = ['obj', 'gltf', 'glb']
/** Rastry, chmury punktów i PLY (chmura albo model: rozstrzyga nagłówek). */
const GRIDS = RASTER_EXT

/** Wszystkie rozszerzenia, które przycisk przyjmuje. */
export const ANY_EXT = [...new Set([...LAYER_EXT, ...GRIDS, ...MODELS, ...PICTURE_EXT, 'pdf'])]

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
        { name: T('Rastry i chmury punktów (GeoTIFF, siatka ASCII, EVR, MBTiles, LAS, LAZ, E57, PLY)'), extensions: GRIDS },
        { name: T('Modele 3D (OBJ, glTF, GLB, PLY, ZIP)'), extensions: [...MODELS, 'ply'] },
        { name: T('Skany (PNG, JPEG, TIFF, PDF)'), extensions: [...PICTURE_EXT, 'tif', 'tiff', 'pdf'] },
      ],
    })
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : []
    return route(paths.map((path) => ({ name: path.split(/[\\/]/).pop() ?? path, src: { path } })))
  }
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.accept = [...new Set([...ANY_EXT, ...SIDE_EXT, ...MODEL_SIDE, ...WORLD_EXT])].map((e) => `.${e}`).join(',')
  input.onchange = () => void route([...(input.files ?? [])].map((f) => ({ name: f.name, src: { files: [{ name: f.name, file: f }] } })))
  input.click()
}

/** Wczytany raster albo chmura poza widokiem: mapa do nich przechodzi, zamiast zostać pusta. */
function reveal(l: RasterLayer) {
  const v = mapView.get?.()?.extent
  if (!v?.every(Number.isFinite)) return
  try {
    const e = transformExtent(l.extent, l.crs, project.crs)
    if (e[0] > v[2] || e[2] < v[0] || e[1] > v[3] || e[3] < v[1]) fitTo(l.extent, l.crs)
  } catch {
    // Układ bez przeliczenia: mapa zostaje na miejscu.
  }
}

/** Rozdziela wskazane pliki według rodzaju; obok modelu w przeglądarce idą jego materiały i tekstury. */
export async function route(picked: Picked[]) {
  // Zdjęcia z położeniem w EXIF: punkty na mapie. Obraz z plikiem WLD i tekstura modelu idą swoją drogą.
  const jpeg = picked.filter((p) => /^jpe?g$/.test(ext(p.name)))
  if (jpeg.length && !picked.some((p) => MODELS.includes(ext(p.name)) || WORLD_EXT.includes(ext(p.name)))) {
    const m = await import('./photos.svelte')
    const found = await m.located(jpeg)
    // Jedno zdjęcie może być fotografią mapy do kalibracji, więc decyduje użytkownik.
    if (found.length > 1 || (found.length && confirm(T('{0} ma zapisane miejsce wykonania. Dodać je jako punkt na mapie? Anuluj: otwórz jako skan.', found[0].name)))) {
      await m.addPhotos(found)
      picked = picked.filter((p) => !found.includes(p))
      if (!picked.length) return
    }
  }
  const file = (p: Picked) => ('files' in p.src ? p.src.files[0].file : null)
  const models = picked.filter((p) => MODELS.includes(ext(p.name)))
  // Obraz obok modelu to jego tekstura, a sam jest rastrem (z plikiem WLD) albo skanem.
  const pictures = models.length ? [] : picked.filter((p) => PICTURE_EXT.includes(ext(p.name)))
  const worlds = picked.filter((p) => WORLD_EXT.includes(ext(p.name)))
  const pdfs = picked.filter((p) => ext(p.name) === 'pdf')
  const grids = [...picked.filter((p) => GRIDS.includes(ext(p.name))), ...pictures]
  const modelSides = picked.filter((p) => MODEL_SIDE.includes(ext(p.name)) && !LAYER_EXT.includes(ext(p.name)) && !pictures.includes(p))
  if (modelSides.length && !models.length && picked.every((p) => modelSides.includes(p))) return notify(T('Wśród wybranych plików nie ma modelu (OBJ, glTF, GLB, PLY, ZIP).'), 'error')
  const layers = picked.filter((p) => !models.includes(p) && !grids.includes(p) && !modelSides.includes(p) && !worlds.includes(p) && !pdfs.includes(p))
  const stem = (n: string) => n.replace(/\.\w+$/, '').toLowerCase()
  let shown: RasterLayer | null = null
  for (const p of [...grids, ...models]) {
    const f = file(p)
    const isModel = models.includes(p)
    // Na komputerze plik WLD silnik znajduje sam, obok obrazu.
    const world = !isModel && f && worlds.find((w) => stem(w.name) === stem(p.name))
    const src = 'path' in p.src ? { path: p.src.path } : isModel ? { files: [{ name: p.name, file: f! }, ...modelSides.map((s) => ({ name: s.name, file: file(s)! }))] } : world ? { files: [p, world].map((s) => ({ name: s.name, file: file(s)! })) } : { blob: f! }
    shown = (await addRaster(p.name, src)) ?? shown
  }
  if (pdfs.length) {
    const [p] = pdfs
    const f = file(p)
    void import('./scan.svelte').then((m) => m.openPdfScan(p.name, 'path' in p.src ? { path: p.src.path } : { blob: f! }))
  }
  if (shown) reveal(shown)
  if (worlds.length === picked.length) return notify(T('Plik WLD wskaż razem z obrazem.'), 'error')
  if (layers.length && layers.every((p) => SIDE_EXT.includes(ext(p.name)))) {
    if (!grids.length && !models.length) notify(T('Wybierz też główny plik .shp, .tab albo .mif (pozostałe tylko go uzupełniają).'), 'error')
  } else if (layers.length) {
    await importFiles(layers)
    return
  }
  if (shown) show(shown)
}
