// Definicja warstwy na mapie z opisu usługi.
import { T } from './i18n'
import { unionBbox, type Offer, type Probe } from './ogc'
import { isRaster, type WmsService } from './services'

export interface DraftOptions {
  name?: string
  color?: string
  /** WFS i OGC API: rozmiar strony i stronicowanie. */
  page?: number
  paging?: boolean
  /** Najwięcej obiektów na mapie i czas oczekiwania [s]. */
  limit?: number
  timeout?: number
}

/** Definicja usługi dla wybranych warstw (WMS: jedna nakładka z kilku warstw). */
export function draftService(r: Probe, list: Offer[], o: DraftOptions = {}): WmsService {
  const crs = list.length ? list.map((x) => x.crs).reduce((a, b) => a.filter((c) => b.includes(c))) : []
  const host = (() => {
    try {
      return new URL(r.url.replace(/\{[^}]+\}/g, '0')).hostname
    } catch {
      return r.url
    }
  })()
  const time = list.find((x) => x.time)
  return {
    id: 'szkic',
    kind: r.kind,
    group: T('Dodane usługi'),
    label: o.name?.trim() || (list.length === 1 ? list[0].title : r.title),
    url: r.url,
    layers: list.map((x) => x.name).join(','),
    format: r.format,
    crs: r.kind === 'xyz' || r.kind === 'mvt' ? ['EPSG:3857'] : crs,
    maxZoom: r.maxZoom,
    ...(r.tileStyle ? { tileStyle: r.tileStyle } : {}),
    cors: r.cors,
    attribution: `${r.title} (${host})`,
    version: r.version,
    outputFormat: r.outputFormat,
    infoFormats: r.infoFormats,
    ...(r.kind === 'wfs' || r.kind === 'oapif' ? { page: o.page ?? pageOf(r), ...((o.paging ?? r.paging !== false) ? {} : { paging: false }), ...(o.limit ? { limit: o.limit } : {}), ...(o.timeout ? { timeout: o.timeout } : {}) } : {}),
    ...(r.kind === 'wms' && list.length > 1 ? { titles: Object.fromEntries(list.map((x) => [x.name, x.title])) } : {}),
    ...(time ? { time: time.time, timeDefault: time.timeDefault } : {}),
    color: isRaster(r.kind) ? undefined : o.color,
    bbox: unionBbox(list.map((x) => x.bbox)),
  }
}

/** Rozmiar strony: nie więcej, niż oddaje serwer. */
export const pageOf = (r: Probe) => Math.min(1000, Math.max(10, r.most ?? 1000))
