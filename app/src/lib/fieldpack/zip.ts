// Odczyt archiwum bez wczytywania całości: plik paczki z mapą offline ma setki megabajtów, a potrzebne są jego części.
import { T } from '../i18n'

/** Pliki archiwum jako wycinki źródła; spakowane rozpakowują się od razu. */
export async function readZip(zip: Blob): Promise<Map<string, Blob>> {
  const at = async (from: number, size: number) => new DataView(await zip.slice(from, from + size).arrayBuffer())
  const tailAt = Math.max(0, zip.size - 65_557)
  const tail = await at(tailAt, 65_557)
  let e = tail.byteLength - 22
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--
  if (e < 0) throw new Error(T('Plik nie jest archiwum ZIP.'))
  const [count, size, start] = [tail.getUint16(e + 10, true), tail.getUint32(e + 12, true), tail.getUint32(e + 16, true)]
  const dir = await at(start, size)
  const out = new Map<string, Blob>()
  const text = new TextDecoder()
  for (let n = 0, p = 0; n < count && p + 46 <= dir.byteLength; n++) {
    if (dir.getUint32(p, true) !== 0x02014b50) break
    const [method, packed, nameLen, extra, note, local] = [dir.getUint16(p + 10, true), dir.getUint32(p + 20, true), dir.getUint16(p + 28, true), dir.getUint16(p + 30, true), dir.getUint16(p + 32, true), dir.getUint32(p + 42, true)]
    const name = text.decode(new Uint8Array(dir.buffer, p + 46, nameLen))
    p += 46 + nameLen + extra + note
    const head = await at(local, 30)
    const from = local + 30 + head.getUint16(26, true) + head.getUint16(28, true)
    const raw = zip.slice(from, from + packed)
    if (raw.size !== packed) throw new Error(T('Plik jest niekompletny: przerwane kopiowanie albo pobieranie.'))
    if (method === 0) out.set(name, raw)
    else if (method === 8) out.set(name, await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob())
    else throw new Error(T('Nieobsługiwana kompresja w archiwum (metoda {0}).', method))
  }
  return out
}
