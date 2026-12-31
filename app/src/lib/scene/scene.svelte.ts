// Stan widoku 3D i budowanie sceny z warstw projektu. Obszar sceny to widok mapy 2D z chwili otwarcia.
import { limit } from '../limits'
import { epsgOf } from '../crs'
import { engine } from '../gml-engine'
import { findLayer, gml, gmlSelection, type GmlLayer } from '../gml.svelte'
import { parts, type Decoded } from '../gmlbuf'
import { styleOf, type ClassStyle } from '../gmlstyle'
import { grids } from '../grid-engine'
import { T } from '../i18n'
import { mapView } from '../gml.svelte'
import { renderMap } from '../print/shot.svelte'
import type { Seg } from '../precise'
import { notify, project, ui } from '../project.svelte'
import { hasHeights, rasters, type CloudStyle } from '../raster.svelte'
import { styler } from '../style'
import { view3d } from '../view3d.svelte'
import { draped, modeOf, surfaces, usable } from './modes'
import { block, decodeSolid, triangulate, type Body, type Shape } from './solid'
import { emptyContent, type Content, type Rgb, type Stage } from './stage'
import type { Texture } from 'three'
import { fillGaps, follow, heightAt, newGrid, nextBox, range, rasterize, type HeightGrid, type P3 } from './terrain'

/** Dłuższy bok obrazu mapy na terenie [px]. */
const IMAGE = 4096
const SIDES = { low: 192, mid: 384, high: 768 }
/** Dalekie tło: węzły na bok i obraz [px]. */
const FAR_SIDE = 129
const FAR_IMAGE = 2048
/** Części sceny, które nie są warstwami. */
const REST = ['teren', 'obraz', 'dal']
const MAX_CLOUD = limit(1_500_000, 6_000_000)
/** Powyżej tylu trójkątów (szacowanych po cztery na ścianę) krawędzie ścian tylko zasłaniałyby bryły. */
const MAX_EDGES = limit(300_000, 1_000_000)

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export class Builder {
  readonly stage: Stage
  grid: HeightGrid | null = null
  private bbox: number[] = []
  private readonly keys = new Map<string, string>()
  private running = false
  private again = false
  private closed = false
  /** Suma kontrolna każdego kawałka warstwy na karcie graficznej. */
  private readonly sums = new Map<string, { place: string; sums: Map<string, number> }>()
  /** Obiekty z wysokościami do zaznaczania. */
  private readonly bodies = new Map<string, Body[]>()

  constructor(stage: Stage) {
    this.stage = stage
  }
  destroy() {
    this.closed = true
  }

  /**
   * Otwarcie: `image` to mapa 2D z ekranu (`null`, gdy jej nie wolno odczytać), a `enter` pokazuje scenę zamiast mapy
   * i czeka na koniec przelotu. Do tego czasu mapa jest widoczna, więc nic nie miga.
   */
  opening: { image: HTMLCanvasElement | null; enter: () => Promise<void> } | null = null

  /** Obszar sceny z widoku mapy. */
  takeView(): boolean {
    const v = mapView.get?.()
    if (!v || !v.extent.every(Number.isFinite)) return false
    this.bbox = [...v.extent]
    view3d.res = v.res
    this.keys.clear()
    return true
  }

  /** Od początku układu sceny dalej niż tyle metrów pojedyncza precyzja gubi centymetry. */
  private static readonly REACH = 20_000
  private moving = false
  private late = false
  /** Kamera stanęła: gdy odjechała od sceny albo zmieniła skalę, scena przenosi się pod nią w tle. */
  follow() {
    if (this.closed || !this.grid || this.opening) return
    if (this.running) return void (this.late = true)
    const { center, view } = this.stage.looking()
    const box = nextBox(this.bbox, center, view)
    if (!box) return
    this.bbox = box
    view3d.res = view[0] / Math.max(1, this.stage.canvas.clientWidth)
    this.moving = true
    view3d.asked++
  }

  /** Środek sceny (wschód, północ) w układzie projektu. */
  middle = (): [number, number] | null => (this.bbox.length === 4 ? [(this.bbox[0] + this.bbox[2]) / 2, (this.bbox[1] + this.bbox[3]) / 2] : null)

  /** Składa klucze części sceny; wołane w efekcie, więc śledzi zmiany warstw. */
  wants(): Record<string, string> {
    const box = this.bbox.join()
    const heights = view3d.terrain === 'auto' ? rasters.layers.filter((r) => r.on && r.heights && r.info.kind === 'raster').map((r) => `${r.id}/${r.crs}`) : [view3d.terrain]
    const surface = view3d.terrain.startsWith('g:') ? findLayer(view3d.terrain.slice(2)) : undefined
    const terrain = [box, project.crs, view3d.quality, heights, surface?.geomRev].join('|')
    const out: Record<string, string> = { teren: terrain }
    const flat = gml.layers.filter((l) => usable(l) && draped(l))
    out.obraz = view3d.image
      ? [box, flat.map((l) => [l.id, l.geomRev, l.lookRev, l.opacity, l.hidden, JSON.stringify(l.styles)]), rasters.layers.filter((r) => r.on && r.info.kind === 'raster').map((r) => [r.id, r.rev, r.opacity]), view3d.mapRev].join('|')
      : ''
    // Dalekie tło ma obraz z tych samych warstw.
    out.dal = [terrain, out.obraz].join('|')
    for (const l of gml.layers) {
      if (!usable(l) || !['own', 'block'].includes(modeOf(l))) continue
      const k = view3d.looks[l.id]
      out[`g:${l.id}`] = [terrain, modeOf(l), l.geomRev, l.attrRev, l.lookRev, l.hidden, JSON.stringify(l.styles), k?.height, k?.field, k?.offset].join('|')
    }
    for (const r of rasters.layers) if (r.on && r.info.kind === 'cloud') out[`r:${r.id}`] = [box, r.rev, r.crs].join('|')
    for (const r of rasters.layers) if (r.on && r.info.kind === 'model') out[`r:${r.id}`] = [project.crs, r.rev, r.crs, r.opacity].join('|')
    return out
  }

  /** Buduje to, co się zmieniło; kolejne wywołanie w trakcie powtarza pracę na końcu. */
  async update(want: Record<string, string>) {
    if (this.running) return void (this.again = true)
    this.running = true
    view3d.busy = T('Buduję scenę…')
    try {
      const changed = (k: string) => this.keys.get(k) !== want[k]
      this.stage.keepLayers(new Set(Object.keys(want)))
      for (const k of [...this.keys.keys()]) if (!(k in want)) (this.keys.delete(k), this.bodies.delete(k.slice(2)), this.sums.delete(k))
      if (changed('teren')) {
        const moved = this.moving
        this.moving = false
        view3d.busy = moved ? T('Doczytuję teren…') : T('Buduję scenę: teren…')
        const g = await this.heights()
        // Teren i jego obraz zmieniają się w jednej klatce: stary jest widoczny do końca.
        const image = moved && want.obraz ? await this.shot(this.bbox, IMAGE) : undefined
        if (moved) await this.stage.calm()
        if (this.closed) return image?.dispose()
        await this.place(g, moved, image)
        if (moved) this.keys.set('obraz', want.obraz)
        this.keys.set('teren', want.teren)
        for (const k of Object.keys(want)) if (!REST.includes(k)) this.keys.delete(k)
      }
      const opening = this.opening
      this.opening = null
      if (opening && want.obraz) {
        if (opening.image) await this.stage.setImage(opening.image)
        else {
          this.keys.set('obraz', want.obraz)
          await this.image(true)
        }
      }
      // Bryły, które zbudują się szybko, są w scenie od pierwszej klatki; na resztę wejście nie czeka.
      const until = opening ? performance.now() + 250 : Infinity
      const parts = Object.keys(want).filter((k) => !REST.includes(k) && changed(k))
      const build = async (k: string) => {
        try {
          const name = k.startsWith('g:') ? findLayer(k.slice(2))?.name : rasters.layers.find((r) => r.id === k.slice(2))?.name
          view3d.busy = T('Buduję scenę: {0}…', name ?? '')
          if (k.startsWith('g:')) await this.layer(findLayer(k.slice(2)))
          else await this.cloud(k.slice(2))
        } catch (e) {
          notify(T('Widok 3D: {0}', message(e)), 'error')
        }
        this.keys.set(k, want[k])
      }
      while (parts.length && performance.now() < until) {
        await build(parts.shift()!)
        if (this.closed) return
      }
      if (opening) {
        view3d.busy = ''
        await opening.enter()
        if (this.closed) return
      }
      for (const k of parts) {
        await build(k)
        if (this.closed) return
      }
      if (changed('obraz')) {
        this.keys.set('obraz', want.obraz)
        view3d.busy = T('Rysuję mapę na terenie…')
        await this.image(!!want.obraz)
      }
      this.mark()
      if (changed('dal')) {
        view3d.busy = T('Doczytuję teren…')
        await this.backdrop(!!want.obraz)
        this.keys.set('dal', want.dal)
      }
    } finally {
      this.running = false
      view3d.busy = ''
      view3d.built++
      if (this.again && !this.closed) {
        this.again = false
        view3d.asked++
      }
      if (this.late) {
        this.late = false
        this.follow()
      }
    }
  }

  /** Wysokości terenu sceny. */
  private heights = () => this.sample(newGrid(this.bbox, SIDES[view3d.quality]))
  private async sample(g: HeightGrid): Promise<HeightGrid> {
    const epsg = epsgOf(project.crs)
    const source = view3d.terrain
    if (source.startsWith('g:')) {
      const l = findLayer(source.slice(2))
      if (l && usable(l)) {
        const { bodies } = decodeSolid(await engine.solid(l.doc, epsg, g.bbox, [...l.hidden]))
        for (const b of bodies) for (const s of b.shapes) if (s.t === 'polygon') rasterize(g, triangulate(s.rings))
      }
    } else if (source !== 'flat') {
      const [sx, sy] = [(g.bbox[2] - g.bbox[0]) / (g.cols - 1), (g.bbox[3] - g.bbox[1]) / (g.rows - 1)]
      for (const r of [...rasters.layers].reverse()) {
        // Model stoi w scenie sam, więc nie jest też terenem.
        if (!r.on || !r.heights || r.info.kind !== 'raster') continue
        // Po wierszach, żeby jedno zapytanie nie miało milionów liczb.
        const step = Math.max(1, Math.floor(100_000 / g.cols))
        for (let j = 0; j < g.rows; j += step) {
          const at: number[] = []
          const xy: number[] = []
          for (let k = j * g.cols; k < Math.min(g.rows, j + step) * g.cols; k++) {
            if (Number.isFinite(g.z[k])) continue
            at.push(k)
            xy.push(g.bbox[0] + (k % g.cols) * sx, g.bbox[1] + Math.floor(k / g.cols) * sy)
          }
          if (!at.length) continue
          const v = await grids.values(r.doc, 1, xy, epsg)
          at.forEach((k, i) => (g.z[k] = v[i]))
        }
      }
    }
    return g
  }
  private async place(g: HeightGrid, moved: boolean, image?: Texture | null) {
    let r = range(g)
    view3d.flat = !r
    if (!r) {
      // Bez terenu: płaszczyzna na wysokości najniższego obiektu, żeby bryły na niej stały. Po przejeździe poza raster
      // zostaje wysokość ostatnio widzianego terenu, żeby scena nie skoczyła.
      const low = this.level ?? (await this.lowest())
      g.z.fill(low)
      r = [low, low]
    }
    this.level = r[0]
    this.grid = g
    const zero = this.stage.zero
    const c = [(this.bbox[0] + this.bbox[2]) / 2, (this.bbox[1] + this.bbox[3]) / 2]
    if (!moved) this.stage.setOrigin(this.bbox, Math.floor(r[0]))
    else if (Math.hypot(c[0] - zero[0], c[1] - zero[1]) > Builder.REACH) {
      this.stage.rebase(this.bbox, Math.floor(r[0]))
      this.sums.clear()
    }
    this.stage.setTerrain(g, image)
  }
  /** Wysokość, na której leży scena bez danych. */
  private level: number | null = null

  /** Rzadka siatka wokół sceny z obrazem mapy: horyzont zamiast urwanego brzegu. */
  private async backdrop(image: boolean) {
    const [w, h] = [this.bbox[2] - this.bbox[0], this.bbox[3] - this.bbox[1]]
    const side = 4 * Math.max(w, h)
    const [x, y] = [(this.bbox[0] + this.bbox[2]) / 2, (this.bbox[1] + this.bbox[3]) / 2]
    const box = [x - side, y - side, x + side, y + side]
    const g = await this.sample(newGrid(box, FAR_SIDE))
    if (this.closed) return
    fillGaps(g, this.level ?? 0)
    const t = image ? await this.shot(box, FAR_IMAGE, true) : null
    await this.stage.calm()
    if (this.closed) return t?.dispose()
    this.stage.setFar(g, t)
  }

  private async lowest(): Promise<number> {
    let low = Infinity
    for (const l of gml.layers) {
      if (!usable(l) || modeOf(l) !== 'own') continue
      const { bodies } = decodeSolid(await engine.solid(l.doc, epsgOf(project.crs), this.bbox, [...l.hidden]))
      each(bodies, (p) => (low = Math.min(low, Number.isFinite(p[2]) ? p[2] : Infinity)))
    }
    for (const r of rasters.layers) if (r.on && (r.info.kind === 'cloud' || r.info.kind === 'model')) low = Math.min(low, r.info.z[0])
    return Number.isFinite(low) ? low : 0
  }

  private async image(on: boolean) {
    const t = on ? await this.shot(this.bbox, IMAGE) : null
    if (this.closed) return t?.dispose()
    this.stage.setTexture(t)
  }
  /** Mapa obszaru jako tekstura; `null`, gdy nie da się jej narysować. `quiet`: bez komunikatów (tło sceny). */
  private async shot(box: number[], side: number, quiet = false): Promise<Texture | null> {
    const [w, h] = [box[2] - box[0], box[3] - box[1]]
    const [cw, ch] = [this.bbox[2] - this.bbox[0], this.bbox[3] - this.bbox[1]]
    // Tło ma na ekranie tyle pikseli co scena, więc i skalę mapy odpowiednio mniejszą.
    const res = view3d.res * (Math.max(w, h) / Math.max(cw, ch))
    const px = [w / res, h / res]
    try {
      const shot = await renderMap({ center: [box[0] + w / 2, box[1] + h / 2], res, w: Math.round(px[0]), h: Math.round(px[1]), ratio: side / Math.max(...px), skip: (l) => !draped(l) })
      if (this.closed) return null
      try {
        shot.canvas.getContext('2d')!.getImageData(0, 0, 1, 1)
      } catch {
        throw new Error(T('Któraś z usług nie pozwala na odczyt obrazu mapy, więc nie da się go położyć na terenie. Wyłącz ją albo użyj wersji na komputer.'))
      }
      if (shot.missing.length && !quiet) notify(T('Na terenie brakuje: {0}', shot.missing.join('; ')), 'error')
      // Płótno idzie wprost na kartę graficzną: pakowanie do pliku i z powrotem zacinało obraz.
      return await this.stage.texture(shot.canvas)
    } catch (e) {
      if (!quiet) notify(message(e), 'error')
      return null
    }
  }

  private async cloud(id: string) {
    const r = rasters.layers.find((x) => x.id === id)
    if (!r) return
    if (r.info.kind === 'model') {
      await this.stage.setModel(`r:${id}`, await grids.scene(r.doc, epsgOf(project.crs)), r.opacity)
      view3d.counts[`r:${id}`] = r.info.faces
      return
    }
    const { xyz, rgb } = await grids.points(r.doc, epsgOf(project.crs), this.bbox, MAX_CLOUD, r.style)
    this.stage.setCloud(`r:${id}`, xyz, rgb, Math.max(1.5, (r.style as CloudStyle).size))
    view3d.counts[`r:${id}`] = xyz.length / 3
  }

  private async layer(l: GmlLayer | undefined) {
    if (!l || !this.grid) return
    const g = this.grid
    const mode = modeOf(l)
    const look = view3d.looks[l.id]
    const up = look?.offset ?? 0
    let bodies = await this.read(l)
    if (mode === 'block') {
      const h = await heights(l, bodies, look?.field ?? '', look?.height ?? 6)
      bodies = bodies.map((b) => {
        const shapes = b.shapes.flatMap((s): Shape[] => {
          if (s.t !== 'polygon') return [s]
          // Dół w najniższym narożniku: bryła nie wisi nad stokiem.
          const base = Math.min(...s.rings[0].map((p) => (Number.isFinite(p[2]) ? p[2] : heightAt(g, p[0], p[1]))).filter(Number.isFinite))
          const top = h.get(b.n)
          if (!Number.isFinite(base)) return []
          if (top) return block(s.rings, base + up, base + up + top)
          // Bez wysokości w polu: obiekt leży na terenie, zamiast zniknąć.
          const rings = s.rings.map((r) => r.map((p): P3 => [p[0], p[1], (Number.isFinite(p[2]) ? p[2] : heightAt(g, p[0], p[1])) + up + 0.05]))
          return [{ t: 'polygon', rings }]
        })
        return { ...b, shapes }
      })
    } else if (up) {
      bodies = bodies.map((b) => ({ ...b, shapes: b.shapes.map((s) => moved(s, up)) }))
    }
    // Wierzchołki bez wysokości leżą na terenie.
    each(bodies, (p) => {
      if (!Number.isFinite(p[2])) p[2] = heightAt(g, p[0], p[1])
    })
    this.bodies.set(l.id, bodies)
    const id = `g:${l.id}`
    const color = colors(l)
    const edges = bodies.reduce((n, b) => n + b.shapes.length, 0) < MAX_EDGES / 4
    const place = `${this.stage.zero}/${edges}`
    const old = this.sums.get(id)
    const [sums, changed] = [new Map<string, number>(), new Map<string, Content>()]
    // Kawałki według numeru obiektu: zmiana, dodanie albo usunięcie jednego dotyka jednego kawałka.
    for (const [name, list] of chunks(bodies)) {
      const looks = list.map(color)
      const sum = hash(list, looks)
      sums.set(name, sum)
      if (old?.place !== place || old.sums.get(name) !== sum) changed.set(name, content(list, looks, edges))
    }
    this.sums.set(id, { place, sums })
    this.stage.setLayer(id, new Set(sums.keys()), changed)
    view3d.counts[`g:${l.id}`] = bodies.length
  }

  private async read(l: GmlLayer): Promise<Body[]> {
    if (!l.isGml || modeOf(l) === 'own') {
      const r = decodeSolid(await engine.solid(l.doc, epsgOf(project.crs), this.bbox, [...l.hidden]))
      if (r.skipped) notify(T('{0}: scena pokazuje część obiektów, pominięte: {1}. Przybliż widok.', l.name, r.skipped), 'error')
      return r.bodies
    }
    return flatBodies(l, this.bbox)
  }

  /** Obrysy zaznaczonych obiektów: brył z ich wierzchołków, płaskich po terenie. */
  mark() {
    const g = this.grid
    if (!g) return
    const seg: number[] = []
    const line = (p: P3[]) => {
      for (let i = 0; i + 1 < p.length; i++) seg.push(...p[i], ...p[i + 1])
    }
    const wanted = new Map<string, Set<number>>()
    for (const k of [...gmlSelection].slice(0, 2000)) {
      const [id, n] = k.split(':')
      if (!wanted.has(id)) wanted.set(id, new Set())
      wanted.get(id)!.add(Number(n))
    }
    for (const [id, set] of wanted) {
      const l = findLayer(id)
      if (!l || !usable(l) || modeOf(l) === 'hide') continue
      const own = this.bodies.get(id)
      const solid = (own ?? []).filter((b) => set.has(b.n))
      const rest = own && !l.isGml ? new Set<number>() : new Set([...set].filter((n) => !solid.some((b) => b.n === n)))
      for (const b of [...solid, ...(rest.size ? flatBodies(l, this.bbox, rest) : [])]) {
        const stands = solid.includes(b)
        for (const s of b.shapes) {
          const lines = s.t === 'point' ? [cross(s.p, view3d.res * 8)] : s.t === 'line' ? [s.p] : s.rings
          for (const p of lines) line(stands ? p : follow(g, p.map((q): [number, number] => [q[0], q[1]]), 0.05))
        }
      }
    }
    this.stage.setMarks(seg)
  }

  /** Wysokość terenu w miejscu mapy. */
  height = (x: number, y: number) => (this.grid ? heightAt(this.grid, x, y) : NaN)

  private others: { of: Body[]; feature: number; list: Body[] } | null = null
  /** Odcinki stojących obiektów (po 6 liczb) do przyciągania na ekranie; powstają przy pierwszym pytaniu. */
  edges(skip: { layer: string; feature: number } | null = null): Float64Array[] {
    return [...this.bodies].filter(([id]) => this.keys.has(`g:${id}`)).map(([id, all]) => {
      let bodies = all
      if (skip?.layer === id) {
        if (this.others?.of !== all || this.others.feature !== skip.feature) this.others = { of: all, feature: skip.feature, list: all.filter((b) => b.n !== skip.feature) }
        bodies = this.others.list
      }
      let e = lines.get(bodies)
      if (!e) {
        const seg: number[] = []
        for (const b of bodies)
          for (const s of b.shapes)
            for (const p of s.t === 'point' ? [[s.p, s.p]] : s.t === 'line' ? [s.p] : s.rings) for (let i = 0; i + 1 < p.length; i++) seg.push(...p[i], ...p[i + 1])
        lines.set(bodies, (e = Float64Array.from(seg)))
      }
      return e
    })
  }
  /** Linie i punkty leżące na terenie przy miejscu `at` (w rzucie): warstwy z obrazu mapy i punkty projektu. */
  near(at: P3, tol: number, skip: { layer: string; feature: number } | null = null): { segs: Seg[]; points: number[][] } {
    const segs: Seg[] = []
    const points: number[][] = []
    const box = [at[0] - tol, at[1] - tol, at[0] + tol, at[1] + tol]
    for (const l of gml.layers) {
      if (!usable(l) || !draped(l) || !l.decoded) continue
      for (const b of flatBodies(l, box))
        for (const s of skip?.layer === l.id && skip.feature === b.n ? [] : b.shapes) {
          if (s.t === 'point') points.push(s.p)
          else for (const p of s.t === 'line' ? [s.p] : s.rings) for (let i = 0; i + 1 < p.length; i++) segs.push([p[i], p[i + 1]])
        }
    }
    if (ui.pointsVisible) for (const p of project.points) if (Math.abs(p.y - at[0]) <= tol && Math.abs(p.x - at[1]) <= tol) points.push([p.y, p.x, p.h ?? NaN])
    return { segs, points }
  }

  /** Obiekt płaskiej warstwy w miejscu trafionym na terenie. */
  under(at: P3): { layer: GmlLayer; feature: number } | null {
    for (const l of [...gml.layers].reverse()) {
      if (!usable(l) || !draped(l) || !l.decoded) continue
      const r = view3d.res * 6
      const near = flatBodies(l, [at[0] - r, at[1] - r, at[0] + r, at[1] + r])
      const hit = near.reverse().find((b) => b.shapes.some((s) => touches(s, at, r)))
      if (hit) return { layer: l, feature: hit.n }
    }
    return null
  }
}

const lines = new WeakMap<Body[], Float64Array>()

const cross = (p: P3, r: number): P3[] => [
  [p[0] - r, p[1], p[2]],
  [p[0], p[1] + r, p[2]],
  [p[0] + r, p[1], p[2]],
  [p[0], p[1] - r, p[2]],
  [p[0] - r, p[1], p[2]],
]

function each(bodies: Body[], f: (p: P3) => void) {
  for (const b of bodies) for (const s of b.shapes) (s.t === 'point' ? [s.p] : s.t === 'line' ? s.p : s.rings.flat()).forEach(f)
}
function moved(s: Shape, up: number): Shape {
  const m = (p: P3): P3 => [p[0], p[1], p[2] + up]
  return s.t === 'point' ? { t: 'point', p: m(s.p) } : s.t === 'line' ? { t: 'line', p: s.p.map(m) } : { t: 'polygon', rings: s.rings.map((r) => r.map(m)) }
}

/** Prostokąty obiektów bufora (po 4 liczby): pytanie o miejsce nie rozpakowuje całej warstwy. */
const boxes = new WeakMap<Decoded, Float64Array>()
function boxesOf(d: Decoded): Float64Array {
  let out = boxes.get(d)
  if (out) return out
  out = new Float64Array(4 * d.count)
  for (let i = 0; i < d.count; i++) {
    let [a, b, c, e] = [Infinity, Infinity, -Infinity, -Infinity]
    for (const p of parts(d, i))
      for (const [s, k] of p.t === 'point' ? [[p.c, 1]] : p.t === 'line' ? [[p.c, p.n]] : p.rings)
        for (let j = s; j < s + k; j++) {
          const [x, y] = [d.coords[2 * j], d.coords[2 * j + 1]]
          if (x < a) a = x
          if (y < b) b = y
          if (x > c) c = x
          if (y > e) e = y
        }
    out.set([a, b, c, e], 4 * i)
  }
  boxes.set(d, out)
  return out
}

/** Obiekty z bufora mapy 2D, bez wysokości, przecinające prostokąt. */
export function flatBodies(l: GmlLayer, bbox: number[], only?: Set<number>): Body[] {
  const d = l.decoded
  if (!d || !l.index) return []
  const out: Body[] = []
  const skip = new Set(l.hidden)
  const box = boxesOf(d)
  for (let i = 0; i < d.count; i++) {
    const k = 4 * i
    if (!(box[k] <= bbox[2] && box[k + 2] >= bbox[0] && box[k + 1] <= bbox[3] && box[k + 3] >= bbox[1])) continue
    const n = d.nums ? d.nums[i] : i
    if (only && !only.has(n)) continue
    const cls = d.info ? d.info.cls[i] : l.index.cls[i]
    if (skip.has(l.index.classes[cls])) continue
    const span = (s: number, k: number): P3[] => Array.from({ length: k }, (_, j): P3 => [d.coords[2 * (s + j)], d.coords[2 * (s + j) + 1], NaN])
    const shapes = parts(d, i).map((p): Shape =>
      p.t === 'point' ? { t: 'point', p: span(p.c, 1)[0] } : p.t === 'line' ? { t: 'line', p: span(p.c, p.n) } : { t: 'polygon', rings: p.rings.map(([s, k]) => span(s, k)) },
    )
    out.push({ n, cls, shapes })
  }
  return out
}

function touches(s: Shape, at: P3, r: number): boolean {
  if (s.t === 'point') return Math.hypot(s.p[0] - at[0], s.p[1] - at[1]) <= r
  let inside = false
  for (const line of s.t === 'line' ? [s.p] : s.rings) {
    for (let i = 0; i + 1 < line.length; i++) {
      const [a, b] = [line[i], line[i + 1]]
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
      const t = Math.max(0, Math.min(1, ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)))
      if (Math.hypot(at[0] - a[0] - t * dx, at[1] - a[1] - t * dy) <= r) return true
      if (a[1] > at[1] !== b[1] > at[1] && at[0] < ((b[0] - a[0]) * (at[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside
    }
  }
  return s.t === 'polygon' && inside
}

/** Wysokość bryły każdego obiektu: z pola (liczba w tekście) albo stała. */
async function heights(l: GmlLayer, bodies: Body[], field: string, fixed: number): Promise<Map<number, number>> {
  const out = new Map<number, number>()
  if (!field) {
    for (const b of bodies) out.set(b.n, fixed)
    return out
  }
  const at = new Map<string, number>()
  for (const c of l.index!.classes) at.set(c, (await engine.fields(l.doc, c)).keys.indexOf(field))
  for (let i = 0; i < bodies.length; i += 5000) {
    const list = bodies.slice(i, i + 5000)
    const cls = new Map(list.map((b) => [b.n, at.get(l.index!.classes[b.cls]) ?? -1]))
    for (const [n, , , , values] of await engine.cells(l.doc, list.map((b) => b.n))) {
      const v = parseFloat((values[cls.get(n)!] ?? '').replace(',', '.'))
      if (Number.isFinite(v)) out.set(n, v)
    }
  }
  return out
}

/** Kolor obiektu: ten sam styl co na mapie, bez przezroczystości. */
export function colors(l: GmlLayer): (b: Body) => { fill: Rgb; line: Rgb; dot: Rgb } {
  const x = l.index!
  const own = new Map(Object.entries(l.styles).map(([c, s]) => [c, styler(s)]))
  const solid = (c: readonly number[] | undefined): Rgb | null => c ? [0, 1, 2].map((k) => c[k] * (c[3] ?? 1) + 1 - (c[3] ?? 1)) as Rgb : null
  return (b) => {
    const cls = x.classes[b.cls] ?? ''
    const auto = () => styleOf(cls, x.codes?.[x.code?.[b.n] ?? 0] ?? '', x.variant?.[b.n] ?? 0, !l.isGml)
    const s: ClassStyle = own.get(cls)?.(l.look?.style?.[b.n] ?? 0, auto) ?? auto()
    const line = solid(s.line?.color) ?? solid(s.point?.fill) ?? [0.2, 0.25, 0.33]
    // Symbole mapy zasadniczej są puste w środku: widać je po barwie obrysu.
    const fill = solid(s.point?.fill)
    const dot = (fill?.every((v) => v > 0.95) ? solid(s.point?.stroke) : fill) ?? line
    // Wypełnienie automatyczne bywa prawie białe: bryła musi się odcinać od tła.
    return { fill: solid(s.fill) ?? [0.82, 0.84, 0.88], line, dot }
  }
}

/** Obiektów w kawałku warstwy. */
const CHUNK = 256
function chunks(bodies: Body[]): Map<string, Body[]> {
  const out = new Map<string, Body[]>()
  for (const b of bodies) {
    const k = String(Math.floor(b.n / CHUNK))
    const list = out.get(k)
    if (list) list.push(b)
    else out.set(k, [b])
  }
  return out
}
type Colors = ReturnType<ReturnType<typeof colors>>
const word = new Float64Array(1)
const half = new Uint32Array(word.buffer)
/** Suma kontrolna obiektów i ich barw: taka sama oznacza, że na karcie graficznej nic się nie zmienia. */
function hash(bodies: Body[], looks: Colors[]): number {
  let [h, g] = [0x811c9dc5, 0x1000193]
  const add = (v: number) => {
    word[0] = v
    h = Math.imul(h ^ half[0], 0x01000193) ^ (h >>> 15)
    g = Math.imul(g ^ half[1], 0x85ebca6b) ^ (g >>> 13)
    h ^= g
  }
  bodies.forEach((b, i) => {
    add(b.n)
    add(b.shapes.length)
    for (const c of [looks[i].fill, looks[i].line, looks[i].dot]) for (const v of c) add(v)
    for (const s of b.shapes)
      for (const line of s.t === 'point' ? [[s.p]] : s.t === 'line' ? [s.p] : s.rings) {
        add(line.length)
        for (const p of line) {
          add(p[0])
          add(p[1])
          add(p[2])
        }
      }
  })
  return (h >>> 0) * 0x200000 + (g & 0x1fffff)
}

function content(bodies: Body[], looks: Colors[], edges: boolean): Content {
  const c = emptyContent()
  for (const [i, b] of bodies.entries()) {
    const k = looks[i]
    for (const s of b.shapes) {
      if (s.t === 'point') {
        if (!Number.isFinite(s.p[2])) continue
        c.dots.push(...s.p)
        c.dotOf.push(b.n)
        c.dotColor.push(k.dot)
      } else if (s.t === 'line') {
        for (let i = 0; i + 1 < s.p.length; i++) {
          if (!Number.isFinite(s.p[i][2] + s.p[i + 1][2])) continue
          c.seg.push(...s.p[i], ...s.p[i + 1])
          c.segColor.push(k.line)
        }
      } else {
        const t = triangulate(s.rings)
        if (!t.every(Number.isFinite)) continue
        for (const v of t) c.tri.push(v)
        for (let i = 0; i < t.length; i += 9) {
          c.triOf.push(b.n)
          c.triColor.push(k.fill)
        }
        if (edges) for (const r of s.rings) for (let i = 0; i + 1 < r.length; i++) c.edges.push(...r[i], ...r[i + 1])
      }
    }
  }
  return c
}

export const hasTerrain = () => hasHeights() || surfaces().length > 0
