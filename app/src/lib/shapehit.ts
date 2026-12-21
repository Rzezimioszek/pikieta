// Czy geometria dotyka obszaru zaznaczenia (wielobok): wierzchołek w obszarze, wierzchołek obszaru
// w wieloboku albo przecięcie krawędzi. Wystarcza do zaznaczania obszarem bez biblioteki topologii.
import type { Geometry, Polygon } from 'ol/geom'
import type GeometryCollection from 'ol/geom/GeometryCollection'
import type LineString from 'ol/geom/LineString'
import type MultiLineString from 'ol/geom/MultiLineString'
import type MultiPolygon from 'ol/geom/MultiPolygon'
import type SimpleGeometry from 'ol/geom/SimpleGeometry'

type Coords = number[][]

/** Łamane geometrii (linie i pierścienie wieloboków). */
function lines(g: Geometry): Coords[] {
  switch (g.getType()) {
    case 'LineString':
    case 'LinearRing':
      return [(g as LineString).getCoordinates()]
    case 'MultiLineString':
      return (g as MultiLineString).getCoordinates()
    case 'Polygon':
      return (g as Polygon).getCoordinates()
    case 'MultiPolygon':
      return (g as MultiPolygon).getCoordinates().flat()
    case 'GeometryCollection':
      return (g as GeometryCollection).getGeometries().flatMap(lines)
    default:
      return []
  }
}

const cross = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

/** Czy odcinki `ab` i `cd` się przecinają (także stykając się). */
export function segmentsMeet(a: number[], b: number[], c: number[], d: number[]): boolean {
  const d1 = cross(c, d, a)
  const d2 = cross(c, d, b)
  const d3 = cross(a, b, c)
  const d4 = cross(a, b, d)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true
  const on = (p: number[], q: number[], r: number[]) =>
    Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0]) && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1])
  return (d1 === 0 && on(c, d, a)) || (d2 === 0 && on(c, d, b)) || (d3 === 0 && on(a, b, c)) || (d4 === 0 && on(a, b, d))
}

const areal = (g: Geometry) => /Polygon|GeometryCollection/.test(g.getType())

export function touches(shape: Polygon, g: Geometry): boolean {
  if (!shape.intersectsExtent(g.getExtent())) return false
  // Wierzchołki geometrii w obszarze.
  const simple = g as SimpleGeometry
  if (typeof simple.getFlatCoordinates === 'function') {
    const flat = simple.getFlatCoordinates()
    const stride = simple.getStride()
    for (let i = 0; i + 1 < flat.length; i += stride) if (shape.intersectsCoordinate([flat[i], flat[i + 1]])) return true
  } else if (g.getType() === 'GeometryCollection') {
    if ((g as GeometryCollection).getGeometries().some((x) => touches(shape, x))) return true
  }
  // Obszar w środku wieloboku.
  const ring = shape.getLinearRing(0)!.getCoordinates()
  if (areal(g) && ring.some((c) => g.intersectsCoordinate(c))) return true
  // Krawędzie się przecinają.
  for (const l of lines(g)) {
    for (let i = 0; i + 1 < l.length; i++) {
      for (let k = 0; k + 1 < ring.length; k++) if (segmentsMeet(l[i], l[i + 1], ring[k], ring[k + 1])) return true
    }
  }
  return false
}
