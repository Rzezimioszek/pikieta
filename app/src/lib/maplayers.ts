// Warstwy OpenLayers dla usług z katalogu i dodanych po adresie: WMS, WMTS, kafle XYZ, WFS i OGC API
// Features. Każda warstwa zgłasza swój stan (wczytywanie, błąd, za mała skala), który pokazuje panel warstw.
import { T } from './i18n'
import type { Extent } from 'ol/extent'
import type ImageWrapper from 'ol/Image'
import type ImageTile from 'ol/ImageTile'
import type Tile from 'ol/Tile'
import type BaseLayer from 'ol/layer/Base'
import LayerGroup from 'ol/layer/Group'
import ImageLayer from 'ol/layer/Image'
import TileLayer from 'ol/layer/Tile'
import { get as getProjection, transformExtent } from 'ol/proj'
import { load as loadImage } from 'ol/Image'
import { getCenter, getHeight, getWidth } from 'ol/extent'
import ImageSource from 'ol/source/Image'
import ImageWMS from 'ol/source/ImageWMS'
import WMTS from 'ol/source/WMTS'
import XYZ from 'ol/source/XYZ'
import WMTSTileGrid from 'ol/tilegrid/WMTS'
import { withParams, wmtsCapabilities, wmtsLayerOf, wmtsMatrixSets, type WmtsCaps } from './ogc'
import { resOf } from './coordtext'
import { findService, requestCrs, unavailable, type WmsService } from './services'
import { NORTH_FIRST } from './vectorshared'
import { nativeHttp, request, trackImages, trackTiles } from './net.svelte'
import { hasLogin } from './logins.svelte'
import { partNames, partParams } from './wmsparts'

export { VECTOR_MAX_RES } from './vectorshared'

export type LayerState = 'loading' | 'ok' | 'error' | 'zoom' | 'limit'
export interface LayerStatus {
  state: LayerState
  text?: string
  /** Błąd programu, a nie sieci ani serwera. */
  own?: boolean
  /** Liczba obiektów w widoku (warstwy wektorowe) i wszystkich pasujących, gdy serwer ją podaje. */
  count?: number
  matched?: number
  /** Wszystkie wczytane obiekty, także poza widokiem. */
  loaded?: number
  /** Wczytywana jest cała usługa, a nie widok. */
  whole?: boolean
  /** Warstwa rysowana przez GPU. */
  gpu?: boolean
}
export type StatusFn = (s: LayerStatus) => void

/** Warstwy z GetCapabilities (od spodniej), dla usług bez warstwy zbiorczej, np. BDOT10k. */
const capabilities = new globalThis.Map<string, Promise<string>>()
function allLayers(url: string): Promise<string> {
  let p = capabilities.get(url)
  if (!p) {
    p = (async () => {
      const res = await request(`${url}?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.1.1`, { kind: 'capabilities' })
      if (!res.ok) throw new Error(`GetCapabilities: HTTP ${res.status}`)
      const doc = new DOMParser().parseFromString(res.text, 'text/xml')
      const names = Array.from(doc.querySelectorAll('Layer > Name'), (n) => n.textContent ?? '')
      if (names.length === 0) throw new Error(T('GetCapabilities: brak warstw'))
      // Capabilities wymienia warstwy od wierzchniej, a LAYERS rysuje od spodniej.
      return names.reverse().join(',')
    })()
    p.catch(() => capabilities.delete(url))
    capabilities.set(url, p)
  }
  return p
}

/** Obraz pobrany przez aplikację i podany jako adres `blob:`, więc mapę da się zapisać jako obraz. */
async function viaApp(img: HTMLImageElement, src: string) {
  try {
    const r = await request(src, { kind: 'other', binary: true })
    if (!r.ok || !r.data || !/^image\//.test(r.contentType)) throw new Error(`HTTP ${r.status}`)
    const url = URL.createObjectURL(new Blob([r.data as BlobPart], { type: r.contentType }))
    img.addEventListener('load', () => URL.revokeObjectURL(url), { once: true })
    img.src = url
  } catch {
    img.dispatchEvent(new Event('error'))
  }
}
const imageLoad = (s: WmsService) => (s.viaApp ? { imageLoadFunction: (i: ImageWrapper, src: string) => void viaApp(i.getImage() as HTMLImageElement, src) } : {})
const tileLoad = (s: WmsService) => (s.viaApp ? { tileLoadFunction: (t: Tile, src: string) => void viaApp((t as ImageTile).getImage() as HTMLImageElement, src) } : {})

/** Licznik kafli lub obrazów: błąd tylko wtedy, gdy od ostatniego udanego wczytania nic się nie udało. */
function tracker(status: StatusFn) {
  let pending = 0
  let failed = 0
  let loaded = 0
  return {
    start() {
      if (pending++ === 0) failed = loaded = 0
      status({ state: 'loading' })
    },
    end(ok: boolean) {
      pending = Math.max(0, pending - 1)
      if (ok) loaded++
      else failed++
      if (pending > 0) return
      status(
        failed && !loaded
          ? { state: 'error', text: T('Serwer nie zwrócił obrazu. Usługa może być chwilowo niedostępna.') }
          : { state: 'ok' },
      )
    },
  }
}

/**
 * Źródło WMS 1.1.1 (kolejność osi w BBOX zawsze wschód, północ). Gdy usługa nie obsługuje układu
 * mapy, obraz jest pobierany w jej układzie i przeliczany.
 */
async function wmsLayer(s: WmsService, crs: string, mapCrs: string, base: boolean, status: StatusFn) {
  const names = s.layers === '*' ? (await allLayers(s.url)).split(',') : partNames({ ...s, kind: 'wms' })
  const { params, query } = partParams(names, s.parts)
  const format = s.format ?? 'image/png'
  const source = new ImageWMS({
    url: s.url,
    params: {
      VERSION: '1.1.1',
      ...params,
      FORMAT: format,
      TRANSPARENT: base ? 'FALSE' : 'TRUE',
      ...(s.at ? { TIME: s.at } : {}),
      ...(base && format === 'image/png' ? { BGCOLOR: '0xFFFFFF' } : {}),
    },
    projection: crs === mapCrs ? undefined : crs,
    ratio: 1,
    crossOrigin: s.cors ? 'anonymous' : undefined,
    attributions: s.attribution,
    ...imageLoad(s),
  })
  const t = tracker(status)
  source.on('imageloadstart', () => t.start())
  source.on('imageloadend', () => t.end(true))
  source.on('imageloaderror', () => t.end(false))
  trackImages(source, s.label)
  return new ImageLayer({ source, visible: !!params.LAYERS, properties: { names, query } })
}

/** Identyfikator układu w OGC API (CRS84 dla stopni w kolejności długość, szerokość). */
const crsUri = (crs: string) =>
  crs === 'EPSG:4326' ? 'http://www.opengis.net/def/crs/OGC/1.3/CRS84' : `http://www.opengis.net/def/crs/EPSG/0/${crs.split(':')[1]}`

/** Adres obrazu OGC API Maps. */
export const mapImageUrl = (s: WmsService, crs: string, ext: number[], width: number, height: number, base: boolean) =>
  withParams(`${s.url.replace(/\/$/, '')}/collections/${encodeURIComponent(s.layers)}/map`, {
    bbox: ext.join(','),
    'bbox-crs': crsUri(crs),
    crs: crsUri(crs),
    width: String(Math.min(width, 4096)),
    height: String(Math.min(height, 4096)),
    f: s.format === 'image/jpeg' ? 'jpeg' : 'png',
    transparent: base ? 'false' : 'true',
  })

/**
 * OGC API Maps: obraz mapy kolekcji (`/collections/{id}/map`) dla widoku. Zasięg zawsze w Web Mercatorze
 * albo CRS84 (kolejność osi wschód, północ), obraz przeliczany do układu mapy jak WMS.
 */
function mapsLayer(s: WmsService, crs: string, mapCrs: string, base: boolean, status: StatusFn) {
  const req = crs === 'EPSG:3857' || crs === 'EPSG:4326' ? crs : 'EPSG:3857'
  const source = new ImageSource({
    projection: req === mapCrs ? undefined : req,
    attributions: s.attribution,
    loader: (extent, resolution, pixelRatio) => {
      // Zapas 20 % wokół widoku, jak w źródle WMS OpenLayers.
      const [cx, cy] = getCenter(extent)
      const w = getWidth(extent) * 1.2
      const h = getHeight(extent) * 1.2
      const ext = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2]
      const width = Math.max(1, Math.round((w / resolution) * pixelRatio))
      const height = Math.max(1, Math.round((h / resolution) * pixelRatio))
      const url = mapImageUrl(s, req, ext, width, height, base)
      const image = new Image()
      if (s.cors) image.crossOrigin = 'anonymous'
      if (s.viaApp) {
        void viaApp(image, url)
        return loadImage(image).then((img) => ({ image: img, extent: ext, pixelRatio }))
      }
      return loadImage(image, url).then((img) => ({ image: img, extent: ext, pixelRatio }))
    },
  })
  const t = tracker(status)
  source.on('imageloadstart', () => t.start())
  source.on('imageloadend', () => t.end(true))
  source.on('imageloaderror', () => t.end(false))
  trackImages(source, s.label)
  return new ImageLayer({ source })
}

/** Opis usługi pod https podaje czasem adres kafli przez http, którego strona https nie pobierze. */
function sameScheme(url: string, from: string): string {
  const host = (u: string) => /^https?:\/\/([^/?#]+)/i.exec(u)?.[1].toLowerCase()
  return /^https:/i.test(from) && host(url) === host(from) ? url.replace(/^http:/i, 'https:') : url
}

/** Źródło kafli WMTS w układzie `crs`, zbudowane z opisu usługi. */
export async function wmtsSource(s: WmsService, crs: string): Promise<WMTS> {
  const caps: WmtsCaps = await wmtsCapabilities(s.url)
  const setId = wmtsMatrixSets(caps, s.layers)[crs]
  const set = caps.Contents.TileMatrixSet.find((x: WmtsCaps) => x.Identifier === setId)
  const layer = wmtsLayerOf(caps, s.layers)
  if (!set || !layer) throw new Error(T('Usługa nie udostępnia już tej warstwy.'))
  const proj = getProjection(crs)!
  const mpu = proj.getMetersPerUnit() ?? 1
  const bbox = layer.WGS84BoundingBox as Extent | undefined
  const ext = bbox ? transformExtent(bbox, 'EPSG:4326', crs) : null
  const resOf = (m: WmtsCaps) => (m.ScaleDenominator * 0.00028) / mpu
  const [fine, coarse] = s.span ?? [0, Infinity]
  const matrices = [...set.TileMatrix].sort((a: WmtsCaps, b: WmtsCaps) => b.ScaleDenominator - a.ScaleDenominator).filter((m) => resOf(m) >= fine && resOf(m) <= coarse)
  if (!matrices.length) throw new Error(T('Usługa nie udostępnia już tej warstwy.'))

  // Kolejność osi w TopLeftCorner: według EPSG, chyba że zasięg warstwy wskazuje na odwrotną
  // (część serwerów podaje wschód, północ także dla układów „północ najpierw”).
  const [a, b] = matrices[0].TopLeftCorner as number[]
  const fits = (x: number, y: number) => !ext || (x <= ext[0] + 1e-6 * Math.abs(ext[0]) + 1 && y >= ext[3] - 1)
  let swap = NORTH_FIRST.includes(crs) && !/CRS:?84/i.test(String(set.SupportedCRS))
  if (swap && !fits(b, a) && fits(a, b)) swap = false
  else if (!swap && !fits(a, b) && fits(b, a)) swap = true

  const tileGrid = new WMTSTileGrid({
    origins: matrices.map((m: WmtsCaps) => (swap ? [m.TopLeftCorner[1], m.TopLeftCorner[0]] : m.TopLeftCorner)),
    resolutions: matrices.map(resOf),
    matrixIds: matrices.map((m: WmtsCaps) => m.Identifier),
    tileSizes: matrices.map((m: WmtsCaps) => [m.TileWidth, m.TileHeight]),
    extent: ext ?? undefined,
  })
  // Część usług GUGiK wymienia wśród formatów kafli także `text/xml`.
  const formats: string[] = (layer.Format ?? []).filter((f: string) => f.startsWith('image/'))
  const format = s.format && formats.includes(s.format) ? s.format : formats.includes('image/png') ? 'image/png' : (formats[0] ?? 'image/png')
  const style = layer.Style?.find((x: WmtsCaps) => x.isDefault)?.Identifier ?? layer.Style?.[0]?.Identifier ?? 'default'
  const rest = (layer.ResourceURL ?? []).find(
    (r: WmtsCaps) => r.resourceType === 'tile' && (r.format === format || !r.format),
  )
  const kvp = caps.OperationsMetadata?.GetTile?.DCP?.HTTP?.Get?.[0]?.href ?? s.url
  return new WMTS({
    url: sameScheme(rest ? rest.template : kvp, s.url),
    requestEncoding: rest ? 'REST' : 'KVP',
    layer: layer.Identifier,
    matrixSet: setId,
    format,
    style,
    tileGrid,
    projection: proj,
    crossOrigin: s.cors ? 'anonymous' : undefined,
    attributions: s.attribution,
    wrapX: false,
    ...tileLoad(s),
  })
}

async function wmtsLayer(s: WmsService, crs: string, status: StatusFn) {
  const source = await wmtsSource(s, crs)
  const t = tracker(status)
  source.on('tileloadstart', () => t.start())
  source.on('tileloadend', () => t.end(true))
  source.on('tileloaderror', () => t.end(false))
  trackTiles(source, s.label)
  return new TileLayer({ source })
}

function xyzLayer(s: WmsService, status: StatusFn) {
  const source = new XYZ({ url: s.url, crossOrigin: s.viaApp ? undefined : 'anonymous', attributions: s.attribution, maxZoom: s.maxZoom ?? 19, ...tileLoad(s) })
  const t = tracker(status)
  source.on('tileloadstart', () => t.start())
  source.on('tileloadend', () => t.end(true))
  source.on('tileloaderror', () => t.end(false))
  trackTiles(source, s.label)
  return new TileLayer({ source })
}

const escapeHtml = (t: unknown) =>
  String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** Zmienia datę usługi WMS bez budowania warstwy od nowa: stary obraz zostaje do wczytania nowego. */
export function setTime(layer: BaseLayer | null, at: string | undefined) {
  const source = layer instanceof ImageLayer ? layer.getSource() : null
  if (at && source instanceof ImageWMS && source.getParams().TIME !== at) source.updateParams({ TIME: at })
}

/**
 * Zmienia widoczność i style składowych nakładki WMS bez budowania jej od nowa. Zwraca, czy zostało
 * coś do narysowania: puste LAYERS serwer uznaje za błąd.
 */
export function setParts(layer: BaseLayer | null, s: WmsService): boolean {
  const names = layer?.get('names') as string[] | undefined
  if (!names) return true
  const { params, query } = partParams(names, s.parts)
  layer!.set('query', query, true)
  if (!params.LAYERS) return false
  const source = (layer as ImageLayer<ImageWMS>).getSource()!
  const now = source.getParams() as Record<string, unknown>
  if (Object.entries(params).some(([k, v]) => (now[k] ?? '') !== (v ?? ''))) source.updateParams(params)
  return true
}

/** Buduje warstwę usługi dla układu mapy; rzuca błąd z wyjaśnieniem, gdy się nie da. */
export async function buildLayer(service: WmsService, mapCrs: string, base: boolean, status: StatusFn): Promise<BaseLayer> {
  const close = service.near && findService(service.near.id)
  if (service.near && close) {
    const [far, near] = await Promise.all([buildLayer({ ...service, near: undefined }, mapCrs, base, status), buildLayer(close, mapCrs, base, status)])
    // Dokładnie w tej skali widać jeszcze mapę; połówka mianownika pochłania błąd zaokrąglenia.
    const edge = resOf(service.near.scale - 0.5)
    far.setMinResolution(edge)
    near.setMaxResolution(edge)
    return new LayerGroup({ layers: [far, near] })
  }
  // OpenLayers wstawia opis źródła jako HTML, a opis bywa z cudzego serwera, odnośnika albo pliku projektu.
  const s: WmsService = { ...service, attribution: escapeHtml(service.attribution) }
  const crs = requestCrs(s, mapCrs)
  if (!crs) throw new Error(unavailable(s, mapCrs))
  // Obraz z serwera bez CORS da się przeliczyć tylko wtedy, gdy pobierze go aplikacja.
  // Hasło idzie w nagłówku, którego znacznik `<img>` nie wyśle.
  if ((nativeHttp && !s.cors && crs !== mapCrs) || hasLogin(s.url)) s.viaApp = true
  switch (s.kind ?? 'wms') {
    case 'wms':
      return wmsLayer(s, crs, mapCrs, base, status)
    case 'wmts':
      try {
        const layer = await wmtsLayer(s, crs, status)
        const far = s.beyond && s.span && findService(s.beyond)
        if (!far) return layer
        const other = await buildLayer(far, mapCrs, base, status)
        const [fine, coarse] = s.span!
        // Granica z zapasem: skrajny poziom wystarcza jeszcze trochę dalej niż jego skala.
        if (fine > 1) {
          layer.setMinResolution(fine / 2.5)
          other.setMaxResolution(fine / 2.5)
        } else {
          layer.setMaxResolution(coarse * 1.6)
          other.setMinResolution(coarse * 1.6)
        }
        return new LayerGroup({ layers: [other, layer] })
      } catch (e) {
        if (!s.wms) throw e
        const w: WmsService = { ...s, kind: 'wms', crs: s.wms.crs, ...s.wms }
        return wmsLayer(w, requestCrs(w, mapCrs)!, mapCrs, base, status)
      }
    case 'xyz':
      return xyzLayer(s, status)
    case 'oapim':
      return mapsLayer(s, crs, mapCrs, base, status)
    // Warstwy wektorowe (WebGL, formaty WFS/GML) ładowane przy pierwszym użyciu.
    case 'wfs': {
      const v = await import('./vectorlayers')
      return v.vectorLayer(s, status, v.wfsQuery(s, crs, mapCrs))
    }
    case 'oapif': {
      const v = await import('./vectorlayers')
      return v.vectorLayer(s, status, v.oapifQuery(s, mapCrs))
    }
    // Kafle wektorowe: liczba kafli na widok jest ograniczona, więc bez limitu skali.
    case 'mvt': {
      if (s.tileStyle && !s.tileStyle.off) {
        const t = await import('./styledtiles')
        return t.styledTiles(s, await t.loadTileStyle(s), mapCrs, status)
      }
      const v = await import('./vectorlayers')
      return v.vectorLayer(s, status, v.mvtQuery(s, mapCrs), true)
    }
  }
}
