import { T } from './i18n'
import { BASEMAPS as PL_BASEMAPS, OVERLAYS as PL_OVERLAYS } from './pl/catalog'
import { POLAND } from './poland'
import { isTauri } from '@tauri-apps/api/core'
import type { WmsParts } from './wmsparts'
// Usługi sieciowe: opis usługi, układy, w których działa, i katalog wbudowany (polski w `pl/catalog.ts`).

/** Rodzaj usługi: obrazy (WMS, WMTS, kafle XYZ) albo obiekty wektorowe (WFS, OGC API Features). */
export type ServiceKind = 'wms' | 'wmts' | 'xyz' | 'wfs' | 'oapif' | 'mvt' | 'oapim'

export const KIND_LABEL: Record<ServiceKind, string> = {
  wms: 'WMS',
  wmts: 'WMTS',
  xyz: T('Kafle XYZ'),
  wfs: 'WFS',
  oapif: 'OGC API Features',
  mvt: T('Kafle wektorowe'),
  oapim: 'OGC API Maps',
}

export const isRaster = (k: ServiceKind) => k === 'wms' || k === 'wmts' || k === 'xyz' || k === 'oapim'

export interface WmsService {
  id: string
  /** Brak oznacza WMS (katalog wbudowany). */
  kind?: ServiceKind
  label: string
  group: string
  url: string
  /** Warstwy WMS od spodniej; `*` oznacza wszystkie warstwy z GetCapabilities. */
  layers: string
  format?: 'image/png' | 'image/jpeg'
  /** Układy obsługiwane przez usługę; brak oznacza wszystkie strefy PL-2000 i PL-1992. */
  crs?: string[]
  /**
   * Usługa zezwala na odczyt obrazu z innej domeny (CORS). Bez tego obrazu nie da się przeliczyć
   * do innego układu, więc usługa działa tylko w układach, które sama obsługuje.
   */
  cors: boolean
  opacity?: number
  attribution: string
  /** WFS: wersja usługi i format GeoJSON, gdy usługa go udostępnia (bez niego GML). */
  version?: string
  outputFormat?: string
  /** WFS i OGC API Features: rozmiar strony; WFS z `paging: false` pyta o wszystko naraz. */
  page?: number
  paging?: boolean
  /** Kafle wektorowe: plik `style.json`; `off`: rysuj jednym kolorem, `ground: false`: bez tła stylu, `notes`: czego nie odtworzono. */
  tileStyle?: { url: string; off?: boolean; ground?: boolean; notes?: string[] }
  /** WFS i OGC API Features: najwięcej obiektów na mapie i najdłuższe oczekiwanie na odpowiedź [s]. */
  limit?: number
  timeout?: number
  /** WMS: tytuły warstw składowych (gdy jest ich kilka). */
  titles?: Record<string, string>
  /** WMS: widoczność, informacje i style składowych; ustawia program, nie jest częścią definicji. */
  parts?: WmsParts
  /** WMS: formaty odpowiedzi GetFeatureInfo z opisu usługi. */
  infoFormats?: string[]
  /** WMS z wymiarem czasu: daty z opisu usługi (`od/do/krok` albo lista) i data domyślna serwera. */
  time?: string
  timeDefault?: string
  /** Co znaczy data w tej usłudze. */
  timeNote?: string
  /** Wybrana data (parametr TIME); ustawia ją program, nie jest częścią definicji. */
  at?: string
  /** Usługa nie odpowiada z sensem na pytanie o obiekt pod kursorem. */
  noInfo?: boolean
  /** Kolor obiektów wektorowych. */
  color?: string
  /** Usługa dodana przez użytkownika (adres wpisany ręcznie). */
  user?: boolean
  /** Zasięg warstw w WGS 84 `[zachód, południe, wschód, północ]` z opisu usługi. */
  bbox?: number[]
  /** Kafle (XYZ, wektorowe): najwyższy poziom powiększenia serwera. */
  maxZoom?: number
  /**
   * WFS: kolejność osi w BBOX i współrzędnych: `auto` (rozpoznanie), `en` (wschód, północ, jak
   * w GIS), `ne` (północ, wschód, jak w definicji EPSG). Serwery powiatowe często się mylą.
   */
  axis?: 'auto' | 'en' | 'ne'
  /** WMTS: najdokładniejszy i najogólniejszy poziom z treścią [m na piksel]; dalsze poziomy serwer ma puste. */
  span?: [number, number]
  /** WMTS: usługa pokazywana zamiast tej poza `span` (po oddaleniu albo po przybliżeniu). */
  beyond?: string
  /** Po przybliżeniu powyżej skali 1:`scale` (tej z paska współrzędnych) zamiast tej mapy widać podkład `id`. */
  near?: { id: string; scale: number }
  /** Ta sama mapa jako WMS, gdy usługa WMTS nie odpowiada. */
  wms?: { url: string; layers: string; crs?: string[] }
  /** Obrazy pobiera aplikacja, a nie okno (wydruk na komputerze): serwer nie musi zezwalać na CORS. */
  viaApp?: boolean
  /** WFS i OGC API Features: warunki na atrybuty (wszystkie naraz), stosowane na serwerze. */
  where?: Condition[]
  /** Zmienia się, gdy dane w usłudze trzeba pobrać od nowa. */
  rev?: number
}

/** Warunek na atrybut: `~` to „zawiera / pasuje do wzorca” (`*` dowolny ciąg znaków). */
export interface Condition {
  field: string
  op: '=' | '!=' | '<' | '>' | '~'
  value: string
}

/** Czy obiekt o atrybutach `props` spełnia warunek (liczby porównywane jako liczby). */
export function matches(props: Record<string, unknown>, c: Condition): boolean {
  const raw = props[c.field]
  const v = raw === null || raw === undefined ? '' : String(raw)
  const a = Number(v.replace(',', '.'))
  const b = Number(c.value.replace(',', '.'))
  const numeric = v.trim() !== '' && c.value.trim() !== '' && Number.isFinite(a) && Number.isFinite(b)
  switch (c.op) {
    case '=':
      return numeric ? a === b : v === c.value
    case '!=':
      return numeric ? a !== b : v !== c.value
    case '<':
      return numeric ? a < b : v.localeCompare(c.value, 'pl') < 0
    case '>':
      return numeric ? a > b : v.localeCompare(c.value, 'pl') > 0
    case '~': {
      const pat = c.value.includes('*') ? c.value : `*${c.value}*`
      const re = new RegExp(`^${pat.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i')
      return re.test(v)
    }
  }
}

/** Układy, w których umiemy przeliczać obraz i obiekty. */
export const KNOWN_CRS = ['EPSG:2176', 'EPSG:2177', 'EPSG:2178', 'EPSG:2179', 'EPSG:2180', 'EPSG:4326', 'EPSG:3857', 'EPSG:4258']

/** Dopisuje układ, który mapa umie już przeliczać (układ projektu spoza polskich). */
export function addKnownCrs(code: string, name: string) {
  if (!KNOWN_CRS.includes(code)) KNOWN_CRS.push(code)
  CRS_NAMES[code] = name
}

const ALIAS: Record<string, string> = { '900913': '3857', '102100': '3857', '3785': '3857' }

/** Kod EPSG z zapisu układu w GetCapabilities: `EPSG:2180`, `urn:ogc:def:crs:EPSG::2180`,
 *  `http://www.opengis.net/def/crs/EPSG/0/2180`, `CRS:84`. `null` dla układów spoza listy. */
export function crsCode(s: string): string | null {
  const t = s.trim()
  if (/CRS:?84$/i.test(t) || /OGC\/1\.3\/CRS84$/i.test(t)) return 'EPSG:4326'
  const m = /EPSG(?::|::|\/0\/|:\d*(?:\.\d+)*:)(\d+)$/i.exec(t)
  if (!m) return null
  const code = ALIAS[m[1]] ?? m[1]
  const out = `EPSG:${code}`
  return KNOWN_CRS.includes(out) ? out : null
}

/** Kafle OpenStreetMap: podkład dla dowolnego miejsca i układu. */
const OSM_TILES: WmsService = {
  id: 'osm-world',
  kind: 'xyz',
  group: T('Mapy'),
  label: T('OpenStreetMap (cały świat)'),
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  layers: '',
  cors: true,
  attribution: T('© autorzy OpenStreetMap'),
}

/** Podkłady: zawsze jeden pod treścią mapy. */
export const BASEMAPS: WmsService[] = POLAND ? [...PL_BASEMAPS, OSM_TILES] : [OSM_TILES]
/** Nakładki katalogu wbudowanego. */
export const OVERLAYS: WmsService[] = POLAND ? PL_OVERLAYS : []

export const DEFAULT_BASEMAP = POLAND ? 'orto' : 'osm-world'

/** Opisy źródeł usługi, razem z mapą pokazywaną po przybliżeniu. */
export const creditsOf = (s: WmsService): string[] => [s.attribution, s.near && findService(s.near.id)?.attribution].filter((a): a is string => !!a)
export const findService = (id: string) => BASEMAPS.find((s) => s.id === id) ?? OVERLAYS.find((s) => s.id === id)

/** Aplikacja na komputer pobiera obrazy sama, więc zgoda serwera (CORS) nie jest jej potrzebna. */
const appFetch = isTauri()

/**
 * W jakim układzie pobierać obraz: w układzie mapy, gdy usługa go obsługuje; w innym (z przeliczeniem
 * obrazu), gdy usługa zezwala na CORS albo program działa na komputerze; `null`, gdy w tym układzie mapy usługi nie da się pokazać.
 */
export function requestCrs(s: WmsService, mapCrs: string): string | null {
  const kind = s.kind ?? 'wms'
  if (kind === 'xyz') return s.cors || appFetch ? 'EPSG:3857' : null
  const list = s.crs ?? (kind === 'wms' ? undefined : [])
  if (!list || list.includes(mapCrs)) return mapCrs
  // Obiekty wektorowe przeliczamy zawsze; obraz w przeglądarce tylko wtedy, gdy usługa zezwala na CORS.
  const other = list.find((c) => KNOWN_CRS.includes(c))
  return other && (s.cors || appFetch || !isRaster(kind)) ? other : null
}

const CRS_NAMES: Record<string, string> = {
  'EPSG:2176': T('PL-2000 strefa 5'),
  'EPSG:2177': T('PL-2000 strefa 6'),
  'EPSG:2178': T('PL-2000 strefa 7'),
  'EPSG:2179': T('PL-2000 strefa 8'),
  'EPSG:2180': 'PL-1992',
  'EPSG:4326': 'WGS 84',
  'EPSG:4258': 'ETRS89',
  'EPSG:3857': 'Web Mercator',
}
export const crsName = (c: string) => CRS_NAMES[c] ?? c

/** Powód, dla którego usługi nie da się pokazać w układzie mapy; pusty, gdy się da. */
export function unavailable(s: WmsService, mapCrs: string): string {
  if (requestCrs(s, mapCrs)) return ''
  const kind = s.kind ?? 'wms'
  if (kind === 'xyz')
    return T('Kafle XYZ są w układzie Web Mercator, a serwer nie zezwala na ich przeliczenie w przeglądarce (brak CORS). Wersja na komputer je pokaże.')
  const list = (s.crs ?? []).filter((c) => KNOWN_CRS.includes(c))
  if (!list.length)
    return T('Usługa nie udostępnia danych w żadnym z obsługiwanych układów (PL-2000, PL-1992, WGS 84, Web Mercator).')
  return T('Usługa działa tylko w układach: {0}, a serwer nie zezwala na przeliczenie obrazu w przeglądarce (brak CORS). Wersja na komputer ją pokaże.', list.map(crsName).join(', '))
}

/** Grupy w kolejności katalogu. */
export function grouped(list: WmsService[]): [string, WmsService[]][] {
  const out = new Map<string, WmsService[]>()
  for (const s of list) out.set(s.group, [...(out.get(s.group) ?? []), s])
  return [...out]
}
