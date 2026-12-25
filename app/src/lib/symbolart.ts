// Znaki punktowe jako obrazki: własna biblioteka i pliki SVG albo zdjęcia użytkownika. Wczytywane dopiero, gdy styl
// ich używa. Każdy znak jest obrazem SVG rysowanym przez przeglądarkę, więc skrypty i odwołania z pliku nie działają.
import { T } from './i18n'

/** `F` to kolor wypełnienia, `S` kolor linii; pole 24 × 24, góra znaku to północ. */
const g = (body: string) => `<g fill="F" stroke="S" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">${body}</g>`
const LIBRARY: Record<string, [string, string]> = {
  arrow: [T('Strzałka (kierunek)'), g('<path d="M12 2l6 9h-4v11h-4V11H6z"/>')],
  tree: [T('Drzewo liściaste'), g('<path d="M12 22v-7" fill="none"/><path d="M12 2a5 5 0 0 1 4.6 3.2A4.5 4.5 0 0 1 18 13.500H6A4.5 4.5 0 0 1 7.4 5.2 5 5 0 0 1 12 2z"/>')],
  conifer: [T('Drzewo iglaste'), g('<path d="M12 22v-4" fill="none"/><path d="M12 2l4 6h-2l4 5h-2l3 5H5l3-5H6l4-5H8z"/>')],
  bush: [T('Krzew'), g('<path d="M4 19a4 4 0 0 1 1.5-7.5 4.5 4.5 0 0 1 6.5-4 4.5 4.5 0 0 1 6.5 4A4 4 0 0 1 20 19z"/>')],
  control: [T('Punkt osnowy'), g('<path d="M12 3l9.5 17h-19z"/><circle cx="12" cy="14" r="1.4" fill="S"/>')],
  benchmark: [T('Reper'), g('<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="S"/>')],
  boundary: [T('Znak graniczny'), g('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="1.8" fill="S"/>')],
  manhole: [T('Studzienka'), g('<circle cx="12" cy="12" r="9"/><path d="M5.6 5.600l12.8 12.800M18.4 5.600L5.6 18.4" fill="none"/>')],
  hydrant: [T('Hydrant'), g('<circle cx="12" cy="12" r="9"/><path d="M12 6v12M8 6h8" fill="none" stroke-width="2.4"/>')],
  valve: [T('Zasuwa'), g('<path d="M3 6v12l18-12v12z"/>')],
  pole: [T('Słup'), g('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4" fill="S"/>')],
  pylon: [T('Słup kratowy'), g('<path d="M4 4h16v16H4z"/><path d="M4 4l16 16M20 4L4 20" fill="none"/>')],
  lamp: [T('Latarnia'), g('<path d="M12 22V9" fill="none"/><circle cx="12" cy="6" r="4"/><path d="M8 22h8" fill="none"/>')],
  cabinet: [T('Szafka'), g('<path d="M3 7h18v10H3z"/><path d="M3 17V7h18z" fill="S"/>')],
  mast: [T('Maszt'), g('<path d="M12 5L6 22h12z"/><path d="M7 2a7 7 0 0 0 0 6M17 2a7 7 0 0 1 0 6" fill="none"/>')],
  cross: [T('Krzyż, kapliczka'), g('<path d="M10 2h4v5h5v4h-5v11h-4V11H5V7h5z"/>')],
  sign: [T('Znak, tablica'), g('<path d="M12 22v-9" fill="none"/><path d="M4 3h16v10H4z"/>')],
  building: [T('Budynek'), g('<path d="M4 21V10l8-7 8 7v11z"/><path d="M10 21v-6h4v6" fill="none"/>')],
}
export const ART: [string, string][] = Object.entries(LIBRARY).map(([k, [name]]) => [k, name])

/** Największy własny znak zapisywany w stylu [znaki]. */
const MAX = 400_000

const esc = (c: string) => c.replace(/[^#\w(),.% -]/g, '')
/** Adres `data:` znaku w podanych kolorach; `null`, gdy takiego znaku nie ma. `image`: nazwa z biblioteki albo treść SVG. */
export function artUrl(image: string, fill: string | null, line: string | null): string | null {
  const [f, s] = [esc(fill ?? 'none'), esc(line ?? 'none')]
  let svg = image
  if (!image.startsWith('<')) {
    const body = LIBRARY[image]?.[1]
    if (!body) return null
    svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="128" height="128">${body.replace(/"F"/g, `"${f}"`).replace(/"S"/g, `"${s}"`)}</svg>`
  } else
    // Znaki QGIS mają kolory jako parametry z wartością domyślną.
    svg = image
      .replace(/param\(fill\)(\s+(#\w+|[a-z]+))?/g, f)
      .replace(/param\(outline\)(\s+(#\w+|[a-z]+))?/g, s)
      .replace(/param\((fill|outline)-opacity\)(\s+[\d.]+)?/g, '1')
      .replace(/param\(outline-width\)\s*([\d.]+)?/g, (_, w: string) => w ?? '1')
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/** Treść SVG gotowa do zapisania w stylu: bez skryptów, z rozmiarem i `viewBox`. */
export function cleanSvg(text: string): string {
  const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement
  if (root.localName !== 'svg') throw new Error(T('To nie jest plik SVG.'))
  // Bez rozmiaru część przeglądarek nie narysuje obrazu, a bez viewBox nie przeskaluje.
  const size = (k: string) => parseFloat(root.getAttribute(k) ?? '') || 0
  if (!root.getAttribute('viewBox') && size('width') && size('height')) root.setAttribute('viewBox', `0 0 ${size('width')} ${size('height')}`)
  const box = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
  const ratio = box.length === 4 && box[2] > 0 && box[3] > 0 ? box[2] / box[3] : 1
  root.setAttribute('width', String(Math.round(128 * Math.min(1, ratio))))
  root.setAttribute('height', String(Math.round(128 * Math.min(1, 1 / ratio))))
  root.querySelectorAll('script, foreignObject').forEach((e) => e.remove())
  const out = new XMLSerializer().serializeToString(root)
  if (out.length > MAX) throw new Error(T('Plik znaku jest za duży (najwyżej {0} kB).', MAX / 1000))
  return out
}

/** Plik użytkownika jako znak: SVG wprost, obrazek rastrowy opakowany w SVG i zmniejszony. */
export async function readArt(file: File): Promise<string> {
  if (/\.svg$/i.test(file.name) || file.type === 'image/svg+xml') return cleanSvg(await file.text())
  const img = await createImageBitmap(file)
  const k = Math.min(1, 128 / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  ;[c.width, c.height] = [Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k))]
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${c.width} ${c.height}" width="${c.width}" height="${c.height}"><image width="${c.width}" height="${c.height}" href="${c.toDataURL('image/png')}"/></svg>`
}

/** Kwadratowy obraz znaku o boku `size` pikseli, do tekstury i na wydruk. */
export async function artCanvas(image: string, fill: string | null, line: string | null, size = 128): Promise<HTMLCanvasElement | null> {
  const url = artUrl(image, fill, line)
  if (!url) return null
  const img = new Image()
  img.src = url
  await img.decode()
  const c = document.createElement('canvas')
  c.width = c.height = size
  const k = size / Math.max(img.naturalWidth || size, img.naturalHeight || size)
  const [w, h] = [(img.naturalWidth || size) * k, (img.naturalHeight || size) * k]
  c.getContext('2d')!.drawImage(img, (size - w) / 2, (size - h) / 2, w, h)
  return c
}
