// Zasady pól: lista, wymagane, zakres, wartości początkowe, kontrola obiektów i odczyt z QML.
import { App, expect, test } from './app'

const [E, N] = [7501200, 5789200]
const crs = { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2178' } }
const box = (x: number, properties: object) => ({
  type: 'Feature',
  properties,
  geometry: { type: 'Polygon', coordinates: [[[x, 0], [x + 10, 0], [x + 10, 10], [x, 10], [x, 0]].map(([a, b]) => [E + a, N + b])] },
})
const layer = JSON.stringify({ type: 'FeatureCollection', crs, features: [box(0, { rodzaj: 'R', pietra: 2, uwagi: 'a' }), box(10, { rodzaj: 'X', pietra: 90, uwagi: null }), box(20, { rodzaj: 'Ł', pietra: 1, uwagi: 'b' })] })

async function start(app: App) {
  const { page } = app
  await app.open({}, App.view(E + 15, N + 5, 0.05))
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'budynki.geojson', mimeType: 'application/json', buffer: Buffer.from(layer) })
  await expect(page.locator('strong.title')).toHaveText('budynki.geojson')
  await app.classes()
  await page.getByText('Formularz i zasady pól').click()
}

test('zasady w formularzu i tabeli, kontrola, wartości początkowe, przeładowanie', async ({ app, page }) => {
  await start(app)
  const design = page.locator('.design')
  await design.getByRole('button', { name: /^rodzaj/ }).click()
  await design.getByLabel('Podpis').fill('Rodzaj użytku')
  await design.getByLabel('wymagane').check()
  await design.getByLabel('Wartość nowego obiektu').fill('R')
  await design.getByLabel(/Lista wartości/).fill('R; grunty orne\nŁ; łąki')
  await design.getByLabel(/Lista wartości/).blur()
  await expect(design.getByRole('button', { name: /^rodzaj/ })).toContainText('wymagane · lista: 2 · = R')
  await design.getByRole('button', { name: /^pietra/ }).click()
  await design.getByLabel('Do', { exact: true }).fill('60')
  await design.getByLabel('Do', { exact: true }).press('Enter')

  await design.getByRole('button', { name: 'Sprawdź obiekty' }).click()
  await app.toast('Niezgodne z zasadami: 1 z 3')

  // Zaznaczony jest niezgodny obiekt; formularz mówi, co jest nie tak.
  await page.getByRole('tab', { name: /^Obiekt/ }).click()
  const form = page.locator('.form')
  await expect(form).toContainText('wartości „X” nie ma na liście')
  await form.getByLabel(/Rodzaj użytku/).selectOption({ label: 'łąki' })
  await expect(form).not.toContainText('nie ma na liście')
  await form.getByLabel(/pietra/).fill('70')
  await form.getByLabel(/pietra/).press('Enter')
  await expect(form).toContainText('najwięcej 60')
  await form.getByLabel(/pietra/).fill('7')
  await form.getByLabel(/pietra/).press('Enter')
  await expect(form.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('.tframe')).toContainText('7')

  // Tabela też pilnuje listy.
  await page.getByTitle('Tryb edycji atrybutów').click()
  const cell = page.locator('.tframe').getByLabel('rodzaj, wiersz 1')
  await cell.fill('Z')
  await cell.press('Enter')
  await app.toast(/Pole rodzaj: wartości „Z” nie ma na liście/)

  // Narysowany obiekt dostaje wartości początkowe; jedno cofnięcie usuwa go w całości.
  await page.getByRole('tab', { name: 'Warstwa', exact: true }).click()
  const search = page.getByPlaceholder(/Działka, adres/)
  await search.fill(App.view(E + 15, N + 5, 0.05))
  await search.press('Enter')
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: 'Rysuj obiekty' }).click()
  for (const [x, y] of [[2, -1], [8, -1], [8, -3]]) await page.mouse.click(...(await app.at([E + 15, N + 5], [E + x, N + y], 0.05)))
  await page.mouse.dblclick(...(await app.at([E + 15, N + 5], [E + 2, N - 3], 0.05)))
  await page.keyboard.press('Escape')
  await expect.poll(async () => Object.values(await app.classes())[0]).toBe(4)
  await expect(page.locator('.tframe').getByLabel('rodzaj, wiersz 4')).toHaveValue('R')
  await page.locator('.map').focus()
  await page.keyboard.press('Control+z')
  await expect.poll(async () => Object.values(await app.classes())[0]).toBe(3)

  await app.reload()
  await app.openLayer('budynki.geojson')
  await page.getByRole('tab', { name: 'Warstwa', exact: true }).click()
  await page.getByText('Formularz i zasady pól').click()
  await expect(design.getByRole('button', { name: /^rodzaj/ })).toContainText('lista: 2')
})

test('zasady z pliku QML', async ({ app, page }) => {
  await start(app)
  const qml = `<qgis><fieldConfiguration>
    <field name="rodzaj"><editWidget type="ValueMap"><config><Option type="Map"><Option name="map" type="List">
      <Option type="Map"><Option name="orne" value="R" type="QString"/></Option><Option type="Map"><Option name="łąki" value="Ł" type="QString"/></Option>
    </Option></Option></config></editWidget></field>
    <field name="pietra"><editWidget type="Range"><config><Option type="Map"><Option name="Min" value="1" type="int"/><Option name="Max" value="60" type="int"/></Option></config></editWidget></field>
  </fieldConfiguration><aliases><alias field="uwagi" name="Uwagi z terenu"/></aliases>
  <constraints><constraint field="uwagi" notnull_strength="1"/></constraints><defaults><default field="uwagi" expression="'brak'"/><default field="pietra" expression="$id"/></defaults></qgis>`
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Z pliku QML' }).click()
  await (await chooser).setFiles({ name: 'a.qml', mimeType: 'text/xml', buffer: Buffer.from(qml) })
  await app.toast(/Wczytano zasady pól/)
  const design = page.locator('.design')
  await expect(design.getByRole('button', { name: /^rodzaj/ })).toContainText('lista: 2')
  await expect(design.getByRole('button', { name: /^pietra/ })).toContainText('1–60')
  await expect(design.getByRole('button', { name: /^uwagi/ })).toContainText('wymagane · = brak')
})
