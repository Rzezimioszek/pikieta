// GetFeatureInfo: wybór formatu odpowiedzi WMS i odczyt atrybutów z różnych odmian XML; podkłady z kafli WMTS.
import { displayable, plain } from '../src/lib/infoformat'
import { App, expect, test } from './app'

const [E, N] = [7500000, 5788000]
const FORMATS = ['text/xml', 'text/html', 'application/vnd.ogc.gml', 'text/plain', 'application/json', 'image/png']
// Budowa odpowiedzi KIEG i PRG.
const xml = `<?xml version="1.0"?><FeatureCollection xmlns="http://www.intergraph.com/geomedia/gml" xmlns:gml="http://www.opengis.net/gml"><gml:featureMember><Layer Name="integracja"><Attribute Name="Identyfikator działki">146506_8.0102.9</Attribute><Attribute Name="Pole"> </Attribute></Layer></gml:featureMember></FeatureCollection>`
const gml = `<?xml version="1.0"?><msGMLOutput xmlns:gml="http://www.opengis.net/gml"><gminy_layer><gminy_feature><JPT_NAZWA_>Warszawa</JPT_NAZWA_></gminy_feature></gminy_layer></msGMLOutput>`
const service = (o: object) => ({ id: 'u-1', user: true, kind: 'wms', label: 'Ewidencja', group: 'Moje', url: 'https://wms.example.pl/ows', layers: 'dzialki', crs: ['EPSG:2178'], cors: true, attribution: '', infoFormats: FORMATS, ...o })

test.use({
  answers: {
    'INFO_FORMAT=text/xml': xml,
    'INFO_FORMAT=text/html': '<html><body><table><tr><td>Z HTML</td><td>9</td></tr></table></body></html>',
    'INFO_FORMAT=application/vnd.ogc.gml': gml,
    'INFO_FORMAT=text/plain': "Layer 'dzialki'\n  Feature 1:\n    nr = '9'",
    'INFO_FORMAT=application/json': '{"type":"FeatureCollection","features":[]}',
    // Jedna warstwa pod inną nazwą niż w katalogu i adres kafli przez http, jak w usługach GUGiK.
    'NMT/GRID1/WMTS/ShadedRelief?SERVICE=WMTS&REQUEST=GetCapabilities': `<?xml version="1.0"?><Capabilities xmlns="http://www.opengis.net/wmts/1.0" xmlns:ows="http://www.opengis.net/ows/1.1" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.0.0"><ows:OperationsMetadata><ows:Operation name="GetTile"><ows:DCP><ows:HTTP><ows:Get xlink:href="http://mapy.geoportal.gov.pl/wss/service/PZGIK/NMT/GRID1/WMTS/ShadedRelief?"><ows:Constraint name="GetEncoding"><ows:AllowedValues><ows:Value>KVP</ows:Value></ows:AllowedValues></ows:Constraint></ows:Get></ows:HTTP></ows:DCP></ows:Operation></ows:OperationsMetadata><Contents><Layer><ows:Title>C</ows:Title><ows:WGS84BoundingBox><ows:LowerCorner>13.8 48.8</ows:LowerCorner><ows:UpperCorner>24.4 55</ows:UpperCorner></ows:WGS84BoundingBox><ows:Identifier>Cieniowanie</ows:Identifier><Style isDefault="true"><ows:Identifier>default</ows:Identifier></Style><Format>text/xml</Format><Format>image/jpeg</Format><TileMatrixSetLink><TileMatrixSet>EPSG:2180</TileMatrixSet></TileMatrixSetLink></Layer><TileMatrixSet><ows:Identifier>EPSG:2180</ows:Identifier><ows:SupportedCRS>urn:ogc:def:crs:EPSG::2180</ows:SupportedCRS><TileMatrix><ows:Identifier>EPSG:2180:11</ows:Identifier><ScaleDenominator>1889.88</ScaleDenominator><TopLeftCorner>850000.0 100000.0</TopLeftCorner><TileWidth>512</TileWidth><TileHeight>512</TileHeight><MatrixWidth>3000</MatrixWidth><MatrixHeight>3000</MatrixHeight></TileMatrix></TileMatrixSet></Contents></Capabilities>`,
  },
})

const click = async (app: App) => {
  const b = (await app.page.locator('.map').boundingBox())!
  await app.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
}

test('wybór formatu: tabela z XML, HTML w ramce, tekst; zapamiętany po przeładowaniu', async ({ app, page }) => {
  expect(displayable(FORMATS)).toEqual(FORMATS.slice(0, 5))
  expect(plain('<a href="https://a.pl/r?x=1&print" target="_blank">Pobierz raport</a>')).toBe('Pobierz raport https://a.pl/r?x=1&print')
  expect(plain(' 5 < 6 i 7 > 2 ')).toBe('5 < 6 i 7 > 2')
  await app.open({ ui: { services: [service({})], layers: [{ id: 'u-1', visible: true, opacity: 1 }] } }, App.view(E, N, 0.5))
  await page.waitForTimeout(500)
  const panel = page.locator('.identify')
  await click(app)
  const format = panel.getByLabel('Format odpowiedzi: Ewidencja')
  // Automatycznie najpierw JSON; jest pusty, więc okno mówi, że nic tu nie ma.
  await expect(panel).toHaveCount(1)
  await (await app.layers()).getByRole('button', { name: 'Ustawienia: Ewidencja' }).click()
  const setting = page.getByLabel('Format atrybutów: Ewidencja')
  await expect(setting.locator('option')).toHaveText(['automatycznie', ...FORMATS.slice(0, 5)])
  await setting.selectOption('text/xml')
  await expect(panel.locator('table')).toContainText('Identyfikator działki')
  await expect(panel.locator('table')).toContainText('146506_8.0102.9')
  await expect(panel.locator('table tr')).toHaveCount(1)
  await format.selectOption('application/vnd.ogc.gml')
  await expect(panel.locator('table')).toContainText('Warszawa')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/gfi.png` })
  await panel.getByText('Odpowiedź serwera').click()
  await expect(panel.locator('.raw pre')).toContainText('<msGMLOutput')
  await format.selectOption('text/plain')
  await expect(panel.locator('pre')).toContainText("nr = '9'")
  await format.selectOption('application/json')
  await expect(panel).toContainText('Serwer nie zwrócił obiektów')
  await format.selectOption('text/html')
  await expect(panel.frameLocator('iframe').locator('td').first()).toHaveText('Z HTML')

  expect((await app.ui()).layers[0].info).toBe('text/html')
  await page.reload()
  await app.ready()
  await page.waitForTimeout(800)
  await click(app)
  await expect(panel.frameLocator('iframe').locator('td').first()).toHaveText('Z HTML')
})

test('usługa bez CORS: ramka w wybranym formacie', async ({ app, page }) => {
  await app.open({ ui: { services: [service({ cors: false, url: 'https://zamkniety.example.pl/ows' })], layers: [{ id: 'u-1', visible: true, opacity: 1, info: 'text/xml' }] } }, App.view(E, N, 0.5))
  // Zapytanie strony odpada jak przy braku CORS, a ramka dostaje adres w wybranym formacie.
  await page.route(/zamkniety\.example\.pl/, (r) => (r.request().resourceType() === 'document' ? r.fulfill({ body: xml, contentType: 'text/xml' }) : r.abort()))
  await page.waitForTimeout(500)
  await click(app)
  const frame = page.locator('.identify iframe')
  await expect(frame).toHaveAttribute('src', /INFO_FORMAT=text%2Fxml/)
  await page.locator('.identify').getByLabel('Format odpowiedzi: Ewidencja').selectOption('text/html')
  await expect(frame).toHaveAttribute('src', /INFO_FORMAT=text%2Fhtml/)
})

test('podkład z kafli WMTS, a bez odpowiedzi z WMS', async ({ app, page }) => {
  const asked: string[] = []
  page.on('request', (r) => r.url().includes('geoportal') && asked.push(decodeURIComponent(r.url())))
  await app.open({}, `?widok=${E},${N},0.5,2178&podklad=cien`)
  await expect.poll(() => asked.filter((u) => u.includes('GetTile')).length).toBeGreaterThan(0)
  const tile = asked.find((u) => u.includes('GetTile'))!
  expect(tile).toMatch(/^https:/)
  expect(tile).toMatch(/layer=Cieniowanie/i)
  expect(tile).toMatch(/format=image\/jpeg/i)
  expect(tile).toMatch(/TileCol=19\d\d&TileRow=13\d\d/i)
  // Hipsometria nie ma odpowiedzi w tym teście: opis kafli zawodzi, więc program pyta WMS.
  await (await app.layers()).getByRole('combobox').last().selectOption({ label: 'Hipsometria NMT' })
  await expect.poll(() => asked.some((u) => u.includes('WMS/Hypsometry') && u.includes('GetMap'))).toBe(true)
})
