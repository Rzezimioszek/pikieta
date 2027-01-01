// Wyrażenia stylu MapLibre/Mapbox („style.json”): `get`, `match`, `interpolate`, `case`… oraz starszy zapis filtrów
// i funkcji (`stops`). Wyrażenie jest raz zamieniane na funkcję, a potem liczone dla każdego obiektu.

export interface Ctx {
  p: Record<string, unknown>
  /** Powiększenie według stylu (kafle 512 px). */
  z: number
  g: 'Point' | 'LineString' | 'Polygon'
  id?: unknown
  /** Nazwy obrazków, które są w zestawie ikon; bez zestawu `undefined`. */
  images?: { has(name: string): boolean }
}
export type Fn = (c: Ctx) => unknown
export type Rgba = [number, number, number, number]

/** Operator, którego program nie liczy. */
export class Unsupported extends Error {}

// --- Barwy ---

const colors = new Map<string, Rgba | null>()
let pen: CanvasRenderingContext2D | null | undefined

function hsl(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => {
    const k = (n + (((h % 360) + 360) % 360) / 30) % 12
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [f(0), f(8), f(4)]
}
function readColor(s: string): Rgba | null {
  const t = s.trim().toLowerCase()
  if (t === 'transparent') return [0, 0, 0, 0]
  let m = /^#([0-9a-f]{3,8})$/.exec(t)
  if (m) {
    const h = m[1].length < 5 ? [...m[1]].map((c) => c + c).join('') : m[1]
    if (h.length !== 6 && h.length !== 8) return null
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16)
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1]
  }
  m = /^(rgb|hsl)a?\(([^)]+)\)$/.exec(t)
  if (m) {
    const v = m[2].split(/[\s,/]+/).filter(Boolean)
    if (v.length < 3) return null
    const num = (i: number, full: number) => (v[i].endsWith('%') ? (parseFloat(v[i]) / 100) * full : parseFloat(v[i]))
    const alpha = v[3] === undefined ? 1 : num(3, 1)
    const rgb = m[1] === 'rgb' ? [num(0, 255), num(1, 255), num(2, 255)] : hsl(parseFloat(v[0]), parseFloat(v[1]) / 100, parseFloat(v[2]) / 100)
    return [...rgb, alpha].every(Number.isFinite) ? ([...rgb, alpha] as Rgba) : null
  }
  // Nazwy barw zna przeglądarka.
  if (/^[a-z]+$/.test(t) && typeof document !== 'undefined') {
    pen ??= document.createElement('canvas').getContext('2d')
    if (!pen) return null
    pen.fillStyle = '#010203'
    pen.fillStyle = t
    const got = String(pen.fillStyle)
    return got === '#010203' ? null : readColor(got)
  }
  return null
}
export function color(v: unknown): Rgba | null {
  if (Array.isArray(v) && v.length === 4 && typeof v[0] === 'number') return v as Rgba
  if (typeof v !== 'string') return null
  let c = colors.get(v)
  if (c === undefined) colors.set(v, (c = readColor(v)))
  return c
}
export const css = (c: Rgba, opacity = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${Math.round(c[3] * opacity * 1000) / 1000})`

// --- Wyrażenia ---

const text = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))
const empty = (v: unknown) => v === null || v === undefined
const kind = (v: unknown) => (empty(v) ? 'null' : Array.isArray(v) ? 'array' : typeof v)

function mix(a: unknown, b: unknown, t: number): unknown {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) return a.map((x, i) => mix(x, b[i], t))
  const [p, q] = [color(a), color(b)]
  return p && q ? css(p.map((x, i) => x + (q[i] - x) * t) as Rgba) : a
}
/** Udział drugiego progu: liniowo albo wykładniczo z podstawą `base`. */
function share(x: number, a: number, b: number, base: number) {
  const d = b - a
  if (d === 0) return 0
  return base === 1 ? (x - a) / d : (base ** (x - a) - 1) / (base ** d - 1)
}
/** Krzywa Béziera (0,0)-(x1,y1)-(x2,y2)-(1,1) w punkcie `x`. */
function bezier([x1, y1, x2, y2]: number[], x: number) {
  const at = (a: number, b: number, t: number) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3
  let [lo, hi] = [0, 1]
  for (let i = 0; i < 20; i++) {
    const t = (lo + hi) / 2
    if (at(x1, x2, t) < x) lo = t
    else hi = t
  }
  return at(y1, y2, (lo + hi) / 2)
}

type Env = Record<string, Fn>
type Make = (a: unknown[], env: Env) => Fn
const many = (a: unknown[], env: Env) => a.map((x) => compile(x, env))
const math =
  (f: (...n: number[]) => number): Make =>
  (a, env) => {
    const v = many(a, env)
    return (c) => f(...v.map((x) => Number(x(c))))
  }
const compare =
  (f: (a: never, b: never) => boolean): Make =>
  (a, env) => {
    const [l, r] = many(a.slice(0, 2), env)
    return (c) => {
      const [x, y] = [l(c), r(c)]
      return typeof x === typeof y && !empty(x) && f(x as never, y as never)
    }
  }
/** Pierwszy argument o danym typie (`["string", a, b]`). */
const typed =
  (type: string): Make =>
  (a, env) => {
    const v = many(a, env)
    return (c) => {
      for (const f of v) {
        const x = f(c)
        if (kind(x) === type) return x
      }
      return undefined
    }
  }
const constant = (v: unknown): Fn => () => v

const OPS: Record<string, Make> = {
  literal: ([v]) => constant(v),
  get: (a, env) => {
    const [k, o] = many(a, env)
    if (o) return (c) => (o(c) as Record<string, unknown> | null)?.[text(k(c))] ?? null
    if (typeof a[0] === 'string') return (c) => c.p[a[0] as string] ?? null
    return (c) => c.p[text(k(c))] ?? null
  },
  has: (a, env) => {
    const [k, o] = many(a, env)
    return (c) => !empty(((o ? o(c) : c.p) as Record<string, unknown> | null)?.[text(k(c))])
  },
  '!': (a, env) => {
    const f = compile(a[0], env)
    return (c) => !f(c)
  },
  '==': (a, env) => {
    const [l, r] = many(a.slice(0, 2), env)
    return (c) => (l(c) ?? null) === (r(c) ?? null)
  },
  '!=': (a, env) => {
    const [l, r] = many(a.slice(0, 2), env)
    return (c) => (l(c) ?? null) !== (r(c) ?? null)
  },
  '<': compare((a, b) => a < b),
  '<=': compare((a, b) => a <= b),
  '>': compare((a, b) => a > b),
  '>=': compare((a, b) => a >= b),
  all: (a, env) => {
    const v = many(a, env)
    return (c) => v.every((f) => f(c))
  },
  any: (a, env) => {
    const v = many(a, env)
    return (c) => v.some((f) => f(c))
  },
  case: (a, env) => {
    const v = many(a, env)
    return (c) => {
      for (let i = 0; i + 1 < v.length; i += 2) if (v[i](c)) return v[i + 1](c)
      return v[v.length - 1](c)
    }
  },
  match: (a, env) => {
    const input = compile(a[0], env)
    const out = new Map<unknown, Fn>()
    for (let i = 1; i + 1 < a.length; i += 2) {
      const f = compile(a[i + 1], env)
      for (const label of Array.isArray(a[i]) ? (a[i] as unknown[]) : [a[i]]) if (!out.has(label)) out.set(label, f)
    }
    const other = compile(a[a.length - 1], env)
    return (c) => (out.get(input(c)) ?? other)(c)
  },
  coalesce: (a, env) => {
    const v = many(a, env)
    return (c) => {
      for (const f of v) {
        const x = f(c)
        if (!empty(x)) return x
      }
      return null
    }
  },
  step: (a, env) => {
    const input = compile(a[0], env)
    const first = compile(a[1], env)
    const stops = pairs(a.slice(2), env)
    return (c) => {
      const x = Number(input(c))
      let f = first
      for (const [at, v] of stops) if (x >= at) f = v
      return f(c)
    }
  },
  interpolate: (a, env) => {
    const [how, ...p] = a[0] as [string, ...number[]]
    if (how === 'cubic-bezier' ? p.length !== 4 : how !== 'linear' && how !== 'exponential') throw new Unsupported(`interpolate ${how}`)
    return ramp(compile(a[1], env), pairs(a.slice(2), env), how === 'exponential' ? (p[0] ?? 1) : 1, how === 'cubic-bezier' ? p : undefined)
  },
  let: (a, env) => {
    const inner = { ...env }
    for (let i = 0; i + 1 < a.length; i += 2) inner[String(a[i])] = compile(a[i + 1], inner)
    return compile(a[a.length - 1], inner)
  },
  var: ([name], env) => {
    const f = env[String(name)]
    if (!f) throw new Unsupported(`var ${name}`)
    return f
  },
  zoom: () => (c) => c.z,
  id: () => (c) => c.id ?? null,
  properties: () => (c) => c.p,
  'geometry-type': () => (c) => c.g,
  // Stan obiektu (najechanie, wybór) ustawia strona, nie styl: tu zawsze pusty.
  'feature-state': () => constant(null),
  concat: (a, env) => {
    const v = many(a, env)
    return (c) => v.map((f) => text(f(c))).join('')
  },
  'to-string': (a, env) => {
    const f = compile(a[0], env)
    return (c) => text(f(c))
  },
  'to-number': (a, env) => {
    const v = many(a, env)
    return (c) => {
      for (const f of v) {
        const x = f(c)
        const n = empty(x) ? 0 : Number(x)
        if (Number.isFinite(n)) return n
      }
      return undefined
    }
  },
  'to-boolean': (a, env) => {
    const f = compile(a[0], env)
    return (c) => !!f(c)
  },
  'to-color': (a, env) => {
    const v = many(a, env)
    return (c) => v.map((f) => f(c)).find((x) => color(x))
  },
  string: typed('string'),
  number: typed('number'),
  boolean: typed('boolean'),
  object: typed('object'),
  array: (a, env) => compile(a[a.length - 1], env),
  typeof: (a, env) => {
    const f = compile(a[0], env)
    return (c) => kind(f(c))
  },
  at: (a, env) => {
    const [i, l] = many(a, env)
    return (c) => (l(c) as unknown[] | null)?.[Number(i(c))] ?? null
  },
  in: (a, env) => {
    const [x, l] = many(a, env)
    return (c) => {
      const inside = l(c)
      return Array.isArray(inside) ? inside.includes(x(c)) : typeof inside === 'string' && inside.includes(text(x(c)))
    }
  },
  'index-of': (a, env) => {
    const [x, l, from] = many(a, env)
    return (c) => (l(c) as string)?.indexOf(x(c) as string, from ? Number(from(c)) : 0) ?? -1
  },
  slice: (a, env) => {
    const [l, from, to] = many(a, env)
    return (c) => (l(c) as string | null)?.slice(Number(from(c)), to ? Number(to(c)) : undefined) ?? null
  },
  length: (a, env) => {
    const f = compile(a[0], env)
    return (c) => (f(c) as string | null)?.length ?? 0
  },
  upcase: (a, env) => {
    const f = compile(a[0], env)
    return (c) => text(f(c)).toUpperCase()
  },
  downcase: (a, env) => {
    const f = compile(a[0], env)
    return (c) => text(f(c)).toLowerCase()
  },
  // Fragmenty o różnym wyglądzie są łączone w jeden opis.
  format: (a, env) => {
    const v = a.filter((x) => Array.isArray(x) || typeof x !== 'object').map((x) => (Array.isArray(x) && x[0] === 'image' ? constant('') : compile(x, env)))
    return (c) => v.map((f) => text(f(c))).join('')
  },
  'number-format': (a, env) => {
    const f = compile(a[0], env)
    const o = (a[1] ?? {}) as Record<string, number>
    return (c) => Number(f(c)).toLocaleString(undefined, { minimumFractionDigits: o['min-fraction-digits'], maximumFractionDigits: o['max-fraction-digits'] })
  },
  image: (a, env) => {
    const f = compile(a[0], env)
    return (c) => {
      const n = text(f(c))
      return n && (!c.images || c.images.has(n)) ? n : null
    }
  },
  rgb: (a, env) => {
    const v = many(a, env)
    return (c) => css([...v.map((f) => Number(f(c))), 1] as Rgba)
  },
  rgba: (a, env) => {
    const v = many(a, env)
    return (c) => css(v.map((f) => Number(f(c))) as Rgba)
  },
  '+': math((...n) => n.reduce((a, b) => a + b, 0)),
  '*': math((...n) => n.reduce((a, b) => a * b, 1)),
  '-': math((a, b) => (b === undefined ? -a : a - b)),
  '/': math((a, b) => a / b),
  '%': math((a, b) => a % b),
  '^': math((a, b) => a ** b),
  min: math(Math.min),
  max: math(Math.max),
  round: math((a) => Math.sign(a) * Math.round(Math.abs(a))),
  floor: math(Math.floor),
  ceil: math(Math.ceil),
  abs: math(Math.abs),
  sqrt: math(Math.sqrt),
  ln: math(Math.log),
  log2: math(Math.log2),
  log10: math(Math.log10),
  pi: () => constant(Math.PI),
  e: () => constant(Math.E),
  ln2: () => constant(Math.LN2),
}
// Barwy przejściowe liczone w RGB zamiast w HCL albo LAB: odcień w środku przedziału różni się nieznacznie.
OPS['interpolate-hcl'] = OPS['interpolate-lab'] = OPS.interpolate

function pairs(a: unknown[], env: Env): [number, Fn][] {
  const out: [number, Fn][] = []
  for (let i = 0; i + 1 < a.length; i += 2) out.push([Number(a[i]), compile(a[i + 1], env)])
  return out
}
function ramp(input: Fn, stops: [number, Fn][], base: number, curve?: number[]): Fn {
  return (c) => {
    const x = Number(input(c))
    if (!stops.length || Number.isNaN(x)) return undefined
    let i = 0
    while (i < stops.length && stops[i][0] <= x) i++
    if (i === 0) return stops[0][1](c)
    if (i === stops.length) return stops[i - 1][1](c)
    const t = share(x, stops[i - 1][0], stops[i][0], base)
    return mix(stops[i - 1][1](c), stops[i][1](c), curve ? bezier(curve, t) : t)
  }
}

/** Wyrażenie albo wartość stała. Nieznany operator: `Unsupported`. */
export function compile(e: unknown, env: Env = {}): Fn {
  if (!Array.isArray(e)) return constant(e)
  const op = e[0]
  const make = typeof op === 'string' && Object.hasOwn(OPS, op) ? OPS[op] : undefined
  if (!make) throw new Unsupported(String(op))
  return make(e.slice(1), env)
}

// --- Starszy zapis ---

/** Czy filtr jest wyrażeniem (jak w bibliotece MapLibre), a nie starszym zapisem `["==", "pole", wartość]`. */
function isExpression(f: unknown): boolean {
  if (typeof f === 'boolean') return true
  if (!Array.isArray(f) || !f.length) return false
  switch (f[0]) {
    case 'has':
      return f.length >= 2 && f[1] !== '$id' && f[1] !== '$type'
    case 'in':
      return f.length >= 3 && (typeof f[1] !== 'string' || Array.isArray(f[2]))
    case '!in':
    case '!has':
    case 'none':
      return false
    case '==':
    case '!=':
    case '>':
    case '>=':
    case '<':
    case '<=':
      return f.length !== 3 || Array.isArray(f[1]) || Array.isArray(f[2])
    case 'any':
    case 'all':
      return f.slice(1).every(isExpression)
    default:
      return true
  }
}
function legacy(f: unknown[]): Fn {
  const [op, key, ...rest] = f as [string, string, ...unknown[]]
  const value: Fn = key === '$type' ? (c) => c.g : key === '$id' ? (c) => c.id ?? null : (c) => c.p[key] ?? null
  const order = (test: (a: never, b: never) => boolean): Fn => (c) => {
    const x = value(c)
    return typeof x === typeof rest[0] && test(x as never, rest[0] as never)
  }
  switch (op) {
    case '==':
      return (c) => value(c) === (rest[0] ?? null)
    case '!=':
      return (c) => value(c) !== (rest[0] ?? null)
    case '<':
      return order((a, b) => a < b)
    case '<=':
      return order((a, b) => a <= b)
    case '>':
      return order((a, b) => a > b)
    case '>=':
      return order((a, b) => a >= b)
    case 'in':
    case '!in': {
      const set = new Set(rest)
      return op === 'in' ? (c) => set.has(value(c)) : (c) => !set.has(value(c))
    }
    case 'has':
      return (c) => !empty(value(c))
    case '!has':
      return (c) => empty(value(c))
    case 'all':
    case 'any':
    case 'none': {
      const v = f.slice(1).map(compileFilter)
      return op === 'all' ? (c) => v.every((x) => x(c)) : op === 'any' ? (c) => v.some((x) => x(c)) : (c) => !v.some((x) => x(c))
    }
  }
  throw new Unsupported(String(op))
}
export function compileFilter(f: unknown): Fn {
  if (f === undefined || f === null) return constant(true)
  return isExpression(f) ? compile(f) : legacy(f as unknown[])
}

interface Stops {
  stops?: [unknown, unknown][]
  base?: number
  property?: string
  type?: 'identity' | 'exponential' | 'interval' | 'categorical'
  default?: unknown
}
/** Starsza funkcja `{ "stops": [...] }`: od powiększenia, od pola albo od obu naraz. */
function stops(o: Stops, tokens: boolean): Fn {
  const field: Fn = (c) => (o.property === undefined ? c.z : (c.p[o.property] ?? null))
  if (o.type === 'identity') return (c) => field(c) ?? o.default
  const list = o.stops ?? []
  const first = list[0]?.[0]
  if (first && typeof first === 'object') {
    // Progi `{ zoom, value }`: osobna funkcja pola dla każdego powiększenia.
    const zooms = [...new Set(list.map(([k]) => (k as { zoom: number }).zoom))]
    const inner = zooms.map((z): [number, Fn] => [z, stops({ ...o, stops: list.filter(([k]) => (k as { zoom: number }).zoom === z).map(([k, v]) => [(k as { value: unknown }).value, v]) }, tokens)])
    return ramp((c) => c.z, inner, o.base ?? 1)
  }
  const outs = list.map(([k, v]) => [k, compileValue(v, tokens, true)] as [unknown, Fn])
  const type = o.type ?? (typeof list[0]?.[1] === 'number' || color(list[0]?.[1]) || Array.isArray(list[0]?.[1]) ? 'exponential' : 'interval')
  if (type === 'categorical') {
    const m = new Map(outs)
    return (c) => m.get(field(c))?.(c) ?? o.default
  }
  const steps = outs as [number, Fn][]
  const run: Fn =
    type === 'exponential'
      ? ramp(field, steps, o.base ?? 1)
      : (c) => {
          const x = Number(field(c))
          let f = steps[0]?.[1]
          for (const [at, v] of steps) if (x >= at) f = v
          return f?.(c)
        }
  return (c) => (o.property !== undefined && typeof field(c) !== 'number' ? o.default : run(c))
}

/**
 * Wartość właściwości: stała, wyrażenie albo starsza funkcja. `tokens`: w tekście działa zapis `{pole}`;
 * `plain`: tablica jest wartością (krój pisma, kreski, przesunięcie).
 */
export function compileValue(v: unknown, tokens = false, plain = false): Fn {
  if (Array.isArray(v)) return typeof v[0] !== 'string' || (plain && !Object.hasOwn(OPS, v[0])) ? constant(v) : compile(v)
  if (v && typeof v === 'object') return stops(v as Stops, tokens)
  if (tokens && typeof v === 'string' && v.includes('{')) return (c) => v.replace(/\{([^{}]+)\}/g, (_, k: string) => text(c.p[k]))
  return constant(v)
}
