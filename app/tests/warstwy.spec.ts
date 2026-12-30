// Warstwa GML: tabela, edycja atrybutów, usuwanie, cofanie, zwalnianie z pamięci, trwałość, walidacja.
import { expect, test, App } from './app'

const xml = async (app: App) => (await app.save(() => app.page.getByRole('button', { name: 'Eksportuj GML' }).click())).bytes.toString('utf8')
/** Środek działki 12/1 w PL-2000/7: wschód, północ. */
const CENTER: [number, number] = [7500850, 5788450]

test.beforeEach(async ({ app }) => {
  await app.open({}, App.view(...CENTER))
  await app.loadLayer('egib.gml')
  await app.classes()
  // Po wczytaniu mapa przybliża się do warstwy; test ma mieć znane położenie.
})

test('klasy, układ i brak błędów walidacji', async ({ app, page }) => {
  expect(await app.classes()).toEqual({
    Obręby: 1,
    Działki: 2,
    'Punkty graniczne': 6,
    Budynki: 1,
    'Kontury użytków': 1,
    'Kontury klasyfikacyjne': 1,
  })
  await expect(page.locator('.result')).toContainText('PL-2000 strefa 7')
})

test('zmiana atrybutu: eksport, cofnięcie, ponowienie, przeładowanie', async ({ app, page }) => {
  await page.getByLabel('Klasa obiektów').selectOption('EGB_DzialkaEwidencyjna')
  await page.getByTitle('Tryb edycji atrybutów').click()
  const input = page.getByLabel(/^numerKW, wiersz 1$/)
  await expect(input).toHaveValue('TE1S/00012345/6')
  await input.fill('TE1S/00099999/9')
  await input.press('Enter')
  await expect.poll(() => xml(app)).toContain('TE1S/00099999/9')
  await page.getByRole('button', { name: 'Cofnij' }).first().click()
  await app.toast(/Cofnięto/)
  expect(await xml(app)).toContain('TE1S/00012345/6')
  await page.getByRole('button', { name: 'Ponów' }).first().click()
  await app.toast(/Ponowiono/)
  await app.reload()
  await app.openLayer('egib.gml')
  await app.classes()
  expect(await xml(app)).toContain('TE1S/00099999/9')
})

test('zwolnienie z pamięci i ponowne wczytanie', async ({ app, page }) => {
  await page.getByRole('button', { name: 'Zwolnij z pamięci', exact: true }).last().click()
  await expect(page.getByText('Warstwa jest zwolniona z pamięci')).toBeVisible()
  await app.reload()
  await app.openLayer('egib.gml')
  await page.getByRole('button', { name: 'Wczytaj do pamięci', exact: true }).last().click()
  expect(Object.values(await app.classes()).reduce((a, b) => a + b)).toBe(12)
})

test('punkty graniczne do projektu i kontrola działek', async ({ app, page }) => {
  await page.getByRole('button', { name: /Punkty graniczne → projekt/ }).click()
  expect((await app.project()).points).toHaveLength(6)
  await page.getByRole('tab', { name: /Kontrola/ }).click()
  await page.getByRole('button', { name: 'Sprawdź', exact: true }).click()
  await expect(page.locator('.calc')).toContainText(/Nakładanie|nakładan/)
})

test('eksport DXF ma warstwy klas', async ({ app, page }) => {
  const dxf = (await app.save(() => page.locator('.calc').getByRole('button', { name: 'DXF', exact: true }).click())).bytes.toString('latin1')
  expect(dxf).toMatch(/DZIALK/i)
  expect(dxf).toContain('12/1')
})

test('wczytanie następnej warstwy nie buduje poprzednich od nowa', async ({ app, page }) => {
  await page.addInitScript(() => localStorage.setItem('pikieta.debug', '1'))
  let built = 0
  page.on('console', (m) => (built += Number(m.text().includes('GPU: bufory warstwy'))))
  await app.open()
  // Pierwszą warstwę (EGiB) wczytuje początek każdego testu.
  await expect.poll(() => built).toBe(1)
  await app.loadLayer('dzialki.geojson')
  await expect.poll(() => built).toBe(2)
  await app.loadLayer('dzialki.kml')
  await expect(page.locator('strong.title')).toHaveText(/dzialki.*kml/)
  await expect.poll(() => built).toBe(3)
  await page.waitForTimeout(500)
  expect(built).toBe(3)
})
