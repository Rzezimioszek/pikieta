// Przycisk północy: zawsze widoczny, przywraca północ, a przytrzymanie albo prawy przycisk blokuje obracanie.
import type { Page } from '@playwright/test'
import { App, expect, test } from './app'

const angle = (page: Page) =>
  page.locator('.north > svg').evaluate((e) => {
    const m = new DOMMatrix(getComputedStyle(e).transform)
    return Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI)
  })
/** Obrót mapy myszą: Alt+Shift i przeciąganie. */
async function rotate(page: Page) {
  const b = (await page.locator('.map').boundingBox())!
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2]
  await page.keyboard.down('Alt')
  await page.keyboard.down('Shift')
  await page.mouse.move(x + 150, y)
  await page.mouse.down()
  await page.mouse.move(x + 110, y + 100, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Shift')
  await page.keyboard.up('Alt')
  await page.waitForTimeout(400)
}

test('obrót, powrót do północy i kłódka', async ({ app, page }) => {
  await app.open({}, App.view(7501200, 5789200, 0.5))
  const north = page.getByRole('button', { name: 'Północ do góry' })
  await expect(north).toBeVisible()
  expect(await angle(page)).toBe(0)
  await rotate(page)
  expect(Math.abs(await angle(page))).toBeGreaterThan(20)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/polnoc.png` })
  await north.click()
  await expect.poll(() => angle(page)).toBe(0)

  // Kłódka z prawego przycisku trzyma także po przeładowaniu.
  await north.click({ button: 'right' })
  await app.toast('Obracanie mapy zablokowane')
  await expect(page.locator('.north .lock')).toBeVisible()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await rotate(page)
  expect(await angle(page)).toBe(0)
  await app.reload()
  await expect(page.locator('.north .lock')).toBeVisible()
  await rotate(page)
  expect(await angle(page)).toBe(0)

  // Przytrzymanie zdejmuje ją, a puszczenie nie jest kliknięciem.
  await north.click({ delay: 800 })
  await expect(page.locator('.north .lock')).toHaveCount(0)
  await rotate(page)
  const turned = await angle(page)
  expect(Math.abs(turned)).toBeGreaterThan(20)
  await north.click({ delay: 800 })
  await expect(page.locator('.north .lock')).toBeVisible()
  await page.waitForTimeout(400)
  expect(await angle(page)).toBe(turned)
  // Zablokowana mapa też wraca do północy po kliknięciu.
  await north.click()
  await expect.poll(() => angle(page)).toBe(0)
})
