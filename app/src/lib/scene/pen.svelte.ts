// Pióro widoku 3D: miejsce następnego wierzchołka (kursor, przyciąganie, płaszczyzna pracy, wpisane wartości),
// postawione wierzchołki i kształt. Rysuje nim i warstwa, i pomiar.
import { untrack } from 'svelte'
import { cad, editTools } from '../geomedit.svelte'
import type { DrawKind } from '../gml.svelte'
import { azimuth, given, snapAt, solve, turn, type Guide, type Live, type SnapKind } from '../precise'
import { ui } from '../project.svelte'
import { view3d, type Drawing } from '../view3d.svelte'
import type { Builder } from './scene.svelte'
import { clicksOf, onLevel, onScreen, onVertical, outline, spotsAt, type Shape3 } from './snap3'
import type { Stage } from './stage'
import type { P3 } from './terrain'

/** Miejsce następnego wierzchołka i jego położenie względem ostatniego. */
export interface Next {
  at: P3
  snap: SnapKind | null
  /** Miejsce na ekranie [px od rogu sceny]. */
  px: [number, number] | null
  live: Live
  /** Różnica wysokości od ostatniego wierzchołka. */
  dh: number | null
}

const none: ReadonlySet<SnapKind> = new Set()

export class Pen implements Drawing {
  /** Postawione wierzchołki. */
  line = $state.raw<P3[]>([])
  next = $state.raw<Next | null>(null)
  /** `null`: pomiar. */
  kind = $state.raw<DrawKind | null>(null)
  /** Wielobok dostaje jeszcze wysokość bryły. */
  solid = $state.raw(false)
  /** Gotowy obrys, który czeka na wysokość. */
  base = $state.raw<P3[] | null>(null)
  /** Obiekt, do którego nie przyciąga: właśnie poprawiany. */
  skip: { layer: string; feature: number } | null = null
  private pointer: [number, number] | null = null
  private guide: Guide = {}
  private watcher: Parameters<Drawing['watchDrawing']>[0] = null
  private readonly stage: Stage
  private readonly builder: Builder
  /** Gotowy obiekt. */
  private readonly done: (kind: DrawKind, line: P3[], rise: number | null) => void
  /** Promień przyciągania [px]: palec jest mniej dokładny. */
  private readonly tol: number

  constructor(stage: Stage, builder: Builder, touch: boolean, done: (kind: DrawKind, line: P3[], rise: number | null) => void) {
    this.stage = stage
    this.builder = builder
    this.tol = touch ? 24 : 11
    this.done = done
  }

  get shape(): Shape3 {
    return !this.kind || this.kind === 'Point' ? 'polyline' : cad.shape
  }
  get need(): number {
    return clicksOf(this.shape) || (this.kind === 'Polygon' ? 3 : this.kind === 'Point' ? 1 : 2)
  }
  /** Rysunek kończy użytkownik (Enter, dwuklik), a nie ostatni punkt kształtu. */
  get open(): boolean {
    return !this.base && this.kind !== 'Point' && !clicksOf(this.shape)
  }

  reset() {
    this.line = []
    this.base = null
    view3d.rise = null
    this.next = null
    this.pointer = null
    this.stage.setSketch(null)
    this.watcher?.live(null)
  }

  private snaps(): ReadonlySet<SnapKind> {
    return editTools.snap ? new Set(ui.snaps) : none
  }

  /** Najniższy wierzchołek obrysu: od niego liczy się wysokość bryły, tak jak w scenie. */
  private get foot(): P3 {
    return this.base!.reduce((a, b) => (b[2] < a[2] ? b : a))
  }
  /** Wysokość bryły: kursor na pionie przy ostatnim wierzchołku, przyciągnięty punkt (np. dach sąsiada) albo wpisana wartość. */
  private rising(x: number, y: number): { at: P3; snap: SnapKind | null } | null {
    const edge = this.base!.at(-1)!
    const low = this.foot[2]
    if (given(view3d.rise)) return { at: [edge[0], edge[1], low + view3d.rise], snap: null }
    const s = this.under(x, y)
    if (s?.snap && s.at[2] > low + 0.01) return { at: [edge[0], edge[1], s.at[2]], snap: s.snap }
    const free = onVertical(this.stage.ray(x, y), this.stage.zero, edge)
    return free && { at: [edge[0], edge[1], Math.max(low, free[2])], snap: null }
  }

  /** Co jest pod miejscem okna, po przyciągnięciu; bez płaszczyzn pracy i wpisanych wartości. */
  under(x: number, y: number): { at: P3; snap: SnapKind | null; free: boolean } | null {
    const { stage, builder } = this
    const ray = stage.ray(x, y)
    const kinds = this.snaps()
    const hit = stage.along(ray)
    if (kinds.size) {
      const eye = stage.eye()
      const b = stage.canvas.getBoundingClientRect()
      const own: number[] = []
      for (const p of this.line.slice(0, -1)) own.push(...p, ...p)
      const last = this.line.at(-1) ?? null
      for (const s of spotsAt(eye, [x - b.left, y - b.top], this.tol, ray, stage.steep, [...builder.edges(this.skip), own], kinds, last)) if (stage.sees(s.at)) return { at: s.at, snap: s.kind, free: false }
      // Na terenie leżą też płaskie warstwy i punkty projektu: tam wystarcza przyciąganie w rzucie.
      if (hit && !hit.layer) {
        const tol = this.tol * stage.pixel(hit.t)
        const { segs, points } = builder.near(hit.at, tol, this.skip)
        const s = snapAt(hit.at, tol, segs, points, kinds, last)
        if (s) {
          const own = points.find((p) => p[0] === s.at[0] && p[1] === s.at[1] && Number.isFinite(p[2]))
          const z = own?.[2] ?? builder.height(s.at[0], s.at[1])
          return { at: [s.at[0], s.at[1], Number.isFinite(z) ? z : hit.at[2]], snap: s.kind, free: false }
        }
      }
    }
    // Punkt chmury ma własne współrzędne, a nie współrzędne promienia.
    return hit && { at: hit.at, snap: hit.dot ? 'vertex' : null, free: !hit.dot }
  }

  private solve(): { at: P3; snap: SnapKind | null } | null {
    const { stage, builder, guide } = this
    const [last, prev] = [this.line.at(-1) ?? null, this.line.at(-2) ?? null]
    const c = stage.canvas.getBoundingClientRect()
    const [x, y] = this.pointer ?? [c.left + c.width / 2, c.top + c.height / 2]
    if (this.base) return this.rising(x, y)
    const plane = this.kind ? view3d.plane : 'surface'
    const o = stage.zero
    let p = this.under(x, y)
    if (plane === 'level') {
      const z = view3d.level ?? last?.[2] ?? p?.at[2]
      if (z === undefined) return null
      const free = onLevel(stage.ray(x, y), o, z)
      p = p?.snap ? { at: [p.at[0], p.at[1], z], snap: p.snap, free: false } : free && { at: free, snap: null, free: false }
    } else if (plane === 'vertical' && last) {
      if (given(view3d.level)) return { at: [last[0], last[1], last[2] + view3d.level], snap: null }
      if (p?.snap) return { at: [last[0], last[1], p.at[2]], snap: p.snap }
      const free = onVertical(stage.ray(x, y), o, last)
      return free && { at: free, snap: null }
    }
    if (!p) return null
    const up = this.kind && plane === 'surface' ? view3d.above : 0
    const s = solve(p.at, 0, [], [], none, guide, last, prev)
    if (s.at[0] === p.at[0] && s.at[1] === p.at[1]) return { at: [p.at[0], p.at[1], p.at[2] + (p.free ? up : 0)], snap: p.snap }
    // Miejsce z wpisanych wartości: na powierzchni bierze jej wysokość, a na poziomie zostaje.
    const z = plane === 'surface' ? stage.surface(s.at[0], s.at[1]) + up : p.at[2]
    return { at: [s.at[0], s.at[1], Number.isFinite(z) ? z : p.at[2]], snap: null }
  }

  /** Ruch kursora (współrzędne okna); `null`: środek sceny. */
  move(pointer: [number, number] | null) {
    this.pointer = pointer
    this.refresh()
  }
  refresh() {
    const s = this.solve()
    const [last, prev] = this.base ? [this.foot, undefined] : [this.line.at(-1), this.line.at(-2)]
    if (!s) {
      this.next = null
    } else {
      const { at, snap } = s
      const flat = last && !this.base ? Math.hypot(at[0] - last[0], at[1] - last[1]) : null
      const az = last && flat ? azimuth(last, at) : null
      const px = onScreen(this.stage.eye(), ...at)
      const live: Live = { at, distance: flat, azimuth: az, angle: az !== null && last && prev ? turn(az - azimuth(last, prev)) : null, snap }
      this.next = { at, snap, px: px && [px[0], px[1]], live, dh: last ? at[2] - last[2] : null }
    }
    this.watcher?.live(this.next?.live ?? null)
    this.sketch()
  }
  private path(points: P3[]): P3[] {
    // Wierzchołki, których nikt nie kliknął: na powierzchni leżą na niej, na poziomie mają jego wysokość.
    return outline(this.shape, points, (x, y, z) => {
      if (view3d.plane !== 'surface') return z
      const g = this.stage.surface(x, y)
      return Number.isFinite(g) ? g + view3d.above : z
    })
  }
  private sketch() {
    const n = this.next?.at ?? null
    if (this.base) {
      // Podstawa, krawędzie pionowe i górny obrys.
      const [ring, low, top] = [this.base, this.foot[2], n?.[2] ?? this.foot[2]]
      const line: P3[] = []
      const at = (i: number, z: number): P3 => [ring[i % ring.length][0], ring[i % ring.length][1], z]
      // Jedna łamana obchodzi każdą ścianę i wraca dołem do następnej.
      ring.forEach((_, i) => line.push(at(i, low), at(i, top), at(i + 1, top), at(i + 1, low), at(i, low), at(i + 1, low)))
      return this.stage.setSketch({ line, dots: ring, next: n, snapped: !!this.next?.snap })
    }
    const points = n && this.kind !== 'Point' ? [...this.line, n] : this.line
    const lift = n && (view3d.plane !== 'surface' || view3d.above) && this.kind ? this.builder.height(n[0], n[1]) : null
    this.stage.setSketch({ line: this.path(points), dots: this.line, closed: this.kind === 'Polygon', next: n, snapped: !!this.next?.snap, drop: lift })
  }

  /** Stawia wierzchołek w miejscu `next`; `typed`: z wpisanych wartości, więc bez sprawdzania dwukliku. */
  add(typed = false): boolean {
    const n = this.next
    if (!n) return false
    if (this.base) return this.finishDrawing()
    const p = n.at.map((v) => (n.snap ? v : Number(v.toFixed(3)))) as P3
    const [last, first] = [this.line.at(-1), this.line[0]]
    const apart = (a: P3, b: P3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    // Drugie kliknięcie dwukliku trafia w to samo miejsce.
    if (last && apart(last, p) < (typed || n.snap ? 1e-4 : Math.max(0.001, view3d.res / 20))) return false
    if (this.open && this.kind && first && this.line.length >= this.need && apart(first, p) < 1e-4) {
      // Kliknięty pierwszy wierzchołek zamyka obrys.
      if (this.kind === 'LineString') this.line = [...this.line, first]
      return this.finishDrawing()
    }
    this.line = [...this.line, p]
    this.guide = { relative: this.guide.relative, step: this.guide.step }
    this.watcher?.used()
    if (view3d.plane === 'vertical') view3d.level = null
    if (this.kind && !this.open && this.line.length >= this.need) return this.finishDrawing()
    this.refresh()
    return true
  }

  setGuide(g: Guide) {
    this.guide = g
    // Wołane z efektu paska wartości: jego zależnością nie może być stan pióra.
    untrack(() => (this.next || this.line.length) && this.refresh())
  }
  placeVertex(): boolean {
    this.refresh()
    return this.add(true)
  }
  undoVertex() {
    // Z wysokości bryły wraca się do obrysu.
    if (this.base) {
      this.base = null
      view3d.rise = null
      return this.refresh()
    }
    this.line = this.line.slice(0, -1)
    this.refresh()
  }
  finishDrawing(): boolean {
    if (this.base) {
      this.refresh()
      const h = this.next && Number((this.next.at[2] - this.foot[2]).toFixed(3))
      if (!h || h < 0.01) return false
      const base = this.base
      this.reset()
      this.done('Polygon', base, h)
      return true
    }
    if (!this.kind || this.line.length < this.need) return false
    const line = this.path(this.line).map((p) => p.map((v) => Number(v.toFixed(6))) as P3)
    const kind = this.kind
    if (kind === 'LineString' && this.shape === 'circle') line.push(line[0])
    if (kind === 'Polygon' && this.solid) {
      this.base = line
      this.refresh()
      return true
    }
    this.line = []
    this.next = null
    this.stage.setSketch(null)
    this.done(kind, line, null)
    return true
  }
  watchDrawing(w: Parameters<Drawing['watchDrawing']>[0]) {
    this.watcher = w
  }
}
