// Szczegóły warstwy usługi przed dodaniem: na zapisanych odpowiedziach GUGiK, GDOŚ i pygeoapi.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import type { Page } from '@playwright/test'
import { expect, test, type App } from './app'

const doc = (n: string) => gunzipSync(readFileSync(`tests/data/uslugi/opisy/${n}.gz`))
const HOST = 'https://usluga.test/ogc'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const cors = { 'access-control-allow-origin': '*' }

async function check(app: App, page: Page, kind: string) {
  await app.open()
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Z adresu' }).click()
  const d = page.getByRole('dialog')
  await d.getByLabel('Adres usługi').fill(HOST)
  await d.getByLabel('Rodzaj').selectOption(kind)
  await d.getByRole('button', { name: 'Sprawdź usługę' }).click()
  await expect(d.locator('.offer').first()).toBeVisible()
  return d
}
const copied = (page: Page) => page.evaluate(() => navigator.clipboard.readText())

test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

test('WMS: skala, zasięg, podgląd w skali warstwy, legenda, kopiowanie i przybliżenie', async ({ app, page }) => {
  const images: URL[] = []
  await page.route(/usluga\.test|mapy\.geoportal/, (route) => {
    const u = new URL(route.request().url())
    const q = new URLSearchParams([...u.searchParams].map(([k, v]) => [k.toUpperCase(), v]))
    if (q.get('REQUEST') === 'GetCapabilities') return route.fulfill({ body: doc('wms-prg.xml'), headers: cors })
    if (q.get('REQUEST') === 'GetMap') images.push(u)
    return route.fulfill({ body: PNG, contentType: 'image/png', headers: cors })
  })
  const d = await check(app, page, 'wms')
  // Zakres skal i zasięg liczone osobno, z samego XML.
  const xml = doc('wms-prg.xml').toString()
  const block = xml.split('<Layer ').slice(1).find((b) => /<MinScaleDenominator>/.test(b) && /<MaxScaleDenominator>/.test(b) && /<LegendURL/.test(b))!
  const pick = (tag: string) => new RegExp(`<${tag}>([^<]*)<`).exec(block)![1]
  const [name, title, min, max] = [pick('Name'), pick('Title'), Number(pick('MinScaleDenominator')), Number(pick('MaxScaleDenominator'))]
  await d.getByLabel('Filtruj warstwy').fill(name)
  const line = d.locator('.line').filter({ hasText: title }).first()
  await line.getByRole('button', { name: /^Szczegóły warstwy/ }).click()
  const info = line.locator('.info')
  const pl = (n: number) => n.toLocaleString('pl-PL')
  await expect(info).toContainText(`od 1:${pl(min)} do 1:${pl(max)}`)
  await expect(info.locator('.view img')).toHaveCount(1)
  await expect.poll(() => images.length).toBeGreaterThan(0)
  // Obraz w układzie mapy i w skali, w której serwer rysuje warstwę.
  const q = images[0].searchParams
  const [x0, y0, x1, y1] = q.get('BBOX')!.split(',').map(Number)
  expect([q.get('LAYERS'), q.get('VERSION'), q.get('SRS')]).toEqual([name, '1.1.1', 'EPSG:2178'])
  const scale = (x1 - x0) / Number(q.get('WIDTH')) / 0.00028
  expect(scale).toBeGreaterThan(min)
  expect(scale).toBeLessThan(max)
  expect((x1 - x0) / (y1 - y0)).toBeCloseTo(2, 6)
  await info.getByText('Legenda z serwera').click()
  await expect(info.locator('.legend')).toBeVisible()
  await info.getByRole('button', { name: 'Kopiuj nazwę' }).click()
  await expect.poll(() => copied(page)).toBe(name)
  await info.getByRole('button', { name: 'Kopiuj adres zapytania' }).click()
  await expect.poll(() => copied(page)).toBe(images[0].toString())
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/info-wms.png` })
  // Przybliżenie zamyka okno, a po powrocie wynik sprawdzenia dalej tam jest.
  await info.getByRole('button', { name: 'Przybliż' }).click()
  await expect(d).toBeHidden()
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Z adresu' }).click()
  await expect(info).toBeVisible()
})

test('WMS: błąd obrazu podglądu jest opisany', async ({ app, page }) => {
  await page.route(/usluga\.test|mapy\.geoportal/, (route) =>
    /GetCapabilities/.test(route.request().url()) ? route.fulfill({ body: doc('wms-orto-czas.xml'), headers: cors }) : route.fulfill({ status: 500, body: '' }),
  )
  const d = await check(app, page, 'wms')
  await d.getByRole('button', { name: /^Szczegóły warstwy/ }).last().click()
  await expect(d.locator('.info')).toContainText('Serwer nie oddał obrazu podglądu.')
  await expect(d.locator('.info')).toContainText('Serwer nie oddał legendy.')
})

test('WFS: pola tylko tej warstwy, choć serwer zwraca schemat wszystkich', async ({ app, page }) => {
  await page.route(/usluga\.test/, (route) => {
    const u = route.request().url()
    if (/DescribeFeatureType/.test(u)) return route.fulfill({ body: doc('wfs-gdos-typy.xml'), headers: cors })
    if (/hits/.test(u)) return route.fulfill({ body: '<a numberMatched="23"/>', headers: cors })
    return route.fulfill({ body: doc('wfs-gdos.xml'), headers: cors })
  })
  const d = await check(app, page, 'wfs')
  const line = d.locator('.line').filter({ hasText: 'GDOS:ParkiNarodowe ' })
  await expect(line).toContainText('3 pól')
  await line.getByRole('button', { name: /^Szczegóły warstwy/ }).click()
  await expect(line.locator('tbody tr')).toHaveText([/^gid\s*liczba całkowita$/, /^nazwa\s*tekst$/, /^kodinspire\s*tekst$/, /^geom\s*geometria$/])
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/info-wfs.png` })
  await line.getByRole('button', { name: 'Kopiuj adres zapytania' }).click()
  await expect.poll(async () => Object.fromEntries(new URL(await copied(page)).searchParams)).toMatchObject({ REQUEST: 'GetFeature', TYPENAMES: 'GDOS:ParkiNarodowe', COUNT: '100' })
})

test('OGC API: opis, słowa kluczowe i pola ze schematu, a bez niego z przykładowego obiektu', async ({ app, page }) => {
  const link = (id: string) => [{ rel: 'http://www.opengis.net/def/rel/ogc/1.0/schema', type: 'application/schema+json', href: `/ogc/collections/${id}/schema?f=json` }]
  await page.route(/usluga\.test/, (route) => {
    const p = new URL(route.request().url()).pathname
    if (p.endsWith('/lakes/schema')) return route.fulfill({ body: doc('pygeoapi-lakes-schema.json'), headers: cors })
    if (p.endsWith('/schema')) return route.fulfill({ status: 404, body: '', headers: cors })
    if (p.endsWith('/items')) return route.fulfill({ body: JSON.stringify({ numberMatched: 1, features: [{ properties: { nr: 7, opis: 'a', uwagi: null } }] }), headers: cors })
    return route.fulfill({
      body: JSON.stringify({
        collections: [
          { id: 'lakes', title: 'Jeziora', description: 'Duże   jeziora\n\n świata', keywords: ['jeziora', 'woda'], links: link('lakes') },
          { id: 'inne', title: 'Inne', links: link('inne') },
        ],
      }),
      headers: cors,
    })
  })
  const d = await check(app, page, 'oapif')
  await d.getByRole('button', { name: 'Szczegóły warstwy Jeziora' }).click()
  await expect(d.locator('.info p').first()).toHaveText('Duże jeziora świata')
  await expect(d.locator('.info')).toContainText('jeziora, woda')
  await expect(d.locator('tbody tr').first()).toHaveText(/^geometry\s*geometria$/)
  await expect(d.locator('tbody tr').nth(1)).toHaveText(/^id\s*liczba całkowita$/)
  await d.getByRole('button', { name: 'Szczegóły warstwy Inne' }).click()
  await expect(d.locator('.info')).toHaveCount(1)
  await expect(d.locator('tbody tr')).toHaveText([/^nr\s*liczba$/, /^opis\s*tekst$/, /^uwagi\s*nie podano$/])
  await expect(d.locator('.info').getByRole('button', { name: 'Przybliż' })).toHaveCount(0)
})
