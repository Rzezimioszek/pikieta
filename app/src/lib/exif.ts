// Położenie, data i kierunek z pliku JPEG: EXIF (telefony, aparaty) i XMP (drony DJI).

export interface PhotoInfo {
  /** Stopnie WGS 84. */
  lat?: number
  lon?: number
  /** Wysokość z aparatu [m]. */
  alt?: number
  /** Wysokość nad miejscem startu drona [m]. */
  above?: number
  /** Kierunek patrzenia w prawo od północy [°]. */
  dir?: number
  /** Kierunek liczony od północy magnetycznej. */
  magnetic?: boolean
  /** Data i godzina wykonania: `2026-05-04T12:30:00`, ze strefą, gdy aparat ją zapisał. */
  time?: string
  camera?: string
}

/** Tyle bajtów z początku pliku wystarcza: opis leży przed obrazem, a każda jego część ma najwyżej 64 KB. */
export const HEAD = 512 * 1024

export function readExif(data: Uint8Array): PhotoInfo | null {
  if (data[0] !== 0xff || data[1] !== 0xd8) return null
  const out: PhotoInfo = {}
  let at = 2
  while (at + 4 <= data.length && data[at] === 0xff) {
    const marker = data[at + 1]
    // Bajty wypełnienia między częściami.
    if (marker === 0xff) {
      at++
      continue
    }
    // Od tego miejsca idzie już sam obraz.
    if (marker === 0xda || marker === 0xd9) break
    const size = (data[at + 2] << 8) | data[at + 3]
    if (size < 2) break
    if (marker === 0xe1) {
      const part = data.subarray(at + 4, at + 2 + size)
      const head = String.fromCharCode(...part.subarray(0, 28))
      if (head.startsWith('Exif\0\0')) tiff(part.subarray(6), out)
      else if (head.startsWith('http://ns.adobe.com/xap')) xmp(new TextDecoder().decode(part), out)
    }
    at += 2 + size
  }
  return out
}

type Value = string | number[]
function tiff(b: Uint8Array, out: PhotoInfo) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  try {
    const le = v.getUint16(0) === 0x4949
    const dir = (at: number): Map<number, Value> => {
      const tags = new Map<number, Value>()
      const n = v.getUint16(at, le)
      for (let i = 0; i < n; i++) {
        const e = at + 2 + i * 12
        if (e + 12 > b.length) break
        const [type, count] = [v.getUint16(e + 2, le), v.getUint32(e + 4, le)]
        const size = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8][type] ?? 0
        if (!size || count > 4096) continue
        const from = size * count <= 4 ? e + 8 : v.getUint32(e + 8, le)
        if (from + size * count > b.length) continue
        if (type === 2) tags.set(v.getUint16(e, le), new TextDecoder().decode(b.subarray(from, from + count)).replace(/\0.*$/s, '').trim())
        else
          tags.set(
            v.getUint16(e, le),
            Array.from({ length: count }, (_, k) => {
              const p = from + k * size
              if (type === 3) return v.getUint16(p, le)
              if (type === 4) return v.getUint32(p, le)
              if (type === 5) return v.getUint32(p, le) / v.getUint32(p + 4, le)
              if (type === 9) return v.getInt32(p, le)
              if (type === 10) return v.getInt32(p, le) / v.getInt32(p + 4, le)
              return b[p]
            }),
          )
      }
      return tags
    }
    const main = dir(v.getUint32(4, le))
    const text = (m: Map<number, Value> | null, k: number) => (typeof m?.get(k) === 'string' ? (m.get(k) as string) : '')
    const nums = (m: Map<number, Value> | null, k: number) => (Array.isArray(m?.get(k)) ? (m.get(k) as number[]) : [])
    const sub = (k: number) => {
      const p = nums(main, k)[0]
      return p ? dir(p) : null
    }
    const [maker, model] = [text(main, 0x10f), text(main, 0x110)]
    const camera = model.toLowerCase().startsWith(maker.toLowerCase()) ? model : `${maker} ${model}`.trim()
    if (camera) out.camera = camera
    const exif = sub(0x8769)
    const time = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/.exec(text(exif, 0x9003) || text(main, 0x132))
    if (time && time[1] !== '0000') out.time = `${time[1]}-${time[2]}-${time[3]}T${time[4]}${/^[+-]\d\d:\d\d$/.test(text(exif, 0x9011)) ? text(exif, 0x9011) : ''}`
    const gps = sub(0x8825)
    const angle = (k: number, ref: number, minus: string) => {
      const p = nums(gps, k)
      if (p.length < 3) return NaN
      const a = p[0] + p[1] / 60 + p[2] / 3600
      return text(gps, ref).toUpperCase() === minus ? -a : a
    }
    const [lat, lon] = [angle(2, 1, 'S'), angle(4, 3, 'W')]
    // Aparat bez sygnału zapisuje zera albo 0/0.
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon)) {
      out.lat = lat
      out.lon = lon
      const alt = nums(gps, 6)[0]
      if (Number.isFinite(alt)) out.alt = nums(gps, 5)[0] === 1 ? -alt : alt
    }
    const way = nums(gps, 17)[0]
    if (Number.isFinite(way) && way >= 0 && way <= 360) {
      out.dir = way % 360
      if (text(gps, 16).toUpperCase() === 'M') out.magnetic = true
    }
  } catch {
    // Uszkodzony opis: zostaje to, co udało się odczytać.
  }
}

/** Drony DJI zapisują kierunek kamery i wysokość nad startem w XMP, a nie w EXIF. */
function xmp(text: string, out: PhotoInfo) {
  const num = (k: string) => {
    const m = new RegExp(`drone-dji:${k}(?:="|>)\\s*([+-]?\\d+(?:\\.\\d+)?)`).exec(text)
    return m ? Number(m[1]) : NaN
  }
  const yaw = num('GimbalYawDegree')
  if (Number.isFinite(yaw)) {
    out.dir = (yaw + 360) % 360
    delete out.magnetic
  }
  const above = num('RelativeAltitude')
  if (Number.isFinite(above)) out.above = above
}
