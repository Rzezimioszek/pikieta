// Przyciąganie i prowadzenie rysowania na mapie; geometria jest w `precise.ts`.
import Feature from 'ol/Feature'
import type Map from 'ol/Map'
import type MapBrowserEvent from 'ol/MapBrowserEvent'
import { Point } from 'ol/geom'
import type SimpleGeometry from 'ol/geom/SimpleGeometry'
import type Draw from 'ol/interaction/Draw'
import Interaction from 'ol/interaction/Interaction'
import VectorLayer from 'ol/layer/Vector'
import VectorSource from 'ol/source/Vector'
import { Fill, RegularShape, Stroke, Style } from 'ol/style'
import { azimuth, dist, given, solve, turn, type Guide, type Live, type Seg, type SnapKind, type Xy } from './precise'

/** Wnętrze `Draw`, którego OpenLayers nie wystawia: dodanie wierzchołka w dokładnym miejscu. */
interface Inner {
  mode_: string
  sketchCoords_: Xy | Xy[] | Xy[][] | null
  finishCoordinate_: Xy | null
  startDrawing_(c: Xy): void
  modifyDrawing_(c: Xy): void
  addToDrawing_(c: Xy): unknown
  atFinish_(pixel: number[], tracing?: boolean): boolean
}

const mark = (points: number, angle: number, color: string) =>
  new Style({ image: new RegularShape({ points, radius: 9, angle, fill: new Fill({ color: 'rgba(255, 255, 255, 0.35)' }), stroke: new Stroke({ color, width: 2.5 }) }) })
const MARKS: Record<SnapKind, Style> = {
  vertex: mark(4, Math.PI / 4, '#db2777'),
  middle: mark(3, 0, '#db2777'),
  cross: new Style({ image: new RegularShape({ points: 4, radius: 9, radius2: 0, angle: Math.PI / 4, stroke: new Stroke({ color: '#db2777', width: 3 }) }) }),
  perp: mark(4, 0, '#db2777'),
  edge: mark(16, 0, '#db2777'),
}

/**
 * Zastępuje `Snap` z OpenLayers: zmienia położenie zdarzeń myszy, zanim dostaną je narzędzia dodane wcześniej.
 * Z `Draw` zna też ostatnie wierzchołki, więc umie wymusić długość i kierunek.
 */
export class Precise extends Interaction {
  guide: Guide = {}
  kinds: ReadonlySet<SnapKind> = new Set()
  onlive: ((v: Live | null) => void) | null = null
  /** Dodano wierzchołek: wpisane wartości przestają obowiązywać. */
  onvertex: (() => void) | null = null
  private readonly source: VectorSource
  private readonly marks = new VectorSource()
  private readonly layer = new VectorLayer({ source: this.marks, zIndex: 44 })
  private draw: Inner | null = null
  private pointer: Xy | null = null

  constructor(source: VectorSource) {
    super()
    this.source = source
  }

  setMap(map: Map | null) {
    this.getMap()?.removeLayer(this.layer)
    super.setMap(map)
    map?.addLayer(this.layer)
    if (!map) this.follow(null)
  }

  /** Rysowanie, którego wierzchołki prowadzi; `null` przy edycji gotowego obiektu. */
  follow(draw: Draw | null) {
    this.draw = draw as unknown as Inner | null
    this.marks.clear()
    if (!this.draw) return
    const d = this.draw
    const used = () => {
      this.guide = { relative: this.guide.relative, step: this.guide.step }
      this.onvertex?.()
    }
    for (const k of ['startDrawing_', 'addToDrawing_'] as const) {
      const run = d[k].bind(d) as (c: Xy) => unknown
      d[k] = (c: Xy) => {
        const r = run(c)
        used()
        return r
      }
    }
    draw!.on('drawend', used)
    // Kliknięcie przy ostatnim wierzchołku kończy rysowanie, ale krótki odcinek o wpisanej długości ma powstać.
    const finish = d.atFinish_.bind(d)
    d.atFinish_ = (pixel, tracing) => {
      const g = this.guide
      const typed = [g.distance, g.angle, g.x, g.y, g.dx, g.dy].some(given)
      return typed && (d.mode_ === 'LineString' || d.mode_ === 'Polygon') ? false : finish(pixel, tracing)
    }
  }

  /** Wierzchołki szkicu bez tego, który idzie za kursorem. */
  private done(): Xy[] {
    const d = this.draw
    if (!d?.finishCoordinate_ || !d.sketchCoords_ || d.mode_ === 'Point') return []
    const c = (d.mode_ === 'Polygon' ? (d.sketchCoords_ as Xy[][])[0] : d.sketchCoords_) as Xy[]
    return c.slice(0, -1)
  }

  private solve(p: Xy) {
    const map = this.getMap()!
    const tol = 10 * (map.getView().getResolution() ?? 1)
    const segs: Seg[] = []
    const points: Xy[] = []
    const line = (flat: number[], from: number, to: number, st: number) => {
      for (let i = from + st; i < to; i += st) {
        const [ax, ay, bx, by] = [flat[i - st], flat[i - st + 1], flat[i], flat[i + 1]]
        if (Math.min(ax, bx) > p[0] + tol || Math.max(ax, bx) < p[0] - tol || Math.min(ay, by) > p[1] + tol || Math.max(ay, by) < p[1] - tol) continue
        segs.push([[ax, ay], [bx, by]])
      }
    }
    const done = this.done()
    if (this.kinds.size) {
      for (const f of this.source.getFeaturesInExtent([p[0] - tol, p[1] - tol, p[0] + tol, p[1] + tol])) {
        const g = f.getGeometry() as SimpleGeometry | undefined
        if (!g || typeof g.getFlatCoordinates !== 'function') continue
        const [flat, st, type] = [g.getFlatCoordinates(), g.getStride(), g.getType()]
        if (type === 'Point' || type === 'MultiPoint') for (let i = 0; i < flat.length; i += st) points.push([flat[i], flat[i + 1]])
        else if (type === 'LineString') line(flat, 0, flat.length, st)
        else {
          const { ends_, endss_ } = g as unknown as { ends_?: number[]; endss_?: number[][] }
          let from = 0
          for (const to of endss_?.flat() ?? ends_ ?? []) {
            line(flat, from, to, st)
            from = to
          }
        }
      }
      // Własne wierzchołki szkicu, poza ostatnim: zamknięcie obrysu.
      points.push(...done.slice(0, -1))
    }
    return { ...solve(p, tol, segs, points, this.kinds, this.guide, done.at(-1) ?? null, done.at(-2) ?? null), done }
  }

  private show(p: Xy) {
    const { at, snap, done } = this.solve(p)
    this.marks.clear()
    if (snap) {
      const f = new Feature(new Point(at))
      f.setStyle(MARKS[snap])
      this.marks.addFeature(f)
    }
    const [last, prev] = [done.at(-1), done.at(-2)]
    const d = last ? dist(last, at) : null
    const az = last && d ? azimuth(last, at) : null
    this.onlive?.({ at, distance: d, azimuth: az, angle: az !== null && last && prev ? turn(az - azimuth(last, prev)) : null, snap })
    return at
  }

  handleEvent(e: MapBrowserEvent): boolean {
    if ((e.originalEvent as PointerEvent).type.startsWith('key') || e.type === 'wheel') return true
    const at = this.show(e.coordinate)
    this.pointer = [...e.coordinate]
    e.coordinate = at
    e.pixel = e.map.getPixelFromCoordinate(at)
    return true
  }

  /** Nowe wymuszenia: szkic przeskakuje bez ruchu myszy. */
  setGuide(g: Guide) {
    this.guide = g
    this.refresh()
  }
  private refresh(): Xy | null {
    const d = this.draw
    const done = this.done()
    const p = this.pointer ?? done.at(-1) ?? this.getMap()?.getView().getCenter()
    if (!d || !p) return null
    const at = this.show(p)
    if (d.finishCoordinate_ && d.mode_ !== 'Point') d.modifyDrawing_([...at])
    return at
  }

  /** Dodaje wierzchołek w miejscu z wymuszeń; `false`, gdy nie ma czego dodać. */
  place(): boolean {
    const d = this.draw
    const at = this.refresh()
    if (!d || !at) return false
    if (!d.finishCoordinate_) {
      d.startDrawing_([...at])
      if (d.mode_ === 'Point') (d as unknown as Draw).finishDrawing()
    } else d.addToDrawing_([...at])
    this.refresh()
    return true
  }
}
