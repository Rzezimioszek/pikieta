// Drzewo warstw: grupy, kolejność rysowania między rodzajami warstw, plik projektu w wersji 2.
import { crc32, deflateSync } from 'node:zlib'
import type { Page } from '@playwright/test'
import { App, expect, test } from './app'

/** Jednolity czerwony obraz PNG jako odpowiedź WMS; większy niż mapa, bo OpenLayers go nie skaluje. */
const SIDE = 1600
function redPng(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(8 + body.length)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), 4 + body.length)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(SIDE, 0)
  head.writeUInt32BE(SIDE, 4)
  head.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.from([0, ...Array.from({ length: SIDE }, () => [255, 0, 0]).flat()])
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(Array(SIDE).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const WMS = {
  id: 'u-test',
  user: true,
  label: 'Czerwona',
  url: 'https://wms.example/ows',
  layers: 'a',
  kind: 'wms',
  crs: ['EPSG:2178'],
  group: 'Dodane',
  attribution: '<img src=x onerror="window.wstrzyk=1">test',
}
const seed = { ui: { services: [WMS], layers: [{ id: 'u-test', visible: true, opacity: 1 }] } }
test.use({ answers: { 'wms.example': redPng() } })

/** Kolejność wierszy w drzewie, z wcięciem grup. */
const rows = (page: Page) =>
  page.locator('.tree .node').evaluateAll((els) =>
    els.map((e) => '  '.repeat(e.closest('ul')!.matches('.tree ul') ? 1 : 0) + e.querySelector('.name')!.textContent!.trim()),
  )
/** Udział pikseli niezasłoniętych czerwienią na środku mapy (lekkie wypełnienie działek jeszcze jest czerwone). */
async function notRed(page: Page): Promise<number> {
  const b = (await page.locator('.map').boundingBox())!
  const shot = await page.screenshot({ clip: { x: b.x + b.width / 2 - 100, y: b.y + b.height / 2 - 60, width: 200, height: 120 } })
  return page.evaluate(async (src) => {
    const img = new Image()
    img.src = src
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    let n = 0
    for (let i = 0; i < d.length; i += 4) if (d[i] < 200 || d[i + 1] > 60 || d[i + 2] > 60) n++
    return n / (d.length / 4)
  }, `data:image/png;base64,${shot.toString('base64')}`)
}
const act = async (page: Page, layer: string, action: string) => {
  const more = page.getByRole('button', { name: `Ustawienia: ${layer}`, exact: true })
  if ((await more.getAttribute('aria-expanded')) === 'false') await more.click()
  await page.getByRole('button', { name: `${action}: ${layer}`, exact: true }).click()
}

test('usługa przesunięta nad warstwę z pliku zasłania ją na mapie', async ({ app, page }) => {
  await app.open(seed, App.view(7500850, 5788450))
  await app.loadLayer('dzialki.geojson')
  await app.classes()
  await app.layers()
  expect(await rows(page)).toEqual(['Punkty projektu', 'dzialki.geojson', 'Czerwona'])
  await expect.poll(() => notRed(page)).toBeGreaterThan(0.005)
  expect(await notRed(page), 'WMS leży pod działkami').toBeLessThan(0.9)
  await act(page, 'Czerwona', 'Wyżej')
  expect(await rows(page)).toEqual(['Punkty projektu', 'Czerwona', 'dzialki.geojson'])
  // Etykiety zostają na wierzchu, linie i wypełnienia są zasłonięte.
  const under = await notRed(page)
  await app.reload()
  await app.layers()
  expect(await rows(page)).toEqual(['Punkty projektu', 'Czerwona', 'dzialki.geojson'])
  await act(page, 'Czerwona', 'Niżej')
  await expect.poll(() => notRed(page)).toBeGreaterThan(under * 1.5)
  expect(await page.evaluate(() => (window as { wstrzyk?: number }).wstrzyk), 'opis usługi nie jest HTML-em').toBeUndefined()
})

test('usługa między dwiema warstwami z plików: obie części rysowane osobno', async ({ app, page }) => {
  await app.open(seed, App.view(7500850, 5788450))
  await app.loadLayer('dzialki.geojson')
  await app.classes()
  await app.loadLayer('egib.gml')
  await expect(page.locator('strong.title')).toHaveText('egib.gml')
  await app.classes()
  await app.layers()
  await act(page, 'Czerwona', 'Wyżej')
  expect(await rows(page)).toEqual(['Punkty projektu', 'egib.gml', 'Czerwona', 'dzialki.geojson'])
  await expect.poll(() => notRed(page)).toBeGreaterThan(0.005)
  await page.getByRole('checkbox', { name: 'Widoczna: egib.gml' }).uncheck()
  const only = await notRed(page)
  await page.getByRole('checkbox', { name: 'Widoczna: egib.gml' }).check()
  await expect.poll(() => notRed(page)).toBeGreaterThan(only)
  // Dolna część widoczna po zdjęciu usługi.
  await page.getByRole('checkbox', { name: 'Widoczna: egib.gml' }).uncheck()
  await page.getByRole('checkbox', { name: 'Widoczna: Czerwona' }).uncheck()
  await expect.poll(() => notRed(page)).toBe(1)
})

test('grupa: przeciąganie, wyłączenie, nazwa, rozwiązanie', async ({ app, page }) => {
  await app.open(seed, App.view(7500850, 5788450))
  await app.loadLayer('dzialki.geojson')
  await app.classes()
  await app.layers()
  await page.getByRole('button', { name: 'Nowa grupa', exact: true }).click()
  await page.getByLabel('Nazwa grupy').fill('Ewidencja')
  await page.getByLabel('Nazwa grupy').press('Enter')
  const drag = async (from: string, to: string) => {
    const a = (await page.locator(`[data-grip="${from}"]`).boundingBox())!
    const b = (await page.locator('.node').filter({ hasText: to }).first().boundingBox())!
    await page.mouse.move(a.x + 5, a.y + 8)
    await page.mouse.down()
    await page.mouse.move(b.x + 40, b.y + b.height * 0.6, { steps: 5 })
    await page.mouse.up()
  }
  await drag('Czerwona', 'Ewidencja')
  await drag('dzialki.geojson', 'Ewidencja')
  expect(await rows(page)).toEqual(['Ewidencja', '  dzialki.geojson', '  Czerwona', 'Punkty projektu'])
  const on = await notRed(page)
  expect(on).toBeLessThan(0.9)
  await page.getByRole('checkbox', { name: 'Widoczna grupa: Ewidencja' }).uncheck()
  await expect.poll(() => notRed(page)).toBe(1)
  await expect(page.getByRole('checkbox', { name: 'Widoczna: dzialki.geojson' })).toBeChecked()
  await app.reload()
  await app.layers()
  expect(await rows(page)).toEqual(['Ewidencja', '  dzialki.geojson', '  Czerwona', 'Punkty projektu'])
  await expect(page.getByRole('checkbox', { name: 'Widoczna grupa: Ewidencja' })).not.toBeChecked()
  // Strzałka na skraju grupy wyprowadza z niej warstwę.
  await act(page, 'Czerwona', 'Niżej')
  expect(await rows(page)).toEqual(['Ewidencja', '  dzialki.geojson', 'Czerwona', 'Punkty projektu'])
  await act(page, 'Ewidencja', 'Rozwiąż grupę (warstwy zostają)')
  expect(await rows(page)).toEqual(['dzialki.geojson', 'Czerwona', 'Punkty projektu'])
})

test('projekt w wersji 2: grupy, usługi i widok wracają na czystym urządzeniu', async ({ app, page, browser }) => {
  await app.open({ ...seed, points: [{ id: '1', x: 5788400, y: 7500800, h: null, code: '' }] }, App.view(7500850, 5788450))
  await app.loadLayer('dzialki.geojson')
  await app.classes()
  await app.layers()
  await act(page, 'Czerwona', 'Nowa grupa z tą warstwą')
  await page.getByLabel('Nazwa grupy').press('Enter')
  await act(page, 'dzialki.geojson', 'Niżej')
  await page.getByRole('slider', { name: 'Krycie: dzialki.geojson' }).fill('0.5')
  const want = ['Punkty projektu', 'Grupa 1', '  dzialki.geojson', '  Czerwona']
  expect(await rows(page)).toEqual(want)
  await app.tab('Projekt')
  const saved = await app.save(() => page.keyboard.press('Control+s'))
  const doc = JSON.parse(saved.bytes.toString('utf8'))
  expect(doc.version).toBe(2)

  const ctx = await browser.newContext()
  const other = await ctx.newPage()
  await other.route(/^https?:\/\/(?!localhost)/, (r) => r.fulfill({ body: redPng() }))
  await other.addInitScript(() => delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker)
  const clean = new App(other)
  await clean.open()
  await clean.tab('Projekt')
  const chooser = other.waitForEvent('filechooser')
  await other.getByRole('button', { name: 'Otwórz', exact: true }).click()
  await (await chooser).setFiles({ name: 'a.pikieta', mimeType: 'application/json', buffer: saved.bytes })
  await clean.toast(/Otwarto projekt/)
  await clean.layers()
  expect(await rows(other)).toEqual(want)
  await other.getByRole('button', { name: 'Ustawienia: dzialki.geojson' }).click()
  await expect(other.getByRole('slider', { name: 'Krycie: dzialki.geojson' })).toHaveValue('0.5')
  // Ten sam widok co przy zapisie.
  const again = JSON.parse((await clean.save(() => other.keyboard.press('Control+s'))).bytes.toString('utf8'))
  expect(again.map.view.resolution).toBeCloseTo(doc.map.view.resolution, 6)
  for (const k of [0, 1]) expect(again.map.view.center[k]).toBeCloseTo(doc.map.view.center[k], 2)
  await ctx.close()
})
