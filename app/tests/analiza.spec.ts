// Narzędzia analizy: formularz z rejestru, wynik jako warstwa, historia i ponowienie. Liczby jak w QGIS
// (`crates/pikieta-tools/tests/data/wzor.json`).
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { App, expect, test } from './app'

const WANT = JSON.parse(readFileSync(fileURLToPath(new URL('../../crates/pikieta-tools/tests/data/wzor.json', import.meta.url)), 'utf8'))
const VIEW = App.view(637240, 486760, 1, 2180)
const RESULT = { timeout: 20_000 }
// Moduł narzędzi (5 MB) kompiluje się w każdym teście od nowa.
test.slow()

async function start(app: App, ...layers: string[]) {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  for (const l of layers) {
    await app.loadLayer(l)
    await expect(app.page.locator('strong.title')).toHaveText(l)
    await app.classes()
  }
}
async function open(app: App, name: string) {
  await app.tab('Analiza')
  await app.page.locator('#ribbon-panel').getByRole('button', { name: 'Wszystkie', exact: true }).click()
  await app.page.getByLabel('Szukaj narzędzia').fill(name)
  await app.page.locator('.analysis button.item').first().click()
  await expect(app.page.locator('.analysis h3')).toHaveText(name)
}

test('działki w strefie 50 m od gazociągu z powierzchnią', async ({ app, page }) => {
  await start(app, 'grunty.fgb', 'gaz.fgb')
  const t = page.locator('.analysis')
  const run = () => t.getByRole('button', { name: 'Wykonaj' }).click()

  await open(app, 'Bufor')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'gaz.fgb' })
  await t.getByLabel('Odległość [m]').fill('50')
  await t.getByLabel('Odcinków na ćwierć okręgu').fill('64')
  await t.getByLabel('Połącz w jeden obszar').check()
  await run()
  await expect(t.getByRole('status')).toContainText('Gotowe: gaz_bufor', RESULT)

  await open(app, 'Przycięcie')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty.fgb' })
  await t.getByRole('combobox', { name: 'Warstwa obszaru', exact: true }).selectOption({ label: 'gaz_bufor' })
  await run()
  await expect(t.getByRole('status')).toContainText(`obiektów: ${WANT.wybierz_odleglosc.length}`, RESULT)

  await open(app, 'Powierzchnia i długość')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty_przytnij' })
  await run()
  await expect(t.getByRole('status')).toContainText('grunty_przytnij_pomiary', RESULT)
  await t.getByRole('button', { name: 'Pokaż warstwę' }).click()
  await expect(page.locator('strong.title')).toHaveText('grunty_przytnij_pomiary')
  expect(await app.classes()).toEqual({ grunty_przytnij_pomiary: WANT.wybierz_odleglosc.length })
  await expect(page.locator('.tframe').getByRole('columnheader', { name: 'pow_m2' })).toBeVisible()

  // Historia pamięta wszystkie trzy kroki, także po przeładowaniu; ponowienie daje nową warstwę.
  await app.reload()
  await app.openLayer('grunty_przytnij_pomiary')
  await app.classes()
  await app.tab('Analiza')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Historia', exact: true }).click()
  await expect(t.locator('.log li')).toHaveCount(3)
  const first = t.locator('.log li').last()
  await expect(first).toContainText('Odległość [m]: 50; Połącz w jeden obszar: tak')
  await first.getByRole('button', { name: 'Ponów' }).click()
  await app.toast(/Bufor: gotowe, warstwa gaz_bufor/)
  await expect(t.locator('.log li')).toHaveCount(4)
  await first.getByRole('button', { name: 'Zmień parametry' }).click()
  await expect(t.getByLabel('Odległość [m]')).toHaveValue('50')
})

test('tylko zaznaczone, błędy w formularzu, pola drugiej warstwy', async ({ app, page }) => {
  await start(app, 'grunty.fgb', 'gaz.fgb')
  const t = page.locator('.analysis')
  await page.getByRole('tab', { name: 'grunty.fgb' }).click()
  await page.locator('tbody tr:not(.spacer)').nth(0).locator('td').first().click()
  await open(app, 'Centroidy')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty.fgb' })
  await t.getByLabel('tylko zaznaczone (1)').check()
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('obiektów: 1,', RESULT)

  await open(app, 'Bufor')
  await t.getByLabel('Odległość [m]').fill('abc')
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('alert')).toHaveText('Odległość [m]: to nie jest liczba.')

  await open(app, 'Wybór po położeniu')
  await expect(t.getByLabel('Odległość [m]')).toHaveCount(0)
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty.fgb' })
  await t.getByRole('combobox', { name: 'Druga warstwa', exact: true }).selectOption({ label: 'gaz.fgb' })
  await t.getByRole('combobox', { name: 'Obiekt warstwy względem drugiej', exact: true }).selectOption('odleglosc')
  await expect(t.getByRole('button', { name: 'Wykonaj' })).toBeDisabled()
  await t.getByLabel('Odległość [m]').fill('50')
  // Zaznaczenie z poprzedniego kroku nie ogranicza, dopóki się go nie wybierze.
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText(`obiektów: ${WANT.wybierz_odleglosc.length}`, RESULT)

  await open(app, 'Złączenie po polu')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'gaz.fgb' })
  await t.getByRole('combobox', { name: 'Druga warstwa', exact: true }).selectOption({ label: 'grunty.fgb' })
  await expect(t.getByRole('combobox', { name: 'Pole warstwy', exact: true }).locator('option')).toHaveText(['wybierz', 'dn', 'szer'])
  await expect(t.getByRole('checkbox', { name: 'numer' })).toBeVisible()
})

test('zapytanie SQL i punkty projektu z rastrem', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', points: [{ id: 'A', x: 486750, y: 637200, h: null, code: 'x' }, { id: 'B', x: 1, y: 1, h: null, code: '' }] }, VIEW)
  await app.loadLayer('grunty.fgb')
  await app.classes()
  const t = page.locator('.analysis')
  await open(app, 'Zapytanie SQL')
  await expect(t.locator('code')).toHaveText('grunty')
  await t.getByLabel('Zapytanie').fill('SELECT obreb, COUNT(*) AS n FROM grunty GROUP BY obreb')
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('obiektów: 3', RESULT)
  await t.getByLabel('Zapytanie').fill('SELECT x FROM inna')
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('alert')).toContainText('Warstwy: grunty')

  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Wczytaj raster albo chmurę punktów z pliku' }).click(), 'teren.tif')
  await expect(page.locator('strong.title')).toHaveText('teren.tif')
  await open(app, 'Wartości rastra w punktach')
  await t.getByRole('combobox', { name: 'Warstwa punktów', exact: true }).selectOption({ label: 'Punkty projektu' })
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('Punkty poza rastrem albo bez danych: 1', RESULT)

  // Raster z warstwy na siatce drugiego rastra trafia do kalkulatora.
  await open(app, 'Warstwa na raster')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty.fgb' })
  await t.getByRole('combobox', { name: 'Siatka jak w rastrze', exact: true }).selectOption({ label: 'teren.tif' })
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('grunty_rasteryzuj.tif', RESULT)
  await open(app, 'Kalkulator rastrów')
  await t.getByRole('checkbox', { name: /teren\.tif/ }).check()
  await expect(t.locator('.checks')).toContainText('A = grunty_rasteryzuj.tif')
  await expect(t.locator('.checks')).toContainText('B = teren.tif')
  await t.getByLabel('Wyrażenie').fill('B * A')
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('kalkulator_rastrow.tif', RESULT)
})
