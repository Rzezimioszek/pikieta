// Wysokości z kilku arkuszy NMT naraz: wybór na formularzu, styk arkuszy.
import { App, expect, test } from './app'

const [E0, N0] = [637000, 486000]
/** Arkusz ASC 50 × 50 m z płaszczyzną H = 100 + 0,1 · (E − E0). */
const sheet = (west: number) => {
  const row = Array.from({ length: 50 }, (_, c) => (100 + 0.1 * (west + c + 0.5)).toFixed(3)).join(' ')
  return Buffer.from(`ncols 50\nnrows 50\nxllcorner ${E0 + west}\nyllcorner ${N0}\ncellsize 1\nNODATA_value -9999\n${Array(50).fill(row).join('\n')}\n`)
}
const line = JSON.stringify({
  type: 'FeatureCollection',
  crs: { type: 'name', properties: { name: 'EPSG:2180' } },
  features: [{ type: 'Feature', properties: { nr: 1 }, geometry: { type: 'LineString', coordinates: [[E0 + 10, N0 + 20], [E0 + 50.2, N0 + 20], [E0 + 90, N0 + 20]] } }],
})

test('wysokości z dwóch sąsiednich arkuszy NMT', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, App.view(E0 + 50, N0 + 25, 0.2, 2180))
  const add = async (name: string, buffer: Buffer) => {
    const chooser = page.waitForEvent('filechooser')
    await (await app.layers()).getByRole('button', { name: 'Dodaj plik' }).click()
    await (await chooser).setFiles([{ name, mimeType: 'application/octet-stream', buffer }])
    await expect(page.locator('strong.title')).toHaveText(name)
  }
  await add('zachod.asc', sheet(0))
  await add('wschod.asc', sheet(50))
  await add('os.geojson', Buffer.from(line))
  // Narzędzie proponuje tylko wczytane warstwy.
  await app.classes()

  const t = page.locator('.analysis')
  await app.tab('Analiza')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Nadaj', exact: true }).click()
  await expect(t.locator('h3').first()).toHaveText('Wysokości wierzchołków')
  const list = t.getByRole('group', { name: 'Rastry' })
  await list.getByRole('checkbox', { name: 'zachod.asc' }).check()
  await t.getByRole('button', { name: 'Zaznacz wszystkie' }).click()
  // Kolejność mówi, który raster wygrywa na zakładce.
  await expect(list.getByRole('checkbox', { name: '1. zachod.asc' })).toBeChecked()
  await expect(list.getByRole('checkbox', { name: '2. wschod.asc' })).toBeChecked()
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/arkusze.png` })
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('os_wysokosci', { timeout: 20_000 })
  await expect(t.getByRole('status')).not.toContainText('bez wysokości')

  await app.openLayer('os_wysokosci')
  await app.layerTab('Warstwa')
  const { bytes } = await app.save(() => page.getByLabel('Zapisz jako').selectOption('csv'))
  const z = [.../LINESTRING Z ?\(([^)]+)\)/.exec(bytes.toString())![1].split(',')].map((p) => Number(p.trim().split(' ')[2]))
  // Środkowy wierzchołek leży 20 cm za stykiem: wysokość między skrajnymi komórkami dwóch arkuszy.
  expect(z.length).toBe(3)
  for (const [i, want] of [101, 105.02, 109].entries()) expect(Math.abs(z[i] - want)).toBeLessThan(0.002)
})
