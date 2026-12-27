// Podgląd warstwy obrazowej przed dodaniem i gotowe adresy zapytań. Obraz jest zamawiany tak samo, jak zamówi go mapa.
import { containsExtent, getCenter, getHeight, getWidth, intersects, type Extent } from 'ol/extent'
import { get as getProjection, transformExtent } from 'ol/proj'
import { mapImageUrl, wmtsSource } from './maplayers'
import { withParams, type Offer, type Probe } from './ogc'
import type { WmsService } from './services'

export const SIZE = [480, 240] as const
const PIXEL = 0.00028

export interface Preview {
  /** Obrazy z położeniem w procentach podglądu. */
  tiles: { url: string; left: number; top: number; width: number; height: number }[]
  /** Mianownik skali obrazu. */
  scale: number
  /** Podgląd pokazuje widoczny obszar mapy (inaczej: zasięg warstwy). */
  here: boolean
  /** Przybliżony albo oddalony do zakresu skal warstwy. */
  fitted: boolean
}

const ok = (e: Extent) => e.every(Number.isFinite) && getWidth(e) > 0 && getHeight(e) > 0

/** Zasięg podglądu: widok mapy, gdy warstwa tam sięga, inaczej zasięg warstwy; w skali, w której serwer coś rysuje. */
export function previewExtent(o: Offer, crs: string, view: { extent: number[]; crs: string } | undefined) {
  const box = o.bbox && transformExtent(o.bbox, 'EPSG:4326', crs)
  const seen = view && transformExtent(view.extent, view.crs, crs)
  // Mała warstwa w widoku całego kraju byłaby plamką, więc wtedy pokazujemy jej zasięg.
  const here = !!seen && ok(seen) && (!box || !ok(box) || (intersects(seen, box) && !(containsExtent(seen, box) && getWidth(box) < getWidth(seen) / 4)))
  const from = here ? seen : box
  if (!from || !ok(from)) return null
  const [w, h] = SIZE
  const [cx, cy] = getCenter(from)
  const mpu = getProjection(crs)?.getMetersPerUnit() ?? 1
  const wanted = (Math.max(getWidth(from) / w, getHeight(from) / h) * mpu) / PIXEL
  const [min, max] = o.scale ?? [0, Infinity]
  const scale = Math.max(Math.min(wanted, max * 0.9), min * 1.1)
  const r = (scale * PIXEL) / mpu
  return { extent: [cx - (w * r) / 2, cy - (h * r) / 2, cx + (w * r) / 2, cy + (h * r) / 2], resolution: r, scale, here, fitted: scale !== wanted }
}

/** Adres obrazu WMS 1.1.1: kolejność osi zawsze wschód, północ. */
const wmsImage = (s: WmsService, crs: string, e: number[], [w, h]: readonly [number, number]) =>
  withParams(s.url, {
    SERVICE: 'WMS',
    VERSION: '1.1.1',
    REQUEST: 'GetMap',
    LAYERS: s.layers,
    STYLES: '',
    SRS: crs,
    BBOX: e.join(','),
    WIDTH: String(w),
    HEIGHT: String(h),
    FORMAT: s.format ?? 'image/png',
    TRANSPARENT: 'TRUE',
    ...(s.timeDefault ? { TIME: s.timeDefault } : {}),
  })

/** Podgląd warstwy obrazowej; `null`, gdy nie wiadomo, gdzie ona leży. */
export async function preview(s: WmsService, o: Offer, crs: string, view: { extent: number[]; crs: string } | undefined): Promise<Preview | null> {
  const req = s.kind === 'oapim' && crs !== 'EPSG:4326' ? 'EPSG:3857' : crs
  const p = previewExtent(o, req, view)
  if (!p) return null
  const { extent: e, scale, here, fitted } = p
  const whole = (url: string): Preview => ({ tiles: [{ url, left: 0, top: 0, width: 100, height: 100 }], scale, here, fitted })
  if (s.kind === 'oapim') return whole(mapImageUrl(s, req, e, SIZE[0], SIZE[1], false))
  if (s.kind !== 'wmts') return whole(wmsImage(s, req, e, SIZE))
  const source = await wmtsSource(s, req)
  const grid = source.getTileGrid()!
  const z = grid.getZForResolution(p.resolution)
  const url = source.getTileUrlFunction()
  const tiles: Preview['tiles'] = []
  grid.forEachTileCoord(e, z, (c) => {
    const t = grid.getTileCoordExtent(c)
    const u = url(c, 1, getProjection(req)!)
    if (u && ok(t))
      tiles.push({
        url: u,
        left: ((t[0] - e[0]) / getWidth(e)) * 100,
        top: ((e[3] - t[3]) / getHeight(e)) * 100,
        width: (getWidth(t) / getWidth(e)) * 100,
        height: (getHeight(t) / getHeight(e)) * 100,
      })
  })
  return { tiles: tiles.slice(0, 24), scale, here, fitted }
}

/** Gotowe zapytanie o obiekty (pierwsze 100), do przeglądarki albo innego programu. */
export function featuresUrl(p: Probe, o: Offer): string {
  if (p.kind === 'oapif') return withParams(`${p.url}/collections/${encodeURIComponent(o.name)}/items`, { f: 'json', limit: '100' })
  const v = p.version ?? '2.0.0'
  const v2 = v.startsWith('2')
  return withParams(p.url, {
    SERVICE: 'WFS',
    VERSION: v,
    REQUEST: 'GetFeature',
    [v2 ? 'TYPENAMES' : 'TYPENAME']: o.name,
    [v2 ? 'COUNT' : 'MAXFEATURES']: '100',
    ...(p.outputFormat ? { OUTPUTFORMAT: p.outputFormat } : {}),
  })
}
