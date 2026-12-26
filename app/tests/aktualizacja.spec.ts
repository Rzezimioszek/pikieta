// Karta otwarta w czasie publikacji nowej wersji: program mówi, co zrobić, zamiast pokazywać puste okno.
import { expect, test } from './app'

test('nowa wersja na serwerze: komunikat i odświeżenie, projekt zostaje', async ({ app, page }) => {
  await app.open({ points: [{ id: '7', x: 5789200, y: 7501200, h: null, code: '' }] })
  let gone = true
  await page.route(/assets\/EziudpView-.*\.js/, (r) => (gone ? r.fulfill({ status: 404, body: '' }) : r.continue()))
  await page.route('/', async (r) => {
    if (!gone || r.request().resourceType() === 'document') return r.continue()
    await r.fulfill({ contentType: 'text/html', body: '<script type="module" src="/assets/index-NOWA1234.js"></script>' })
  })
  await app.tab('Usługi sieciowe')
  await page.getByRole('button', { name: 'EZiUDP', exact: true }).click()
  const bar = page.locator('.update')
  await expect(bar).toContainText('Jest nowa wersja Pikiety')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/wersja.png` })
  gone = false
  await bar.getByRole('button', { name: 'Odśwież' }).click()
  await expect(bar).toHaveCount(0, { timeout: 15_000 })
  await app.ready()
  await expect(page.locator('.ez')).toBeVisible()
  expect((await app.project()).points).toHaveLength(1)
  // Brakujący plik jest w tym teście celowo.
  app.errors.splice(0, app.errors.length, ...app.errors.filter((e) => !/dynamically imported module|Unable to preload/.test(e)))
})

test('brak zasięgu: inny komunikat, bez odświeżania', async ({ app, page, context }) => {
  await app.open()
  await app.tab('Usługi sieciowe')
  await context.setOffline(true)
  await page.getByRole('button', { name: 'Lokalizator', exact: true }).click()
  await expect(page.locator('.update')).toContainText('Brak połączenia')
  await expect(page.locator('.update').getByRole('button', { name: 'Odśwież' })).toHaveCount(0)
  await context.setOffline(false)
  app.errors.splice(0, app.errors.length, ...app.errors.filter((e) => !/dynamically imported module|Unable to preload/.test(e)))
})
