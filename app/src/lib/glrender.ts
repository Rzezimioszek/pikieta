// Renderer WebGL2 dla warstw GML: geometria trafia na kartę graficzną raz, przy zmianie widoku
// zmienia się tylko macierz przekształcenia. Linie (grube, przerywane, z obwódką) i symbole punktów
// są rysowane instancjami; wypełnienia jako trójkąty z triangulacji earcut.
import { gpuPower } from './gpu.svelte'
import { T } from './i18n'
import earcut from 'earcut'
import type { FrameState } from 'ol/Map'
import { parts, type Decoded } from './gmlbuf'
import type { ClassStyle, Rgba } from './gmlstyle'

const LINE_VS = `#version 300 es
in vec2 a_p0;
in vec2 a_p1;
in float a_dist;
uniform mat3 u_m;
uniform vec2 u_size;
uniform float u_width;
uniform float u_reach;
uniform float u_ppm;
out float v_dist;
out float v_across;
void main() {
  vec2 p0 = (u_m * vec3(a_p0, 1.0)).xy;
  vec2 p1 = (u_m * vec3(a_p1, 1.0)).xy;
  vec2 d = p1 - p0;
  float len = length(d);
  vec2 dir = len > 1e-6 ? d / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float t = float(gl_VertexID & 1);
  float side = gl_VertexID < 2 ? -1.0 : 1.0;
  float hw = u_width * 0.5 + 1.0;
  // Kreski poprzeczne wystają poza grubość linii.
  float hs = max(hw, u_reach + 1.0);
  // Przedłużenie o pół grubości daje kwadratowe zakończenia i domknięte załamania.
  float ext = min(hw, len * 0.5 + hw);
  vec2 pos = mix(p0, p1, t) + dir * (t * 2.0 - 1.0) * ext + nrm * side * hs;
  v_dist = a_dist * u_ppm + t * len + (t * 2.0 - 1.0) * ext;
  v_across = side * hs;
  gl_Position = vec4(pos.x / u_size.x * 2.0 - 1.0, 1.0 - pos.y / u_size.y * 2.0, 0.0, 1.0);
}`

const LINE_FS = `#version 300 es
precision highp float;
uniform vec4 u_color;
uniform vec4 u_dash;
uniform float u_width;
// Kreski poprzeczne: odstęp (0: brak), długość, grubość, strona; u_alt: co druga krótsza.
uniform vec4 u_ticks;
uniform float u_alt;
in float v_dist;
in float v_across;
out vec4 o;
void main() {
  float line = clamp(u_width * 0.5 + 0.5 - abs(v_across), 0.0, 1.0);
  if (u_dash.x > 0.0) {
    float t = mod(v_dist, u_dash.x + u_dash.y + u_dash.z + u_dash.w);
    bool on = t < u_dash.x || (t >= u_dash.x + u_dash.y && t < u_dash.x + u_dash.y + u_dash.z);
    if (!on) line = 0.0;
  }
  if (u_ticks.x > 0.0) {
    float k = floor(v_dist / u_ticks.x);
    float off = abs(v_dist - (k + 0.5) * u_ticks.x);
    float len = u_ticks.y * (u_alt > 0.5 && mod(k, 2.0) > 0.5 ? 0.5 : 1.0);
    float side = u_ticks.w == 0.0 ? abs(v_across) : v_across * u_ticks.w;
    float tick = clamp(u_ticks.z * 0.5 + 0.5 - off, 0.0, 1.0) * clamp(len + 0.5 - side, 0.0, 1.0) * step(-0.5, side);
    line = max(line, tick);
  }
  float a = line * u_color.a;
  if (a <= 0.0) discard;
  o = vec4(u_color.rgb * a, a);
}`

const POINT_VS = `#version 300 es
in vec2 a_c;
// Obrót znaku w prawo od północy; powyżej 900: znak stoi pionowo na ekranie.
in float a_turn;
uniform mat3 u_m;
uniform vec2 u_size;
uniform float u_extent;
uniform float u_north;
out vec2 v_off;
void main() {
  vec2 c = (u_m * vec3(a_c, 1.0)).xy;
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vec2 off = corner * u_extent;
  float a = a_turn > 900.0 ? 0.0 : a_turn + u_north;
  v_off = vec2(cos(a) * off.x + sin(a) * off.y, cos(a) * off.y - sin(a) * off.x);
  vec2 pos = c + off;
  gl_Position = vec4(pos.x / u_size.x * 2.0 - 1.0, 1.0 - pos.y / u_size.y * 2.0, 0.0, 1.0);
}`

const POINT_FS = `#version 300 es
precision highp float;
uniform float u_radius;
uniform float u_stroke;
uniform float u_dot;
uniform int u_shape;
uniform vec4 u_strokeColor;
uniform vec4 u_fill;
uniform vec4 u_dotColor;
uniform sampler2D u_tex;
// Znak z obrazka: krycie warstwy; 0: kształt.
uniform float u_image;
in vec2 v_off;
out vec4 o;
vec4 over(vec4 top, vec4 base) { return top + base * (1.0 - top.a); }
// Odległość od środka mierzona tak, że brzeg kształtu leży w odległości promienia.
float reach(vec2 p) {
  vec2 a = abs(p);
  if (u_shape == 1) return max(a.x, a.y) * 1.13;
  if (u_shape == 2) return (a.x + a.y) * 0.8;
  if (u_shape == 3) return max(a.x * 0.866 - p.y * 0.5, p.y) * 1.6;
  return length(p);
}
void main() {
  vec4 c = vec4(0.0);
  if (u_image > 0.0) {
    vec2 uv = v_off / (2.0 * u_radius) + 0.5;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) discard;
    o = texture(u_tex, uv) * u_image;
    if (o.a <= 0.0) discard;
    return;
  }
  if (u_shape >= 4) {
    // Krzyżyk prosty i ukośny: same kreski.
    vec2 p = u_shape == 4 ? v_off : vec2(v_off.x + v_off.y, v_off.y - v_off.x) * 0.7071;
    vec2 a = abs(p);
    float w = max(u_stroke, 1.0) * 0.5;
    float on = clamp(w + 0.5 - min(a.x, a.y), 0.0, 1.0) * clamp(u_radius + 0.5 - max(a.x, a.y), 0.0, 1.0);
    c = vec4(u_strokeColor.rgb * u_strokeColor.a, u_strokeColor.a) * on;
    if (c.a <= 0.0) discard;
    o = c;
    return;
  }
  float d = reach(v_off);
  float inside = clamp(u_radius - u_stroke * 0.5 - d + 0.5, 0.0, 1.0);
  c = over(vec4(u_fill.rgb * u_fill.a, u_fill.a) * inside, c);
  float ring = clamp(u_stroke * 0.5 + 0.5 - abs(d - u_radius), 0.0, 1.0);
  c = over(vec4(u_strokeColor.rgb * u_strokeColor.a, u_strokeColor.a) * ring, c);
  if (u_dot > 0.0) {
    float dot_ = clamp(u_dot - d + 0.5, 0.0, 1.0);
    c = over(vec4(u_dotColor.rgb * u_dotColor.a, u_dotColor.a) * dot_, c);
  }
  if (c.a <= 0.0) discard;
  o = c;
}`

const FILL_VS = `#version 300 es
in vec2 a_p;
uniform mat3 u_m;
uniform vec2 u_size;
void main() {
  vec2 pos = (u_m * vec3(a_p, 1.0)).xy;
  gl_Position = vec4(pos.x / u_size.x * 2.0 - 1.0, 1.0 - pos.y / u_size.y * 2.0, 0.0, 1.0);
}`

const FILL_FS = `#version 300 es
precision highp float;
uniform vec4 u_color;
uniform vec4 u_hatchColor;
// Szraf: rodzaj (0 brak, 1 kreski, 2 krata, 3 kropki), odstęp i grubość; u_n: kierunek w poprzek kresek.
uniform int u_kind;
uniform vec2 u_hatch;
uniform vec2 u_n;
// Przesunięcie wzoru, żeby szraf szedł za mapą.
uniform vec2 u_phase;
uniform float u_height;
out vec4 o;
float bars(float at) { return abs(mod(at, u_hatch.x) - u_hatch.x * 0.5); }
void main() {
  vec4 c = vec4(u_color.rgb * u_color.a, u_color.a);
  if (u_kind > 0) {
    vec2 p = vec2(gl_FragCoord.x, u_height - gl_FragCoord.y);
    float a = bars(dot(p, u_n) - u_phase.x);
    float b = u_kind > 1 ? bars(dot(p, vec2(-u_n.y, u_n.x)) - u_phase.y) : 1e6;
    float d = u_kind == 3 ? length(vec2(a, b)) : min(a, b);
    float on = clamp(u_hatch.y * 0.5 + 0.5 - d, 0.0, 1.0) * u_hatchColor.a;
    c = vec4(u_hatchColor.rgb * on, on) + c * (1.0 - on);
  }
  if (c.a <= 0.0) discard;
  o = c;
}`

/** Obiekty jednej klasy i wariantu: zakresy w buforach i styl. */
interface Group {
  cls: string
  style: ClassStyle
  line: [number, number]
  fill: [number, number]
  point: [number, number]
}

interface GpuLayer {
  origin: [number, number]
  groups: Group[]
  lineBuf: WebGLBuffer
  fillBuf: WebGLBuffer
  fillIdx: WebGLBuffer
  pointBuf: WebGLBuffer
  lineVao: WebGLVertexArrayObject
  fillVao: WebGLVertexArrayObject
  pointVao: WebGLVertexArrayObject
  visible: boolean
  hidden: Set<string>
  /** Krycie całej warstwy (płynne włączanie i wyłączanie). */
  alpha: number
}

/** Kolor z kryciem warstwy `a` (kolory są bez mnożenia przez alfa, robi to cieniowanie). */
const faded = (c: ArrayLike<number>, a: number): ArrayLike<number> => (a === 1 ? c : [c[0], c[1], c[2], c[3] * a])

/** Obiekty jednej klasy o wspólnym stylu. */
export interface GpuGroup {
  cls: string
  style: ClassStyle
  list: number[]
  /** Obrót znaku każdego obiektu z `list` [rad, w prawo od północy]; brak: bez obrotu. */
  turns?: number[]
}
/** Znacznik „bez obrotu” w buforze punktów. */
const UPRIGHT = 1000

const WHITE: Rgba = [1, 1, 1, 1]
const NONE: Rgba = [0, 0, 0, 0]
const LINE_STRIDE = 5
const POINT_STRIDE = 3

function compile(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const prog = gl.createProgram()!
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const sh = gl.createShader(type)!
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? 'shader')
    gl.attachShader(prog, sh)
  }
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'program')
  const uniforms = new Map<string, WebGLUniformLocation | null>()
  return {
    prog,
    attr: (n: string) => gl.getAttribLocation(prog, n),
    u: (n: string) => {
      if (!uniforms.has(n)) uniforms.set(n, gl.getUniformLocation(prog, n))
      return uniforms.get(n)!
    },
  }
}

export class GmlGpu {
  readonly canvas = document.createElement('canvas')
  private gl: WebGL2RenderingContext
  private line: ReturnType<typeof compile>
  private point: ReturnType<typeof compile>
  private fill: ReturnType<typeof compile>
  private layers = new Map<string, GpuLayer>()
  /** Znaki z obrazków; `null`: jeszcze się wczytuje albo nie da się go narysować. */
  private arts = new Map<string, WebGLTexture | null>()
  /** Znaki w trakcie wczytywania: wydruk na nie czeka. */
  readonly loading = new Set<Promise<void>>()
  /** Znak gotowy: trzeba narysować warstwę jeszcze raz. */
  onart: (() => void) | null = null
  /** Informacja o karcie graficznej (do diagnostyki). */
  readonly renderer: string

  constructor() {
    this.canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none'
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false, alpha: true, powerPreference: gpuPower() })
    if (!gl) throw new Error(T('Brak WebGL2: karta graficzna lub przeglądarka nie obsługuje przyspieszenia.'))
    this.gl = gl
    this.line = compile(gl, LINE_VS, LINE_FS)
    this.point = compile(gl, POINT_VS, POINT_FS)
    this.fill = compile(gl, FILL_VS, FILL_FS)
    const dbg = gl.getExtension('WEBGL_debug_renderer_info')
    this.renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : 'WebGL2'
  }

  /** Tekstura znaku; pierwsze użycie zaczyna wczytywanie. */
  private art(a: { art: string; fill: string | null; line: string | null }): WebGLTexture | null {
    const key = `${a.fill}|${a.line}|${a.art}`
    const known = this.arts.get(key)
    if (known !== undefined) return known
    this.arts.set(key, null)
    const job: Promise<void> = import('./symbolart')
      .then((m) => m.artCanvas(a.art, a.fill, a.line))
      .then((canvas) => {
        if (!canvas) return
        const gl = this.gl
        const tex = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, tex)
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
        gl.generateMipmap(gl.TEXTURE_2D)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        this.arts.set(key, tex)
        this.onart?.()
      })
      // Zepsuty obrazek: zostaje kształt.
      .catch(() => {})
      .finally(() => this.loading.delete(job))
    this.loading.add(job)
    return null
  }

  /** Buduje bufory warstwy: grupy (klasa, wariant) w kolejności rysowania. */
  set(id: string, d: Decoded, defs: GpuGroup[], visible: boolean, hidden: string[]) {
    this.remove(id)
    const gl = this.gl
    // Środek zasięgu jako początek układu: współrzędne względne mieszczą się w float32 z milimetrami.
    let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity]
    for (let k = 0; k < d.coords.length; k += 2) {
      const [x, y] = [d.coords[k], d.coords[k + 1]]
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    const origin: [number, number] = d.coords.length ? [(minX + maxX) / 2, (minY + maxY) / 2] : [0, 0]

    for (const g of defs) if (g.style.point?.image) this.art(g.style.point.image)
    const groupDefs = [...defs].sort((a, b) => a.style.order - b.style.order)

    // Wstępne policzenie rozmiarów buforów.
    let nSeg = 0
    let nPts = 0
    let nFillV = 0
    for (const g of groupDefs) {
      for (const i of g.list) {
        for (const p of parts(d, i)) {
          if (p.t === 'point') nPts++
          else if (p.t === 'line') nSeg += Math.max(0, p.n - 1)
          else
            for (const [, n] of p.rings) {
              nSeg += Math.max(0, n - 1)
              if (g.style.fill || g.style.hatch) nFillV += n
            }
        }
      }
    }
    const lines = new Float32Array(nSeg * LINE_STRIDE)
    const points = new Float32Array(nPts * POINT_STRIDE)
    const fillV = new Float32Array(nFillV * 2)
    const fillI: number[] = []
    const [ox, oy] = origin
    const c = d.coords
    let [li, pi, fv] = [0, 0, 0]

    const groups: Group[] = []
    for (const g of groupDefs) {
      const start = { line: li / LINE_STRIDE, point: pi / POINT_STRIDE, fill: fillI.length }
      const pushLine = (s: number, n: number) => {
        let dist = 0
        for (let k = s; k < s + n - 1; k++) {
          const [x0, y0, x1, y1] = [c[2 * k] - ox, c[2 * k + 1] - oy, c[2 * k + 2] - ox, c[2 * k + 3] - oy]
          lines.set([x0, y0, x1, y1, dist], li)
          li += LINE_STRIDE
          dist += Math.hypot(x1 - x0, y1 - y0)
        }
      }
      for (const [k, i] of g.list.entries()) {
        for (const p of parts(d, i)) {
          if (p.t === 'point') {
            points[pi++] = c[2 * p.c] - ox
            points[pi++] = c[2 * p.c + 1] - oy
            points[pi++] = g.turns?.[k] ?? UPRIGHT
          } else if (p.t === 'line') {
            pushLine(p.c, p.n)
          } else {
            for (const [s, n] of p.rings) pushLine(s, n)
            if (g.style.fill || g.style.hatch) {
              // Triangulacja wieloboku z otworami; ostatni wierzchołek pierścienia powtarza pierwszy.
              const flat: number[] = []
              const holes: number[] = []
              for (const [r, [s, n]] of p.rings.entries()) {
                if (r > 0) holes.push(flat.length / 2)
                for (let k = s; k < s + n - 1; k++) flat.push(c[2 * k] - ox, c[2 * k + 1] - oy)
              }
              const base = fv / 2
              fillV.set(flat, fv)
              fv += flat.length
              for (const t of earcut(flat, holes)) fillI.push(base + t)
            }
          }
        }
      }
      groups.push({
        cls: g.cls,
        style: g.style,
        line: [start.line, li / LINE_STRIDE - start.line],
        point: [start.point, pi / POINT_STRIDE - start.point],
        fill: [start.fill, fillI.length - start.fill],
      })
    }

    const buf = (target: number, dataArr: ArrayBufferView) => {
      const b = gl.createBuffer()!
      gl.bindBuffer(target, b)
      gl.bufferData(target, dataArr, gl.STATIC_DRAW)
      return b
    }
    const lineBuf = buf(gl.ARRAY_BUFFER, lines)
    const pointBuf = buf(gl.ARRAY_BUFFER, points)
    const fillBuf = buf(gl.ARRAY_BUFFER, fillV.subarray(0, fv))
    const fillIdx = buf(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(fillI))

    const lineVao = gl.createVertexArray()!
    const pointVao = gl.createVertexArray()!
    const fillVao = gl.createVertexArray()!
    gl.bindVertexArray(fillVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, fillBuf)
    gl.enableVertexAttribArray(this.fill.attr('a_p'))
    gl.vertexAttribPointer(this.fill.attr('a_p'), 2, gl.FLOAT, false, 8, 0)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, fillIdx)
    gl.bindVertexArray(null)

    this.layers.set(id, {
      origin,
      groups,
      lineBuf,
      fillBuf,
      fillIdx,
      pointBuf,
      lineVao,
      pointVao,
      fillVao,
      visible,
      hidden: new Set(hidden),
      alpha: this.layers.get(id)?.alpha ?? 1,
    })
  }

  /** Krycie warstwy 0–1 w czasie płynnego włączania i wyłączania. */
  setAlpha(id: string, alpha: number) {
    const l = this.layers.get(id)
    if (l) l.alpha = alpha
  }

  setVisibility(id: string, visible: boolean, hidden: string[]) {
    const l = this.layers.get(id)
    if (!l) return
    l.visible = visible
    l.hidden = new Set(hidden)
  }

  remove(id: string) {
    const l = this.layers.get(id)
    if (!l) return
    const gl = this.gl
    for (const b of [l.lineBuf, l.fillBuf, l.fillIdx, l.pointBuf]) gl.deleteBuffer(b)
    for (const v of [l.lineVao, l.fillVao, l.pointVao]) gl.deleteVertexArray(v)
    this.layers.delete(id)
  }

  /**
   * Rysuje warstwy `ids` (od spodu); wywoływane przez warstwę OpenLayers przy każdej zmianie widoku.
   * `copy` dostaje kopię obrazu z kryciem `opacity`; bez niego wynikiem jest samo płótno WebGL.
   */
  render(frame: FrameState, ids: string[], copy: HTMLCanvasElement | null, opacity: number): HTMLCanvasElement {
    const gl = this.gl
    const pr = frame.pixelRatio
    const [w, h] = [Math.round(frame.size[0] * pr), Math.round(frame.size[1] * pr)]
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
    }
    gl.viewport(0, 0, w, h)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

    const res = frame.viewState.resolution
    // [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f (piksele CSS).
    const t = frame.coordinateToPixelTransform
    for (const id of ids) {
      const l = this.layers.get(id)
      if (!l?.visible || l.alpha <= 0) continue
      const [ox, oy] = l.origin
      const m = new Float32Array([
        t[0] * pr,
        t[1] * pr,
        0,
        t[2] * pr,
        t[3] * pr,
        0,
        (t[0] * ox + t[2] * oy + t[4]) * pr,
        (t[1] * ox + t[3] * oy + t[5]) * pr,
        1,
      ])
      const on = l.groups.filter((g) => !l.hidden.has(g.cls))
      let shown = on.filter((g) => res <= g.style.maxRes && res >= (g.style.minRes ?? 0))
      // Z daleka znaki mapy zasadniczej są za gęste. Gdy nie zostałoby nic, warstwa rysuje się cała: widać, gdzie leży.
      if (!shown.length) shown = on.filter((g) => g.style.maxRes > 0 && !g.style.limited)
      this.drawFills(l, shown, m, [(t[0] * ox + t[2] * oy + t[4]) * pr, (t[1] * ox + t[3] * oy + t[5]) * pr], w, h, pr)
      this.drawLines(l, shown, m, w, h, pr, res, true)
      this.drawLines(l, shown, m, w, h, pr, res, false)
      this.drawPoints(l, shown, m, w, h, pr, res, Math.atan2(t[2], -t[3]))
    }
    gl.bindVertexArray(null)
    if (!copy) return this.canvas
    // Zmiana rozmiaru czyści płótno; przy tym samym rozmiarze trzeba to zrobić ręcznie.
    const ctx = copy.getContext('2d')!
    if (copy.width !== w || copy.height !== h) {
      copy.width = w
      copy.height = h
    } else {
      ctx.globalAlpha = 1
      ctx.clearRect(0, 0, w, h)
    }
    ctx.globalAlpha = opacity
    ctx.drawImage(this.canvas, 0, 0)
    return copy
  }

  /** `at`: początek układu warstwy w pikselach płótna. */
  private drawFills(l: GpuLayer, groups: Group[], m: Float32Array, at: [number, number], w: number, h: number, pr: number) {
    const gl = this.gl
    const p = this.fill
    gl.useProgram(p.prog)
    gl.uniformMatrix3fv(p.u('u_m'), false, m)
    gl.uniform2f(p.u('u_size'), w, h)
    gl.uniform1f(p.u('u_height'), h)
    gl.bindVertexArray(l.fillVao)
    for (const g of groups) {
      const s = g.style.hatch
      if ((!g.style.fill && !s) || g.fill[1] === 0) continue
      gl.uniform4fv(p.u('u_color'), faded(g.style.fill ?? NONE, l.alpha) as Float32List)
      gl.uniform1i(p.u('u_kind'), s ? { lines: 1, cross: 2, dots: 3 }[s.kind] : 0)
      if (s) {
        const a = (s.angle * Math.PI) / 180
        const gap = Math.max(2, s.gap) * pr
        const [nx, ny] = [Math.sin(a), Math.cos(a)]
        // Reszta z dzielenia liczona tu, bo w cieniowaniu duże współrzędne tracą dokładność.
        const phase = (v: number) => ((v % gap) + gap) % gap
        gl.uniform2f(p.u('u_hatch'), gap, s.width * pr)
        gl.uniform2f(p.u('u_n'), nx, ny)
        gl.uniform2f(p.u('u_phase'), phase(at[0] * nx + at[1] * ny), phase(-at[0] * ny + at[1] * nx))
        gl.uniform4fv(p.u('u_hatchColor'), faded(s.color, l.alpha) as Float32List)
      }
      gl.drawElements(gl.TRIANGLES, g.fill[1], gl.UNSIGNED_INT, g.fill[0] * 4)
    }
  }

  private drawLines(
    l: GpuLayer,
    groups: Group[],
    m: Float32Array,
    w: number,
    h: number,
    pr: number,
    res: number,
    halo: boolean,
  ) {
    const gl = this.gl
    const p = this.line
    gl.useProgram(p.prog)
    gl.uniformMatrix3fv(p.u('u_m'), false, m)
    gl.uniform2f(p.u('u_size'), w, h)
    gl.uniform1f(p.u('u_ppm'), pr / res)
    gl.bindVertexArray(l.lineVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, l.lineBuf)
    const [a0, a1, ad] = [p.attr('a_p0'), p.attr('a_p1'), p.attr('a_dist')]
    for (const a of [a0, a1, ad]) {
      gl.enableVertexAttribArray(a)
      gl.vertexAttribDivisor(a, 1)
    }
    for (const g of groups) {
      const s = g.style.line
      if (!s || g.line[1] === 0) continue
      const far = s.far && res > s.far.res ? s.far : undefined
      const width = s.ground ? s.width / res : (far?.width ?? s.width)
      const haloW = far?.halo ?? s.halo ?? 0
      if (halo && haloW <= 0) continue
      const bytes = g.line[0] * LINE_STRIDE * 4
      gl.vertexAttribPointer(a0, 2, gl.FLOAT, false, LINE_STRIDE * 4, bytes)
      gl.vertexAttribPointer(a1, 2, gl.FLOAT, false, LINE_STRIDE * 4, bytes + 8)
      gl.vertexAttribPointer(ad, 1, gl.FLOAT, false, LINE_STRIDE * 4, bytes + 16)
      gl.uniform1f(p.u('u_width'), (halo ? width + 2 * haloW : width) * pr)
      gl.uniform4fv(p.u('u_color'), faded(halo ? (s.haloColor ?? WHITE) : s.color, l.alpha) as Float32List)
      const k = halo ? undefined : s.ticks
      gl.uniform4f(p.u('u_ticks'), k ? Math.max(2, k.every) * pr : 0, (k?.length ?? 0) * pr, (k?.width ?? 0) * pr, k?.side ?? 0)
      gl.uniform1f(p.u('u_alt'), k?.alternate ? 1 : 0)
      gl.uniform1f(p.u('u_reach'), (k?.length ?? 0) * pr)
      const dash = !halo && s.dash ? s.dash : [0, 0]
      gl.uniform4f(p.u('u_dash'), dash[0] * pr, dash[1] * pr, (dash[2] ?? 0) * pr, (dash[3] ?? 0) * pr)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, g.line[1])
    }
  }

  /** `north`: o ile północ jest obrócona w prawo na ekranie [rad]. */
  private drawPoints(l: GpuLayer, groups: Group[], m: Float32Array, w: number, h: number, pr: number, res: number, north: number) {
    const gl = this.gl
    const p = this.point
    gl.useProgram(p.prog)
    gl.uniformMatrix3fv(p.u('u_m'), false, m)
    gl.uniform2f(p.u('u_size'), w, h)
    gl.bindVertexArray(l.pointVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, l.pointBuf)
    const a = p.attr('a_c')
    gl.enableVertexAttribArray(a)
    gl.vertexAttribDivisor(a, 1)
    const b = p.attr('a_turn')
    gl.enableVertexAttribArray(b)
    gl.vertexAttribDivisor(b, 1)
    gl.uniform1f(p.u('u_north'), north)
    gl.uniform1i(p.u('u_tex'), 0)
    gl.activeTexture(gl.TEXTURE0)
    for (const g of groups) {
      const s = g.style.point
      if (!s || g.point[1] === 0) continue
      const step = POINT_STRIDE * 4
      gl.vertexAttribPointer(a, 2, gl.FLOAT, false, step, g.point[0] * step)
      gl.vertexAttribPointer(b, 1, gl.FLOAT, false, step, g.point[0] * step + 8)
      const radius = s.ground ? s.radius / res : s.radius
      const tex = s.image ? this.art(s.image) : null
      if (tex) gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.uniform1f(p.u('u_image'), tex ? l.alpha : 0)
      gl.uniform1f(p.u('u_radius'), radius * pr)
      gl.uniform1f(p.u('u_stroke'), s.strokeWidth * pr)
      gl.uniform1f(p.u('u_dot'), (s.dot ?? 0) * pr)
      gl.uniform1f(p.u('u_extent'), (radius * (tex ? 1.42 : s.shape ? 1.3 : 1) + s.strokeWidth + 1.5) * pr)
      gl.uniform1i(p.u('u_shape'), s.shape ?? 0)
      gl.uniform4fv(p.u('u_strokeColor'), faded(s.stroke, l.alpha) as Float32List)
      gl.uniform4fv(p.u('u_fill'), faded(s.fill ?? [0, 0, 0, 0], l.alpha) as Float32List)
      gl.uniform4fv(p.u('u_dotColor'), faded(s.dotColor ?? [0, 0, 0, 1], l.alpha) as Float32List)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, g.point[1])
    }
  }
}
