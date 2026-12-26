// Trasy po sieci i kriging z okna narzędzi (rachunek sprawdzają testy w `pikieta-tools`).
import { App, expect, test } from './app'

const [E, N] = [637000, 487000]
const crs = { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2180' } }
async function load(app: App, name: string, features: object[]) {
  const panel = await app.layers()
  const chooser = app.page.waitForEvent('filechooser')
  await panel.getByRole('button', { name: 'Dodaj plik' }).click()
  await (await chooser).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ type: 'FeatureCollection', crs, features })) })
  await expect(app.page.locator('strong.title')).toHaveText(name)
}
const roads = [0, 100, 200].flatMap((v) => [
  [[0, v], [100, v], [200, v]],
  [[v, 0], [v, 100], [v, 200]],
]).map((c, i) => ({ type: 'Feature', properties: { nr: i }, geometry: { type: 'LineString', coordinates: c.map(([x, y]) => [E + x, N + y]) } }))

test.slow()

test('trasa przez punkty projektu i zasięg w sieci', async ({ app, page }) => {
  const at = (id: string, e: number, n: number) => ({ id, x: N + n, y: E + e, h: null, code: '' })
  await app.open({ crs: 'EPSG:2180', points: [at('A', 0, 0), at('B', 200, 150), at('C', 100, 0)] }, App.view(E + 100, N + 100, 0.5, 2180))
  await load(app, 'drogi.geojson', roads)
  await app.classes()
  await app.tab('Analiza')
  const ribbon = page.locator('#ribbon-panel')
  const t = page.locator('.analysis')
  await ribbon.getByRole('button', { name: 'Trasa', exact: true }).click()
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('drogi_trasa', { timeout: 20_000 })
  // A–B 350 m, B–C 250 m.
  await expect(t.getByRole('status')).toContainText('Razem 0,600 km')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/trasa.png` })

  await t.getByRole('button', { name: 'Wszystkie' }).click()
  await ribbon.getByRole('button', { name: 'Zasięg', exact: true }).click()
  // Domyślnie wybrana jest najnowsza warstwa linii, czyli trasa.
  await t.getByLabel('Sieć (linie)').selectOption({ label: 'drogi.geojson' })
  await t.getByLabel(/^Progi/).fill('50; 100')
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('drogi_zasieg_sieci', { timeout: 20_000 })
  await expect(t.getByRole('status')).toContainText('obiektów: 6')
})

test('kriging z oceną dokładności', async ({ app, page }) => {
  const pts = Array.from({ length: 49 }, (_, i) => [(i % 7) * 20 + (i % 3) * 4, Math.floor(i / 7) * 20 + (i % 5) * 3]).map(([x, y]) => ({
    type: 'Feature',
    properties: { h: 100 + 10 * Math.sin(x / 40) + y / 20 },
    geometry: { type: 'Point', coordinates: [E + x, N + y] },
  }))
  await app.open({ crs: 'EPSG:2180' }, App.view(E + 60, N + 60, 0.3, 2180))
  await load(app, 'pomiar.geojson', pts)
  await app.classes()
  await app.tab('Analiza')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Kriging', exact: true }).click()
  const t = page.locator('.analysis')
  await t.getByLabel('Wartość z pola').selectOption('h')
  await t.getByLabel('Komórka [m]').fill('2')
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('pomiar_kriging', { timeout: 30_000 })
  await expect(t.getByRole('status')).toContainText(/Wariogram (sferyczny|wykładniczy|gaussowski): samorodek/)
  await expect(t.getByRole('status')).toContainText('Kontrola (punkt liczony z pozostałych): błąd średni 0,')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/kriging.png` })
})
