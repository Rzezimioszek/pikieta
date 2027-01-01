// Mapa w pliku HTML: cały program, który otwiera się razem z danymi. Budowany osobno i wstawiany do strony jako tekst,
// więc nie korzysta z interfejsu Pikiety. Wartości z danych trafiają na stronę tylko jako tekst, nigdy jako HTML.
import { chartSize, drawChart } from '../chart'
import type { ClassStyle, Hatch, PointStyle, Rgba, Ticks } from '../gmlstyle'
import type { WebFeature, WebLayer, WebMap } from './types'

const $ = <E extends HTMLElement>(id: string) => document.getElementById(id) as E
const css = (c: Rgba) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${c[3]})`

interface Shape {
  f: WebFeature
  /** Współrzędne w metrach od `origin` warstwy: [rodzaj, tablica x, y…]. */
  spans: [number, Float64Array][]
  box: [number, number, number, number]
}
interface Ready {
  l: WebLayer
  shapes: Shape[]
  /** Kolejne obiekty o tym samym stylu: od, do. */
  runs: [number, number][]
}

async function load(): Promise<WebMap> {
  const bin = atob($('dane').textContent!.trim())
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  return JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text())
}

function prepare(l: WebLayer): Ready {
  const shapes = l.features.map((f): Shape => {
    const box: Shape['box'] = [Infinity, Infinity, -Infinity, -Infinity]
    const spans = f.g.map((g): [number, Float64Array] => {
      const out = new Float64Array(g.length - 1)
      let [x, y] = [0, 0]
      for (let i = 1; i < g.length; i += 2) {
        x += g[i]
        y += g[i + 1]
        out[i - 1] = x / 1000
        out[i] = y / 1000
        box[0] = Math.min(box[0], x / 1000)
        box[1] = Math.min(box[1], y / 1000)
        box[2] = Math.max(box[2], x / 1000)
        box[3] = Math.max(box[3], y / 1000)
      }
      return [g[0], out]
    })
    return { f, spans, box }
  })
  const order = (s: Shape) => l.styles[s.f.s].order
  shapes.sort((a, b) => order(a) - order(b) || a.f.s - b.f.s)
  const runs: [number, number][] = []
  shapes.forEach((s, i) => (i && shapes[i - 1].f.s === s.f.s ? (runs[runs.length - 1][1] = i + 1) : runs.push([i, i + 1])))
  return { l, shapes, runs }
}

function start(map: WebMap) {
  const canvas = $<HTMLCanvasElement>('mapa')
  const g = canvas.getContext('2d')!
  const layers = map.layers.map(prepare)
  let [cx, cy, res] = [0, 0, 1]
  let [w, h, dpr] = [1, 1, 1]
  let back = true
  let found: { r: Ready; s: Shape }[] = []
  /** Obiekt podświetlony na mapie. */
  let lit: { r: Ready; s: Shape } | undefined
  const images = new Map<string, HTMLImageElement>()
  /** Ostatni pełny obraz i jego widok: pod palcem przesuwa się on, a mapa rysuje się na nowo po zatrzymaniu. */
  const last = document.createElement('canvas')
  let was = [0, 0, 1]
  let cost = 0

  function image(url: string): HTMLImageElement | null {
    let i = images.get(url)
    if (!i) {
      images.set(url, (i = new Image()))
      i.onload = () => later(0)
      i.src = url
    }
    return i.complete && i.naturalWidth ? i : null
  }
  const sx = (x: number) => w / 2 + (x - cx) / res
  const sy = (y: number) => h / 2 - (y - cy) / res

  // --- Rysowanie ---

  function trace(p: Path2D, r: Ready, s: Shape, kinds: (k: number) => boolean) {
    const [ox, oy] = r.l.origin
    for (const [k, c] of s.spans) {
      if (!kinds(k)) continue
      let [lx, ly] = [0, 0]
      for (let i = 0; i < c.length; i += 2) {
        const x = sx(ox + c[i])
        const y = sy(oy + c[i + 1])
        if (!i) p.moveTo(x, y)
        // Wierzchołki bliżej niż pół piksela od poprzedniego nic nie zmieniają; ostatni zostaje.
        else if (i < c.length - 2 && Math.abs(x - lx) < 0.5 && Math.abs(y - ly) < 0.5) continue
        else p.lineTo(x, y)
        lx = x
        ly = y
      }
      if (k > 2) p.closePath()
    }
  }
  function hatch(s: Hatch): CanvasPattern {
    const gap = Math.max(2, s.gap)
    const c = document.createElement('canvas')
    c.width = c.height = Math.max(2, Math.round(gap * dpr))
    const q = c.getContext('2d')!
    const k = c.width / gap
    q.scale(k, k)
    q.strokeStyle = q.fillStyle = css(s.color)
    q.lineWidth = s.width
    if (s.kind === 'dots') {
      q.arc(gap / 2, gap / 2, Math.max(0.5, s.width / 2), 0, 7)
      q.fill()
    } else {
      q.moveTo(0, gap / 2)
      q.lineTo(gap, gap / 2)
      if (s.kind === 'cross') {
        q.moveTo(gap / 2, 0)
        q.lineTo(gap / 2, gap)
      }
      q.stroke()
    }
    const p = g.createPattern(c, 'repeat')!
    p.setTransform(new DOMMatrix().rotate(-s.angle).scale(1 / k))
    return p
  }
  function ticks(p: Path2D, r: Ready, s: Shape, t: Ticks) {
    const [ox, oy] = r.l.origin
    const every = Math.max(2, t.every)
    for (const [k, c] of s.spans) {
      if (k < 2) continue
      let left = every / 2
      let n = 0
      for (let i = 2; i < c.length; i += 2) {
        const [ax, ay, bx, by] = [sx(ox + c[i - 2]), sy(oy + c[i - 1]), sx(ox + c[i]), sy(oy + c[i + 1])]
        const d = Math.hypot(bx - ax, by - ay)
        if (!d) continue
        const [ux, uy] = [(bx - ax) / d, (by - ay) / d]
        // Odcinek daleko poza ekranem nie potrzebuje tysięcy kresek.
        if (d / every > 5000) continue
        for (; left <= d; left += every, n++) {
          const len = t.length * (t.alternate && n % 2 ? 0.5 : 1)
          const [x, y] = [ax + ux * left, ay + uy * left]
          // Na ekranie oś y biegnie w dół: prawa strona kierunku (ux, uy) to (-uy, ux).
          p.moveTo(x - (t.side <= 0 ? -uy * len : 0), y - (t.side <= 0 ? ux * len : 0))
          p.lineTo(x + (t.side >= 0 ? -uy * len : 0), y + (t.side >= 0 ? ux * len : 0))
        }
        left -= d
      }
    }
  }
  function sign(x: number, y: number, p: PointStyle, turn: number) {
    const r = p.ground ? p.radius / res : p.radius
    g.save()
    g.translate(x, y)
    g.rotate((turn * Math.PI) / 180)
    if (p.image) {
      const i = image(p.image.art)
      if (i) {
        const k = (2 * r) / Math.max(i.naturalWidth, i.naturalHeight)
        g.drawImage(i, (-i.naturalWidth * k) / 2, (-i.naturalHeight * k) / 2, i.naturalWidth * k, i.naturalHeight * k)
      }
      return g.restore()
    }
    const path = new Path2D()
    const poly = (c: number[][]) => c.forEach(([a, b], i) => (i ? path.lineTo(a * r, b * r) : path.moveTo(a * r, b * r)))
    const shape = p.shape ?? 0
    if (shape === 1) poly([[-0.88, -0.88], [0.88, -0.88], [0.88, 0.88], [-0.88, 0.88]])
    else if (shape === 2) poly([[0, -1.25], [1.25, 0], [0, 1.25], [-1.25, 0]])
    else if (shape === 3) poly([[0, -1.1], [1, 0.62], [-1, 0.62]])
    else if (shape === 4) (poly([[0, -1], [0, 1]]), poly([[-1, 0], [1, 0]]))
    else if (shape === 5) (poly([[-0.71, -0.71], [0.71, 0.71]]), poly([[-0.71, 0.71], [0.71, -0.71]]))
    else path.arc(0, 0, r, 0, 2 * Math.PI)
    if (shape < 4) path.closePath()
    if (p.fill && shape < 4) {
      g.fillStyle = css(p.fill)
      g.fill(path)
    }
    if (p.strokeWidth) {
      g.strokeStyle = css(p.stroke)
      g.lineWidth = p.strokeWidth
      g.stroke(path)
    }
    if (p.dot) {
      g.fillStyle = css(p.dotColor ?? p.stroke)
      g.beginPath()
      g.arc(0, 0, p.dot, 0, 2 * Math.PI)
      g.fill()
    }
    g.restore()
  }
  /** Z daleka obiekty szczegółowe są cienką linią, chyba że zakres skal ustawił autor mapy. */
  const shown = (s: ClassStyle): 'full' | 'thin' | '' => (res < (s.minRes ?? 0) ? '' : res <= s.maxRes ? 'full' : s.limited ? '' : 'thin')
  const inside = (r: Ready, s: Shape, pad = 40) => {
    const [ox, oy] = r.l.origin
    return sx(ox + s.box[2]) > -pad && sx(ox + s.box[0]) < w + pad && sy(oy + s.box[1]) > -pad && sy(oy + s.box[3]) < h + pad
  }
  const isLine = (k: number) => k > 1

  function layer(r: Ready) {
    g.globalAlpha = r.l.opacity
    for (const [from, to] of r.runs) {
      const st = r.l.styles[r.shapes[from].f.s]
      const how = shown(st)
      if (!how) continue
      const list: Shape[] = []
      // Obiekty mniejsze niż piksel: kropka w kolorze linii albo wypełnienia.
      const dots: Shape[] = []
      for (let i = from; i < to; i++) {
        const s = r.shapes[i]
        if (!inside(r, s)) continue
        const tiny = s.spans[0][0] > 1 && s.box[2] - s.box[0] < 1.2 * res && s.box[3] - s.box[1] < 1.2 * res
        ;(tiny ? dots : list).push(s)
      }
      if (dots.length && (st.line || st.fill)) {
        g.fillStyle = css(st.line?.width ? st.line.color : (st.fill ?? st.line!.color))
        for (const s of dots) g.fillRect(sx(r.l.origin[0] + s.box[0]), sy(r.l.origin[1] + s.box[3]), 1, 1)
      }
      if (!list.length) continue
      if (how === 'full' && (st.fill || st.hatch)) {
        const fills: (string | CanvasPattern)[] = []
        if (st.fill) fills.push(css(st.fill))
        if (st.hatch) fills.push(hatch(st.hatch))
        for (const s of list) {
          if (!s.spans.some(([k]) => k > 2)) continue
          const p = new Path2D()
          trace(p, r, s, (k) => k > 2)
          for (const f of fills) {
            g.fillStyle = f
            g.fill(p, 'evenodd')
          }
        }
      }
      if (st.line) {
        const far = st.line.far && res > st.line.far.res ? st.line.far : undefined
        const width = how === 'thin' ? 0.7 : st.line.ground ? st.line.width / res : (far?.width ?? st.line.width)
        const halo = how === 'thin' ? 0 : (far?.halo ?? st.line.halo ?? 0)
        // Jedna ścieżka z dziesiątkami tysięcy obiektów rysuje się dużo wolniej niż wiele mniejszych.
        const paths: Path2D[] = []
        list.forEach((s, i) => {
          if (i % 200 === 0) paths.push(new Path2D())
          trace(paths[paths.length - 1], r, s, isLine)
        })
        g.lineJoin = width < 1.5 ? 'bevel' : 'round'
        if (width && halo) {
          g.setLineDash([])
          g.strokeStyle = css(st.line.haloColor ?? [1, 1, 1, 1])
          g.lineWidth = width + 2 * halo
          for (const p of paths) g.stroke(p)
        }
        if (width) {
          g.setLineDash(how === 'full' ? (st.line.dash ?? []) : [])
          g.strokeStyle = css(st.line.color)
          g.lineWidth = width
          for (const p of paths) g.stroke(p)
          g.setLineDash([])
        }
        if (st.line.ticks && how === 'full') {
          const q = new Path2D()
          for (const s of list) ticks(q, r, s, st.line.ticks)
          g.lineWidth = st.line.ticks.width
          g.stroke(q)
        }
      }
      if (st.point && how === 'full') {
        const [ox, oy] = r.l.origin
        for (const s of list) for (const [k, c] of s.spans) if (k === 1) sign(sx(ox + c[0]), sy(oy + c[1]), st.point, s.f.r ?? 0)
      }
    }
    g.globalAlpha = 1
  }

  function anchor(s: Shape): [number, number] {
    const [k, c] = s.spans[0]
    if (k === 1) return [c[0], c[1]]
    const n = k > 2 && c.length > 4 ? c.length - 2 : c.length
    let [x, y] = [0, 0]
    for (let i = 0; i < n; i += 2) {
      x += c[i]
      y += c[i + 1]
    }
    return [(2 * x) / n, (2 * y) / n]
  }
  /** Najdłuższy odcinek linii: tam opis biegnie wzdłuż niej. */
  function along(r: Ready, c: Float64Array): [number, number, number, number] {
    let best: [number, number, number, number] = [0, 0, 0, -1]
    for (let i = 2; i < c.length; i += 2) {
      const [ax, ay, bx, by] = [sx(r.l.origin[0] + c[i - 2]), sy(r.l.origin[1] + c[i - 1]), sx(r.l.origin[0] + c[i]), sy(r.l.origin[1] + c[i + 1])]
      const d = Math.hypot(bx - ax, by - ay)
      if (d <= best[3]) continue
      let a = Math.atan2(by - ay, bx - ax)
      if (Math.abs(a) > Math.PI / 2) a += Math.PI
      best = [(ax + bx) / 2, (ay + by) / 2, a, d]
    }
    return best
  }
  function labels() {
    const taken: number[][] = []
    const fits = (b: number[]) => b[2] > 0 && b[0] < w && b[3] > 0 && b[1] < h && !taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1])
    interface Job { x: number; y: number; a: number; text: string; st: ClassStyle; must: boolean; rank: number; align?: CanvasTextAlign; base?: CanvasTextBaseline; alpha: number; from?: [number, number] }
    const jobs: Job[] = []
    for (const [rank, r] of [...layers].reverse().entries()) {
      if (!r.l.on) continue
      const [ox, oy] = r.l.origin
      const ok = (st: ClassStyle) => st.label && res <= st.label.maxRes && res <= st.maxRes && res >= (st.minRes ?? 0)
      for (const t of r.l.texts) {
        const st = r.l.styles[t.style]
        if (!ok(st)) continue
        const j = t.j >= 1 && t.j <= 9 ? t.j - 1 : 4
        jobs.push({ x: sx(ox + t.x), y: sy(oy + t.y), a: -t.a, text: t.s, st, must: false, rank, alpha: r.l.opacity, align: (['left', 'center', 'right'] as const)[j % 3], base: (['bottom', 'middle', 'top'] as const)[Math.floor(j / 3)] })
      }
      for (const s of r.shapes) {
        const st = r.l.styles[s.f.s]
        const chart = s.f.v && r.l.charts[s.f.c]
        if ((!s.f.l && !chart) || !inside(r, s)) continue
        const [ax, ay] = anchor(s)
        const [x, y] = [sx(ox + ax), sy(oy + ay)]
        let under = 0
        if (chart && shown(st) === 'full' && (!chart.maxScale || res <= (chart.maxScale * 0.0254) / 96)) {
          g.globalAlpha = r.l.opacity
          drawChart(g, x, y, chart, s.f.v!)
          g.globalAlpha = 1
          under = Math.round(chart.kind === 'pie' ? chartSize(chart, s.f.v!) / 2 : 0) + 9
        }
        if (!s.f.l || !ok(st)) continue
        const line = st.label!.along && !s.f.m && s.spans[0][0] === 2 ? along(r, s.spans[0][1]) : null
        if (line) jobs.push({ x: line[0], y: line[1], a: line[2], text: s.f.l, st, must: false, rank, alpha: r.l.opacity })
        else if (s.f.m) jobs.push({ x: x + s.f.m[0] / res, y: y - s.f.m[1] / res, a: 0, text: s.f.l, st, must: true, rank, alpha: r.l.opacity, from: st.label!.leader ? [x, y] : undefined })
        else jobs.push({ x, y: y + (under || (s.spans[0][0] === 1 ? -10 : 0)), a: 0, text: s.f.l, st, must: false, rank, alpha: r.l.opacity })
      }
    }
    // Opisy ustawione ręcznie są zawsze widoczne, a pozostałe je omijają.
    // Dalej pierwszeństwo ma wyższa warstwa, a w niej obiekt rysowany wyżej.
    jobs.sort((a, b) => Number(b.must) - Number(a.must) || a.rank - b.rank || b.st.order - a.st.order)
    g.lineJoin = 'round'
    let drawn = 0
    for (const j of jobs) {
      if (drawn > 3000) break
      const s = j.st.label!
      g.font = s.font
      const size = parseFloat(/(\d+(\.\d+)?)px/.exec(s.font)?.[1] ?? '12')
      const rows = j.text.split('\n')
      const tw = Math.max(...rows.map((t) => g.measureText(t).width))
      const th = size * 1.2 * rows.length
      const [c, n] = [Math.abs(Math.cos(j.a)), Math.abs(Math.sin(j.a))]
      const [bw, bh] = [(tw * c + th * n) / 2 + 1, (tw * n + th * c) / 2 + 1]
      const box = [j.x - bw, j.y - bh, j.x + bw, j.y + bh]
      if (!j.must && !fits(box)) continue
      taken.push(box)
      drawn++
      g.save()
      g.globalAlpha = j.alpha
      if (j.from) {
        g.strokeStyle = css(s.color)
        g.lineWidth = 1
        g.beginPath()
        g.moveTo(...j.from)
        g.lineTo(j.x, j.y)
        g.stroke()
      }
      g.translate(j.x, j.y)
      g.rotate(j.a)
      g.textAlign = j.align ?? 'center'
      g.textBaseline = j.base ?? 'middle'
      rows.forEach((t, i) => {
        const y = (i - (rows.length - 1) / 2) * size * 1.2
        if (s.halo !== null) {
          g.strokeStyle = s.halo?.color ?? '#ffffff'
          g.lineWidth = s.halo?.width ?? 3
          g.strokeText(t, 0, y)
        }
        g.fillStyle = css(s.color)
        g.fillText(t, 0, y)
      })
      g.restore()
    }
  }

  // Tło z internetu: jeden obraz na widok, poprzedni zostaje, dopóki nie przyjdzie nowy.
  let live: { i: HTMLImageElement; e: number[] } | null = null
  let asked = ''
  function askLive() {
    if (!map.live || !back) return
    const e = [cx - (w / 2) * res, cy - (h / 2) * res, cx + (w / 2) * res, cy + (h / 2) * res]
    const url = `${map.live.url}&BBOX=${e.map((v) => v.toFixed(3)).join(',')}&WIDTH=${Math.round(w)}&HEIGHT=${Math.round(h)}`
    if (url === asked) return
    asked = url
    const i = new Image()
    i.onload = () => {
      if (asked !== url) return
      live = { i, e }
      later(0)
    }
    i.src = url
  }
  function picture(i: CanvasImageSource, e: number[]) {
    g.drawImage(i, sx(e[0]), sy(e[3]), (e[2] - e[0]) / res, (e[3] - e[1]) / res)
  }

  function paint() {
    const t = performance.now()
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, w, h)
    if (back && live) picture(live.i, live.e)
    if (back && map.back) {
      const i = image(map.back.url)
      if (i) picture(i, map.back.extent)
    }
    for (const r of layers) if (r.l.on) layer(r)
    labels()
    if (lit) {
      const { r, s } = lit
      const p = new Path2D()
      trace(p, r, s, isLine)
      g.lineWidth = 4
      g.strokeStyle = '#22d3ee'
      g.stroke(p)
      for (const [k, c] of s.spans)
        if (k === 1) {
          g.beginPath()
          g.arc(sx(r.l.origin[0] + c[0]), sy(r.l.origin[1] + c[1]), 10, 0, 7)
          g.stroke()
        }
    }
    cost = performance.now() - t
    last.width = canvas.width
    last.height = canvas.height
    last.getContext('2d')!.drawImage(canvas, 0, 0)
    was = [cx, cy, res]
    scale()
    askLive()
    canvas.dataset.ready = '1'
  }
  function preview() {
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, w, h)
    const k = was[2] / res
    g.drawImage(last, w / 2 + (was[0] - cx) / res - (w / 2) * k, h / 2 - (was[1] - cy) / res - (h / 2) * k, w * k, h * k)
    scale()
  }
  let timer = 0
  let frame = 0
  function later(ms: number) {
    clearTimeout(timer)
    timer = window.setTimeout(() => requestAnimationFrame(paint), ms)
  }
  function moved() {
    delete canvas.dataset.ready
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(cost < 25 ? paint : preview)
    if (cost >= 25) later(160)
  }

  // --- Widok ---

  const total = map.extent
  function home() {
    ;[cx, cy] = [(total[0] + total[2]) / 2, (total[1] + total[3]) / 2]
    // Otwarty panel warstw zasłania prawą stronę: mapa mieści się obok niego.
    const taken = $('panel').hidden ? 0 : 340
    res = Math.max((total[2] - total[0]) / ((w - taken) * 0.95), (total[3] - total[1]) / (h * 0.95), 0.02)
    cx += (taken / 2) * res
    moved()
  }
  const MAX = Math.max(total[2] - total[0], total[3] - total[1], 100) / 100
  function zoom(k: number, x = w / 2, y = h / 2) {
    const next = Math.min(MAX, Math.max(0.002, res * k))
    cx += (x - w / 2) * (res - next)
    cy -= (y - h / 2) * (res - next)
    res = next
    moved()
  }
  function scale() {
    const room = 120 * res
    const p = 10 ** Math.floor(Math.log10(room))
    const v = [5, 2, 1].map((k) => k * p).find((k) => k <= room) ?? p
    const bar = $('skala')
    bar.style.width = `${v / res}px`
    bar.textContent = v >= 1000 ? `${(v / 1000).toLocaleString(map.locale)} km` : `${v.toLocaleString(map.locale)} m`
  }
  const fingers = new Map<number, [number, number]>()
  let travelled = 0
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId)
    if (!fingers.size) travelled = 0
    fingers.set(e.pointerId, [e.offsetX, e.offsetY])
  })
  canvas.addEventListener('pointermove', (e) => {
    const p = fingers.get(e.pointerId)
    $('xy').textContent = `X ${(cy - (e.offsetY - h / 2) * res).toFixed(2)}  Y ${(cx + (e.offsetX - w / 2) * res).toFixed(2)}`
    if (!p) return
    const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1]
    const [dx, dy] = [e.offsetX - p[0], e.offsetY - p[1]]
    travelled += Math.hypot(dx, dy)
    if (travelled < 4 && !other) return
    if (other) {
      const [a, b] = [Math.hypot(p[0] - other[0], p[1] - other[1]), Math.hypot(e.offsetX - other[0], e.offsetY - other[1])]
      cx -= (dx / 2) * res
      cy += (dy / 2) * res
      if (a > 5 && b > 5) zoom(a / b, (e.offsetX + other[0]) / 2, (e.offsetY + other[1]) / 2)
      travelled = 99
    } else {
      cx -= dx * res
      cy += dy * res
      moved()
    }
    fingers.set(e.pointerId, [e.offsetX, e.offsetY])
  })
  const up = (e: PointerEvent) => {
    if (!fingers.delete(e.pointerId) || fingers.size) return
    if (travelled < 4 && e.type === 'pointerup') pick(e.offsetX, e.offsetY, e.pointerType === 'mouse' ? 5 : 12)
  }
  canvas.addEventListener('pointerup', up)
  canvas.addEventListener('pointercancel', up)
  canvas.addEventListener('wheel', (e) => (e.preventDefault(), zoom(Math.exp(Math.sign(e.deltaY) * Math.min(0.35, Math.abs(e.deltaY) / 300)), e.offsetX, e.offsetY)), { passive: false })
  canvas.addEventListener('keydown', (e) => {
    const step = 60 * res
    const go: Record<string, () => void> = { '+': () => zoom(0.7), '=': () => zoom(0.7), '-': () => zoom(1.4), ArrowLeft: () => (cx -= step), ArrowRight: () => (cx += step), ArrowUp: () => (cy += step), ArrowDown: () => (cy -= step) }
    if (!go[e.key]) return
    e.preventDefault()
    go[e.key]()
    moved()
  })
  $('plus').onclick = () => zoom(0.6)
  $('minus').onclick = () => zoom(1 / 0.6)
  $('calosc').onclick = home

  // --- Informacje o obiekcie ---

  function hit(r: Ready, s: Shape, x: number, y: number, tol: number): boolean {
    const [px, py] = [x - r.l.origin[0], y - r.l.origin[1]]
    if (px < s.box[0] - tol || px > s.box[2] + tol || py < s.box[1] - tol || py > s.box[3] + tol) return false
    let inner = false
    for (const [k, c] of s.spans) {
      if (k === 1) {
        const p = r.l.styles[s.f.s].point
        if (Math.hypot(c[0] - px, c[1] - py) <= Math.max(tol, p ? (p.ground ? p.radius : p.radius * res) : 0)) return true
        continue
      }
      for (let i = 2; i < c.length; i += 2) {
        const [ax, ay, bx, by] = [c[i - 2], c[i - 1], c[i], c[i + 1]]
        const d = (bx - ax) ** 2 + (by - ay) ** 2
        const t = d ? Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / d)) : 0
        if (Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay)) <= tol) return true
        if (k > 2 && ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) inner = !inner
      }
    }
    return inner
  }
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') => {
    const e = document.createElement(tag)
    if (text) e.textContent = text
    if (cls) e.className = cls
    return e
  }
  function pick(px: number, py: number, tol: number) {
    const [x, y] = [cx + (px - w / 2) * res, cy - (py - h / 2) * res]
    found = []
    for (const r of [...layers].reverse())
      if (r.l.on) for (let i = r.shapes.length - 1; i >= 0; i--) if (shown(r.l.styles[r.shapes[i].f.s]) && hit(r, r.shapes[i], x, y, tol * res)) found.push({ r, s: r.shapes[i] })
    // Punkty i linie przed powierzchniami, pod którymi mogłyby zniknąć.
    found.sort((a, b) => Number(a.s.spans[0][0] > 2) - Number(b.s.spans[0][0] > 2))
    info()
    later(0)
  }
  function info() {
    const box = $('info')
    const body = $('opis')
    body.replaceChildren()
    box.hidden = !found.length
    const more = found.length - 20
    found = found.slice(0, 20)
    lit = found[0]
    found.forEach(({ r, s }, i) => {
      const d = make('details')
      d.open = i === 0
      const head = make('summary', s.f.n || s.f.l || r.l.classes[s.f.c] || r.l.name)
      head.append(make('small', r.l.name))
      head.addEventListener('click', () => {
        lit = { r, s }
        later(0)
      })
      d.append(head)
      const t = make('table')
      r.l.fields[s.f.c].forEach((name, k) => {
        const v = s.f.a?.[k] ?? ''
        if (!v) return
        const row = make('tr')
        row.append(make('th', name))
        const cell = make('td')
        const photo = Object.hasOwn(map.photos, v) ? map.photos[v] : ''
        if (photo) {
          const im = make('img')
          im.src = photo
          im.alt = v
          im.onclick = () => im.classList.toggle('big')
          cell.append(im)
        } else if (/^https?:\/\/\S+$/.test(v)) {
          const a = make('a', v)
          a.href = v
          a.target = '_blank'
          a.rel = 'noopener noreferrer'
          cell.append(a)
        } else cell.textContent = v
        row.append(cell)
        t.append(row)
      })
      d.append(t.rows.length ? t : make('p', map.t.nothing))
      body.append(d)
    })
    if (more > 0) body.append(make('p', map.t.more.replace('{0}', String(more))))
  }
  $('zamknij').onclick = () => {
    found = []
    info()
    later(0)
  }

  // --- Warstwy i legenda ---

  const list = $('warstwy')
  function row(name: string, on: boolean, change: (on: boolean) => void, legend: WebLayer['legend'] = []) {
    const li = make('li')
    const label = make('label')
    const box = make('input')
    box.type = 'checkbox'
    box.checked = on
    box.onchange = () => (change(box.checked), later(0))
    label.append(box, name)
    li.append(label)
    const ul = make('ul')
    for (const e of legend) {
      const item = make('li', '', e.head ? 'head' : '')
      if (e.svg) {
        // Obraz zamiast znaczników: nic z danych nie staje się częścią strony.
        const i = make('img')
        i.src = e.svg
        i.alt = ''
        item.append(i)
      }
      item.append(e.label)
      ul.append(item)
    }
    if (legend.length) li.append(ul)
    list.append(li)
  }
  for (const r of [...layers].reverse()) row(r.l.name, r.l.on, (on) => (r.l.on = on), r.l.legend)
  if (map.back || map.live) row(map.live?.label ?? map.t.back, true, (on) => (back = on))
  const panel = $('panel')
  const toggle = $('lista')
  const show = (on: boolean) => {
    panel.hidden = !on
    toggle.setAttribute('aria-expanded', String(on))
  }
  toggle.onclick = () => show(!!panel.hidden)
  show(innerWidth > 700)
  $('zrodlo').textContent = [map.live?.credit ?? map.back?.credit, `${map.crs} · ${map.date}`, map.t.made].filter(Boolean).join(' · ')

  new ResizeObserver(() => {
    const first = w === 1
    ;[w, h, dpr] = [canvas.clientWidth, canvas.clientHeight, Math.min(3, devicePixelRatio || 1)]
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    if (first) home()
    paint()
  }).observe(canvas)
}

load().then(start, (e: Error) => {
  const p = $('blad')
  p.hidden = false
  p.append(` (${e.message})`)
})
