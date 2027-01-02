// Rysowanie w widoku 3D: trafianie promieniem, przyciąganie na ekranie, płaszczyzny pracy i wpisane wartości.
import { App, expect, test } from './app'
import { Dots, Triangles, type Ray } from '../src/lib/scene/hits'
import { onLevel, onScreen, onVertical, outline, spotsAt, type Eye } from '../src/lib/scene/snap3'
import { fillGaps, newGrid, nextBox, type P3 } from '../src/lib/scene/terrain'
import { block } from '../src/lib/scene/solid'
import { modelOf } from '../src/lib/scene/vertices'
import { project } from '../src/lib/tmerc'

const PL92 = { lon: 19, scale: 0.9993, east: 500000, north: -5300000 }
test.slow()

/** Powtarzalne liczby losowe. */
function random(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
}
const unit = (v: number[]): [number, number, number] => {
  const l = Math.hypot(...v)
  return [v[0] / l, v[1] / l, v[2] / l]
}

test('siatka trafień daje to samo co sprawdzenie wszystkich trójkątów i punktów', () => {
  const r = random(7)
  const tri: number[] = []
  for (let i = 0; i < 3000; i++) {
    const c = [r() * 400 - 200, r() * 300 - 150, r() * 30]
    for (let k = 0; k < 3; k++) tri.push(c[0] + r() * 12, c[1] + r() * 12, c[2] + r() * 8)
  }
  const fast = new Triangles(Float32Array.from(tri))
  // Każdy trójkąt osobno: ta sama arytmetyka, ale bez siatki.
  const each = Array.from({ length: 3000 }, (_, i) => new Triangles(Float32Array.from(tri.slice(9 * i, 9 * i + 9))))
  const dots = new Dots(Float32Array.from(tri))
  let [hits, near] = [0, 0]
  for (let n = 0; n < 300; n++) {
    const down = n % 5 === 0
    const o: [number, number, number] = [r() * 500 - 250, r() * 400 - 200, 60 + r() * 80]
    const ray: Ray = { o, d: down ? [0, 0, -1] : unit([r() * 200 - 100 - o[0], r() * 160 - 80 - o[1], -o[2]]) }
    const all = Math.min(...each.map((e) => e.hit(ray)?.t ?? Infinity))
    const got = fast.hit(ray)?.t ?? Infinity
    if (all === Infinity) expect(got).toBe(Infinity)
    else {
      hits++
      expect(got).toBeCloseTo(all, 5)
    }
    const cone = 0.02
    let best = Infinity
    for (let i = 0; i < tri.length; i += 3) {
      const a = [0, 1, 2].map((k) => Math.fround(tri[i + k]) - o[k])
      const t = a[0] * ray.d[0] + a[1] * ray.d[1] + a[2] * ray.d[2]
      const miss = Math.hypot(...a.map((v, k) => v - t * ray.d[k]))
      if (t > 0 && miss <= cone * t) best = Math.min(best, t + 8 * miss)
    }
    const p = dots.hit(ray, cone, 1)
    expect(!!p).toBe(best < Infinity)
    if (p) {
      near++
      const a = [0, 1, 2].map((k) => Math.fround(tri[3 * p.index + k]) - o[k])
      expect(p.t + 8 * Math.hypot(...a.map((v, k) => v - p.t * ray.d[k]))).toBeCloseTo(best, 6)
    }
  }
  expect(hits).toBeGreaterThan(80)
  expect(near).toBeGreaterThan(80)
})

test('przyciąganie na ekranie: wierzchołek bliżej kamery, środek, krawędź; poziom, pion i kształty', () => {
  // Rzut równoległy z góry: 1 m to 1 px, środek ekranu w początku; głębokość rośnie w dół.
  const eye: Eye = { m: [0.01, 0, 0, 0, 0, 0.01, 0, 0, 0, 0, 0, -0.001, 0, 0, 0, 1], origin: [1000, 2000, 100], w: 200, h: 200 }
  onScreen(eye, 1010, 2020, 100)!.forEach((v, i) => expect(v).toBeCloseTo([110, 80, 1][i], 9))
  const wall = [1000, 2000, 100, 1040, 2000, 100, 1000, 2000, 105, 1040, 2000, 105]
  const ray: Ray = { o: [0, 0, 50], d: [0, 0, -1] }
  const all = new Set(['vertex', 'cross', 'middle', 'perp', 'edge'] as const)
  const at = (x: number, y: number, from: P3 | null = null) => spotsAt(eye, [100 + x, 100 - y], 6, { ...ray, o: [x, y, 50] }, 1, [wall], all, from)[0]
  expect(at(2, 1)).toEqual({ at: [1000, 2000, 105], kind: 'vertex' })
  expect(at(21, 1).kind).toBe('middle')
  const e = at(30, 3)
  expect(e.kind).toBe('edge')
  expect(e.at[0]).toBeCloseTo(1030, 6)
  expect(at(30, 3, [1031, 2050, 105])).toEqual({ at: [1031, 2000, 105], kind: 'perp' })
  expect(at(60, 40)).toBeUndefined()

  const slant: Ray = { o: [0, -10, 10], d: unit([0, 1, -1]) }
  const level = onLevel(slant, [1000, 2000, 100], 105)!
  expect([level[0], level[2]]).toEqual([1000, 105])
  expect(level[1]).toBeCloseTo(1995, 9)
  expect(onLevel(slant, [1000, 2000, 100], 120)).toBeNull()
  expect(onVertical(slant, [1000, 2000, 100], [1000, 1996, 0])![2]).toBeCloseTo(104, 9)
  expect(onVertical(ray, [0, 0, 0], [1, 1, 0])).toBeNull()

  const g = (x: number, y: number) => x + y
  expect(outline('rectangle', [[0, 0, 5], [4, 2, 6]], g)).toEqual([[0, 0, 5], [4, 0, 4], [4, 2, 6], [0, 2, 2]])
  expect(outline('disc', [[0, 0, 5], [4, 0, 6]], (_x, _y, z) => z).every((p) => p[2] === 5 && Math.abs(Math.hypot(p[0], p[1]) - 4) < 1e-9)).toBe(true)
  expect(outline('arc', [[-1, 0, 0], [0, 1, 9], [1, 0, 10]], (_x, _y, z) => z).at(-1)).toEqual([1, 0, 10])
})

test('wierzchołki bryły: narożnik wspólny dla ścian, nowy na krawędzi, usuwanie i zapis bez zmian', () => {
  const ring: P3[] = [[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0], [0, 0, 0]]
  const g = { type: 'MultiPolygon', coordinates: block([ring], 0, 5).map((s) => (s.t === 'polygon' ? s.rings : [])) }
  const m = modelOf(JSON.parse(JSON.stringify(g)), () => 0)
  expect([m.nodes.length, m.edges.length, m.z]).toEqual([8, 12, true])
  expect(JSON.parse(m.json())).toEqual(g)
  const top = m.nodes.find((n) => n.at.join() === '4,3,5')!
  m.set(top, [4, 3, 7])
  // Dach i dwie ściany; pozostałe narożniki bez zmian.
  const flat = () => (JSON.parse(m.json()).coordinates as number[][][][]).flat(2).map((p) => p.join())
  expect(flat().filter((p) => p === '4,3,7').length).toBeGreaterThanOrEqual(3)
  expect(flat()).not.toContain('4,3,5')
  expect(flat()).toContain('0,3,5')
  const other = m.nodes.find((n) => n.at.join() === '0,3,5')!
  const mid = m.insert(top, other, [2, 3, 6])
  // Krawędź mają dwie ściany, a w pierścieniu nowy wierzchołek nie jest pierwszym.
  expect(flat().filter((p) => p === '2,3,6').length).toBe(2)
  expect(m.edges.length).toBe(13)
  expect(m.remove(mid)).toBe(true)
  expect(m.edges.length).toBe(12)
  // Trójkąt nie może stracić wierzchołka, linia dwupunktowa też.
  const t = modelOf({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [0, 1], [0, 0]]] }, () => 9)
  expect([t.z, t.nodes[0].at[2], t.remove(t.nodes[0])]).toEqual([false, 9, false])
  t.shift([1, 1, 0])
  expect(JSON.parse(t.json()).coordinates[0][0]).toEqual([1, 1])
  const c = { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [1, 2, 3] }, { type: 'MultiLineString', coordinates: [[[0, 0, 0], [1, 1, 1]]] }] }
  expect(JSON.parse(modelOf(c, () => 0).json())).toEqual(c)
})

test('przenoszenie sceny: kiedy i dokąd, luki w dalekim tle', () => {
  const box = [0, 0, 1000, 600]
  expect(nextBox(box, [500, 300], [1000, 600])).toBeNull()
  expect(nextBox(box, [700, 300], [900, 540])).toBeNull()
  expect(nextBox(box, [850, 300], [1000, 600])).toEqual([50, -180, 1650, 780])
  // Oddalenie i duże przybliżenie też zmieniają obszar.
  expect(nextBox(box, [500, 300], [2000, 1200])).toEqual([-1100, -660, 2100, 1260])
  expect(nextBox(box, [500, 300], [100, 60])).toEqual([420, 252, 580, 348])
  const g = newGrid([0, 0, 40, 40], 5)
  g.z[12] = 7
  g.z[0] = 1
  fillGaps(g, 0)
  expect([g.z[0], g.z[1], g.z[13], g.z[24]]).toEqual([1, 1, 7, 7])
  const e = newGrid([0, 0, 40, 40], 5)
  fillGaps(e, 55)
  expect([...e.z].every((v) => v === 55)).toBe(true)
})

const scene = (app: App) => app.page.locator('.scene')
async function open3d(app: App) {
  await app.tab('Mapa')
  await app.page.locator('#ribbon-panel').getByRole('button', { name: 'Widok 3D', exact: true }).click()
  await expect(scene(app)).toHaveAttribute('data-built', /[1-9]/, { timeout: 40_000 })
  await app.settled()
  await app.page.getByRole('button', { name: 'Z góry' }).click()
  await app.settled()
  await app.page.waitForTimeout(300)
}
async function newLayer(app: App, name: string, geometry: string, z: boolean) {
  const panel = await app.layers()
  await panel.getByRole('button', { name: 'Utwórz plik' }).click()
  const d = app.page.getByRole('dialog')
  await d.getByRole('textbox', { name: 'Nazwa', exact: true }).fill(name)
  await d.getByLabel('Geometria').selectOption({ label: geometry })
  await d.getByLabel('Format zapisu').selectOption('csv')
  if (z) await d.getByLabel(/Z wysokościami/).check()
  await d.getByRole('button', { name: 'Utwórz i rysuj' }).click()
  await expect(app.page.locator('strong.title')).toHaveText(name)
}
async function go(app: App, view: string) {
  const box = app.page.getByPlaceholder(/Działka, adres/)
  await box.fill(view)
  await box.press('Enter')
  await app.page.waitForTimeout(600)
}
/** Miejsce sceny widzianej z góry; `up` metrów nad środkiem widoku wychodzi z perspektywy. */
async function place(app: App, center: [number, number], p: [number, number], res: number) {
  const b = (await app.page.locator('.scene canvas').boundingBox())!
  return [b.x + b.width / 2 + (p[0] - center[0]) / res, b.y + b.height / 2 - (p[1] - center[1]) / res] as const
}
const saved = async (app: App) => (await app.save(() => app.page.getByRole('button', { name: 'Zapisz CSV' }).click())).bytes.toString()

test('rysowanie 3D po bryle: narożnik dachu, zejście w pionie, poziom i wpisana długość', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, App.view(637205, 486704, 0.1, 2180))
  await app.loadLayer('budynek.gml')
  await app.classes()
  await newLayer(app, 'Krawedzie', 'linie', true)
  await go(app, App.view(637205, 486704, 0.1, 2180))
  await open3d(app)
  const c: [number, number] = [637205, 486704]
  const click = async (e: number, n: number) => {
    const [x, y] = await place(app, c, [e, n], 0.1)
    await page.mouse.move(x, y)
    await page.waitForTimeout(150)
    await page.mouse.click(x, y)
    await page.waitForTimeout(150)
  }
  // Górny narożnik ściany (budynek próbny nie ma dachu): perspektywa odsuwa go od środka widoku.
  const far = ((await page.locator('.scene canvas').boundingBox())!.height * 0.1) / 2 / Math.tan((25 * Math.PI) / 180)
  const k = far / (far - 5)
  await click(c[0] - 5 * k, c[1] - 4 * k)
  await expect(page.locator('.scene .live')).toContainText('wierzchołek')
  // W pionie o wpisaną wartość.
  await page.getByRole('combobox', { name: 'Rysuj', exact: true }).selectOption('vertical')
  await page.getByLabel('ΔH [m]').fill('-5')
  await page.getByLabel('ΔH [m]').press('Enter')
  // Na poziomie 100 m, na wschód o 12,5 m.
  await page.getByRole('combobox', { name: 'Rysuj', exact: true }).selectOption('level')
  await page.getByLabel('Długość [m]').fill('12,5')
  await page.getByLabel(/Azymut/).fill('100')
  await page.getByLabel(/Azymut/).press('Enter')
  await expect(page.locator('.scene .status')).toContainText('wierzchołki 3')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/rysunek3d.png` })
  await page.locator('.scene').getByRole('button', { name: 'Zakończ obiekt' }).click()
  await expect.poll(async () => (await app.classes()).Krawedzie).toBe(1)
  await page.keyboard.press('Escape')
  const wkt = await saved(app)
  const got = /LINESTRING Z ?\(([^)]*)\)/.exec(wkt)![1].split(',').map((p) => p.trim().split(' ').map(Number))
  expect(got).toEqual([
    [637200, 486700, 105],
    [637200, 486700, 100],
    [637212.5, 486700, 100],
  ])
})

test('rysowanie 3D na płaskiej warstwie: wierzchołki działki dokładnie, prostokąt z dwóch narożników, cofanie', async ({ app, page }) => {
  const [a, b] = [[21.01170935, 52.229192365], [21.013173019, 52.229192211]].map((p) => project(p as [number, number], PL92))
  const c: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const view = App.view(c[0], c[1], 0.25, 2180)
  await app.open({ crs: 'EPSG:2180' }, view)
  await app.loadLayer('dzialki.geojson')
  await app.classes()
  await newLayer(app, 'Obrys', 'wieloboki', false)
  await go(app, view)
  await open3d(app)
  // Warstwa bez wysokości nie ma płaszczyzn pracy.
  await expect(page.getByRole('combobox', { name: 'Rysuj', exact: true })).toHaveCount(0)
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Prostokąt', exact: true }).click()
  for (const p of [a, b]) {
    const [x, y] = await place(app, c, [p[0] + 1, p[1] - 1], 0.25)
    await page.mouse.move(x, y)
    await page.waitForTimeout(150)
    await page.mouse.click(x, y)
    await page.waitForTimeout(150)
  }
  await expect.poll(async () => (await app.classes()).Obrys).toBe(1)
  await page.keyboard.press('Escape')
  const wkt = await saved(app)
  const got = /POLYGON ?\(\(([^)]*)\)/.exec(wkt)![1].split(',').map((p) => p.trim().split(' ').map(Number))
  expect(got.length).toBe(5)
  for (const p of [a, b]) expect(Math.min(...got.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])))).toBeLessThan(0.002)
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await app.classes()).Obrys ?? 0).toBe(0)
})

test('bryła z obrysu i wysokości: ściany w warstwie 3D, pole w warstwie płaskiej, jeden krok cofania', async ({ app, page }) => {
  const c: [number, number] = [637205, 486704]
  const view = App.view(c[0], c[1], 0.1, 2180)
  await app.open({ crs: 'EPSG:2180' }, view)
  const corners = async (list: [number, number][]) => {
    for (const p of list) {
      const [x, y] = await place(app, c, p, 0.1)
      await page.mouse.move(x, y)
      await page.waitForTimeout(120)
      await page.mouse.click(x, y)
      await page.waitForTimeout(120)
    }
  }
  await newLayer(app, 'Budynki', 'wieloboki', true)
  await go(app, view)
  await open3d(app)
  const s = page.locator('.scene')
  await corners([[637200, 486700], [637210, 486700], [637210, 486708]])
  await s.getByRole('button', { name: 'Zakończ obiekt' }).click()
  // Kursor i wpisana wartość; pole ma fokus od razu.
  await expect(s.locator('.status')).toContainText('wskaż wysokość bryły')
  await page.keyboard.type('6.5')
  if (process.env.ZRZUT) {
    await page.getByRole('button', { name: 'Z boku' }).click()
    await app.settled()
    await page.screenshot({ path: `${process.env.ZRZUT}/bryla.png` })
    await page.getByRole('button', { name: 'Z góry' }).click()
    await app.settled()
  }
  await s.getByLabel('Wysokość [m]').press('Enter')
  await expect.poll(async () => (await app.classes()).Budynki).toBe(1)
  // Bryła stoi w scenie od razu.
  await expect(scene(app)).toHaveAttribute('data-objects', '1')
  await page.keyboard.press('Escape')
  const wkt = await saved(app)
  const rings = [...wkt.matchAll(/\(\(([^()]*)\)\)?/g)].map((m) => m[1].split(',').map((p) => p.trim().split(' ').map(Number)))
  expect(wkt).toContain('MULTIPOLYGON Z')
  // Podłoga, dach i trzy ściany.
  expect(rings.length).toBe(5)
  const z = rings.flat().map((p) => p[2])
  expect(Math.max(...z) - Math.min(...z)).toBeCloseTo(6.5, 6)
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await app.classes()).Budynki ?? 0).toBe(0)
})

test('bryła z pola: wysokość trafia do atrybutu, a obiekt bez niej leży na terenie', async ({ app, page }) => {
  const c: [number, number] = [637205, 486704]
  const view = App.view(c[0], c[1], 0.1, 2180)
  await app.open({ crs: 'EPSG:2180' }, view)
  await newLayer(app, 'Obrysy', 'wieloboki', false)
  await go(app, view)
  await open3d(app)
  await page.getByRole('button', { name: 'Ustawienia', exact: true }).click()
  const set = page.getByRole('region', { name: 'Ustawienia widoku 3D' })
  await set.getByLabel('Sposób pokazania: Obrysy').selectOption({ label: 'bryły z obrysów' })
  await set.getByRole('combobox', { name: 'Wysokość z pola', exact: true }).selectOption('nazwa')
  await page.waitForTimeout(500)
  const s = page.locator('.scene')
  const draw = async (at: number) => {
    for (const p of [[at, 486700], [at + 6, 486700], [at + 6, 486706]] as [number, number][]) {
      const [x, y] = await place(app, c, p, 0.1)
      await page.mouse.move(x, y)
      await page.waitForTimeout(120)
      await page.mouse.click(x, y)
      await page.waitForTimeout(120)
    }
    await s.getByRole('button', { name: 'Zakończ obiekt' }).click()
  }
  await draw(637196)
  await s.getByLabel('Wysokość [m]').fill('4')
  await s.getByRole('button', { name: 'Gotowe' }).click()
  await expect.poll(async () => (await app.classes()).Obrysy).toBe(1)
  await s.getByRole('checkbox', { name: 'Bryła' }).uncheck()
  await draw(637206)
  await expect.poll(async () => (await app.classes()).Obrysy).toBe(2)
  await expect(scene(app)).toHaveAttribute('data-objects', '2')
  await page.keyboard.press('Escape')
  const csv = await saved(app)
  expect(csv.split('\n').filter((l) => /POLYGON/.test(l)).map((l) => /(^|[;,"])4([;,"]|\r?$)/.test(l))).toEqual([true, false])
})

// Bez karty graficznej i przy sześciu testach naraz scena odświeża się wolno.
const SLOW = { timeout: 15_000 }
test('poprawianie w 3D: wpisana wysokość narożnika dachu, przeciąganie w planie, cofanie', async ({ app, page }) => {
  const c: [number, number] = [637205, 486704]
  const view = App.view(c[0], c[1], 0.1, 2180)
  await app.open({ crs: 'EPSG:2180' }, view)
  await newLayer(app, 'Dachy', 'wieloboki', true)
  await go(app, view)
  await open3d(app)
  const s = page.locator('.scene')
  // Dach bez ścian: sam wielobok z wysokościami.
  await s.getByRole('checkbox', { name: 'Bryła' }).uncheck()
  await s.getByRole('combobox', { name: 'Rysuj', exact: true }).selectOption('level')
  await s.getByLabel('H [m]').fill('3')
  const spot = (p: [number, number], up: number) => {
    // Punkt wyżej niż teren odsuwa się od środka widoku.
    return place(app, c, [c[0] + (p[0] - c[0]) * (far / (far - up)), c[1] + (p[1] - c[1]) * (far / (far - up))], 0.1)
  }
  const far = ((await page.locator('.scene canvas').boundingBox())!.height * 0.1) / 2 / Math.tan((25 * Math.PI) / 180)
  const ring: [number, number][] = [[637200, 486700], [637212, 486700], [637212, 486708], [637200, 486708]]
  for (const p of ring) {
    const [x, y] = await spot(p, 3)
    await page.mouse.move(x, y)
    await page.waitForTimeout(120)
    await page.mouse.click(x, y)
    await page.waitForTimeout(120)
  }
  await s.getByRole('button', { name: 'Zakończ obiekt' }).click()
  await expect.poll(async () => (await app.classes()).Dachy, SLOW).toBe(1)
  await page.keyboard.press('Escape')
  // Zaznaczony po narysowaniu, więc od razu do poprawienia.
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Wierzchołki', exact: true }).click()
  await expect(s.locator('.status')).toContainText('Niebieski uchwyt')
  await page.waitForTimeout(600)
  const heights = async () => {
    const wkt = await saved(app)
    return /POLYGON Z ?\(\(([^)]*)\)/.exec(wkt)![1].split(',').map((p) => p.trim().split(' ').map(Number)).slice(0, -1)
  }
  await page.mouse.click(...(await spot(ring[2], 3)))
  await s.getByLabel('H [m]').fill('5')
  await s.getByLabel('H [m]').press('Enter')
  await expect.poll(async () => (await heights()).map((p) => p[2]), SLOW).toEqual([3, 3, 5, 3])
  // Przeciągnięcie w planie nie zmienia wysokości.
  await page.waitForTimeout(600)
  const [x, y] = await spot(ring[0], 3)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 40, y + 30, { steps: 6 })
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/uchwyty.png` })
  await page.mouse.up()
  await expect.poll(async () => (await heights())[0][0], SLOW).toBeLessThan(637197)
  const now = await heights()
  expect(now[0][2]).toBe(3)
  expect(now[0][1]).toBeLessThan(486698)
  // Uchwyt wysokości: przeciągnięcie w górę podnosi tylko wybrany narożnik.
  await page.getByRole('button', { name: 'Z boku' }).click()
  await app.settled()
  await page.waitForTimeout(600)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/uchwyt-h.png` })
  const box = (await page.locator('.scene canvas').boundingBox())!
  const shot = (await page.screenshot({ clip: box })).toString('base64')
  const blue = await page.evaluate(async (b64) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const c = new OffscreenCanvas(image.width, image.height).getContext('2d')!
    c.drawImage(image, 0, 0)
    const d = c.getImageData(0, 0, image.width, image.height).data
    // Kwadrat uchwytu: najwyższe piksele jego barwy.
    for (let i = 0; i < d.length; i += 4) if (d[i] < 70 && d[i + 1] > 80 && d[i + 1] < 130 && d[i + 2] > 210) return [((i / 4) % image.width) / image.width, Math.floor(i / 4 / image.width) / image.height]
    return null
  }, shot)
  const [ux, uy] = [box.x + blue![0] * box.width + 5, box.y + blue![1] * box.height + 5]
  await page.mouse.move(ux, uy)
  await page.mouse.down()
  await page.mouse.move(ux, uy - 40, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await heights())[0][2], SLOW).toBeGreaterThan(4)
  expect((await heights()).slice(1).map((p) => p[2])).toEqual([3, 5, 3])
  expect((await heights())[0].slice(0, 2)).toEqual(now[0].slice(0, 2))
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await heights())[0][2], SLOW).toBe(3)
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await heights())[0][0], SLOW).toBeCloseTo(637200, 1)
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await heights()).map((p) => p[2]), SLOW).toEqual([3, 3, 3, 3])
})

test('teren bez końca: przejazd poza scenę doczytuje teren, wysokość i mapę', async ({ app, page }) => {
  test.setTimeout(240_000)
  const c: [number, number] = [637240, 486760]
  await app.open({ crs: 'EPSG:2180' }, App.view(c[0], c[1], 0.1, 2180))
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Dodaj plik' }).click(), 'teren.tif')
  await expect(page.locator('strong.title')).toHaveText('teren.tif')
  await app.loadLayer('grunty.fgb')
  await app.classes()
  await go(app, App.view(c[0], c[1], 0.1, 2180))
  await open3d(app)
  const box = (await page.locator('.scene canvas').boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  const read = async () => {
    await page.mouse.move(x + 3, y)
    await page.mouse.move(x, y)
    await page.waitForTimeout(150)
    const t = (await page.locator('.scene .pill').last().textContent())!
    return ['X', 'Y', 'H'].map((k) => Number(new RegExp(`${k} ([\\d.]+)`).exec(t)?.[1]))
  }
  const idle = () => expect(page.locator('.scene')).toHaveAttribute('data-built', /[1-9]/, { timeout: 100_000 })
  await idle()
  const from = await read()
  for (let i = 0; i < 2; i++) {
    const was = await page.locator('.scene').getAttribute('data-built')
    await page.mouse.move(x - 250, y)
    await page.mouse.down()
    await page.mouse.move(x + 250, y, { steps: 8 })
    await page.mouse.up()
    await expect.poll(async () => { const v = await page.locator('.scene').getAttribute('data-built'); return v && v !== was }, { timeout: 100_000 }).toBeTruthy()
    await page.waitForTimeout(300)
    await idle()
  }
  const to = await read()
  // Dwa przesunięcia po 50 m na zachód: teren pod kursorem nadal ma wysokość z rastra.
  expect(from[1] - to[1]).toBeGreaterThan(75)
  expect(to[2]).toBeGreaterThan(50)
  if (process.env.ZRZUT) {
    await page.getByRole('button', { name: 'Z boku' }).click()
    await app.settled()
    await page.waitForTimeout(1500)
    await page.screenshot({ path: `${process.env.ZRZUT}/horyzont.png` })
  }
})
