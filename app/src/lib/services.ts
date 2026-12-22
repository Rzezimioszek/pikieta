// Katalog usług WMS (GUGiK i instytucje publikujące przez geoportal.gov.pl): podkłady i nakładki.
// Nazwy warstw, obsługiwane układy i nagłówki CORS sprawdzone w GetCapabilities usług (23.11.2026).

/** Rodzaj usługi: obrazy (WMS, WMTS, kafle XYZ) albo obiekty wektorowe (WFS, OGC API Features). */
export type ServiceKind = 'wms' | 'wmts' | 'xyz' | 'wfs' | 'oapif' | 'mvt' | 'oapim'

export const KIND_LABEL: Record<ServiceKind, string> = {
  wms: 'WMS',
  wmts: 'WMTS',
  xyz: 'Kafle XYZ',
  wfs: 'WFS',
  oapif: 'OGC API Features',
  mvt: 'Kafle wektorowe',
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
  /** WMS: formaty odpowiedzi GetFeatureInfo z opisu usługi. */
  infoFormats?: string[]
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
  /** WFS i OGC API Features: warunki na atrybuty (wszystkie naraz), stosowane na serwerze. */
  where?: Condition[]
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
export const KNOWN_CRS = ['EPSG:2176', 'EPSG:2177', 'EPSG:2178', 'EPSG:2179', 'EPSG:2180', 'EPSG:4326', 'EPSG:3857']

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

const GEO = 'https://mapy.geoportal.gov.pl/wss'
// Usługi integracyjne przekierowują do serwerów powiatów, które zwykle nie wysyłają nagłówków CORS;
// obsługują wszystkie strefy, więc obraz nie wymaga przeliczania.
const INT = 'https://integracja.gugik.gov.pl/cgi-bin'
const GUGIK = '© GUGiK (geoportal.gov.pl)'
const PL1992 = ['EPSG:2180']

/** Podkłady: zawsze jeden pod treścią mapy. */
export const BASEMAPS: WmsService[] = [
  {
    id: 'orto',
    group: 'Ortofotomapa',
    label: 'Ortofotomapa standardowa',
    url: `${GEO}/service/PZGIK/ORTO/WMS/StandardResolution`,
    layers: 'Raster',
    format: 'image/jpeg',
    cors: true,
    attribution: `Ortofotomapa ${GUGIK}`,
  },
  {
    id: 'orto-hd',
    group: 'Ortofotomapa',
    label: 'Ortofotomapa wysokiej rozdzielczości',
    url: `${GEO}/service/PZGIK/ORTO/WMS/HighResolution`,
    layers: 'Raster',
    format: 'image/jpeg',
    crs: PL1992,
    cors: true,
    attribution: `Ortofotomapa ${GUGIK}`,
  },
  {
    id: 'orto-true',
    group: 'Ortofotomapa',
    label: 'Ortofotomapa prawdziwa',
    url: `${GEO}/service/PZGIK/ORTO/WMS/TrueOrtho`,
    layers: 'PrawdziwaOrtofotomapa',
    format: 'image/jpeg',
    crs: PL1992,
    cors: true,
    attribution: `Ortofotomapa prawdziwa ${GUGIK}`,
  },
  {
    id: 'bdot10k',
    group: 'Mapy',
    label: 'BDOT10k',
    url: `${GEO}/service/pub/guest/kompozycja_BDOT10k_WMS/MapServer/WMSServer`,
    layers: '*',
    cors: true,
    attribution: `BDOT10k ${GUGIK}`,
  },
  {
    id: 'bdoo',
    group: 'Mapy',
    label: 'BDOO (mapa ogólnogeograficzna)',
    url: `${GEO}/service/PZGIK/BDOO/WMS/aktualne`,
    layers: '*',
    crs: PL1992,
    cors: true,
    attribution: `BDOO ${GUGIK}`,
  },
  {
    id: 'topo',
    group: 'Mapy',
    label: 'Mapa topograficzna (skany)',
    url: `${GEO}/service/img/guest/TOPO/MapServer/WMSServer`,
    layers: 'Raster',
    format: 'image/jpeg',
    cors: true,
    attribution: `Mapa topograficzna ${GUGIK}`,
  },
  {
    id: 'osm',
    group: 'Mapy',
    label: 'OpenStreetMap',
    url: `${GEO}/ext/OSM/BaseMapWMS`,
    layers: 'MS',
    cors: false,
    attribution: '© autorzy OpenStreetMap',
  },
  {
    id: 'cien',
    group: 'Rzeźba terenu',
    label: 'Cieniowanie NMT',
    url: `${GEO}/service/PZGIK/NMT/GRID1/WMS/ShadedRelief`,
    layers: 'Raster',
    format: 'image/jpeg',
    cors: true,
    attribution: `NMT ${GUGIK}`,
  },
  {
    id: 'hipso',
    group: 'Rzeźba terenu',
    label: 'Hipsometria NMT',
    url: `${GEO}/service/PZGIK/NMT/GRID1/WMS/Hypsometry`,
    layers: 'Raster',
    format: 'image/jpeg',
    cors: true,
    attribution: `NMT ${GUGIK}`,
  },
]

/** Nakładki: dowolnie wiele nad podkładem, pod warstwami GML i punktami. */
export const OVERLAYS: WmsService[] = [
  {
    id: 'kieg',
    group: 'Ewidencja gruntów',
    label: 'Działki, numery, budynki (KIEG)',
    url: `${INT}/KrajowaIntegracjaEwidencjiGruntow`,
    layers: 'dzialki,numery_dzialek,budynki',
    cors: false,
    attribution: `KIEG ${GUGIK}`,
  },
  {
    id: 'kieg-uzytki',
    group: 'Ewidencja gruntów',
    label: 'Użytki i kontury klasyfikacyjne (KIEG)',
    url: `${INT}/KrajowaIntegracjaEwidencjiGruntow`,
    layers: 'uzytki,kontury',
    cors: false,
    attribution: `KIEG ${GUGIK}`,
  },
  {
    id: 'kieg-obreby',
    group: 'Ewidencja gruntów',
    label: 'Granice obrębów (KIEG)',
    url: `${INT}/KrajowaIntegracjaEwidencjiGruntow`,
    layers: 'obreby',
    cors: false,
    attribution: `KIEG ${GUGIK}`,
  },
  {
    id: 'kiut',
    group: 'Uzbrojenie terenu',
    label: 'Sieci uzbrojenia terenu (KIUT)',
    url: `${INT}/KrajowaIntegracjaUzbrojeniaTerenu`,
    layers:
      'przewod_niezidentyfikowany,przewod_specjalny,przewod_telekomunikacyjny,przewod_cieplowniczy,przewod_gazowy,przewod_elektroenergetyczny,przewod_kanalizacyjny,przewod_wodociagowy,przewod_urzadzenia',
    cors: false,
    attribution: `KIUT ${GUGIK}`,
  },
  {
    id: 'kibdot',
    group: 'Obiekty topograficzne',
    label: 'Obiekty topograficzne BDOT500 (KIBDOT)',
    url: `${INT}/KrajowaIntegracjaBazDanychObiektowTopograficznych`,
    layers: 'bdot',
    cors: false,
    attribution: `KIBDOT ${GUGIK}`,
  },
  {
    id: 'osnowa-szcz',
    group: 'Osnowa geodezyjna',
    label: 'Szczegółowa osnowa geodezyjna (KISOG)',
    url: `${INT}/KrajowaIntegracjaSzczegolowychOsnowGeodezyjnych`,
    layers: 'osnowa-XY,osnowa-H,osnowa-XYH,osnowa-',
    cors: false,
    attribution: `KISOG ${GUGIK}`,
  },
  {
    id: 'osnowa-poz',
    group: 'Osnowa geodezyjna',
    label: 'Podstawowa osnowa pozioma',
    url: `${GEO}/service/PZGIK/PodstawowaOsnowaGeodezyjnaPozioma`,
    layers: 'Fundamentalna_pozioma,Bazowa_pozioma,Fudnamentalna_pozioma_etykiety,Bazowa_pozioma_etykiety',
    cors: true,
    attribution: `Osnowa ${GUGIK}`,
  },
  {
    id: 'asg',
    group: 'Osnowa geodezyjna',
    label: 'Stacje ASG-EUPOS',
    url: `${GEO}/service/pub/guest/G2_ASG_EUPOS_WMS/MapServer/WMSServer`,
    layers: '0,1',
    cors: true,
    attribution: `ASG-EUPOS ${GUGIK}`,
  },
  {
    id: 'prg',
    group: 'Granice i adresy',
    label: 'Granice administracyjne (PRG)',
    url: `${GEO}/service/PZGIK/PRG/WMS/AdministrativeBoundaries`,
    layers:
      'A06_Granice_obrebow_ewidencyjnych,A05_Granice_jednostek_ewidencyjnych,A04_Granice_miast,A03_Granice_gmin,A02_Granice_powiatow,A01_Granice_wojewodztw,A00_Granice_panstwa',
    cors: true,
    attribution: `PRG ${GUGIK}`,
  },
  {
    id: 'ogc-adresy',
    kind: 'oapif',
    group: 'Granice i adresy',
    label: 'Punkty adresowe (OGC API, obiekty z atrybutami)',
    url: 'https://ogcapi.geoportal.gov.pl/res/ims/maps/prg_ad/apiFeatures',
    layers: 'PunktAdresowy',
    crs: ['EPSG:4326'],
    cors: true,
    color: '#7c3aed',
    attribution: `PRG ${GUGIK}`,
  },
  {
    id: 'ogc-ulice',
    kind: 'oapif',
    group: 'Granice i adresy',
    label: 'Ulice (OGC API, obiekty z atrybutami)',
    url: 'https://ogcapi.geoportal.gov.pl/res/ims/maps/prg_ad/apiFeatures',
    layers: 'Ulica',
    crs: ['EPSG:4326'],
    cors: true,
    color: '#0891b2',
    attribution: `PRG ${GUGIK}`,
  },
  {
    id: 'rcn-wms',
    group: 'Ceny nieruchomości',
    label: 'Transakcje: działki, budynki, lokale (RCN)',
    url: `${GEO}/service/rcn`,
    layers: 'dzialki,budynki,lokale',
    cors: true,
    attribution: `RCN ${GUGIK}`,
  },
  {
    id: 'kgesut',
    group: 'Uzbrojenie terenu',
    label: 'Hydranty, turbiny, wieże, stacje ładowania (K-GESUT)',
    url: `${GEO}/geosrv/MapServer_KGESUT_WMS/wms`,
    layers: 'hydranty,turbiny_wiatrowe,wieze_telekomunikacyjne,stacje_ladowania',
    crs: PL1992,
    cors: false,
    attribution: `K-GESUT ${GUGIK}`,
  },
  {
    id: 'adresy',
    group: 'Granice i adresy',
    label: 'Ulice i punkty adresowe (KIN)',
    url: `${GEO}/ext/KrajowaIntegracjaNumeracjiAdresowej`,
    layers: 'A08_Ulice,A07_Punkty_adresowe',
    cors: true,
    attribution: `KIN ${GUGIK}`,
  },
  {
    id: 'kimp',
    group: 'Planowanie przestrzenne',
    label: 'Miejscowe plany (KIMP)',
    url: `${GEO}/ext/KrajowaIntegracjaMiejscowychPlanowZagospodarowaniaPrzestrzennego`,
    layers: 'raster,wektor-str,wektor-pow,wektor-lin,wektor-lzb,wektor-pkt,plany_granice',
    crs: PL1992,
    cors: true,
    opacity: 0.75,
    attribution: `KIMP ${GUGIK}`,
  },
  {
    id: 'gdos',
    group: 'Środowisko',
    label: 'Formy ochrony przyrody (GDOŚ)',
    url: 'https://sdi.gdos.gov.pl/wms',
    layers:
      'GDOS:ObszaryChronionegoKrajobrazu,GDOS:ParkiKrajobrazowe,GDOS:ObszarySpecjalnejOchrony,GDOS:SpecjalneObszaryOchrony,GDOS:ParkiNarodowe,GDOS:Rezerwaty,GDOS:ZespolyPrzyrodniczoKrajobrazowe,GDOS:UzytkiEkologiczne,GDOS:StanowiskaDokumentacyjne,GDOS:PomnikiPrzyrody',
    cors: true,
    opacity: 0.7,
    attribution: '© GDOŚ',
  },
  {
    id: 'lpis',
    group: 'Środowisko',
    label: 'Działki referencyjne LPIS (ARiMR)',
    url: `${GEO}/ext/arimr_lpis`,
    layers: '02,04,06,08,10,12,14,16,18,20,22,24,26,28,30,32',
    cors: false,
    attribution: '© ARiMR',
  },
  {
    id: 'rozn-wys',
    group: 'Układy i siatki',
    label: 'Różnice wysokości Kronsztad86 – EVRF2007',
    url: `${GEO}/service/RozniceWysokosci_Kronsztad86_EVRF2007`,
    layers: 'raster,punkty',
    cors: false,
    opacity: 0.6,
    attribution: GUGIK,
  },
  {
    id: 'sekcje2000',
    group: 'Układy i siatki',
    label: 'Sekcje mapy w układzie 2000',
    url: `${GEO}/service/PUWG2000`,
    layers: 'sekcje10000,sekcje5000,sekcje2000,sekcje1000,sekcje500',
    crs: ['EPSG:2178', 'EPSG:2180'],
    cors: false,
    attribution: GUGIK,
  },
  {
    id: 'sekcje1992',
    group: 'Układy i siatki',
    label: 'Sekcje mapy w układzie 1992',
    url: `${GEO}/service/PUWG1992`,
    layers: 'sekcje10000,sekcje5000',
    crs: ['EPSG:2178', 'EPSG:2180'],
    cors: false,
    attribution: GUGIK,
  },
  {
    id: 'sekcje1965',
    group: 'Układy i siatki',
    label: 'Sekcje mapy w układzie 1965',
    url: `${GEO}/service/PUWG1965`,
    layers: 'sekcje10000,sekcje5000,sekcje2000,sekcje1000,sekcje500',
    crs: ['EPSG:2178', 'EPSG:2180'],
    cors: false,
    attribution: GUGIK,
  },
  {
    id: 'strefy2000',
    group: 'Układy i siatki',
    label: 'Strefy układu 2000',
    url: `${GEO}/service/strefy2000`,
    layers: 'strefy2000',
    crs: ['EPSG:2178', 'EPSG:2180'],
    cors: false,
    attribution: GUGIK,
  },
]

export const DEFAULT_BASEMAP = 'orto'

export const findService = (id: string) => BASEMAPS.find((s) => s.id === id) ?? OVERLAYS.find((s) => s.id === id)

/**
 * W jakim układzie pobierać obraz: w układzie mapy, gdy usługa go obsługuje; w innym (z przeliczeniem
 * obrazu), gdy usługa zezwala na CORS; `null`, gdy w tym układzie mapy usługi nie da się pokazać.
 */
export function requestCrs(s: WmsService, mapCrs: string): string | null {
  const kind = s.kind ?? 'wms'
  if (kind === 'xyz') return s.cors ? 'EPSG:3857' : null
  const list = s.crs ?? (kind === 'wms' ? undefined : [])
  if (!list || list.includes(mapCrs)) return mapCrs
  // Obiekty wektorowe przeliczamy zawsze; obraz tylko wtedy, gdy usługa zezwala na CORS.
  const other = list.find((c) => KNOWN_CRS.includes(c))
  return other && (s.cors || !isRaster(kind)) ? other : null
}

const CRS_NAMES: Record<string, string> = {
  'EPSG:2176': 'PL-2000 strefa 5',
  'EPSG:2177': 'PL-2000 strefa 6',
  'EPSG:2178': 'PL-2000 strefa 7',
  'EPSG:2179': 'PL-2000 strefa 8',
  'EPSG:2180': 'PL-1992',
  'EPSG:4326': 'WGS 84',
  'EPSG:3857': 'Web Mercator',
}
export const crsName = (c: string) => CRS_NAMES[c] ?? c

/** Powód, dla którego usługi nie da się pokazać w układzie mapy; pusty, gdy się da. */
export function unavailable(s: WmsService, mapCrs: string): string {
  if (requestCrs(s, mapCrs)) return ''
  const kind = s.kind ?? 'wms'
  if (kind === 'xyz')
    return 'Kafle XYZ są w układzie Web Mercator, a serwer nie zezwala na ich przeliczenie (brak CORS).'
  const list = (s.crs ?? []).filter((c) => KNOWN_CRS.includes(c))
  if (!list.length)
    return 'Usługa nie udostępnia danych w żadnym z obsługiwanych układów (PL-2000, PL-1992, WGS 84, Web Mercator).'
  return `Usługa działa tylko w układach: ${list.map(crsName).join(', ')}, a serwer nie zezwala na przeliczenie obrazu (brak CORS).`
}

/** Grupy w kolejności katalogu. */
export function grouped(list: WmsService[]): [string, WmsService[]][] {
  const out = new Map<string, WmsService[]>()
  for (const s of list) out.set(s.group, [...(out.get(s.group) ?? []), s])
  return [...out]
}
