// Usługi GUGiK z zapisanymi odpowiedziami: bez sieci, więc test nie zależy od serwerów.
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
