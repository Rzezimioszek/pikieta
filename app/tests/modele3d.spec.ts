// Modele 3D z teksturami, chmura PLY i powierzchnia LandXML.
import type { Page } from '@playwright/test'
import { App, expect, test } from './app'

const [E, N] = [637240, 486760]
const VIEW = App.view(E, N, 0.5, 2180)
test.slow()

async function model(app: App, ...names: string[]) {
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Model 3D' }).click(), ...names)
  await expect(app.page.locator('strong.title')).toHaveText(names[0])
}
/** Kolor w punkcie okna. */
async function color(page: Page, x: number, y: number): Promise<number[]> {
  const shot = await page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 } })
  return page.evaluate(async (src) => {
    const img = new Image()
    img.src = src
    await img.decode()
    const g = document.createElement('canvas').getContext('2d')!
    g.drawImage(img, 0, 0)
    return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  }, `data:image/png;base64,${shot.toString('base64')}`)
}
const green = (c: number[]) => c[1] > 120 && c[0] < 90 && c[2] < 90
const red = (c: number[]) => c[0] > 120 && c[1] < 90 && c[2] < 90
/** Środek pola i odstęp w metrach na północ i południe od środka mapy. */
async function sides(page: Page, selector: string, meters: number) {
  const b = (await page.locator(selector).first().boundingBox())!
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2]
  return { north: () => color(page, x + 25, y - meters * 2), south: () => color(page, x + 25, y + meters * 2) }
}

test('OBJ z teksturą: widok z góry, wysokości, widok 3D i ortofotomapa', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', points: [{ id: '1', x: N, y: E, h: null, code: '' }] }, VIEW)
  await model(app, 'model.obj', 'model.mtl', 'foto.png')
  await expect(page.locator('.raster')).toContainText('tekstury: 1')
  const map = await sides(page, '.map', 25)
  await expect.poll(async () => green(await map.north())).toBe(true)
  await expect.poll(async () => red(await map.south())).toBe(true)
  // Wysokość punktu z powierzchni modelu.
  await page.getByTitle(/Wysokość H z rastra/).click()
  await expect.poll(async () => (await app.project()).points[0].h).toBe(120)

  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Widok 3D', exact: true }).click()
  await expect(page.locator('.scene')).toHaveAttribute('data-built', /[1-9]/, { timeout: 40_000 })
  await page.getByRole('button', { name: /Z góry/ }).click()
  // Obraz mapy na terenie też pokazuje model, więc zostaje sam model.
  await page.getByLabel('Mapa na terenie').uncheck()
  await page.waitForTimeout(800)
  await page.screenshot({ path: test.info().outputPath('model.png') })
  const scene = await sides(page, '.scene canvas', 15)
  expect(green(await scene.north()), String(await scene.north())).toBe(true)
  expect(red(await scene.south()), String(await scene.south())).toBe(true)
  await page.getByRole('button', { name: 'Mapa 2D' }).click()

  await page.getByLabel('Operacja').selectOption({ label: 'Ortofotomapa z modelu' })
  await page.getByLabel('Komórka [m]').fill('0.5')
  await page.getByRole('button', { name: 'Wykonaj' }).click()
  await app.toast(/Ortofotomapa z modelu: gotowe/)
})

test('GLB w układzie lokalnym staje na środku mapy i daje się przesunąć', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await model(app, 'lokalny.glb')
  const [x, y] = [page.getByLabel('X', { exact: true }), page.getByLabel('Y', { exact: true })]
  await expect.poll(async () => Math.abs(Number(await x.inputValue()) + 20 - N)).toBeLessThan(1)
  await expect.poll(async () => Math.abs(Number(await y.inputValue()) + 20 - E)).toBeLessThan(1)
  const map = await sides(page, '.map', 12)
  await expect.poll(async () => green(await map.north())).toBe(true)
  await expect.poll(async () => red(await map.south())).toBe(true)
  // Przesunięty o 20 m na północ: w dawnej zielonej części jest czerwona.
  await x.fill(String(Number(await x.inputValue()) + 20))
  await x.press('Enter')
  await expect.poll(async () => red(await map.north())).toBe(true)
  // Bez materiałów nie ma modelu.
  await app.pick(() => page.locator('section.layers').getByRole('button', { name: 'Model 3D' }).click(), 'model.mtl')
  await app.toast(/nie ma modelu/)
})

test('chmura PLY bez barw i klas jest kolorowana wysokością', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Wczytaj raster albo chmurę punktów z pliku' }).click(), 'skan.ply')
  await expect(page.locator('strong.title')).toHaveText('skan.ply')
  await expect(page.locator('.raster')).toContainText('400 punktów')
  await expect(page.getByLabel('Kolor')).toHaveValue('height')
  await page.getByRole('button', { name: 'Wykonaj' }).click()
  await app.toast(/Model wysokościowy z punktów: gotowe/)
})

test('LandXML: powierzchnia jako warstwa i zapis z powrotem', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await app.loadLayer('teren.xml')
  expect(await app.classes()).toEqual({ powierzchnie: 1 })
  const { name, bytes } = await app.save(() => page.getByLabel('Zapisz jako').selectOption('landxml'))
  expect(name).toBe('teren.xml')
  const text = bytes.toString()
  expect(text.match(/<P id=/g)).toHaveLength(4)
  expect(text).toContain('486800.0000 637280.0000 108.0000')
})

test('skan w układzie lokalnym: wpasowanie na punkty z listy, wskazanie na mapie i zapis', async ({ app, page }) => {
  // Skaner obrócony o 100 g w prawo: E = 637230 + y, N = 486780 − x, H = 100 + z.
  const local: [string, number, number, number][] = [
    ['T1', 0, 0, 1],
    ['T2', 40, 0, 1],
    ['T3', 40, 30, 1],
    ['T4', 0, 30, 1],
    ['M', 30.5, 10.5, 4],
  ]
  const points = local.map(([id, x, y, z]) => ({ id, x: 486780 - x, y: 637230 + y, h: 100 + z, code: '' }))
  points[3].x += 0.2
  await app.open({ crs: 'EPSG:2178', points }, App.view(637240, 486760, 0.1, 2178))
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Wczytaj raster albo chmurę punktów z pliku' }).click(), 'skaner.ply')
  await app.toast(/układ lokalny/)
  await expect(page.locator('strong.title')).toHaveText('skaner.ply')
  // Układ projektu, środek mapy.
  await expect(page.getByLabel('Układ: skaner.ply')).toHaveValue('EPSG:2178')
  const [x, y] = [page.getByLabel('X', { exact: true }), page.getByLabel('Y', { exact: true })]
  await expect.poll(async () => Math.abs(Number(await x.inputValue()) + 15 - 486760)).toBeLessThan(1)
  await expect.poll(async () => Math.abs(Number(await y.inputValue()) + 20 - 637240)).toBeLessThan(1)

  await page.getByRole('button', { name: 'Wklej listę' }).click()
  await page.getByLabel(/nr x y z/).fill(local.slice(0, 4).map((r) => r.join(' ')).join('\n'))
  await page.getByRole('button', { name: 'Wczytaj listę' }).click()
  const pairs = page.locator('.pair')
  await expect(pairs).toHaveCount(4)
  await expect(page.locator('.pairs dl')).toContainText('Najbardziej odstajeT4: 200 mm')
  await expect(page.locator('.pair.bad')).toHaveCount(1)
  // Bez błędnego punktu wpasowanie jest dokładne.
  await page.getByLabel('Użyj pary 4').uncheck()
  await expect(page.locator('.pairs dl')).toContainText('Błąd średni położenia0 mm')
  await expect(page.locator('.pairs dl')).toContainText('100.0000 g')
  await page.getByRole('button', { name: 'Wpasuj', exact: true }).click()
  await app.toast(/wpasowano na 3 pkt/)
  await expect(x).toHaveValue('486780')
  await expect(y).toHaveValue('637230')
  await expect(page.getByLabel('H', { exact: true })).toHaveValue('100')

  // Punkt pliku wskazany na mapie: maszt stoi tam, gdzie punkt M.
  await page.getByRole('button', { name: 'Dodaj punkt' }).click()
  await pairs.nth(4).getByRole('combobox', { name: 'Punkt projektu' }).fill('M')
  await pairs.nth(4).getByTitle(/Wskaż punkt pliku/).click()
  await expect(page.locator('.map')).toBeVisible()
  await page.mouse.click(...(await app.at([637240, 486760], [637240.5, 486749.5], 0.1)))
  await expect(pairs.nth(4).getByLabel('W pliku: x y z')).toHaveValue('30.5 10.5 4')
  await expect(page.locator('.pairs dl')).toContainText('Błąd średni położenia0 mm')

  // To samo w widoku 3D: kliknięty punkt trafia we współrzędne pliku.
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Widok 3D', exact: true }).click()
  await expect(page.locator('.scene')).toHaveAttribute('data-built', /[1-9]/, { timeout: 40_000 })
  await page.getByRole('button', { name: /Z góry/ }).click()
  await page.waitForTimeout(800)
  await pairs.nth(0).getByTitle(/Wskaż punkt pliku/).click()
  await expect(page.locator('.scene .status')).toContainText('Kliknij punkt warstwy skaner.ply')
  const b = (await page.locator('.scene canvas').first().boundingBox())!
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  const input = pairs.nth(0).getByLabel('W pliku: x y z')
  await expect(input).not.toHaveValue('0 0 1')
  const [px, py, pz] = (await input.inputValue()).split(' ').map(Number)
  expect(Math.hypot(px - 20, py - 10)).toBeLessThan(2)
  expect(pz).toBeCloseTo(1, 2)
  await page.getByRole('button', { name: 'Mapa 2D' }).click()

  await page.getByLabel('Operacja').selectOption({ label: 'Zapis chmury do LAZ' })
  const { name, bytes } = await app.save(() => page.getByRole('button', { name: 'Wykonaj' }).click())
  expect(name).toBe('skaner_2178.laz')
  expect(bytes.subarray(0, 4).toString()).toBe('LASF')
  // Zasięg X w nagłówku LAS: maksimum i minimum.
  expect(bytes.readDoubleLE(179)).toBeCloseTo(637260, 2)
  expect(bytes.readDoubleLE(187)).toBeCloseTo(637230, 2)
})
