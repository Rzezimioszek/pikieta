// Zdjęcia z położeniem w EXIF jako warstwa punktów, podgląd przy obiekcie.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from './app'
import { readExif } from '../src/lib/exif'

const at = (n: string) => fileURLToPath(new URL(`./data/foto/${n}`, import.meta.url))
const exif = (n: string) => readExif(new Uint8Array(readFileSync(at(n))))!

test('EXIF: położenie, wysokość, kierunek, data i aparat', () => {
  const t = exif('telefon.jpg')
  expect(t).toMatchObject({ alt: 112.5, dir: 90, time: '2026-05-04T12:30:15+02:00', camera: 'Samsung SM-X910' })
  expect(t.lat).toBeCloseTo(52.2298, 6)
  expect(t.lon).toBeCloseTo(21.0118, 6)
  // Dron: kierunek kamery i wysokość nad startem są w XMP.
  const d = exif('dron.jpg')
  expect(d).toMatchObject({ above: 60.1, camera: 'DJI Mini 3' })
  expect(d.dir).toBeCloseTo(314.7, 6)
  const s = exif('bez-kierunku.jpg')
  expect(s.lat).toBeCloseTo(-33.5, 6)
  expect(s.lon).toBeCloseTo(-70.25, 6)
  expect(s.dir).toBeUndefined()
  expect(exif('bez-gps.jpg').lat).toBeUndefined()
  // Ucięty albo obcy plik nie wywraca odczytu.
  const raw = new Uint8Array(readFileSync(at('telefon.jpg')))
  for (const n of [3, 20, 60, 150, 300]) expect(() => readExif(raw.slice(0, n))).not.toThrow()
  expect(readExif(new Uint8Array([1, 2, 3]))).toBeNull()
})

test('zdjęcia na mapie: punkty w dobrym miejscu, podgląd, brak położenia i powrót po odświeżeniu', async ({ app, page }) => {
  await app.open()
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Zdjęcia' }).click()
  await (await chooser).setFiles(['telefon.jpg', 'dron.jpg', 'bez-gps.jpg'].map(at))
  await app.toast('Bez zapisanego położenia: 1 (bez-gps.jpg).')
  await app.openLayer('Zdjęcia (2)')
  const row = page.getByRole('row').filter({ hasText: 'telefon_' })
  await expect(row).toContainText('2026-05-04T12:30:15+02:00')
  await expect(row).toContainText('112.5')
  await row.locator('td').nth(1).click()
  const photo = page.getByRole('button', { name: /telefon_[0-9a-f]{8}\.jpg/ })
  await expect(photo.locator('img')).toBeVisible()
  expect(await photo.locator('img').evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([320, 240])
  await page.screenshot({ path: '../target/foto.png' })
  await photo.click()
  const full = page.getByRole('dialog', { name: /telefon_/ })
  await expect(full).toBeVisible()
  await full.getByRole('button').click()
  await expect(full).toBeHidden()
  await app.saved()
  await app.reload()
  await app.openLayer('Zdjęcia (2)')
  await page.getByRole('row').filter({ hasText: 'telefon_' }).locator('td').nth(1).click()
  await expect(page.getByRole('button', { name: /telefon_/ }).locator('img')).toBeVisible()
})

test('„Wczytaj warstwę” rozpoznaje zdjęcia, a przy jednym pyta', async ({ app, page }) => {
  await app.open()
  let asked = ''
  page.once('dialog', (d) => {
    asked = d.message()
    void d.accept()
  })
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles(at('dron.jpg'))
  await expect((await app.layers()).getByText('Zdjęcia (1)').first()).toBeVisible()
  expect(asked).toContain('dron.jpg')
})
