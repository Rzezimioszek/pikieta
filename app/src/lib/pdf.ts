// Strona PDF jako obraz do kalibracji. Biblioteka PDF.js pobiera się dopiero przy pierwszym pliku PDF.
import { getDocument, GlobalWorkerOptions, type PageViewport, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import worker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { T } from './i18n'

GlobalWorkerOptions.workerSrc = worker

/** Dekodery obrazów (JBIG2, JPEG 2000, faks) i czcionki zastępcze: pobierane, gdy plik ich potrzebuje. */
const parts = {
  ...import.meta.glob<string>('/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm', { query: '?url', import: 'default' }),
  ...import.meta.glob<string>('/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}_nowasm_fallback.js', { query: '?url', import: 'default' }),
  ...import.meta.glob<string>('/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}', { query: '?url', import: 'default' }),
}
class Parts {
  async fetch({ filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const key = Object.keys(parts).find((k) => k.endsWith(`/${filename}`))
    if (!key) throw new Error(filename)
    return new Uint8Array(await (await fetch(await parts[key]())).arrayBuffer())
  }
}

export async function openPdf(data: Uint8Array): Promise<PDFDocumentProxy> {
  return getDocument({ data, BinaryDataFactory: Parts, useWorkerFetch: false, wasmUrl: './', standardFontDataUrl: './' }).promise
}

/** Największy bok i liczba pikseli obrazu strony: tyle mieści płótno przeglądarki i pamięć. */
const MAX_SIDE = 12000
const MAX_PIXELS = 100_000_000

/** Rozdzielczość, w której strona się zmieści (najwyżej `dpi`). */
export async function pageDpi(doc: PDFDocumentProxy, page: number, dpi: number): Promise<{ dpi: number; mm: [number, number] }> {
  const v = (await doc.getPage(page)).getViewport({ scale: 1 })
  const most = Math.min((MAX_SIDE / Math.max(v.width, v.height)) * 72, Math.sqrt(MAX_PIXELS / (v.width * v.height)) * 72)
  return { dpi: Math.floor(Math.min(dpi, most)), mm: [(v.width / 72) * 25.4, (v.height / 72) * 25.4] }
}

/** Część strony: obraz i miejsca punktów `[x, y]` strony (punkty PDF, od dołu) na obrazie. */
export async function mapImage(doc: PDFDocumentProxy, page: number, dpi: number, box: number[], points: [number, number][]): Promise<{ blob: Blob; at: [number, number][] }> {
  const p = await doc.getPage(page)
  const plain = p.getViewport({ scale: dpi / 72 })
  const [a, b] = [plain.convertToViewportPoint(box[0], box[1]), plain.convertToViewportPoint(box[2], box[3])]
  const [x0, y0] = [Math.max(0, Math.min(a[0], b[0])), Math.max(0, Math.min(a[1], b[1]))].map(Math.floor)
  const [x1, y1] = [Math.min(plain.width, Math.max(a[0], b[0])), Math.min(plain.height, Math.max(a[1], b[1]))].map(Math.ceil)
  if (x1 - x0 < 2 || y1 - y0 < 2) throw new Error(T('Mapa leży poza stroną PDF.'))
  const blob = await draw(p, p.getViewport({ scale: dpi / 72, offsetX: -x0, offsetY: -y0 }), x1 - x0, y1 - y0)
  return { blob, at: points.map(([x, y]) => { const q = plain.convertToViewportPoint(x, y); return [q[0] - x0, q[1] - y0] }) }
}

/** Strona jako PNG. */
export async function pageImage(doc: PDFDocumentProxy, page: number, dpi: number): Promise<Blob> {
  const p = await doc.getPage(page)
  const viewport = p.getViewport({ scale: dpi / 72 })
  return draw(p, viewport, Math.round(viewport.width), Math.round(viewport.height))
}

async function draw(p: PDFPageProxy, viewport: PageViewport, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  await p.render({ canvas, viewport, background: '#ffffff' }).promise
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'))
  canvas.width = canvas.height = 0
  if (!blob) throw new Error(T('Strony nie udało się zamienić na obraz. Wybierz mniejszą rozdzielczość.'))
  return blob
}
