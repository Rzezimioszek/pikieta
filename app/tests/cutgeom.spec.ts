// Cięcie geometrii: pola części, otwory, wierzchołki u sąsiadów i przypadki, w których nic się nie dzieli.
import { expect, test } from '@playwright/test'
import { cutBy, inside, withVertex, type Shape } from '../src/lib/gml2021/cutgeom'

type Pt = number[]
const area = (r: Pt[]) => Math.abs(r.slice(1).reduce((s, p, i) => s + r[i][0] * p[1] - p[0] * r[i][1], 0) / 2)
const size = (c: unknown) => (c as Pt[][]).reduce((s, r, i) => s + (i ? -area(r) : area(r)), 0)
const SQUARE = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
const poly = (...rings: Pt[][]) => ({ type: 'Polygon', coordinates: rings })
const areas = (g: ReturnType<typeof poly>, line: Pt[]) => cutBy(g, line)?.parts.map((p) => Math.round(size(p.coordinates) * 100) / 100).sort((a, b) => a - b)

test('wielobok: proste, łamane i wielokrotne cięcie', () => {
  expect(areas(poly(SQUARE), [[4, -5], [4, 15]])).toEqual([40, 60])
  expect(areas(poly([...SQUARE].reverse()), [[4, -5], [4, 15]])).toEqual([40, 60])
  expect(areas(poly(SQUARE), [[4, 0.004], [4, 5], [10, 5]])).toEqual([30, 70])
  expect(areas(poly(SQUARE), [[0, 0], [10, 10]])).toEqual([50, 50])
  expect(areas(poly(SQUARE), [[2, -1], [2, 11], [6, 11], [6, -1]])).toEqual([20, 40, 40])
  const u = [[0, 0], [9, 0], [9, 9], [6, 9], [6, 3], [3, 3], [3, 9], [0, 9], [0, 0]]
  expect(areas(poly(u), [[-1, 6], [10, 6]])).toEqual([9, 9, 45])
})
test('otwory: nietknięty zostaje w swojej części, przecięty rozchodzi się na obie', () => {
  const hole = [[2, 2], [2, 4], [4, 4], [4, 2], [2, 2]]
  const r = cutBy(poly(SQUARE, hole), [[6, -1], [6, 11]])!
  expect(r.parts.map((p) => (p.coordinates as Pt[][]).length).sort()).toEqual([1, 2])
  expect(areas(poly(SQUARE, hole), [[6, -1], [6, 11]])).toEqual([40, 56])
  expect(areas(poly(SQUARE, hole), [[3, -1], [3, 11]])).toEqual([28, 68])
  // Do otworu i nie dalej: obszar jest dalej jeden.
  expect(cutBy(poly(SQUARE, hole), [[3, -1], [3, 3]])).toBeNull()
})
test('cięcie, które nie dzieli, i wierzchołki w miejscach cięcia', () => {
  expect(cutBy(poly(SQUARE), [[4, -5], [4, 5]])).toBeNull()
  expect(cutBy(poly(SQUARE), [[0, 0], [10, 0]])).toBeNull()
  expect(cutBy(poly(SQUARE), [[20, 0], [20, 10]])).toBeNull()
  expect(() => cutBy(poly(SQUARE), [[-1, 2], [8, 2], [8, 8], [4, 8], [4, -1]])).toThrow()
  const added = (g: { type: string; coordinates: unknown }) => cutBy(g, [[4, -5], [4, 15]])!.added
  const twice = [[0, 0], [4, 0], [10, 0], [10, 10], [4, 10], [0, 10], [0, 0]]
  expect(added(poly(SQUARE)).reduce(withVertex, poly(SQUARE) as Shape).coordinates).toEqual([twice])
  // Jednoczęściowy wieloczęściowy zostaje swoim rodzajem.
  const multi = { type: 'MultiPolygon', coordinates: [[SQUARE]] }
  expect(added(multi).reduce(withVertex, multi as Shape)).toEqual({ type: 'MultiPolygon', coordinates: [[twice]] })
})
test('linia dzieli się w każdym przecięciu', () => {
  const r = cutBy({ type: 'LineString', coordinates: [[0, 0], [10, 0], [10, 10]] }, [[5, -1], [5, 5], [12, 5]])!
  expect(r.parts.map((p) => p.coordinates)).toEqual([[[0, 0], [5, 0]], [[5, 0], [10, 0], [10, 5]], [[10, 5], [10, 10]]])
})
test('losowe cięcia: suma pól się zgadza, a części nie nachodzą na siebie', () => {
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  let cuts = 0
  for (let n = 0; n < 400; n++) {
    const star = Array.from({ length: 12 }, (_, i) => [7500000 + Math.cos((i * Math.PI) / 6) * (20 + 30 * rnd()), 5788000 + Math.sin((i * Math.PI) / 6) * (20 + 30 * rnd())])
    const ring = [...star, star[0]]
    const line = [[7500000 - 60, 5788000 + 40 * (rnd() - 0.5)], [7500000 + 10 * (rnd() - 0.5), 5788000 + 30 * (rnd() - 0.5)], [7500000 + 60, 5788000 + 40 * (rnd() - 0.5)]]
    const r = cutBy(poly(ring), line)
    if (!r) continue
    cuts++
    // Miejsca cięcia są zaokrąglone do centymetra, więc porównujemy z wielobokiem, który ma te wierzchołki.
    const whole = r.added.reduce(withVertex, poly(ring) as Shape).coordinates as Pt[][]
    // Współrzędne względem środka: pole z wielkich liczb gubi cyfry.
    const near = (c: unknown) => (c as Pt[][]).map((x) => x.map((p) => [p[0] - 7500000, p[1] - 5788000]))
    const sum = r.parts.reduce((s, p) => s + size(near(p.coordinates)), 0)
    expect(Math.abs(sum - size(near(whole)))).toBeLessThan(0.01)
    for (let k = 0; k < 30; k++) {
      const p = [7500000 + 100 * (rnd() - 0.5), 5788000 + 100 * (rnd() - 0.5)]
      expect(r.parts.filter((x) => inside(p, x.coordinates as Pt[][])).length).toBe(inside(p, whole) ? 1 : 0)
    }
  }
  expect(cuts).toBeGreaterThan(350)
})
