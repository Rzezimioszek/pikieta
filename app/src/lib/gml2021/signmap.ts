// Pełne znaki umowne na mapie i na wydruku: dla widocznych obiektów bierze atrybuty z silnika, rysunek z `signs.ts`
// i maluje go na płótnie nad geometrią warstwy. Obraz powstaje po zatrzymaniu mapy, a w ruchu tylko się przesuwa.
import type Map from 'ol/Map'
import Layer from 'ol/layer/Layer'
import type { FrameState } from 'ol/Map'
import { epsgOf } from '../crs'
import { engine, type SignData, type SignIndex } from '../gml-engine'
import type { GmlLayer } from '../gml.svelte'
import { parts as partsOf } from '../gmlbuf'
import { hasSign, type Entry, type GmlRun } from '../gmlmap'
import { timed } from '../perf'
import { scaleOf } from '../style'
import { signing } from './module.svelte'
import { area2, FIELDS, fileText, settle, SHAPES, sheetFor, shownAt, sign, textBox, type FileText, type Mark, type Part, type Place, type Pt, type Scale, type Sheet, type SignObject, type TextMark } from './signs'

/** Wysokość wielkich liter względem rozmiaru czcionki bezszeryfowej. */
const CAP = 0.716
/** Tyle obiektów naraz pyta się silnik o atrybuty. */
const ASK = 4000

/** Opis na mapie: ze znaku albo z pliku (`f`: prezentacja, `n`: która jej etykieta). */
export interface SignText {
  layer: GmlLayer
  feature: number | null
  mark: TextMark
  f?: number
  n?: number
}
interface Batch {
  path: Path2D
  m: Extract<Mark, { k: 'line' | 'area' }>
}
interface Picture {
  epsg: number
  ext: number[]
  res: number
  /** Początek współrzędnych ścieżek: pełne współrzędne nie mieszczą się w dokładności płótna. */
  o: Pt
  runs: { batches: Batch[]; texts: SignText[] }[]
}
/** Dane z silnika dla jednego stanu warstwy. */
interface Held {
  key: string
  index: SignIndex
  by: ReturnType<typeof lookup>
  props: globalThis.Map<number, SignData | null>
}

/** Obiekt warstwy w postaci dla `sign`. */
function objectOf(e: Entry, k: number, d: SignData, i: { turns: globalThis.Map<number, number>; nets: globalThis.Map<number, string>; described: Set<number> }): SignObject {
  const { data } = e
  const c = data.decoded.coords
  const pt = (n: number): Pt => [c[2 * n], c[2 * n + 1]]
  const run = (s: number, n: number) => Array.from({ length: n }, (_, j) => pt(s + j))
  const num = data.decoded.nums?.[k] ?? k
  return {
    cls: data.classes[data.cls[k]],
    code: data.codes[data.code[k]] ?? '',
    variant: data.variant[k] ?? 0,
    parts: partsOf(data.decoded, k).map((p): Part => (p.t === 'point' ? { t: 'point', p: pt(p.c) } : p.t === 'line' ? { t: 'line', p: run(p.c, p.n) } : { t: 'area', r: p.rings.map(([s, n]) => run(s, n)) })),
    p: d.p,
    g: d.g,
    label: data.labels[k] ?? '',
    turn: i.turns.get(num),
    net: i.nets.get(num),
    described: i.described.has(num),
  }
}
const lookup = (x: SignIndex) => ({ turns: new globalThis.Map(x.turns), nets: new globalThis.Map(x.nets), described: new Set(x.texts.flatMap((t) => (t.t === null ? [] : [t.t]))) })

export class SignMap {
  private layers: { layer: Layer; canvas: HTMLCanvasElement }[] = []
  private runs: GmlRun[] = []
  private held = new globalThis.Map<string, Held>()
  private picture: Picture | null = null
  private wanted = 0
  private done = 0
  private working: Promise<void> | null = null

  /** `fail`: silnik nie dał danych warstwy, więc zostają jej znaki uproszczone. */
  constructor(
    private map: Map,
    private entries: globalThis.Map<string, Entry>,
    private fail: (id: string) => void,
  ) {
    map.on('moveend', () => this.moved())
    map.on('change:size', () => this.moved())
  }

  arrange(runs: GmlRun[]) {
    this.runs = runs
    while (this.layers.length > runs.length) this.map.removeLayer(this.layers.pop()!.layer)
    while (this.layers.length < runs.length) {
      const k = this.layers.length
      const canvas = document.createElement('canvas')
      canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%'
      const layer = new Layer({ render: (frame) => this.draw(frame, k, canvas) })
      this.layers.push({ layer, canvas })
      this.map.addLayer(layer)
    }
    runs.forEach((r, k) => {
      this.layers[k].layer.setZIndex(r.z + 1e-4)
      this.layers[k].canvas.style.opacity = String(r.opacity)
    })
    this.stale()
  }

  /** Warstwa, jej widoczność albo atrybuty się zmieniły. */
  stale() {
    this.wanted++
    this.work()
  }
  private moved() {
    const v = this.view()
    const p = this.picture
    if (v && p && p.epsg === v.epsg && Math.abs(p.res / v.res - 1) < 1e-6 && v.ext[0] >= p.ext[0] && v.ext[1] >= p.ext[1] && v.ext[2] <= p.ext[2] && v.ext[3] <= p.ext[3]) return
    this.stale()
  }
  private view() {
    const [view, size] = [this.map.getView(), this.map.getSize()]
    const res = view.getResolution()
    return res && size && view.getCenter() ? { res, ext: view.calculateExtent(size), epsg: epsgOf(view.getProjection().getCode()) } : null
  }
  private work() {
    this.working ??= (async () => {
      // Jedna przebudowa naraz; zmiany w jej trakcie dają następną.
      await Promise.resolve()
      while (this.done !== this.wanted) {
        const turn = this.wanted
        this.picture = await this.build()
        this.done = turn
        for (const l of this.layers) l.layer.changed()
      }
    })().finally(() => {
      this.working = null
      if (this.done !== this.wanted) this.work()
    })
  }
  async ready() {
    this.stale()
    while (this.working) await this.working
  }

  private async hold(id: string, layer: GmlLayer, epsg: number): Promise<Held> {
    const key = `${layer.doc} ${layer.attrRev} ${layer.geomRev} ${epsg}`
    const old = this.held.get(id)
    if (old?.key === key) return old
    const index = await engine.signIndex(layer.doc, epsg)
    const fresh: Held = { key, index, by: lookup(index), props: new globalThis.Map() }
    this.held.set(id, fresh)
    return fresh
  }

  private async build(): Promise<Picture | null> {
    const v = this.view()
    for (const id of this.held.keys()) if (!this.entries.has(id)) this.held.delete(id)
    if (!v) return null
    const den = scaleOf(v.res)
    const [w, h] = [v.ext[2] - v.ext[0], v.ext[3] - v.ext[1]]
    const ext = [v.ext[0] - w / 4, v.ext[1] - h / 4, v.ext[2] + w / 4, v.ext[3] + h / 4]
    const o: Pt = [Math.round((ext[0] + ext[2]) / 2), Math.round((ext[1] + ext[3]) / 2)]
    const all: { text: SignText; fixed: boolean }[] = []
    const runs: Picture['runs'] = []
    for (const run of this.runs) {
      const marks: Mark[] = []
      const texts: SignText[] = []
      for (const id of run.ids) {
        const e = this.entries.get(id)
        const spec = e?.data.signs
        // 1e-9: skala wydruku wychodzi z rozdzielczości z błędem zaokrąglenia.
        if (!e?.visible || !spec || den > spec.reach * (1 + 1e-9)) continue
        const sheet = (spec.sheet || sheetFor(den * (1 - 1e-9))) as Sheet | null
        if (!sheet) continue
        // Bliżej niż 1:500 ekran powiększa arkusz, żeby opisy dało się przeczytać; wydruk ma wymiary dokładne.
        const scale: Scale = { sheet, m: (spec.sheet || (spec.exact ? den : Math.max(500, den))) / 1000 }
        try {
          const got = await this.marksOf(id, e, scale, ext, v.epsg)
          for (const m of got.marks) marks.push(m)
          for (const t of got.texts) {
            texts.push(t.text)
            all.push(t)
          }
        } catch (err) {
          // Warstwa w trakcie przeładowania da znaki przy następnej przebudowie.
          if (this.entries.get(id) === e && spec.layer.status === 'ready') {
            console.warn('[pikieta] znaki umowne:', err)
            this.fail(id)
          }
        }
      }
      runs.push({ batches: batch(marks, ext, o), texts })
    }
    all.sort((a, b) => b.text.mark.z - a.text.mark.z)
    settle(all.map((t) => ({ mark: t.text.mark, fixed: t.fixed })))
    return { epsg: v.epsg, ext, res: v.res, o, runs }
  }

  private async marksOf(id: string, e: Entry, scale: Scale, ext: number[], epsg: number) {
    const { data } = e
    const { layer } = data.signs!
    const held = await this.hold(id, layer, epsg)
    const b = e.index.bbox
    const near = 12 * scale.m
    const nums = data.decoded.nums
    const list: number[] = []
    for (let k = 0; k < data.decoded.count; k++) {
      const q = 4 * k
      if (!(b[q] <= b[q + 2]) || b[q] > ext[2] + near || b[q + 2] < ext[0] - near || b[q + 1] > ext[3] + near || b[q + 3] < ext[1] - near) continue
      if (e.hidden.has(data.classes[data.cls[k]]) || !hasSign(data, k)) continue
      const code = data.codes[data.code[k]] ?? ''
      if (code ? shownAt(code, scale.sheet) : scale.sheet <= 1000) list.push(k)
    }
    const numOf = (k: number) => nums?.[k] ?? k
    await this.ask(held, layer, epsg, list.map(numOf))
    const index = held.by
    const marks: Mark[] = []
    const texts: { text: SignText; fixed: boolean }[] = []
    const keep = (m: Mark, t: Omit<SignText, 'mark' | 'layer'>, fixed: boolean) => (m.k === 'text' ? texts.push({ text: { ...t, mark: m, layer }, fixed }) : marks.push(m))
    timed(`znaki umowne: ${list.length}`, () => {
      for (const k of list) {
        const d = held.props.get(numOf(k))
        if (d) for (const m of sign(objectOf(e, k, d, index), scale, ext)) keep(m, { feature: numOf(k) }, false)
      }
    })
    // Opisy z pliku; obiekt opisywany może leżeć poza widokiem.
    const there = held.index.texts.filter((t) => t.x >= ext[0] && t.x <= ext[2] && t.y >= ext[1] && t.y <= ext[3])
    const place = nums ? new globalThis.Map([...nums].map((n, k) => [n, k])) : null
    const at = (n: number) => (place ? place.get(n) : n)
    const of = (t: (typeof there)[number]) => (t.t === null ? undefined : at(t.t))
    await this.ask(held, layer, epsg, there.flatMap((t) => (t.t === null ? [] : [t.t])))
    const own = e.hidden.has('PrezentacjaGraficzna')
    for (const t of own ? [] : there) {
      const k = of(t)
      const text: FileText = { ...t, j: t.j }
      if (k === undefined) {
        if (t.s && t.t === null) for (const m of fileText({ cls: '', code: '', variant: 0, parts: [], p: {}, g: {}, label: '' }, text, scale)) keep(m, { feature: null, f: t.f, n: t.n }, true)
        continue
      }
      const d = held.props.get(t.t!)
      if (d && hasSign(data, k) && !e.hidden.has(data.classes[data.cls[k]])) for (const m of fileText(objectOf(e, k, d, index), text, scale)) keep(m, { feature: t.t, f: t.f, n: t.n }, true)
    }
    return { marks, texts }
  }
  private async ask(held: Held, layer: GmlLayer, epsg: number, nums: number[]) {
    const need = [...new Set(nums)].filter((n) => !held.props.has(n))
    for (let i = 0; i < need.length; i += ASK) {
      const part = need.slice(i, i + ASK)
      const got = await engine.signs(layer.doc, epsg, part, FIELDS, SHAPES)
      part.forEach((n, j) => held.props.set(n, got[j]))
    }
  }

  /** Automatyczne opisy obiektów warstwy w skali `sheet`, jak na mapie; `list` ogranicza obiekty. */
  async automatic(id: string, sheet: Sheet, list: Set<number> | null): Promise<SignText[]> {
    const e = this.entries.get(id)
    const v = this.view()
    if (!e?.data.signs || !v) return []
    const { texts } = await this.marksOf(id, e, { sheet, m: sheet / 1000 }, [-Infinity, -Infinity, Infinity, Infinity], v.epsg)
    settle(texts.sort((a, b) => b.text.mark.z - a.text.mark.z).map((t) => ({ mark: t.text.mark, fixed: t.fixed })))
    return texts.flatMap(({ text: t, fixed }) => (!fixed && t.feature !== null && (!list || list.has(t.feature)) ? [t] : []))
  }
  /** Automatyczne opisy tego samego obiektu: przewód ma ich tyle, ile razy się powtarzają. */
  siblings = (t: SignText) => (this.picture?.runs ?? []).flatMap((r) => r.texts.filter((x) => x.layer === t.layer && x.feature === t.feature && x.f === undefined))

  private draw(frame: FrameState, k: number, canvas: HTMLCanvasElement): HTMLCanvasElement {
    const [w, h] = frame.size
    const pr = frame.pixelRatio
    if (canvas.width !== Math.round(w * pr) || canvas.height !== Math.round(h * pr)) {
      canvas.width = Math.round(w * pr)
      canvas.height = Math.round(h * pr)
    }
    const g = canvas.getContext('2d')!
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, canvas.width, canvas.height)
    const p = this.picture
    const run = p?.runs[k]
    const { resolution, rotation, projection, center } = frame.viewState
    const reach = Math.max(0, ...(this.runs[k]?.ids ?? []).map((id) => this.entries.get(id)?.data.signs?.reach ?? 0))
    if (!p || !run || p.epsg !== epsgOf(projection.getCode()) || scaleOf(resolution) > reach * (1 + 1e-9)) return canvas
    // Teren na piksele płótna, razem z obrotem mapy.
    const s = pr / resolution
    const [c, n] = [Math.cos(rotation), Math.sin(rotation)]
    const [dx, dy] = [p.o[0] - center[0], p.o[1] - center[1]]
    const m = [s * c, s * n, s * n, -s * c, canvas.width / 2 + s * (c * dx + n * dy), canvas.height / 2 + s * (n * dx - c * dy)] as const
    g.setTransform(...m)
    g.lineJoin = 'miter'
    g.miterLimit = 3
    for (const { path, m: x } of run.batches) {
      if (x.k === 'area') {
        g.fillStyle = x.c
        g.fill(path, 'nonzero')
      } else {
        g.strokeStyle = x.c
        // Na ekranie linia nie cieńsza niż piksel.
        g.lineWidth = Math.max(x.w, 1 / s)
        g.setLineDash(x.dash ?? [])
        g.stroke(path)
      }
    }
    g.setLineDash([])
    g.lineJoin = 'round'
    g.textBaseline = 'alphabetic'
    for (const { mark: t } of run.texts) {
      const [x, y] = [t.x - p.o[0], t.y - p.o[1]]
      // Opis poziomy zostaje poziomy na obróconej mapie, a skośny nie staje do góry nogami.
      let a = t.a ? rotation - t.a : 0
      a = Math.atan2(Math.sin(a), Math.cos(a))
      const flip = t.a && t.j === 5 && Math.abs(a) > Math.PI / 2 + 1e-6
      if (flip) a += Math.PI
      const size = (t.h / CAP) * s
      g.setTransform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
      g.font = `${size}px Arial, "Liberation Sans", Helvetica, sans-serif`
      g.textAlign = (['left', 'center', 'right'] as const)[(t.j - 1) % 3]
      const by = (Math.floor((t.j - 1) / 3) * t.h * s) / 2
      g.strokeStyle = '#fff'
      g.lineWidth = size * 0.22
      g.strokeText(t.s, 0, by)
      g.fillStyle = t.c
      g.fillText(t.s, 0, by)
    }
    g.setTransform(1, 0, 0, 1, 0, 0)
    return canvas
  }

  /** Opis pod kursorem, do przesunięcia albo obrócenia. */
  grab(at: number[], tol: number) {
    const hit = (t: SignText) => {
      const q = textBox(t.mark)
      const [u, v] = [
        [q[1][0] - q[0][0], q[1][1] - q[0][1]],
        [q[3][0] - q[0][0], q[3][1] - q[0][1]],
      ]
      const d = [at[0] - q[0][0], at[1] - q[0][1]]
      const on = (e: number[]) => {
        const l = Math.hypot(e[0], e[1]) || 1
        const k = (d[0] * e[0] + d[1] * e[1]) / l
        return k >= -tol && k <= l + tol
      }
      return on(u) && on(v)
    }
    const runs = this.picture?.runs ?? []
    let text: SignText | undefined
    for (let k = runs.length - 1; k >= 0 && !text; k--) text = runs[k].texts.findLast(hit)
    if (!text) return null
    const { mark } = text
    const from: Place = { x: mark.x, y: mark.y, j: mark.j, a: mark.a }
    const angle = (p: number[]) => Math.atan2(p[1] - from.y, p[0] - from.x)
    return {
      drag: (to: number[], turn: boolean) => {
        if (turn || signing.turning) {
          // Co 5 stopni: opisy równoległe do ramki i do siebie.
          const step = Math.PI / 36
          const far = Math.hypot(to[0] - from.x, to[1] - from.y) > mark.h
          if (far) Object.assign(mark, { a: Math.round(angle(to) / step) * step })
        } else Object.assign(mark, { x: from.x + to[0] - at[0], y: from.y + to[1] - at[1] })
        for (const l of this.layers) l.layer.changed()
      },
      /** `reset`: opis z pliku znika i wraca automatyczny. */
      drop: (reset: boolean) => {
        const same = mark.x === from.x && mark.y === from.y && mark.a === from.a
        if (same && !reset) return
        void import('./labels').then((m) => m.placed(this, text, from, reset)).finally(() => this.stale())
      },
    }
  }
}

/** Kreski i wypełnienia o tym samym wyglądzie w jednej ścieżce, od spodu do wierzchu. */
function batch(marks: Mark[], ext: number[], o: Pt): Batch[] {
  const groups = new globalThis.Map<string, Batch>()
  for (const m of marks) {
    if (m.k === 'text') continue
    const key = m.k === 'area' ? `${m.z}|a|${m.c}` : `${m.z}|l|${m.c}|${m.w}|${m.dash ?? ''}`
    let b = groups.get(key)
    if (!b) groups.set(key, (b = { path: new Path2D(), m }))
    const { path } = b
    if (m.k === 'area') {
      // Zgodny zwrot pierścieni: nakładające się wypełnienia nie robią dziur, a otwory nimi zostają.
      m.r.forEach((r, i) => {
        const list = area2(r) > 0 === (i === 0) ? r : [...r].reverse()
        list.forEach((p, j) => (j ? path.lineTo(p[0] - o[0], p[1] - o[1]) : path.moveTo(p[0] - o[0], p[1] - o[1])))
        path.closePath()
      })
      continue
    }
    for (const line of m.d) clipped(line, !!m.close, ext, path, o)
  }
  return [...groups.values()].sort((a, b) => a.m.z - b.m.z)
}
/** Linia bez odcinków spoza rysowanego zasięgu: długa granica z kreskowaniem jest inaczej bardzo wolna. */
function clipped(line: Pt[], close: boolean, ext: number[], path: Path2D, o: Pt) {
  const all = close ? [...line, line[0]] : line
  const out = (a: Pt, b: Pt) => Math.max(a[0], b[0]) < ext[0] || Math.min(a[0], b[0]) > ext[2] || Math.max(a[1], b[1]) < ext[1] || Math.min(a[1], b[1]) > ext[3]
  let pen = false
  let whole = true
  for (let i = 1; i < all.length; i++) {
    const [a, b] = [all[i - 1], all[i]]
    if (out(a, b)) {
      pen = whole = false
      continue
    }
    if (!pen) path.moveTo(a[0] - o[0], a[1] - o[1])
    pen = true
    if (close && whole && i === all.length - 1) path.closePath()
    else path.lineTo(b[0] - o[0], b[1] - o[1])
  }
}
