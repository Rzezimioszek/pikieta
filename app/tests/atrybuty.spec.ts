// Atrybuty klikniętego obiektu na tablecie: długa lista przewija się palcem, adresy stron otwierają się w przeglądarce.
import { webParts } from '../src/lib/weblinks'
import { App, expect, test } from './app'

const [E, N] = [7501200, 5789200]
const URL1 = 'https://opendata.geoportal.gov.pl/NMT/1629245.asc'
const ring = [[-5, -5], [5, -5], [5, 5], [-5, 5], [-5, -5]].map(([a, b]) => [E + a, N + b])
const props = { ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`pole_${i + 1}`, `wartość ${i + 1}`])), url_do_pobrania: URL1 }
const layer = JSON.stringify({
  type: 'FeatureCollection',
  crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2178' } },
  features: [{ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [ring] } }],
})

test('adresy w tekście', () => {
  const urls = (s: string) => webParts(s).flatMap((p) => p.href ?? [])
  expect(urls('Zob. https://a.pl/x?b=1,2&c=(3), albo (www.b.pl/y).')).toEqual(['https://a.pl/x?b=1,2&c=(3)', 'https://www.b.pl/y'])
  expect(urls('http://a.pl/1.zip;http://a.pl/2.zip')).toEqual(['http://a.pl/1.zip', 'http://a.pl/2.zip'])
  expect(urls('javascript:alert(1) jan@www.pl 12.05 awww.b')).toEqual([])
  for (const s of ['a https://a.pl. b', 'www.', '', 'zwykły']) expect(webParts(s).map((p) => p.text).join('')).toBe(s)
})

test.use({ viewport: { width: 1280, height: 720 }, hasTouch: true })

test('długa lista atrybutów przewija się palcem, a adres jest odnośnikiem', async ({ app, page, context }) => {
  await app.open({ ui: { identify: 'visible' } }, App.view(E, N, 0.05))
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'skorowidz.geojson', mimeType: 'application/json', buffer: Buffer.from(layer) })
  await app.classes()

  const panel = page.locator('.identify')
  await expect(async () => {
    const b = (await page.locator('.map').boundingBox())!
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
    await expect(panel).toContainText('pole_1', { timeout: 1500 })
  }).toPass()

  const link = panel.getByRole('link', { name: URL1 })
  await expect(link).not.toBeInViewport()
  const cdp = await context.newCDPSession(page)
  const box = (await panel.locator('table').boundingBox())!
  const x = box.x + box.width / 2
  const bottom = 700
  for (let i = 0; i < 25; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: bottom }] })
    for (let k = 1; k <= 8; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: bottom - 15 * k }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await expect(link).toBeInViewport()
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/atrybuty.png` })
  await expect(link).toHaveAttribute('href', URL1)
  const tab = context.waitForEvent('page')
  await link.tap()
  await (await tab).close()

  await panel.getByRole('button', { name: 'Pokaż' }).click()
  await page.getByRole('button', { name: 'Zamknij informacje o obiektach' }).click()
  await app.layerTab('Obiekt')
  await expect(page.locator('.form').getByRole('link', { name: 'Otwórz w przeglądarce' })).toHaveAttribute('href', URL1)
})
