// Narzędzia CAD w warstwie do rysowania: linia, łuk przez trzy punkty, okrąg, rozbijanie i łączenie.
import { App, expect, test } from './app'
import { arc3, circle, explode, join } from '../src/lib/cad'

const [E, N] = [637240, 486760]
const VIEW = App.view(E, N, 0.5, 2180)

test('geometria: łuk przez trzy punkty, okrąg, rozbicie i łączenie', () => {
  // Półokrąg o promieniu 10 wokół (0, 0) przez (0, 10).
  const a = arc3([-10, 0], [0, 10], [10, 0])
  expect(a[0]).toEqual([-10, 0])
  expect(a[a.length - 1]).toEqual([10, 0])
  for (const p of a) expect(Math.hypot(p[0], p[1])).toBeCloseTo(10, 6)
  expect(Math.max(...a.map((p) => p[1]))).toBeCloseTo(10, 1)
  // Ten sam początek i koniec przez dół: łuk po drugiej stronie.
  expect(Math.min(...arc3([-10, 0], [0, -10], [10, 0]).map((p) => p[1]))).toBeCloseTo(-10, 1)
  expect(arc3([0, 0], [1, 1], [2, 2])).toEqual([[0, 0], [2, 2]])
  const c = circle([5, 5], 2)
  expect(c[0]).toEqual(c[c.length - 1])
  expect(explode({ type: 'LineString', coordinates: [[0, 0], [1, 0], [1, 1]] })).toHaveLength(2)
  expect(explode({ type: 'LineString', coordinates: [[0, 0], [1, 0]] })).toBeNull()
  expect(explode({ type: 'MultiPolygon', coordinates: [[[[0, 0]]], [[[1, 1]]]] })).toHaveLength(2)
  // Odwrócone i w innej kolejności: jeden ciąg bez powtórzonych wierzchołków.
  const j = join([[[2, 0], [3, 0]], [[1, 0], [0, 0]], [[1, 0], [2, 0]]])!
  expect(j[0][0] < j[3][0] ? j : [...j].reverse()).toEqual([[0, 0], [1, 0], [2, 0], [3, 0]])
  expect(join([[[0, 0], [1, 0]], [[5, 5], [6, 6]]])).toBeNull()
})

test('rysowanie łuku, linii i polilinii, rozbicie polilinii i połączenie z powrotem', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  const panel = await app.layers()
  await panel.getByRole('button', { name: 'Utwórz plik' }).click()
  const d = page.getByRole('dialog')
  await d.getByRole('textbox', { name: 'Nazwa', exact: true }).fill('Szkic')
  await d.getByLabel('Geometria').selectOption({ label: 'linie' })
  await d.getByLabel('Format zapisu').selectOption('geojson')
  await d.getByRole('button', { name: 'Utwórz i rysuj' }).click()
  const bar = page.getByRole('toolbar', { name: 'Rysowanie obiektu' })
  await expect(bar).toBeVisible()
  const click = async (e: number, n: number, twice = false) => {
    const [x, y] = await app.at([E, N], [e, n], 0.5)
    await (twice ? page.mouse.dblclick(x, y) : page.mouse.click(x, y))
    await page.waitForTimeout(300)
  }
  const count = async () => (await app.classes()).Szkic ?? 0

  // Łuk: trzy kliknięcia, kończy się sam.
  await bar.getByRole('button', { name: 'Łuk', exact: true }).click()
  await click(E - 20, N)
  await click(E, N + 20)
  await click(E + 20, N)
  await expect.poll(count).toBe(1)
  // Linia: dwa kliknięcia.
  await bar.getByRole('button', { name: 'Linia', exact: true }).click()
  await click(E - 20, N - 30)
  await click(E + 20, N - 30)
  await expect.poll(count).toBe(2)
  // Polilinia z trzech odcinków.
  await bar.getByRole('button', { name: 'Polilinia', exact: true }).click()
  await click(E - 30, N - 50)
  await click(E - 10, N - 50)
  await click(E + 10, N - 50)
  await click(E + 30, N - 50, true)
  await expect.poll(count).toBe(3)
  await page.keyboard.press('Escape')

  const saved = async () => JSON.parse((await app.save(() => page.getByRole('button', { name: 'Zapisz GEOJSON' }).click())).bytes.toString()).features as { geometry: { coordinates: number[][] } }[]
  await app.layerTab('Warstwa')
  const f = await saved()
  expect(f[0].geometry.coordinates.length).toBeGreaterThan(10)
  expect(f[1].geometry.coordinates).toHaveLength(2)

  // Rozbicie polilinii (zaznaczonej w tabeli) na trzy odcinki, potem połączenie ich z powrotem.
  const rows = page.locator('.tframe tbody tr:not(.spacer)')
  await rows.nth(2).locator('td').nth(1).click()
  await app.layerTab('Obiekt')
  await page.getByRole('button', { name: 'Rozbij' }).click()
  await expect.poll(count).toBe(5)
  await rows.nth(2).locator('td').nth(1).click()
  await rows.nth(3).locator('td').nth(1).click({ modifiers: ['Control'] })
  await rows.nth(4).locator('td').nth(1).click({ modifiers: ['Control'] })
  await app.layerTab('Obiekt')
  await page.getByRole('button', { name: 'Połącz' }).click()
  await expect.poll(count).toBe(3)
  await app.layerTab('Warstwa')
  const g = await saved()
  expect(g.map((x) => x.geometry.coordinates.length).sort((a, b) => a - b)).toEqual([2, 4, expect.any(Number)].sort())
})
