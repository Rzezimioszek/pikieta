// Powiązania warstw: dołączone pola w tabeli, etykietach i formularzu, lista powiązanych w obie strony, plik projektu.
import { App, expect, test } from './app'

const [E, N] = [7501200, 5789200]
const crs = { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2178' } }
const box = (x: number, properties: object) => ({
  type: 'Feature',
  properties,
  geometry: { type: 'Polygon', coordinates: [[[x, 0], [x + 10, 0], [x + 10, 10], [x, 10], [x, 0]].map(([a, b]) => [E + a, N + b])] },
})
const parcels = JSON.stringify({ type: 'FeatureCollection', crs, features: [box(0, { numer: '12/1', uwagi: 'a' }), box(10, { numer: '12/2', uwagi: 'b' }), box(20, { numer: '13', uwagi: 'c' })] })
const owners = 'dzialka,osoba,udzial\n12/1,Żuk,0.5\n12/1,Lis,0.5\n13,Ącka,1\n99,Nikt,1\n'

async function load(app: App, name: string, body: string) {
  const { page } = app
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(body) })
  await expect(page.locator('strong.title')).toHaveText(name)
  await app.classes()
}

test('dołączone pola i lista powiązanych obiektów', async ({ app, page }) => {
  await app.open({}, App.view(E + 15, N + 5, 0.05))
  await load(app, 'wlasciciele.csv', owners)
  await load(app, 'dzialki.geojson', parcels)
  await page.getByText('Powiązania z innymi warstwami').click()
  const design = page.locator('.design')
  await design.getByLabel('Pole tej warstwy').selectOption('numer')
  await design.getByLabel('Pole drugiej warstwy').selectOption('dzialka')
  await design.getByRole('button', { name: 'Powiąż warstwy' }).click()
  await design.getByRole('checkbox', { name: 'osoba' }).check()
  await expect(design).toContainText('Dopasowane obiekty: 2 z 3.')
  await expect(design).toContainText('wartości się powtarzają (1)')

  // Tabela: nowa kolumna, szukanie po niej.
  const table = page.locator('.tframe')
  await expect(table).toContainText('Ącka')
  await table.getByLabel('Szukaj obiektu').fill('żuk')
  await expect(table).toContainText('widoczne: 1')
  await expect(table).toContainText('12/1')

  // Formularz: dołączone pole do odczytu i obaj właściciele.
  await table.getByText('12/1', { exact: true }).first().click()
  await app.layerTab('Obiekt')
  await expect(page.locator('.form output', { hasText: 'Żuk' })).toBeVisible()
  const related = page.getByRole('region', { name: 'Powiązane: wlasciciele.csv' })
  await expect(related.locator('li')).toHaveCount(2)
  await expect(related).toContainText('Lis')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/powiazania.png` })

  // W drugą stronę: od właściciela do działki.
  await related.getByRole('button', { name: /Lis/ }).click()
  await expect(page.locator('strong.title')).toHaveText('wlasciciele.csv')
  const back = page.getByRole('region', { name: 'Powiązane: dzialki.geojson' })
  await expect(back.locator('li')).toHaveCount(1)

  // Zmiana w tabeli właścicieli od razu widać przy działce.
  const form = page.locator('.form')
  await form.getByLabel('dzialka').fill('12/2')
  await form.getByLabel('dzialka').press('Enter')
  await expect(back).toContainText('12/2')
  await back.locator('li button').click()
  await expect(page.locator('strong.title')).toHaveText('dzialki.geojson')
  await expect(page.locator('.form output', { hasText: 'Lis' })).toBeVisible()

  // Po przeładowaniu i w pliku projektu powiązanie zostaje.
  await page.reload()
  await app.ready()
  await app.openLayer('dzialki.geojson')
  await expect(table).toContainText('Ącka', { timeout: 15_000 })
  const f = await app.save(() => page.keyboard.press('Control+s'))
  const doc = JSON.parse(f.bytes.toString())
  const from = doc.gml.find((l: { name: string }) => l.name === 'dzialki.geojson')
  expect(from.links).toHaveLength(1)
  expect(from.links[0]).toMatchObject({ key: 'numer', to: 'dzialka', fields: ['osoba'], layer: doc.gml.find((l: { name: string }) => l.name === 'wlasciciele.csv').id })
  // Otwarty projekt ma nowe identyfikatory warstw.
  const chooser = page.waitForEvent('filechooser')
  page.once('dialog', (d) => d.accept())
  await page.keyboard.press('Control+o')
  await (await chooser).setFiles({ name: 'p.pikieta', mimeType: 'application/json', buffer: f.bytes })
  await app.toast('Otwarto projekt')
  await app.openLayer('dzialki.geojson')
  await expect(table).toContainText('Ącka', { timeout: 15_000 })
})

test('działki z GML z tabelą CSV: pola w tabeli i w zaznaczaniu', async ({ app, page }) => {
  await app.open({}, App.view(E + 15, N + 5, 0.5))
  await load(app, 'ceny.csv', 'id,cena\n999999_9.0101.12/1,1500\n999999_9.0101.12/2,2500\n')
  await app.loadLayer('egib.gml')
  await expect(page.locator('strong.title')).toHaveText('egib.gml')
  await app.classes()
  await page.getByText('Powiązania z innymi warstwami').click()
  const design = page.locator('.design')
  await design.getByLabel('Klasa obiektów').selectOption('EGB_DzialkaEwidencyjna')
  await design.getByLabel('Pole tej warstwy').selectOption('idDzialki')
  await design.getByLabel('Pole drugiej warstwy').selectOption('id')
  await design.getByRole('button', { name: 'Powiąż warstwy' }).click()
  await design.getByRole('checkbox', { name: 'cena' }).click()
  // GML przechodzi do modułu danych, a powiązanie zostaje rozwinięte.
  await expect(design).toContainText('Dopasowane obiekty: 2 z', { timeout: 20_000 })
  const table = page.locator('.tframe')
  await table.getByLabel('Klasa obiektów').selectOption('EGB_DzialkaEwidencyjna')
  await expect(table).toContainText('2500')
  // Dołączone pole w filtrze zaznaczania.
  await table.getByTitle('Zaznacz po atrybutach').click()
  await expect(page.getByRole('dialog').getByLabel('Pole 1')).toContainText('cena')
})
