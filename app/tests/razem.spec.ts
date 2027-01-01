// Jedna lista warstw z kilku usług pod jednym adresem: obraz albo obiekty tej samej warstwy.
import type { Page, Route } from '@playwright/test'
import { App, expect, test } from './app'
import { joinOffers, twinUrl } from '../src/lib/joinoffers'

const head = { 'access-control-allow-origin': '*', 'content-type': 'text/xml' }
const wms = (layers: [string, string][]) => `<?xml version="1.0"?><WMS_Capabilities version="1.3.0" xmlns="http://www.opengis.net/wms"><Service><Name>WMS</Name><Title>Powiat próbny</Title></Service><Capability><Request><GetMap><Format>image/png</Format></GetMap></Request>
<Layer><Title>Mapa</Title><CRS>EPSG:2178</CRS><CRS>EPSG:2180</CRS>${layers.map(([n, t]) => `<Layer queryable="1"><Name>${n}</Name><Title>${t}</Title></Layer>`).join('')}</Layer></Capability></WMS_Capabilities>`
const wfs = (layers: [string, string][]) => `<?xml version="1.0"?><wfs:WFS_Capabilities version="2.0.0" xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:ows="http://www.opengis.net/ows/1.1"><ows:ServiceIdentification><ows:Title>Powiat WFS</ows:Title></ows:ServiceIdentification>
<wfs:FeatureTypeList>${layers.map(([n, t]) => `<wfs:FeatureType><wfs:Name>${n}</wfs:Name><wfs:Title>${t}</wfs:Title><wfs:DefaultCRS>urn:ogc:def:crs:EPSG::2178</wfs:DefaultCRS></wfs:FeatureType>`).join('')}</wfs:FeatureTypeList></wfs:WFS_Capabilities>`

async function serve(page: Page, path: { wms: RegExp; wfs: RegExp }) {
  await page.route(/powiat\.test/, (route: Route) => {
    const u = new URL(route.request().url())
    const q = (k: string) => [...u.searchParams].find(([n]) => n.toUpperCase() === k)?.[1]?.toUpperCase()
    if (q('REQUEST') === 'GETCAPABILITIES' && q('SERVICE') === 'WMS' && path.wms.test(u.pathname)) return route.fulfill({ headers: head, body: wms([['dzialki', 'Działki ewidencyjne'], ['budynki', 'budynki'], ['osnowa', 'Osnowa']]) })
    if (q('REQUEST') === 'GETCAPABILITIES' && q('SERVICE') === 'WFS' && path.wfs.test(u.pathname)) return route.fulfill({ headers: head, body: wfs([['ms:dzialki', 'dzialki'], ['ms:budynki', 'Budynki powiatu'], ['ms:adresy', 'Punkty adresowe']]) })
    return route.fulfill({ status: 404, headers: head, body: '' })
  })
}
async function check(app: App, page: Page, url: string) {
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Z adresu' }).click()
  await page.getByRole('dialog').getByLabel('Adres usługi').fill(url)
  await page.getByRole('dialog').getByRole('button', { name: 'Sprawdź usługę' }).click()
}

test('WMS i WFS pod jednym adresem: jedna lista, wybór obraz albo obiekty, grupa na mapie', async ({ app, page }) => {
  await serve(page, { wms: /ows/, wfs: /ows/ })
  await app.open()
  await check(app, page, 'https://powiat.test/ows')
  const d = page.getByRole('dialog')
  const list = d.getByRole('region', { name: 'Warstwy ze wszystkich usług' })
  await expect(list.locator('.t')).toHaveText(['Działki ewidencyjne', 'Budynki powiatu', 'Osnowa', 'Punkty adresowe'])
  await expect(list.locator('select')).toHaveCount(2)
  await expect(list.getByText('obiekty (WFS)', { exact: true }).last()).toBeVisible()
  // Nic nie wychodzi poza okno.
  expect(await d.locator('.body').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  await list.getByRole('checkbox', { name: /Działki/ }).check()
  await list.getByRole('checkbox', { name: /Osnowa/ }).check()
  await list.getByRole('checkbox', { name: /Budynki/ }).check()
  await list.getByLabel('Jak dodać warstwę Budynki powiatu').selectOption('wfs')
  await list.getByLabel('Nazwa na liście').fill('Powiat')
  await list.getByRole('button', { name: 'Dodaj zaznaczone (3)' }).click()
  await expect(d).toBeHidden()
  const services = () => page.evaluate(() => (JSON.parse(localStorage.getItem('pikieta.ui.v1') ?? '{}').services ?? []).map((s: Record<string, string>) => [s.kind, s.layers, s.label]))
  await expect.poll(services).toEqual([
    ['wms', 'dzialki,osnowa', 'Powiat (WMS)'],
    ['wfs', 'ms:budynki', 'Budynki powiatu'],
  ])
  await app.layers()
  await expect(page.locator('section.layers')).toContainText('Powiat')
})

test('bliźniaczy adres WFS obok WMS, a pojedyncza usługa ma dalej swoje opcje', async ({ app, page }) => {
  await serve(page, { wms: /\/WMS\//, wfs: /\/WFS\// })
  await app.open()
  await check(app, page, 'https://powiat.test/WMS/egib?SERVICE=WMS&REQUEST=GetCapabilities')
  const d = page.getByRole('dialog')
  const pills = d.getByRole('group', { name: 'Znalezione źródła' })
  await expect(pills.getByRole('button', { name: /Razem WMS \+ WFS/ })).toHaveAttribute('aria-pressed', 'true')
  await d.getByRole('radio', { name: 'obiekty' }).check()
  await expect(d.getByLabel('Jak dodać warstwę Działki ewidencyjne')).toHaveValue('wfs')
  await pills.getByRole('button', { name: /^WFS/ }).click()
  await expect(d.getByText('Pobieranie obiektów')).toBeVisible()
  await expect(d.getByRole('button', { name: 'O usłudze' })).toBeVisible()
})

test('łączenie po nazwie i tytule, bez łączenia powtórzonych tytułów', () => {
  const p = (kind: 'wms' | 'wfs', offers: [string, string][]) => ({ kind, url: '', title: '', cors: true, offers: offers.map(([name, title]) => ({ name, title, crs: [] })) })
  const names = (a: ReturnType<typeof p>, b: ReturnType<typeof p>) => joinOffers([a, b]).map((j) => [j.title, j.items.map((i) => i.offer.name).join('=')])
  expect(names(p('wms', [['a', 'Mapa'], ['b', 'Mapa']]), p('wfs', [['x', 'Mapa'], ['ns:B', 'Be']]))).toEqual([['Mapa', 'a'], ['Mapa', 'b=ns:B'], ['Mapa', 'x']])
  expect(names(p('wms', [['l1', 'Osnowa pozioma']]), p('wfs', [['q', 'osnowa POZIOMA']]))).toEqual([['Osnowa pozioma', 'l1=q']])
  expect(twinUrl('https://wms.powiat.pl/wss/service/WMS/x', 'wfs')).toBe('https://wfs.powiat.pl/wss/service/WFS/x')
  expect(twinUrl('https://powiat.pl/ows', 'wfs')).toBeNull()
})
