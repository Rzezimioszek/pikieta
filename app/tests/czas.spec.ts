// Usługi WMS z wymiarem czasu (suwak daty) i porównanie dwóch map przesuwaną linią.
import { deflateSync } from 'node:zlib'
import { period, stepAt, timeSteps, yearOff } from '../src/lib/wmstime'
import { type App, expect, test } from './app'

/** Jednobarwny obraz PNG większy niż mapa: OpenLayers rysuje go w rozmiarze pliku, a nie zapytania. */
function png(r: number, g: number, b: number): Buffer {
  const crc = (d: Buffer) => {
    let c = ~0
    for (const x of d) {
      c ^= x
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
    }
    return ~c >>> 0
  }
  const part = (t: string, d: Buffer) => {
    const body = Buffer.concat([Buffer.from(t), d])
    const out = Buffer.alloc(8 + body.length)
    out.writeUInt32BE(d.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc(body), 4 + body.length)
    return out
  }
  const W = 1200
  const row = Buffer.concat([Buffer.from([0]), ...Array(W).fill(Buffer.from([r, g, b]))])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', Buffer.from([0, 0, W >> 8, W & 255, 0, 0, W >> 8, W & 255, 8, 2, 0, 0, 0])), part('IDAT', deflateSync(Buffer.concat(Array(W).fill(row)))), part('IEND', Buffer.alloc(0))])
}
const RED = png(255, 0, 0)
const BLUE = png(0, 0, 255)
const VIEW = '?widok=637240,486760,0.5,2180&podklad=orto-czas&daty=orto-czas~2003-01-01'
test.use({ answers: { 'TIME=2003-01-01': RED, 'TIME=2002-01-01': BLUE, 'TIME=2012': BLUE } })

/** Kolor mapy w miejscu podanym jako część szerokości i wysokości. */
async function colour(app: App, fx: number, fy: number): Promise<number[]> {
  const b = (await app.page.locator('.map').boundingBox())!
  const shot = await app.page.screenshot({ clip: { x: Math.round(b.x + b.width * fx), y: Math.round(b.y + b.height * fy), width: 1, height: 1 } })
  return app.page.evaluate(async (d) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${d}`)).blob())
    const c = new OffscreenCanvas(1, 1).getContext('2d')!
    c.drawImage(img, 0, 0)
    return [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  }, shot.toString('base64'))
}

test('daty z opisu usługi: lista, przedział, koniec miesiąca, teraz', () => {
  expect(period('P1M')).toEqual({ months: 1, ms: 0 })
  expect(period('PT15M')).toEqual({ months: 0, ms: 900_000 })
  expect(period('P0D')).toBeNull()
  expect(timeSteps('2020-01-31/2020-04-30/P1M')).toEqual(['2020-01-31', '2020-02-29', '2020-03-31', '2020-04-30'])
  expect(timeSteps('2021,2019, 2020')).toEqual(['2019', '2020', '2021'])
  expect(timeSteps('2020-01-01T00:00:00.000Z/2020-01-02T00:00:00.000Z/PT12H')).toEqual(['2020-01-01T00:00:00.000Z', '2020-01-01T12:00:00.000Z', '2020-01-02T00:00:00.000Z'])
  const s = timeSteps('1995-01-01/present/P1M', new Date('2026-12-26'))
  expect([s.length, s[0], s.at(-1)]).toEqual([384, '1995-01-01', '2026-12-01'])
  expect(timeSteps('bzdura')).toEqual([])
  expect(s[stepAt(s, '2003-05-17')]).toBe('2003-05-01')
  expect(s[yearOff(s, stepAt(s, '2003-05-01'), -1)]).toBe('2002-05-01')
})

test('ortofotomapa archiwalna: data z odnośnika, zmiana suwakiem, zapis w projekcie', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await expect.poll(() => colour(app, 0.5, 0.5)).toEqual([255, 0, 0])
  await app.layers()
  const time = page.getByRole('group', { name: 'Data: Ortofotomapa archiwalna' })
  await expect(time.locator('output')).toHaveText('styczeń 2003')
  await time.getByRole('button', { name: 'Rok wcześniej' }).click()
  await expect(time.locator('output')).toHaveText('styczeń 2002')
  await expect.poll(() => colour(app, 0.5, 0.5)).toEqual([0, 0, 255])
  await app.tab('Projekt')
  const f = await app.save(() => page.keyboard.press('Control+s'))
  expect(JSON.parse(f.bytes.toString()).map.times).toEqual({ 'orto-czas': '2002-01-01' })
  await app.reload()
  await expect(time.locator('output')).toHaveText('styczeń 2002')
})

test('porównanie: dwie daty po obu stronach linii, przeciąganie, wspólny widok', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Porównanie', exact: true }).click()
  const tool = page.locator('.tool')
  await expect(tool.getByLabel('Druga mapa')).toHaveValue('b:orto-czas')
  // Druga mapa ma własną datę: na początku najnowszą.
  const slider = tool.getByRole('slider', { name: 'Data obrazu' })
  await expect(slider).toHaveCount(2)
  const second = tool.getByRole('group', { name: /^Data:/ }).nth(1)
  await slider.nth(1).fill(String((2012 - 1995) * 12))
  await expect(second.locator('output')).toHaveText('styczeń 2012')
  await tool.getByRole('button', { name: 'Zwiń do bąbelka' }).click()
  await expect.poll(() => colour(app, 0.3, 0.6)).toEqual([255, 0, 0])
  await expect.poll(() => colour(app, 0.6, 0.6)).toEqual([0, 0, 255])
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/porownanie.png` })
  // Przeciągnięcie linii w lewo odsłania drugą mapę.
  const line = page.getByRole('slider', { name: 'Linia porównania map' })
  const [m, l] = [(await page.locator('.map').boundingBox())!, (await line.boundingBox())!]
  await page.mouse.move(l.x + l.width / 2, l.y + 200)
  await page.mouse.down()
  await page.mouse.move(m.x + m.width * 0.2, l.y + 200, { steps: 5 })
  await page.mouse.up()
  await expect.poll(() => colour(app, 0.3, 0.6)).toEqual([0, 0, 255])
  await line.press('ArrowRight')
  await expect(line).toHaveAttribute('aria-valuenow', '22')
  // Zamknięcie narzędzia kończy porównanie.
  await page.getByRole('button', { name: 'Porównanie map', exact: true }).click()
  await tool.getByRole('button', { name: 'Zamknij', exact: true }).click()
  await expect(line).toHaveCount(0)
  await expect.poll(() => colour(app, 0.6, 0.6)).toEqual([255, 0, 0])
})

test('porównanie po ponownym otwarciu i zmianie układu, także z warstwą z pliku', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', ui: { bubbles: ['compare'], times: { 'orto-czas': '2003-01-01' } } }, VIEW)
  await app.loadLayer('dzialki.geojson')
  // Bez dat w odpowiedziach druga mapa jest biała, a pierwsza czerwona.
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByLabel('Układ współrzędnych').selectOption('EPSG:2178')
  const [w, v] = [page.getByRole('slider', { name: 'Linia porównania map' }), page.locator('.other .ol-viewport')]
  await expect(w).toBeVisible()
  await expect(v).toBeAttached()
  await w.press('ArrowLeft')
  await expect(w).toHaveAttribute('aria-valuenow', '48')
  // Płótno warstw z plików jest na obu mapach.
  await expect.poll(() => page.locator('.other .ol-layers canvas').count()).toBeGreaterThan(0)
})
