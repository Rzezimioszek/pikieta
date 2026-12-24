// Lokalizator jak w GK2: adresy z UUG, działki, budynki i jednostki z ULDK, „co tu jest?” w punkcie mapy,
// pole z geometrii, punkt wewnątrz obiektu, współrzędne w kilku układach i historia wyszukiwań.
// Geometria z usług w PL-1992 (EPSG:2180), WKT w kolejności wschód, północ.
import { T } from '../i18n'
import { request } from '../net.svelte'

export type LocateKind = 'address' | 'parcel' | 'building' | 'region' | 'commune' | 'county' | 'voivodeship'

interface KindInfo {
  label: string
  field: string
  example: string
  byId?: string
  byXy?: string
  fields: string[]
}

export const KINDS: Record<LocateKind, KindInfo> = {
  address: { label: T('Adres'), field: T('Miejscowość, ulica i numer'), example: T('np. Kraków, Długa 10 albo Spytkowice 10'), fields: [] },
  parcel: { label: T('Działka'), field: T('Identyfikator albo obręb i numer'), example: T('np. Ryczów 844/34 albo 121806_2.0004.844/34'), byId: 'GetParcelByIdOrNr', byXy: 'GetParcelByXY', fields: ['id', 'voivodeship', 'county', 'commune', 'region', 'parcel'] },
  building: { label: T('Budynek'), field: T('Identyfikator budynku'), example: T('np. 146510_8.0309.11_BUD'), byId: 'GetBuildingById', byXy: 'GetBuildingByXY', fields: ['id', 'function', 'voivodeship', 'county', 'commune', 'region'] },
  region: { label: T('Obręb'), field: T('Nazwa albo identyfikator'), example: T('np. Ryczów albo 121806_2.0004'), byId: 'GetRegionByNameOrId', byXy: 'GetRegionByXY', fields: ['id', 'region', 'commune', 'county', 'voivodeship'] },
  commune: { label: T('Gmina'), field: T('Miejscowość albo identyfikator'), example: T('np. Spytkowice albo 121806_2'), byId: 'GetCommuneById', byXy: 'GetCommuneByXY', fields: ['id', 'commune', 'county', 'voivodeship'] },
  county: { label: T('Powiat'), field: T('Miejscowość albo identyfikator'), example: T('np. Wadowice albo 1218'), byId: 'GetCountyById', byXy: 'GetCountyByXY', fields: ['id', 'county', 'voivodeship'] },
  voivodeship: { label: T('Województwo'), field: T('Nazwa albo identyfikator'), example: T('np. małopolskie albo 12'), byId: 'GetVoivodeshipById', byXy: 'GetVoivodeshipByXY', fields: ['id', 'voivodeship'] },
}
export const KIND_ORDER = Object.keys(KINDS) as LocateKind[]

/** Wynik: adres albo obiekt z granicą. Współrzędne w EPSG:2180, wschód i północ. */
export interface Place {
  kind: LocateKind
  title: string
  place: string
  /** Identyfikator ULDK albo adres. */
  id: string
  /** Pierścienie wieloboków (pierwszy zewnętrzny); pusty dla adresu. */
  polygons: [number, number][][][]
  /** Punkt adresu albo punkt wewnątrz obiektu. */
  at: [number, number] | null
  attrs: Record<string, string>
  /** Odległość od wskazanego miejsca [m] (najbliższy adres). */
  distance?: number
}

const ULDK = 'https://uldk.gugik.gov.pl/'
const UUG = 'https://services.gugik.gov.pl/uug/'

function url(base: string, params: Record<string, string>) {
  const u = new URL(base)
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  return u.toString()
}

/** Pierścienie z WKT (POLYGON, MULTIPOLYGON), bez powtórzonego pierwszego punktu. */
export function polygonsOf(wkt: string): [number, number][][][] {
  const body = wkt.replace(/^SRID=\d+;/i, '').trim()
  const ring = (t: string) => {
    const pts = [...t.matchAll(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)].map((m): [number, number] => [Number(m[1]), Number(m[2])])
    const [a, b] = [pts[0], pts.at(-1)]
    return pts.length > 1 && a[0] === b![0] && a[1] === b![1] ? pts.slice(0, -1) : pts
  }
  const inner = body.slice(body.indexOf('(') + 1, body.lastIndexOf(')'))
  if (/^MULTIPOLYGON/i.test(body)) return inner.split(/\)\)\s*,\s*\(\(/).map((p) => p.split(/\)\s*,\s*\(/).map(ring))
  if (/^POLYGON/i.test(body)) return [inner.split(/\)\s*,\s*\(/).map(ring)]
  return []
}

const shoelace = (r: [number, number][]) => r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2

function inside(r: [number, number][], p: [number, number]) {
  let c = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [a, b] = [r[i], r[j]]
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c
  }
  return c
}

/** Punkt na pewno wewnątrz największego wieloboku: środek ciężkości albo środek najdłuższego odcinka na jego wysokości. */
export function interiorPoint(polygons: [number, number][][][]): [number, number] | null {
  const best = polygons.map((p) => ({ p, a: Math.abs(shoelace(p[0] ?? [])) })).sort((x, y) => y.a - x.a)[0]?.p
  const r = best?.[0]
  if (!r || r.length < 3) return r?.[0] ?? null
  const a = shoelace(r)
  let [cx, cy] = [0, 0]
  r.forEach((p, i) => {
    const q = r[(i + 1) % r.length]
    const k = p[0] * q[1] - q[0] * p[1]
    cx += (p[0] + q[0]) * k
    cy += (p[1] + q[1]) * k
  })
  const c: [number, number] = [cx / (6 * a), cy / (6 * a)]
  const ok = (p: [number, number]) => inside(r, p) && !best!.slice(1).some((h) => inside(h, p))
  if (ok(c)) return c
  // Przecięcia poziomej prostej z bokami: środek najdłuższego odcinka wewnątrz.
  const xs: number[] = []
  for (const ring of best!) {
    for (let i = 0; i < ring.length; i++) {
      const [p, q] = [ring[i], ring[(i + 1) % ring.length]]
      if (p[1] > c[1] !== q[1] > c[1]) xs.push(p[0] + ((c[1] - p[1]) * (q[0] - p[0])) / (q[1] - p[1]))
    }
  }
  xs.sort((x, y) => x - y)
  let pick: [number, number] = r[0]
  let longest = -1
  for (let i = 0; i + 1 < xs.length; i += 2) {
    if (xs[i + 1] - xs[i] > longest) {
      longest = xs[i + 1] - xs[i]
      pick = [(xs[i] + xs[i + 1]) / 2, c[1]]
    }
  }
  return pick
}

/** Pole [m²] z pierścieni: zewnętrzne minus otwory, w układzie, w którym podano współrzędne. */
export const areaOf = (polygons: [number, number][][][]) => polygons.reduce((s, p) => s + p.reduce((t, r, i) => t + (i ? -1 : 1) * Math.abs(shoelace(r)), 0), 0)

function title(kind: LocateKind, a: Record<string, string>): string {
  const id = a.id ?? ''
  switch (kind) {
    case 'parcel':
      return [T('Działka {0}', a.parcel || id.split('.').pop() || id), a.region].filter(Boolean).join(', ')
    case 'building':
      return T('Budynek {0}', (id.split('.').pop() ?? id).replace(/_BUD$/, ''))
    case 'region':
      return T('Obręb {0}', a.region || id)
    case 'commune':
      return T('Gmina {0}', a.commune || id)
    case 'county':
      return a.county || T('Powiat {0}', id)
    default:
      return T('Województwo {0}', a.voivodeship || id)
  }
}

function object(kind: LocateKind, a: Record<string, string>, wkt: string): Place {
  const polygons = polygonsOf(wkt)
  const name = title(kind, a)
  return {
    kind,
    title: name,
    place: [a.commune, a.county, a.voivodeship].filter((x) => x && !name.endsWith(x)).join(', '),
    id: a.id ?? '',
    polygons,
    at: interiorPoint(polygons),
    attrs: a,
  }
}

/** Zapytanie ULDK; `count`: pierwszy wiersz to liczba wyników (wyszukiwanie działek po numerze). */
async function uldk(kind: LocateKind, params: Record<string, string>, count: boolean, signal?: AbortSignal): Promise<Place[]> {
  const k = KINDS[kind]
  const fields = [...k.fields, 'geom_wkt']
  const res = await request(url(ULDK, { ...params, result: fields.join(','), srid: '2180' }), { kind: 'features', service: T('ULDK: lokalizator'), signal })
  if (!res.ok) throw new Error(T('ULDK odpowiedział błędem HTTP {0}.', res.status))
  const lines = res.text.trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const status = lines[0] ?? ''
  if (status.startsWith('-1')) return []
  const n = Number(status)
  if (!Number.isFinite(n) || (count && n === 0) || (!count && n !== 0)) throw new Error(status || T('Pusta odpowiedź usługi ULDK'))
  return lines.slice(1).flatMap((l) => {
    const parts = l.split('|')
    if (parts.length < fields.length) return []
    const a = Object.fromEntries(fields.map((f, i) => [f, parts[i]]))
    const { geom_wkt: wkt, ...attrs } = a
    return [object(kind, attrs, wkt)]
  })
}

const VOIVODESHIPS: Record<string, string> = {
  dolnośląskie: '02', 'kujawsko-pomorskie': '04', lubelskie: '06', lubuskie: '08', łódzkie: '10', małopolskie: '12', mazowieckie: '14', opolskie: '16',
  podkarpackie: '18', podlaskie: '20', pomorskie: '22', śląskie: '24', świętokrzyskie: '26', 'warmińsko-mazurskie': '28', wielkopolskie: '30', zachodniopomorskie: '32',
}
/** Polskie litery bez ogonków: nazwy województw także wpisane bez nich. */
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u0142/g, 'l')
export const voivodeshipCode = (name: string) => Object.entries(VOIVODESHIPS).find(([k]) => plain(k) === plain(name.trim()).replace(/ /g, '-'))?.[1] ?? null

/** Pisownia adresu do UUG: usługa chce przecinka po miejscowości i nie zna numerów lokali. */
export function addressVariants(address: string): string[] {
  const q = address.trim().replace(/\s+/g, ' ')
  if (!q) return []
  const spellings = [q]
  if (!q.includes(',') && /\d/.test(q)) {
    const words = q.split(' ')
    const start = /^\d{2}-\d{3}$/.test(words[0]) ? 2 : 1
    for (let n = start; n <= Math.min(start + 2, words.length - 1); n++) spellings.push(`${words.slice(0, n).join(' ')}, ${words.slice(n).join(' ')}`)
  }
  const flat = /^(.*\d+\s?[A-Za-z]?)\s*(\/|m\.?|lok\.?)\s*\d+[A-Za-z]?$/
  return [...new Set([...spellings, ...spellings.flatMap((s) => (flat.test(s) ? [s.replace(flat, '$1').trim()] : []))])]
}

interface UugRecord {
  city?: string
  street?: string | null
  number?: string | null
  code?: string | null
  voivodeship?: string | null
  county?: string | null
  commune?: string | null
  jednostka?: string | null
  x?: string
  y?: string
  distance?: string
}

async function uug(params: Record<string, string>, signal?: AbortSignal): Promise<Place[]> {
  const res = await request(url(UUG, params), { kind: 'features', service: T('UUG: lokalizator'), signal })
  if (!res.ok) throw new Error(T('UUG odpowiedział błędem HTTP {0}.', res.status))
  let doc: { type?: string; results?: Record<string, UugRecord> | null }
  try {
    doc = JSON.parse(res.text)
  } catch {
    throw new Error(T('Niezrozumiała odpowiedź usługi UUG.'))
  }
  return Object.values(doc.results ?? {}).flatMap((r): Place[] => {
    const [e, n] = [Number(r.x), Number(r.y)]
    if (!r.city || !Number.isFinite(e) || !Number.isFinite(n)) return []
    // „{Polska,mazowieckie,grójecki,"Belsk Duży"}”
    const units = (r.jednostka ?? '').replace(/^\{|\}$/g, '').split(',').map((s) => s.trim().replace(/^"|"$/g, ''))
    const [voiv, county, commune] = units.length === 4 && units[0] === 'Polska' ? units.slice(1) : []
    const street = r.street?.replace(/^ulica /, 'ul. ')
    const kind = doc.type === 'city' ? 'city' : doc.type === 'street' ? 'street' : 'address'
    const name = kind === 'city' ? r.city : kind === 'street' ? `${street}, ${r.city}` : street ? `${street} ${r.number}, ${r.city}` : `${r.city} ${r.number}`
    const where = [r.code, (r.commune ?? commune) && T('gm. {0}', r.commune ?? commune), (r.county ?? county) && T('pow. {0}', r.county ?? county), (r.voivodeship ?? voiv) && T('woj. {0}', r.voivodeship ?? voiv)]
    return [
      {
        kind: 'address',
        title: name,
        place: where.filter(Boolean).join(', '),
        id: name,
        polygons: [],
        at: [e, n],
        attrs: { city: r.city, commune: r.commune ?? commune ?? '', county: r.county ?? county ?? '', voivodeship: r.voivodeship ?? voiv ?? '' },
        ...(r.distance ? { distance: Number(r.distance) } : {}),
      },
    ]
  })
}

/** Adres, ulica albo miejscowość: kolejne zapisy, aż któryś da wynik. */
export async function findAddress(address: string, signal?: AbortSignal): Promise<Place[]> {
  for (const v of addressVariants(address)) {
    const r = await uug({ request: 'GetAddress', address: v }, signal)
    if (r.length) return r
  }
  return []
}

/** Najbliższy adres w promieniu 100 m (ograniczenie usługi). */
export const nearestAddress = (e: number, n: number, signal?: AbortSignal) => uug({ request: 'GetAddressReverse', location: `POINT(${e} ${n})`, srid: '2180' }, signal)

/** Obiekt danego rodzaju w punkcie (EPSG:2180). */
export const objectAt = (kind: LocateKind, e: number, n: number, signal?: AbortSignal) =>
  uldk(kind, { request: KINDS[kind].byXy!, xy: `${e.toFixed(2)},${n.toFixed(2)},2180` }, false, signal)

/** Wyszukiwanie według rodzaju; gminę i powiat także po nazwie miejscowości, województwo po nazwie. */
export async function find(kind: LocateKind, query: string, signal?: AbortSignal): Promise<Place[]> {
  const q = query.trim()
  if (!q) return []
  if (kind === 'address') return findAddress(q, signal)
  const byName = !/^\d/.test(q)
  if (kind === 'voivodeship' && byName) {
    const code = voivodeshipCode(q)
    if (!code) throw new Error(T('Nie ma województwa „{0}”.', q))
    return uldk(kind, { request: KINDS[kind].byId!, id: code }, false, signal)
  }
  if ((kind === 'commune' || kind === 'county') && byName) {
    const towns = await findAddress(q, signal)
    // „Spytkowice” jako gmina: najpierw miejscowości, od których gmina bierze nazwę.
    const seats = kind === 'commune' ? towns.filter((t) => t.attrs.commune?.toLowerCase() === q.toLowerCase()) : []
    const seen = new Set<string>()
    const out: Place[] = []
    for (const t of (seats.length ? seats : towns).slice(0, 6)) {
      for (const o of await objectAt(kind, t.at![0], t.at![1], signal).catch(() => [])) {
        if (!seen.has(o.id)) (seen.add(o.id), out.push(o))
      }
    }
    return out
  }
  return uldk(kind, { request: KINDS[kind].byId!, id: q }, kind === 'parcel', signal)
}

/** „Co tu jest?”: działka, budynek, obręb, jednostki i najbliższy adres w punkcie (EPSG:2180). */
export async function whatIsHere(e: number, n: number, signal?: AbortSignal): Promise<Place[]> {
  const kinds: LocateKind[] = ['parcel', 'building', 'region', 'commune', 'county', 'voivodeship']
  const found = await Promise.all([nearestAddress(e, n, signal).then((a) => a.slice(0, 1)), ...kinds.map((k) => objectAt(k, e, n, signal))].map((p) => p.catch(() => [] as Place[])))
  return found.flat()
}

// --- Historia ---

export interface HistoryEntry {
  kind: LocateKind
  title: string
  place: string
  /** Zapytanie, które da ten wynik ponownie. */
  query: string
}
const KEY = 'pikieta.locate.v1'
function readHistory(): HistoryEntry[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

export const locate = $state({
  kind: 'address' as LocateKind,
  query: '',
  busy: false,
  error: '',
  results: [] as Place[],
  picked: null as Place | null,
  /** Wskazywanie miejsca „co tu jest?” na mapie. */
  picking: false,
  history: readHistory(),
})

export function remember(p: Place) {
  const query = p.kind === 'address' ? p.title : p.id
  const entry: HistoryEntry = { kind: p.kind, title: p.title, place: p.place, query }
  locate.history = [entry, ...locate.history.filter((h) => !(h.kind === entry.kind && h.query === entry.query))].slice(0, 20)
  try {
    localStorage.setItem(KEY, JSON.stringify(locate.history))
  } catch {
    // Historia zostaje do zamknięcia programu.
  }
}
