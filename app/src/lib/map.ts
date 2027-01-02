// Mapa OpenLayers: widok, punkty projektu, szkic obliczenia, warstwy z plików i znaczniki. Podkład, usługi
// i kolejność warstw są w `mapstack.ts`, narzędzia rysowania w `maptools.ts`, a typy w `mapapi.ts`.
import 'ol/ol.css'
import Feature from 'ol/Feature'
import Map from 'ol/Map'
import { defaults as defaultControls, ScaleLine } from 'ol/control'
import View from 'ol/View'
import { boundingExtent, containsCoordinate } from 'ol/extent'
import { defaults as defaultInteractions } from 'ol/interaction/defaults'
import { dur, MOTION } from './motion'
import DragRotate from 'ol/interaction/DragRotate'
import PinchRotate from 'ol/interaction/PinchRotate'
import { Circle as CircleShape, GeometryCollection, LineString, MultiLineString, MultiPoint, Point, Polygon } from 'ol/geom'
import VectorLayer from 'ol/layer/Vector'
import VectorImageLayer from 'ol/layer/VectorImage'
import { get as getProjection, transform, transformExtent } from 'ol/proj'
import WKT from 'ol/format/WKT'
import VectorSource from 'ol/source/Vector'
import { Circle, Fill, RegularShape, Stroke, Style, Text } from 'ol/style'
import { isPolish } from './crs'
import type { Outline } from './pl/gugik.svelte'
import { GmlMapLayers } from './gmlmap'
import { toGeo, toOl, type Callbacks, type MapHandle, type MapOptions, type MapPoint } from './mapapi'
import { createStack } from './mapstack'
import { createTools } from './maptools'

const HALO = new Stroke({ color: '#111', width: 3 })

function labelled(radius: number, color: string, font: string): Style {
  return new Style({
    image: new Circle({
      radius,
      fill: new Fill({ color }),
      stroke: new Stroke({ color: '#111', width: 2 }),
    }),
    text: new Text({
      offsetY: -(radius + 9),
      font,
      fill: new Fill({ color: '#fff' }),
      stroke: HALO,
    }),
  })
}

/** Mapa OpenLayers za uchwytem, dla map o wspólnym widoku. */
const inner = new WeakMap<MapHandle, Map>()

export function createMap(target: HTMLElement, crs: string, cb: Callbacks, o: MapOptions = {}): MapHandle {
  // Jeden styl na warstwę, z podmienianą etykietą: tani nawet dla tysięcy punktów.
  const pointStyle = labelled(4.5, '#38bdf8', '12px sans-serif')
  const selectedStyle = labelled(7, '#fbbf24', 'bold 13px sans-serif')
  const resultStyle = labelled(6, '#f43f5e', 'bold 13px sans-serif')

  const pointSource = new VectorSource()
  let selectedPoints: ReadonlySet<string> = new Set()
  const pointLayer = new VectorLayer({
    source: pointSource,
    declutter: true,
    style: (f) => {
      const style = f.get('selected') ? selectedStyle : pointStyle
      style.getText()!.setText(f.get('pid') as string)
      return style
    },
  })
  const sketchSource = new VectorSource()
  const sketchLayer = new VectorLayer({
    source: sketchSource,
    style: (f) => {
      if (f.getGeometry()!.getType() === 'Point') {
        resultStyle.getText()!.setText((f.get('label') as string | undefined) ?? '')
        return resultStyle
      }
      return sketchStyle
    },
  })
  const sketchStyle = new Style({
    stroke: new Stroke({ color: '#fbbf24', width: 2.5, lineDash: [8, 5] }),
    fill: new Fill({ color: 'rgb(251 191 36 / 0.18)' }),
  })
  // Wynik wyszukiwania: obrys działki albo punkt adresu (żółty z ciemną obwódką).
  const searchSource = new VectorSource()
  const searchLayer = new VectorLayer({
    source: searchSource,
    zIndex: 41,
    style: [
      new Style({ stroke: new Stroke({ color: '#111', width: 5 }) }),
      new Style({
        stroke: new Stroke({ color: '#facc15', width: 3 }),
        fill: new Fill({ color: 'rgba(250, 204, 21, 0.15)' }),
        image: new Circle({ radius: 7, fill: new Fill({ color: '#facc15' }), stroke: new Stroke({ color: '#111', width: 2 }) }),
      }),
    ],
  })

  // Podgląd pobierania: jeden obiekt mapy na stronę wyniku, rysowany do obrazu, więc przesuwanie zostaje płynne.
  const outlineSource = new VectorSource()
  const outlineLayer = new VectorImageLayer({
    source: outlineSource,
    zIndex: 39,
    style: new Style({
      stroke: new Stroke({ color: '#b45309', width: 1.2 }),
      image: new Circle({ radius: 3, fill: new Fill({ color: '#b45309' }) }),
    }),
  })
  let outlined: { list: Outline[]; crs: string } = { list: [], crs: '' }

  const lead = o.follow && inner.get(o.follow)
  const map = new Map({
    target,
    // Domyślnie OpenLayers przesuwa mapę z `tabindex` dopiero, gdy ma fokus, więc po dotknięciu
    // czegokolwiek obok pierwsze przeciągnięcie (i kółko myszy) nic nie robiło.
    interactions: o.still ? [] : defaultInteractions({ onFocusOnly: false }),
    pixelRatio: o.pixelRatio,
    // Palec zawsze trochę drga: dopiero wyraźny ruch jest przesuwaniem, a nie dotknięciem.
    moveTolerance: navigator.maxTouchPoints > 0 ? 5 : 1,
    layers: [sketchLayer, pointLayer, outlineLayer, searchLayer],
    view:
      lead?.getView() ??
      new View({
        projection: crs,
        center: transform([21.0122, 52.2297], 'EPSG:4326', crs),
        resolution: 2,
      }),
    controls: lead ? defaultControls({ rotate: false, zoom: false }) : o.still ? [] : defaultControls({ rotate: false }).extend([new ScaleLine({ units: 'metric', bar: true, steps: 4, text: false, minWidth: 110 })]),
  })

  // Prawy przycisk otwiera menu: nie przesuwa mapy ani nie stawia wierzchołka.
  for (const type of ['pointerdown', 'pointerdrag', 'pointerup'] as const)
    map.on(type as 'pointerdrag', (e) => {
      const ev = e.originalEvent as PointerEvent | undefined
      if (ev?.button === 2 || ev?.buttons === 2) return false
    })
  map.on('pointermove', (e) => cb.onPointer(toGeo(e.coordinate)))
  // Gest przerwany przez system (pointercancel) OpenLayers zgłasza jak kliknięcie; to nie jest wybór obiektu.
  let cancelledAt = 0
  target.addEventListener('pointercancel', () => (cancelledAt = Date.now()), true)
  map.on('singleclick', (e) => {
    if (Date.now() - cancelledAt < 500) return
    // Rysowanie obszaru zaznaczenia: kliknięcia to wierzchołki, nie wybór obiektów.
    if (tools.busy()) return
    const ev = e.originalEvent as PointerEvent
    const touch = ev.pointerType === 'touch'
    const hit = pointAtPixel(e.pixel, touch)
    const res = map.getView().getResolution()!
    const gmlHit = hit ? null : gmlLayers.pick(e.coordinate, (touch ? 10 : 5) * res, res)
    cb.onClick(toGeo(e.coordinate), hit ?? null, ev.ctrlKey || ev.metaKey || ev.shiftKey, gmlHit ?? null, touch)
  })
  const pointAtPixel = (pixel: number[], touch: boolean) =>
    map.forEachFeatureAtPixel(pixel, (f) => f.get('pid') as string | undefined, { layerFilter: (l) => l === pointLayer, hitTolerance: touch ? 14 : 8 })
  target.addEventListener('pointerleave', () => cb.onPointer(null))
  const gmlLayers = new GmlMapLayers(map)
  map.on('moveend', () => cb.onMoveEnd())
  // Zmiana układu zakłada nowy widok, więc obrót śledzimy w każdym kolejnym.
  const watchTurn = () => {
    map.getView().on('change:rotation', () => cb.onTurn?.(map.getView().getRotation()))
    cb.onTurn?.(map.getView().getRotation())
  }
  map.on('change:view', watchTurn)
  watchTurn()
  /** Widok spoza obszaru układu (np. z Polski na układ brytyjski): pokazuje obszar, dla którego układ jest. */
  const showArea = (code: string) => {
    const area = getProjection(code)?.getExtent()
    if (area && !isPolish(code) && !containsCoordinate(area, map.getView().getCenter() ?? [])) map.getView().fit(area)
  }
  if (!lead) showArea(crs)
  const stack = createStack(map, pointLayer, gmlLayers, cb)
  const follow = () => {
    const was = map.getView().getProjection().getCode()
    map.setView(lead!.getView())
    if (map.getView().getProjection().getCode() !== was) stack.rebuild()
  }
  lead?.on('change:view', follow)
  const tools = createTools(map, pointSource, gmlLayers, stack.hits)
  const crsNow = () => map.getView().getProjection().getCode()

  // Zgłoszenia kontroli jakości: czerwone (błędy) i pomarańczowe (luki) znaczniki.
  const markSource = new VectorSource()
  const markStyles = (error: boolean) => [
    new Style({
      stroke: new Stroke({ color: error ? '#dc2626' : '#f59e0b', width: 2.5 }),
      fill: new Fill({ color: error ? 'rgba(220, 38, 38, 0.25)' : 'rgba(245, 158, 11, 0.35)' }),
      image: new Circle({ radius: 6, fill: new Fill({ color: error ? '#dc2626' : '#f59e0b' }), stroke: new Stroke({ color: '#fff', width: 2 }) }),
    }),
  ]
  const markStyle = { true: markStyles(true), false: markStyles(false) }
  map.addLayer(
    new VectorLayer({
      source: markSource,
      zIndex: 24,
      style: (f) => markStyle[f.get('error') ? 'true' : 'false'],
    }),
  )
  let notes: Promise<import('./mapnotes').NoteLayer> | null = null
  let wanted: { list: unknown; onchange: unknown } | null = null
  // Pozycja z GPS: okrąg dokładności (68%), kropka i strzałka kierunku ruchu.
  const positionSource = new VectorSource()
  map.addLayer(
    new VectorLayer({
      source: positionSource,
      zIndex: 40,
      style: (f) => {
        if (f.get('acc')) return new Style({ fill: new Fill({ color: 'rgba(37, 99, 235, 0.14)' }), stroke: new Stroke({ color: 'rgba(37, 99, 235, 0.55)', width: 1.5 }) })
        const heading = f.get('heading') as number | null
        const dot = new Style({ image: new Circle({ radius: 8, fill: new Fill({ color: '#2563eb' }), stroke: new Stroke({ color: '#fff', width: 3 }) }) })
        if (heading === null) return dot
        const turn = (heading * Math.PI) / 180
        const arrow = new Style({ image: new RegularShape({ points: 3, radius: 8, rotation: turn, displacement: [0, 16], fill: new Fill({ color: '#2563eb' }), stroke: new Stroke({ color: '#fff', width: 2 }) }) })
        return [arrow, dot]
      },
    }),
  )
  let viewPadding: [number, number, number, number] = [0, 0, 0, 0]
  sketchLayer.setZIndex(30)
  pointLayer.setZIndex(31)
  // Panel obok mapy zmienia jej rozmiar (tryby widoku, tabela, lista obliczeń).
  const resize = new ResizeObserver(() => map.updateSize())
  resize.observe(target)

  const handle: MapHandle = {
    ...stack.methods,
    ...tools.methods,
    signTexts: async (...a) => (await gmlLayers.signs?.automatic(...a)) ?? [],
    signsChanged: () => gmlLayers.signs?.stale(),
    async layersReady() {
      await stack.methods.layersReady()
      await gmlLayers.artReady()
      await gmlLayers.signsReady()
      while (gmlLayers.labelling.size) await new Promise((r) => setTimeout(r, 20))
    },
    setCrs(code) {
      const old = map.getView()
      const from = old.getProjection()
      if (from.getCode() === code) return
      const center = transform(old.getCenter()!, from, code)
      map.setView(
        new View({
          projection: code,
          center: center.every(Number.isFinite) ? center : [0, 0],
          resolution: old.getResolution(),
          rotation: old.getRotation(),
          padding: viewPadding,
        }),
      )
      showArea(code)
      stack.rebuild()
    },
    setPointsVisible(visible) {
      pointLayer.setVisible(visible)
      sketchLayer.setVisible(visible)
    },
    setPoints(points) {
      // Zmiana jednego punktu nie odbudowuje 20 tys. obiektów mapy: istniejące zostają,
      // przesuwane są tylko te o nowych współrzędnych, a usuwane i dodawane te, których ubyło lub przybyło.
      const ids = new Set(points.map((p) => p.id))
      const gone = pointSource.getFeatures().filter((f) => !ids.has(f.getId() as string))
      const fresh = (p: MapPoint) => {
        const f = new Feature(new Point(toOl(p)))
        f.setId(p.id)
        f.set('pid', p.id, true)
        f.set('selected', selectedPoints.has(p.id), true)
        return f
      }
      if (gone.length > 1000) {
        // Wymiana dużej części listy (np. inny projekt): szybciej zbudować źródło od nowa.
        pointSource.clear(true)
        pointSource.addFeatures(points.map(fresh))
        return
      }
      if (gone.length) pointSource.removeFeatures(gone)
      const added: Feature[] = []
      for (const p of points) {
        const f = pointSource.getFeatureById(p.id) as Feature<Point> | null
        if (!f) added.push(fresh(p))
        else {
          const g = f.getGeometry()!
          const [e, n] = g.getCoordinates()
          if (e !== p.y || n !== p.x) g.setCoordinates(toOl(p))
        }
      }
      if (added.length) pointSource.addFeatures(added)
    },
    setSelection(ids) {
      for (const id of selectedPoints) if (!ids.has(id)) pointSource.getFeatureById(id)?.set('selected', false)
      for (const id of ids) if (!selectedPoints.has(id)) pointSource.getFeatureById(id)?.set('selected', true)
      selectedPoints = new Set(ids)
    },
    setSketch({ paths, closed, outlines, results }) {
      sketchSource.clear(true)
      ;[...paths, ...(outlines ?? [])].forEach((path, i) => {
        const coords = path.map(toOl)
        if (closed && i === 0 && coords.length >= 3) {
          sketchSource.addFeature(new Feature(new Polygon([[...coords, coords[0]]])))
        } else if (coords.length >= 2) {
          sketchSource.addFeature(new Feature(new LineString(coords)))
        }
      })
      for (const r of results ?? []) {
        const f = new Feature(new Point(toOl(r)))
        f.set('label', r.label ?? '', true)
        sketchSource.addFeature(f)
      }
    },
    zoomTo(points) {
      if (points.length === 0) return
      const view = map.getView()
      const maxZoom = view.getZoomForResolution(0.25)
      view.fit(boundingExtent(points.map(toOl)), {
        padding: [60, 60, 60, 60],
        maxZoom,
        duration: 300,
      })
    },
    setGmlLayer: (id, data, visible, hidden) => gmlLayers.set(id, data, visible, hidden),
    setGmlVisibility: (id, visible, hidden) => gmlLayers.setVisibility(id, visible, hidden),
    setGmlLabel: (id, i, label) => gmlLayers.setLabel(id, i, label),
    keepGmlLayers: (ids) => gmlLayers.keep(ids),
    setGmlSelection: (keys) => gmlLayers.setSelection(keys),
    gmlExtent: (keys) => (keys.length ? gmlLayers.extent(keys) : null),
    pointAt(clientX, clientY) {
      const b = target.getBoundingClientRect()
      return toGeo(map.getCoordinateFromPixel([clientX - b.left, clientY - b.top]) ?? map.getView().getCenter()!)
    },
    pickPoint: (p, touch) => pointAtPixel(map.getPixelFromCoordinate(toOl(p)), touch) ?? null,
    pickGml(p, touch, layers, hidden) {
      const res = map.getView().getResolution() ?? 1
      return gmlLayers.pickAll(toOl(p), (touch ? 10 : 5) * res, res, layers && new Set(layers), hidden)
    },
    gmlIn: (extent) => gmlLayers.keysIn(extent, () => true),
    viewNow: () => ({ extent: map.getView().calculateExtent(map.getSize()), res: map.getView().getResolution() ?? 1 }),
    zoomToGml(target) {
      const ext = gmlLayers.extent(target)
      if (!ext) return
      const view = map.getView()
      view.fit(ext, { padding: [60, 60, 60, 60], maxZoom: view.getZoomForResolution(0.1), duration: 300 })
    },
    fitExtent(extent, crs) {
      const view = map.getView()
      const ext = crs === crsNow() ? extent : transformExtent(extent, crs, crsNow())
      if (!ext.every(Number.isFinite)) return
      view.fit(ext, { padding: [40, 40, 40, 40], maxZoom: view.getZoomForResolution(0.25), duration: 300 })
    },
    snapshot() {
      // Płótno WebGL można odczytać tylko w tej samej klatce, w której powstało.
      map.renderSync()
      const [w, h] = map.getSize() ?? [1, 1]
      const pr = o.pixelRatio ?? window.devicePixelRatio
      const out = document.createElement('canvas')
      out.width = Math.round(w * pr)
      out.height = Math.round(h * pr)
      const g = out.getContext('2d')!
      g.fillStyle = '#fff'
      g.fillRect(0, 0, out.width, out.height)
      for (const c of target.querySelectorAll<HTMLCanvasElement>('.ol-layers canvas')) {
        if (!c.width || !c.height) continue
        g.globalAlpha = Number((c.parentElement as HTMLElement).style.opacity || c.style.opacity || 1)
        // Tło stylu kafli OpenLayers daje stronie, nie płótnu.
        const ground = (c.parentElement as HTMLElement).style.backgroundColor
        if (ground && c === c.parentElement!.querySelector('canvas')) {
          g.setTransform(1, 0, 0, 1, 0, 0)
          g.fillStyle = ground
          g.fillRect(0, 0, out.width, out.height)
        }
        const m = /^matrix\(([^)]*)\)$/.exec(c.style.transform)?.[1].split(',').map(Number)
        // Bez przekształcenia płótno wypełnia mapę (warstwy z plików, rozmiar w procentach).
        const t = m ?? [w / c.width, 0, 0, h / c.height, 0, 0]
        g.setTransform(t[0] * pr, t[1] * pr, t[2] * pr, t[3] * pr, t[4] * pr, t[5] * pr)
        g.drawImage(c, 0, 0)
      }
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.globalAlpha = 1
      return out
    },
    refreshSize(timeout = 4000) {
      return new Promise<void>((resolve) => {
        const t = setTimeout(resolve, timeout)
        map.once('rendercomplete', () => {
          clearTimeout(t)
          resolve()
        })
        map.updateSize()
        map.render()
      })
    },
    setPadding(padding) {
      viewPadding = padding
      map.getView().padding = padding
    },
    ensureVisible(p) {
      const c = toOl(p)
      const px = map.getPixelFromCoordinate(c)
      const size = map.getSize()
      if (!px || !size) return
      const [t, r, b, l] = viewPadding
      const m = 24
      if (px[0] >= l + m && px[0] <= size[0] - r - m && px[1] >= t + m && px[1] <= size[1] - b - m) return
      map.getView().animate({ center: c, duration: 250 })
    },
    viewState() {
      const v = map.getView()
      return { center: v.getCenter() ?? [0, 0], resolution: v.getResolution() ?? 1, crs: crsNow() }
    },
    setViewState(center, resolution, crs) {
      const v = map.getView()
      // Trwające przybliżanie (np. do świeżo wczytanej warstwy) zmieniłoby ustawiony widok.
      v.cancelAnimations()
      const c = crs === crsNow() ? center : transform(center, crs, crsNow())
      if (!c.every(Number.isFinite) || !(resolution > 0)) return
      v.setCenter(c)
      v.setResolution(resolution)
    },
    setTurn: (turn) => map.getView().setRotation(turn),
    turnNow: () => map.getView().getRotation(),
    turnNorth() {
      const view = map.getView()
      view.cancelAnimations()
      // Najkrótszą drogą, także po kilku pełnych obrotach.
      const now = Math.atan2(Math.sin(view.getRotation()), Math.cos(view.getRotation()))
      view.setRotation(now)
      if (now) view.animate({ rotation: 0, duration: dur(MOTION.slow) })
    },
    lockTurn(on) {
      for (const i of map.getInteractions().getArray()) if (i instanceof PinchRotate || i instanceof DragRotate) i.setActive(!on)
    },
    viewExtent() {
      return { extent: map.getView().calculateExtent(map.getSize()), crs: crsNow() }
    },
    showMarks(marks, crs) {
      markSource.clear(true)
      const tr = (c: number[]) => (crs === crsNow() ? c : transform(c, crs, crsNow()))
      markSource.addFeatures(
        marks.flatMap((m) => {
          const out: Feature[] = [new Feature({ geometry: new Point(tr(m.at)), error: m.error })]
          if (m.ring) out.push(new Feature({ geometry: m.line ? new LineString([...m.ring, m.ring[0]].map(tr)) : new Polygon([[...m.ring, m.ring[0]].map(tr)]), error: m.error }))
          return out
        }),
      )
    },
    async setNotes(list, onchange) {
      if (!notes && !list.length) return
      notes ??= import('./mapnotes').then((m) => new m.NoteLayer(map))
      wanted = { list, onchange }
      const layer = await notes
      // Liczy się ostatnie wywołanie: wcześniejsze mogło czekać na pobranie modułu.
      if (wanted?.list === list) layer.set(list, onchange)
    },
    setPosition(fix) {
      positionSource.clear(true)
      if (!fix) return
      const at = fix.crs === crsNow() ? toOl(fix) : transform(toOl(fix), fix.crs, crsNow())
      const area = new Feature(new CircleShape(at, fix.acc))
      area.set('acc', fix.acc)
      const dot = new Feature(new Point(at))
      dot.set('heading', fix.heading)
      positionSource.addFeatures([area, dot])
    },
    setOutlines(list) {
      const crs = crsNow()
      const same = outlined.crs === crs && outlined.list.every((x, i) => list[i] === x)
      if (!same) outlineSource.clear()
      const fresh = same ? list.slice(outlined.list.length) : list
      outlined = { list, crs }
      outlineSource.addFeatures(
        fresh.map((x) => new Feature(new GeometryCollection([new MultiLineString(x.lines), new MultiPoint(x.points)]).transform(x.crs, crs))),
      )
    },
    showSearch(wkt, crs = 'EPSG:2180') {
      searchSource.clear()
      if (!wkt) return
      try {
        const f = new WKT().readFeature(wkt.replace(/^SRID=\d+;/, ''), { dataProjection: crs, featureProjection: crsNow() })
        if (f) searchSource.addFeature(f)
      } catch {
        /* nieczytelny WKT: bez wyróżnienia */
      }
    },
    destroy() {
      stack.dispose()
      resize.disconnect()
      lead?.un('change:view', follow)
      map.setTarget(undefined)
    },
  }
  inner.set(handle, map)
  return handle
}
