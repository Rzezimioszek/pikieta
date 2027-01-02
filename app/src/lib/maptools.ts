// Narzędzia rysowania na mapie: edycja i rysowanie geometrii z przyciąganiem, pomiar, zaznaczanie obszarem,
// prostokąt pobierania danych i wskazywanie miejsca dla portali.
import Feature from 'ol/Feature'
import type Map from 'ol/Map'
import { altKeyOnly, shiftKeyOnly, singleClick } from 'ol/events/condition'
import { boundingExtent, buffer } from 'ol/extent'
import GeoJSON from 'ol/format/GeoJSON'
import { LineString, MultiPoint, Point, Polygon, type Geometry } from 'ol/geom'
import type Circle_ from 'ol/geom/Circle'
import { fromCircle } from 'ol/geom/Polygon'
import type SimpleGeometry from 'ol/geom/SimpleGeometry'
import Draw, { createBox, type GeometryFunction, type Options as DrawOptions } from 'ol/interaction/Draw'
import type Interaction from 'ol/interaction/Interaction'
import Modify from 'ol/interaction/Modify'
import PointerInteraction from 'ol/interaction/Pointer'
import Translate from 'ol/interaction/Translate'
import Collection from 'ol/Collection'
import VectorLayer from 'ol/layer/Vector'
import { transformExtent } from 'ol/proj'
import VectorSource from 'ol/source/Vector'
import { Circle, Fill, Stroke, Style, Text } from 'ol/style'
import type { SignMap } from './gml2021/signmap'
import type { GmlMapLayers } from './gmlmap'
import type { MapHandle } from './mapapi'
import type { MapStack } from './mapstack'
import { touches } from './shapehit'
import { arc3, circle, type Pt } from './cad'
import type { Guide, Live, SnapKind } from './precise'
import { Precise } from './snapping'

/** Kształt rysowany narzędziem CAD: polilinia, linia z dwóch punktów, łuk przez trzy punkty, okrąg; wielobok, prostokąt, koło. */
export type CadShape = 'polyline' | 'line' | 'arc' | 'circle' | 'polygon' | 'rectangle' | 'disc'

/** Ustawienia rysowania dla rodzaju geometrii warstwy i kształtu. */
function drawOptions(source: VectorSource, kind: 'Point' | 'LineString' | 'Polygon', shape: CadShape): DrawOptions {
  const put = (geom: SimpleGeometry | undefined, make: () => SimpleGeometry, coords: Pt[] | Pt[][]) => {
    if (!geom) return make()
    geom.setCoordinates(coords as never)
    return geom
  }
  if (kind === 'LineString' && shape === 'line') return { source, type: kind, maxPoints: 2 }
  if (kind === 'LineString' && shape === 'arc') {
    const geometryFunction: GeometryFunction = (c, geom) => {
      const p = c as Pt[]
      const pts = p.length >= 3 ? arc3(p[0], p[1], p[2]) : p
      return put(geom, () => new LineString(pts), pts)
    }
    return { source, type: kind, maxPoints: 3, geometryFunction }
  }
  if ((kind === 'LineString' && shape === 'circle') || (kind === 'Polygon' && shape === 'disc')) {
    const geometryFunction: GeometryFunction = (c, geom) => {
      const [o, q] = c as Pt[]
      const ring = circle(o, Math.hypot(q[0] - o[0], q[1] - o[1]))
      return kind === 'LineString' ? put(geom, () => new LineString(ring), ring) : put(geom, () => new Polygon([ring]), [ring])
    }
    return { source, type: 'Circle', geometryFunction }
  }
  if (kind === 'Polygon' && shape === 'rectangle') return { source, type: 'Circle', geometryFunction: createBox() }
  return { source, type: kind }
}

type Methods =
  | 'setGeometryEdit'
  | 'setDrawTool'
  | 'setMeasureTool'
  | 'setPinTool'
  | 'setRectTool'
  | 'setShapeTool'
  | 'showArea'
  | 'finishDrawing'
  | 'startAt'
  | 'undoVertex'
  | 'refreshSnap'
  | 'setVertexRemoval'
  | 'setEditOptions'
  | 'setGuide'
  | 'setLabelTool'
  | 'placeVertex'
  | 'watchDrawing'

export interface MapToolset {
  methods: Pick<MapHandle, Methods>
  /** Trwa rysowanie, pomiar albo edycja: kliknięcia to wierzchołki, nie wybór obiektów. */
  busy(): boolean
}

export function createTools(map: Map, pointSource: VectorSource, gmlLayers: GmlMapLayers, hits: MapStack['hits']): MapToolset {
  const crsNow = () => map.getView().getProjection().getCode()
  const pinSource = new VectorSource()
  const pinLayer = new VectorLayer({
    source: pinSource,
    zIndex: 40,
    style: new Style({
      stroke: new Stroke({ color: '#dc2626', width: 3 }),
      image: new Circle({ radius: 6, fill: new Fill({ color: '#dc2626' }), stroke: new Stroke({ color: '#fff', width: 2 }) }),
    }),
  })
  let pinTool: PointerInteraction | null = null
  // Obszar pobierania narysowany prostokątem (przerywana ramka).
  const areaSource = new VectorSource()
  const areaLayer = new VectorLayer({
    source: areaSource,
    zIndex: 39,
    style: new Style({
      stroke: new Stroke({ color: '#2563eb', width: 2, lineDash: [8, 6] }),
      fill: new Fill({ color: 'rgba(37, 99, 235, 0.08)' }),
    }),
  })
  let rectTool: PointerInteraction | null = null
  map.addLayer(pinLayer)
  map.addLayer(areaLayer)
  /** Trwające rysowanie (pomiar, zaznaczanie obszarem, nowy obiekt) i jego szkic. */
  let drawing: { tool: Draw; sketch: Feature | null } | null = null
  const track = (tool: Draw) => {
    const d: { tool: Draw; sketch: Feature | null } = { tool, sketch: null }
    drawing = d
    tool.on('drawstart', (e) => (d.sketch = e.feature))
    tool.on(['drawend', 'drawabort'], () => (d.sketch = null))
  }
  let removeVertex = false
  /** Narzędzie edycji i przyciąganie (pasek edycji). */
  let edit: { mode: 'vertex' | 'delete' | 'move'; snap: SnapKind[] } = { mode: 'vertex', snap: ['vertex', 'cross', 'edge'] }
  /** Trwająca edycja geometrii: obiekt i odbiorca zmian, do przełączania narzędzi bez utraty obiektu. */
  let editing: { feature: Feature; onChange: (geojson: string) => void } | null = null
  let shapeTool: Draw | null = null
  let labelTool: PointerInteraction | null = null
  // Edycja geometrii: obiekt na osobnej warstwie z wierzchołkami, przyciąganie do punktów i GML.
  const editSource = new VectorSource()
  const editLayer = new VectorLayer({
    source: editSource,
    zIndex: 43,
    style: [
      new Style({
        stroke: new Stroke({ color: '#a855f7', width: 3 }),
        fill: new Fill({ color: 'rgba(168, 85, 247, 0.12)' }),
        image: new Circle({ radius: 6, fill: new Fill({ color: '#a855f7' }), stroke: new Stroke({ color: '#fff', width: 2 }) }),
      }),
      new Style({
        image: new Circle({ radius: 4, fill: new Fill({ color: '#fff' }), stroke: new Stroke({ color: '#a855f7', width: 2 }) }),
        geometry: (f) => {
          const g = f.getGeometry() as SimpleGeometry | undefined
          if (!g || typeof g.getFlatCoordinates !== 'function') return undefined
          const flat = g.getFlatCoordinates()
          const st = g.getStride()
          const pts: number[][] = []
          for (let i = 0; i + 1 < flat.length; i += st) pts.push([flat[i], flat[i + 1]])
          return new MultiPoint(pts)
        },
      }),
    ],
  })
  map.addLayer(editLayer)
  const snapSource = new VectorSource()
  /** Przyciąganie i wymuszenia bieżącego narzędzia; ustawienia przechodzą na następne. */
  let precise: Precise | null = null
  let guide: Guide = {}
  let watch: { live: (v: Live | null) => void; used: () => void } | null = null
  const makePrecise = (draw: Draw | null) => {
    precise = new Precise(snapSource)
    precise.kinds = new Set(edit.snap)
    if (draw) {
      precise.guide = guide
      precise.onlive = (v) => watch?.live(v)
      precise.onvertex = () => {
        guide = precise?.guide ?? {}
        watch?.used()
      }
      precise.follow(draw)
    }
    return precise
  }
  let editTools: Interaction[] = []
  const dropEditTools = () => {
    for (const t of editTools) map.removeInteraction(t)
    editTools = []
    precise = null
    editSource.clear()
    snapSource.clear()
  }
  /** Narzędzia edytowanego obiektu: wierzchołki (przesuwanie, wstawianie, usuwanie) albo przesuwanie całości. */
  const addEditTools = () => {
    if (!editing) return
    const { feature: f, onChange } = editing
    const changed = () => {
      const g = f.getGeometry()
      if (g) onChange(geojson.writeGeometry(g, { decimals: 4 }))
    }
    const tools: Interaction[] = []
    if (edit.mode === 'move') {
      const t = new Translate({ features: new Collection([f]) })
      t.on('translateend', changed)
      tools.push(t)
    } else {
      const modify = new Modify({
        source: editSource,
        pixelTolerance: 10,
        deleteCondition: (e) => singleClick(e) && (removeVertex || altKeyOnly(e)),
        insertVertexCondition: () => !removeVertex,
      })
      modify.on('modifyend', changed)
      tools.push(modify)
    }
    tools.push(makePrecise(null))
    editTools = tools
    editTools.forEach((t) => map.addInteraction(t))
  }
  /** Przyciąganie: punkty projektu i obiekty GML w widoku (z zapasem). */
  const fillSnap = () => {
    snapSource.clear()
    const ext = buffer(map.getView().calculateExtent(map.getSize()), 50)
    const fs: Feature[] = pointSource.getFeatures().map((f) => new Feature(f.getGeometry()?.clone()))
    for (const g of gmlLayers.geometriesIn(ext, 5000)) fs.push(new Feature(g))
    snapSource.addFeatures(fs)
  }
  const geojson = new GeoJSON()
  // Pomiary odległości i powierzchni (żółte z opisem).
  const measureSource = new VectorSource()
  const measureLayer = new VectorLayer({ source: measureSource, zIndex: 42 })
  map.addLayer(measureLayer)
  let measureTool: Draw | null = null

  const methods: MapToolset['methods'] = {
    finishDrawing() {
      const g = drawing?.sketch?.getGeometry()
      if (!drawing || !g) return false
      // Szkic ma dodatkowy wierzchołek pod kursorem, a pierścień także powtórzony pierwszy.
      const n = g instanceof Polygon ? g.getCoordinates()[0].length - 2 : g instanceof LineString ? g.getCoordinates().length - 1 : 9
      if (n < (g instanceof Polygon ? 3 : 2)) return false
      drawing.tool.finishDrawing()
      return true
    },
    startAt(p) {
      drawing?.tool.appendCoordinates([[p.y, p.x]])
    },
    refreshSnap() {
      if (editTools.length) fillSnap()
    },
    undoVertex() {
      drawing?.tool.removeLastPoint()
    },
    setGuide(g) {
      guide = g
      precise?.setGuide(g)
    },
    placeVertex: () => precise?.place() ?? false,
    watchDrawing(w) {
      watch = w
    },
    setVertexRemoval(on) {
      removeVertex = on
    },
    setGeometryEdit(text, onChange) {
      dropEditTools()
      editing = null
      if (!text) return
      const f = new Feature(geojson.readGeometry(text) ?? undefined)
      editSource.addFeature(f)
      editing = { feature: f, onChange }
      fillSnap()
      addEditTools()
    },
    setEditOptions(o) {
      const same = edit.mode === o.mode
      edit = o
      if (precise) precise.kinds = new Set(o.snap)
      if (same) return
      removeVertex = o.mode === 'delete'
      if (editing) {
        for (const t of editTools) map.removeInteraction(t)
        editTools = []
        addEditTools()
      }
    },
    setDrawTool(kind, onDone, shape = 'polyline') {
      dropEditTools()
      if (!kind) return
      fillSnap()
      const draw = new Draw(drawOptions(editSource, kind, shape))
      track(draw)
      draw.on('drawend', (e) => {
        const g = e.feature.getGeometry()
        if (g) onDone(geojson.writeGeometry(g, { decimals: 4 }))
        setTimeout(() => editSource.clear())
      })
      editTools = [draw, makePrecise(draw)]
      editTools.forEach((t) => map.addInteraction(t))
    },
    setLabelTool(onMove) {
      if (labelTool) map.removeInteraction(labelTool)
      labelTool = null
      if (!onMove) return
      let grabbed: Feature | null = null
      let sign: ReturnType<SignMap['grab']> = null
      let from: number[] = []
      let start: number[] = []
      const find = (pixel: number[]) =>
        map.forEachFeatureAtPixel(pixel, (f) => (f instanceof Feature && f.get('home') ? f : undefined), { layerFilter: (l) => l === gmlLayers.labelLayer, hitTolerance: 4 }) ?? null
      labelTool = new PointerInteraction({
        handleDownEvent(e) {
          sign = gmlLayers.signs?.grab(e.coordinate, 4 * map.getView().getResolution()!) ?? null
          if (sign) return true
          grabbed = find(e.pixel)
          if (!grabbed) return false
          from = e.coordinate
          const g = grabbed.getGeometry()
          start = g instanceof Point ? g.getCoordinates() : from
          return true
        },
        handleDragEvent(e) {
          if (sign) sign.drag(e.coordinate, shiftKeyOnly(e))
          if (grabbed) gmlLayers.placeLabel(grabbed, [start[0] + e.coordinate[0] - from[0], start[1] + e.coordinate[1] - from[1]])
        },
        handleMoveEvent(e) {
          const el = map.getTargetElement()
          if (el) el.style.cursor = gmlLayers.signs?.grab(e.coordinate, 4 * map.getView().getResolution()!) || find(e.pixel) ? 'grab' : ''
        },
        handleUpEvent(e) {
          sign?.drop(altKeyOnly(e))
          sign = null
          if (!grabbed) return false
          const at = [start[0] + e.coordinate[0] - from[0], start[1] + e.coordinate[1] - from[1]]
          const still = at[0] === start[0] && at[1] === start[1]
          const r = !still || altKeyOnly(e) ? gmlLayers.placeLabel(grabbed, still ? null : at) : null
          grabbed = null
          if (r) onMove(r.key, r.by)
          return false
        },
      })
      map.addInteraction(labelTool)
    },
    setMeasureTool(kind, label) {
      if (measureTool) map.removeInteraction(measureTool)
      measureTool = null
      measureSource.clear()
      if (!kind) return
      const coordsOf = (g: Geometry): number[][] =>
        g.getType() === 'Polygon' ? (g as Polygon).getCoordinates()[0].slice(0, -1) : (g as LineString).getCoordinates()
      const text = (f: Feature) => {
        const g = f.getGeometry()
        if (!g) return ''
        const c = coordsOf(g)
        return c.length > 1 ? label(c, crsNow()) : ''
      }
      const styleOf = (f: Feature, sketch: boolean) => {
        const g = f.getGeometry()
        const t = text(f)
        const at = g?.getType() === 'Polygon' ? (g as Polygon).getInteriorPoint() : g?.getType() === 'LineString' ? new Point((g as LineString).getLastCoordinate()) : null
        return [
          new Style({
            stroke: new Stroke({ color: '#111', width: 5 }),
          }),
          new Style({
            stroke: new Stroke({ color: '#facc15', width: 2.5, lineDash: sketch ? [6, 6] : undefined }),
            fill: new Fill({ color: 'rgba(250, 204, 21, 0.15)' }),
            image: new Circle({ radius: 4, fill: new Fill({ color: '#facc15' }) }),
          }),
          ...(at && t
            ? [
                new Style({
                  geometry: at,
                  text: new Text({
                    text: t,
                    font: 'bold 13px sans-serif',
                    offsetY: -16,
                    fill: new Fill({ color: '#111' }),
                    backgroundFill: new Fill({ color: 'rgba(255, 255, 255, 0.92)' }),
                    padding: [3, 5, 3, 5],
                    overflow: true,
                  }),
                }),
              ]
            : []),
        ]
      }
      measureLayer.setStyle((f) => styleOf(f as Feature, false))
      const draw = new Draw({
        source: measureSource,
        type: kind === 'area' ? 'Polygon' : 'LineString',
        style: (f) => (f.getGeometry()?.getType() === 'Point' ? new Style({ image: new Circle({ radius: 4, fill: new Fill({ color: '#facc15' }) }) }) : styleOf(f as Feature, true)),
      })
      // Nowy pomiar zastępuje poprzedni, z Shift dokłada.
      draw.on('drawstart', (e) => {
        const ev = (e as unknown as { originalEvent?: MouseEvent }).originalEvent
        if (!ev?.shiftKey) measureSource.clear()
      })
      map.addInteraction(draw)
      measureTool = draw
      track(draw)
    },
    setPinTool(onPick) {
      if (pinTool) map.removeInteraction(pinTool)
      pinTool = null
      pinSource.clear()
      const el = map.getTargetElement()
      if (el) el.style.cursor = onPick ? 'crosshair' : ''
      if (!onPick) return
      let p0: number[] | null = null
      let line: Feature<LineString> | null = null
      pinTool = new PointerInteraction({
        handleDownEvent(e) {
          p0 = e.coordinate
          line = new Feature(new LineString([p0, p0]))
          pinSource.clear()
          pinSource.addFeatures([new Feature(new Point(p0)), line])
          return true
        },
        handleDragEvent(e) {
          if (p0) line?.getGeometry()?.setCoordinates([p0, e.coordinate])
        },
        handleUpEvent(e) {
          if (!p0) return false
          const view = map.getView()
          onPick({
            p0,
            p1: e.coordinate,
            extent: view.calculateExtent(map.getSize()),
            resolution: view.getResolution() ?? 1,
            crs: crsNow(),
          })
          p0 = null
          setTimeout(() => pinSource.clear(), 800)
          return false
        },
      })
      map.addInteraction(pinTool)
    },
    setRectTool(onDone) {
      if (rectTool) map.removeInteraction(rectTool)
      rectTool = null
      const el = map.getTargetElement()
      if (el) el.style.cursor = onDone ? 'crosshair' : ''
      if (!onDone) return
      let p0: number[] | null = null
      let box: Feature<Polygon> | null = null
      const ring = (a: number[], b: number[]) => [[a, [b[0], a[1]], b, [a[0], b[1]], a]]
      rectTool = new PointerInteraction({
        handleDownEvent(e) {
          p0 = e.coordinate
          box = new Feature(new Polygon(ring(p0, p0)))
          areaSource.clear()
          areaSource.addFeature(box)
          return true
        },
        handleDragEvent(e) {
          if (p0) box?.getGeometry()?.setCoordinates(ring(p0, e.coordinate))
        },
        handleUpEvent(e) {
          if (!p0) return false
          const ext = boundingExtent([p0, e.coordinate])
          p0 = null
          // Kliknięcie bez przeciągnięcia nie jest obszarem.
          if (ext[2] - ext[0] > 0 && ext[3] - ext[1] > 0) onDone(ext, crsNow())
          else areaSource.clear()
          return false
        },
      })
      map.addInteraction(rectTool)
    },
    setShapeTool(kind, onDone) {
      if (shapeTool) map.removeInteraction(shapeTool)
      shapeTool = null
      if (!kind) return
      const draw = new Draw({
        source: areaSource,
        type: kind === 'polygon' ? 'Polygon' : 'Circle',
        geometryFunction: kind === 'box' ? createBox() : undefined,
        style: new Style({
          stroke: new Stroke({ color: '#f97316', width: 2, lineDash: [8, 6] }),
          fill: new Fill({ color: 'rgba(249, 115, 22, 0.08)' }),
          image: new Circle({ radius: 5, fill: new Fill({ color: '#f97316' }) }),
        }),
      })
      let additive = false
      draw.on('drawstart', (e) => {
        areaSource.clear()
        const ev = (e as unknown as { originalEvent?: MouseEvent }).originalEvent
        additive = !!ev && (ev.shiftKey || ev.ctrlKey || ev.metaKey)
      })
      draw.on('drawend', (e) => {
        const g = e.feature.getGeometry() as Geometry
        const shape = g.getType() === 'Circle' ? fromCircle(g as Circle_, 96) : (g as Polygon)
        e.feature.setGeometry(shape)
        // Obszar zostaje na mapie do następnego zaznaczenia.
        setTimeout(() => {
          areaSource.clear()
          areaSource.addFeature(new Feature(shape))
        })
        const test = (x: Geometry) => touches(shape, x)
        const gml = gmlLayers.keysIn(shape.getExtent(), test)
        onDone({ overlays: hits(test), gml, shape: shape.getCoordinates()[0], crs: crsNow() }, additive)
      })
      map.addInteraction(draw)
      shapeTool = draw
      track(draw)
    },
    showArea(extent, crs) {
      if (rectTool) return
      areaSource.clear()
      if (!extent) return
      const ext = crs === crsNow() ? extent : transformExtent(extent, crs, crsNow())
      const [a, b, c, d] = ext
      areaSource.addFeature(new Feature(new Polygon([[[a, b], [c, b], [c, d], [a, d], [a, b]]])))
    },
  }
  return { methods, busy: () => !!shapeTool || !!labelTool || !!measureTool || editTools.length > 0 }
}
