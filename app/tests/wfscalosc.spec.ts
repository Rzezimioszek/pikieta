// Warstwy WFS: pobrane obiekty zostają po przesunięciu mapy, liczba z `hits`, brak limitu 50 000, cała usługa;
// zgoda na kartę graficzną i kolor przewodni Windows.
import type { Page, Route } from '@playwright/test'
import { App, expect, test } from './app'

/** Siatka działek 20×20 m: `SIDE` × `SIDE` od (560000, 230000) w PL-1992. */
const [E0, N0, STEP] = [560000, 230000, 20]
const HOST = 'https://wfs.example.pl/ows'
interface Server {
  side: number
  hits: number
  features: number
  boxes: string[]
  sent: number
}
const member = (i: number, j: number) => {
  const [e, n] = [E0 + i * STEP, N0 + j * STEP]
  return `<wfs:member><e:dz gml:id="dz.${i}.${j}"><e:nr>${i}/${j}</e:nr><e:geom><gml:Polygon srsName="EPSG:2180"><gml:exterior><gml:LinearRing><gml:posList>${e} ${n} ${e + 18} ${n} ${e + 18} ${n + 18} ${e} ${n}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></e:geom></e:dz></wfs:member>`
}
/** Serwer: najwyżej 1000 obiektów na stronę, jak usługa zbiorcza GUGiK, bez liczby w zwykłej odpowiedzi. */
async function serve(page: Page, side: number, paging = true) {
  const s: Server = { side, hits: 0, features: 0, boxes: [], sent: 0 }
  await page.route(/wfs\.example\.pl/, (route: Route) => {
    const q = new URL(route.request().url()).searchParams
    const box = q.get('BBOX')?.split(',').slice(0, 4).map(Number) ?? [0, 0, 9e6, 9e6]
    const clamp = (v: number) => Math.max(0, Math.min(side - 1, v))
    const [i0, j0] = [clamp(Math.floor((box[0] - E0) / STEP)), clamp(Math.floor((box[1] - N0) / STEP))]
    const [i1, j1] = [clamp(Math.floor((box[2] - E0) / STEP)), clamp(Math.floor((box[3] - N0) / STEP))]
    const outside = box[2] < E0 || box[3] < N0 || box[0] > E0 + side * STEP || box[1] > N0 + side * STEP
    const [w, h] = outside ? [0, 0] : [i1 - i0 + 1, j1 - j0 + 1]
    let body = ''
    let matched = 'unknown'
    if (q.get('RESULTTYPE') === 'hits') {
      s.hits++
      matched = String(w * h)
    } else {
      s.features++
      s.boxes.push(q.get('BBOX') ?? '')
      const from = paging ? Number(q.get('STARTINDEX') ?? 0) : 0
      const n = Math.min(1000, Number(q.get('COUNT')), Math.max(0, w * h - from))
      for (let k = from; k < from + n; k++) body += member(i0 + (k % w), j0 + Math.floor(k / w))
      s.sent += n
    }
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*', 'content-type': 'text/xml' },
      body: `<?xml version="1.0"?><wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:e="urn:e" numberMatched="${matched}">${body}</wfs:FeatureCollection>`,
    })
  })
  return s
}
const service = { id: 'u-1', user: true, kind: 'wfs', label: 'Siatka', group: 'Moje', url: HOST, layers: 'e:dz', crs: ['EPSG:2180'], cors: true, attribution: '', version: '2.0.0', axis: 'en', color: '#e11d48', bbox: [19.5, 49.9, 20.5, 50.5] }
const ui = { services: [service], layers: [{ id: 'u-1', visible: true, opacity: 1 }], side: 'layers' }
const view = (e: number, n: number, res: number) => App.view(e, n, res, 2180)
const sub = (page: Page) => page.locator('section.layers').getByText(/w widoku|wczytywanie|Cała usługa/)
/** Obiekty na mapie: tylko przez stan warstwy, bo mapa nie wystawia źródeł. */
const drag = async (page: Page, dx: number) => {
  const b = (await page.locator('.map').boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2, { steps: 5 })
  await page.mouse.up()
}

test('po przesunięciu dochodzi tylko brakująca część, a powrót niczego nie pobiera', async ({ app, page }) => {
  const s = await serve(page, 200)
  await app.open({ crs: 'EPSG:2180', ui }, view(E0 + 2000, N0 + 2000, 1))
  await app.layers()
  await expect(sub(page)).toHaveText(/^[\d\s]+ obiekt(y|ów) w widoku.*GPU$/)
  const first = s.features
  expect(s.hits).toBe(1)
  await drag(page, -60)
  await page.waitForTimeout(700)
  await drag(page, 60)
  await page.waitForTimeout(700)
  // Pola wokół widoku były już pobrane: najwyżej jeden nowy rząd.
  expect(s.features - first).toBeLessThanOrEqual(3)
  const now = s.features
  await drag(page, -60)
  await drag(page, 60)
  await page.waitForTimeout(700)
  expect(s.features).toBe(now)
})

test('ponad 50 000 obiektów w widoku, także z serwera bez stronicowania', async ({ app, page }) => {
  // Bez karty graficznej (CI) rysowanie tylu obiektów trwa kilkadziesiąt sekund.
  test.setTimeout(150_000)
  const s = await serve(page, 230, false)
  await app.open({ crs: 'EPSG:2180', ui }, view(E0 + 2300, N0 + 2300, 12))
  await app.layers()
  await expect(sub(page)).toContainText(/z 52\s900/)
  await expect(sub(page)).toHaveText(/^52\s900 obiektów w widoku · GPU$/, { timeout: 120_000 })
  // Podział kosztuje powtórzenia, ale nie wielokrotność.
  expect(s.sent).toBeLessThan(3 * 52_900)
})

test('cała usługa: liczba z serwera, potem wszystkie obiekty bez dalszych zapytań', async ({ app, page }) => {
  test.setTimeout(60_000)
  const s = await serve(page, 120)
  await app.open({ crs: 'EPSG:2180', ui }, view(E0 + 200, N0 + 200, 0.2))
  const panel = await app.layers()
  await expect(sub(page)).toContainText('w widoku')
  await panel.getByRole('button', { name: /Siatka/ }).last().click()
  await page.getByRole('button', { name: 'Sprawdź liczbę obiektów' }).click()
  await expect(panel.getByText('W usłudze: 14 400 obiektów')).toBeVisible()
  await page.getByLabel(/Wczytaj całą usługę/).check()
  await expect(sub(page)).toHaveText(/^Cała usługa: 14\s400 obiektów · GPU$/, { timeout: 30_000 })
  const n = s.features
  await drag(page, -200)
  await page.waitForTimeout(700)
  expect(s.features).toBe(n)
  await app.reload()
  await app.layers()
  await expect(sub(page)).toHaveText(/^Cała usługa: 14\s400 obiektów · GPU$/, { timeout: 30_000 })
})

test('pytanie o kartę graficzną tylko raz; bez zgody warstwę rysuje procesor', async ({ app, page }) => {
  await serve(page, 20)
  await app.open({ crs: 'EPSG:2180', ui }, view(E0 + 200, N0 + 200, 1))
  // Skrypt `open` zapisał zgodę po naszym usunięciu: przywracamy stan pierwszego uruchomienia.
  await app.saved()
  await page.evaluate(() => localStorage.removeItem('pikieta.gpu'))
  await page.goto('/' + view(E0 + 200, N0 + 200, 1))
  await app.ready()
  const ask = page.getByRole('region', { name: 'Czy używać karty graficznej?' })
  await expect(ask).toBeVisible()
  await ask.getByRole('button', { name: 'Nie używaj' }).click()
  await expect(ask).toHaveCount(0)
  await app.layers()
  await expect(sub(page)).toHaveText('400 obiektów w widoku')
  await app.reload()
  await expect(ask).toHaveCount(0)
  await page.goto('/' + view(E0 + 200, N0 + 200, 1))
  await app.ready()
  await app.tab('Projekt')
  await page.locator('#ribbon-panel').getByLabel('Karta graficzna').selectOption('on')
  await expect(sub(page)).toHaveText('400 obiektów w widoku · GPU')
})

test('Windows: kolor przewodni systemu, z czytelnym kontrastem', async ({ app, page }) => {
  await page.addInitScript(() => {
    let id = 0
    Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140' })
    Object.assign(window, {
      isTauri: true,
      kolor: '#ffb900',
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
        transformCallback: () => ++id,
        unregisterCallback: () => {},
        invoke: async (cmd: string) => (cmd === 'system_accent' ? (window as unknown as { kolor: string }).kolor : cmd === 'engine_list' ? [] : null),
      },
    })
  })
  await app.open()
  const color = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim())
  // Żółty byłby nieczytelny z białym napisem, więc jest przyciemniony.
  await expect.poll(color).toMatch(/^#[0-9a-f]{6}$/)
  await expect.poll(color).not.toBe('#a3480a')
  expect(await color()).not.toBe('#ffb900')
  await page.evaluate(() => (Object.assign(window, { kolor: '#0067c0' }), window.dispatchEvent(new Event('focus'))))
  await expect.poll(color).toBe('#0067c0')
  await app.tab('Projekt')
  await page.locator('#ribbon-panel').getByLabel('Kolor programu').selectOption('own')
  await expect.poll(color).toBe('#a3480a')
})

test('na komputerze: cała usługa do GeoPackage, z liczbami jako liczby', async ({ app, page }) => {
  await page.exposeFunction('serwer', async (url: string) => {
    if (url.includes('DescribeFeatureType'))
      return `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:e="urn:e" xmlns:gml="http://www.opengis.net/gml/3.2" targetNamespace="urn:e"><xs:element name="dz" type="e:dzType"/><xs:complexType name="dzType"><xs:complexContent><xs:extension base="gml:AbstractFeatureType"><xs:sequence><xs:element name="pow" type="xs:int"/><xs:element name="geom" type="gml:PolygonPropertyType"/></xs:sequence></xs:extension></xs:complexContent></xs:complexType></xs:schema>`
    const start = Number(new URL(url).searchParams.get('STARTINDEX') ?? 0)
    const n = Math.min(1000, 2500 - start)
    const list = Array.from({ length: n }, (_, k) => member(start + k, 0).replace(/<e:nr>[^<]*<\/e:nr>/, `<e:pow>${start + k}</e:pow>`))
    return `<wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:e="urn:e" numberMatched="2500">${list.join('')}</wfs:FeatureCollection>`
  })
  await page.addInitScript(() => {
    type W = { parts: unknown[]; serwer(u: string): Promise<string> }
    const w = window as unknown as W
    let id = 0
    const urls: Record<number, string> = {}
    const bodies: Record<number, Uint8Array[]> = {}
    const head = (o: unknown, name: string) => JSON.parse(decodeURIComponent((o as { headers: Record<string, string> }).headers[name]))
    Object.assign(window, {
      isTauri: true,
      parts: [],
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
        transformCallback: () => ++id,
        unregisterCallback: () => {},
        invoke: async (cmd: string, args: Record<string, unknown> | Uint8Array, options: unknown) => {
          if (cmd === 'plugin:dialog|save') return '/dane/' + ((args as { options: { defaultPath: string } }).options.defaultPath.endsWith('.fgb') ? 'dz' : 'dz.gpkg')
          if (cmd === 'gpkg_convert') return void w.parts.push({ convert: args })
          if (cmd === 'engine_list') return []
          if (cmd === 'plugin:http|fetch') return ((urls[++id] = head(options, 'client-config').url), id)
          if (cmd === 'plugin:http|fetch_send') {
            const url = urls[(args as Record<string, number>).rid]
            const body = url.includes('wfs.example.pl') ? await w.serwer(url) : ''
            bodies[++id] = [new Uint8Array([...new TextEncoder().encode(body), 0]), new Uint8Array([1])]
            return { status: 200, statusText: '', url, headers: [['content-type', 'text/xml']], rid: id }
          }
          if (cmd === 'plugin:http|fetch_read_body') return bodies[(args as Record<string, number>).rid].shift()!.buffer
          if (cmd === 'gpkg_part') {
            const doc = JSON.parse(new TextDecoder().decode(args as Uint8Array))
            w.parts.push({ meta: head(options, 'meta'), crs: doc.crs.properties.name, n: doc.features.length, first: doc.features[0] })
            return doc.features.length
          }
          return null
        },
      },
    })
  })
  const { bbox: _, ...plain } = service
  await app.open({ crs: 'EPSG:2180', ui: { ...ui, layers: [{ id: 'u-1', visible: false, opacity: 1 }], services: [{ ...plain, bbox: [100, 60, 101, 61] }] } }, view(E0, N0, 1))
  const panel = await app.layers()
  await panel.getByRole('button', { name: /Siatka/ }).last().click()
  await panel.getByRole('button', { name: 'Pobierz całą do pliku' }).click()
  await app.toast(/Zapisano dz\.gpkg \(2\s?500 obiektów\)/)
  const parts = (await page.evaluate(() => (window as unknown as { parts: unknown[] }).parts)) as { meta: object; crs: string; n: number; first: { id: string; properties: object; geometry: { type: string } } }[]
  expect(parts.map((p) => p.n)).toEqual([2500])
  expect(parts[0]).toMatchObject({ meta: { path: '/dane/dz.gpkg', table: 'dz', epsg: 2180, first: true }, crs: 'urn:ogc:def:crs:EPSG::2180', first: { id: 'dz.0.0', properties: { pow: 0 }, geometry: { type: 'Polygon' } } })
  // FlatGeobuf powstaje z pliku roboczego; końcówka dopisana, gdy okno jej nie dodało.
  await page.evaluate(() => void ((window as unknown as { parts: unknown[] }).parts.length = 0))
  await panel.getByLabel('Format pliku').selectOption('fgb')
  await panel.getByRole('button', { name: 'Pobierz całą do pliku' }).click()
  await app.toast(/Zapisano dz\.fgb \(2\s?500 obiektów\)/)
  const made = await page.evaluate(() => (window as unknown as { parts: unknown[] }).parts)
  expect(made).toMatchObject([{ meta: { path: '/dane/dz.fgb.czesc.gpkg', first: true } }, { convert: { path: '/dane/dz.fgb.czesc.gpkg', out: '/dane/dz.fgb', epsg: 2180 } }])
})
