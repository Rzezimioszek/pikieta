// Zdjęcia z położeniem w EXIF jako warstwa punktów.
import { isTauri } from '@tauri-apps/api/core'
import { HEAD, readExif, type PhotoInfo } from './exif'
import { engine } from './gml-engine'
import { addLayer, setLayerStyles, type Picked } from './gml.svelte'
import { LOCALE, T } from './i18n'
import { keepPhoto } from './photostore'
import { notify } from './project.svelte'
import { newStyle, SYMBOL } from './style'

const isJpeg = (name: string) => /\.jpe?g$/i.test(name)
async function blobOf(p: Picked): Promise<Blob> {
  if ('files' in p.src) return p.src.files[0].file
  if (!('path' in p.src)) return new Blob([p.src.text])
  const { readFile } = await import('@tauri-apps/plugin-fs')
  return new Blob([(await readFile(p.src.path)) as Uint8Array<ArrayBuffer>])
}
const infoOf = async (b: Blob) => readExif(new Uint8Array(await b.slice(0, HEAD).arrayBuffer()))

/** Które z plików JPEG mają zapisane położenie. */
export async function located(list: Picked[]): Promise<Picked[]> {
  const out: Picked[] = []
  for (const p of list) if (isJpeg(p.name)) if ((await infoOf(await blobOf(p)).catch(() => null))?.lat !== undefined) out.push(p)
  return out
}

export async function pickPhotos() {
  if (isTauri() && engine.native) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const r = await open({ multiple: true, filters: [{ name: T('Zdjęcia (JPEG)'), extensions: ['jpg', 'jpeg', 'JPG', 'JPEG'] }] })
    const paths = Array.isArray(r) ? r : r ? [r] : []
    return addPhotos(paths.map((path) => ({ name: path.split(/[\\/]/).pop() ?? path, src: { path } })))
  }
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.accept = '.jpg,.jpeg'
  input.onchange = () => void addPhotos([...(input.files ?? [])].map((f) => ({ name: f.name, src: { files: [{ name: f.name, file: f }] } })))
  input.click()
}

/** Dodaje zdjęcia jako warstwę punktów; te bez położenia wymienia w komunikacie. */
export async function addPhotos(list: Picked[]) {
  if (!list.length) return
  if (list.length > 20) notify(T('Czytam zdjęcia: {0}…', list.length.toLocaleString(LOCALE)))
  const rows: { p: Picked; info: PhotoInfo; key: string }[] = []
  const without: string[] = []
  let failed = ''
  // Po kolei: każde rozpakowane zdjęcie z telefonu zajmuje ok. 50 MB.
  for (const p of list)
    try {
      const b = await blobOf(p)
      const info = await infoOf(b)
      if (info?.lat === undefined) without.push(p.name)
      else rows.push({ p, info, key: await keepPhoto(p.name, b) })
    } catch (e) {
      failed ||= `${p.name}: ${e instanceof Error ? e.message : String(e)}`
    }
  if (rows.length) {
    const r = (v: number | undefined, k = 1) => (v === undefined ? null : Math.round(v * 10 ** k) / 10 ** k)
    const features = rows.map(({ p, info, key }) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [info.lon, info.lat, ...(info.alt === undefined ? [] : [info.alt])] },
      properties: {
        zdjecie: key,
        data: info.time ?? '',
        kierunek: r(info.dir),
        polnoc: info.dir === undefined ? '' : info.magnetic ? T('magnetyczna') : T('geograficzna'),
        wysokosc: r(info.alt),
        nad_startem: r(info.above),
        aparat: info.camera ?? '',
        plik: 'path' in p.src ? p.src.path : p.name,
      },
    }))
    const text = JSON.stringify({ type: 'FeatureCollection', features })
    const layer = await addLayer(T('Zdjęcia ({0})', rows.length), { files: [{ name: 'zdjecia.geojson', file: new Blob([text]) }] })
    if (layer) {
      // Zdjęcie z kierunkiem: trójkąt obrócony tam, gdzie patrzył aparat.
      const look = { ...SYMBOL, fill: '#f59e0b', fillOpacity: 1, stroke: '#7c2d12', size: 14 }
      const style = newStyle('rules')
      style.classes = [
        { label: T('z kierunkiem'), on: true, symbol: { ...look, shape: 'triangle' }, filter: '"kierunek" IS NOT NULL' },
        { label: T('bez kierunku'), on: true, symbol: { ...look, size: 11 }, filter: '"kierunek" IS NULL' },
      ]
      style.data = { turn: '"kierunek"' }
      await setLayerStyles(layer, Object.fromEntries(layer.classes.map(([c]) => [c, style])))
    }
  }
  if (without.length) notify(T('Bez zapisanego położenia: {0} ({1}).', without.length, without.slice(0, 5).join(', ') + (without.length > 5 ? '…' : '')), rows.length ? 'info' : 'error')
  if (failed) notify(T('Nie wczytano zdjęcia {0}', failed), 'error')
}
