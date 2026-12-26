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

const WFS = 'https://wfs.example.pl/ows'
const wfs = `<?xml version="1.0"?><wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs" xmlns:gml="http://www.opengis.net/gml" xmlns:e="urn:e" numberOfFeatures="1"><gml:featureMember><e:arkusz gml:id="a.1"><e:godlo>M-34-1</e:godlo><e:url>${URL1}</e:url><e:geom><gml:Polygon srsName="EPSG:2180"><gml:exterior><gml:LinearRing><gml:posList>600000 400000 700000 400000 700000 600000 600000 600000 600000 400000</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></e:geom></e:arkusz></gml:featureMember></wfs:FeatureCollection>`

test.use({ answers: { 'wfs.example.pl': wfs }, viewport: { width: 1280, height: 720 }, hasTouch: true })

test('długa lista atrybutów przewija się palcem, a adres jest odnośnikiem', async ({ app, page, context }) => {
  test.slow()
  await app.open({ ui: { identify: 'visible', sideSplit: 0.3 } }, App.view(E, N, 0.05))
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
  const bottom = 690
  for (let i = 0; i < 12 && !(await link.isVisible() && (await link.boundingBox())!.y < bottom); i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: bottom }] })
    for (let k = 1; k <= 8; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: bottom - 35 * k }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await expect(link).toBeInViewport()
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/atrybuty.png` })
  await expect(link).toHaveAttribute('href', URL1)
  // Nowa karta nie podlega blokadzie sieci strony: bez tego test zależałby od serwera Geoportalu.
  await context.route(URL1, (r) => r.fulfill({ body: 'ok' }))
  // Dotknięcie w czasie rozpędu listy tylko ją zatrzymuje, dlatego z powtórzeniem.
  await expect(async () => {
    const tab = context.waitForEvent('page', { timeout: 3000 })
    await Promise.all([tab, link.tap()])
    await (await tab).close()
  }).toPass()

  await panel.getByRole('button', { name: 'Pokaż' }).click()
  await page.getByRole('button', { name: 'Zamknij informacje o obiektach' }).click()
  await app.layerTab('Obiekt')
  await expect(page.locator('.form').getByRole('link', { name: 'Otwórz w przeglądarce' })).toHaveAttribute('href', URL1)
})

test('tabela na tablecie: nazwa warstwy raz, zaznaczanie w menu, usuwanie zaznaczonych', async ({ app, page }) => {
  test.slow()
  const name = 'egib-dzialki_2026-12-26_wysokosci_wierzcholki.geojson'
  await app.open({ ui: { mapShare: 0.5 } }, App.view(E, N, 0.05))
  await app.tab('Projekt')
  const points = Array.from({ length: 30 }, (_, i) => ({ type: 'Feature', properties: { nr: String(i + 1) }, geometry: { type: 'Point', coordinates: [E + i, N] } }))
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...JSON.parse(layer), features: points })) })
  await app.classes()

  const dock = page.locator('.tabledock')
  await expect(dock.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true')
  await expect(dock.locator('.tframe .name')).toBeHidden()
  await expect(dock.getByLabel('Klasa obiektów')).toHaveCount(0)
  await expect(dock.locator('footer')).toContainText('obiekty: 30')
  const trash = dock.getByTitle(/^Usuń zaznaczone obiekty/)
  await expect(trash).toBeDisabled()
  await dock.getByRole('button', { name: 'Zaznaczanie' }).tap()
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/tabela-menu.png` })
  await page.getByTitle('Zaznacz wszystkie widoczne').tap()
  await expect(page.getByTitle('Zaznacz wszystkie widoczne')).toHaveCount(0)
  await expect(dock.locator('footer')).toContainText('zaznaczone: 30')
  // Dotknięcie wiersza odejmuje go z zaznaczenia.
  await dock.locator('tbody tr').nth(1).getByText('2', { exact: true }).last().tap()
  await expect(dock.locator('footer')).toContainText('zaznaczone: 29')
  // Wszystkie narzędzia mieszczą się w pasku, a przyciski mapy na mapie.
  expect(await dock.locator('.tools').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  await page.getByRole('group', { name: 'Działanie kliknięcia na mapie' }).getByRole('button', { name: 'Zaznacz', exact: true }).tap()
  const map = (await page.locator('.mapcard').boundingBox())!
  const bar = (await page.locator('.maptools').boundingBox())!
  expect(bar.y + bar.height).toBeLessThanOrEqual(map.y + map.height)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/tabela.png` })
  await trash.tap()
  await expect(dock.locator('footer')).toContainText('obiekty: 1 ')
  await expect(dock.locator('footer')).toContainText('zaznaczone: 0')
  await page.keyboard.press('Control+z')
  await expect(dock.locator('footer')).toContainText('obiekty: 30')
})

test('obiekt z pliku nad obiektem usługi: lista do wyboru z obiema warstwami', async ({ app, page }) => {
  const service = { id: 'u-1', user: true, kind: 'wfs', label: 'Skorowidz', group: 'Moje', url: WFS, layers: 'e:arkusz', crs: ['EPSG:2180'], cors: true, attribution: '', version: '1.1.0' }
  await app.open({ ui: { services: [service], layers: [{ id: 'u-1', visible: true, opacity: 1 }] } }, App.view(E, N, 0.05))
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'dzialki.geojson', mimeType: 'application/json', buffer: Buffer.from(layer) })
  await app.classes()
  const panel = page.locator('.identify')
  await expect(async () => {
    const b = (await page.locator('.map').boundingBox())!
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2)
    await expect(panel.locator('.choose button')).toHaveCount(2, { timeout: 1500 })
  }).toPass()
  await expect(panel).toContainText('dzialki.geojson')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/wybor.png` })
  await panel.getByRole('button', { name: 'M-34-1' }).tap()
  await expect(panel.locator('.choose')).toHaveCount(0)
  await expect(panel).toContainText('godlo')
  await expect(panel.getByRole('link', { name: URL1 })).toHaveAttribute('href', URL1)
})

test('karta „Edycja” pojawia się z warstwą, rysuje i znika; przyciski z napisem mieszczą się na dotyku', async ({ app, page }) => {
  test.slow()
  await app.open({}, App.view(E, N, 0.05))
  const edit = page.getByRole('tab', { name: 'Edycja', exact: true })
  await expect(edit).toHaveCount(0)
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'dzialki.geojson', mimeType: 'application/json', buffer: Buffer.from(layer) })
  await app.classes()
  await expect(edit).toHaveAttribute('aria-selected', 'false')
  await edit.tap()
  const tools = page.getByRole('toolbar', { name: 'Narzędzia edycji' })
  await expect(tools.getByRole('button', { name: 'Usuń obiekt' })).toBeDisabled()
  await tools.getByRole('button', { name: 'Prostokąt' }).tap()
  await expect(tools.getByRole('button', { name: 'Prostokąt' })).toHaveAttribute('aria-pressed', 'true')
  const line = page.getByRole('toolbar', { name: 'Rysowanie obiektu' })
  await expect(line).toBeVisible()
  await page.waitForTimeout(400)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/edycja.png` })
  // Nic z rysowania nie leży na mapie: podpowiedź, zakończenie i wymiary są na karcie.
  await expect(page.locator('.mapcard').getByRole('toolbar')).toHaveCount(0)
  await expect(page.locator('.mapcard').getByRole('group', { name: 'Następny wierzchołek' })).toHaveCount(0)
  await expect(page.locator('.ribbon').getByRole('group', { name: 'Następny wierzchołek' })).toBeVisible()
  expect(await page.locator('.ribbon .body').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  const b = (await page.locator('.map').boundingBox())!
  for (const d of [60, 110]) {
    await page.touchscreen.tap(b.x + b.width / 2 + d, b.y + b.height / 2 + d / 2)
    await page.waitForTimeout(400)
  }
  await expect(page.locator('.tabledock footer')).toContainText('obiekty: 2')
  await line.getByRole('button', { name: 'Koniec rysowania' }).tap()

  // Narzędzie analizy: własna ikona w bąbelku, powrót „Wszystkie” nie nachodzi na tytuł.
  await app.tab('Analiza')
  await expect(tools).toHaveCount(0)
  await page.getByRole('button', { name: /^Wysokości i 3D/ }).tap()
  await page.getByRole('button', { name: 'Siatka trójkątów (TIN)' }).tap()
  const view = page.locator('.analysis')
  const back = (await view.getByRole('button', { name: 'Wszystkie' }).boundingBox())!
  const head = (await view.getByRole('heading').first().boundingBox())!
  expect(back.x + back.width).toBeLessThanOrEqual(head.x)
  await expect(page.locator('.bubble')).toHaveCount(1)
  await expect(page.locator('.bubble .badge')).toHaveCount(0)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/narzedzie.png` })
  await page.locator('.analysis').getByRole('button', { name: 'Wszystkie' }).tap()
  // Powrót prowadzi na kartę „Analiza”, z grupą rozwiniętą tak, jak została.
  await expect(page.getByRole('button', { name: /^Wysokości i 3D/ })).toHaveAttribute('aria-expanded', 'true')
  expect(await page.locator('.toollist').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/lista.png` })
})
