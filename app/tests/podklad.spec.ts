// Podkład BDOT10k, który po przybliżeniu powyżej 1:10 000 przechodzi w ortofotomapę.
import { deflateSync } from 'node:zlib'
import type { Page } from '@playwright/test'
import { App, expect, test } from './app'

const AT: [number, number] = [637240, 486760]
/** Rozdzielczość mapy w skali 1:`s`, jak w pasku współrzędnych. */
const res = (s: number) => (s * 25.4) / 96 / 1000

function png([r, g, b]: number[]): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    let c = 0xffffffff
    for (const x of body) c = table[(c ^ x) & 255] ^ (c >>> 8)
    const [len, crc] = [Buffer.alloc(4), Buffer.alloc(4)]
    len.writeUInt32BE(data.length)
    crc.writeUInt32BE((c ^ 0xffffffff) >>> 0)
    return Buffer.concat([len, body, crc])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(256, 0)
  head.writeUInt32BE(256, 4)
  head.set([8, 2], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: 256 }, () => Buffer.from([r, g, b])))])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: 256 }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}
const caps = (layer: string, url: string) => `<?xml version="1.0"?><Capabilities xmlns="http://www.opengis.net/wmts/1.0" xmlns:ows="http://www.opengis.net/ows/1.1" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.0.0">
<ows:OperationsMetadata><ows:Operation name="GetTile"><ows:DCP><ows:HTTP><ows:Get xlink:href="${url}?"><ows:Constraint name="GetEncoding"><ows:AllowedValues><ows:Value>KVP</ows:Value></ows:AllowedValues></ows:Constraint></ows:Get></ows:HTTP></ows:DCP></ows:Operation></ows:OperationsMetadata>
<Contents><Layer><ows:Title>${layer}</ows:Title><ows:Identifier>${layer}</ows:Identifier><ows:WGS84BoundingBox><ows:LowerCorner>14 49</ows:LowerCorner><ows:UpperCorner>24.5 55</ows:UpperCorner></ows:WGS84BoundingBox><Style isDefault="true"><ows:Identifier>default</ows:Identifier></Style><Format>image/png</Format><Format>image/jpeg</Format><TileMatrixSetLink><TileMatrixSet>PL</TileMatrixSet></TileMatrixSetLink></Layer>
<TileMatrixSet><ows:Identifier>PL</ows:Identifier><ows:SupportedCRS>urn:ogc:def:crs:EPSG::2180</ows:SupportedCRS>${Array.from({ length: 14 }, (_, i) => `<TileMatrix><ows:Identifier>${i}</ows:Identifier><ScaleDenominator>${7559538.93 / 2 ** i}</ScaleDenominator><TopLeftCorner>850000 100000</TopLeftCorner><TileWidth>256</TileWidth><TileHeight>256</TileHeight><MatrixWidth>${2 ** i + 1}</MatrixWidth><MatrixHeight>${2 ** i + 1}</MatrixHeight></TileMatrix>`).join('')}</TileMatrixSet></Contents></Capabilities>`

const COLORS: [string, string, number[]][] = [['/wmts/BDOT10k', 'BDOT10k', [200, 30, 30]], ['WMTS/StandardResolution', 'ORTOFOTOMAPA', [30, 160, 30]], ['G2_MOBILE_500', 'G2_MOBILE_500', [30, 30, 200]]]
async function serve(page: Page) {
  await page.route(/mapy\.geoportal\.gov\.pl/, (route) => {
    const url = decodeURIComponent(route.request().url())
    const hit = COLORS.find(([part]) => url.includes(part))
    if (!hit) return route.abort()
    const headers = { 'access-control-allow-origin': '*' }
    if (/GetCapabilities/i.test(url)) return route.fulfill({ body: caps(hit[1], url.split('?')[0]), contentType: 'text/xml', headers })
    return route.fulfill({ body: png(hit[2]), contentType: 'image/png', headers })
  })
}
/** Barwa mapy obok środka: r, g albo b. */
async function shown(page: Page) {
  const b = (await page.locator('.mapcard .map').boundingBox())!
  const shot = await page.screenshot({ clip: { x: b.x + b.width * 0.6, y: b.y + b.height * 0.4, width: 4, height: 4 } })
  return page.evaluate(async (src) => {
    const i = new Image()
    i.src = src
    await i.decode()
    const c = document.createElement('canvas')
    const g = c.getContext('2d')!
    g.drawImage(i, 0, 0)
    const d = [...g.getImageData(1, 1, 1, 1).data].slice(0, 3)
    const top = Math.max(...d)
    return top - Math.min(...d) < 60 ? 'pusto' : 'rgb'[d.indexOf(top)]
  }, `data:image/png;base64,${shot.toString('base64')}`)
}

for (const [scale, color, credit, not] of [[20_000, 'r', 'BDOT10k', 'Ortofotomapa'], [10_000, 'r', 'BDOT10k', 'Ortofotomapa'], [9_900, 'g', 'Ortofotomapa', 'BDOT10k'], [2_000, 'g', 'Ortofotomapa', 'BDOT10k'], [200_000, 'b', 'BDOO', 'Ortofotomapa']] as const)
  test(`podkład BDOT10k z ortofotomapą w skali 1:${scale}`, async ({ app, page }) => {
    await serve(page)
    await app.open({ crs: 'EPSG:2180', ui: { basemap: 'bdot10k-orto' } }, App.view(...AT, res(scale), 2180))
    await expect.poll(() => shown(page)).toBe(color)
    // Opis źródła dotyczy mapy, którą widać.
    const about = page.locator('.mapcard .ol-attribution')
    await expect(about).toContainText(credit)
    await expect(about).not.toContainText(not)
  })

test('podkład BDOT10k z ortofotomapą: wybór z listy i przybliżanie w układzie 2000', async ({ app, page }) => {
  await serve(page)
  await app.open({ crs: 'EPSG:2178', ui: { side: 'layers', basemap: 'none' } }, App.view(7500000, 5788000, res(12_000), 2178))
  await page.getByRole('combobox', { name: 'Podkład' }).selectOption({ label: 'BDOT10k, z bliska ortofotomapa' })
  await expect.poll(() => shown(page)).toBe('r')
  await page.getByRole('button', { name: '+', exact: true }).click()
  await expect.poll(() => shown(page)).toBe('g')
  await page.getByRole('button', { name: '–', exact: true }).click()
  await expect.poll(() => shown(page)).toBe('r')
})
