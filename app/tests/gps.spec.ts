// Pozycja GPS: położenie podstawia przeglądarka testowa.
import { App, expect, file, test } from './app'

/** PL-2000/7: X 5789200, Y 7501200 (gdaltransform). */
const HERE = { latitude: 52.2363817970362, longitude: 21.0175668633567, accuracy: 4 }

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation(HERE)
})

test('pozycja w układzie projektu, zapis punktu ze zdjęciem, prowadzenie i ZIP', async ({ app, page, context }) => {
  const points = [{ id: '7', x: 5789230, y: 7501240, h: null, code: '' }]
  await app.open({ points }, App.view(7501000, 5789000, 2))
  await page.getByRole('button', { name: 'GPS', exact: true }).click()
  const gps = page.locator('.gps')
  const [x, y] = [gps.locator('dl dd').nth(0), gps.locator('dl dd').nth(1)]
  await expect(x).toHaveText(/^578/)
  const now = [Number(await x.innerText()), Number(await y.innerText())]
  expect(Math.hypot(now[0] - 5789200, now[1] - 7501200)).toBeLessThan(0.05)
  await expect(gps).toContainText('± 4,0 m')

  await gps.getByRole('combobox', { name: 'Punkt projektu' }).fill('7')
  await expect(gps.locator('.way')).toContainText('50,0 m')
  await expect(gps.locator('.way')).toContainText('30,0 m na północ, 40,0 m na wschód')

  await gps.getByLabel('uśredniaj').selectOption('0')
  await gps.getByRole('button', { name: 'Zmierz tutaj' }).click()
  await gps.getByLabel('Notatka').fill('studnia; bez pokrywy')
  await gps.getByLabel('Plik zdjęcia').setInputFiles(file('foto.png'))
  await expect(gps.getByAltText('Zdjęcie do zapisu')).toBeVisible()
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/gps.png` })
  await gps.getByRole('button', { name: 'Zapisz punkt' }).click()
  await app.toast('Zapisano punkt 8.')
  const saved = (await app.project()).points.find((p: { id: string }) => p.id === '8')
  expect(saved.code).toBe('studnia; bez pokrywy')
  expect(Math.hypot(saved.x - 5789200, saved.y - 7501200)).toBeLessThan(0.05)

  // Zapis ze zdjęciem przetrwa zamknięcie programu.
  await app.reload()
  await page.getByRole('button', { name: 'GPS', exact: true }).click()
  await expect(gps.getByAltText('Zdjęcie punktu 8')).toBeVisible()
  const zip = await app.save(() => gps.getByRole('button', { name: /Zapisz wykaz/ }).click())
  expect(zip.name).toBe('teren.zip')
  const text = zip.bytes.toString('latin1')
  expect(text).toContain('zapisy.csv')
  expect(text).toMatch(/zdjecia\/8_\d{14}\.jpg/)
  expect(text).toContain('"studnia; bez pokrywy"')

  // Ślad z ruchu staje się warstwą.
  await gps.getByRole('button', { name: 'Zapisuj ślad' }).click()
  for (let i = 1; i <= 3; i++) {
    await context.setGeolocation({ ...HERE, latitude: HERE.latitude + i * 1e-4 })
    await expect(gps.getByRole('button', { name: `Zakończ ślad (${i + 1} pkt)` })).toBeVisible()
  }
  await gps.getByRole('button', { name: /Zakończ ślad/ }).click()
  await expect(page.locator('strong.title')).toHaveText(/^slad_.*\.geojson$/)
})

test('brak zgody na położenie', async ({ app, page, context }) => {
  await context.clearPermissions()
  await app.open()
  await page.getByRole('button', { name: 'GPS', exact: true }).click()
  await expect(page.locator('.gps [role=alert]')).toContainText('Brak zgody na położenie')
  await expect(page.getByRole('button', { name: 'Włącz GPS' })).toBeVisible()
})
