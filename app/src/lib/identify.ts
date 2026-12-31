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
import { bodyKind, displayable, xmlFeatures } from './infoformat'
import { withParams } from './ogc'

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
  /** WMS: formaty odpowiedzi do wyboru i ten, w którym przyszła. */
  formats?: string[]
  format?: string
  /** Surowa odpowiedź serwera. */
  body?: string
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

/** Gdy opisu usługi nie da się odczytać: formaty, które zna prawie każdy serwer. */
const USUAL = ['text/html', 'text/xml', 'text/plain']

/** Formaty z opisu usługi wbudowanej w katalog (dopiero przy pierwszym kliknięciu). */
const formatsCache = new Map<string, Promise<string[]>>()
/** Formaty GetFeatureInfo, które usługa oferuje, a program umie pokazać. */
export function infoFormats(s: WmsService): Promise<string[]> {
  const usable = (f: string[]) => {
    const out = displayable(f)
    return out.length ? out : USUAL
  }
  if (s.infoFormats) return Promise.resolve(usable(s.infoFormats))
  let p = formatsCache.get(s.url)
  if (!p) {
    p = request(withParams(s.url, { SERVICE: 'WMS', REQUEST: 'GetCapabilities', VERSION: '1.1.1' }), { kind: 'capabilities', service: s.label })
      .then((r) => {
        const doc = new DOMParser().parseFromString(r.text, 'text/xml')
        const gfi = doc.getElementsByTagNameNS('*', 'GetFeatureInfo')[0]
        return usable(gfi ? [...gfi.getElementsByTagNameNS('*', 'Format')].map((f) => f.textContent ?? '') : [])
      })
      .catch(() => (formatsCache.delete(s.url), USUAL))
    formatsCache.set(s.url, p)
  }
  return p
}
/** Serwery, które w tej sesji odmówiły odczytu odpowiedzi z przeglądarki (CORS). */
const closed = new Set<string>()

const emptyText = (t: string) =>
  !t.trim() || /no features|no results|search returned no results|brak (obiektów|danych|wyników)/i.test(t)

/** WMS GetFeatureInfo dla klikniętego miejsca; `wanted`: format wybrany przez użytkownika. */
export async function featureInfo(
  s: WmsService,
  layer: ImageLayer<ImageWMS>,
  coord: number[],
  res: number,
  mapCrs: string,
  signal: AbortSignal,
  wanted?: string,
): Promise<Omit<IdentifyItem, 'id' | 'label'> & { raw?: Feature[] }> {
  const source = layer.getSource()
  if (!source) return { state: 'empty', features: [] }
  const query = (layer.get('query') as string[]).join(',')
  // Styl nie zmienia odpowiedzi, a wydłuża adres.
  const url = (format: string) =>
    source.getFeatureInfoUrl(coord, res, mapCrs, { INFO_FORMAT: format, FEATURE_COUNT: 10, QUERY_LAYERS: query, SLD_BODY: undefined }) ?? ''
  const formats = await infoFormats(s)
  const chosen = wanted && formats.includes(wanted) ? wanted : undefined
  const format = chosen ?? PREFERRED.find((f) => formats.includes(f)) ?? formats[0]
  const base = { state: 'done' as const, features: [] as InfoFeature[], source: 'GetFeatureInfo', formats, format }

  const server = new URL(s.url).host
  let r: Awaited<ReturnType<typeof request>> | null = null
  if (!closed.has(server))
    try {
      r = await request(url(format), { kind: 'info', service: s.label, signal })
    } catch (e) {
      // Część usług bez CORS w katalogu odpowiada jednak na GetFeatureInfo, więc warto spróbować.
      if (signal.aborted || s.cors || nativeHttp) throw e
      closed.add(server)
    }
  if (!r) {
    // Bez CORS strona nie odczyta odpowiedzi: pokazujemy ją w ramce. Ramka wyświetla HTML, XML i tekst.
    const shown = chosen && /^text\//.test(chosen) ? chosen : 'text/html'
    return { ...base, format: shown, formats: formats.filter((f) => f.startsWith('text/')), htmlUrl: url(shown) }
  }
  if (!r.ok) throw new Error(T('Serwer odpowiedział błędem HTTP {0}.', r.status))
  const text = r.text
  if (/ServiceException/.test(text.slice(0, 500))) {
    throw new InfoError(/<ServiceException[^>]*>([\s\S]*?)</.exec(text)?.[1]?.trim() || T('Serwer zgłosił błąd zapytania.'), formats, format)
  }
  const done = { ...base, body: text.slice(0, 100_000) }
  const empty = { ...base, state: 'empty' as const }
  if (!text.trim()) return empty
  const crs = requestCrs(s, mapCrs) ?? mapCrs
  switch (bodyKind(text)) {
    case 'json': {
      let raw: Feature[]
      try {
        raw = new GeoJSON().readFeatures(text, { dataProjection: crs, featureProjection: mapCrs }) as Feature[]
      } catch {
        return { ...done, text: text.trim() }
      }
      return raw.length ? { ...done, features: toInfo(raw), raw } : empty
    }
    case 'html': {
      const body = new DOMParser().parseFromString(text, 'text/html').body?.textContent ?? ''
      return emptyText(body) ? empty : { ...done, html: text }
    }
    case 'xml': {
      const own = /<Attribute\s|<FIELDS\s|<FieldName>/.test(text) ? xmlFeatures(text) : []
      if (own.length) return { ...done, features: own }
      let raw: Feature[] = []
      try {
        raw = new WMSGetFeatureInfo().readFeatures(text) as Feature[]
        if (crs !== mapCrs) for (const f of raw) f.getGeometry()?.transform(crs, mapCrs)
      } catch {
        /* nieznana budowa: niżej odczyt ogólny */
      }
      const features = toInfo(raw)
      if (features.some((f) => f.props.length)) return { ...done, features, raw }
      const rest = xmlFeatures(text)
      return rest.length ? { ...done, features: rest } : empty
    }
    default:
      return emptyText(text) ? empty : { ...done, text: text.trim() }
  }
}

/** Błąd zgłoszony przez serwer; formaty zostają, bo inny może zadziałać. */
export class InfoError extends Error {
  readonly formats: string[]
  readonly format: string
  constructor(message: string, formats: string[], format: string) {
    super(message)
    this.formats = formats
    this.format = format
  }
}
