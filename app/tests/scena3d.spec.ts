// Nowe warstwy i widok 3D: rysowanie z wysokościami, bryły, rzut warstw na teren i na warstwę 3D.
import { App, expect, file, test } from './app'
import { heightAt, hitTerrain, newGrid, rasterize, follow, type P3 } from '../src/lib/scene/terrain'
import { block, triangulate } from '../src/lib/scene/solid'

const [E, N] = [637240, 486760]
const VIEW = App.view(E, N, 0.5, 2180)
test.slow()

const scene = (app: App) => app.page.locator('.scene')
async function open3d(app: App) {
  await app.tab('Mapa')
  await app.page.locator('#ribbon-panel').getByRole('button', { name: 'Widok 3D', exact: true }).click()
  await built(app)
  await app.settled()
}
/** Czeka, aż scena przestanie się budować. */
async function built(app: App) {
  await expect(scene(app)).toHaveAttribute('data-built', /[1-9]/, { timeout: 40_000 })
  await app.page.waitForTimeout(400)
  await expect(scene(app)).toHaveAttribute('data-built', /[1-9]/, { timeout: 40_000 })
}
async function middle(app: App): Promise<[number, number]> {
  const b = (await app.page.locator('.scene canvas').boundingBox())!
  return [b.x + b.width / 2, b.y + b.height / 2]
}
async function loadRaster(app: App, name: string) {
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Wczytaj raster albo chmurę punktów z pliku' }).click(), name)
  await expect(app.page.locator('strong.title')).toHaveText(name)
}
async function newLayer(app: App, o: { name: string; geometry: string; z?: boolean; format?: string }) {
  const panel = await app.layers()
  await panel.getByRole('button', { name: 'Nowa warstwa' }).click()
  const d = app.page.getByRole('dialog')
  await d.getByRole('textbox', { name: 'Nazwa', exact: true }).fill(o.name)
  await d.getByLabel('Geometria').selectOption({ label: o.geometry })
  if (o.format) await d.getByLabel('Format zapisu').selectOption(o.format)
  if (o.z) await d.getByLabel(/Z wysokościami/).check()
  await d.getByRole('button', { name: 'Utwórz i rysuj' }).click()
  await expect(app.page.locator('strong.title')).toHaveText(o.name)
  await expect(app.page.getByRole('toolbar', { name: 'Rysowanie obiektu' })).toBeVisible()
}

test('siatka terenu: wysokość, promień, trójkąty', () => {
  const g = newGrid([0, 0, 100, 50], 101)
  expect([g.cols, g.rows]).toEqual([101, 51])
  // Płaszczyzna z dwóch trójkątów.
  const h = (x: number, y: number) => 10 + 0.1 * x + 0.2 * y
  const c = (x: number, y: number): P3 => [x, y, h(x, y)]
  rasterize(g, triangulate([[c(0, 0), c(100, 0), c(100, 50), c(0, 50), c(0, 0)]]))
  expect(heightAt(g, 33.3, 17.7)).toBeCloseTo(h(33.3, 17.7), 4)
  expect(heightAt(g, -1, 5)).toBeNaN()
  const at = hitTerrain(g, [50, -100, 120], [0, 1, -0.8])!
  expect(at[2]).toBeCloseTo(h(at[0], at[1]), 3)
  expect(at[2]).toBeCloseTo(120 - 0.8 * (at[1] + 100), 3)
  expect(hitTerrain(g, [50, 25, 500], [0, 0, -1])![2]).toBeCloseTo(h(50, 25), 3)
  expect(hitTerrain(g, [50, 25, 500], [0, 0, 1])).toBeNull()
  for (const p of follow(g, [[10, 10], [90, 40]])) expect(p[2]).toBeCloseTo(h(p[0], p[1]), 3)
  // Bryła z otworem: 2 podstawy i 8 ścian, pole ścian pionowych się nie gubi.
  const ring = (a: number, b: number): P3[] => [[a, a, NaN], [b, a, NaN], [b, b, NaN], [a, b, NaN], [a, a, NaN]]
  const s = block([ring(0, 10), ring(2, 4)], 100, 105)
  expect(s.length).toBe(10)
  const area = s.reduce((sum, f) => {
    const t = f.t === 'polygon' ? triangulate(f.rings) : []
    for (let i = 0; i < t.length; i += 9) {
      const [u, v] = [[3, 4, 5], [6, 7, 8]].map((k) => k.map((j, m) => t[i + j] - t[i + m]))
      sum += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
    }
    return sum
  }, 0)
  expect(area).toBeCloseTo(2 * 96 + 5 * (40 + 8), 6)
})

test('nowa warstwa: rysowanie, atrybuty, cofanie, zapis i powrót po przeładowaniu', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await newLayer(app, { name: 'Ogrodzenia', geometry: 'linie', format: 'geojson' })
  const click = async (e: number, n: number, twice = false) => {
    const [x, y] = await app.at([E, N], [e, n], 0.5)
    await (twice ? page.mouse.dblclick(x, y) : page.mouse.click(x, y))
    await page.waitForTimeout(300)
  }
  await click(E, N)
  await click(E + 20, N, true)
  await expect.poll(async () => (await app.classes()).Ogrodzenia).toBe(1)
  // Rysowanie trwa dalej bez klikania przycisku.
  await click(E, N + 20)
  await click(E + 30, N + 20, true)
  await expect.poll(async () => (await app.classes()).Ogrodzenia).toBe(2)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await app.classes()).Ogrodzenia).toBe(1)
  await page.keyboard.press('Control+y')
  await expect.poll(async () => (await app.classes()).Ogrodzenia).toBe(2)
  await app.reload()
  await app.openLayer('Ogrodzenia')
  expect(await app.classes()).toEqual({ Ogrodzenia: 2 })
  const f = await app.save(() => page.getByRole('button', { name: 'Zapisz GEOJSON' }).click())
  expect(f.name).toBe('Ogrodzenia.geojson')
  const g = JSON.parse(f.bytes.toString())
  expect(g.features.length).toBe(2)
  expect(g.features[0].geometry.type).toBe('LineString')
  expect('nazwa' in g.features[0].properties).toBe(true)
})

test('rysowanie 2D z wysokością z rastra', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await loadRaster(app, 'teren.tif')
  await newLayer(app, { name: 'Pikiety', geometry: 'punkty', z: true, format: 'csv' })
  const [x, y] = await app.at([E, N], [E, N], 0.5)
  await page.mouse.click(x, y)
  await expect.poll(async () => (await app.classes()).Pikiety).toBe(1)
  await page.keyboard.press('Escape')
  const f = await app.save(() => page.getByRole('button', { name: 'Zapisz CSV' }).click())
  expect(f.bytes.toString()).toMatch(/POINT Z ?\([\d.]+ [\d.]+ \d+\.\d+\)/)
})

test('widok 3D: teren, bryła, zaznaczanie i rysowanie na dachu', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await loadRaster(app, 'teren.tif')
  await app.loadLayer('grunty.fgb')
  await app.classes()
  await app.loadLayer('budynek.gml')
  await expect(page.locator('strong.title')).toHaveText('budynek.gml')
  expect(await app.classes()).toEqual({ Building: 1 })
  // Wczytanie przybliża mapę do budynku, więc jest na środku sceny.
  await page.waitForTimeout(800)
  await open3d(app)
  await expect(scene(app)).toHaveAttribute('data-objects', '1')
  await page.getByRole('button', { name: 'Z góry' }).click()
  await app.settled()
  const [x, y] = await middle(app)
  await page.mouse.click(x, y)
  await expect(page.locator('.props')).toContainText('mieszkalny')
  await page.screenshot({ path: test.info().outputPath('scena.png') })

  // Punkt narysowany w 3D ma wysokość ściany (podłoga bryły: 100 m), a nie terenu.
  await page.getByRole('button', { name: 'Mapa 2D' }).click()
  await newLayer(app, { name: 'Reper', geometry: 'punkty', z: true, format: 'csv' })
  await open3d(app)
  await page.getByRole('button', { name: 'Z góry' }).click()
  await app.settled()
  await page.waitForTimeout(300)
  await page.mouse.move(...(await middle(app)))
  await expect(page.locator('.scene .pill')).toContainText('H ')
  const ground = Number(/H ([\d.]+)/.exec((await page.locator('.scene .pill').textContent())!)![1])
  await page.mouse.click(...(await middle(app)))
  await expect.poll(async () => (await app.classes()).Reper).toBe(1)
  await page.keyboard.press('Escape')
  const f = await app.save(() => page.getByRole('button', { name: 'Zapisz CSV' }).click())
  const h = Number(/POINT Z ?\([\d.]+ [\d.]+ ([\d.]+)\)/.exec(f.bytes.toString())![1])
  expect(Math.abs(h - Math.max(100, ground))).toBeLessThan(0.05)
})

test('rzut warstwy na warstwę 3D: TIN jako teren i wysokości w danych', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await loadRaster(app, 'teren.tif')
  await app.loadLayer('grunty.fgb')
  await app.classes()
  const t = page.locator('.analysis')
  const tool = async (name: string) => {
    await app.tab('Analiza')
    await page.locator('#ribbon-panel').getByRole('button', { name: 'Wszystkie', exact: true }).click()
    await page.getByLabel('Szukaj narzędzia').fill(name)
    await t.locator('button.item').first().click()
    await expect(t.locator('h3').first()).toHaveText(name)
  }
  const run = async (text: string) => {
    await t.getByRole('button', { name: 'Wykonaj' }).click()
    await expect(t.getByRole('status')).toContainText(text, { timeout: 20_000 })
  }
  await tool('Centroidy')
  await run('grunty_centroidy')
  await tool('Wysokości wierzchołków')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty_centroidy' })
  await t.getByRole('combobox', { name: 'Raster', exact: true }).selectOption({ label: 'teren.tif' })
  await run('grunty_centroidy_wysokosci')
  await tool('Model TIN')
  await t.getByRole('combobox', { name: 'Warstwa punktów', exact: true }).selectOption({ label: 'grunty_centroidy_wysokosci' })
  await run('wysokosci_tin')
  // Działki rzutowane na TIN: każdy wierzchołek w zasięgu dostaje wysokość powierzchni.
  await tool('Wysokości wierzchołków')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty.fgb' })
  await t.getByRole('combobox', { name: 'Wysokość z', exact: true }).selectOption('warstwa')
  await t.getByRole('combobox', { name: 'Warstwa z powierzchnią', exact: true }).selectOption({ label: 'grunty_centroidy_wysokosci_tin' })
  await run('grunty_wysokosci')
  // Okno narzędzia leży nad sceną: zwinięte zostawia bąbelek.
  await page.getByRole('button', { name: 'Zwiń do bąbelka' }).click()

  await open3d(app)
  const s = page.getByRole('region', { name: 'Ustawienia widoku 3D' })
  await s.getByRole('combobox', { name: 'Teren', exact: true }).selectOption({ label: 'grunty_centroidy_wysokosci_tin' })
  await s.getByLabel('Sposób pokazania: grunty.fgb').selectOption({ label: 'bryły z obrysów' })
  await s.getByRole('combobox', { name: 'Wysokość z pola', exact: true }).selectOption('cena')
  await built(app)
  await page.getByRole('button', { name: 'Pomiar' }).click()
  const [x, y] = await middle(app)
  await page.mouse.click(x - 60, y)
  await page.mouse.click(x + 60, y)
  await expect(page.locator('.status')).toContainText('w przestrzeni')
  await page.screenshot({ path: test.info().outputPath('tin.png') })
  const f = await app.save(() => page.getByRole('button', { name: 'GLB' }).click())
  expect(f.bytes.subarray(0, 4).toString()).toBe('glTF')
  expect(f.bytes.length).toBeGreaterThan(50_000)
})

test('widok 3D: chmura punktów i brak wysokości', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await app.loadLayer('grunty.fgb')
  await app.classes()
  await open3d(app)
  await expect(page.getByText('teren jest płaszczyzną')).toBeVisible()
  await page.getByRole('button', { name: 'Mapa 2D' }).click()
  await loadRaster(app, 'chmura.las')
  await page.getByRole('button', { name: 'Pokaż', exact: true }).first().click()
  await page.waitForTimeout(800)
  await open3d(app)
  await expect(scene(app)).toHaveAttribute('data-objects', /^[1-9]\d{2,}$/)
  void file
})

test('GESUT: przewody i studnie z wysokościami z rzędnych, przezroczysty teren', async ({ app, page }) => {
  await app.open({}, App.view(7501200, 5789200, 0.1))
  await app.loadLayer('gesut.gml')
  await page.getByPlaceholder(/Działka, adres/).fill(App.view(7501200, 5789200, 0.1))
  await page.getByPlaceholder(/Działka, adres/).press('Enter')
  await page.waitForTimeout(500)
  await open3d(app)
  await expect(page.getByLabel('Sposób pokazania: gesut.gml')).toContainText('automatycznie (wysokości z danych)')
  await page.getByLabel(/Krycie terenu/).fill('0.4')
  await expect(page.getByText('Krycie terenu: 40%')).toBeVisible()
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: 'Ustawienia' }).click()
  await page.screenshot({ path: test.info().outputPath('gesut.png') })
  // Przewód bez rzędnych zostaje na mapie leżącej na terenie i daje się wskazać.
  await page.getByRole('button', { name: /Z góry/ }).click()
  await page.waitForTimeout(500)
  const [x, y] = await middle(app)
  await page.mouse.click(x, y - 60)
  await expect(page.locator('.props')).toContainText('GES_PrzewodWodociagowy')
})
