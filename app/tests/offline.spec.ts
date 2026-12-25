// Mapa offline: wycinek usługi do pliku GeoTIFF, powrót po przeładowaniu bez sieci.
import { crc32, deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
import { App, expect, test } from './app'

const [N, E] = [486760, 637220]

/** Cztery ćwiartki o różnych barwach wokół punktu (E, N), narysowane dla zasięgu z zapytania. */
function quarters(bbox: number[], w: number, h: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const [len, crc] = [Buffer.alloc(4), Buffer.alloc(4)]
    len.writeUInt32BE(data.length)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head.set([8, 2], 8)
  const rows = Array.from({ length: h }, (_, r) => {
    const north = bbox[3] - ((r + 0.5) * (bbox[3] - bbox[1])) / h > N
    const row = Buffer.alloc(1 + w * 3)
    for (let c = 0; c < w; c++) {
      const east = bbox[0] + ((c + 0.5) * (bbox[2] - bbox[0])) / w > E
      row.set(north ? (east ? [255, 0, 0] : [0, 160, 0]) : east ? [0, 0, 255] : [255, 200, 0], 1 + c * 3)
    }
    return row
  })
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))])
}

test('wycinek usługi trafia do GeoTIFF i wraca po przeładowaniu bez sieci', async ({ app, page }) => {
  test.setTimeout(90_000)
  let online = true
  let asked = 0
  await page.route('https://mapy.example/**', (route) => {
    if (!online) return route.abort()
    asked++
    const q = new URL(route.request().url()).searchParams
    const body = quarters(q.get('BBOX')!.split(',').map(Number), Number(q.get('WIDTH')), Number(q.get('HEIGHT')))
    return route.fulfill({ body, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } })
  })
  const service = { id: 'mapy', kind: 'wms', label: 'Mapy próbne', group: '', url: 'https://mapy.example/wms', layers: 'a', cors: true, attribution: 'Autor map', user: true }
  await app.open({ crs: 'EPSG:2180', ui: { services: [service], layers: [{ id: 'mapy', visible: true, opacity: 1 }] } }, App.view(E, N, 0.5, 2180))
  await app.tab('Usługi sieciowe')
  await page.getByRole('button', { name: 'Mapa offline' }).click()
  const w = page.locator('.offline')
  await expect(w).toContainText('Mapy próbne')
  await w.getByLabel('Piksel w terenie [m]').selectOption('0.1')
  await expect(w).toContainText(/fragmentów do pobrania: [2-9]/)
  await w.getByRole('button', { name: 'Pobierz mapę' }).click()
  await expect(page.getByText(/Mapa offline jest na liście warstw/)).toBeVisible({ timeout: 60_000 })
  expect(asked).toBeGreaterThan(2)
  await expect(w.getByText('mapa_offline.tif')).toBeVisible()

  const f = await app.save(() => w.getByRole('button', { name: 'Zapisz do pliku' }).click())
  expect(f.bytes.subarray(0, 4)).toEqual(Buffer.from([0x49, 0x49, 42, 0]))
  if (process.env.ZRZUT) {
    writeFileSync(`${process.env.ZRZUT}/offline.tif`, f.bytes)
    await page.screenshot({ path: `${process.env.ZRZUT}/offline.png` })
  }

  // Przycisk poniżej krawędzi ekranu przewija okno narzędzia, a nie cały program.
  expect(await page.locator('.app').evaluate((e) => e.scrollTop)).toBe(0)

  // Bez sieci i bez usługi: na mapie zostaje obraz z pamięci, w tym samym miejscu.
  online = false
  await page.evaluate(() => {
    const k = 'pikieta.ui.v1'
    const ui = JSON.parse(localStorage.getItem(k)!)
    ui.layers = []
    localStorage.setItem(k, JSON.stringify(ui))
  })
  expect((await app.ui()).rasters).toMatchObject([{ name: 'mapa_offline.tif', stored: expect.any(String) }])
  await app.reload()
  const colour = async (e: number, n: number) => {
    const [x, y] = await app.at([E, N], [e, n], 0.5)
    const png = (await page.screenshot({ clip: { x: x - 1, y: y - 1, width: 2, height: 2 } })).toString('base64')
    return page.evaluate(async (b) => {
      const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${b}`)).blob())
      const c = new OffscreenCanvas(2, 2).getContext('2d')!
      c.drawImage(i, 0, 0)
      const [r, g, bl] = c.getImageData(0, 0, 1, 1).data
      return r > 200 && g > 150 ? 'żółty' : r > 200 ? 'czerwony' : bl > 200 ? 'niebieski' : g > 120 && r < 60 ? 'zielony' : `${r},${g},${bl}`
    }, png)
  }
  const box = page.getByPlaceholder(/Działka, adres/)
  await box.fill(App.view(E, N, 0.5, 2180))
  await box.press('Enter')
  await page.locator('.bubble').first().click()
  await expect(w).toHaveCount(0)
  await expect.poll(() => colour(E + 4, N + 4), { timeout: 20_000 }).toBe('czerwony')
  expect(await colour(E - 4, N + 4)).toBe('zielony')
  expect(await colour(E + 4, N - 4)).toBe('niebieski')
  expect(await colour(E - 4, N - 4)).toBe('żółty')
})

test('OpenStreetMap nie pozwala na pobieranie na zapas', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', ui: { basemap: 'osm-world' } }, App.view(E, N, 0.5, 2180))
  await app.tab('Usługi sieciowe')
  await page.getByRole('button', { name: 'Mapa offline' }).click()
  await expect(page.getByText(/Regulamin serwera OpenStreetMap/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pobierz mapę' })).toBeDisabled()
})
