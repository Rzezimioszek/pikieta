// „Pobierz dane GUGiK” (jak wtyczka QGIS „Pobierz dane GUGiK”): obiekty z usług zbiorczych WFS
// GUGiK dla jednostki (TERYT), widoku mapy albo listy identyfikatorów. Strony odpowiedzi łączone
// w jeden plik GML 3.2, zapisywany na dysk i wczytywany jako warstwa.
//
// Nagłówki CORS (pole `cors`, sprawdzone 22.12.2026) wysyłają EGiB, RCN, skorowidze LIDAR i OGC API;
// pozostałe działają tylko w aplikacji desktopowej i na Androidzie (zapytania wysyła Rust, `net.svelte.ts`). Granice jednostek (TERYT) z ULDK mają CORS.
import { transformExtent } from 'ol/proj'
import { fitTo } from './layers.svelte'
import { convert_layer } from './wasm/pikieta.js'
import { nativeHttp, request, serviceException } from './net.svelte'

export { nativeHttp }

const EGIB = 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/EGIB/WFS/UslugaZbiorcza'
const RCN = 'https://mapy.geoportal.gov.pl/wss/service/rcn'
const PRG = 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/PRG/WFS/AdministrativeBoundaries'
const PRNG = 'https://mapy.geoportal.gov.pl/wss/service/PZGiK/PRNG/WFS/GeographicalNames'
const PZGIK = 'https://mapy.geoportal.gov.pl/wss/service/PZGIK'
const OGC = 'https://ogcapi.geoportal.gov.pl/res/ims/maps'

export interface Dataset {
  id: string
  label: string
  group: string
  url: string
  /** Nazwa warstwy WFS (TYPENAMES). */
  layer: string
  /** Pole geometrii w filtrach przestrzennych. */
  geom: string
  /** Pole identyfikatora: lista identyfikatorów i zawężenie do jednostki (TERYT na początku identyfikatora). */
  idField?: string
  /** Usługa wysyła nagłówki CORS, więc działa też w przeglądarce. */
  cors?: boolean
  /**
   * Pole do SORTBY. Bez stałej kolejności serwer MapServer dzieli wyniki na strony niestabilnie:
   * te same obiekty trafiają na dwie strony, a inne nie trafiają na żadną.
   */
  sort: string
  /**
   * Warstwy rocznikowe (skorowidze): `layer` to przedrostek, do którego dopisywany jest rok.
   * Lata odczytywane z opisu usługi; ten zakres `[od, do]` służy, gdy opisu nie da się pobrać.
   */
  years?: [number, number]
  /** Skorowidz arkuszy: obiekty mają adres pliku do pobrania (`url_do_pobrania`). */
  sheets?: boolean
  /** Model wysokościowy z WCS (zamiast WFS): pokrycie, format pliku i wielkość komórki w metrach. */
  wcs?: { coverage: string; format: string; cell: number }
  /** OGC API Features GUGiK (`url` to adres API, `layer` kolekcja): GeoJSON w CRS84, strony po 100. */
  ogc?: boolean
}

export const DATASETS: Dataset[] = [
  { id: 'egib-dz', label: 'Działki', group: 'EGiB (usługa zbiorcza)', url: EGIB, layer: 'ms:dzialki', geom: 'geom', idField: 'id_dzialki', cors: true, sort: 'ID_DZIALKI' },
  { id: 'egib-bu', label: 'Budynki', group: 'EGiB (usługa zbiorcza)', url: EGIB, layer: 'ms:budynki', geom: 'geom', idField: 'id_budynku', cors: true, sort: 'ID_BUDYNKU' },
  { id: 'rcn-dz', label: 'Transakcje: działki', group: 'Rejestr cen nieruchomości (RCN)', url: RCN, layer: 'ms:dzialki', geom: 'GEOMETRIA', cors: true, sort: 'gid' },
  { id: 'rcn-bu', label: 'Transakcje: budynki', group: 'Rejestr cen nieruchomości (RCN)', url: RCN, layer: 'ms:budynki', geom: 'GEOMETRIA', cors: true, sort: 'gid' },
  { id: 'rcn-lo', label: 'Transakcje: lokale', group: 'Rejestr cen nieruchomości (RCN)', url: RCN, layer: 'ms:lokale', geom: 'GEOMETRIA', cors: true, sort: 'gid' },
  { id: 'prg-a01', label: 'Granice województw', group: 'Państwowy rejestr granic (PRG)', url: PRG, layer: 'ms:A01_Granice_wojewodztw', geom: 'msGeometry', sort: 'JPT_KOD_JE' },
  { id: 'prg-a02', label: 'Granice powiatów', group: 'Państwowy rejestr granic (PRG)', url: PRG, layer: 'ms:A02_Granice_powiatow', geom: 'msGeometry', sort: 'JPT_KOD_JE' },
  { id: 'prg-a03', label: 'Granice gmin', group: 'Państwowy rejestr granic (PRG)', url: PRG, layer: 'ms:A03_Granice_gmin', geom: 'msGeometry', sort: 'JPT_KOD_JE' },
  { id: 'prg-a05', label: 'Granice jednostek ewidencyjnych', group: 'Państwowy rejestr granic (PRG)', url: PRG, layer: 'ms:A05_Granice_jednostek_ewidencyjnych', geom: 'msGeometry', sort: 'JPT_KOD_JE' },
  { id: 'prg-a06', label: 'Granice obrębów ewidencyjnych', group: 'Państwowy rejestr granic (PRG)', url: PRG, layer: 'ms:A06_Granice_obrebow_ewidencyjnych', geom: 'msGeometry', sort: 'JPT_KOD_JE' },
  { id: 'prng-m1', label: 'Urzędowe nazwy miejscowości', group: 'Nazwy geograficzne (PRNG)', url: PRNG, layer: 'ms:M1_UrzedoweNazwyMiejscowosci', geom: 'msGeometry', sort: 'IDIIP' },
  { id: 'prng-m2', label: 'Pozostałe nazwy miejscowości', group: 'Nazwy geograficzne (PRNG)', url: PRNG, layer: 'ms:M2_PozostaleNazwyMiejscowosci', geom: 'msGeometry', sort: 'IDIIP' },
  { id: 'prng-o1', label: 'Urzędowe nazwy obiektów fizjograficznych', group: 'Nazwy geograficzne (PRNG)', url: PRNG, layer: 'ms:O1_UrzedoweNazwyObiektowFizjograficznych', geom: 'msGeometry', sort: 'IDIIP' },
  { id: 'prng-o2', label: 'Zestandaryzowane nazwy obiektów fizjograficznych', group: 'Nazwy geograficzne (PRNG)', url: PRNG, layer: 'ms:O2_ZestandaryzowaneNazwyObiektowFizjograficznych', geom: 'msGeometry', sort: 'IDIIP' },
  { id: 'prng-o3', label: 'Pozostałe nazwy obiektów fizjograficznych', group: 'Nazwy geograficzne (PRNG)', url: PRNG, layer: 'ms:O3_PozostaleNazwyObiektowFizjograficznych', geom: 'msGeometry', sort: 'IDIIP' },
  ...(
    [
      ['ogc-adresy', 'Punkty adresowe', 'prg_ad', 'PunktAdresowy'],
      ['ogc-ulice', 'Ulice', 'prg_ad', 'Ulica'],
      ['ogc-woj', 'Granice województw', 'PRG', 'GranicaWojewodztwa'],
      ['ogc-pow', 'Granice powiatów', 'PRG', 'GranicaPowiatu'],
      ['ogc-gmi', 'Granice gmin', 'PRG', 'GranicaGminy'],
      ['ogc-je', 'Granice jednostek ewidencyjnych', 'PRG', 'GranicaJednostkiEwidencyjnej'],
      ['ogc-obr', 'Granice obrębów ewidencyjnych', 'PRG', 'GranicaObrebuEwidencyjnego'],
      ['ogc-prng', 'Nazwy geograficzne', 'PRNG', 'NazwaGeograficznaRP'],
    ] as [string, string, string, string][]
  ).map(([id, label, api, collection]) => ({
    id,
    label,
    group: 'Adresy, granice i nazwy (OGC API GUGiK, także w przeglądarce)',
    url: `${OGC}/${api}/apiFeatures`,
    layer: collection,
    geom: '',
    sort: '',
    cors: true,
    ogc: true,
  })),
  ...(
    [
      ['nmt-kron', 'NMT 1 m, Kronsztad 86 (GeoTIFF)', 'NMT/GRID1/WCS/DigitalTerrainModelFormatTIFF', 'DTM_PL-KRON86-NH_TIFF', 'image/tiff', 1],
      ['nmt-evrf', 'NMT 1 m, EVRF2007 (siatka ASCII)', 'NMT/GRID1/WCS/DigitalTerrainModel', 'DTM_PL-EVRF2007-NH', 'image/x-aaigrid', 1],
      ['nmpt-evrf', 'NMPT 0,5 m, EVRF2007 (siatka ASCII)', 'NMPT/GRID1/WCS/DigitalSurfaceModel', 'DSM_PL-EVRF2007-NH', 'image/x-aaigrid', 0.5],
      ['nmpt-kron', 'NMPT 0,5 m, Kronsztad 86 (siatka ASCII)', 'NMPT/GRID1/WCS/DigitalSurfaceModel', 'DSM_PL-KRON86-NH', 'image/x-aaigrid', 0.5],
    ] as [string, string, string, string, string, number][]
  ).map(([id, label, path, coverage, format, cell]) => ({
    id,
    label,
    group: 'Modele wysokościowe (WCS, plik rastrowy)',
    url: `${PZGIK}/${path}`,
    layer: coverage,
    geom: '',
    sort: '',
    wcs: { coverage, format, cell },
  })),
  ...(
    [
      ['sk-orto', 'Ortofotomapa', 'ORTO/WFS/Skorowidze', 'gugik:SkorowidzOrtofomapy', [1957, 2026]],
      ['sk-torto', 'Prawdziwa ortofotomapa', 'ORTO/WFS/SkorowidzPrawdziwejOrtofotomapy', 'gugik:SkorowidzPrawdziwejOrtofomapy', null],
      ['sk-lidar-evrf', 'LIDAR (EVRF2007)', 'DanePomiaroweLidarEVRF2007/WFS/Skorowidze', 'gugik:SkorowidzDanychPomiarowychLIDAR', [2018, 2026], true],
      ['sk-lidar-kron', 'LIDAR (Kronsztad 86)', 'DanePomiaroweLidarKRON86/WFS/Skorowidze', 'gugik:SkorowidzDanychPomiarowychLIDAR', [2010, 2019], true],
      ['sk-nmt-evrf', 'NMT (EVRF2007)', 'NumerycznyModelTerenuEVRF2007/WFS/Skorowidze', 'gugik:SkorowidzNMT', [2018, 2026]],
      ['sk-nmt-kron', 'NMT (Kronsztad 86)', 'NumerycznyModelTerenuKRON86/WFS/Skorowidze', 'gugik:SkorowidzNMT', [2000, 2019]],
      ['sk-nmpt-evrf', 'NMPT (EVRF2007)', 'NumerycznyModelPokryciaTerenuEVRF2007/WFS/Skorowidze', 'gugik:SkorowidzNMPT', [2019, 2026]],
      ['sk-nmpt-kron', 'NMPT (Kronsztad 86)', 'NumerycznyModelPokryciaTerenuKRON86/WFS/Skorowidze', 'gugik:SkorowidzNMPT', [2010, 2019]],
    ] as [string, string, string, string, [number, number] | null, boolean?][]
  ).map(([id, label, path, layer, years, cors]) => ({
    id,
    label,
    group: 'Skorowidze arkuszy (pliki do pobrania)',
    url: `${PZGIK}/${path}`,
    layer,
    geom: 'msGeometry',
    sort: 'godlo',
    years: years ?? undefined,
    sheets: true,
    cors,
  })),
]

/** Nazwa warstwy WFS dla roku (warstwy rocznikowe) albo stała. */
export const layerFor = (ds: Dataset, year: number | null) => (ds.years && year ? `${ds.layer}${year}` : ds.layer)

const yearCache = new Map<string, Promise<number[]>>()

/** Lata dostępne w usłudze (od najnowszego), z opisu usługi; przy błędzie zakres z definicji. */
export function datasetYears(ds: Dataset): Promise<number[]> {
  if (!ds.years) return Promise.resolve([])
  const fallback = () => {
    const [a, b] = ds.years!
    return Array.from({ length: b - a + 1 }, (_, i) => b - i)
  }
  let p = yearCache.get(ds.id)
  if (!p) {
    p = (async () => {
      try {
        const res = await request(withQuery(ds.url, { SERVICE: 'WFS', REQUEST: 'GetCapabilities' }), {
          kind: 'capabilities',
          service: `GUGiK: ${ds.label}`,
        })
        const prefix = ds.layer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const years = [...res.text.matchAll(new RegExp(`<Name>${prefix}(\\d{4})</Name>`, 'g'))].map((m) => Number(m[1]))
        return years.length ? [...new Set(years)].sort((a, b) => b - a) : fallback()
      } catch {
        return fallback()
      }
    })()
    yearCache.set(ds.id, p)
  }
  return p
}

/** Arkusz skorowidza z adresem pliku. */
export interface Sheet {
  godlo: string
  url: string
  /** Rozmiar pliku w MB (z atrybutu usługi), gdy podany. */
  mb: number | null
  year: string
}

/** Arkusze z pobranego GML skorowidza (bez powtórzeń adresów). */
export function sheetsOf(gml: string): Sheet[] {
  const out = new Map<string, Sheet>()
  for (const m of gml.matchAll(/<wfs:member[\s>][\s\S]*?<\/wfs:member>/g)) {
    const v = (f: string) => new RegExp(`<[\\w]+:${f}>([^<]*)<`).exec(m[0])?.[1]?.trim() ?? ''
    const url = decodeAttr(v('url_do_pobrania'))
    if (!url || out.has(url)) continue
    const mb = Number(v('wlk_pliku_mb').replace(',', '.'))
    out.set(url, { godlo: v('godlo'), url, mb: Number.isFinite(mb) && v('wlk_pliku_mb') ? mb : null, year: v('akt_rok') })
  }
  return [...out.values()].sort((a, b) => a.godlo.localeCompare(b.godlo))
}

/** Prostokąt w EPSG:2180 w kolejności osi układu: [minN, minE, maxN, maxE]. */
export type Bbox2180 = [number, number, number, number]

const FES = 'xmlns:fes="http://www.opengis.net/fes/2.0"'
const GML = 'xmlns:gml="http://www.opengis.net/gml/3.2"'

const xmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const r2 = (v: number) => (Math.round(v * 100) / 100).toFixed(2)

function bboxCond(geom: string, b: Bbox2180): string {
  return (
    `<fes:BBOX><fes:ValueReference>${geom}</fes:ValueReference>` +
    `<gml:Envelope srsName="EPSG:2180"><gml:lowerCorner>${r2(b[0])} ${r2(b[1])}</gml:lowerCorner>` +
    `<gml:upperCorner>${r2(b[2])} ${r2(b[3])}</gml:upperCorner></gml:Envelope></fes:BBOX>`
  )
}

function idCond(field: string, id: string): string {
  const v = xmlEsc(id.trim())
  return /[*?]/.test(v)
    ? `<fes:PropertyIsLike wildCard="*" singleChar="?" escape="\\"><fes:ValueReference>${field}</fes:ValueReference><fes:Literal>${v}</fes:Literal></fes:PropertyIsLike>`
    : `<fes:PropertyIsEqualTo><fes:ValueReference>${field}</fes:ValueReference><fes:Literal>${v}</fes:Literal></fes:PropertyIsEqualTo>`
}

const filter = (conds: string[]) =>
  `<fes:Filter ${FES} ${GML}>${conds.length > 1 ? `<fes:And>${conds.join('')}</fes:And>` : conds[0]}</fes:Filter>`

/** Widok mapy (OpenLayers `[minE, minN, maxE, maxN]` w układzie mapy) jako prostokąt w EPSG:2180. */
export function viewBbox(extent: number[], crs: string): Bbox2180 {
  const [minE, minN, maxE, maxN] = transformExtent(extent, crs, 'EPSG:2180')
  return [minN, minE, maxN, maxE]
}

/** Pole prostokąta w km². */
export const bboxArea = (b: Bbox2180) => ((b[2] - b[0]) * (b[3] - b[1])) / 1e6

// --- Jednostki (TERYT) ---

export interface Unit {
  teryt: string
  kind: string
  name: string
  bbox: Bbox2180
}

// Jednostki z ULDK (Usługa Lokalizacji Działek Katastralnych GUGiK): granice z PRG, nagłówki CORS,
// więc działa też w przeglądarce. WFS PRG służy tylko do pobierania samych granic jako danych.
const ULDK = 'https://uldk.gugik.gov.pl/'

/** Zapytanie ULDK dla kodu TERYT. ULDK nie ma jednostek ewidencyjnych: dla nich prostokąt całej gminy. */
function unitQuery(teryt: string): { request: string; kind: string; code: string; name: string } | null {
  const t = teryt.trim()
  if (/^\d{2}$/.test(t)) return { request: 'GetVoivodeshipById', kind: 'województwo', code: t, name: 'voivodeship' }
  if (/^\d{4}$/.test(t)) return { request: 'GetCountyById', kind: 'powiat', code: t, name: 'county' }
  if (/^\d{6}_\d$/.test(t)) return { request: 'GetCommuneById', kind: 'jednostka ewidencyjna', code: t, name: 'commune' }
  if (/^\d{7}$/.test(t)) return { request: 'GetCommuneById', kind: 'gmina', code: t, name: 'commune' }
  if (/^\d{6}_\d\.\d{4}$/.test(t)) return { request: 'GetRegionById', kind: 'obręb', code: t, name: 'region' }
  return null
}

export const TERYT_HINT =
  'Województwo 12, powiat 1209, gmina 1209074, jednostka ewidencyjna 120907_4, obręb 120907_4.0001'

/**
 * Odpowiedź ULDK: pierwszy wiersz `0` (wynik) albo `-1 opis`, potem pola rozdzielone `|`.
 * Rzuca błąd z opisem.
 */
async function uldk(params: Record<string, string>, service: string, signal?: AbortSignal): Promise<string[]> {
  const res = await request(withQuery(ULDK, params), { kind: 'features', service, signal })
  if (!res.ok) throw new Error(`ULDK odpowiedział błędem HTTP ${res.status}.`)
  const [status, line = ''] = res.text.trim().split(/\r?\n/)
  if (status.trim() !== '0') throw new Error(status.replace(/^-1\s*/, '').trim() || 'brak wyników')
  return line.split('|')
}

/** Granica jednostki (prostokąt otaczający) i nazwa z ULDK. */
export async function findUnit(teryt: string, signal?: AbortSignal): Promise<Unit> {
  const q = unitQuery(teryt)
  if (!q) throw new Error(`Nieznany format kodu TERYT. Przykłady: ${TERYT_HINT}.`)
  let f: string[]
  try {
    f = await uldk({ request: q.request, id: q.code, result: `geom_extent,teryt,${q.name}`, srid: '2180' }, 'ULDK: granica jednostki', signal)
  } catch (e) {
    throw new Error(`Nie znaleziono jednostki (${q.kind}) o kodzie ${q.code}: ${e instanceof Error ? e.message : String(e)}.`)
  }
  // Zasięg w EPSG:2180: min wschód, min północ, max wschód, max północ.
  const [e0, n0, e1, n1] = (f[0] ?? '').split(',').map(Number)
  if (![e0, n0, e1, n1].every(Number.isFinite)) throw new Error(`ULDK nie podał zasięgu jednostki ${q.code}.`)
  return { teryt: q.code, kind: q.kind, name: f[2] ?? '', bbox: [n0, e0, n1, e1] }
}

/** Jednostki w punkcie (EPSG:2180, wschód i północ): gmina (TERYT `WWPPGG_R`) z nazwą, powiat, województwo. */
export async function unitsAtPoint(e: number, n: number, signal?: AbortSignal): Promise<{ gmina: string; name: string; powiat: string; wojewodztwo: string }> {
  let f: string[]
  try {
    f = await uldk({ request: 'GetCommuneByXY', xy: `${e.toFixed(2)},${n.toFixed(2)},2180`, result: 'teryt,commune' }, 'ULDK: jednostki w punkcie', signal)
  } catch (err) {
    throw new Error(`W tym miejscu nie ma gminy (poza Polską?): ${err instanceof Error ? err.message : String(err)}.`)
  }
  const code = f[0] ?? ''
  if (!/^\d{6}_\d$/.test(code)) throw new Error('ULDK nie podał gminy w tym miejscu.')
  return { gmina: code, name: f[1] ?? '', powiat: code.slice(0, 4), wojewodztwo: code.slice(0, 2) }
}

/** Przybliża mapę do jednostki o kodzie TERYT (prostokąt z ULDK). */
export async function zoomToTeryt(teryt: string, signal?: AbortSignal): Promise<Unit> {
  const u = await findUnit(teryt, signal)
  const [n0, e0, n1, e1] = u.bbox
  fitTo([e0, n0, e1, n1], 'EPSG:2180')
  return u
}

function withQuery(base: string, params: Record<string, string>): string {
  const u = new URL(base)
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  return u.toString()
}

// --- Pobieranie ---

export type Area =
  | { kind: 'unit'; unit: Unit; /** Tylko obiekty z identyfikatorem zaczynającym się od TERYT. */ strict: boolean }
  | { kind: 'view'; bbox: Bbox2180 }
  | { kind: 'rect'; bbox: Bbox2180 }
  | { kind: 'ids'; ids: string[] }

export interface Progress {
  features: number
  pages: number
  text: string
}

const PAGE = 1000
/** Identyfikatory w jednym zapytaniu (filtr OR). */
const ID_BATCH = 50
export const MAX_FEATURES = 100_000

function pageFilters(ds: Dataset, area: Area): string[] {
  if (area.kind === 'ids') {
    if (!ds.idField) throw new Error('Ten rodzaj danych nie ma identyfikatora do wyszukania.')
    const ids = area.ids.map((s) => s.trim()).filter(Boolean)
    const out: string[] = []
    for (let i = 0; i < ids.length; i += ID_BATCH) {
      const part = ids.slice(i, i + ID_BATCH).map((id) => idCond(ds.idField!, id))
      out.push(`<fes:Filter ${FES}>${part.length > 1 ? `<fes:Or>${part.join('')}</fes:Or>` : part[0]}</fes:Filter>`)
    }
    return out
  }
  const bbox = area.kind === 'unit' ? area.unit.bbox : area.bbox
  const conds = [bboxCond(ds.geom, bbox)]
  if (area.kind === 'unit' && area.strict && ds.idField) conds.push(idCond(ds.idField, `${area.unit.teryt}*`))
  return [filter(conds)]
}

/**
 * Elementy `wfs:member` z odpowiedzi bez obiektów już pobranych (po `gml:id`). `returned` to liczba
 * elementów na stronie, potrzebna do rozpoznania ostatniej strony.
 */
function members(text: string, seen: Set<string>): { body: string; count: number; returned: number } {
  const out: string[] = []
  let returned = 0
  for (const m of text.matchAll(/<wfs:member[\s>][\s\S]*?<\/wfs:member>/g)) {
    returned++
    const id = /gml:id="([^"]+)"/.exec(m[0])?.[1]
    if (id) {
      if (seen.has(id)) continue
      seen.add(id)
    }
    out.push(m[0])
  }
  return { body: out.join('\n    '), count: out.length, returned }
}

/** Nagłówek kolekcji z pierwszej strony, bez odnośnika `next`, liczników i zasięgu pierwszej strony. */
function head(text: string): string {
  const first = text.search(/<wfs:member[\s>]/)
  const end = first >= 0 ? first : text.lastIndexOf('</wfs:FeatureCollection>')
  return text
    .slice(0, end)
    .replace(/\s+next="[^"]*"/, '')
    .replace(/\s+previous="[^"]*"/, '')
    .replace(/<wfs:boundedBy>[\s\S]*?<\/wfs:boundedBy>\s*/, '')
}

const decodeAttr = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')

/**
 * Pobiera obiekty strona po stronie i składa jeden dokument GML (`wfs:FeatureCollection`).
 * Zwraca też liczbę obiektów; przy przekroczeniu `MAX_FEATURES` zatrzymuje się z ostrzeżeniem.
 */
/** Obiektów na stronę w OGC API GUGiK (serwer i tak zwraca najwyżej 100). */
const OGC_PAGE = 100

/**
 * OGC API Features GUGiK dla prostokąta: strony po 100 pobierane równolegle (serwer podaje
 * `numberMatched`; odnośniki `next` wskazują na serwer testowy, więc stronicujemy przez `offset`).
 * Wynik: GML w układzie `epsg` projektu (zamiana przez rdzeń).
 */
async function downloadOgc(ds: Dataset, area: Area, onProgress: (p: Progress) => void, signal: AbortSignal, epsg: number) {
  if (area.kind === 'ids') throw new Error('Te dane pobiera się dla jednostki, widoku albo prostokąta.')
  const b = area.kind === 'unit' ? area.unit.bbox : area.bbox
  const [w, s, e, n] = transformExtent([b[1], b[0], b[3], b[2]], 'EPSG:2180', 'EPSG:4326')
  const bbox = [w, s, e, n].map((v) => v.toFixed(6)).join(',')
  const service = `OGC API: ${ds.label}`
  const page = async (offset: number) => {
    const url = withQuery(`${ds.url}/collections/${ds.layer}/items`, { f: 'json', limit: String(OGC_PAGE), offset: String(offset), bbox })
    const res = await request(url, { kind: 'features', service, signal })
    if (!res.ok) throw new Error(`Usługa odpowiedziała błędem HTTP ${res.status}. Szczegóły w debugerze usług.`)
    return JSON.parse(res.text) as { numberMatched?: number; features?: { id?: string | number }[] }
  }
  const first = await page(0)
  const matched = Math.min(first.numberMatched ?? first.features?.length ?? 0, MAX_FEATURES)
  const features = [...(first.features ?? [])]
  const offsets: number[] = []
  for (let o = OGC_PAGE; o < matched; o += OGC_PAGE) offsets.push(o)
  let pages = 1
  onProgress({ features: features.length, pages, text: `Pobrano ${features.length} z ${matched} obiektów…` })
  // Po 6 stron naraz.
  for (let i = 0; i < offsets.length; i += 6) {
    const got = await Promise.all(offsets.slice(i, i + 6).map(page))
    for (const g of got) features.push(...(g.features ?? []))
    pages += got.length
    onProgress({ features: features.length, pages, text: `Pobrano ${features.length.toLocaleString('pl-PL')} z ${matched.toLocaleString('pl-PL')} obiektów (stron: ${pages})…` })
  }
  // Bez powtórzeń (stronicowanie bez sortowania).
  const seen = new Set<string | number>()
  const unique = features.filter((f) => f.id === undefined || (!seen.has(f.id) && (seen.add(f.id), true)))
  const json = JSON.stringify({ type: 'FeatureCollection', features: unique })
  const r = convert_layer(`${ds.layer}.geojson`, new TextEncoder().encode(json), epsg)
  const gml = r.gml()
  r.free()
  return { gml, count: unique.length, truncated: (first.numberMatched ?? 0) > MAX_FEATURES }
}

export async function download(
  ds: Dataset,
  area: Area,
  onProgress: (p: Progress) => void,
  signal: AbortSignal,
  opts: { year?: number | null; geomOnly?: boolean; epsg?: number } = {},
): Promise<{ gml: string; count: number; truncated: boolean }> {
  if (ds.ogc) return downloadOgc(ds, area, onProgress, signal, opts.epsg ?? 2180)
  let header = ''
  const parts: string[] = []
  let count = 0
  let pages = 0
  let truncated = false
  const seen = new Set<string>()
  const service = `GUGiK: ${ds.label}${opts.year ? ` ${opts.year}` : ''}`
  const layer = layerFor(ds, opts.year ?? null)
  if (ds.years && !opts.year) throw new Error('Wybierz rok skorowidza.')

  outer: for (const f of pageFilters(ds, area)) {
    let url: string | null = withQuery(ds.url, {
      SERVICE: 'WFS',
      VERSION: '2.0.0',
      REQUEST: 'GetFeature',
      TYPENAMES: layer,
      COUNT: String(PAGE),
      SORTBY: ds.sort,
      FILTER: f,
      // „Tylko geometria”: bez atrybutów poza identyfikatorem (szybciej, mniejszy plik).
      ...(opts.geomOnly ? { PROPERTYNAME: [ds.geom, ds.idField ?? ds.sort].join(',') } : {}),
    })
    let start = 0
    while (url) {
      const res = await request(url, { kind: 'features', service, signal })
      if (!res.ok) throw new Error(`Usługa odpowiedziała błędem HTTP ${res.status}. Szczegóły w debugerze usług.`)
      const ex = serviceException(res.text)
      if (ex) throw new Error(`Usługa zgłosiła błąd: ${ex.text || ex.code}. Szczegóły w debugerze usług.`)
      if (!/<wfs:FeatureCollection/.test(res.text)) throw new Error('Usługa nie zwróciła kolekcji obiektów GML.')
      if (!header) header = head(res.text)
      const m = members(res.text, seen)
      if (m.count) parts.push(m.body)
      count += m.count
      pages++
      onProgress({ features: count, pages, text: `Pobrano ${count.toLocaleString('pl-PL')} obiektów (stron: ${pages})…` })
      if (count >= MAX_FEATURES) {
        truncated = true
        break outer
      }
      // Kolejna strona: odnośnik `next` z odpowiedzi albo STARTINDEX, gdy serwer go nie podaje.
      const next = /\snext="([^"]+)"/.exec(res.text.slice(0, 5000))?.[1]
      start += PAGE
      url = m.returned < PAGE ? null : next ? decodeAttr(next) : withQuery(url, { STARTINDEX: String(start) })
    }
  }
  if (!header) throw new Error('Usługa nie zwróciła odpowiedzi.')
  const opened = header
    .replace(/numberMatched="[^"]*"/, `numberMatched="${count}"`)
    .replace(/numberReturned="[^"]*"/, `numberReturned="${count}"`)
  const gml = `${opened}${parts.join('\n    ')}\n</wfs:FeatureCollection>\n`
  return { gml, count, truncated }
}

// --- Gotowe paczki opendata.geoportal.gov.pl (jak we wtyczce): tylko pobranie pliku ---

const OPENDATA = 'https://opendata.geoportal.gov.pl/InneDane/latest_exports'

export interface Package {
  label: string
  url: string
  /** Rozmiar i data z nagłówków (desktop), gdy już znane. */
  size?: number
  modified?: string
}

/**
 * Paczki dla danych EGiB i RCN: GeoPackage całego powiatu (z kodu co najmniej 4-cyfrowego) i GeoParquet
 * województwa (z 2 cyfr). Pikieta tych formatów nie czyta; plik pobiera przeglądarka systemowa.
 */
export function packagesFor(ds: Dataset, teryt: string): Package[] {
  const t = teryt.trim()
  const egib = ds.id.startsWith('egib-')
  const rcn = ds.id.startsWith('rcn-')
  if ((!egib && !rcn) || !/^\d{2}/.test(t)) return []
  const what = ds.layer.replace(/^ms:/, '')
  const out: Package[] = []
  if (/^\d{4}/.test(t)) {
    const p = t.slice(0, 4)
    out.push(
      egib
        ? { label: `GeoPackage powiatu ${p} (działki i budynki EGiB)`, url: `${OPENDATA}/eziudp_wfs/GPKG/${p}.gpkg.zip` }
        : { label: `GeoPackage powiatu ${p} (transakcje RCN)`, url: `${OPENDATA}/rcn_transakcje_ceny/GPKG/${p}_transakcje_ceny.gpkg.zip` },
    )
  }
  const w = t.slice(0, 2)
  out.push(
    egib
      ? { label: `GeoParquet województwa ${w} (${ds.label.toLowerCase()})`, url: `${OPENDATA}/eziudp_wfs/PARQUET/${w}_${what}.parquet` }
      : { label: `GeoParquet województwa ${w} (${ds.label.toLowerCase()})`, url: `${OPENDATA}/rcn_transakcje_ceny/PARQUET/${w}_transakcje_ceny_${what}.parquet` },
  )
  return out
}

/** Rozmiar i data paczki (zapytanie HEAD); w przeglądarce bez CORS zostaje bez nich. */
export async function packageInfo(p: Package): Promise<Package> {
  if (!nativeHttp) return p
  try {
    const res = await request(p.url, { kind: 'other', service: 'opendata GUGiK', method: 'HEAD', read: false })
    if (!res.ok) return p
    return { ...p, size: Number(res.headers?.['content-length']) || undefined, modified: res.headers?.['last-modified'] }
  } catch {
    return p
  }
}

/** Zasięg obszaru (jednostka, widok, prostokąt) jako `[minE, minN, maxE, maxN]` w EPSG:2180. */
export function areaExtent(area: Area): number[] | null {
  if (area.kind === 'ids') return null
  return bboxExtent(area.kind === 'unit' ? area.unit.bbox : area.bbox)
}

/** Nazwa pliku do zapisu, np. `egib-dzialki_120907_4.0001.gml`. */
export function suggestedName(ds: Dataset, area: Area, year: number | null = null): string {
  const what = `${ds.id.split('-')[0]}-${layerFor(ds, year).replace(/^\w+:/, '').toLowerCase()}`
  const where =
    area.kind === 'unit' ? area.unit.teryt : area.kind === 'ids' ? `${area.ids.length}-id` : new Date().toISOString().slice(0, 10)
  return `${what}_${where}.gml`.replace(/[\\/:]/g, '_')
}

let viewSource: (() => { extent: number[]; crs: string }) | null = null

/** Skąd brać widok mapy (ustawia `App.svelte` po utworzeniu mapy). */
export function setViewSource(f: typeof viewSource) {
  viewSource = f
}

/** Prostokąt w EPSG:2180 jako zasięg mapy `[minE, minN, maxE, maxN]`. */
export const bboxExtent = (b: Bbox2180) => [b[1], b[0], b[3], b[2]]

let selectionSource: (() => { extent: number[]; crs: string } | null) | null = null

/** Skąd brać zasięg zaznaczonych obiektów GML (ustawia `App.svelte`). */
export function setSelectionSource(f: typeof selectionSource) {
  selectionSource = f
}

/** Prostokąt otaczający zaznaczone obiekty GML w EPSG:2180, z zapasem 1 m. */
export function selectionBbox(): Bbox2180 | null {
  const s = selectionSource?.()
  if (!s) return null
  const [a, b, c, d] = viewBbox(s.extent, s.crs)
  return [a - 1, b - 1, c + 1, d + 1]
}

/** Widok mapy: zasięg `[minE, minN, maxE, maxN]` i układ mapy. */
export const currentView = () => viewSource?.() ?? null

export function currentViewBbox(): Bbox2180 | null {
  const v = viewSource?.()
  return v ? viewBbox(v.extent, v.crs) : null
}

/** Stan okna pobierania (żyje dłużej niż sam widok). */
export const gugik = $state({
  dataset: 'egib-dz',
  areaKind: 'unit' as 'unit' | 'view' | 'rect' | 'ids',
  teryt: '',
  /** Rok skorowidza (warstwy rocznikowe); 0 to najnowszy z arkuszami w obszarze. */
  year: null as number | null,
  geomOnly: false,
  /** Prostokąt narysowany na mapie (EPSG:2180) i stan rysowania. */
  rect: null as Bbox2180 | null,
  drawing: false,
  /** Arkusze z ostatnio pobranego skorowidza. */
  sheets: [] as Sheet[],
  strict: true,
  ids: '',
  busy: false,
  progress: '',
  error: '',
})
