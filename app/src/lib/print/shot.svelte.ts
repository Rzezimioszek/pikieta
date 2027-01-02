// Obraz mapy na arkusz: osobna, niewidoczna mapa w skali i rozdzielczości wydruku, z tymi samymi warstwami
// co na ekranie. Znaki i napisy mają na papierze tę samą wielkość co na ekranie w tej samej skali.
import { epsgOf } from '../crs'
import { engine } from '../gml-engine'
import { gml, looksOf, type GmlLayer } from '../gml.svelte'
import { decode } from '../gmlbuf'
import { T } from '../i18n'
import { mapStack, serviceOf, timedService } from '../layers.svelte'
import { createMap } from '../map'
import { layerData, overlaySpecs, rasterSpecs, shown } from '../mapdata.svelte'
import type { LayerStatus } from '../maplayers'
import { nativeHttp } from '../net.svelte'
import type { MapNote } from '../notes'
import { notesState, project, ui } from '../project.svelte'
import { isRaster, type WmsService } from '../services'
import { groupOn, POINTS } from '../tree.svelte'
import type { LayerState } from '../views'
import type { Shot } from './sheet'

const MM_PX = 96 / 25.4
/** Największy bok obrazu: tyle mieszczą płótna przeglądarek i karty graficzne. */
const MAX_SIDE = 8192
/** Tyle najdłużej czekamy na usługi. */
const TIMEOUT = 60_000

export interface ShotResult extends Shot {
  /** Usługi, których nie ma na obrazie, z powodem. */
  missing: string[]
  /** Rozdzielczość po ograniczeniu rozmiaru obrazu. */
  dpi: number
}

/** Usługa do wydruku: obraz musi się dać odczytać, więc zawsze prosimy o zgodę (CORS) albo pobiera go aplikacja. */
const printable = (s: WmsService): WmsService => (isRaster(s.kind ?? 'wms') ? { ...s, ...(nativeHttp && !s.cors ? { viaApp: true } : { cors: true }) } : s)

export interface Render {
  center: [number, number]
  /** Metry na piksel CSS, rozmiar w pikselach CSS i ich zagęszczenie. */
  res: number
  w: number
  h: number
  ratio: number
  /** Obrót mapy w prawo [rad]; napisy zostają poziome. */
  turn?: number
  signal?: AbortSignal
  skip?: (l: GmlLayer) => boolean
  /** Kompozycja warstw zamiast tego, co jest na ekranie. */
  view?: LayerState
  /** Same podkłady i usługi, bez warstw z plików, punktów i adnotacji. */
  online?: boolean
  /** Podkład, usługi i rastry, bez danych wektorowych. */
  under?: boolean
}

export async function shootMap(o: { center: [number, number]; scale: number; w: number; h: number; dpi: number; turn?: number; signal?: AbortSignal; view?: LayerState; skip?: (l: GmlLayer) => boolean }): Promise<ShotResult> {
  // Całkowita liczba pikseli, a rozdzielczość dokładnie taka, jak wynika ze skali: obraz wystaje o ułamek piksela.
  const [w, h] = [Math.ceil(o.w * MM_PX), Math.ceil(o.h * MM_PX)]
  const res = o.scale / 1000 / MM_PX
  const ratio = Math.min(o.dpi / 96, MAX_SIDE / Math.max(w, h))
  const r = await renderMap({ center: o.center, res, w, h, ratio, turn: o.turn, signal: o.signal, skip: o.skip, view: o.view })
  let href: string
  try {
    href = r.photo ? r.canvas.toDataURL('image/jpeg', 0.92) : r.canvas.toDataURL('image/png')
  } catch {
    throw new Error(T('Któraś z usług nie pozwala na zapis obrazu mapy. Wyłącz ją na czas wydruku albo użyj wersji na komputer.'))
  }
  return { href, ground: [w * res, h * res], missing: r.missing, dpi: Math.round(ratio * 96) }
}

/** Mapa narysowana poza ekranem; `photo`: są na niej zdjęcia albo rastry. */
export async function renderMap({ res, w, h, ratio, ...o }: Render): Promise<{ canvas: HTMLCanvasElement; missing: string[]; photo: boolean }> {
  const target = document.createElement('div')
  target.style.cssText = `position:fixed;left:-${w + 10_000}px;top:0;width:${w}px;height:${h}px;pointer-events:none`
  target.setAttribute('aria-hidden', 'true')
  document.body.append(target)
  const states = new Map<string, LayerStatus>()
  const crs = project.crs
  const map = createMap(target, crs, { onPointer() {}, onClick() {}, onMoveEnd() {}, onLayerStatus: (id, s) => states.set(id, s) }, { still: true, pixelRatio: ratio })
  const missing: string[] = []
  try {
    map.setViewState(o.center, res, crs)
    if (o.turn) map.setTurn(o.turn)
    const [c, s] = [Math.abs(Math.cos(o.turn ?? 0)), Math.abs(Math.sin(o.turn ?? 0))]
    const [hw, hh] = [((w * c + h * s) * res) / 2, ((w * s + h * c) * res) / 2]
    const bbox = [o.center[0] - hw, o.center[1] - hh, o.center[0] + hw, o.center[1] + hh]

    const view = o.view
    const under = view?.basemap ?? ui.basemap
    const base = under === 'none' ? undefined : serviceOf(under)
    if (base) {
      states.set(base.id, { state: 'ok' })
      map.setBasemap(printable(timedService($state.snapshot(base) as WmsService, view?.times))).catch((e: Error) => states.set(base.id, { state: 'error', text: e.message }))
    }
    const overlays = overlaySpecs(view).filter((s) => s.visible)
    map.setOverlays(overlays.map((s) => ({ ...s, service: printable(s.service) })))
    if (!o.online) map.setRasters(rasterSpecs(view).filter((r) => r.visible))
    for (const l of o.online || o.under ? [] : gml.layers) {
      if (o.skip?.(l) || !(view ? shown(view, `g:${l.id}`) : l.on) || l.released || l.status !== 'ready' || !l.index || !l.decoded) continue
      // Duża warstwa: osobny wycinek dla arkusza, a nie ten z ekranu.
      const styles = view?.styles[l.id] ?? {}
      const looks = view && looksOf(l, styles)
      const part = l.index.windowed ? decode(await engine.window(l.doc, epsgOf(crs), bbox, res, undefined, looks)) : undefined
      const other = view && { styles, look: part || !Object.keys(looks!).length ? null : await engine.lookAside(l.doc, epsgOf(crs), looks!) }
      map.setGmlLayer(l.id, layerData(l, part, other ?? undefined, true), true, [...(view ? (view.hidden[l.id] ?? []) : l.hidden)])
    }
    if (!o.online && !o.under) map.setPoints(project.points)
    map.setPointsVisible(!o.online && !o.under && (view ? shown(view, POINTS) : ui.pointsVisible && groupOn(POINTS)))
    map.setStack(mapStack(view))
    if (!notesState.hidden && !o.online && !o.under) await map.setNotes($state.snapshot(project.notes) as MapNote[], null)

    const start = Date.now()
    await map.layersReady()
    for (let calm = 0; calm < 2; ) {
      if (o.signal?.aborted) throw new Error(T('Przerwano.'))
      await map.refreshSize(5000)
      calm = [...states.values()].some((s) => s.state === 'loading') ? 0 : calm + 1
      if (Date.now() - start > TIMEOUT) break
      await new Promise((r) => setTimeout(r, 60))
    }
    for (const [id, s] of states) {
      if (s.state === 'ok') continue
      const name = serviceOf(id)?.label ?? id
      missing.push(`${name}: ${s.state === 'loading' ? T('serwer nie odpowiedział na czas') : (s.text ?? T('serwer nie pozwala na zapis obrazu'))}`)
    }
    const canvas = map.snapshot()
    const photo = !!base || overlays.some((s) => isRaster(s.service.kind ?? 'wms')) || (!o.online && rasterSpecs(view).some((r) => r.visible))
    return { canvas, missing, photo }
  } finally {
    map.destroy()
    target.remove()
  }
}
