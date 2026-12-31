// „Pobierz dane GUGiK” (jak wtyczka QGIS „Pobierz dane GUGiK”): obiekty z usług zbiorczych WFS
// GUGiK dla jednostki (TERYT), widoku mapy albo listy identyfikatorów. Strony odpowiedzi łączone
// w jeden plik GML 3.2, zapisywany na dysk i wczytywany jako warstwa.
//
// Nagłówki CORS (pole `cors`, sprawdzone 22.12.2026) wysyłają EGiB, RCN, skorowidze LIDAR i OGC API;
// pozostałe działają tylko w aplikacji desktopowej i na Androidzie (zapytania wysyła Rust, `net.svelte.ts`). Granice jednostek (TERYT) z ULDK mają CORS.
import { limit } from '../limits'
import { LOCALE, T } from '../i18n'
import { transformExtent } from 'ol/proj'
import { fitTo } from '../layers.svelte'
import { geojson_to_gml } from '../wasm/pikieta.js'
import { Transfer } from '../progress.svelte'
import { NetError, nativeHttp, request, serviceException } from '../net.svelte'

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
  /** Gotowa paczka z opendata GUGiK: plik dla kodu TERYT (powiat, województwo) albo `COUNTRY`; `null`, gdy takiej nie ma. */
  pkg?: (teryt: string) => Package | null
}

/** Kod całego kraju w nazwach plików opendata. */
export const COUNTRY = '0'
const OPEN = 'https://opendata.geoportal.gov.pl'
const B3D = 'https://integracja.gugik.gov.pl/Budynki3D/pobierz.php?plik=powiaty'
const county = (t: string) => (/^\d{4}/.test(t) ? t.slice(0, 4) : null)
const voiv = (t: string) => (/^\d{2}/.test(t) ? t.slice(0, 2) : null)
const OPENDATA = `${OPEN}/InneDane/latest_exports`
const unitName = (code: string) => (code === COUNTRY ? T('cała Polska') : code.length === 4 ? T('powiat {0}', code) : T('województwo {0}', code))
const egibGpkg = (code: string): Package => ({ label: T('Działki i budynki EGiB, {0} (GeoPackage)', unitName(code)), url: `${OPENDATA}/eziudp_wfs/GPKG/${code}.gpkg.zip`, gpkg: true })
const rcnGpkg = (code: string): Package => ({ label: T('Transakcje RCN, {0} (GeoPackage)', unitName(code)), url: `${OPENDATA}/rcn_transakcje_ceny/GPKG/${code}_transakcje_ceny.gpkg.zip`, gpkg: true })
/** Kraj albo województwo; pliki powiatów są tylko w GeoPackage. */
const wide = (t: string) => (t === COUNTRY ? COUNTRY : voiv(t))
const egibParquet = (what: string, label: string) => (t: string): Package | null => {
  const code = wide(t)
  return !code ? null : { label: T('{0} EGiB, {1} (GeoParquet)', label, unitName(code)), url: `${OPENDATA}/eziudp_wfs/PARQUET/${code}_${what}.parquet` }
}
const rcnParquet = (what: string, label: string) => (t: string): Package | null => {
  const code = wide(t)
  return !code ? null : { label: T('{0} RCN, {1} (GeoParquet)', label, unitName(code)), url: `${OPENDATA}/rcn_transakcje_ceny/PARQUET/${code}_transakcje_ceny_${what}.parquet` }
}

export const DATASETS: Dataset[] = [
  { id: 'egib-dz', label: T('Działki'), group: T('EGiB (usługa zbiorcza)'), url: EGIB, layer: 'ms:dzialki', geom: 'geom', idField: 'id_dzialki', cors: true, sort: 'ID_DZIALKI' },
  { id: 'egib-bu', label: T('Budynki'), group: T('EGiB (usługa zbiorcza)'), url: EGIB, layer: 'ms:budynki', geom: 'geom', idField: 'id_budynku', cors: true, sort: 'ID_BUDYNKU' },
  { id: 'rcn-dz', label: T('Transakcje: działki'), group: T('Rejestr cen nieruchomości (RCN)'), url: RCN, layer: 'ms:dzialki', geom: 'GEOMETRIA', cors: true, sort: 'gid' },
  { id: 'rcn-bu', label: T('Transakcje: budynki'), group: T('Rejestr cen nieruchomości (RCN)'), url: RCN, layer: 'ms:budynki', geom: 'GEOMETRIA', cors: true, sort: 'gid' },
  { id: 'rcn-lo', label: T('Transakcje: lokale'), group: T('Rejestr cen nieruchomości (RCN)'), url: RCN, layer: 'ms:lokale', geom: 'GEOMETRIA', cors: true, sort: 'gid' },
  { id: 'prg-a01', label: T('Granice województw'), group: T('Państwowy rejestr granic (PRG)'), url: PRG, layer: 'ms:A01_Granice_wojewodztw', geom: 'msGeometry', sort: 'JPT_KOD_JE' },
  { id: 'prg-a02', label: T('Granice powiatów'), group: T('Państwowy rejestr granic (PRG)'), url: PRG, layer: 'ms:A02_Granice_powiatow', geom: 'msGeometry', sort: 'JPT_KOD_JE' },
  { id: 'prg-a03', label: T('Granice gmin'), group: T('Państwowy rejestr granic (PRG)'), url: PRG, layer: 'ms:A03_Granice_gmin', geom: 'msGeometry', sort: 'JPT_KOD_JE' },
  { id: 'prg-a05', label: T('Granice jednostek ewidencyjnych'), group: T('Państwowy rejestr granic (PRG)'), url: PRG, layer: 'ms:A05_Granice_jednostek_ewidencyjnych', geom: 'msGeometry', sort: 'JPT_KOD_JE' },
  { id: 'prg-a06', label: T('Granice obrębów ewidencyjnych'), group: T('Państwowy rejestr granic (PRG)'), url: PRG, layer: 'ms:A06_Granice_obrebow_ewidencyjnych', geom: 'msGeometry', sort: 'JPT_KOD_JE' },
  { id: 'prng-m1', label: T('Urzędowe nazwy miejscowości'), group: T('Nazwy geograficzne (PRNG)'), url: PRNG, layer: 'ms:M1_UrzedoweNazwyMiejscowosci', geom: 'msGeometry', sort: 'IDIIP' },
  { id: 'prng-m2', label: T('Pozostałe nazwy miejscowości'), group: T('Nazwy geograficzne (PRNG)'), url: PRNG, layer: 'ms:M2_PozostaleNazwyMiejscowosci', geom: 'msGeometry', sort: 'IDIIP' },
  { id: 'prng-o1', label: T('Urzędowe nazwy obiektów fizjograficznych'), group: T('Nazwy geograficzne (PRNG)'), url: PRNG, layer: 'ms:O1_UrzedoweNazwyObiektowFizjograficznych', geom: 'msGeometry', sort: 'IDIIP' },
  { id: 'prng-o2', label: T('Zestandaryzowane nazwy obiektów fizjograficznych'), group: T('Nazwy geograficzne (PRNG)'), url: PRNG, layer: 'ms:O2_ZestandaryzowaneNazwyObiektowFizjograficznych', geom: 'msGeometry', sort: 'IDIIP' },
  { id: 'prng-o3', label: T('Pozostałe nazwy obiektów fizjograficznych'), group: T('Nazwy geograficzne (PRNG)'), url: PRNG, layer: 'ms:O3_PozostaleNazwyObiektowFizjograficznych', geom: 'msGeometry', sort: 'IDIIP' },
  ...(
    [
      ['ogc-adresy', T('Punkty adresowe'), 'prg_ad', 'PunktAdresowy'],
      ['ogc-ulice', T('Ulice'), 'prg_ad', 'Ulica'],
      ['ogc-woj', T('Granice województw'), 'PRG', 'GranicaWojewodztwa'],
      ['ogc-pow', T('Granice powiatów'), 'PRG', 'GranicaPowiatu'],
      ['ogc-gmi', T('Granice gmin'), 'PRG', 'GranicaGminy'],
      ['ogc-je', T('Granice jednostek ewidencyjnych'), 'PRG', 'GranicaJednostkiEwidencyjnej'],
      ['ogc-obr', T('Granice obrębów ewidencyjnych'), 'PRG', 'GranicaObrebuEwidencyjnego'],
      ['ogc-prng', T('Nazwy geograficzne'), 'PRNG', 'NazwaGeograficznaRP'],
    ] as [string, string, string, string][]
  ).map(([id, label, api, collection]) => ({
    id,
    label,
    group: T('Adresy, granice i nazwy (OGC API GUGiK, także w przeglądarce)'),
    url: `${OGC}/${api}/apiFeatures`,
    layer: collection,
    geom: '',
    sort: '',
    cors: true,
    ogc: true,
  })),
  ...(
    [
      ['pkg-bdot-gpkg', T('BDOT10k: powiat albo cała Polska (GeoPackage)'), (t: string) => t === COUNTRY ? { label: T('BDOT10k całej Polski (GeoPackage)'), url: `${OPEN}/bdot10k/schemat2021/GPKG/Polska_GPKG.zip` } : !county(t) ? null : { label: T('BDOT10k powiatu {0} (GeoPackage)', county(t)), url: `${OPEN}/bdot10k/schemat2021/GPKG/${voiv(t)}/${county(t)}_GPKG.zip` }],
      ['pkg-bdot-shp', T('BDOT10k: powiat albo cała Polska (Shapefile)'), (t: string) => t === COUNTRY ? { label: T('BDOT10k całej Polski (Shapefile)'), url: `${OPEN}/bdot10k/schemat2021/SHP/Polska_SHP.zip` } : !county(t) ? null : { label: T('BDOT10k powiatu {0} (Shapefile)', county(t)), url: `${OPEN}/bdot10k/schemat2021/SHP/${voiv(t)}/${county(t)}_SHP.zip` }],
      ['pkg-bdoo', T('BDOO województwa (ogólnogeograficzna)'), (t: string) => !voiv(t) ? null : { label: T('BDOO województwa {0}', voiv(t)), url: `${OPEN}/bdoo/PL.PZGiK.201.${voiv(t)}.zip` }],
      ['pkg-lod1', T('Modele 3D budynków LoD1 powiatu (CityGML)'), (t: string) => !county(t) ? null : { label: T('Budynki 3D LoD1 powiatu {0}', county(t)), url: `${B3D}/lod1/${county(t)}_gml.zip` }],
      ['pkg-lod2', T('Modele 3D budynków LoD2 powiatu (CityGML)'), (t: string) => !county(t) ? null : { label: T('Budynki 3D LoD2 powiatu {0} (10 województw)', county(t)), url: `${B3D}/${county(t)}_gml.zip` }],
      ['pkg-egib', T('EGiB: działki i budynki, powiat albo województwo (GeoPackage)'), (t: string) => { const c = county(t) ?? voiv(t); return c && egibGpkg(c) }],
      ['pkg-egib-dz', T('EGiB: działki, województwo albo cała Polska (GeoParquet)'), egibParquet('dzialki', T('Działki'))],
      ['pkg-egib-bu', T('EGiB: budynki, województwo albo cała Polska (GeoParquet)'), egibParquet('budynki', T('Budynki'))],
      ['pkg-rcn', T('RCN: transakcje, powiat albo województwo (GeoPackage)'), (t: string) => { const c = county(t) ?? voiv(t); return c && rcnGpkg(c) }],
      ['pkg-rcn-dz', T('RCN: działki, województwo albo cała Polska (GeoParquet)'), rcnParquet('dzialki', T('Transakcje: działki'))],
      ['pkg-rcn-bu', T('RCN: budynki, województwo albo cała Polska (GeoParquet)'), rcnParquet('budynki', T('Transakcje: budynki'))],
      ['pkg-rcn-lo', T('RCN: lokale, województwo albo cała Polska (GeoParquet)'), rcnParquet('lokale', T('Transakcje: lokale'))],
      ['pkg-prg', T('PRG: granice jednostek, cała Polska (Shapefile)'), (t: string) => t === COUNTRY ? { label: T('Granice jednostek PRG, cała Polska (Shapefile)'), url: `${OPEN}/prg/granice/00_jednostki_administracyjne.zip` } : null],
      ['pkg-adr', T('PRG: adresy, cała Polska (Shapefile)'), (t: string) => t === COUNTRY ? { label: T('Adresy, ulice i miejscowości PRG, cała Polska (Shapefile)'), url: `${OPEN}/prg/adresy/PunktyAdresowe/POLSKA.zip` } : null],
    ] as [string, string, (t: string) => Package | null][]
  ).map(([id, label, pkg]) => ({ id, label, group: T('Gotowe paczki: powiat, województwo, cała Polska (opendata GUGiK)'), url: '', layer: '', geom: '', sort: '', pkg, cors: true })),
  ...(
    [
      ['nmt-kron', T('NMT 1 m, Kronsztad 86 (GeoTIFF)'), 'NMT/GRID1/WCS/DigitalTerrainModelFormatTIFF', 'DTM_PL-KRON86-NH_TIFF', 'image/tiff', 1],
      ['nmt-evrf', T('NMT 1 m, EVRF2007 (siatka ASCII)'), 'NMT/GRID1/WCS/DigitalTerrainModel', 'DTM_PL-EVRF2007-NH', 'image/x-aaigrid', 1],
      ['nmpt-evrf', T('NMPT 0,5 m, EVRF2007 (siatka ASCII)'), 'NMPT/GRID1/WCS/DigitalSurfaceModel', 'DSM_PL-EVRF2007-NH', 'image/x-aaigrid', 0.5],
      ['nmpt-kron', T('NMPT 0,5 m, Kronsztad 86 (siatka ASCII)'), 'NMPT/GRID1/WCS/DigitalSurfaceModel', 'DSM_PL-KRON86-NH', 'image/x-aaigrid', 0.5],
    ] as [string, string, string, string, string, number][]
  ).map(([id, label, path, coverage, format, cell]) => ({
    id,
    label,
    group: T('Modele wysokościowe (WCS, plik rastrowy)'),
    url: `${PZGIK}/${path}`,
    layer: coverage,
    geom: '',
    sort: '',
    wcs: { coverage, format, cell },
  })),
  ...(
    [
      ['sk-orto', T('Ortofotomapa'), 'ORTO/WFS/Skorowidze', 'gugik:SkorowidzOrtofomapy', [1957, 2026]],
      ['sk-torto', T('Prawdziwa ortofotomapa'), 'ORTO/WFS/SkorowidzPrawdziwejOrtofotomapy', 'gugik:SkorowidzPrawdziwejOrtofomapy', null],
      ['sk-lidar-evrf', 'LIDAR (EVRF2007)', 'DanePomiaroweLidarEVRF2007/WFS/Skorowidze', 'gugik:SkorowidzDanychPomiarowychLIDAR', [2018, 2026], true],
      ['sk-lidar-kron', T('LIDAR (Kronsztad 86)'), 'DanePomiaroweLidarKRON86/WFS/Skorowidze', 'gugik:SkorowidzDanychPomiarowychLIDAR', [2010, 2019], true],
      ['sk-nmt-evrf', T('NMT (EVRF2007)'), 'NumerycznyModelTerenuEVRF2007/WFS/Skorowidze', 'gugik:SkorowidzNMT', [2018, 2026]],
      ['sk-nmt-kron', T('NMT (Kronsztad 86)'), 'NumerycznyModelTerenuKRON86/WFS/Skorowidze', 'gugik:SkorowidzNMT', [2000, 2019]],
      ['sk-nmpt-evrf', T('NMPT (EVRF2007)'), 'NumerycznyModelPokryciaTerenuEVRF2007/WFS/Skorowidze', 'gugik:SkorowidzNMPT', [2019, 2026]],
      ['sk-nmpt-kron', T('NMPT (Kronsztad 86)'), 'NumerycznyModelPokryciaTerenuKRON86/WFS/Skorowidze', 'gugik:SkorowidzNMPT', [2010, 2019]],
    ] as [string, string, string, string, [number, number] | null, boolean?][]
  ).map(([id, label, path, layer, years, cors]) => ({
    id,
    label,
    group: T('Skorowidze arkuszy (pliki do pobrania)'),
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
  /** Gęstość, układ płaski, układ wysokości i data z atrybutów skorowidza. */
  detail: string
  epsg: number | null
  heights: string
}

/** `PL-1992` albo `PL-2000:S7`. */
const sheetEpsg = (s: string): number | null => (/1992/.test(s) ? 2180 : /2000/.test(s) && /S([5-8])/.test(s) ? 2171 + Number(/S([5-8])/.exec(s)![1]) : null)

/** Arkusze chmur punktów w miejscu (EPSG:2180), od najnowszego, ze wszystkich lat obu skorowidzów. */
export async function cloudsAt(e: number, n: number, signal?: AbortSignal): Promise<Sheet[]> {
  const all = await Promise.all(
    ['sk-lidar-evrf', 'sk-lidar-kron'].map(async (id) => {
      const ds = DATASETS.find((d) => d.id === id)!
      const years = await datasetYears(ds)
      const res = await request(
        withQuery(ds.url, { SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: years.map((y) => layerFor(ds, y)).join(','), COUNT: '50', BBOX: `${r2(n - 1)},${r2(e - 1)},${r2(n + 1)},${r2(e + 1)},urn:ogc:def:crs:EPSG::2180` }),
        { kind: 'features', service: `GUGiK: ${ds.label}`, signal },
      )
      if (!res.ok) throw new Error(`GUGiK: HTTP ${res.status}`)
      return sheetsOf(res.text)
    }),
  )
  return all.flat().sort((a, b) => b.year.localeCompare(a.year))
}

/** Arkusze z pobranego GML skorowidza (bez powtórzeń adresów). */
export function sheetsOf(gml: string): Sheet[] {
  const out = new Map<string, Sheet>()
  for (const m of gml.matchAll(/<wfs:member[\s>][\s\S]*?<\/wfs:member>/g)) {
    const v = (f: string) => new RegExp(`<[\\w]+:${f}>([^<]*)<`).exec(m[0])?.[1]?.trim() ?? ''
    const url = decodeAttr(v('url_do_pobrania'))
    if (!url || out.has(url)) continue
    const mb = Number(v('wlk_pliku_mb').replace(',', '.'))
    out.set(url, { godlo: v('godlo'), url, mb: Number.isFinite(mb) && v('wlk_pliku_mb') ? mb : null, year: v('akt_rok'), detail: v('char_przestrz'), epsg: sheetEpsg(v('uklad_xy')), heights: v('uklad_h') })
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
  if (/^\d{2}$/.test(t)) return { request: 'GetVoivodeshipById', kind: T('województwo'), code: t, name: 'voivodeship' }
  if (/^\d{4}$/.test(t)) return { request: 'GetCountyById', kind: 'powiat', code: t, name: 'county' }
  if (/^\d{6}_\d$/.test(t)) return { request: 'GetCommuneById', kind: T('jednostka ewidencyjna'), code: t, name: 'commune' }
  if (/^\d{7}$/.test(t)) return { request: 'GetCommuneById', kind: 'gmina', code: t, name: 'commune' }
  if (/^\d{6}_\d\.\d{4}$/.test(t)) return { request: 'GetRegionById', kind: T('obręb'), code: t, name: 'region' }
  return null
}

export const TERYT_HINT =
  T('Województwo 12, powiat 1209, gmina 1209074, jednostka ewidencyjna 120907_4, obręb 120907_4.0001')

/**
 * Odpowiedź ULDK: pierwszy wiersz `0` (wynik) albo `-1 opis`, potem pola rozdzielone `|`.
 * Rzuca błąd z opisem.
 */
async function uldk(params: Record<string, string>, service: string, signal?: AbortSignal): Promise<string[]> {
  const res = await request(withQuery(ULDK, params), { kind: 'features', service, signal })
  if (!res.ok) throw new Error(T('ULDK odpowiedział błędem HTTP {0}.', res.status))
  const [status, line = ''] = res.text.trim().split(/\r?\n/)
  if (status.trim() !== '0') throw new Error(status.replace(/^-1\s*/, '').trim() || T('brak wyników'))
  return line.split('|')
}

/** Granica jednostki (prostokąt otaczający) i nazwa z ULDK. */
export async function findUnit(teryt: string, signal?: AbortSignal): Promise<Unit> {
  const q = unitQuery(teryt)
  if (!q) throw new Error(T('Nieznany format kodu TERYT. Przykłady: {0}.', TERYT_HINT))
  let f: string[]
  try {
    f = await uldk({ request: q.request, id: q.code, result: `geom_extent,teryt,${q.name}`, srid: '2180' }, T('ULDK: granica jednostki'), signal)
  } catch (e) {
    throw new Error(T('Nie znaleziono jednostki ({0}) o kodzie {1}: {2}.', q.kind, q.code, e instanceof Error ? e.message : String(e)))
  }
  // Zasięg w EPSG:2180: min wschód, min północ, max wschód, max północ.
  const [e0, n0, e1, n1] = (f[0] ?? '').split(',').map(Number)
  if (![e0, n0, e1, n1].every(Number.isFinite)) throw new Error(T('ULDK nie podał zasięgu jednostki {0}.', q.code))
  return { teryt: q.code, kind: q.kind, name: f[2] ?? '', bbox: [n0, e0, n1, e1] }
}

/** Jednostki w punkcie (EPSG:2180, wschód i północ): gmina (TERYT `WWPPGG_R`) z nazwą, powiat, województwo. */
export async function unitsAtPoint(e: number, n: number, signal?: AbortSignal): Promise<{ gmina: string; name: string; powiat: string; wojewodztwo: string }> {
  let f: string[]
  try {
    f = await uldk({ request: 'GetCommuneByXY', xy: `${e.toFixed(2)},${n.toFixed(2)},2180`, result: 'teryt,commune' }, T('ULDK: jednostki w punkcie'), signal)
  } catch (err) {
    throw new Error(T('W tym miejscu nie ma gminy (poza Polską?): {0}.', err instanceof Error ? err.message : String(err)))
  }
  const code = f[0] ?? ''
  if (!/^\d{6}_\d$/.test(code)) throw new Error(T('ULDK nie podał gminy w tym miejscu.'))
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
  /** Liczba wszystkich obiektów, gdy serwer ją podał. */
  of?: number | null
  /** Duży obszar pobierany częściami: gotowe i wszystkie. */
  tiles?: { done: number; of: number }
  features: number
  pages: number
  text: string
}

/** Kolejna porcja obiektów jako osobny dokument GML; zapisuje ją np. GeoPackage na dysku. */
export type Sink = (gml: string, count: number) => Promise<void>

/** Obrys pobranych obiektów do podglądu na mapie: współrzędne wschód, północ w układzie `crs`. */
export interface Outline {
  crs: string
  lines: number[][][]
  points: number[][]
}

const PAGE = 1000
/** Od tylu km² obszar dzieli się na części: daleka strona dużego wyniku kosztuje serwer kilka razy więcej niż pierwsza. */
const TILED_KM2 = 25
/** Bok części [m] i najwięcej części. */
const TILE = 4000
const MAX_TILES = 400
/** Równoległe zapytania o części. */
const AT_ONCE = 4
/** Tyle obiektów zbiera się przed oddaniem porcji do zapisu. */
const FLUSH = 5000
/** Identyfikatory w jednym zapytaniu (filtr OR). */
const ID_BATCH = 50
export const MAX_FEATURES = limit(100_000, 400_000)

function pageFilters(ds: Dataset, area: Area): string[] {
  if (area.kind === 'ids') {
    if (!ds.idField) throw new Error(T('Ten rodzaj danych nie ma identyfikatora do wyszukania.'))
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

/** Prostokąt podzielony na części o boku co najmniej `TILE`. */
export function tilesOf(b: Bbox2180): Bbox2180[] {
  const [h, w] = [b[2] - b[0], b[3] - b[1]]
  const side = Math.max(TILE, Math.sqrt((h * w) / MAX_TILES))
  const [ny, nx] = [Math.ceil(h / side), Math.ceil(w / side)]
  const out: Bbox2180[] = []
  for (let i = 0; i < ny; i++) for (let j = 0; j < nx; j++) out.push([b[0] + (h * i) / ny, b[1] + (w * j) / nx, b[0] + (h * (i + 1)) / ny, b[1] + (w * (j + 1)) / nx])
  return out
}

/** Obrysy z GML usług zbiorczych (EPSG:2180, współrzędne północ, wschód). */
export function outlineOf(gml: string): Outline {
  const out: Outline = { crs: 'EPSG:2180', lines: [], points: [] }
  for (const m of gml.matchAll(/<gml:pos(List)?(?:\s[^>]*?srsDimension="(\d)")?[^>]*>([^<]*)</g)) {
    const v = m[3].trim().split(/\s+/).map(Number)
    const dim = Number(m[2]) || 2
    const line: number[][] = []
    for (let i = 0; i + 1 < v.length; i += dim) line.push([v[i + 1], v[i]])
    if (m[1]) out.lines.push(line)
    else out.points.push(...line)
  }
  return out
}

/** Obrysy obiektów GeoJSON (długość, szerokość). */
function outlineOfJson(features: unknown[]): Outline {
  const out: Outline = { crs: 'EPSG:4326', lines: [], points: [] }
  type Deep = number | Deep[]
  const walk = (c: Deep[]) => {
    if (typeof c[0] === 'number') out.points.push(c as number[])
    else if (Array.isArray(c[0]) && typeof c[0][0] === 'number') out.lines.push(c as number[][])
    else for (const x of c) if (Array.isArray(x)) walk(x)
  }
  for (const f of features as { geometry?: { type: string; coordinates?: Deep[] } }[]) {
    const g = f.geometry
    if (g?.type === 'MultiPoint') out.points.push(...(g.coordinates as number[][]))
    else if (g?.coordinates) walk(g.coordinates)
  }
  return out
}

/** Zbiera porcje i oddaje je po kolei do `sink`, a bez niego trzyma w pamięci do końca. */
class Batch<T> {
  kept: T[] = []
  count = 0
  private waiting = 0
  private queue = Promise.resolve()
  constructor(private write: ((list: T[], count: number) => Promise<void>) | null) {}
  /** Czeka na zapis, gdy uzbiera się porcja: szybka sieć nie wyprzedzi dysku. */
  async add(items: T[], count: number) {
    this.kept.push(...items)
    this.count += count
    this.waiting += count
    if (this.waiting >= FLUSH) await this.flush()
  }
  flush(): Promise<void> {
    if (!this.write) return Promise.resolve()
    const [list, n] = [this.kept, this.waiting]
    this.kept = []
    this.waiting = 0
    if (n) this.queue = this.queue.then(() => this.write!(list, n))
    return this.queue
  }
}

export interface DownloadOptions {
  year?: number | null
  geomOnly?: boolean
  epsg?: number
  /** Porcje do zapisu na bieżąco; wtedy nie ma limitu obiektów, a zwracany `gml` jest pusty. */
  sink?: Sink
  /** Podgląd: obrysy obiektów z każdej odebranej strony. */
  onoutline?: (o: Outline, count: number) => void
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
  })

/** Odpowiedź usługi; `tries` prób, bo przy setkach stron pojedyncze błędy serwera są normalne. */
async function ask(url: string, service: string, signal: AbortSignal, tries: number): Promise<string> {
  for (let k = 1; ; k++) {
    let why: Error
    try {
      const res = await request(url, { kind: 'features', service, signal, onprogress: gugik.transfer.part() })
      if (res.ok) return res.text
      why = new Error(T('Usługa odpowiedziała błędem HTTP {0}. Szczegóły w debugerze usług.', res.status))
      if (res.status < 500 && res.status !== 429) throw why
    } catch (e) {
      if (signal.aborted || !(e instanceof NetError)) throw e
      why = e
    }
    if (k >= tries) throw why
    await sleep(2000 * k, signal)
    signal.throwIfAborted()
  }
}

/** Wykonuje `work` dla wszystkich elementów, po `AT_ONCE` naraz; pierwszy błąd przerywa pozostałe. */
async function pool<T>(list: T[], signal: AbortSignal, work: (item: T, signal: AbortSignal) => Promise<void>) {
  const ctrl = new AbortController()
  const all = ctrl.signal
  const stop = () => ctrl.abort()
  signal.addEventListener('abort', stop)
  gugik.transfer.shared = true
  let next = 0
  let failed: unknown
  const run = async () => {
    while (next < list.length && !all.aborted) {
      try {
        await work(list[next++], all)
      } catch (e) {
        failed ??= e
        stop()
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, run))
  signal.removeEventListener('abort', stop)
  if (failed) throw failed
  signal.throwIfAborted()
}

/** Obiektów na stronę w OGC API GUGiK (serwer i tak zwraca najwyżej 100). */
const OGC_PAGE = 100

type JsonFeature = { id?: string | number }

/**
 * OGC API Features GUGiK dla prostokąta: strony po 100 pobierane równolegle (serwer podaje
 * `numberMatched`; odnośniki `next` wskazują na serwer testowy, więc stronicujemy przez `offset`).
 * Wynik: GML w układzie `epsg` projektu (zamiana przez rdzeń).
 */
async function downloadOgc(ds: Dataset, area: Area, onProgress: (p: Progress) => void, signal: AbortSignal, opts: DownloadOptions) {
  if (area.kind === 'ids') throw new Error(T('Te dane pobiera się dla jednostki, widoku albo prostokąta.'))
  const b = area.kind === 'unit' ? area.unit.bbox : area.bbox
  const [w, s, e, n] = transformExtent([b[1], b[0], b[3], b[2]], 'EPSG:2180', 'EPSG:4326')
  const bbox = [w, s, e, n].map((v) => v.toFixed(6)).join(',')
  const service = `OGC API: ${ds.label}`
  const toGml = (list: JsonFeature[]) => {
    const r = geojson_to_gml(`${ds.layer}.geojson`, JSON.stringify({ type: 'FeatureCollection', features: list }), opts.epsg ?? 2180)
    const gml = r.gml()
    r.free()
    return gml
  }
  const seen = new Set<string | number>()
  const batch = new Batch<JsonFeature>(opts.sink ? (list, count) => opts.sink!(toGml(list), count) : null)
  let pages = 0
  let matched = 0
  const page = async (offset: number, signal: AbortSignal) => {
    const url = withQuery(`${ds.url}/collections/${ds.layer}/items`, { f: 'json', limit: String(OGC_PAGE), offset: String(offset), bbox })
    const got = JSON.parse(await ask(url, service, signal, pages ? 4 : 1)) as { numberMatched?: number; features?: JsonFeature[] }
    if (!pages++) matched = got.numberMatched ?? got.features?.length ?? 0
    // Bez powtórzeń (stronicowanie bez sortowania).
    const fresh = (got.features ?? []).filter((f) => f.id === undefined || (!seen.has(f.id) && (seen.add(f.id), true)))
    opts.onoutline?.(outlineOfJson(fresh), fresh.length)
    await batch.add(fresh, fresh.length)
    const of = opts.sink ? matched : Math.min(matched, MAX_FEATURES)
    onProgress({ features: batch.count, of, pages, text: T('Pobrano {0} z {1} obiektów (stron: {2})…', batch.count.toLocaleString(LOCALE), of.toLocaleString(LOCALE), pages) })
  }
  try {
    await page(0, signal)
    const offsets: number[] = []
    for (let o = OGC_PAGE; o < (opts.sink ? matched : Math.min(matched, MAX_FEATURES)); o += OGC_PAGE) offsets.push(o)
    await pool(offsets, signal, page)
  } finally {
    await batch.flush()
  }
  return { gml: opts.sink ? '' : toGml(batch.kept), count: batch.count, truncated: !opts.sink && matched > MAX_FEATURES }
}

/**
 * Pobiera obiekty strona po stronie i składa jeden dokument GML (`wfs:FeatureCollection`) albo oddaje porcje
 * do `opts.sink`. Bez niego po `MAX_FEATURES` obiektach zatrzymuje się z ostrzeżeniem. Duży obszar pobiera
 * częściami, po kilka naraz. Po przerwaniu albo błędzie do `sink` trafia jeszcze wszystko, co już przyszło.
 */
export async function download(
  ds: Dataset,
  area: Area,
  onProgress: (p: Progress) => void,
  signal: AbortSignal,
  opts: DownloadOptions = {},
): Promise<{ gml: string; count: number; truncated: boolean }> {
  if (ds.ogc) return downloadOgc(ds, area, onProgress, signal, opts)
  let header = ''
  let pages = 0
  let truncated = false
  let matched: number | null = null
  let tiles: { done: number; of: number } | undefined
  const seen = new Set<string>()
  const service = `GUGiK: ${ds.label}${opts.year ? ` ${opts.year}` : ''}`
  const layer = layerFor(ds, opts.year ?? null)
  if (ds.years && !opts.year) throw new Error(T('Wybierz rok skorowidza.'))
  const collection = (parts: string[], count: number) => {
    const opened = header.replace(/numberMatched="[^"]*"/, `numberMatched="${count}"`).replace(/numberReturned="[^"]*"/, `numberReturned="${count}"`)
    return `${opened}${parts.join('\n    ')}\n</wfs:FeatureCollection>\n`
  }
  const batch = new Batch<string>(opts.sink ? (parts, count) => opts.sink!(collection(parts, count), count) : null)

  const report = () => {
    const n = batch.count.toLocaleString(LOCALE)
    onProgress({
      features: batch.count,
      of: matched,
      tiles,
      pages,
      text: tiles ? T('Pobrano {0} obiektów (części obszaru: {1} z {2})…', n, tiles.done, tiles.of) : T('Pobrano {0} obiektów (stron: {1})…', n, pages),
    })
  }
  const urlOf = (f: string) =>
    withQuery(ds.url, {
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
  /** Jedna strona; zwraca adres następnej albo `null`. */
  const page = async (url: string, start: number, signal: AbortSignal): Promise<string | null> => {
    const text = await ask(url, service, signal, pages ? 4 : 1)
    const ex = serviceException(text)
    if (ex) throw new Error(T('Usługa zgłosiła błąd: {0}. Szczegóły w debugerze usług.', ex.text || ex.code))
    if (!/<wfs:FeatureCollection/.test(text)) throw new Error(T('Usługa nie zwróciła kolekcji obiektów GML.'))
    if (!header) {
      header = head(text)
      // Lista identyfikatorów idzie kilkoma zapytaniami, więc liczba z pierwszego nie jest całością.
      const n = Number(/numberMatched="(\d+)"/.exec(header)?.[1])
      if (n && area.kind !== 'ids') matched = opts.sink ? n : Math.min(n, MAX_FEATURES)
    }
    const m = members(text, seen)
    pages++
    if (m.count) {
      opts.onoutline?.(outlineOf(m.body), m.count)
      await batch.add([m.body], m.count)
    }
    report()
    if (!opts.sink && batch.count >= MAX_FEATURES) truncated = true
    if (truncated || m.returned < PAGE) return null
    // Kolejna strona: odnośnik `next` z odpowiedzi albo STARTINDEX, gdy serwer go nie podaje.
    const next = /\snext="([^"]+)"/.exec(text.slice(0, 5000))?.[1]
    return next ? decodeAttr(next) : withQuery(url, { STARTINDEX: String(start + PAGE) })
  }
  const rest = async (from: string | null, start: number, signal: AbortSignal) => {
    for (let url = from; url && !truncated; start += PAGE) url = await page(url, start, signal)
  }

  try {
    for (const f of pageFilters(ds, area)) {
      if (truncated) break
      const next = await page(urlOf(f), 0, signal)
      const bbox = area.kind === 'ids' ? null : area.kind === 'unit' ? area.unit.bbox : area.bbox
      if (next && bbox && bboxArea(bbox) > TILED_KM2) {
        const list = tilesOf(bbox)
        tiles = { done: 0, of: list.length }
        await pool(list, signal, async (b, signal) => {
          if (truncated) return
          const part: Area = area.kind === 'unit' ? { ...area, unit: { ...area.unit, bbox: b } } : { kind: 'rect', bbox: b }
          await rest(urlOf(pageFilters(ds, part)[0]), 0, signal)
          tiles = { done: tiles!.done + 1, of: list.length }
          report()
        })
      } else await rest(next, PAGE, signal)
    }
  } finally {
    await batch.flush()
  }
  if (!header) throw new Error(T('Usługa nie zwróciła odpowiedzi.'))
  return { gml: opts.sink ? '' : collection(batch.kept, batch.count), count: batch.count, truncated }
}

// --- Gotowe paczki opendata.geoportal.gov.pl ---

export interface Package {
  label: string
  url: string
  /** Archiwum z jednym GeoPackage: na komputerze program rozpakowuje je i od razu wczytuje. */
  gpkg?: boolean
  /** Rozmiar i data z nagłówków (desktop), gdy już znane. */
  size?: number
  modified?: string
}

/** Paczka zbioru dla jednostki albo całego kraju (`COUNTRY`). */
export function packageOf(ds: Dataset, teryt: string): Package | null {
  if (ds.pkg) return ds.pkg(teryt)
  return packagesFor(ds, teryt).at(-1) ?? null
}

/**
 * Paczki EGiB i RCN: GeoPackage powiatu i województwa (działki z budynkami, wszystkie transakcje)
 * i GeoParquet jednego zbioru dla województwa albo całego kraju.
 */
export function packagesFor(ds: Dataset, teryt: string): Package[] {
  const t = teryt.trim()
  const [egib, rcn] = [ds.id.startsWith('egib-'), ds.id.startsWith('rcn-')]
  if (!egib && !rcn) return []
  const what = ds.layer.replace(/^ms:/, '')
  const out: (Package | null)[] = []
  if (t !== COUNTRY) for (const code of [county(t), voiv(t)]) if (code) out.push(egib ? egibGpkg(code) : rcnGpkg(code))
  out.push(egib ? egibParquet(what, ds.label)(t) : rcnParquet(what, ds.label)(t))
  return out.filter((p) => p !== null)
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

/** Obrysy już pobranych obiektów na mapie, zanim trafią do warstwy. */
export const preview = new (class {
  list = $state.raw<Outline[]>([])
})()

/** Stan okna pobierania (żyje dłużej niż sam widok). */
export const gugik = $state({
  dataset: 'egib-dz',
  areaKind: 'unit' as 'country' | 'unit' | 'view' | 'rect' | 'ids',
  teryt: '',
  /** Rok skorowidza (warstwy rocznikowe); 0 to najnowszy z arkuszami w obszarze. */
  year: null as number | null,
  geomOnly: false,
  /** Wynik: warstwa w programie bez pliku albo zapis do formatu. */
  output: 'gpkg' as 'temp' | 'gml' | 'gpkg' | 'fgb' | 'geojson' | 'shp' | 'parquet',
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
  transfer: new Transfer(),
  /** Przerwanie trwającego pobierania; działa też po zamknięciu i ponownym otwarciu okna. */
  cancel: null as (() => void) | null,
})
