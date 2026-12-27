// Po wczytaniu pliku mapa nie może być pusta: raster poza widokiem i warstwa, której znaki mają limit skali.
import { App, expect, test } from './app'
import type { Page } from '@playwright/test'

/** Piksele inne niż tło w środku mapy. */
async function inked(page: Page): Promise<number> {
  const b = (await page.locator('.map').boundingBox())!
  const shot = (await page.screenshot({ clip: { x: b.x + 120, y: b.y + 70, width: b.width - 220, height: b.height - 180 } })).toString('base64')
  return page.evaluate(async (b64) => {
    const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const c = new OffscreenCanvas(i.width, i.height).getContext('2d')!
    c.drawImage(i, 0, 0)
    const d = c.getImageData(0, 0, i.width, i.height).data
    let n = 0
    for (let k = 0; k < d.length; k += 4) if (Math.min(d[k], d[k + 1], d[k + 2]) < 170) n++
    return n
  }, shot)
}

test('raster poza widokiem: mapa przechodzi do niego', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, App.view(300000, 300000, 1, 2180))
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Dodaj plik' }).click(), 'teren.tif')
  await expect(page.locator('strong.title')).toHaveText('teren.tif')
  await expect.poll(() => inked(page)).toBeGreaterThan(20_000)
})

test('budynki daleko od siebie: widać, gdzie leżą, a zakres skal użytkownika nadal je ukrywa', async ({ app, page }) => {
  // Dwa budynki 12 m w odległości 40 km: przy całym zasięgu znak budynku ma być niewidoczny z powodu skali.
  const house = (e: number, n: number) => ({ type: 'Feature', properties: { nr: 1 }, geometry: { type: 'Polygon', coordinates: [[[e, n], [e + 12, n], [e + 12, n + 12], [e, n + 12], [e, n]]] } })
  const text = JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2180' } }, features: [house(600000, 480000), house(640000, 500000), house(620000, 490000)] })
  await app.open({ crs: 'EPSG:2180' })
  const panel = await app.layers()
  const chooser = page.waitForEvent('filechooser')
  await panel.getByRole('button', { name: 'Dodaj plik' }).click()
  await (await chooser).setFiles({ name: 'EGB_Budynek.geojson', mimeType: 'application/json', buffer: Buffer.from(text) })
  await expect(page.locator('strong.title')).toHaveText('EGB_Budynek.geojson')
  await expect.poll(() => inked(page)).toBeGreaterThan(3)
  await app.layerTab('Styl')
  const scale = page.getByLabel('do 1:', { exact: true })
  await scale.fill('5000')
  await scale.press('Tab')
  await expect.poll(() => inked(page)).toBe(0)
})
