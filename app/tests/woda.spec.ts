// Spływ wody i czyszczenie granic uruchamiane z okna narzędzi (rachunek sprawdzają testy w `pikieta-tools`).
import { App, expect, test } from './app'

/** Dolina 60 × 60 m wzdłuż Y = 637030, opadająca na południe, jako siatka ASCII. */
function valley(): Buffer {
  const rows = Array.from({ length: 60 }, (_, r) => Array.from({ length: 60 }, (_, c) => (100 + Math.abs(c - 30) * 0.1 + (59 - r) * 0.01).toFixed(3)).join(' '))
  return Buffer.from(['ncols 60', 'nrows 60', 'xllcorner 637000', 'yllcorner 487000', 'cellsize 1', 'NODATA_value -9999', ...rows, ''].join('\n'))
}
async function load(app: App, name: string, buffer: Buffer) {
  const panel = await app.layers()
  const chooser = app.page.waitForEvent('filechooser')
  await panel.getByRole('button', { name: 'Dodaj plik' }).click()
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer })
  await expect(app.page.locator('strong.title')).toHaveText(name)
}

test.slow()

test('cieki z modelu terenu', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, App.view(637030, 487030, 0.2, 2180))
  await load(app, 'dolina.asc', valley())
  await app.tab('Analiza')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Cieki', exact: true }).click()
  await page.getByLabel(/Ciek zaczyna się od zlewni/).fill('0,05')
  const t = page.locator('.analysis')
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('dolina_cieki', { timeout: 20_000 })
  await expect(t.getByRole('status')).toContainText('obiektów: 1')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/cieki.png` })
})

test('nakładka między działkami znika', async ({ app, page }) => {
  const [E, N] = [7501200, 5789200]
  const rect = (nr: string, x: number, w: number) => ({
    type: 'Feature',
    properties: { nr },
    geometry: { type: 'Polygon', coordinates: [[[x, 0], [x + w, 0], [x + w, 10], [x, 10], [x, 0]].map(([a, b]) => [E + a, N + b])] },
  })
  await app.open({}, App.view(E + 10, N + 5, 0.05))
  const crs = { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2178' } }
  await load(app, 'dzialki2.geojson', Buffer.from(JSON.stringify({ type: 'FeatureCollection', crs, features: [rect('1', 0, 10), rect('2', 9.8, 10.2)] })))
  await app.classes()
  await app.tab('Analiza')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Nakładki i luki' }).click()
  const t = page.locator('.analysis')
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('dzialki2_czyszczenie', { timeout: 20_000 })
  await expect(t.getByRole('status')).toContainText(/największa zmiana -?2,00 m²/)
})
