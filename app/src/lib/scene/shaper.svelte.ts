// Poprawianie obiektu w widoku 3D: uchwyty wierzchołków, środków krawędzi i wysokości. Wierzchołek, w którym schodzą
// się ściany bryły, jest jednym uchwytem: przesuwa się we wszystkich naraz.
import { editing, editTools, geometryChanged } from '../geomedit.svelte'
import { findLayer } from '../gml.svelte'
import { engine } from '../gml-engine'
import { epsgOf } from '../crs'
import { T } from '../i18n'
import type { SnapKind } from '../precise'
import { notify, project } from '../project.svelte'
import type { Pen } from './pen.svelte'
import type { Builder } from './scene.svelte'
import { onLevel, onScreen, onVertical } from './snap3'
import type { Stage } from './stage'
import type { P3 } from './terrain'
import { modelOf, type Model, type Node } from './vertices'

/** Uchwyt wysokości stoi nad wierzchołkiem [px]. */
const LIFT = 46

type Grab = { what: 'node'; node: Node } | { what: 'mid'; a: Node; b: Node; at: P3 } | { what: 'up'; node: Node } | { what: 'all'; from: P3 }

export class Shaper {
  private readonly stage: Stage
  private readonly builder: Builder
  private readonly pen: Pen
  private readonly tol: number
  private model: Model | null = null
  /** Wybrany wierzchołek: ma uchwyt wysokości i pola współrzędnych. */
  active = $state.raw<P3 | null>(null)
  private node: Node | null = null
  /** Czy obiekt ma własne wysokości; bez nich wierzchołki leżą na powierzchni. */
  z = $state.raw(false)
  on = $state.raw(false)
  snap = $state.raw<SnapKind | null>(null)
  private grab: Grab | null = null
  private moved = false
  private ask = 0

  constructor(stage: Stage, builder: Builder, pen: Pen, touch: boolean) {
    this.stage = stage
    this.builder = builder
    this.pen = pen
    this.tol = touch ? 26 : 12
  }

  /** Wczytuje geometrię edytowanego obiektu (z wysokościami); ten sam wierzchołek zostaje wybrany. */
  async load() {
    // W trakcie przeciągania model jest nowszy niż warstwa; zapis i tak wczyta go od nowa.
    if (this.grab) return
    const mine = ++this.ask
    const layer = editing.layer && editing.start ? findLayer(editing.layer) : undefined
    if (!layer) return this.clear()
    const text = await engine.geometry(layer.doc, editing.feature, epsgOf(project.crs), true)
    if (mine !== this.ask) return
    const keep = this.active
    this.model = modelOf(JSON.parse(text), (x, y) => this.builder.height(x, y))
    this.z = this.model.z
    this.on = true
    this.pen.skip = { layer: layer.id, feature: editing.feature }
    this.pick((keep && this.model.nodes.find((n) => n.at.every((v, i) => Math.abs(v - keep[i]) < 0.002))) ?? null)
  }
  clear() {
    this.ask++
    this.model = null
    this.node = null
    this.active = null
    this.grab = null
    this.snap = null
    this.pen.skip = null
    if (this.on) this.stage.setHandles(null)
    this.on = false
  }
  private pick(n: Node | null) {
    this.node = n
    this.active = n && [...n.at]
    this.draw()
  }
  draw() {
    const m = this.model
    if (!m) return
    const mids = editTools.mode === 'vertex' ? m.edges.map(([a, b]): P3 => [0, 1, 2].map((i) => (a.at[i] + b.at[i]) / 2) as P3) : []
    this.stage.setHandles({ seg: m.edges.flatMap(([a, b]) => [...a.at, ...b.at]), nodes: m.nodes.map((n) => n.at), mids, active: this.active, up: this.lever() })
  }
  /** Miejsce uchwytu wysokości: stała odległość na ekranie nad wierzchołkiem. */
  private lever(): P3 | null {
    if (!this.node || !this.z || editTools.mode === 'delete') return null
    const p = this.node.at
    const eye = this.stage.eye()
    const [a, b] = [onScreen(eye, ...p), onScreen(eye, p[0], p[1], p[2] + 1)]
    const px = a && b ? Math.abs(b[1] - a[1]) : 0
    // Z góry pion jest punktem: wysokość wtedy tylko z pola.
    return a && px * this.stage.pixel(a[2]) > 0.1 ? [p[0], p[1], p[2] + LIFT / px] : null
  }

  private at(x: number, y: number): [number, number] {
    const b = this.stage.canvas.getBoundingClientRect()
    return [x - b.left, y - b.top]
  }
  private hit(x: number, y: number): Grab | null {
    const m = this.model
    if (!m) return null
    const eye = this.stage.eye()
    const [cx, cy] = this.at(x, y)
    const far = (p: P3) => {
      const s = onScreen(eye, ...p)
      return s ? Math.hypot(s[0] - cx, s[1] - cy) : Infinity
    }
    const up = this.lever()
    if (up && far(up) <= this.tol) return { what: 'up', node: this.node! }
    // Z równie bliskich na ekranie wygrywa bliższy kamery.
    const best = (list: P3[]) => {
      let [k, d, w] = [-1, this.tol, Infinity]
      list.forEach((p, i) => {
        const [now, depth] = [far(p), onScreen(eye, ...p)?.[2] ?? Infinity]
        if (now < d - 1.5 || (now <= d + 1.5 && now <= this.tol && depth < w)) [k, d, w] = [i, now, depth]
      })
      return k
    }
    const n = best(m.nodes.map((v) => v.at))
    if (n >= 0) return { what: 'node', node: m.nodes[n] }
    if (editTools.mode === 'vertex') {
      const mids = m.edges.map(([a, b]): P3 => [(a.at[0] + b.at[0]) / 2, (a.at[1] + b.at[1]) / 2, (a.at[2] + b.at[2]) / 2])
      const e = best(mids)
      if (e >= 0) return { what: 'mid', a: m.edges[e][0], b: m.edges[e][1], at: mids[e] }
    }
    if (editTools.mode === 'move') {
      const h = this.stage.pick(x, y)
      if (h?.layer === `g:${editing.layer}` ? h.feature === editing.feature : h && !h.layer && this.builder.under(h.at)?.feature === editing.feature) return { what: 'all', from: h!.at }
    }
    return null
  }

  /** Początek przeciągania; `true`: uchwyt trafiony i gest nie przesuwa sceny. */
  down(x: number, y: number, alt: boolean): boolean {
    const g = this.hit(x, y)
    if (!g || !this.model) return false
    if (g.what === 'node' && (alt || editTools.mode === 'delete')) {
      if (this.model.remove(g.node)) {
        this.pick(null)
        this.save()
      } else notify(T('Tego wierzchołka nie można usunąć: ściana albo linia miałaby ich za mało.'), 'error')
      return true
    }
    if (g.what === 'node') this.pick(g.node)
    this.grab = editTools.mode === 'move' && g.what === 'node' ? { what: 'all', from: [...g.node.at] } : g
    this.moved = false
    return true
  }
  get busy() {
    return !!this.grab
  }

  move(x: number, y: number): void {
    const [g, m, stage] = [this.grab, this.model, this.stage]
    if (!g || !m) return
    if (g.what === 'mid') {
      const node = m.insert(g.a, g.b, g.at)
      this.node = node
      this.grab = { what: 'node', node }
      return this.move(x, y)
    }
    const ray = stage.ray(x, y)
    const found = this.pen.under(x, y)
    this.snap = found?.snap ?? null
    if (g.what === 'up') {
      const to = found?.snap ? found.at : onVertical(ray, stage.zero, g.node.at)
      if (!to) return
      const dz = to[2] - g.node.at[2]
      if (editTools.mode === 'move') m.shift([0, 0, dz])
      else m.set(g.node, [g.node.at[0], g.node.at[1], to[2]])
    } else {
      const base = g.what === 'node' ? g.node.at : g.from
      // W planie: obiekt z wysokościami jedzie po poziomie swojego wierzchołka, a płaski po powierzchni.
      const to = found?.snap || !this.z ? found?.at : onLevel(ray, stage.zero, base[2])
      if (!to) return
      if (g.what === 'node') m.set(g.node, [to[0], to[1], this.z ? base[2] : this.builder.height(to[0], to[1])])
      else {
        m.shift([to[0] - base[0], to[1] - base[1], 0])
        if (!this.z) for (const n of m.nodes) n.at[2] = this.builder.height(n.at[0], n.at[1])
        g.from = [to[0], to[1], base[2]]
      }
    }
    this.moved = true
    this.active = this.node && [...this.node.at]
    this.draw()
  }
  up() {
    const done = this.grab && this.moved
    this.grab = null
    this.snap = null
    if (done) this.save()
  }

  /** Dokładna współrzędna wybranego wierzchołka (0 wschód, 1 północ, 2 wysokość). */
  type(axis: 0 | 1 | 2, value: number) {
    if (!this.node || !this.model || !Number.isFinite(value)) return
    const at: P3 = [...this.node.at]
    at[axis] = value
    this.model.set(this.node, at)
    this.active = at
    this.draw()
    this.save()
  }
  private save() {
    if (this.model) geometryChanged(this.model.json())
  }
}
