// Usługi GUGiK z zapisanymi odpowiedziami: bez sieci, więc test nie zależy od serwerów.
import { CATALOGS, readCatalog, unique } from '../src/lib/pl/register-read.js'
import { readFileSync } from 'node:fs'
import { App, expect, test } from './app'

const data = (n: string) => readFileSync(new URL(`./data/uslugi/${n}`, import.meta.url))

test.use({
  answers: {
    'eziudp/api.php': data('eziudp-1209.json'),
    'request=GetCountyById': '0\n560000,190000,600000,230000|1209|myślenicki',
    'request=GetParcelById&': data('uldk-dzialka.txt'),
    'EGIB/WFS/UslugaZbiorcza': data('egib-dzialki.xml'),
  },
})

test('EZiUDP: wyszukiwanie i adresy usług', async ({ app, page }) => {
  await app.open()
  await app.tab('Usługi sieciowe')
  await page.getByRole('button', { name: 'EZiUDP', exact: true }).click()
  await page.locator('.ez input').first().fill('1209')
  await page.getByRole('button', { name: 'Szukaj', exact: true }).click()
  await expect(page.locator('.ez')).toContainText('Zbiory: 3')
  await expect(page.locator('.ez')).toContainText('Starosta Powiatu Myślenickiego')
  // Wąski panel: nic nie wystaje w bok, a usługi otwierają się tuż pod wybranym zbiorem.
  const ez = page.locator('.ez')
  expect(await ez.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
  await expect(ez.getByLabel('Organ', { exact: true })).toBeHidden()
  await ez.locator('.card').first().click()
  const [card, inside, next] = [await ez.locator('.card').first().boundingBox(), await ez.locator('li .right').boundingBox(), await ez.locator('.card').nth(1).boundingBox()]
  expect(inside!.y).toBeGreaterThanOrEqual(card!.y + card!.height - 2)
  expect(next!.y).toBeGreaterThanOrEqual(inside!.y + inside!.height - 1)
  await ez.locator('.card').first().click()
  await expect(ez.locator('li .right')).toHaveCount(0)
  // W poszerzonym oknie szczegóły są w drugiej kolumnie.
  await page.getByRole('button', { name: 'Poszerz: okno nad mapą i tabelą' }).click()
  // Zwinięte są tylko rzadsze pola wyszukiwania; usługi centralne zostają na wierzchu.
  await expect(ez.getByRole('button', { name: 'Usługi centralne' })).toBeVisible()
  await expect(ez.getByLabel('Organ', { exact: true })).toBeHidden()
  await ez.getByText('Więcej parametrów wyszukiwania').click()
  await expect(ez.getByLabel('Organ', { exact: true })).toBeVisible()
  await ez.getByText('Więcej parametrów wyszukiwania').click()
  // Dwie kolumny: lista zbiorów i szczegóły wybranego.
  await page.locator('.ez .card').first().click()
  await expect(page.getByTitle('Dodaj warstwę z https://wms.myslenicki.pl/iip/ows?service=WMS&request=GetCapabilities')).toBeVisible()
  const [list, details] = [await page.locator('.ez .left').boundingBox(), await page.locator('.ez .right').boundingBox()]
  expect(details!.x).toBeGreaterThan(list!.x + list!.width - 1)
  await page.locator('.ez .head select').first().selectOption('csw')
  await expect(page.locator('.ez .count')).toContainText('/ 3')
})

test('pobranie działek EGiB z listy identyfikatorów', async ({ app, page }) => {
  await app.open({ ui: { active: { kind: 'download' } } })
  await page.getByRole('radio', { name: 'Lista identyfikatorów' }).check()
  await page.locator('.download textarea').fill('120907_4.0001.1')
  // W przeglądarce domyślnie warstwa w programie, bez pliku.
  await expect(page.getByLabel('Format wyniku')).toHaveValue('temp')
  await page.getByRole('button', { name: 'Pobierz do warstwy' }).click()
  expect(Object.values(await app.classes())).toEqual([1])
  await page.getByLabel('Format wyniku').selectOption('gml')
  const f = await app.save(() => page.getByRole('button', { name: 'Pobierz i zapisz' }).click())
  expect(f.bytes.toString('utf8')).toContain('120907_4.0001.1')
})

test('pobranie do GeoJSON i paczka BDOT10k powiatu', async ({ app, page }) => {
  await app.open({ ui: { active: { kind: 'download' } } })
  await page.getByRole('radio', { name: 'Lista identyfikatorów' }).check()
  await page.locator('.download textarea').fill('120907_4.0001.1')
  await page.getByLabel('Format wyniku').selectOption('geojson')
  const f = await app.save(() => page.getByRole('button', { name: 'Pobierz i zapisz' }).click())
  expect(f.name).toMatch(/\.geojson$/)
  expect(JSON.parse(f.bytes.toString('utf8')).features).toHaveLength(1)
  // Paczka: w przeglądarce adres otwiera przeglądarka.
  await page.locator('.download select').first().selectOption('pkg-bdot-gpkg')
  await page.getByRole('radio', { name: 'Jednostka (kod TERYT)' }).check()
  await page.getByRole('textbox', { name: 'Kod TERYT' }).fill('1209')
  await page.getByRole('button', { name: 'Pobierz paczkę' }).click()
  await expect(page.locator('.download .status')).toContainText('Przeglądarka pobiera BDOT10k powiatu 1209')
})

test('wyszukiwarka: działka po identyfikatorze', async ({ app, page }) => {
  await app.open({}, App.view(7500850, 5788450))
  const s = page.getByPlaceholder(/Działka, adres/)
  await s.fill('120907_4.0001.374/3')
  await s.press('Enter')
  await expect(page.getByText('374/3').first()).toBeVisible()
})

test('usługa bez odpowiedzi: komunikat, bez zawieszenia', async ({ app, page }) => {
  await app.open({ ui: { active: { kind: 'eziudp' } } })
  await page.unrouteAll()
  await page.route(/^https?:\/\/(?!localhost)/, (r) => r.abort())
  await page.getByRole('button', { name: 'Szukaj', exact: true }).click()
  await expect(page.locator('.ez').getByRole('alert')).toContainText(/Brak odpowiedzi/)
})

test('zestaw danych dla powiatu: grupa usług i strefa', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2178', ui: { active: { kind: 'eziudp' } } })
  const ez = page.locator('.ez')
  await ez.locator('input').first().fill('1209')
  await ez.getByText('Zestawy danych i praca bez sieci').click()
  await ez.getByLabel('Zestaw danych', { exact: true }).selectOption({ label: 'Projektowanie' })
  await ez.getByRole('button', { name: 'Wczytaj zestaw' }).click()
  await app.toast(/Zestaw „Projektowanie” dla: powiat myślenicki.*PL-2000 strefa 7/)
  // Ten sam zestaw drugi raz nie powiela warstw ani grup.
  await ez.getByRole('button', { name: 'Wczytaj zestaw' }).click()
  await page.waitForTimeout(500)
  const ui = await app.ui()
  const groups = ui.tree.filter((n: { items?: unknown[] }) => n.items)
  expect(groups).toHaveLength(1)
  expect(groups[0]).toMatchObject({ name: 'Projektowanie: myślenicki', items: [{ ref: 's:kiut' }, { ref: 's:kieg' }, { ref: 's:kimp' }, { ref: 's:gdos' }] })
  expect(ui.layers.map((l: { id: string }) => l.id)).toEqual(['gdos', 'kimp', 'kieg', 'kiut'])
  // Powiat myślenicki leży przy południku 20°: strefa 7.
  expect((await app.project()).crs).toBe('EPSG:2178')
})

test('wykaz GUGiK: odczyt drzewa folderów', () => {
  expect(CATALOGS.map((c) => c[1])).toEqual(['wms', 'wmts', 'wfs', 'wcs', 'oapif', 'atom'])
  const s = (name: string, serviceUrl: string) => ({ name, serviceUrl })
  const tree = {
    folders: [
      { name: 'Usługi Krajowe WFS', folders: [{ name: 'Osnowa geodezyjna', services: [s(' Osnowa  pozioma', 'http://mapy.geoportal.gov.pl/a'), s('bez adresu', ''), s('zły', 'javascript:alert(1)')] }] },
      { name: 'Usługi INSPIRE ATOM', services: [s('Adresy', 'https://mapy.geoportal.gov.pl/atom/AD')] },
      { name: 'Usługi krajowe', folders: [{ name: 'Dane innych instytucji', folders: [{ name: 'Lasy', services: [s('', 'http://lasy.example.pl/wfs')] }] }] },
    ],
  }
  const got = readCatalog(tree, 'wfs')
  expect(got).toEqual([
    ['wfs', 'Osnowa geodezyjna', 'Osnowa pozioma', 'https://mapy.geoportal.gov.pl/a'],
    ['atom', 'INSPIRE', 'Adresy', 'https://mapy.geoportal.gov.pl/atom/AD'],
    ['wfs', 'Lasy', 'http://lasy.example.pl/wfs', 'http://lasy.example.pl/wfs'],
  ])
  expect(unique([...got, ...got])).toHaveLength(3)
  expect(readCatalog(null, 'wms')).toEqual([])
})

test('wykaz GUGiK: szukanie, rodzaj usługi i przejście do jej warstw', async ({ app, page }) => {
  await page.route('**/PodstawowaOsnowaGeodezyjnaPozioma**', (r) =>
    r.fulfill({
      contentType: 'text/xml',
      headers: { 'access-control-allow-origin': '*' },
      body: '<WMS_Capabilities version="1.3.0" xmlns="http://www.opengis.net/wms"><Service><Title>WMS</Title></Service><Capability><Request><GetMap><Format>image/png</Format></GetMap></Request><Layer><CRS>EPSG:2180</CRS><CRS>EPSG:2178</CRS><Layer><Name>pozioma</Name><Title>Bazowa</Title></Layer></Layer></Capability></WMS_Capabilities>',
    }),
  )
  await app.open()
  await (await app.layers()).getByRole('button', { name: 'Dodaj usługę' }).click()
  const d = page.getByRole('dialog')
  await d.getByRole('button', { name: /pełnym wykazie/ }).click()
  await expect(d.getByRole('tab', { name: 'Wykaz GUGiK' })).toHaveAttribute('aria-selected', 'true')
  // Wykaz jest wbudowany: działa bez sieci.
  await expect(d.locator('summary').first()).toBeVisible()
  expect(await d.locator('summary').count()).toBeGreaterThan(40)
  await d.getByLabel('Szukaj w wykazie GUGiK').fill('osnowa pozioma')
  await d.getByRole('button', { name: /^WMS/ }).first().click()
  const rows = d.locator('li button')
  for (const t of await rows.allInnerTexts()) expect(t).toContain('WMS')
  await rows.and(d.locator('[title$="PodstawowaOsnowaGeodezyjnaPozioma"]')).first().click()
  await expect(d.getByLabel('Adres usługi')).toHaveValue(/PodstawowaOsnowaGeodezyjnaPozioma$/)
  await expect(d.locator('.offer')).toHaveCount(1)
  await expect(d.getByLabel('Nazwa na liście')).not.toHaveValue('')
  await d.getByRole('button', { name: 'Wróć do wykazu GUGiK' }).click()
  await expect(d.getByLabel('Szukaj w wykazie GUGiK')).toHaveValue('osnowa pozioma')
})
