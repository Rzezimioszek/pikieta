// „Pokaż w portalu” (jak wtyczka QGIS Power Pin): wskazane miejsce otwiera się w Geoportalu,
// Google Maps, StreetView i innych serwisach. Szablony adresów jak w `portals.json` wtyczki.
import { T } from './i18n'
import { nativeHttp } from './net.svelte'
import { notify } from './project.svelte'
import { POLAND } from './poland'
import { transform, transformExtent } from 'ol/proj'

export interface Portal {
  id: string
  name: string
  /** Układ współrzędnych wstawianych do szablonu. */
  crs: 'EPSG:4326' | 'EPSG:2180' | 'EPSG:3857'
  /**
   * Szablon adresu. `{x}` i `{y}` to długość i szerokość (EPSG:4326) albo wschód i północ (układy
   * metryczne); `{xmin}`…`{ymax}` to zasięg widoku, `{zoom}` poziom kafli, `{scale}` mianownik skali,
   * `{angle}` kierunek patrzenia (azymut w stopniach).
   */
  url: string
  /** Portal pokazuje widok z kierunkiem: kierunek wyznacza przeciągnięcie na mapie. */
  angle?: boolean
}

const ALL: Portal[] = [
  { id: 'geoportal', name: T('Geoportal krajowy'), crs: 'EPSG:2180', url: 'https://mapy.geoportal.gov.pl/?bbox={xmin},{ymin},{xmax},{ymax}&variant=KATASTER' },
  { id: 'geoportalgik', name: T('Geoportal: geodezja i kartografia'), crs: 'EPSG:4326', url: 'https://mapy.geoportal.gov.pl/imapnext/imap/index.html?moduleId=modulGiK&mapview={y},{x},{scale}s' },
  { id: 'geoportal2', name: 'Geoportal2', crs: 'EPSG:2180', url: 'https://polska.geoportal2.pl/map/www/mapa.php?CFGF=wms&mylayers=%20OSM%20wmts1:ORTOFOTOMAPA@EPSG:2180%20g1:dzialki%20g1:numery_dzialek%20g1:budynki&bbox={xmin},{ymin},{xmax},{ymax}&markery=0,{x},{y}' },
  { id: 'c-geo', name: 'C-Geoportal', crs: 'EPSG:2180', url: 'https://www.c-geoportal.pl/map?extent={xmin},{ymin},{xmax},{ymax}' },
  { id: 'emapa', name: 'e-mapa', crs: 'EPSG:2180', url: 'https://polska.e-mapa.net?x={x}&y={y}&zoom={zoom}' },
  { id: 'g360', name: 'Geoportal360', crs: 'EPSG:4326', url: 'https://geoportal360.pl/map/#l:{y},{x},{zoom}' },
  { id: 'geologia', name: T('Mapa geologiczna PIG'), crs: 'EPSG:2180', url: 'https://geologia.pgi.gov.pl/wpkg_kartogeo/?center={x},{y},2180&level={zoom}' },
  { id: 'internet.gov', name: 'Internet.gov.pl', crs: 'EPSG:3857', url: 'https://internet.gov.pl/map/?center={x};{y}&zoom={zoom}' },
  { id: 'google', name: 'Google Maps', crs: 'EPSG:4326', url: 'https://www.google.pl/maps/place/{y},{x}/@{y},{x},{zoom}z' },
  { id: 'streetview', name: 'Google StreetView', crs: 'EPSG:4326', angle: true, url: 'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint={y},{x}&heading={angle}&pitch=10&fov=250' },
  { id: 'earth', name: 'Google Earth', crs: 'EPSG:4326', url: 'https://earth.google.com/web/@{y},{x},110a,300d,90y,0h,0t,0r/data=OgMKATA' },
  { id: 'osm', name: 'OpenStreetMap', crs: 'EPSG:4326', url: 'https://www.openstreetmap.org/?mlat={y}&mlon={x}#map={zoom}/{y}/{x}' },
  { id: 'ump', name: 'UMP', crs: 'EPSG:4326', url: 'https://mapa.ump.waw.pl/ump-www/?zoom={zoom}&lat={y}&lon={x}' },
  { id: 'bing', name: 'Bing Maps', crs: 'EPSG:4326', url: 'https://www.bing.com/maps?cp={y}%7E{x}&lvl={zoom}' },
  { id: 'streeteye', name: 'Bing Streetside', crs: 'EPSG:4326', angle: true, url: 'https://bing.com/maps/default.aspx?cp={y}~{x}&style=x&lvl={zoom}&dir={angle}' },
  { id: 'lookmap', name: 'Lookmap', crs: 'EPSG:4326', angle: true, url: 'https://lookmap.eu.pythonanywhere.com/#c=14/{y}/{x}&p={y}/{x}&a={angle}/0' },
  { id: 'apple', name: 'Apple Maps', crs: 'EPSG:4326', url: 'https://beta.maps.apple.com/?ll={y},{x}' },
  { id: 'yandex', name: 'Yandex Maps', crs: 'EPSG:4326', url: 'https://yandex.eu/maps/?ll={x}%2C{y}&z={zoom}' },
]
/** Polskie portale działają tylko w Polsce. */
const POLISH_ONLY = ['geoportal', 'geoportalgik', 'geoportal2', 'c-geo', 'emapa', 'g360', 'geologia', 'internet.gov', 'ump']
export const PORTALS: Portal[] = POLAND ? ALL : ALL.filter((p) => !POLISH_ONLY.includes(p.id))

/** Wskazanie na mapie: współrzędne OpenLayers `[wschód, północ]` w układzie mapy. */
export interface PinPick {
  p0: number[]
  /** Koniec przeciągnięcia (kierunek); równy `p0` przy samym kliknięciu. */
  p1: number[]
  /** Zasięg widoku mapy `[minE, minN, maxE, maxN]`. */
  extent: number[]
  /** Rozdzielczość widoku w metrach na piksel. */
  resolution: number
  crs: string
}

/** Azymut od `p0` do `p1` w stopniach 0–360 (0 na północ); 0 bez przeciągnięcia. */
export function pinAngle(p0: number[], p1: number[]): number {
  const de = p1[0] - p0[0]
  const dn = p1[1] - p0[1]
  if (de === 0 && dn === 0) return 0
  const a = (Math.atan2(de, dn) * 180) / Math.PI
  return a < 0 ? a + 360 : a
}

/** Mianownik skali przy 96 dpi (jak w QGIS). */
export const pinScale = (resolution: number) => resolution * (96 / 0.0254)

/** Poziom kafli z mianownika skali (wzór wtyczki): 0–21. */
export const pinZoom = (scale: number) =>
  scale <= 0 ? 18 : Math.trunc(Math.max(0, Math.min(21, Math.log2(591657550.5 / scale))))

/** Adres portalu dla wskazanego miejsca. */
export function portalUrl(portal: Portal, pick: PinPick): string {
  const deg = portal.crs === 'EPSG:4326'
  const f = (v: number) => (deg ? v.toFixed(7) : v.toFixed(2))
  const [x, y] = transform(pick.p0, pick.crs, portal.crs)
  const [xmin, ymin, xmax, ymax] = transformExtent(pick.extent, pick.crs, portal.crs)
  const scale = pinScale(pick.resolution)
  const values: Record<string, string> = {
    x: f(x),
    y: f(y),
    lon: f(x),
    lat: f(y),
    xmin: f(xmin),
    ymin: f(ymin),
    xmax: f(xmax),
    ymax: f(ymax),
    zoom: String(pinZoom(scale)),
    scale: String(Math.round(scale)),
    angle: pinAngle(pick.p0, pick.p1).toFixed(1),
  }
  return portal.url.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m)
}

// --- Stan narzędzia ---

const KEY = 'pikieta.portal'

const storedPortal = (): string => {
  try {
    const id = localStorage.getItem(KEY)
    if (id && PORTALS.some((p) => p.id === id)) return id
  } catch {
    /* brak localStorage */
  }
  return PORTALS[0].id
}

/** Wybrany portal, włączone narzędzie i ostatni otwarty adres. */
export const pin = $state({ portal: storedPortal(), active: false, lastUrl: '' })

export function choosePortal(id: string) {
  pin.portal = id
  try {
    localStorage.setItem(KEY, id)
  } catch {
    /* brak localStorage */
  }
}

export const currentPortal = () => PORTALS.find((p) => p.id === pin.portal) ?? PORTALS[0]

/** Otwiera adres w przeglądarce systemowej (w aplikacji desktopowej) albo w nowej karcie. */
export async function openExternal(url: string) {
  const { isTauri } = await import('@tauri-apps/api/core')
  if (isTauri()) {
    const { openUrl } = await import('@tauri-apps/plugin-opener')
    await openUrl(url)
  } else {
    window.open(url, '_blank', 'noopener,noreferrer')
  }
}

/** Kliknięcie adresu: w aplikacji otwiera przeglądarkę systemową, na stronie działa sam odnośnik. */
export function followLink(e: MouseEvent, href: string) {
  e.stopPropagation()
  if (!nativeHttp) return
  e.preventDefault()
  openExternal(href).catch((x) => notify(x instanceof Error ? x.message : String(x), 'error'))
}

/**
 * Otwiera punkt (X północ, Y wschód w układzie `crs`) w wybranym portalu (albo w `id`), w skali ok. 1:2000
 * (widok 400 × 300 m wokół punktu, bez kierunku patrzenia).
 */
export function openPointInPortal(x: number, y: number, crs: string, id?: string): Promise<string> {
  const p0 = [y, x]
  const resolution = 0.5
  const pick: PinPick = { p0, p1: p0, extent: [y - 200, x - 150, y + 200, x + 150], resolution, crs }
  const portal = PORTALS.find((q) => q.id === id) ?? currentPortal()
  const url = portalUrl(portal, pick)
  pin.lastUrl = url
  return openExternal(url).then(() => portal.name)
}
