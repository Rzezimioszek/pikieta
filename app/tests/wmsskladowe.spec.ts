// Składowe nakładki WMS: osobne dodawanie, widoczność, informacje, własny styl (SLD), zmiana nazw i przeliczanie układu.
import type { Page } from '@playwright/test'
import { App, expect, test } from './app'

const URL_ = 'https://wms.test/egib'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const LAYERS = [['dzialki', 'Działki', 1], ['numery', 'Numery działek', 0], ['budynki', 'Budynki', 1]] as const
const caps = (crs: string) => `<?xml version="1.0"?><WMS_Capabilities version="1.3.0" xmlns="http://www.opengis.net/wms" xmlns:sld="http://www.opengis.net/sld">
<Service><Name>WMS</Name><Title>EGiB próbny</Title></Service><Capability><Request><GetMap><Format>image/png</Format></GetMap><GetFeatureInfo><Format>text/plain</Format></GetFeatureInfo></Request>
<sld:UserDefinedSymbolization SupportSLD="1" UserStyle="1"/><Layer><Title>Wszystko</Title><CRS>${crs}</CRS>
<EX_GeographicBoundingBox><westBoundLongitude>18</westBoundLongitude><eastBoundLongitude>22</eastBoundLongitude><southBoundLatitude>50</southBoundLatitude><northBoundLatitude>54</northBoundLatitude></EX_GeographicBoundingBox>
${LAYERS.map(([n, t, q]) => `<Layer queryable="${q}"><Name>${n}</Name><Title>${t}</Title><Style><Name>default</Name></Style>${n === 'dzialki' ? '<Style><Name>szary</Name><Title>Szary</Title></Style>' : ''}</Layer>`).join('')}
</Layer></Capability></WMS_Capabilities>`
const STYLE = `<StyledLayerDescriptor xmlns="http://www.opengis.net/sld"><PolygonSymbolizer><Fill><CssParameter name="fill">#ffffff</CssParameter></Fill><Stroke><CssParameter name="stroke">#40a0ff</CssParameter><CssParameter name="stroke-width">2.00</CssParameter></Stroke></PolygonSymbolizer></StyledLayerDescriptor>`

function answer(q: URLSearchParams, crs: string): { body: string | Buffer; contentType: string } {
  const r = q.get('REQUEST')
  if (r === 'GetCapabilities') return { body: caps(crs), contentType: 'text/xml' }
  if (r === 'GetStyles') return { body: STYLE, contentType: 'text/xml' }
  if (r === 'GetFeatureInfo') return { body: `Obiekt z ${q.get('QUERY_LAYERS')}`, contentType: 'text/plain' }
  return { body: PNG, contentType: 'image/png' }
}
const upper = (u: string) => new URLSearchParams([...new URL(u).searchParams].map(([k, v]) => [k.toUpperCase(), v]))

async function serve(page: Page) {
  const asked: URLSearchParams[] = []
  await page.route(/wms\.test/, (route) => {
    const q = upper(route.request().url())
    asked.push(q)
    return route.fulfill({ ...answer(q, 'EPSG:2178'), headers: { 'access-control-allow-origin': '*' } })
  })
  const last = (r: string) => asked.filter((q) => q.get('REQUEST') === r).at(-1)
  return { asked, last }
}

async function add(app: App, page: Page, apart: boolean) {
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Z adresu' }).click()
  const d = page.getByRole('dialog')
  await d.getByLabel('Adres usługi').fill(URL_)
  await d.getByLabel('Rodzaj').selectOption('wms')
  await d.getByRole('button', { name: 'Sprawdź usługę' }).click()
  for (const [, t] of LAYERS) await d.getByRole('checkbox', { name: new RegExp(`^${t}`) }).check()
  if (apart) await d.getByRole('radio', { name: 'Każda warstwa osobno' }).check()
  await d.getByRole('button', { name: /^Dodaj jako nakładkę/ }).click()
  return app.layers()
}
const VIEW = App.view(7500000, 5800000, 0.5)

test('jedna nakładka: składowe, informacje, styl i rozdzielenie', async ({ app, page }) => {
  const s = await serve(page)
  await app.open({}, VIEW)
  const panel = await add(app, page, false)
  await expect.poll(() => s.last('GetMap')?.get('LAYERS')).toBe('dzialki,numery,budynki')
  await panel.getByRole('button', { name: 'Rozwiń warstwy: EGiB próbny' }).click()
  // Na liście od wierzchniej, z tytułami z opisu usługi.
  const parts = panel.getByRole('list', { name: 'Warstwy składowe: EGiB próbny' })
  await expect(parts.locator('li label > span')).toHaveText(['Budynki', 'Numery działek', 'Działki'])
  await parts.getByRole('checkbox', { name: 'Widoczna: Numery działek' }).uncheck()
  await expect.poll(() => s.last('GetMap')?.get('LAYERS')).toBe('dzialki,budynki')

  // Kliknięcie pyta tylko o składowe z włączonymi informacjami; o „numery” nie pozwala sam serwer.
  await expect(parts.getByRole('button', { name: 'Informacje o obiektach: Numery działek' })).toBeDisabled()
  await parts.getByRole('button', { name: 'Informacje o obiektach: Budynki' }).click()
  await page.locator('.map').getByRole('button', { name: 'Atrybuty' }).or(page.getByRole('button', { name: 'Atrybuty', exact: true })).first().click()
  const b = (await page.locator('.map').boundingBox())!
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  await expect.poll(() => s.last('GetFeatureInfo')?.get('QUERY_LAYERS')).toBe('dzialki')

  // Styl nazwany, potem własny z kolorem początkowym od serwera.
  await parts.getByRole('button', { name: 'Styl: Działki' }).click()
  const style = parts.locator('.style')
  await style.getByLabel('Styl', { exact: true }).selectOption('szary')
  await expect.poll(() => s.last('GetMap')?.get('STYLES')).toBe('szary,')
  await style.getByLabel('Styl', { exact: true }).selectOption({ label: 'własny' })
  await expect(style.getByLabel('Kolor linii')).toHaveValue('#40a0ff')
  await style.getByLabel('Grubość linii [px]').fill('4')
  await style.getByLabel('Grubość linii [px]').press('Enter')
  await expect.poll(() => s.last('GetMap')?.get('SLD_BODY') ?? '').toMatch(/<Name>dzialki<\/Name>.*#40a0ff.*"stroke-width">4</)
  expect(s.last('GetMap')!.get('STYLES')).toBe('')
  expect(s.last('GetMap')!.get('SLD_BODY')).not.toContain('budynki')

  // Ustawienia zostają po ponownym otwarciu.
  await app.reload()
  await expect.poll(() => s.last('GetMap')?.get('SLD_BODY') ?? '').toContain('#40a0ff')
  expect(s.last('GetMap')!.get('LAYERS')).toBe('dzialki,budynki')
  await (await app.layers()).getByRole('button', { name: 'Rozdziel na osobne warstwy' }).click()
  await expect(panel.locator('.tree ul .node .name')).toHaveText(['Budynki', 'Numery działek', 'Działki'])
  await expect(panel.getByRole('checkbox', { name: 'Widoczna: Numery działek' })).not.toBeChecked()
  await expect(panel.getByRole('checkbox', { name: 'Widoczna grupa: EGiB próbny' })).toBeVisible()
  await expect.poll(() => s.asked.filter((q) => q.get('REQUEST') === 'GetMap').slice(-2).map((q) => `${q.get('LAYERS')} ${!!q.get('SLD_BODY')}`).sort()).toEqual(['budynki false', 'dzialki true'])
})

test('wszystkie składowe wyłączone: warstwa znika bez błędu', async ({ app, page }) => {
  const s = await serve(page)
  await app.open({}, VIEW)
  const panel = await add(app, page, false)
  await panel.getByRole('button', { name: 'Rozwiń warstwy: EGiB próbny' }).click()
  for (const [, t] of LAYERS) await panel.getByRole('checkbox', { name: `Widoczna: ${t}` }).uncheck()
  await page.waitForTimeout(500)
  expect(s.asked.filter((q) => q.get('REQUEST') === 'GetMap').every((q) => q.get('LAYERS'))).toBe(true)
  await panel.getByRole('checkbox', { name: 'Widoczna: Budynki' }).check()
  await expect.poll(() => s.last('GetMap')?.get('LAYERS')).toBe('budynki')
})

test('każda warstwa osobno, w grupie; zmiana nazwy usługi i warstwy z pliku', async ({ app, page }) => {
  await serve(page)
  await app.open({}, VIEW)
  const panel = await add(app, page, true)
  await expect(panel.locator('.tree ul .node .name')).toHaveText(['Budynki', 'Numery działek', 'Działki'])
  await panel.getByRole('button', { name: 'Ustawienia: Budynki' }).click()
  await panel.getByRole('button', { name: 'Zmień nazwę: Budynki' }).click()
  await panel.getByLabel('Nazwa warstwy').fill('Domy')
  await panel.getByLabel('Nazwa warstwy').press('Enter')
  await panel.getByRole('button', { name: 'Ustawienia: Działki', exact: true }).click()
  await panel.getByRole('button', { name: 'Zmień nazwę: Działki', exact: true }).click()
  await panel.getByLabel('Nazwa warstwy').fill('Coś')
  await panel.getByLabel('Nazwa warstwy').press('Escape')
  await expect(panel.locator('.tree ul .node .name')).toHaveText(['Domy', 'Numery działek', 'Działki'])
  await app.reload()
  await expect(panel.locator('.tree ul .node .name')).toHaveText(['Domy', 'Numery działek', 'Działki'])
})

test('usługa bez CORS w innym układzie: przeglądarka odmawia, komputer przelicza', async ({ app, page }) => {
  // Serwer nie zezwala na odczyt; aplikacja pobiera odpowiedzi przez wtyczkę HTTP.
  const asked: URLSearchParams[] = []
  await page.exposeFunction('wmsAnswer', (url: string) => {
    const q = upper(url)
    asked.push(q)
    const a = answer(q, 'EPSG:2177')
    return { type: a.contentType, bytes: [...Buffer.from(a.body)] }
  })
  await page.addInitScript(() => {
    let id = 0
    const open = new Map<number, { url: string; parts: Uint8Array[] }>()
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
        transformCallback: () => ++id,
        unregisterCallback: () => {},
        invoke: async (cmd: string, a: { rid?: number }, options?: { headers?: Record<string, string> }) => {
          if (cmd === 'plugin:http|fetch') {
            open.set(++id, { url: JSON.parse(decodeURIComponent(options!.headers!['client-config'])).url, parts: [] })
            return id
          }
          if (cmd === 'plugin:http|fetch_send') {
            const { url } = open.get(a.rid!)!
            const r = await (window as unknown as { wmsAnswer(u: string): Promise<{ type: string; bytes: number[] }> }).wmsAnswer(url)
            // Ostatni bajt każdej porcji mówi, czy to koniec treści.
            open.set(++id, { url, parts: [new Uint8Array([...r.bytes, 0]), new Uint8Array([1])] })
            return { status: 200, statusText: 'OK', url, headers: [['content-type', r.type]], rid: id }
          }
          if (cmd === 'plugin:http|fetch_read_body') return open.get(a.rid!)!.parts.shift()!.buffer
          return null
        },
      },
    })
  })
  const service = { id: 'u-t', user: true, kind: 'wms', label: 'Bez CORS', group: 'Dodane usługi', url: URL_, layers: 'dzialki', cors: false, crs: ['EPSG:2177'], attribution: 't' }
  await app.open({ ui: { services: [service], layers: [{ id: 'u-t', visible: true, opacity: 1 }] } }, VIEW)
  await expect.poll(() => asked.find((q) => q.get('REQUEST') === 'GetMap')?.get('SRS')).toBe('EPSG:2177')
  const panel = await app.layers()
  await expect(panel.getByRole('checkbox', { name: 'Widoczna: Bez CORS' })).toBeEnabled()
  await expect(panel).not.toContainText(/nie zezwala|nie zwrócił/)
  // Obraz jest narysowany: płótno mapy nie jest puste.
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLCanvasElement>('.ol-viewport canvas')].some((c) => { const g = c.getContext('2d'); return !!g && g.getImageData(c.width >> 1, c.height >> 1, 1, 1).data[3] > 0 }))).toBe(true)
})

test('usługa bez CORS w innym układzie w przeglądarce: powód na liście', async ({ app }) => {
  const service = { id: 'u-t', user: true, kind: 'wms', label: 'Bez CORS', group: 'Dodane usługi', url: URL_, layers: 'dzialki', cors: false, crs: ['EPSG:2177'], attribution: 't' }
  await app.open({ ui: { services: [service], layers: [{ id: 'u-t', visible: true, opacity: 1 }] } }, VIEW)
  await expect(await app.layers()).toContainText('Wersja na komputer ją pokaże')
})
