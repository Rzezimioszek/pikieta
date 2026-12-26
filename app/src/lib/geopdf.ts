// Położenie mapy w pliku PDF (ISO 32000-2, 12.10 „Geospatial features”): ramka na stronie (`/VP`) z opisem
// układu i współrzędnymi narożników. Zapis dopisuje je do gotowego pliku, a odczyt szuka ich w cudzym.
import { T } from './i18n'

export interface PdfMap {
  name: string
  /** Ramka na stronie w punktach PDF, od lewego dolnego rogu: `[x0, y0, x1, y1]`. */
  box: [number, number, number, number]
  /** Punkty ramki: ułamki szerokości i wysokości (od lewego dolnego rogu) i miejsce `[szerokość, długość]`. */
  points: { at: [number, number]; geo: [number, number] }[]
  epsg: number | null
  /** Nazwa punktu odniesienia spoza ETRS89 i WGS 84: współrzędne mogą być przesunięte o wiele metrów. */
  datum?: string
}

// --- Obiekty PDF ---

class Ref {
  readonly ref: number
  // Odróżnia odwołanie od słownika z polem `ref`.
  protected readonly kind = 'ref'
  constructor(ref: number) {
    this.ref = ref
  }
}
type Dict = { [k: string]: Value }
type Value = number | string | boolean | null | Ref | Value[] | Dict
const isRef = (v: Value | undefined): v is Ref => v instanceof Ref
const isDict = (v: Value | undefined): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Ref)

/** Nazwy mają na początku `/`, żeby odróżnić je od tekstów. */
class Reader {
  private readonly s: string
  at: number
  constructor(s: string, at: number) {
    this.s = s
    this.at = at
  }
  private skip() {
    for (;;) {
      while (/[\0\t\n\f\r ]/.test(this.s[this.at] ?? '')) this.at++
      if (this.s[this.at] !== '%') return
      while (this.at < this.s.length && !/[\r\n]/.test(this.s[this.at])) this.at++
    }
  }
  value(depth = 0): Value {
    if (depth > 60) throw new Error('PDF')
    this.skip()
    const { s } = this
    const c = s[this.at]
    if (c === '<' && s[this.at + 1] === '<') {
      this.at += 2
      const d: Dict = {}
      for (;;) {
        this.skip()
        if (s.startsWith('>>', this.at)) return ((this.at += 2), d)
        const k = this.value(depth + 1)
        if (typeof k !== 'string' || k[0] !== '/') throw new Error('PDF')
        d[k.slice(1)] = this.value(depth + 1)
      }
    }
    if (c === '[') {
      this.at++
      const a: Value[] = []
      for (;;) {
        this.skip()
        if (s[this.at] === ']') return (this.at++, a)
        a.push(this.value(depth + 1))
      }
    }
    if (c === '(') return this.text()
    if (c === '<') {
      const end = s.indexOf('>', this.at)
      if (end < 0) throw new Error('PDF')
      const hex = s.slice(this.at + 1, end).replace(/\s/g, '')
      this.at = end + 1
      return hex.replace(/..?/g, (h) => String.fromCharCode(parseInt(h.padEnd(2, '0'), 16)))
    }
    // Lepkie wyrażenie: bez kopiowania reszty pliku przy każdym słowie.
    const word = /\/[^\0\t\n\f\r ()<>[\]{}/%]*|[^\0\t\n\f\r ()<>[\]{}/%]+/y
    word.lastIndex = this.at
    const w = word.exec(s)?.[0]
    if (!w) throw new Error('PDF')
    this.at += w.length
    if (w[0] === '/') return w.replace(/#([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    if (w === 'true' || w === 'false') return w === 'true'
    if (w === 'null') return null
    const n = Number(w)
    if (!Number.isFinite(n)) throw new Error('PDF')
    const ref = /[\0\t\n\f\r ]+\d+[\0\t\n\f\r ]+R(?![A-Za-z0-9])/y
    ref.lastIndex = this.at
    const r = Number.isInteger(n) && ref.exec(s)?.[0]
    return r ? ((this.at += r.length), new Ref(n)) : n
  }
  private text(): string {
    let out = ''
    let open = 0
    for (this.at++; this.at < this.s.length; this.at++) {
      const c = this.s[this.at]
      if (c === '\\') {
        const oct = /^[0-7]{1,3}/.exec(this.s.slice(this.at + 1, this.at + 4))?.[0]
        out += oct ? String.fromCharCode(parseInt(oct, 8)) : (({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '\n': '', '\r': '' }) as Record<string, string>)[this.s[this.at + 1]] ?? this.s[this.at + 1]
        this.at += oct?.length ?? 1
      } else if (c === ')' && open-- === 0) return (this.at++, out)
      else {
        if (c === '(') open++
        out += c
      }
    }
    throw new Error('PDF')
  }
}

/** Bajty jako tekst, w którym każdy znak to jeden bajt. */
function latin(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768))
  return s
}
const bytesOf = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
async function inflate(b: Uint8Array): Promise<Uint8Array> {
  const out = new Blob([b as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'))
  return new Uint8Array(await new Response(out).arrayBuffer())
}

/**
 * Wszystkie obiekty pliku według numeru; przy powtórzonych liczy się ostatni zapis. Obiekty znajduje przegląd całego
 * pliku, a nie spis: działa też dla plików ze spisem uszkodzonym albo spakowanym.
 */
async function objects(s: string): Promise<Map<number, Dict>> {
  const out = new Map<number, Dict>()
  const packed: { dict: Dict; from: number }[] = []
  for (const m of s.matchAll(/(?<![0-9])(\d{1,8})[\t\n\f\r ]+\d{1,5}[\t\n\f\r ]+obj(?![A-Za-z])/g)) {
    const r = new Reader(s, m.index + m[0].length)
    try {
      const v = r.value()
      if (!isDict(v)) continue
      out.set(Number(m[1]), v)
      const body = /[\0\t\n\f\r ]*stream(\r\n|\n|\r)/y
      body.lastIndex = r.at
      if (v.Type === '/ObjStm' && body.exec(s)) packed.push({ dict: v, from: body.lastIndex })
    } catch {
      // Przypadkowe bajty podobne do początku obiektu albo obiekt, którego nie potrzebujemy.
    }
  }
  for (const { dict, from } of packed) {
    const len = isRef(dict.Length) ? NaN : Number(dict.Length)
    const end = Number.isFinite(len) ? from + len : s.indexOf('endstream', from)
    try {
      const raw = bytesOf(s.slice(from, end))
      const text = latin(dict.Filter ? await inflate(raw) : raw)
      const [n, first] = [Number(dict.N), Number(dict.First)]
      const head = text.slice(0, first).trim().split(/\s+/).map(Number)
      for (let i = 0; i < n; i++) {
        const v = new Reader(text, first + head[2 * i + 1]).value()
        // Obiekt zapisany osobno jest nowszą wersją spakowanego.
        if (isDict(v) && !out.has(head[2 * i])) out.set(head[2 * i], v)
      }
    } catch {
      // Inny sposób pakowania: tych obiektów nie będzie.
    }
  }
  return out
}

/** Obiekty stron w kolejności z dokumentu. */
function pages(all: Map<number, Dict>): { id: number; dict: Dict }[] {
  const roots = [...all.values()].filter((d) => d.Type === '/Catalog' && isRef(d.Pages))
  const out: { id: number; dict: Dict }[] = []
  const seen = new Set<number>()
  const walk = (v: Value | undefined) => {
    if (!isRef(v) || seen.has(v.ref)) return
    seen.add(v.ref)
    const d = all.get(v.ref)
    if (!d) return
    if (Array.isArray(d.Kids)) d.Kids.forEach(walk)
    else if (d.Type === '/Page') out.push({ id: v.ref, dict: d })
  }
  walk(roots.at(-1)?.Pages)
  return out
}

// --- Odczyt ---

/** Tekst PDF: UTF-16 ze znacznikiem albo pojedyncze bajty. */
const textOf = (s: string) => (s.startsWith('\u00fe\u00ff') ? new TextDecoder('utf-16be').decode(bytesOf(s.slice(2))) : s)

/** Mapy z położeniem na każdej stronie pliku. */
export async function readMaps(data: Uint8Array): Promise<PdfMap[][]> {
  const s = latin(data)
  // Bez tego słowa w pliku i bez spakowanych obiektów nie ma czego szukać.
  if (!/\/(Measure|ObjStm)/.test(s) || /\/Encrypt\s/.test(s.slice(-4096))) return []
  const all = await objects(s)
  const get = (v: Value | undefined): Value | undefined => (isRef(v) ? all.get(v.ref) : v)
  const nums = (v: Value | undefined): number[] => {
    const a = get(v)
    return Array.isArray(a) ? a.map((x) => Number(x)) : []
  }
  return pages(all).map(({ dict }) => {
    const list = get(dict.VP)
    if (!Array.isArray(list)) return []
    return list.flatMap((v): PdfMap[] => {
      const vp = get(v)
      const measure = isDict(vp) ? get(vp.Measure) : undefined
      if (!isDict(vp) || !isDict(measure) || measure.Subtype !== '/GEO') return []
      const b = nums(vp.BBox)
      const [geo, local] = [nums(measure.GPTS), nums(measure.LPTS)]
      const at = local.length === geo.length ? local : [0, 0, 0, 1, 1, 1, 1, 0]
      const n = Math.min(at.length, geo.length) / 2
      if (b.length !== 4 || n < 3 || ![...b, ...geo, ...at].every(Number.isFinite)) return []
      const points = Array.from({ length: n }, (_, i) => ({ at: [at[2 * i], at[2 * i + 1]] as [number, number], geo: [geo[2 * i], geo[2 * i + 1]] as [number, number] }))
      if (points.some((p) => Math.abs(p.geo[0]) > 90 || Math.abs(p.geo[1]) > 360)) return []
      const gcs = get(measure.GCS)
      const wkt = isDict(gcs) && typeof gcs.WKT === 'string' ? gcs.WKT : ''
      const epsg = isDict(gcs) && Number(gcs.EPSG) > 0 ? Number(gcs.EPSG) : null
      const datum = /DATUM\["([^"]+)"/i.exec(wkt)?.[1]
      const far = datum && !/ETRS|ETRF|WGS|ITRF|GRS/i.test(datum) ? { datum } : {}
      const box: PdfMap['box'] = [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])]
      return [{ name: typeof vp.Name === 'string' ? textOf(vp.Name) : '', box, points, epsg, ...far }]
    })
  })
}

// --- Zapis ---

/** Opis układu dla czytników, które nie znają numerów EPSG (Acrobat); tylko układy polskie. */
function wktOf(epsg: number): string {
  const zone = epsg - 2171
  const [name, lon, k, fe, fn] = epsg === 2180 ? ['ETRF2000-PL_CS92', 19, 0.9993, 500000, -5300000] : zone >= 5 && zone <= 8 ? [`ETRF2000-PL_CS2000_${lonOf(zone)}`, lonOf(zone), 0.999923, zone * 1e6 + 500000, 0] : []
  if (!name) return ''
  return `PROJCS["${name}",GEOGCS["GCS_ETRS_1989",DATUM["D_ETRS_1989",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",${fe}.0],PARAMETER["False_Northing",${fn}.0],PARAMETER["Central_Meridian",${lon}.0],PARAMETER["Scale_Factor",${k}],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]`
}
const lonOf = (zone: number) => zone * 3

const num = (v: number, d: number) => String(Number(v.toFixed(d)))
/** Tekst w UTF-16, żeby polskie litery przeszły przez każdy czytnik. */
const utf16 = (s: string) => `<FEFF${[...s].flatMap((c) => Array.from({ length: c.length }, (_, i) => c.charCodeAt(i).toString(16).padStart(4, '0'))).join('')}>`

/**
 * Dopisuje mapy do stron pliku zapisanego przez program: nowe wersje obiektów stron i drugi spis na końcu.
 * Plik bez map wraca bez zmian.
 */
export async function writeMaps(data: Uint8Array, maps: PdfMap[][]): Promise<Uint8Array> {
  if (!maps.some((m) => m.length)) return data
  const s = latin(data)
  const list = pages(await objects(s))
  const prev = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(s.slice(-64))?.[1]
  const at = s.lastIndexOf('trailer')
  if (!prev || at < 0 || list.length < maps.length) throw new Error(T('Nie udało się dopisać położenia mapy do PDF.'))
  const trailer = new Reader(s, at + 7)
  trailer.value()
  let out = s.endsWith('\n') ? '' : '\n'
  const table: [number, number][] = []
  maps.forEach((m, i) => {
    if (!m.length) return
    const { id } = list[i]
    // Obiekt strony przepisany bez zmian, z jednym polem więcej.
    const start = [...s.matchAll(new RegExp(`(?<![0-9])${id} 0 obj`, 'g'))].at(-1)!.index + `${id} 0 obj`.length
    const r = new Reader(s, start)
    r.value()
    const body = s.slice(start, r.at).trim().replace(/>>$/, '')
    const vp = m.map((x) => {
      const [gpts, lpts] = [x.points.flatMap((p) => p.geo.map((v) => num(v, 10))).join(' '), x.points.flatMap((p) => p.at.map((v) => num(v, 6))).join(' ')]
      const wkt = x.epsg ? wktOf(x.epsg) : ''
      const gcs = `<</Type/PROJCS${x.epsg ? `/EPSG ${x.epsg}` : ''}${wkt ? `/WKT(${wkt.replace(/[()\\]/g, '\\$&')})` : ''}>>`
      return `<</Type/Viewport/BBox[${x.box.map((v) => num(v, 3)).join(' ')}]/Name ${utf16(x.name)}/Measure<</Type/Measure/Subtype/GEO/Bounds[0 0 0 1 1 1 1 0]/GPTS[${gpts}]/LPTS[${lpts}]/GCS ${gcs}>>>>`
    })
    table.push([id, s.length + out.length])
    out += `${id} 0 obj\n${body}/VP[${vp.join('')}]>>\nendobj\n`
  })
  const xref = s.length + out.length
  out += 'xref\n' + table.sort((a, b) => a[0] - b[0]).map(([id, o]) => `${id} 1\n${String(o).padStart(10, '0')} 00000 n\r\n`).join('')
  const head = s.slice(at + 7, trailer.at).trim().replace(/>>$/, '').replace(/\/Prev\s+\d+/, '')
  out += `trailer\n${head}/Prev ${prev}>>\nstartxref\n${xref}\n%%EOF\n`
  const tail = bytesOf(out)
  const all = new Uint8Array(data.length + tail.length)
  all.set(data)
  all.set(tail, data.length)
  return all
}
