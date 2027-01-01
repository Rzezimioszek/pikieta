// Stos warstw mapy: podkład, usługi, rastry i kolejność rysowania według drzewa warstw, a także obiekty
// nakładek wektorowych (tabela, zaznaczenie, zapis) i identyfikacja pod kliknięciem.
import { isRaster } from './services'
import { gpuOn } from './gpu.svelte'
import { areaIn } from './servicearea'
import { T } from './i18n'
import Feature from 'ol/Feature'
import type Map from 'ol/Map'
import { buffer } from 'ol/extent'
import type { Geometry } from 'ol/geom'
import GeoJSON from 'ol/format/GeoJSON'
import WKT from 'ol/format/WKT'
import type BaseLayer from 'ol/layer/Base'
import ImageLayer from 'ol/layer/Image'
import TileLayer from 'ol/layer/Tile'
import { transformExtent } from 'ol/proj'
import TileGrid from 'ol/tilegrid/TileGrid'
import VectorLayer from 'ol/layer/Vector'
import ImageTile from 'ol/source/ImageTile'
import ImageWMS from 'ol/source/ImageWMS'
import VectorSource from 'ol/source/Vector'
import { Circle, Fill, Stroke, Style } from 'ol/style'
import { getUid } from 'ol/util'
import type { GmlMapLayers, GmlRun } from './gmlmap'
import type { IdentifyItem } from './identify'
import { toOl, type Callbacks, type MapHandle, type OverlaySpec, type RasterSpec, type StackItem } from './mapapi'
import { buildLayer, setParts, setTime, VECTOR_MAX_RES, type LayerStatus } from './maplayers'
import type { WmsService } from './services'
import { dur, MOTION } from './motion'

type Methods =
  | 'setBasemap'
  | 'setOverlays'
  | 'setStack'
  | 'setRasters'
  | 'overlayRows'
  | 'setOverlaySelection'
  | 'pickOverlay'
  | 'zoomToOverlay'
  | 'overlayExport'
  | 'identify'
  | 'overlaysAt'
  | 'overlayInfo'
  | 'markOverlay'
  | 'clearIdentify'
  | 'layersReady'

export interface MapStack {
  methods: Pick<MapHandle, Methods>
  /** Po zmianie układu mapy: podkład i usługi budowane od nowa. */
  rebuild(): void
  /** Obiekty widocznych nakładek wektorowych spełniające warunek, według nakładki. */
  hits(test: (g: Geometry) => boolean): Record<string, string[]>
  dispose(): void
}

export function createStack(map: Map, pointLayer: BaseLayer, gmlLayers: GmlMapLayers, cb: Callbacks): MapStack {
  // Kolejność rysowania: podkład 0, warstwy z drzewa od 1 do 10 (bez względu na ich liczbę), etykiety
  // i zaznaczenia 20–24, szkic 30, punkty 31 (niżej, gdy w drzewie coś leży nad nimi).
  let stack: StackItem[] = []
  let basemap: { layer: BaseLayer; service: WmsService; key: string } | null = null
  let wantedBase: WmsService | null = null
  let overlaySpecs: OverlaySpec[] = []
  interface Slot {
    layer: BaseLayer | null
    key: string
    /** Odłącza wczytywanie obiektów dla widoku (warstwy wektorowe). */
    detach?: () => void
  }
  const dropSlot = (slot: Slot) => {
    slot.detach?.()
    if (slot.layer) map.removeLayer(slot.layer)
  }
  /** Płynne włączanie i wyłączanie warstwy: krycie od 0 do `opacity` albo do 0 (wtedy na koniec ukryta). */
  const fades = new WeakMap<BaseLayer, { raf: number; visible: boolean; opacity: number }>()
  function show(layer: BaseLayer, visible: boolean, opacity: number, done?: () => void) {
    const now = fades.get(layer)
    if (now && now.visible === visible) {
      now.opacity = opacity
      return
    }
    if (now) cancelAnimationFrame(now.raf)
    fades.delete(layer)
    const ms = dur(MOTION.base)
    if (!ms || (!now && layer.getVisible() === visible)) {
      layer.setVisible(visible)
      layer.setOpacity(opacity)
      return done?.()
    }
    const from = now ? layer.getOpacity() : visible ? 0 : layer.getOpacity()
    const state = { raf: 0, visible, opacity }
    const t0 = performance.now()
    layer.setOpacity(from)
    layer.setVisible(true)
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / ms)
      const e = 1 - (1 - k) ** 3
      layer.setOpacity(from + ((visible ? state.opacity : 0) - from) * e)
      if (k < 1) return void (state.raf = requestAnimationFrame(step))
      fades.delete(layer)
      layer.setVisible(visible)
      layer.setOpacity(state.opacity)
      done?.()
    }
    state.raf = requestAnimationFrame(step)
    fades.set(layer, state)
  }

  const overlays = new globalThis.Map<string, Slot>()
  /** Warstwy w budowie: opis usługi pobiera się przed pierwszym obrazem. */
  const building = new Set<Promise<unknown>>()
  const track = <P>(p: Promise<P>): Promise<P> => {
    building.add(p)
    p.then(() => building.delete(p), () => building.delete(p))
    return p
  }
  const crsNow = () => map.getView().getProjection().getCode()
  /** Klucz źródła: zmiana układu albo definicji usługi wymaga zbudowania warstwy od nowa. */
  const keyOf = (s: WmsService) => [crsNow(), s.kind ?? 'wms', s.url, s.layers, s.color ?? '', s.axis ?? 'auto', JSON.stringify(s.where ?? []), s.rev ?? 0, s.limit ?? '', s.timeout ?? '', s.tileStyle ? [s.tileStyle.url, s.tileStyle.off, s.tileStyle.ground].join() : '', isRaster(s.kind ?? 'wms') ? '' : gpuOn()].join('|')
  const status = (id: string) => (st: LayerStatus) => cb.onLayerStatus(id, st)
  const zAt = (i: number) => 1 + (9 * i) / Math.max(1, stack.length)
  const zOf = (ref: string) => zAt(Math.max(0, stack.findIndex((s) => s.ref === ref)))

  async function applyBasemap() {
    const s = wantedBase
    if (!s) {
      if (basemap) map.removeLayer(basemap.layer)
      basemap = null
      return
    }
    const key = `${s.id}|${keyOf(s)}`
    // Ta sama mapa z inną datą: wystarczy nowe zapytanie o obraz.
    if (basemap?.key === key && s.at) return setTime(basemap.layer, s.at)
    const layer = await track(buildLayer(s, crsNow(), true, status(s.id)))
    if (wantedBase !== s) return
    layer.setZIndex(0)
    // Nowy podkład przenika stary, który znika dopiero potem; pierwszy pojawia się od razu.
    const old = basemap?.layer
    if (old) layer.setVisible(false)
    map.addLayer(layer)
    basemap = { layer, service: s, key }
    if (old) show(layer, true, 1, () => map.removeLayer(old))
  }

  /** Czy warstwa ma wczytać całą usługę. */
  function setWhole(layer: BaseLayer, o: OverlaySpec) {
    if (!layer.get('vector')) return
    const key = o.whole ? JSON.stringify(o.whole) : ''
    if (layer.get('wholeKey') === key) return
    layer.setProperties({ wholeKey: key, total: o.whole?.total, area: areaIn(o.whole?.bbox, crsNow()) }, true)
    // Ponowienie po błędzie: ta sama wartość ma znowu uruchomić wczytywanie.
    if (o.whole) layer.set('whole', false, true)
    layer.set('whole', !!o.whole)
  }

  function applyOverlays() {
    const ids = new Set(overlaySpecs.map((o) => o.service.id))
    for (const [id, slot] of overlays) {
      if (!ids.has(id)) {
        dropSlot(slot)
        overlays.delete(id)
      }
    }
    overlaySpecs.forEach((o) => {
      const id = o.service.id
      const key = keyOf(o.service)
      let slot = overlays.get(id)
      if (!slot || slot.key !== key) {
        if (slot) dropSlot(slot)
        const fresh: Slot = { layer: null, key }
        slot = fresh
        overlays.set(id, fresh)
        track(buildLayer(o.service, crsNow(), false, status(id))).then(
          (layer) => {
            if (overlays.get(id) !== fresh) return
            fresh.layer = layer
            // Stan mógł się zmienić w czasie pobierania opisu usługi.
            const at = overlaySpecs.findIndex((x) => x.service.id === id)
            const spec = overlaySpecs[at] ?? o
            layer.setZIndex(zOf(`s:${id}`))
            layer.setVisible(setParts(layer, spec.service) && spec.visible)
            layer.setOpacity(spec.opacity)
            setTime(layer, spec.service.at)
            setWhole(layer, spec)
            map.addLayer(layer)
            const attach = layer.get('attach') as ((m: Map) => () => void) | undefined
            fresh.detach = attach?.(map)
          },
          (e: Error) => cb.onLayerStatus(id, { state: 'error', text: e.message }),
        )
      }
      slot.layer?.setZIndex(zOf(`s:${id}`))
      setTime(slot.layer, o.service.at)
      if (slot.layer) setWhole(slot.layer, o)
      if (slot.layer) show(slot.layer, setParts(slot.layer, o.service) && o.visible, o.opacity)
    })
  }
  /** Warstwa rastra; `old`: poprzednie, które jeszcze znikają po zmianie stylu. */
  const rasterLayers = new globalThis.Map<string, { layer: TileLayer<ImageTile>; key: string; old: Set<TileLayer<ImageTile>> }>()

  let rasterSpecs: RasterSpec[] = []
  /** Kafle rastra w układzie mapy: silnik liczy każdy z odpowiedniego poziomu piramidy. */
  function rasterSource(r: RasterSpec): ImageTile {
    const crs = crsNow()
    const ext = r.crs === crs ? r.extent : transformExtent(r.extent, r.crs, crs, 16)
    const side = Math.max(ext[2] - ext[0], ext[3] - ext[1]) || 1
    const resolutions = Array.from({ length: 24 }, (_, z) => side / 256 / 2 ** z)
    const dpr = window.devicePixelRatio > 1 ? 2 : 1
    const empty = document.createElement('canvas')
    empty.width = empty.height = 1
    return new ImageTile({
      projection: crs,
      // Bez tego OpenLayers nie przycina kafli do zasięgu rastra: po oddaleniu mapy małego rastra liczy ich miliony i strona staje.
      wrapX: false,
      tileGrid: new TileGrid({ extent: ext, origin: [ext[0], ext[3]], resolutions, tileSize: 256 }),
      tileSize: 256 * dpr,
      // Nowe kafle (przesunięcie, przybliżenie) pojawiają się płynnie; mapa czeka z „gotowe” do końca przejścia.
      transition: dur(MOTION.base),
      loader: async (z, x, y) => {
        const s = 256 * resolutions[z]
        const [w, n] = [ext[0] + x * s, ext[3] - y * s]
        const img = await r.tile(crs, [w, n - s, w + s, n], 256 * dpr)
        return img ? createImageBitmap(img) : empty
      },
    })
  }

  // Obiekty wskazane przy identyfikacji: wyraźny obrys nad nakładkami i GML.
  const highlightSource = new VectorSource()
  const highlightStyle = (k: number) =>
    new Style({
      stroke: new Stroke({ color: '#22d3ee', width: 3.5 + 5 * k }),
      fill: new Fill({ color: `rgba(34, 211, 238, ${0.18 + 0.22 * k})` }),
      image: new Circle({ radius: 8 + 6 * k, stroke: new Stroke({ color: '#22d3ee', width: 3 }) }),
    })
  const restingHighlight = highlightStyle(0)
  const highlightLayer = new VectorLayer({ source: highlightSource, zIndex: 22, style: restingHighlight })
  map.addLayer(highlightLayer)
  /** Wskazany obiekt krótko „pulsuje”: grubszy obrys wraca do zwykłego. */
  let pulseFrame = 0
  function pulse() {
    cancelAnimationFrame(pulseFrame)
    const ms = dur(MOTION.slow * 2)
    if (!ms) return
    const t0 = performance.now()
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / ms)
      highlightLayer.setStyle(k < 1 ? highlightStyle((1 - k) ** 2) : restingHighlight)
      if (k < 1) pulseFrame = requestAnimationFrame(step)
    }
    pulseFrame = requestAnimationFrame(step)
  }
  // Obiekty nakładek zaznaczone w tabeli albo obszarem (pomarańczowe).
  const overlaySelSource = new VectorSource()
  map.addLayer(
    new VectorLayer({
      source: overlaySelSource,
      zIndex: 23,
      style: new Style({
        stroke: new Stroke({ color: '#f97316', width: 3 }),
        fill: new Fill({ color: 'rgba(249, 115, 22, 0.22)' }),
        image: new Circle({ radius: 7, fill: new Fill({ color: '#f97316' }), stroke: new Stroke({ color: '#111', width: 2 }) }),
      }),
    }),
  )
  const overlaySel = new globalThis.Map<string, Set<string>>()
  /** Obiekty nakładki wektorowej wczytane w widoku. */
  const overlayFeatures = (id: string): Feature[] | null => {
    const layer = overlays.get(id)?.layer
    if (!layer?.get('vector')) return null
    return ((layer as unknown as { getSource(): VectorSource | null }).getSource()?.getFeatures() ?? []) as Feature[]
  }
  const propsOf = (f: Feature): Record<string, string> => {
    const out: Record<string, string> = {}
    const gn = f.getGeometryName()
    for (const [k, v] of Object.entries(f.getProperties())) {
      if (k === gn || (v && typeof v === 'object' && 'getType' in (v as object))) continue
      out[k] = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
    }
    return out
  }
  const redrawOverlaySel = () => {
    overlaySelSource.clear(true)
    const out: Feature[] = []
    for (const [id, ids] of overlaySel) {
      if (!ids.size) continue
      for (const f of overlayFeatures(id) ?? []) {
        const g = f.getGeometry()
        if (g && ids.has(getUid(f))) out.push(new Feature(g.clone()))
      }
    }
    overlaySelSource.addFeatures(out)
  }
  let identifyCtrl: AbortController | null = null
  const highlight = (features: Feature[]) => {
    highlightSource.addFeatures(
      features.flatMap((f) => {
        const g = f.getGeometry()
        return g ? [new Feature(g.clone())] : []
      }),
    )
    if (features.length) pulse()
  }

  const methods: MapStack['methods'] = {
    async setBasemap(service) {
      wantedBase = service
      await applyBasemap()
    },
    setOverlays(list) {
      overlaySpecs = list.map((o) => ({ ...o }))
      applyOverlays()
    },
    setStack(items) {
      stack = items
      for (const [id, slot] of overlays) slot.layer?.setZIndex(zOf(`s:${id}`))
      for (const [id, r] of rasterLayers) r.layer.setZIndex(zOf(`r:${id}`))
      const top = stack.length === 0 || stack[stack.length - 1].ref === 'p'
      pointLayer.setZIndex(top ? 31 : zOf('p'))
      // Warstwy z plików rysuje jeden moduł GPU: sąsiednie razem, rozdzielone inną warstwą osobno.
      const runs: GmlRun[] = []
      let open: GmlRun | null = null
      stack.forEach((s, i) => {
        if (!s.ref.startsWith('g:')) {
          open = null
          return
        }
        if (!s.on) return
        const id = s.ref.slice(2)
        if (open && open.opacity === 1 && s.opacity === 1) open.ids.push(id)
        else runs.push((open = { ids: [id], z: zAt(i), opacity: s.opacity }))
      })
      gmlLayers.arrange(runs)
    },
    setRasters(list) {
      rasterSpecs = list
      const ids = new Set(list.map((r) => r.id))
      for (const [id, r] of rasterLayers) {
        if (!ids.has(id)) {
          map.removeLayer(r.layer)
          for (const o of r.old) map.removeLayer(o)
          rasterLayers.delete(id)
        }
      }
      list.forEach((r) => {
        const key = `${crsNow()}|${r.rev}|${r.crs}`
        let have = rasterLayers.get(r.id)
        if (have && have.key !== key) {
          // Nowy styl, maska albo układ: nowa warstwa nad starą, a stara znika, gdy nowa ma już kafle
          // (bez mignięcia pustą mapą).
          const old = have.layer
          have.key = key
          if (!old.getVisible() || !dur(1)) old.setSource(rasterSource(r))
          else {
            const slot = have
            slot.layer = new TileLayer({ source: rasterSource(r) })
            slot.layer.setZIndex(old.getZIndex() ?? 0)
            map.addLayer(slot.layer)
            slot.old.add(old)
            // Gdy mapa nie skończy rysować (np. wciąż przesuwana), stara warstwa i tak znika po chwili.
            let gone = false
            const drop = () => {
              if (gone) return
              gone = true
              clearTimeout(late)
              show(old, false, old.getOpacity(), () => (map.removeLayer(old), slot.old.delete(old)))
            }
            const late = setTimeout(drop, 1500)
            map.once('rendercomplete', drop)
          }
        }
        if (!have) {
          have = { layer: new TileLayer({ source: rasterSource(r) }), key, old: new Set() }
          rasterLayers.set(r.id, have)
          map.addLayer(have.layer)
        }
        have.layer.setZIndex(zOf(`r:${r.id}`))
        show(have.layer, r.visible, r.opacity)
        // Znikająca stara warstwa nie może zasłaniać zmiany krycia ani wyłączenia.
        for (const o of have.old) {
          o.setZIndex(zOf(`r:${r.id}`))
          if (!r.visible) o.setVisible(false)
          else o.setOpacity(Math.min(o.getOpacity(), r.opacity))
        }
      })
    },
    overlayRows(id) {
      const fs = overlayFeatures(id)
      if (!fs) return null
      return fs.map((f) => ({ id: getUid(f), props: propsOf(f), geom: f.getGeometry()?.getType() ?? '' }))
    },
    setOverlaySelection(id, ids) {
      overlaySel.set(id, new Set(ids))
      redrawOverlaySel()
    },
    pickOverlay(p, touch) {
      const pixel = map.getPixelFromCoordinate(toOl(p))
      for (const spec of [...overlaySpecs].reverse()) {
        const layer = overlays.get(spec.service.id)?.layer
        if (!spec.visible || !layer?.get('vector')) continue
        const [f] = map.getFeaturesAtPixel(pixel, { layerFilter: (l) => l === layer, hitTolerance: touch ? 10 : 5 })
        if (f) return { layer: spec.service.id, id: getUid(f) }
      }
      return null
    },
    zoomToOverlay(id, ids) {
      const want = new Set(ids)
      let ext: number[] | null = null
      for (const f of overlayFeatures(id) ?? []) {
        const e = want.has(getUid(f)) ? f.getGeometry()?.getExtent() : undefined
        if (!e) continue
        ext = ext ? [Math.min(ext[0], e[0]), Math.min(ext[1], e[1]), Math.max(ext[2], e[2]), Math.max(ext[3], e[3])] : [...e]
      }
      if (!ext) return
      const pad = Math.max(ext[2] - ext[0], ext[3] - ext[1], 20) * 0.15
      map.getView().fit(buffer(ext, pad), { duration: 250, maxZoom: 22 })
    },
    overlayExport(id, ids) {
      const want = ids ? new Set(ids) : null
      const fs = (overlayFeatures(id) ?? []).filter((f) => !want || want.has(getUid(f)))
      const out = fs.map((f) => {
        const c = new Feature(f.getGeometry()?.clone())
        c.setProperties(propsOf(f))
        return c
      })
      const geojson = new GeoJSON().writeFeatures(out, { dataProjection: 'EPSG:4326', featureProjection: crsNow(), decimals: 8 })
      const wkt = new WKT()
      const rows = fs.map((f) => {
        const g = f.getGeometry()
        return { props: propsOf(f), wkt: g ? wkt.writeGeometry(g, { decimals: 3 }) : '' }
      })
      return { geojson, rows }
    },
    overlaysAt(p, touch) {
      const pixel = map.getPixelFromCoordinate(toOl(p))
      return [...overlaySpecs].reverse().flatMap((spec) => {
        const layer = overlays.get(spec.service.id)?.layer
        if (!spec.visible || !layer?.get('vector')) return []
        const hits = map.getFeaturesAtPixel(pixel, { layerFilter: (l) => l === layer, hitTolerance: touch ? 10 : 5 })
        const ids = [...new Set(hits.map((f) => getUid(f)))]
        return ids.length ? [{ layer: spec.service.id, label: spec.service.label, ids }] : []
      })
    },
    async overlayInfo(layer, ids) {
      const byId = new globalThis.Map((overlayFeatures(layer) ?? []).map((f) => [getUid(f), f]))
      const found = ids.filter((id) => byId.has(id))
      const { toInfo } = await import('./identify')
      return toInfo(found.map((id) => byId.get(id)!)).map((f, i) => ({ ...f, over: { layer, id: found[i] } }))
    },
    markOverlay(at) {
      highlightSource.clear()
      const f = at && overlayFeatures(at.layer)?.find((x) => getUid(x) === at.id)
      if (f) highlight([f])
    },
    identify(p, onItem, only, formats) {
      if (!only) identifyCtrl?.abort()
      highlightSource.clear()
      const ctrl = (only && identifyCtrl) || new AbortController()
      identifyCtrl = ctrl
      const signal = ctrl.signal
      const coord = toOl(p)
      const pixel = map.getPixelFromCoordinate(coord)
      const res = map.getView().getResolution() ?? 1
      const crs = crsNow()
      let n = 0
      for (const spec of [...overlaySpecs].reverse()) {
        const slot = overlays.get(spec.service.id)
        const layer = slot?.layer
        if (!spec.visible || !layer || spec.service.noInfo || (only && !only.includes(spec.service.id))) continue
        const vector = !!layer.get('vector')
        const wms = layer instanceof ImageLayer && layer.getSource() instanceof ImageWMS
        if (!vector && !wms) continue
        // Wszystkie widoczne składowe mają wyłączone informacje.
        if (wms && !(layer.get('query') as string[]).length) continue
        n++
        const base = { id: spec.service.id, label: spec.service.label, features: [] }
        onItem({ ...base, state: 'loading' })
        const done = (r: Omit<IdentifyItem, 'id' | 'label'>, raw: Feature[] = []) => {
          if (signal.aborted) return
          highlight(raw)
          onItem({ ...base, ...r })
        }
        const fail = (e: Error & { formats?: string[]; format?: string }) => !signal.aborted && onItem({ ...base, state: 'error', error: e.message, formats: e.formats, format: e.format })
        // Identyfikacja i zapytania o obiekty ładowane przy pierwszym kliknięciu.
        const info = import('./identify')
        if (vector) {
          const hits = map.getFeaturesAtPixel(pixel, { layerFilter: (l) => l === layer, hitTolerance: 5 }) as Feature[]
          const loaded = res <= VECTOR_MAX_RES && layer.getVisible()
          if (hits.length || loaded) {
            info.then(
              ({ toInfo }) =>
                done({ state: hits.length ? 'done' : 'empty', features: toInfo(hits), source: T('z mapy') }, hits),
              fail,
            )
          } else {
            // Przy małej skali obiekty nie są wczytane: pytamy serwer o mały obszar wokół kliknięcia.
            Promise.all([info, import('./vectorlayers')])
              .then(async ([{ toInfo }, { queryAt }]) => {
                const f = await queryAt(layer, buffer([...coord, ...coord], 5 * res), signal)
                done({ state: f.length ? 'done' : 'empty', features: toInfo(f), source: 'GetFeature' }, f)
              })
              .catch(fail)
          }
        } else {
          info
            .then(({ featureInfo }) =>
              featureInfo(spec.service, layer as ImageLayer<ImageWMS>, coord, res, crs, signal, formats?.[spec.service.id]),
            )
            .then(({ raw, ...r }) => done(r, raw), fail)
        }
      }
      return n
    },
    async layersReady() {
      while (building.size) await Promise.allSettled([...building])
    },
    clearIdentify() {
      identifyCtrl?.abort()
      identifyCtrl = null
      highlightSource.clear()
    },
  }

  return {
    methods,
    rebuild() {
      applyBasemap().catch((e: Error) => {
        if (wantedBase) cb.onLayerStatus(wantedBase.id, { state: 'error', text: e.message })
      })
      applyOverlays()
      methods.setRasters(rasterSpecs)
    },
    hits(test) {
      const out: Record<string, string[]> = {}
      for (const spec of overlaySpecs) {
        if (!spec.visible) continue
        const fs = overlayFeatures(spec.service.id)
        if (!fs) continue
        out[spec.service.id] = fs
          .filter((f) => {
            const g = f.getGeometry()
            return !!g && test(g)
          })
          .map((f) => getUid(f))
      }
      return out
    },
    dispose() {
      identifyCtrl?.abort()
      for (const slot of overlays.values()) slot.detach?.()
    },
  }
}
