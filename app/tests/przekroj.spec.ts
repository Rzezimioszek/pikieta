// Przekrój: rachunek przecięć i rysunek z rastra, linii z wysokościami i działek.
import { axisOf, crossBody, crossLine, crossPolygon, project, samples } from '../src/lib/section/geometry'
import { App, expect, test } from './app'

test('geometria przekroju', () => {
  // Oś 10 m na wschód i 10 m na północ.
  const a = axisOf([[0, 0], [0, 0], [10, 0], [10, 10]])
  expect(a.d).toEqual([0, 10, 20])
  expect(samples(a, 4).map((s) => s.d)).toEqual([0, 10 / 3, 20 / 3, 10, 10 + 10 / 3, 10 + 20 / 3, 20])
  expect(project(a, [4, -2])).toEqual({ d: 4, off: 2 })
  expect(project(a, [4, 1]).off).toBeCloseTo(-1)
  // Wodociąg w poprzek obu odcinków; wysokość w miejscu przecięcia.
  const hits = crossLine(a, [[5, -5, 100], [5, 5, 102], [15, 5, 104]])
  expect(hits.map((h) => [h.d, h.z])).toEqual([[5, 101], [15, 103]])
  // Wierzchołek dokładnie na osi daje jedno przecięcie, linia leżąca na osi żadnego.
  expect(crossLine(a, [[3, -1, 1], [3, 0, 2], [3, 1, 3]])).toHaveLength(1)
  expect(crossLine(a, [[1, 0, 1], [9, 0, 1]])).toHaveLength(0)
  // Działka z otworem: dwa zakresy; działka obejmująca początek osi jest ucięta na zerze.
  const flat = (r: number[][]) => r.map((p): [number, number, number] => [p[0], p[1], NaN])
  const box = (x: number, y: number, s: number) => flat([[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]])
  expect(crossPolygon(a, [box(2, -3, 6), box(4, -1, 2)]).map(([p, q]) => [p.d, q.d])).toEqual([[2, 4], [6, 8]])
  expect(crossPolygon(a, [box(-5, -3, 6)]).map(([p, q]) => [p.d, q.d])).toEqual([[0, 1]])
  // Przez załamanie osi ta sama działka to jeden zakres.
  expect(crossBody(a, [{ t: 'polygon', rings: [box(8, -2, 5)] }], 1).spans).toEqual([[8, 13]])
  // Dach dwuspadowy: rzędne na brzegach i w kalenicy.
  const roof = crossPolygon(a, [[[2, -3, 5], [5, -3, 8], [5, 3, 8], [2, 3, 5], [2, -3, 5]]])
  expect(roof.map(([p, q]) => [p.d, p.z, q.d, q.z])).toEqual([[2, 5, 5, 8]])
  // Studnia (odcinek pionowy) 0,5 m od osi i druga za daleko.
  const well = (y: number) => ({ t: 'line' as const, p: [[4, y, 98], [4, y, 101]] as [number, number, number][] })
  expect(crossBody(a, [well(0.5), well(3)], 1).marks).toEqual([{ d: 4, z: 98, top: 101 }])
})

/** Teren 100 × 40 m: H = 100 + 0,05·x. */
function dem(): Buffer {
  const rows = Array.from({ length: 40 }, () => Array.from({ length: 100 }, (_, c) => (100 + 0.05 * (c + 0.5)).toFixed(3)).join(' '))
  return Buffer.from(['ncols 100', 'nrows 40', 'xllcorner 637000', 'yllcorner 487000', 'cellsize 1', 'NODATA_value -9999', ...rows, ''].join('\n'))
}
const crs = { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2180' } }
const geojson = (features: object[]) => Buffer.from(JSON.stringify({ type: 'FeatureCollection', crs, features }))
async function load(app: App, name: string, buffer: Buffer) {
  const panel = await app.layers()
  const chooser = app.page.waitForEvent('filechooser')
  await panel.getByRole('button', { name: 'Dodaj plik' }).click()
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer })
  await expect(app.page.locator('strong.title')).toHaveText(name)
}

test('przekrój z punktów: teren, wodociąg z rzędną, działki, PDF w skali', async ({ app, page }) => {
  const points = [
    { id: 'A1', x: 487020, y: 637010, h: null, code: '' },
    { id: 'A2', x: 487020, y: 637090, h: null, code: '' },
  ]
  await app.open({ crs: 'EPSG:2180', points }, App.view(637050, 487020, 0.2, 2180))
  await load(app, 'teren.asc', dem())
  await load(app, 'woda.geojson', geojson([{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[637040, 487000, 99.5], [637040, 487040, 100.5]] } }]))
  const plot = (nr: string, x: number) => ({ type: 'Feature', properties: { nr }, geometry: { type: 'Polygon', coordinates: [[[x, 487000], [x + 30, 487000], [x + 30, 487040], [x, 487040], [x, 487000]]] } })
  await load(app, 'dzialki.geojson', geojson([plot('12/1', 637010), plot('12/2', 637040)]))
  await app.tab('Mapa')
  await page.getByRole('tab', { name: 'Punkty', exact: true }).click()
  await page.getByTitle('Zaznacz wszystkie widoczne').first().click()
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Przekrój' }).click()
  const s = page.locator('.section')
  await s.getByRole('button', { name: 'Z zaznaczonych punktów' }).click()
  const paper = s.locator('.paper svg')
  await expect(paper).toContainText('100.50')
  await expect(paper).toContainText('104.50')
  // Przewód 30 m od początku na rzędnej 100,00 (linia wznosi się od 99,5 do 100,5).
  await expect(paper).toContainText('100.00')
  await expect(paper).toContainText('A1')
  await expect(paper).toContainText('dzialki')
  await s.getByLabel('Skala pozioma').selectOption('500')
  await s.getByLabel('Skala pionowa').selectOption('100')
  await expect(paper).toContainText('Skala pozioma 1:500, pionowa 1:100')
  if (process.env.ZRZUT) await s.screenshot({ path: `${process.env.ZRZUT}/przekroj.png` })
  // 80 m w skali 1:500 to 160 mm.
  const svg = (await app.save(() => s.getByRole('button', { name: 'SVG' }).click())).bytes.toString()
  const x = [...svg.matchAll(/<line x1="1" y1="[\d.]+" x2="([\d.]+)"/g)].map((m) => Number(m[1]))
  expect(Math.max(...x)).toBeCloseTo(27 + 160, 1)
  const pdf = await app.save(() => s.getByRole('button', { name: 'Zapisz PDF w skali' }).click())
  if (process.env.ZRZUT) (await import('node:fs')).writeFileSync(`${process.env.ZRZUT}/przekroj.pdf`, pdf.bytes)
  expect(pdf.name).toMatch(/_przekroj\.pdf$/)
  expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-')

  // Ten sam przekrój na arkuszu wydruku, w skali z okna.
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Wydruki' }).click()
  const d = page.getByRole('dialog', { name: 'Wydruki' })
  await d.getByRole('button', { name: /^Pusty arkusz/ }).click()
  await d.getByRole('button', { name: 'Przekrój', exact: true }).click()
  await expect(d.locator('.sheet')).toContainText('Skala pozioma 1:500, pionowa 1:100', { timeout: 15_000 })
  await d.getByLabel('Skala pozioma 1:').fill('200')
  await d.getByLabel('Skala pozioma 1:').press('Enter')
  await expect(d.getByText(/jest przycięty/)).toBeVisible()
  for (const name of ['Skala pozioma 1:', 'Skala pionowa 1:']) {
    await d.getByLabel(name).fill('0')
    await d.getByLabel(name).press('Enter')
  }
  await expect(d.getByText(/jest przycięty/)).toHaveCount(0)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/przekroj2.png` })
})
