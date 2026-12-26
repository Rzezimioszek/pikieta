// Układy współrzędnych projektu. Polskie są od razu; każdy inny układ płaski EPSG dociąga moduł
// `pikieta-geo-wasm` (ok. 1,9 MB), który podaje opis, przelicza i liczy redukcje. OpenLayers dostaje te same
// przeliczenia, więc mapa, punkty i warstwy trafiają w to samo miejsce.
import { T } from './i18n'
import { addCoordinateTransforms, addProjection, fromLonLat, get as getProjection, Projection, toLonLat } from 'ol/proj'
import { addKnownCrs, KNOWN_CRS } from './services'
import { project, unproject, type Strip } from './tmerc'
import { NORTH_FIRST } from './vectorshared'

type Xy = (c: number[]) => number[]

export interface CrsEntry {
  /** `EPSG:n` */
  code: string
  name: string
  /** Obszar stosowania i jego prostokąt [zachód, południe, wschód, północ] w stopniach. */
  area: string
  bounds: number[] | null
}
interface CrsInfo extends CrsEntry {
  northFirst: boolean
  /** Płaski, w metrach: nadaje się na układ projektu. */
  planar: boolean
}

export const CRS_LIST: { code: string; label: string }[] = [
  { code: 'EPSG:2176', label: T('PL-2000 strefa 5 (15°E)') },
  { code: 'EPSG:2177', label: T('PL-2000 strefa 6 (18°E)') },
  { code: 'EPSG:2178', label: T('PL-2000 strefa 7 (21°E)') },
  { code: 'EPSG:2179', label: T('PL-2000 strefa 8 (24°E)') },
  { code: 'EPSG:2180', label: 'PL-1992' },
]
const POLISH = new Set(CRS_LIST.map((c) => c.code))
/** Układ polski: liczy go rdzeń, a kontrole „czy punkt leży w Polsce” mają sens. */
export const isPolish = (code: string) => POLISH.has(code)

const STRIPS: [string, Strip][] = [15, 18, 21, 24].map((lon, i) => [`EPSG:${2176 + i}`, { lon, scale: 0.999923, east: (5 + i) * 1e6 + 500000, north: 0 }])
STRIPS.push(['EPSG:2180', { lon: 19, scale: 0.9993, east: 500000, north: -5300000 }])
/** Przeliczenia na stopnie i z powrotem; ETRS89 i WGS 84 mają tu te same stopnie. */
const DEGREES = new Map<string, { to: Xy; from: Xy }>([
  ['EPSG:4326', { to: (c) => c.slice(0, 2), from: (c) => c.slice(0, 2) }],
  // Część usług INSPIRE nie zna innego układu.
  ['EPSG:4258', { to: (c) => c.slice(0, 2), from: (c) => c.slice(0, 2) }],
  ['EPSG:3857', { to: (c) => toLonLat(c), from: (c) => fromLonLat(c) }],
  ...STRIPS.map(([code, s]): [string, { to: Xy; from: Xy }] => [code, { to: (c) => unproject(c, s), from: (c) => project(c, s) }]),
])
addProjection(new Projection({ code: 'EPSG:4258', units: 'degrees' }))
for (const [code] of STRIPS) addProjection(new Projection({ code, units: 'm' }))
const known = [...DEGREES]
known.forEach(([a, x], i) => {
  for (const [b, y] of known.slice(i + 1)) {
    // Tę parę OpenLayers zna sam.
    if (a === 'EPSG:4326' && b === 'EPSG:3857') continue
    addCoordinateTransforms(getProjection(a)!, getProjection(b)!, (c) => y.from(x.to(c)), (c) => x.from(y.to(c)))
  }
})

/** Strefy układu 1965 (1–5). */
export const is1965 = (crs: string | number | null) => ['3120', '2172', '2173', '2174', '2175'].includes(String(crs ?? '').replace('EPSG:', ''))

export const epsgOf = (code: string) => Number(code.replace('EPSG:', ''))

type Module = typeof import('./wasm-geo/uklady.js')
let geo: Module | null = null
let loading: Promise<Module> | null = null
/** Siatka korekt układu 1965 dla modułu układów (`correction.svelte.ts`). */
let grid1965: { blob: Blob; etrf89: boolean } | null = null
export async function correctGeo(blob: Blob | null, etrf89: boolean) {
  if (geo) geo.set_correction(blob && new Uint8Array(await blob.arrayBuffer()), etrf89)
  grid1965 = blob && { blob, etrf89 }
}
/** Uwaga do warstwy w układzie 1965 przeliczanej bez siatki; pusta, gdy nie ma o czym mówić. */
export const note1965 = (crs: string | number | null, project: string) =>
  !grid1965 && is1965(crs) && epsgOf(String(crs)) !== epsgOf(project)
    ? T('Warstwa jest w układzie 1965, a jego przeliczenie bez siatki korekt GUGiK ma dokładność ok. 1 m. Siatkę wskażesz na karcie Mapa: Układ współrzędnych, Inny układ, wpisz 1965.')
    : ''
/** Moduł układów, który sprawdza też treść wskazanego pliku. */
export const loadGeo = () => geoModule()

function geoModule(): Promise<Module> {
  loading ??= import('./wasm-geo/uklady.js').then(async (m) => {
    await m.default()
    if (grid1965) m.set_correction(new Uint8Array(await grid1965.blob.arrayBuffer()), grid1965.etrf89)
    return (geo = m)
  })
  // Bez sieci: następna próba pobiera od nowa.
  loading.catch(() => (loading = null))
  return loading
}
/** Moduł układów, gdy jest wczytany (zawsze, gdy projekt jest w układzie spoza polskich). */
export const geoNow = () => geo

/** Układy użyte na tym komputerze: do listy wyboru, zanim wczyta się moduł. */
const RECENT = 'pikieta.crs.v1'
const names = new Map<string, string>()
try {
  for (const c of JSON.parse(localStorage.getItem(RECENT) ?? '[]') as { code: string; label: string }[]) names.set(c.code, c.label)
} catch {
  // Uszkodzony wpis: lista zaczyna się od nowa.
}
/** Obszary stosowania wczytanych układów [zachód, południe, wschód, północ] w stopniach. */
const areas = new Map<string, number[]>()
export const crsArea = (code: string) => areas.get(code) ?? null
export const recentCrs = () => [...names].map(([code, label]) => ({ code, label }))
export const crsLabel = (code: string) => CRS_LIST.find((c) => c.code === code)?.label ?? names.get(code) ?? code

export const searchCrs = async (text: string): Promise<CrsEntry[]> => JSON.parse((await geoModule()).crs_search(text, 60))

/** Udostępnia układ mapie i usługom. Błąd, gdy układu nie ma w bazie albo nie jest płaski w metrach. */
export async function ensureCrs(code: string): Promise<void> {
  if (isPolish(code)) return
  const m = await geoModule()
  const epsg = epsgOf(code)
  const info = JSON.parse(m.crs_info(epsg)) as CrsInfo
  if (!info.planar) throw new Error(T('Układ {0} nie jest płaski w metrach, a w takim prowadzi się projekt.', info.name))
  names.delete(code)
  names.set(code, info.name)
  while (names.size > 8) names.delete(names.keys().next().value!)
  try {
    localStorage.setItem(RECENT, JSON.stringify(recentCrs()))
  } catch {
    // Brak miejsca: układ działa, tylko nie wróci na listę.
  }
  if (KNOWN_CRS.includes(code)) return
  const world = info.bounds
  if (world) areas.set(code, world)
  // Zasięg układu z prostokąta w stopniach: mapa wie, gdzie obraz da się jeszcze przeliczyć.
  let extent: number[] | undefined
  if (world && world[0] < world[2]) {
    const grid: number[] = []
    for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) grid.push(world[0] + ((world[2] - world[0]) * i) / 10, world[1] + ((world[3] - world[1]) * j) / 10)
    const out = m.crs_transform(4326, epsg, new Float64Array(grid))
    const xs = [...out.filter((_, i) => i % 2 === 0)].filter(Number.isFinite)
    const ys = [...out.filter((_, i) => i % 2 === 1)].filter(Number.isFinite)
    if (xs.length && ys.length) extent = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  }
  addProjection(new Projection({ code, units: 'm', axisOrientation: info.northFirst ? 'neu' : 'enu', extent, worldExtent: world ?? undefined }))
  // OpenLayers szuka przeliczenia między parą układów, więc nowy łączy się z każdym już znanym.
  for (const other of KNOWN_CRS) {
    const o = epsgOf(other)
    const one = (from: number, to: number) => (c: number[]) => [...m.crs_transform(from, to, new Float64Array([c[0], c[1]]))]
    addCoordinateTransforms(getProjection(code)!, getProjection(other)!, one(epsg, o), one(o, epsg))
  }
  addKnownCrs(code, info.name)
  if (info.northFirst) NORTH_FIRST.push(code)
}
