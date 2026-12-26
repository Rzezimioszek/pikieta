// Informacje o obiektach pod kliknięciem: WMS GetFeatureInfo, obiekty WFS i OGC API Features
// (z mapy albo, gdy nic nie wczytano, zapytaniem GetFeature / items w małym zasięgu wokół kliknięcia).
import { T } from './i18n'
import type Feature from 'ol/Feature'
import GeoJSON from 'ol/format/GeoJSON'
import WMSGetFeatureInfo from 'ol/format/WMSGetFeatureInfo'
import type ImageLayer from 'ol/layer/Image'
import type ImageWMS from 'ol/source/ImageWMS'
import { requestCrs, type WmsService } from './services'
import { nativeHttp, request } from './net.svelte'

export interface InfoFeature {
  title: string
  props: [string, string][]
  /** Obiekt warstwy z pliku (`warstwa:numer`): można go zaznaczyć i pokazać. */
  key?: string
  /** Obiekt usługi wczytany na mapie: z listy wyboru pokazuje swoje atrybuty. */
  over?: { layer: string; id: string }
}

export interface IdentifyItem {
  id: string
  label: string
  state: 'loading' | 'done' | 'empty' | 'error'
  features: InfoFeature[]
  /** Odpowiedź HTML (adres do ramki, gdy serwer nie zezwala na odczyt; inaczej treść). */
  htmlUrl?: string
  html?: string
  text?: string
  error?: string
  /** Lista obiektów do wyboru (kilka pod kliknięciem): bez atrybutów, wybór otwiera właściwości. */
  choose?: boolean
  /** Skąd pochodzą dane, np. „GetFeatureInfo”, „z mapy”, „GetFeature”. */
  source?: string
}

const SKIP = new Set(['geometry', 'the_geom', 'geom', 'wkb_geometry', 'boundedBy', 'bbox', 'shape'])
const TITLE_KEYS = ['godlo', 'GODLO', 'nazwa', 'name', 'NAZWA', 'Name', 'label', 'title', 'numer', 'id', 'ID']

function show(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/** Atrybuty obiektów do tabeli (bez geometrii). */
export function toInfo(features: Feature[]): InfoFeature[] {
  return features.map((f, i) => {
    const props = Object.entries(f.getProperties())
      .filter(([k, v]) => !SKIP.has(k) && !(v && typeof v === 'object' && 'getType' in (v as object)))
      .map(([k, v]) => [k, show(v)] as [string, string])
      // Puste atrybuty tylko zaciemniają tabelę.
      .filter(([, v]) => v.trim() !== '')
    const named = props.find(([p]) => TITLE_KEYS.includes(p)) ?? props.find(([p]) => /nazw|name|numer|ident/i.test(p))
    const title = named ? named[1] : String(f.getId() ?? T('Obiekt {0}', i + 1))
    return { title, props }
  })
}

/** Formaty GetFeatureInfo od najwygodniejszego: dane z geometrią, potem tekst, na końcu HTML. */
const PREFERRED = [
  'application/json',
  'application/geo+json',
  'application/geojson',
  'application/vnd.ogc.gml',
  'application/vnd.ogc.gml/3.1.1',
  'text/xml',
  'text/plain',
  'text/html',
]

/** Formaty z opisu usługi wbudowanej w katalog (dopiero przy pierwszym kliknięciu). */
const formatsCache = new Map<string, Promise<string[]>>()
function catalogFormats(url: string): Promise<string[]> {
  let p = formatsCache.get(url)
  if (!p) {
    p = request(`${url}?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.1.1`, { kind: 'capabilities' })
      .then((r) => r.text)
      .then((t) => {
        const doc = new DOMParser().parseFromString(t, 'text/xml')
        const gfi = doc.getElementsByTagName('GetFeatureInfo')[0]
        return gfi ? [...gfi.getElementsByTagName('Format')].map((f) => f.textContent?.trim() ?? '') : []
      })
      .catch(() => [])
    formatsCache.set(url, p)
  }
  return p
}

const emptyText = (t: string) =>
  !t.trim() || /no features|no results|search returned no results|brak (obiektów|danych|wyników)/i.test(t)

/** WMS GetFeatureInfo dla klikniętego miejsca. */
export async function featureInfo(
  s: WmsService,
  layer: ImageLayer<ImageWMS>,
  coord: number[],
  res: number,
  mapCrs: string,
  signal: AbortSignal,
): Promise<Omit<IdentifyItem, 'id' | 'label'> & { raw?: Feature[] }> {
  const source = layer.getSource()
  if (!source) return { state: 'empty', features: [] }
  const url = (format: string) =>
    source.getFeatureInfoUrl(coord, res, mapCrs, { INFO_FORMAT: format, FEATURE_COUNT: 10 }) ?? ''
  // Bez CORS przeglądarka nie odczyta odpowiedzi: pokazujemy ją w ramce (HTML wyświetla każda usługa).
  // W aplikacji desktopowej zapytanie wysyła Rust, więc CORS nie obowiązuje.
  if (!s.cors && !nativeHttp) return { state: 'done', features: [], htmlUrl: url('text/html'), source: 'GetFeatureInfo' }

  const offered = s.infoFormats ?? (await catalogFormats(s.url))
  const format = PREFERRED.find((f) => offered.includes(f)) ?? (offered.length ? offered[0] : 'text/html')
  const r = await request(url(format), { kind: 'info', service: s.label, signal })
  if (!r.ok) throw new Error(T('Serwer odpowiedział błędem HTTP {0}.', r.status))
  const text = r.text
  if (/ServiceException/.test(text.slice(0, 500))) {
    throw new Error(/<ServiceException[^>]*>([\s\S]*?)</.exec(text)?.[1]?.trim() || T('Serwer zgłosił błąd zapytania.'))
  }
  const crs = requestCrs(s, mapCrs) ?? mapCrs
  let features: Feature[] = []
  if (/json/.test(format)) {
    features = new GeoJSON().readFeatures(text, { dataProjection: crs, featureProjection: mapCrs }) as Feature[]
  } else if (/gml|xml/.test(format)) {
    features = new WMSGetFeatureInfo().readFeatures(text) as Feature[]
    if (crs !== mapCrs) for (const f of features) f.getGeometry()?.transform(crs, mapCrs)
  } else if (format === 'text/plain') {
    return emptyText(text) ? { state: 'empty', features: [] } : { state: 'done', features: [], text: text.trim() }
  } else {
    const body = new DOMParser().parseFromString(text, 'text/html').body?.textContent ?? ''
    return emptyText(body) ? { state: 'empty', features: [] } : { state: 'done', features: [], html: text }
  }
  return {
    state: features.length ? 'done' : 'empty',
    features: toInfo(features),
    raw: features,
    source: 'GetFeatureInfo',
  }
}
