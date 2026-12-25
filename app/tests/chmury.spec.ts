// Obróbka chmur punktów: teren 60 × 60 m z domem 12 × 12 m, w drugim pomiarze z hałdą.
import { App, expect, test } from './app'

const [E0, N0] = [637000, 487000]
/** Chmura PLY: punkty co 0,5 m; `heap`: hałda o wysokości 3 m w lewym górnym rogu. */
function ply(heap: boolean): Buffer {
  const rows: string[] = []
  for (let i = 0; i < 120; i++)
    for (let j = 0; j < 120; j++) {
      const [x, y] = [i / 2, j / 2]
      const ground = 100 + 0.03 * x
      const roof = x >= 30 && x < 42 && y >= 10 && y < 22
      const pile = heap ? Math.max(0, 3 - 0.3 * Math.hypot(x - 15, y - 45)) : 0
      rows.push(`${E0 + x} ${N0 + y} ${(roof ? 107 : ground + pile).toFixed(3)}`)
    }
  return Buffer.from(`ply\nformat ascii 1.0\nelement vertex ${rows.length}\nproperty double x\nproperty double y\nproperty double z\nend_header\n${rows.join('\n')}\n`)
}
async function load(app: App, name: string, buffer: Buffer) {
  const panel = await app.layers()
  const chooser = app.page.waitForEvent('filechooser')
  await panel.getByRole('button', { name: 'Dodaj plik' }).click()
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer })
  await expect(app.page.locator('strong.title')).toHaveText(name)
}

test('grunt i wysokość nad gruntem', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, App.view(E0 + 30, N0 + 30, 0.25, 2180))
  await load(app, 'pomiar.ply', ply(false))
  await page.getByLabel('Komórka [m]').last().fill('1')
  await page.getByRole('button', { name: 'Wykonaj obróbkę' }).click()
  await app.toast(/Klasyfikacja gruntu: grunt: 138\d\d z 14400 punktów \(96,\d%\)/)
  await expect(page.locator('strong.title')).toHaveText('pomiar_grunt.laz')
  await expect(page.locator('.classes')).toContainText('2 grunt')
  await page.getByLabel('Obróbka punktów').selectOption('above')
  await page.getByRole('button', { name: 'Wykonaj obróbkę' }).click()
  await app.toast(/najwyższy punkt [56],\d m nad gruntem/)
  await expect(page.locator('strong.title')).toHaveText('pomiar_grunt_nad_gruntem.laz')
  await expect(page.getByRole('combobox', { name: 'Kolor' })).toHaveValue('above')
})

test('porównanie dwóch pomiarów: hałda', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, App.view(E0 + 30, N0 + 30, 0.25, 2180))
  await load(app, 'nowy.ply', ply(true))
  await load(app, 'stary.ply', ply(false))
  await page.getByLabel('Obróbka punktów').selectOption('change')
  await page.getByLabel('Kierunek').selectOption('v')
  await page.getByLabel('Błąd wpasowania [m]').fill('0,02')
  await page.getByRole('button', { name: 'Wykonaj obróbkę' }).click()
  await app.toast(/istotna zmiana w \d+,\d% z 14400 punktów, średnio 1,\d+ m, od 0,\d+ do 2,\d+ m/)
  await expect(page.locator('strong.title')).toHaveText('stary_zmiana.laz')
  await expect(page.getByRole('combobox', { name: 'Kolor' })).toHaveValue('change')
  await expect(page.locator('.raster')).toContainText('Dodatnia zmiana')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/zmiana.png` })
})
