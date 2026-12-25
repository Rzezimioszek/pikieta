// Strona PDF jako obraz do kalibracji. Biblioteka PDF.js pobiera się dopiero przy pierwszym pliku PDF.
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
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

/** Strona jako PNG. */
export async function pageImage(doc: PDFDocumentProxy, page: number, dpi: number): Promise<Blob> {
  const p = await doc.getPage(page)
  const viewport = p.getViewport({ scale: dpi / 72 })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  await p.render({ canvas, viewport, background: '#ffffff' }).promise
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'))
  canvas.width = canvas.height = 0
  if (!blob) throw new Error(T('Strony nie udało się zamienić na obraz. Wybierz mniejszą rozdzielczość.'))
  return blob
}
