// Mapa na komputerze: przesuwanie bez wcześniejszego kliknięcia, narzędzia, pomiar, edycja geometrii, wskazywanie punktu.
import { App, expect, test } from './app'

const C: [number, number] = [7500850, 5788450]
const POINTS = [
  { id: '1', x: 5788450, y: 7500850, h: null, code: '' },
  { id: '2', x: 5788450, y: 7500950, h: null, code: '' },
]
const selected = (page: import('@playwright/test').Page) =>
  page.locator('.tabledock tr.selected').evaluateAll((r) => r.map((x) => (x.querySelector('td:nth-child(2) input') as HTMLInputElement)?.value ?? x.querySelector('td:nth-child(2)')!.textContent!.trim()))
/** Pojedyncze kliknięcie: mapa czeka 250 ms na ewentualne drugie. */
async function click(page: import('@playwright/test').Page, p: [number, number], modifiers: 'Control'[] = []) {
  for (const m of modifiers) await page.keyboard.down(m)
  await page.mouse.click(...p)
  for (const m of modifiers) await page.keyboard.up(m)
  await page.waitForTimeout(400)
}

test('przeciąganie i kółko działają bez wcześniejszego kliknięcia mapy', async ({ app, page }) => {
  await app.open({ points: POINTS }, App.view(...C))
  await page.waitForTimeout(300)
  const [x, y] = await app.at(C, C)
  await page.mouse.move(x, y + 80)
  await page.mouse.down()
  await page.mouse.move(x + 50, y + 100, { steps: 8 })
  await page.mouse.move(x + 100, y + 80, { steps: 8 })
  await page.waitForTimeout(200)
  await page.mouse.up()
  await page.waitForTimeout(400)
  // Punkt 1 przesunął się razem z mapą o 100 px (pierwszy krok ruchu OpenLayers pomija).
  await page.getByRole('button', { name: 'Zaznacz', exact: true }).click()
  await click(page, [x + 93, y])
  expect(await selected(page)).toEqual(['1'])
  await page.locator('.ol-scale-text, .ol-scale-step-text').first().waitFor({ state: 'attached' })
  const scale = () => page.locator('.ol-scale-bar').textContent()
  const before = await scale()
  await page.getByPlaceholder(/Działka, adres/).focus()
  await page.mouse.move(x, y)
  await page.mouse.wheel(0, -400)
  await expect.poll(scale).not.toBe(before)
})

test('narzędzia Przesuń, Zaznacz: mysz i Ctrl', async ({ app, page }) => {
  await app.open({ points: POINTS }, App.view(...C))
  await page.waitForTimeout(300)
  const [a, b, empty] = [await app.at(C, C), await app.at(C, [7500950, 5788450]), await app.at(C, [7500900, 5788520])]
  const tools = page.getByRole('group', { name: 'Działanie kliknięcia na mapie' })
  await tools.getByRole('button', { name: 'Przesuń' }).click()
  await click(page, a)
  expect(await selected(page)).toEqual([])
  await tools.getByRole('button', { name: 'Zaznacz' }).click()
  await click(page, a)
  expect(await selected(page)).toEqual(['1'])
  await click(page, b)
  expect(await selected(page)).toEqual(['2'])
  await click(page, a, ['Control'])
  expect(await selected(page)).toEqual(['1', '2'])
  await click(page, empty)
  expect(await selected(page)).toEqual([])
  expect((await app.ui()).mapTool).toBe('select')
})

test('wskazanie punktu na mapie trafia do pola obliczenia', async ({ app, page }) => {
  await app.open({ points: POINTS, calcs: [{ type: 'lineInt', data: { a: '', b: '', c: '', d: '', id: '' } }], ui: { sidebar: false } }, App.view(...C))
  await page.waitForTimeout(300)
  await page.locator('.calc [data-pick]').first().click()
  await click(page, await app.at(C, C))
  expect((await app.project()).calcs[0].data.a).toBe('1')
})

test('pomiar odległości i powierzchni', async ({ app, page }) => {
  await app.open({}, App.view(...C))
  await app.tab('Mapa')
  await page.getByRole('button', { name: 'Odległość', exact: true }).click()
  await expect(page.locator('.modebar')).toBeVisible()
  await page.mouse.click(...(await app.at(C, C)))
  await page.waitForTimeout(350)
  await page.mouse.dblclick(...(await app.at(C, [7500950, 5788450])))
  await page.keyboard.press('Escape')
  await expect(page.locator('.modebar')).toHaveCount(0)
})

test('edycja geometrii działki: przeciągnięcie wierzchołka i cofnięcie', async ({ app, page }) => {
  await app.open({}, App.view(...C))
  await app.loadLayer('dzialki.geojson')
  await app.classes()
  const out = async () => (await app.save(() => page.getByRole('button', { name: 'Eksportuj GML' }).click())).bytes.toString('utf8')
  const before = await out()
  // Okno „Pokaż” przybliża do warstwy; odnośnik w wyszukiwarce ustawia znane położenie.
  const search = page.getByPlaceholder(/Działka, adres/)
  await search.fill(App.view(...C, 0.5))
  await search.press('Enter')
  await page.waitForTimeout(600)
  await click(page, await app.at(C, C, 0.5))
  await page.getByRole('button', { name: 'Edytuj geometrię' }).click()
  await expect(page.getByRole('toolbar', { name: 'Edycja geometrii' })).toBeVisible()
  const v = await app.at(C, [7500800, 5788400], 0.5)
  await page.mouse.move(...v)
  await page.mouse.down()
  await page.mouse.move(v[0] - 20, v[1] + 10, { steps: 6 })
  await page.mouse.up()
  // Zmiana trafia do silnika w tle; stan warstwy mówi, że już tam jest.
  await app.layerTab('Warstwa')
  await expect(page.locator('.result')).toContainText('zmiany niezapisane w pliku')
  expect(await out()).not.toBe(before)
  await page.keyboard.press('Control+z')
  await app.toast(/Cofnięto/)
  expect(await out()).toContain('5788400')
})

test('odnośnik do widoku ustawia położenie i nakładki', async ({ app }) => {
  await app.open({}, `?widok=7500000,5790000,2,2178&podklad=orto&warstwy=kieg`)
  const ui = await app.ui()
  expect(ui.basemap).toBe('orto')
  expect(ui.layers.map((l: { id: string }) => l.id)).toContain('kieg')
})

test('kilka obiektów pod kliknięciem: lista do wyboru, jeden od razu', async ({ app, page }) => {
  const sq = (e: number, n: number, s: number) => [[[e, n], [e + s, n], [e + s, n + s], [e, n + s], [e, n]]]
  const feature = (nazwa: string, ring: number[][][]) => ({ type: 'Feature', properties: { nazwa }, geometry: { type: 'Polygon', coordinates: ring } })
  const fc = { type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:2178' } }, features: [feature('duzy', sq(7500000, 5788000, 100)), feature('maly', sq(7500040, 5788040, 20))] }
  await app.open({ crs: 'EPSG:2178' }, App.view(7500050, 5788050, 0.5))
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'nakladki.geojson', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fc)) })
  expect(await app.classes()).toEqual({ nakladki: 2 })
  const box = page.getByPlaceholder(/Działka, adres/)
  await box.fill(App.view(7500050, 5788050, 0.5))
  await box.press('Enter')
  await page.waitForTimeout(600)

  // W środku małego kwadratu leżą oba: najpierw lista, wybór pokazuje atrybuty w karcie „Obiekt”.
  await page.mouse.click(...(await app.at([7500050, 5788050], [7500050, 5788050], 0.5)))
  const list = page.locator('.choose button')
  await expect(page.getByRole('heading', { name: 'Który obiekt?' })).toBeVisible()
  await expect(list).toHaveCount(2)
  await list.filter({ hasText: /./ }).nth(1).click()
  await expect(page.getByRole('tab', { name: /^Obiekt/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByLabel('nazwa', { exact: true })).toHaveValue(/duzy|maly/)

  // Poza małym kwadratem tylko duży: od razu jego atrybuty, bez listy.
  await page.mouse.click(...(await app.at([7500050, 5788050], [7500010, 5788010], 0.5)))
  await expect(page.getByLabel('nazwa', { exact: true })).toHaveValue('duzy')
  await expect(list).toHaveCount(0)
})
