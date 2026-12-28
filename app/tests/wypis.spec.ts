// Wypis z pliku EGiB: treść, ukrywanie danych osobowych, rysunek w skali; GML do GeoPackage z klasami jako warstwami.
import { extractHtml, fitScale, sketchSvg, type Extract } from '../src/lib/pl/wypis'
import { expect, test } from './app'

const square = (n: number, e: number, a: number): [number, number][] => [[n, e], [n, e + a], [n + a, e + a], [n + a, e], [n, e]]
const X: Extract = {
  i: 1, id: '1.0001.<b>7', kw: 'TE1S/1/1', dokument: '', pole: 0.25, dokladnosc: '1',
  uzytki: [{ ofu: 'R', ozu: 'R', ozk: 'IIIb', pole: 0.2 }],
  obreb: { id: '1.0001', nazwa: 'Obręb' }, jednostkaEwid: { id: '1', nazwa: '' }, adresy: [],
  jednostka: { id: '1.0001.G1', grupa: '7', dzialki: ['1.0001.7'], ile: 1, udzialy: [{ wladanie: false, prawo: '1', licznik: '1', mianownik: '1', podmioty: [{ i: 5, typ: 'osoba', nazwa: '<img src=x onerror=alert(1)>', ojciec: '', matka: '', pesel: '00000000009', regon: '', status: '1', adresy: [], czlonkowie: [] }] }] },
  budynki: [], brak: [],
  rysunek: { bbox: [5000, 7000, 5050, 7050], rzeczy: [['działka', 1, '7', [square(5000, 7000, 50)]], ['działka', 2, '8', [square(5000, 7050, 50)]], ['punkt', 3, '1', [[[5000, 7000]]]], ['punkt', 4, '2', [[[5000, 7100]]]]] },
}
const opts = { owners: true, pesel: false, sketch: true, scale: 0, source: 'a.gml', crs: 'PL-2000', date: new Date(2026, 0, 2) }

test('treść z pliku nie staje się kodem strony, a dane osobowe da się pominąć', () => {
  const full = extractHtml([X], opts)
  expect(full).not.toContain('<img')
  expect(full).not.toContain('<b>7')
  expect(full).toContain('własność (1)')
  expect(full).toContain('Suma pól użytków różni się')
  expect(full).not.toContain('00000000009')
  expect(extractHtml([X], { ...opts, pesel: true })).toContain('PESEL 00000000009')
  const plain = extractHtml([X], { ...opts, owners: false, pesel: true })
  for (const secret of ['onerror', '00000000009', 'TE1S/1/1']) expect(plain).not.toContain(secret)
  expect(plain).toContain('1.0001.G1')
})

test('rysunek: skala, położenie i punkty graniczne własnej działki', () => {
  expect(fitScale([0, 0, 60, 60])).toBe(1000)
  expect(fitScale([0, 0, 50, 60])).toBe(500)
  expect(fitScale([0, 0, 90000, 10])).toBe(25000)
  const svg = sketchSvg(X, 500)
  // 50 m w skali 1:500 to 100 mm, a środek działki leży pośrodku rysunku 178 × 120 mm.
  expect(svg).toContain('d="M39.00 110.00L139.00 110.00L139.00 10.00L39.00 10.00')
  expect(svg.match(/<circle/g)).toHaveLength(1)
  expect(svg).toContain('Skala 1:500')
  expect(svg).toContain('width="178mm"')
})

test('okno wypisu dla działki z panelu', async ({ app, page }) => {
  page.setDefaultTimeout(5000)
  await app.open()
  await app.loadLayer('egib-wypis.gml')
  await app.classes()
  await page.getByLabel('Klasa obiektów').selectOption('EGB_DzialkaEwidencyjna')
  await page.locator('.tframe tbody').getByText('10/1', { exact: true }).first().click()
  await app.layerTab('Obiekt')
  await page.locator('.picked').getByRole('button', { name: 'Wypis' }).click()
  const d = page.getByRole('dialog')
  const doc = d.frameLocator('iframe')
  await expect(doc.locator('h1')).toHaveText('Działka ewidencyjna 999999_9.0001.10/1')
  await expect(doc.locator('body')).toContainText('Spółdzielnia Testowa & Wspólnicy')
  await expect(doc.locator('body')).toContainText('użytkowanie (4)')
  await expect(doc.locator('body')).toContainText('garaż (2) 18,00 m²')
  await expect(doc.locator('body')).not.toContainText('00000000001')
  if (process.env.ZRZUT) await doc.locator('html').evaluate((e) => e.ownerDocument.documentElement.outerHTML).then((h) => import('node:fs').then((f) => f.writeFileSync(`${process.env.ZRZUT}/wypis.html`, '<!doctype html>' + h)))
  await d.getByLabel('Skala').selectOption('1000')
  await expect(doc.locator('svg')).toContainText('Skala 1:1000')
  await d.getByLabel('Właściciele i księgi wieczyste').uncheck()
  await expect(doc.locator('body')).not.toContainText('Przykładowa')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/wypis-okno.png` })
  const file = await app.save(() => d.getByRole('button', { name: 'Zapisz HTML' }).click())
  expect(file.name).toBe('dzialka_999999_9.0001.10_1.html')
})

test('GML do GeoPackage w przeglądarce: każda klasa osobną warstwą, zmiany zostają', async ({ app, page }) => {
  await app.open()
  await app.loadLayer('egib-wypis.gml')
  await app.classes()
  await page.getByLabel('Klasa obiektów').selectOption('EGB_DzialkaEwidencyjna')
  await page.getByTitle('Tryb edycji atrybutów').click()
  const kw = page.getByLabel(/^numerKW, wiersz 1$/)
  await kw.fill('TE1S/00077777/7')
  await kw.press('Enter')
  const gpkg = await app.save(() => page.getByRole('button', { name: 'GeoPackage', exact: true }).click())
  expect(gpkg.name).toBe('egib-wypis.gpkg')
  const text = gpkg.bytes.toString('latin1')
  expect(text.slice(0, 15)).toBe('SQLite format 3')
  for (const t of ['EGB_DzialkaEwidencyjna', 'EGB_OsobaFizyczna', 'EGB_Budynek', 'TE1S/00077777/7']) expect(text).toContain(t)
  if (process.env.ZRZUT) (await import('node:fs')).writeFileSync(`${process.env.ZRZUT}/wypis.gpkg`, gpkg.bytes)
})
