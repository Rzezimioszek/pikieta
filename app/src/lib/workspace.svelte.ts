// Praca na mapie: kliknięcia, zaznaczanie, identyfikacja i przybliżanie, a także zmiana układu projektu.
// Mapa jest jedna, więc jej uchwyt i tabele (do przewijania) są stanem modułu.
import { field } from './field.svelte'
import { T } from './i18n'
import { crsLabel } from './crs'
import { epsgOf, transformXY, type XY } from './core'
import { eziudp, unitsAt } from './pl/eziudp.svelte'
import { describeFeature, featureKey, findLayer, gmlSelection, gmlTableClass, layerTab, type GmlLayer } from './gml.svelte'
import { grids } from './grid-engine'
import type { IdentifyItem, InfoFeature } from './identify'
import { rasters } from './raster.svelte'
import { engine } from './gml-engine'
import { hasTable, identify, overlaySelection, serviceOf } from './layers.svelte'
import type { MapHandle, Sketch } from './mapapi'
import { untilFrame } from './perf'
import { placing } from './placing.svelte'
import { coordPick, copyPicked } from './coordpick.svelte'
import { mapDraw } from './mapdraw.svelte'
import { scanMap } from './scanmap.svelte'
import { locate, whatIsHere } from './pl/locate.svelte'
import { currentPortal, openExternal, pin, portalUrl, type PinPick } from './portals.svelte'
import { addPoints, env, nextId, notify, openLayerDoc, openSheet, phone, picker, project, selection, showEziudp, showLocate, showProps, ui } from './project.svelte'
import { isAbove } from './tree.svelte'
import { colorPicked, rasterTools } from './rastertools.svelte'
import { cad, drawnKey, editing } from './geomedit.svelte'

class Workspace {
  map = $state.raw<MapHandle>()
  /** Szkic otwartego obliczenia. */
  sketch = $state.raw<Sketch>({ paths: [] })
  /** Dotknięte miejsce, które otwierany panel mógłby zasłonić. */
  tapped: XY | null = null
}
export const workspace = new Workspace()

/** Otwarte tabele: przewijanie do obiektu wskazanego na mapie. */
export const tables: { points?: { reveal(id: string): void }; gml?: { reveal(key: string): void } } = {}

/** Nakładki z tabelą atrybutów (karty `ov:<id>`). */
export const tableOverlays = () => ui.layers.filter((l) => hasTable(serviceOf(l.id)))

/** Zmiana układu projektu: z przeliczeniem punktów (zostają w tym samym miejscu w terenie) albo bez
 *  (liczby bez zmian, np. gdy punkty wczytano w złym układzie). */
export function changeCrs(code: string, reproject: boolean) {
  const [from, to] = [epsgOf(project.crs), epsgOf(code)]
  const n = project.points.length
  if (reproject && n) {
    if (!env.core) return notify(T('Rdzeń jeszcze się wczytuje. Spróbuj za chwilę.'), 'error')
    // Wszystkie albo żaden: punkt pozostawiony bez przeliczenia trafiłby po cichu w inne miejsce.
    const moved = project.points.map((p) => transformXY(from, to, p))
    const bad = project.points.filter((_, i) => !moved[i])
    if (bad.length)
      return notify(T('Nie zmieniono układu: {0} pkt nie da się przeliczyć (np. {1}), bo leżą poza jego zasięgiem.', bad.length, bad[0].id), 'error')
    project.points = project.points.map((p, i) => ({ ...p, ...moved[i]! }))
  }
  project.crs = code
  if (n) notify(reproject ? T('Przeliczono {0} pkt do układu {1}.', n, crsLabel(code)) : T('Zmieniono układ na {0} bez przeliczania {1} pkt.', crsLabel(code), n))
}

/** Odsłania mapę przed przybliżeniem: panel na cały ekran wraca do połowy, menu się zamyka. */
export function showMap() {
  if (ui.tableMode === 'full') ui.tableMode = 'half'
  if (phone.sheet === 'menu') openSheet(null)
  phone.full = false
}

export function zoomTo(points: XY[]) {
  showMap()
  workspace.map?.zoomTo(points)
}

/** Kliknięcie kończące wskazanie w portalu nie jest zwykłym kliknięciem na mapie. */
let pinPickedAt = 0

export function onPinPick(pick: PinPick) {
  const portal = currentPortal()
  const url = portalUrl(portal, pick)
  pin.lastUrl = url
  pin.active = false
  pinPickedAt = Date.now()
  openExternal(url).then(
    () => notify(T('Otwieram miejsce w: {0}.', portal.name)),
    (e: Error) => notify(T('Nie udało się otworzyć adresu: {0}', e.message), 'error'),
  )
}

/** EZiUDP: jednostki we wskazanym miejscu i wyszukiwanie dla jednostki pasującej do rodzaju. */
export function onUnitPick(pick: PinPick) {
  eziudp.picking = false
  if (!env.phone) showEziudp()
  pinPickedAt = Date.now()
  unitsAt(pick.p0, pick.crs).then(
    (place) => {
      eziudp.place = place
      const r = eziudp.query.rodzaj
      eziudp.query.teryt = r === 'wojewodztwa' ? place.wojewodztwo : r === 'gminy' ? place.gmina.teryt : place.powiat
      notify(T('Gmina {0} ({1}), powiat {2}. Kliknij „Szukaj”.', place.gmina.name, place.gmina.teryt, place.powiat))
    },
    (e: Error) => notify(T('Nie udało się ustalić jednostki: {0}', e.message), 'error'),
  )
}

/** Lokalizator: „co tu jest?” w klikniętym miejscu. */
export function onLocatePick(pick: PinPick) {
  locate.picking = false
  if (!env.phone) showLocate()
  pinPickedAt = Date.now()
  const q = transformXY(epsgOf(pick.crs), 2180, { x: pick.p0[1], y: pick.p0[0] })
  if (!q) return notify(T('Tego miejsca nie da się przeliczyć do układu PL-1992.'), 'error')
  locate.busy = true
  locate.error = ''
  locate.picked = null
  whatIsHere(q.y, q.x).then(
    (r) => {
      locate.results = r
      locate.picked = r.find((p) => p.kind === 'parcel') ?? r[0] ?? null
      if (!r.length) locate.error = T('W tym miejscu usługi nic nie znalazły (poza Polską?).')
    },
    (e: Error) => (locate.error = e.message),
  ).finally(() => (locate.busy = false))
}

/** Nowy punkt projektu z kolejnym numerem; zostaje zaznaczony. */
export function addPointAt(p: XY) {
  const id = nextId()
  addPoints([{ id, x: p.x, y: p.y, h: null, code: '' }])
  selection.clear()
  selection.add(id)
  ui.tableTab = 'points'
  tables.points?.reveal(id)
}

export function onMapClick(p: XY, pointId: string | null, additive: boolean, gmlKey: string | null, touch: boolean) {
  // Narzędzie CAD: kliknięcie wskazuje linię albo stronę, a nie wybiera obiekt.
  if (coordPick.on) return void copyPicked(p)
  // Zbieranie w terenie: dotknięcie tylko przesuwa mapę, miejsce wskazuje krzyż albo GPS.
  if (field.on) return
  if (cad.op && editing.layer) return void import('./cadops').then((m) => m.cadClick(p, touch))
  if (pin.active || eziudp.picking || locate.picking || placing.pair || scanMap.picking || mapDraw.now || Date.now() - mapDraw.at < 800 || Date.now() - scanMap.at < 800 || rasterTools.pickColor || Date.now() - colorPicked.at < 800 || Date.now() - drawnKey.at < 1500 || Date.now() - placing.at < 800 || Date.now() - pinPickedAt < 800) return
  workspace.tapped = null
  if (picker.fill && pointId !== null) return picker.fill(pointId)
  // Telefon, wskazywanie punktu: chybione dotknięcie niczego nie zaznacza ani nie otwiera.
  if (picker.fill && phone.picking) return
  if (!ui.addByClick) {
    if (ui.mapTool === 'pan') return
    if (ui.mapTool === 'select') return selectAt(p, pointId, additive, gmlKey, touch)
  }
  workspace.tapped = phone.sheet ? null : p
  if (pointId !== null) {
    untilFrame('zaznaczenie punktu')
    if (!additive) selection.clear()
    if (!selection.delete(pointId) || !additive) selection.add(pointId)
    ui.tableTab = 'points'
    tables.points?.reveal(pointId)
    return
  }
  if (ui.addByClick) {
    addPointAt(p)
    return
  }
  if (!additive) {
    selection.clear()
    gmlSelection.clear()
  }
  if (ui.identify !== 'top' && !additive) return void runIdentify(p, touch)
  // Kilka obiektów pod kliknięciem: najpierw lista do wyboru, jeden od razu otwiera właściwości.
  const many = gmlKey && !additive ? (workspace.map?.pickGml(p, touch, null, false) ?? []) : []
  // Obiekt z pliku nie zasłania w wyborze obiektów usług, np. skorowidza pod działkami.
  const over = many.length ? (workspace.map?.overlaysAt(p, touch) ?? []).filter((o) => !ui.layers.find((l) => l.id === o.layer)?.noInfo) : []
  if (many.length > 1 || over.length) return chooseAt(p, many, over)
  if (gmlKey) {
    if (!gmlSelection.delete(gmlKey) || !additive) gmlSelection.add(gmlKey)
    showGmlFeature(gmlKey, false)
    closeIdentify()
  } else if (!additive) runIdentify(p, touch)
}

/**
 * Narzędzie „Zaznacz”: punkt, obiekt GML albo nakładki, bez otwierania paneli. Palcem kolejne dotknięcia
 * dokładają i odejmują obiekty (nie ma Ctrl), a dotknięcie pustego miejsca nic nie zmienia.
 */
function selectAt(p: XY, pointId: string | null, additive: boolean, gmlKey: string | null, touch: boolean) {
  const add = additive || touch
  let over = pointId === null ? workspace.map?.pickOverlay(p, touch) : null
  // Pod kursorem obiekt z pliku i z usługi: wybiera się ten, który leży wyżej w drzewie.
  if (over && gmlKey) {
    if (isAbove(`s:${over.layer}`, `g:${gmlKey.split(':')[0]}`)) gmlKey = null
    else over = null
  }
  if (!add) clearSelection()
  const toggle = (set: { has(k: string): boolean; add(k: string): unknown; delete(k: string): boolean }, k: string) => {
    if (!set.delete(k)) set.add(k)
    return set.has(k)
  }
  if (pointId !== null) {
    ui.tableTab = 'points'
    if (toggle(selection, pointId)) tables.points?.reveal(pointId)
  } else if (gmlKey) {
    if (toggle(gmlSelection, gmlKey)) revealGml(gmlKey)
  } else if (over) {
    if (tableOverlays().some((l) => l.id === over.layer)) ui.tableTab = `ov:${over.layer}`
    toggle(overlaySelection(over.layer), over.id)
  }
}

export function clearSelection() {
  selection.clear()
  gmlSelection.clear()
  for (const l of tableOverlays()) overlaySelection(l.id).clear()
}

/** Najwięcej obiektów jednej warstwy z atrybutami w oknie informacji. */
const MAX_IDENTIFY = 50
/** Numer kliknięcia: odpowiedzi poprzedniego się nie liczą. */
let asked = 0

/**
 * Informacje o obiektach w klikniętym miejscu: nakładek (GetFeatureInfo, WFS, OGC API) i, poza zakresem
 * „wierzchni obiekt”, także warstw z plików i wartości rastrów.
 */
function runIdentify(p: XY, touch = false) {
  const map = workspace.map
  if (!map) return
  identify.items = []
  identify.at = p
  const now = ++asked
  const put = (item: IdentifyItem) => {
    if (now !== asked) return
    const i = identify.items.findIndex((x) => x.id === item.id)
    if (i < 0) identify.items.push(item)
    else identify.items[i] = item
  }
  const scope = ui.identify
  const current = ui.layerDoc?.kind === 'gml' ? ui.layerDoc.id : null
  let n = scope === 'current' ? 0 : map.identify(p, put, null, infoChoices())
  if (scope !== 'top') {
    if (scope === 'current' && !current) {
      put({ id: 'none', label: T('Bieżąca warstwa'), state: 'error', features: [], error: T('Najpierw wybierz warstwę z pliku w panelu warstw.') })
      n++
    }
    const keys = scope === 'current' && !current ? [] : map.pickGml(p, touch, scope === 'current' ? [current!] : null, scope === 'all')
    const byLayer = new Map<string, number[]>()
    for (const k of keys) {
      const [id, i] = k.split(':')
      byLayer.set(id, [...(byLayer.get(id) ?? []), Number(i)])
    }
    // Wierzchni obiekt zostaje zaznaczony, żeby było widać, którego dotyczą informacje.
    gmlSelection.clear()
    if (keys[0]) gmlSelection.add(keys[0])
    for (const [id, list] of byLayer) {
      const layer = findLayer(id)
      if (!layer) continue
      n++
      const base = { id: `g:${id}`, label: layer.name, source: T('{0} obiektów', list.length) }
      put({ ...base, state: 'loading', features: [] })
      void Promise.all(
        list.slice(0, MAX_IDENTIFY).map(async (i): Promise<InfoFeature> => {
          await describeFeature(layer, i)
          const props = await engine.properties(layer.doc, i).catch(() => [] as [string, string, boolean][])
          const cls = layer.classOf(i)
          return { key: featureKey(id, i), title: `${layer.index?.label[i] ?? i} · ${cls}`, props: props.map(([k, v]): [string, string] => [k, v]) }
        }),
      ).then((features) => put({ ...base, state: 'done', features, ...(list.length > MAX_IDENTIFY ? { text: T('Pokazano {0} z {1} obiektów.', MAX_IDENTIFY, list.length) } : {}) }))
    }
    if (scope !== 'current') n += rasterValues(p, scope === 'all', put)
  }
  if (!n) closeIdentify()
  // Odpowiedź usług jest tam, gdzie atrybuty warstw z plików.
  else if (!env.phone) showProps()
}

/** Wybrane formaty GetFeatureInfo według nakładki. */
const infoChoices = () => Object.fromEntries(ui.layers.flatMap((l) => (l.info ? [[l.id, l.info]] : [])))

/** Zmienia format odpowiedzi nakładki WMS i pyta ją ponownie w tym samym miejscu. */
export function setInfoFormat(id: string, format: string) {
  const entry = ui.layers.find((l) => l.id === id)
  if (!entry) return
  if (format) entry.info = format
  else delete entry.info
  if (!identify.at || !identify.items.some((x) => x.id === id)) return
  workspace.map?.identify(
    identify.at,
    (item) => {
      const i = identify.items.findIndex((x) => x.id === id)
      // Odpowiedź w formacie wybranym wcześniej przychodzi czasem po późniejszej.
      if (i >= 0 && (ui.layers.find((l) => l.id === id)?.info ?? '') === format) identify.items[i] = item
    },
    [id],
    infoChoices(),
  )
}

/** Lista obiektów z plików i usług pod kliknięciem, według warstw (od wierzchniej); wybór otwiera właściwości obiektu. */
function chooseAt(p: XY, keys: string[], over: ReturnType<MapHandle['overlaysAt']>) {
  closeIdentify()
  identify.at = p
  const now = ++asked
  const byLayer = new Map<string, number[]>()
  for (const k of keys) {
    const [id, i] = k.split(':')
    byLayer.set(id, [...(byLayer.get(id) ?? []), Number(i)])
  }
  const items: IdentifyItem[] = []
  for (const [id, list] of byLayer) {
    const layer = findLayer(id)
    if (!layer) continue
    const features = list.slice(0, MAX_IDENTIFY).map((i): InfoFeature => {
      const label = layer.index?.label[i]
      const cls = layer.classOf(i)
      return { key: featureKey(id, i), title: !label ? cls : layer.classes.length > 1 ? `${label} · ${cls}` : label, props: [] }
    })
    items.push({ id: `g:${id}`, label: layer.name, state: 'done', choose: true, features, ...(list.length > MAX_IDENTIFY ? { text: T('Pokazano {0} z {1} obiektów.', MAX_IDENTIFY, list.length) } : {}) })
  }
  for (const o of over) items.push({ id: `s:${o.layer}`, label: o.label, state: 'loading', choose: true, features: [] })
  items.sort((a, b) => (isAbove(a.id, b.id) ? -1 : isAbove(b.id, a.id) ? 1 : 0))
  identify.items = items
  for (const o of over)
    void workspace.map?.overlayInfo(o.layer, o.ids.slice(0, MAX_IDENTIFY)).then((features) => {
      const item = now === asked && identify.items.find((x) => x.id === `s:${o.layer}`)
      if (item) Object.assign(item, { state: 'done', features })
    })
  gmlSelection.clear()
  if (!env.phone) showProps()
}

/** Wybór z listy obiektów pod kliknięciem: zaznaczenie i właściwości obiektu. */
export function chooseFeature(key: string) {
  closeIdentify()
  gmlSelection.clear()
  gmlSelection.add(key)
  showGmlFeature(key, false)
}

/** Zaznacza sam ten obiekt i pokazuje go w tabeli, bez otwierania atrybutów. */
export function pickOnly(key: string) {
  clearSelection()
  gmlSelection.add(key)
  revealGml(key)
}

/** Wybór obiektu usługi: jego atrybuty w tym samym oknie i wyróżnienie na mapie. */
export function chooseOverlay(label: string, f: InfoFeature) {
  ++asked
  gmlSelection.clear()
  if (!env.phone) showProps()
  identify.items = [{ id: f.over!.layer, label, state: 'done', features: [f], source: T('z mapy') }]
  workspace.map?.markOverlay(f.over!)
}

/** Wartości kanałów rastrów w punkcie; zwraca liczbę pytanych rastrów. */
function rasterValues(p: XY, all: boolean, put: (item: IdentifyItem) => void): number {
  const list = rasters.layers.filter((l) => (all || l.on) && l.info.kind === 'raster')
  const epsg = epsgOf(project.crs)
  for (const l of list) {
    const info = l.info as Extract<typeof l.info, { kind: 'raster' }>
    const base = { id: `r:${l.id}`, label: l.name, source: T('raster') }
    put({ ...base, state: 'loading', features: [] })
    const bands = info.bands.slice(0, 8).map((_, k) => k + 1)
    void Promise.all(bands.map((b) => grids.values(l.doc, b, [p.y, p.x], epsg).then((v) => v[0])))
      .then((v) => {
        if (!v.some(Number.isFinite)) return put({ ...base, state: 'empty', features: [] })
        const props = v.map((x, k): [string, string] => [info.bands[k].name || T('kanał {0}', k + 1), Number.isFinite(x) ? String(+x.toFixed(4)) : T('brak danych')])
        put({ ...base, state: 'done', features: [{ title: T('Wartość w punkcie'), props }] })
      })
      .catch((e: Error) => put({ ...base, state: 'error', features: [], error: e.message }))
  }
  return list.length
}

export function closeIdentify() {
  identify.items = []
  identify.at = null
  workspace.map?.clearIdentify()
}

/** Obiekt GML w tabeli: karta warstwy, właściwa klasa i wiersz. */
function revealGml(key: string) {
  const [layerId, index] = key.split(':')
  const layer = findLayer(layerId)
  if (!layer?.index) return
  ui.tableTab = layer.id
  gmlTableClass[layer.id] = layer.classOf(Number(index))
  // Tabela klasy wczytuje się asynchronicznie; przewijamy, gdy już jest.
  setTimeout(() => tables.gml?.reveal(key), 300)
}

/** Zaznacza obiekt GML, pokazuje go w tabeli i przybliża mapę, bez zmiany panelu (np. z listy informacji). */
export function pointGml(key: string) {
  gmlSelection.clear()
  gmlSelection.add(key)
  revealGml(key)
  void zoomToGml([key])
}

/** Pokazuje obiekt GML w tabeli i w panelu warstwy. */
export function showGmlFeature(key: string, zoom: boolean) {
  const layer = findLayer(key.split(':')[0])
  if (!layer?.index) return
  revealGml(key)
  layerTab.id = 'object'
  // Telefon: obiekt otwiera widok warstwy z jego atrybutami, chyba że widać właśnie obliczenie.
  if (!env.phone || ui.active?.kind !== 'calc' || phone.sheet !== 'doc') {
    openLayerDoc('gml', layer.id)
    if (env.phone && phone.sheet !== 'table') openSheet('doc')
  }
  if (zoom) zoomToGml([key])
}

export async function zoomToGml(target: string[] | { layer: string }) {
  showMap()
  // Obiekty dużej warstwy mogą leżeć poza pobranym wycinkiem: zasięg podaje silnik.
  if (Array.isArray(target)) {
    const layer = findLayer(target[0]?.split(':')[0] ?? '')
    if (layer?.index?.windowed) {
      const list = target.slice(0, 5000).map((k) => Number(k.split(':')[1]))
      const ext = await engine.extent(layer.doc, epsgOf(project.crs), list).catch(() => null)
      if (ext) workspace.map?.fitExtent(ext, project.crs)
      return
    }
  }
  workspace.map?.zoomToGml(target)
}

export function focusGml(layer: GmlLayer, feature: number) {
  const key = featureKey(layer.id, feature)
  gmlSelection.clear()
  gmlSelection.add(key)
  showGmlFeature(key, true)
}
