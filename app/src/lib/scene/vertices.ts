// Wierzchołki geometrii GeoJSON do poprawiania w 3D: te same miejsca w kilku ścianach to jeden węzeł.
import type { P3 } from './terrain'

/** Węzeł: miejsce i wszystkie wierzchołki geometrii, które w nim leżą. */
export interface Node {
  at: P3
}
interface Geo {
  type: string
  coordinates?: unknown
  geometries?: Geo[]
}
/** Ciąg węzłów: linia, pierścień albo pojedynczy punkt. */
interface Chain {
  nodes: Node[]
  closed: boolean
}

export interface Model {
  nodes: Node[]
  /** Krawędzie bez powtórzeń. */
  edges: [Node, Node][]
  z: boolean
  set(n: Node, at: P3): void
  shift(by: P3): void
  /** Nowy węzeł na krawędzi, we wszystkich ścianach, które ją mają. */
  insert(a: Node, b: Node, at: P3): Node
  /** `false`, gdy ściana albo linia miałaby za mało wierzchołków. */
  remove(n: Node): boolean
  json(): string
}

/** `ground` podaje wysokość miejsc geometrii bez wysokości (tylko do pokazania). */
export function modelOf(g: Geo, ground: (x: number, y: number) => number): Model {
  const byKey = new Map<string, Node>()
  const chains: Chain[] = []
  let z = false
  const nodeOf = (c: number[]): Node => {
    if (c.length > 2) z = true
    const at: P3 = [c[0], c[1], c.length > 2 ? c[2] : 0]
    const key = at.map((v) => v.toFixed(4)).join()
    let n = byKey.get(key)
    if (!n) byKey.set(key, (n = { at }))
    return n
  }
  // Budowa geometrii: te same zagnieżdżenia, a zamiast współrzędnych numery ciągów.
  const chain = (c: number[][], closed: boolean): number => {
    const nodes = (closed ? c.slice(0, -1) : c).map(nodeOf)
    return chains.push({ nodes, closed }) - 1
  }
  type Tree = { type: string; at?: unknown; parts?: Tree[] }
  const read = (x: Geo): Tree => {
    const c = x.coordinates as never
    switch (x.type) {
      case 'Point':
        return { type: x.type, at: chain([c], false) }
      case 'MultiPoint':
        return { type: x.type, at: (c as number[][]).map((p) => chain([p], false)) }
      case 'LineString':
        return { type: x.type, at: chain(c, false) }
      case 'MultiLineString':
        return { type: x.type, at: (c as number[][][]).map((l) => chain(l, false)) }
      case 'Polygon':
        return { type: x.type, at: (c as number[][][]).map((r) => chain(r, true)) }
      case 'MultiPolygon':
        return { type: x.type, at: (c as number[][][][]).map((p) => p.map((r) => chain(r, true))) }
      default:
        return { type: x.type, parts: (x.geometries ?? []).map(read) }
    }
  }
  const tree = read(g)
  const model: Model = {
    nodes: [...byKey.values()],
    edges: [],
    z,
    set(n, at) {
      n.at = at
    },
    shift(by) {
      for (const n of model.nodes) n.at = [n.at[0] + by[0], n.at[1] + by[1], n.at[2] + by[2]]
    },
    insert(a, b, at) {
      const n: Node = { at: [...at] }
      for (const c of chains) {
        const out: Node[] = []
        const last = c.nodes.length - (c.closed ? 0 : 1)
        c.nodes.forEach((m, i) => {
          out.push(m)
          const next = c.nodes[(i + 1) % c.nodes.length]
          if (i < last && ((m === a && next === b) || (m === b && next === a))) out.push(n)
        })
        c.nodes = out
      }
      model.nodes.push(n)
      link()
      return n
    },
    remove(n) {
      const left = chains.map((c) => c.nodes.filter((m) => m !== n))
      if (chains.some((c, i) => left[i].length < c.nodes.length && new Set(left[i]).size < (c.closed ? 3 : 2))) return false
      chains.forEach((c, i) => (c.nodes = left[i]))
      model.nodes = model.nodes.filter((m) => m !== n)
      link()
      return true
    },
    json() {
      const put = (n: Node) => (z ? n.at : n.at.slice(0, 2)).map((v) => Number(v.toFixed(6)))
      const ring = (i: number) => {
        const c = chains[i]
        const p = c.nodes.map(put)
        return c.closed ? [...p, p[0]] : p
      }
      const deep = (x: unknown): unknown => (Array.isArray(x) ? x.map(deep) : ring(x as number))
      const write = (t: Tree): object => {
        if (t.parts) return { type: t.type, geometries: t.parts.map(write) }
        if (t.type === 'Point') return { type: t.type, coordinates: ring(t.at as number)[0] }
        if (t.type === 'MultiPoint') return { type: t.type, coordinates: (t.at as number[]).map((i) => ring(i)[0]) }
        return { type: t.type, coordinates: deep(t.at) }
      }
      return JSON.stringify(write(tree))
    },
  }
  function link() {
    const id = new Map(model.nodes.map((n, i) => [n, i]))
    const seen = new Set<string>()
    model.edges = []
    for (const c of chains)
      for (let i = 0; i < c.nodes.length - (c.closed ? 0 : 1); i++) {
        const [a, b] = [c.nodes[i], c.nodes[(i + 1) % c.nodes.length]]
        const key = [id.get(a)!, id.get(b)!].sort((p, q) => p - q).join()
        if (a === b || seen.has(key)) continue
        seen.add(key)
        model.edges.push([a, b])
      }
  }
  link()
  if (!z)
    for (const n of model.nodes) {
      const h = ground(n.at[0], n.at[1])
      n.at[2] = Number.isFinite(h) ? h : 0
    }
  return model
}
