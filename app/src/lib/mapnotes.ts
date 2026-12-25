// Rysowanie adnotacji na mapie i przeciąganie ich wierzchołków. Pobierane dopiero, gdy projekt ma adnotacje.
import Feature from 'ol/Feature'
import type OlMap from 'ol/Map'
import { LineString, Point, Polygon, type Geometry } from 'ol/geom'
import Modify from 'ol/interaction/Modify'
import VectorLayer from 'ol/layer/Vector'
import { transform } from 'ol/proj'
import VectorSource from 'ol/source/Vector'
import { Fill, RegularShape, Stroke, Style, Text } from 'ol/style'
import { noteText, type MapNote } from './notes'

const HALO = 'rgba(255, 255, 255, 0.92)'

export class NoteLayer {
  private source = new VectorSource()
  private modify: Modify | null = null
  private map: OlMap
  constructor(map: OlMap) {
    this.map = map
    map.addLayer(new VectorLayer({ source: this.source, zIndex: 35, style: (f, res) => this.style(f as Feature, res) }))
  }

  set(list: MapNote[], onchange: ((id: string, at: [number, number][]) => void) | null) {
    const crs = this.map.getView().getProjection().getCode()
    this.source.clear(true)
    this.source.addFeatures(
      list.map((n) => {
        const at = n.at.map((p) => (n.crs === crs ? p : transform(p, n.crs, crs)))
        const g: Geometry = n.kind === 'area' ? new Polygon([[...at, at[0]]]) : at.length === 1 ? new Point(at[0]) : new LineString(at)
        const f = new Feature(g)
        f.set('note', n)
        return f
      }),
    )
    if (this.modify) this.map.removeInteraction(this.modify)
    this.modify = null
    if (!onchange) return
    this.modify = new Modify({ source: this.source, pixelTolerance: 12 })
    this.modify.on('modifyend', (e) => {
      for (const f of e.features.getArray() as Feature[]) {
        const n = f.get('note') as MapNote
        const g = f.getGeometry()!
        const c = g.getType() === 'Polygon' ? (g as Polygon).getCoordinates()[0].slice(0, -1) : g.getType() === 'Point' ? [(g as Point).getCoordinates()] : (g as LineString).getCoordinates()
        const back = c.map((p): [number, number] => {
          const q = n.crs === crs ? p : transform(p, crs, n.crs)
          return [Math.round(q[0] * 1000) / 1000, Math.round(q[1] * 1000) / 1000]
        })
        if (JSON.stringify(back) !== JSON.stringify(n.at)) onchange(n.id, back)
      }
    })
    this.map.addInteraction(this.modify)
  }

  private style(f: Feature, res: number): Style[] {
    const n = f.get('note') as MapNote
    const g = f.getGeometry()!
    const pen = (width: number, color: string) => new Style({ stroke: new Stroke({ color, width, lineCap: 'round', lineJoin: 'round' }) })
    const label = (at: number[], text: string, box: boolean, o: { angle?: number; up?: number } = {}) =>
      new Style({
        geometry: new Point(at),
        zIndex: 2,
        text: new Text({
          text,
          font: `600 ${n.size}px sans-serif`,
          fill: new Fill({ color: n.color }),
          stroke: box ? undefined : new Stroke({ color: HALO, width: 4 }),
          backgroundFill: box ? new Fill({ color: HALO }) : undefined,
          backgroundStroke: box ? new Stroke({ color: n.color, width: 1.25 }) : undefined,
          padding: box ? [4, 6, 3, 6] : undefined,
          rotation: o.angle ?? 0,
          rotateWithView: o.angle !== undefined,
          offsetY: o.up ? -n.size * 0.9 : 0,
          overflow: true,
        }),
      })
    /** Grot w `to`, zwrócony od `from`. */
    const head = (from: number[], to: number[]) => {
      const turn = Math.atan2(to[0] - from[0], to[1] - from[1])
      return new Style({
        geometry: new Point(to),
        zIndex: 1,
        image: new RegularShape({ points: 3, radius: 7, scale: [0.75, 1.25], rotation: turn, rotateWithView: true, displacement: [0, -7], fill: new Fill({ color: n.color }), stroke: new Stroke({ color: HALO, width: 1 }) }),
      })
    }
    if (g.getType() === 'Point') return [label((g as Point).getCoordinates(), n.text || '•', !!n.text)]
    if (g.getType() === 'Polygon') {
      const p = g as Polygon
      return [
        new Style({ stroke: new Stroke({ color: HALO, width: 5 }), fill: new Fill({ color: `${n.color}22` }) }),
        pen(2.25, n.color),
        ...(n.text ? [label(p.getInteriorPoint().getCoordinates(), n.text, false)] : []),
      ]
    }
    const c = (g as LineString).getCoordinates()
    const [a, z] = [c[0], c[c.length - 1]]
    const lines = [pen(5, HALO), pen(n.kind === 'dim' ? 1.5 : 2.25, n.color)]
    if (n.kind === 'text') return [...lines, head(c[1], a), label(z, n.text || '…', true)]
    const mid = (g as LineString).getCoordinateAt(0.5)
    if (n.kind === 'dim') {
      // Długość w układzie adnotacji, a nie mapy: zmiana układu projektu nie zmienia wymiaru.
      const long = n.at.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - n.at[i][0], p[1] - n.at[i][1]), 0)
      let angle = -Math.atan2(z[1] - a[1], z[0] - a[0])
      if (angle > Math.PI / 2) angle -= Math.PI
      if (angle <= -Math.PI / 2) angle += Math.PI
      // Napis stoi nad linią, prostopadle od niej.
      const off = n.size * 0.8 * res
      return [...lines, head(z, a), head(a, z), label([mid[0] + Math.sin(-angle) * -off, mid[1] + Math.cos(angle) * off], noteText(n, long), false, { angle })]
    }
    return [...lines, ...(n.kind === 'arrow' ? [head(c[c.length - 2], z)] : []), ...(n.text ? [label(mid, n.text, false, { up: 1 })] : [])]
  }
}
