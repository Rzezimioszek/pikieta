// Menu podręczne: mapa, obiekty, rysowanie, drzewo warstw, tabela i przytrzymanie palca.
import { App, expect, test } from './app'

const [E, N] = [7501200, 5789200]
const square = (nr: string, a: number, b: number, s: number) => ({
  type: 'Feature',
  properties: { nr },
  geometry: { type: 'Polygon', coordinates: [[[a, b], [a + s, b], [a + s, b + s], [a, b + s], [a, b]].map(([x, y]) => [E + x, N + y])] },
})
const text = JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2178' } }, features: [square('duza', -15, -5, 20), square('mala', -2, -2, 4)] })

async function start(app: App) {
  const { page } = app
  await app.open({}, App.view(E, N, 0.1))
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'dzialki.geojson', mimeType: 'application/json', buffer: Buffer.from(text) })
  await app.classes()
  const box = page.getByPlaceholder(/Działka, adres/)
  await box.fill(App.view(E, N, 0.1))
  await box.press('Enter')
  await page.waitForTimeout(800)
}
const at = (app: App, x: number, y: number) => app.at([E, N], [E + x, N + y], 0.1)

test('mapa i obiekty', async ({ app, page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await start(app)
  const menu = page.getByRole('menu')
  const right = async (x: number, y: number) => page.mouse.click(...(await at(app, x, y)), { button: 'right' })
  const item = (name: string | RegExp) => menu.getByRole('menuitem', { name })

  // Puste miejsce: współrzędne i nowy punkt.
  await right(20, 10)
  await expect(menu).toBeVisible()
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/menu-mapa.png` })
  await item('Kopiuj współrzędne').click()
  await expect(menu).toHaveCount(0)
  const [x, y] = (await page.evaluate(() => navigator.clipboard.readText())).split(' ').map(Number)
  expect(Math.abs(x - N - 10)).toBeLessThan(0.2)
  expect(Math.abs(y - E - 20)).toBeLessThan(0.2)
  await right(20, 10)
  await item('Dodaj tu punkt').click()
  await expect.poll(async () => (await app.project()).points.length).toBe(1)
  await right(20, 10)
  await expect(item('Usuń punkt')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)

  // Dwa obiekty: najpierw wybór, potem menu wybranego.
  await right(0, 0)
  await expect(item(/dzialki\.geojson/)).toHaveCount(2)
  await item(/dzialki\.geojson/).first().click()
  await item('Zaznacz tylko ten').click()
  await expect(page.locator('.tframe footer')).toContainText('zaznaczone: 1')
  // Jeden obiekt: od razu jego czynności; kliknięcie obok zamyka menu.
  await right(-12, 10)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/menu-obiekt.png` })
  await expect(item('Edytuj geometrię')).toBeVisible()
  await page.locator('.brand').click()
  await expect(menu).toHaveCount(0)
  await right(-12, 10)
  await item('Usuń obiekt').click()
  await expect(page.locator('.tframe footer')).toContainText('obiekty: 1')

  // Pomiar od wskazanego miejsca: wystarczy jedno kliknięcie i zakończenie z menu.
  await right(20, -10)
  await item('Mierz odległość stąd').click()
  await page.mouse.move(...(await at(app, 10, -10)))
  await page.mouse.click(...(await at(app, 10, -10)))
  await right(12, 0)
  await item('Zakończ').click()
  await right(12, 0)
  await expect(item('Cofnij wierzchołek')).toBeVisible()
  await item('Gotowe').click()
  await expect(page.locator('.modebar')).toHaveCount(0)
})

test('rysowanie: prawy przycisk nie stawia wierzchołka, menu kończy obiekt', async ({ app, page }) => {
  await start(app)
  await app.tab('Edycja')
  await page.getByRole('toolbar', { name: 'Narzędzia edycji' }).getByRole('button', { name: 'Wielobok' }).click()
  await page.waitForTimeout(300)
  for (const [x, y] of [[10, 5], [25, 5], [25, 15]]) {
    await page.mouse.click(...(await at(app, x, y)))
    await page.waitForTimeout(350)
  }
  await page.mouse.click(...(await at(app, 12, 18)), { button: 'right' })
  await page.getByRole('menuitem', { name: 'Zakończ obiekt' }).click()
  await expect(page.locator('.tframe footer')).toContainText('obiekty: 3')
  await page.mouse.click(...(await at(app, 12, 18)), { button: 'right' })
  await page.getByRole('menuitem', { name: 'Koniec rysowania' }).click()
  await expect(page.getByRole('toolbar', { name: 'Rysowanie obiektu' })).toHaveCount(0)
  // Trójkąt 15 × 10 / 2, bez wierzchołka spod prawego przycisku.
  const { bytes } = await app.save(() => page.getByLabel('Zapisz jako').selectOption('csv'))
  const rings = bytes.toString().split(/\r?\n/).filter((l) => l.includes('POLYGON'))
  expect([...rings.at(-1)!.matchAll(/[\d.]+ [\d.]+/g)]).toHaveLength(4)
})

test('drzewo warstw i tabela', async ({ app, page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await start(app)
  const menu = page.getByRole('menu')
  await (await app.layers()).getByTitle('Pokaż tabelę i właściwości warstwy').click({ button: 'right' })
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/menu-warstwa.png` })
  await menu.getByRole('menuitem', { name: 'Styl' }).click()
  await expect(page.getByRole('tab', { name: 'Styl', exact: true })).toHaveAttribute('aria-selected', 'true')
  const cell = page.locator('.tframe tbody td', { hasText: 'mala' }).last()
  await cell.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Kopiuj wartość' }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('mala')
  await cell.click({ button: 'right' })
  // Klawiatura: strzałki i Enter.
  await expect(menu).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await cell.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Usuń obiekt' }).click()
  await expect(page.locator('.tframe footer')).toContainText('obiekty: 1')
  // Pole tekstowe zachowuje menu przeglądarki.
  await page.getByPlaceholder('Szukaj w atrybutach').click({ button: 'right' })
  await expect(menu).toHaveCount(0)
})

test.describe('dotyk', () => {
  test.use({ viewport: { width: 1280, height: 720 }, hasTouch: true })
  test('przytrzymanie palca otwiera menu, a puszczenie niczego nie wybiera', async ({ app, page, context }) => {
    await start(app)
    const cdp = await context.newCDPSession(page)
    const [x, y] = await at(app, -12, 10)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await page.waitForTimeout(900)
    await expect(page.getByRole('menu')).toBeVisible()
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(500)
    await expect(page.getByRole('menu')).toBeVisible()
    await expect(page.locator('.tframe footer')).toContainText('zaznaczone: 0')
    await page.getByRole('menuitem', { name: 'Atrybuty' }).tap()
    await expect(page.locator('.form')).toBeVisible()
    // Mapa dalej działa: zwykłe dotknięcie zaznacza.
    await expect(page.locator('.tframe footer')).toContainText('zaznaczone: 1')
  })
})
