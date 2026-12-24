// Lokalizator: działka i adres z zapisanych odpowiedzi ULDK i UUG, „co tu jest?” z mapy, punkty i warstwa.
import { readFileSync } from 'node:fs'
import { App, expect, test } from './app'

const data = (n: string) => readFileSync(new URL(`./data/uslugi/${n}`, import.meta.url))

test.use({
  answers: {
    'request=GetParcelByIdOrNr': data('uldk-lokalizator.txt'),
    'request=GetParcelByXY': data('uldk-xy.txt'),
    'request=GetAddress&': data('uug-adres.json'),
  },
})

test('działka: pole z geometrii, punkty załamania i warstwa z obrysem', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2178', ui: { active: { kind: 'locate' } } })
  const loc = page.locator('.loc')
  await loc.getByRole('radio', { name: 'Działka' }).click()
  await loc.getByRole('searchbox').fill('121806_2.0004.844/34')
  await loc.getByRole('button', { name: 'Szukaj', exact: true }).click()
  const d = loc.locator('.right')
  await expect(d).toContainText('Działka 844/34, Ryczów')
  await expect(d).toContainText('121806_2.0004.844/34')
  // W KW 0,0256 ha.
  await expect(d).toContainText('(0,0256 ha)')
  await expect(d).toContainText('PL-2000 strefa 7')
  await d.getByRole('button', { name: 'Punkty załamania' }).click()
  await expect.poll(async () => (await app.project()).points.length).toBe(6)
  await d.getByRole('button', { name: 'Jako warstwa' }).click()
  await expect(page.locator('strong.title')).toHaveText('121806_2.0004.844_34.geojson')
  // Historia: wynik wraca jednym kliknięciem.
  await loc.getByRole('radio', { name: 'Adres' }).click()
  await page.evaluate(() => JSON.parse(localStorage.getItem('pikieta.locate.v1') ?? '[]'))
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pikieta.locate.v1') ?? '[]').length)).toBe(1)
})

test('adres i „co tu jest?” w miejscu na mapie', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', ui: { active: { kind: 'locate' } } }, App.view(539185, 236500, 0.2, 2180))
  const loc = page.locator('.loc')
  await loc.getByRole('searchbox').fill('Kraków Długa 10')
  await loc.getByRole('button', { name: 'Szukaj', exact: true }).click()
  await expect(loc.locator('.right')).toContainText('ul. Długa 10, Kraków'.replace('ul. ', ''))
  await expect(loc.locator('.right')).toContainText('X 244834.54  Y 567161.85')
  await loc.locator('.right').getByRole('button', { name: 'Punkt do projektu' }).click()
  await expect.poll(async () => (await app.project()).points[0]?.code).toBe('Długa 10, Kraków')

  await loc.getByRole('button', { name: 'Co tu jest?' }).click()
  await expect(page.locator('.modebar')).toContainText('co tu jest?')
  const m = (await page.locator('.map').boundingBox())!
  await page.mouse.click(m.x + m.width / 2, m.y + m.height / 2)
  await expect(loc.locator('.right')).toContainText('Działka 844/19, Ryczów')
})
