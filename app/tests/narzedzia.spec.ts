// Interfejs mapy: zmiana układu z plakietki, przycisk 3D, szerokie okna, identyfikacja wielu obiektów, pasek edycji.
import { readFileSync } from 'node:fs'
import { App, expect, test } from './app'

const CASES = JSON.parse(readFileSync(new URL('./data/calcs.json', import.meta.url), 'utf8'))

const [E, N] = [7501200, 5789200]
const crs = { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2178' } }
const square = (nr: string, x: number, y: number) => ({
  type: 'Feature',
  properties: { nr },
  geometry: { type: 'Polygon', coordinates: [[[x, y], [x + 10, y], [x + 10, y + 10], [x, y + 10], [x, y]].map(([a, b]) => [E + a, N + b])] },
})
async function load(app: App, name: string, features: object[]) {
  await app.tab('Projekt')
  const chooser = app.page.waitForEvent('filechooser')
  await app.page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ type: 'FeatureCollection', crs, features })) })
  await expect(app.page.locator('strong.title')).toHaveText(name)
}
async function view(app: App) {
  const box = app.page.getByPlaceholder(/Działka, adres/)
  await box.fill(App.view(E, N, 0.05))
  await box.press('Enter')
  await app.page.waitForTimeout(800)
}
const at = (app: App, x: number, y: number) => app.at([E, N], [E + x, N + y], 0.05)

test('układ projektu z plakietki i widok 3D z paska narzędzi mapy', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2178' })
  const badge = page.locator('label.crs select')
  await badge.selectOption('EPSG:2180')
  await expect.poll(async () => (await app.project()).crs).toBe('EPSG:2180')
  await page.getByRole('button', { name: '3D', exact: true }).click()
  await expect(page.locator('.scene')).toBeVisible()
  await page.getByRole('button', { name: 'Mapa 2D' }).click()
})

test('okno narzędzia poszerza się na mapę i tabelę', async ({ app, page }) => {
  const c = CASES.azymut
  await app.open({ points: c.points, calcs: [{ type: c.type, data: c.data }] })
  const win = page.locator('.window')
  const narrow = (await win.boundingBox())!.width
  await page.getByRole('button', { name: 'Poszerz okno na mapę i tabelę' }).click()
  await expect.poll(async () => (await win.boundingBox())!.width).toBeGreaterThan(narrow + 200)
  await page.getByRole('button', { name: 'Zwęź okno' }).click()
  await expect.poll(async () => (await win.boundingBox())!.width).toBe(narrow)
})

test('identyfikacja: wszystkie obiekty widocznych warstw w klikniętym miejscu', async ({ app, page }) => {
  await app.open({}, App.view(E, N, 0.05))
  await load(app, 'dolne.geojson', [square('1', -5, -5)])
  await load(app, 'gorne.geojson', [square('2', -3, -3), square('3', 20, 20)])
  await page.getByTitle(/Zakres informacji:/).click()
  await page.getByRole('menuitemradio', { name: 'wszystkie widoczne warstwy' }).click()
  const panel = page.locator('.identify')
  await expect(async () => {
    await view(app)
    await page.mouse.click(...(await at(app, 0, 0)))
    await expect(panel).toContainText('obiekty: 2', { timeout: 1500 })
  }).toPass()
  await expect(panel).toContainText('dolne.geojson')
  await expect(panel).toContainText('gorne.geojson')
  // Obiekt z listy daje się zaznaczyć i pokazać.
  await panel.getByRole('button', { name: 'Pokaż' }).first().click()
  await expect(page.locator('.tabledock')).toContainText('zaznaczone: 1')
  // Zakres zmienia się także w oknie informacji.
  await page.locator('.identify .scope select').selectOption('all')
  await page.mouse.click(...(await at(app, 0, 0)))
  await expect(panel).toContainText('obiekty: 2')
  await page.locator('.identify .scope select').selectOption('top')
})

test('pasek edycji: przesunięcie całego obiektu, przyciąganie i usunięcie', async ({ app, page }) => {
  await app.open({}, App.view(E, N, 0.05))
  await load(app, 'kwadrat.geojson', [square('1', -5, -5)])
  // Obiekty pojawiają się na mapie chwilę po wczytaniu, a mapa przybliża się wtedy do warstwy.
  await expect(async () => {
    await view(app)
    await page.mouse.click(...(await at(app, 0, 0)))
    await expect(page.getByRole('button', { name: 'Edytuj geometrię' })).toBeVisible({ timeout: 1000 })
  }).toPass()
  await page.getByRole('button', { name: 'Edytuj geometrię' }).click()
  const line = page.getByRole('toolbar', { name: 'Edycja geometrii' })
  await expect(line).toBeVisible()
  // Narzędzia otwierają się same na karcie wstążki.
  const bar = page.getByRole('toolbar', { name: 'Narzędzia edycji' })
  await expect(page.getByRole('tab', { name: 'Edycja' })).toHaveAttribute('aria-selected', 'true')
  await bar.getByRole('button', { name: 'Przyciąganie' }).click()
  await expect(bar.getByRole('button', { name: 'Przyciąganie' })).toHaveAttribute('aria-pressed', 'false')
  await bar.getByRole('button', { name: 'Przesuń obiekt' }).click()
  await page.mouse.move(...(await at(app, 0, 0)))
  await page.mouse.down()
  await page.mouse.move(...(await at(app, 4, 3)), { steps: 6 })
  await page.mouse.up()
  await app.layerTab('Warstwa')
  await expect(page.getByText('zmiany niezapisane').first()).toBeVisible()
  await bar.getByRole('button', { name: 'Usuń obiekt' }).click()
  await expect(line).toHaveCount(0)
  // Usunięty ostatni obiekt nie zostaje w tabeli.
  await expect(page.locator('.tabledock')).not.toContainText('wielobok')
})
