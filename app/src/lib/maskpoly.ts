// Wieloboki z maski pikseli (1: piksel widoczny). Bez zależności, więc sprawdzają ją testy bez przeglądarki.

/**
 * Plamki mniejsze niż `min` pikseli: przezroczyste otoczone widocznymi stają się widoczne, a samotne widoczne znikają.
 * Sąsiedztwo przez bok (nie przez róg), tak jak w obrysie.
 */
export function cleanMask(mask: Uint8Array, w: number, h: number, min: number) {
  if (min <= 1) return
  const seen = new Uint8Array(w * h)
  const stack = new Int32Array(w * h)
  const pass = (value: number, keepAtEdge: boolean) => {
    seen.fill(0)
    for (let s = 0; s < w * h; s++) {
      if (seen[s] || mask[s] !== value) continue
      // Plamka: najpierw cała, potem decyzja.
      let [top, n, edge] = [0, 0, false]
      stack[top++] = s
      seen[s] = 1
      const found: number[] = []
      while (top) {
        const p = stack[--top]
        found.push(p)
        n++
        const [x, y] = [p % w, (p / w) | 0]
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true
        for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
          if (q < 0 || seen[q] || mask[q] !== value) continue
          seen[q] = 1
          stack[top++] = q
        }
      }
      if (n < min && !(keepAtEdge && edge)) for (const p of found) mask[p] = 1 - value
    }
  }
  // Przezroczyste na brzegu rastra to tło, a nie dziura.
  pass(0, true)
  pass(1, false)
}

/**
 * Obwody widocznych pikseli: pierścienie w węzłach siatki (kolumna, wiersz od góry). Zewnętrzne biegną przeciwnie do
 * ruchu wskazówek zegara na mapie (wiersze w górę), otwory zgodnie z nim. Bez powtórzonych punktów na prostych.
 */
export function traceMask(mask: Uint8Array, w: number, h: number): number[][][] {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1
  const W = w + 1
  // Krawędzie: z węzła do węzła; w węźle wychodzą najwyżej dwie.
  const from: number[] = []
  const to: number[] = []
  const out = new Map<number, number>()
  const second = new Map<number, number>()
  const add = (a: number, b: number) => {
    const k = from.push(a) - 1
    to.push(b)
    if (out.has(a)) second.set(a, k)
    else out.set(a, k)
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!on(x, y)) continue
      const [tl, tr, bl, br] = [y * W + x, y * W + x + 1, (y + 1) * W + x, (y + 1) * W + x + 1]
      // Widoczny piksel po lewej stronie kierunku na mapie.
      if (!on(x - 1, y)) add(tl, bl)
      if (!on(x, y + 1)) add(bl, br)
      if (!on(x + 1, y)) add(br, tr)
      if (!on(x, y - 1)) add(tr, tl)
    }
  const used = new Uint8Array(from.length)
  // Kierunek na mapie (oś y w górę).
  const dir = (k: number) => [Math.sign((to[k] % W) - (from[k] % W)), -Math.sign(((to[k] / W) | 0) - ((from[k] / W) | 0))]
  const rings: number[][][] = []
  for (let s = 0; s < from.length; s++) {
    if (used[s]) continue
    const ring: number[][] = []
    let k = s
    while (!used[k]) {
      used[k] = 1
      const [dx, dy] = dir(k)
      const v = to[k]
      const a = out.get(v)!
      const b = second.get(v)
      let next = a
      if (b !== undefined) {
        // Piksele stykające się rogiem są osobnymi wielobokami: skręt w lewo obchodzi bieżący piksel.
        const [lx, ly] = [-dy, dx]
        const pick = [a, b].filter((e) => !used[e])
        next = pick.find((e) => dir(e)[0] === lx && dir(e)[1] === ly) ?? pick[0] ?? a
      }
      const [nx, ny] = dir(next)
      // Węzeł tylko tam, gdzie zmienia się kierunek.
      if (nx !== dx || ny !== dy) ring.push([v % W, (v / W) | 0])
      k = next
    }
    if (ring.length >= 4) rings.push([...ring, ring[0]])
  }
  return rings
}

/** Pole pierścienia w układzie mapy (dodatnie: przeciwnie do ruchu wskazówek zegara). */
export function area(r: number[][]): number {
  let s = 0
  for (let i = 0; i + 1 < r.length; i++) s += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]
  return s / 2
}

function inside(p: number[], r: number[][]): boolean {
  let c = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if (r[i][1] > p[1] !== r[j][1] > p[1] && p[0] < ((r[j][0] - r[i][0]) * (p[1] - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c
  }
  return c
}

/** Wieloboki z pierścieni w układzie mapy: otwór trafia do najmniejszego zewnętrznego, który go zawiera. */
export function assemble(rings: number[][][]): number[][][][] {
  const outer = rings.filter((r) => area(r) > 0).map((r) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity]
    for (const [x, y] of r) {
      box[0] = Math.min(box[0], x)
      box[1] = Math.min(box[1], y)
      box[2] = Math.max(box[2], x)
      box[3] = Math.max(box[3], y)
    }
    return { ring: r, box, size: area(r), holes: [] as number[][][] }
  })
  for (const hole of rings.filter((r) => area(r) < 0)) {
    // Środek pierwszego odcinka otworu nie leży na żadnej innej krawędzi siatki pikseli.
    const p = [(hole[0][0] + hole[1][0]) / 2, (hole[0][1] + hole[1][1]) / 2]
    let best: (typeof outer)[number] | null = null
    for (const o of outer) {
      if (p[0] < o.box[0] || p[0] > o.box[2] || p[1] < o.box[1] || p[1] > o.box[3] || (best && o.size >= best.size)) continue
      if (inside(p, o.ring)) best = o
    }
    best?.holes.push(hole)
  }
  return outer.map((o) => [o.ring, ...o.holes])
}
