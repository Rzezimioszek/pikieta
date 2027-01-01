// Mapa jako plik HTML: otwiera się z dysku bez sieci, pokazuje te same barwy, a pola niewybrane nie trafiają do pliku.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import type { Browser, Page } from '@playwright/test'
import { App, expect, test } from './app'
import { red } from './png'
import { leaks, suspect } from '../src/lib/webmap/personal'

const box = (x: number, y: number, hole = false) => ({
  type: 'Polygon',
  coordinates: [[[x, y], [x + 40, y], [x + 40, y + 40], [x, y + 40], [x, y]], ...(hole ? [[[x + 15, y + 15], [x + 15, y + 25], [x + 25, y + 25], [x + 25, y + 15], [x + 15, y + 15]]] : [])],
})
const EVIL = '<img src=x onerror="document.title=1">'
const FILE = JSON.stringify({
  type: 'FeatureCollection',
  crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2178' } },
  features: [
    { type: 'Feature', geometry: box(7500800, 5788400), properties: { nr: '12/1', wlasciciel: 'Jan Próbny', opis: EVIL, strona: 'https://example.com/a' } },
    { type: 'Feature', geometry: box(7500900, 5788400, true), properties: { nr: '12/2', wlasciciel: 'Anna Próbna', opis: '', strona: 'javascript:alert(1)' } },
  ],
})
const VIEW = App.view(7500880, 5788420, 0.5)

test('pola osobowe i wyrażenia, które je zdradzają', () => {
  for (const f of ['wlasciciel', 'Właściciel', 'PESEL', 'imie', 'adres_zam', 'nr_kw', 'NIP', 'numerKW', 'e-mail']) expect(suspect(f), f).toBe(true)
  for (const f of ['nr', 'pow_ewid', 'idDzialki', 'zlicznik', 'snip', 'rodzaj']) expect(suspect(f), f).toBe(false)
  expect(leaks(`"nr" || ' ' || wlasciciel`, ['nr', 'wlasciciel', 'opis'], new Set(['nr']))).toEqual(['wlasciciel'])
})

/** Dane z pliku po rozpakowaniu. */
const inside = (html: string) => gunzipSync(Buffer.from(/<script id="dane"[^>]*>([^<]*)</.exec(html)![1], 'base64')).toString()

async function saved(page: Page): Promise<string> {
  await page.evaluate(() => delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Zapisz mapę' }).click()
  const d = await download
  const path = `../target/${test.info().title.slice(0, 12).replace(/\W/g, '_')}-${test.info().project.name}.html`
  await d.saveAs(path)
  return path
}
/** Otwiera plik w osobnej, pustej przeglądarce i zbiera zapytania do sieci. */
async function openFile(browser: Browser, path: string, size = { width: 1000, height: 700 }, touch = false) {
  const context = await browser.newContext({ viewport: size, hasTouch: touch })
  const page = await context.newPage()
  const asked: string[] = []
  const errors: string[] = []
  page.on('request', (r) => /^https?:/.test(r.url()) && asked.push(r.url()))
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto(new URL(path, `file://${process.cwd()}/`).href)
  await expect(page.locator('#mapa[data-ready]')).toBeVisible()
  return { page, asked, errors, context }
}
const pixel = (page: Page, x: number, y: number) =>
  page.evaluate(([x, y]) => [...document.querySelector<HTMLCanvasElement>('#mapa')!.getContext('2d')!.getImageData(x * devicePixelRatio, y * devicePixelRatio, 1, 1).data.slice(0, 3)], [x, y])

async function ready(app: App, page: Page) {
  await app.open({ points: [{ id: 'P1', x: 5788420, y: 7500870, h: 101.5 }] as never }, VIEW)
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'dzialki.geojson', mimeType: '', buffer: Buffer.from(FILE) })
  await app.openLayer('dzialki.geojson')
  await page.getByRole('tab', { name: 'Styl', exact: true }).click()
  await page.getByRole('radio', { name: 'Kategorie' }).click()
  const expr = page.getByLabel('Wyrażenie stylu')
  await expr.fill('"nr"')
  await expr.press('Enter')
  await expect(page.getByLabel(/^Nazwa klasy/)).toHaveCount(2)
}
async function dialog(app: App, page: Page) {
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Mapa HTML' }).click()
  return page.getByRole('dialog', { name: 'Mapa jako plik HTML' })
}

test('plik działa bez sieci: barwy, otwór, atrybuty, legenda i wyłączanie warstwy', async ({ app, page, browser }) => {
  await ready(app, page)
  const d = await dialog(app, page)
  await d.getByLabel('Tytuł').fill('Działki <b>próba</b>')
  await expect(d.getByText('3 z 4 pól')).toBeVisible()
  const path = await saved(page)
  await expect(d.getByText('3 obiektów', { exact: false })).toBeVisible()
  const html = readFileSync(path, 'utf8')
  const data = inside(html)
  expect(data).not.toContain('Próbny')
  expect(data).not.toContain('wlasciciel')
  expect(data).toContain('12/1')

  const { page: p, asked, errors } = await openFile(browser, path)
  await expect(p).toHaveTitle('Działki <b>próba</b>')
  // Skala: cała mapa w 95% miejsca obok panelu warstw (1000 − 340 px).
  const m = JSON.parse(data) as { extent: number[] }
  const [cx, cy] = [(m.extent[0] + m.extent[2]) / 2, (m.extent[1] + m.extent[3]) / 2]
  const res = Math.max((m.extent[2] - m.extent[0]) / 627, (m.extent[3] - m.extent[1]) / 665)
  const at = (e: number, n: number): [number, number] => [330 + (e - cx) / res, 350 - (n - cy) / res]
  // Te same barwy co na mapie programu: kategorie z kryciem 0,75 na bieli.
  expect(await pixel(p, ...at(7500810, 5788410))).toEqual([122, 155, 189])
  expect(await pixel(p, ...at(7500910, 5788410))).toEqual([245, 170, 96])
  expect(await pixel(p, ...at(7500922, 5788422))).toEqual([255, 255, 255])
  await p.mouse.click(...at(7500810, 5788410))
  const info = p.locator('#info')
  await expect(info.getByRole('row').filter({ hasText: 'nr' })).toContainText('12/1')
  await expect(info).toContainText(EVIL)
  await expect(info.getByRole('link')).toHaveAttribute('href', 'https://example.com/a')
  await p.mouse.click(...at(7500922, 5788422))
  await expect(info).toBeHidden()
  await p.mouse.click(...at(7500910, 5788410))
  await expect(info).toContainText('javascript:alert(1)')
  await expect(info.getByRole('link')).toHaveCount(0)
  await p.screenshot({ path: '../target/mapahtml.png' })
  await p.mouse.click(...at(7500870, 5788420))
  await expect(info.getByRole('row').filter({ hasText: 'H' })).toContainText('101.50')
  await p.getByLabel('Zamknij').click()
  await expect(p.getByRole('listitem').filter({ hasText: '12/2' }).last()).toBeVisible()
  await p.getByRole('checkbox', { name: 'dzialki' }).uncheck()
  await expect.poll(() => pixel(p, ...at(7500810, 5788410))).toEqual([255, 255, 255])
  await p.getByRole('checkbox', { name: 'dzialki' }).check()
  // Przybliżenie kółkiem trzyma miejsce pod kursorem.
  await p.mouse.move(...at(7500810, 5788410))
  await p.mouse.wheel(0, -300)
  await expect.poll(() => pixel(p, ...at(7500810, 5788410))).toEqual([122, 155, 189])
  expect(asked).toEqual([])
  expect(errors).toEqual([])
})

test('ostrzeżenia, zakres z ekranu i obraz tła; telefon', async ({ app, page, browser }) => {
  await ready(app, page)
  const d = await dialog(app, page)
  await d.locator('summary').click()
  await d.getByLabel('nr', { exact: true }).uncheck()
  await expect(d.getByText('wartości pola „nr” są w legendzie')).toBeVisible()
  await d.getByLabel('wlasciciel').check()
  await expect(d.getByText('mogą zawierać dane osobowe: 1', { exact: false })).toBeVisible()
  await d.getByLabel('Zakres').selectOption('view')
  await page.screenshot({ path: '../target/mapahtml-okno.png' })
  const path = await saved(page)
  expect(inside(readFileSync(path, 'utf8'))).toContain('Jan Próbny')
  const { page: p, errors } = await openFile(browser, path, { width: 375, height: 700 }, true)
  await expect(p.locator('#panel')).toBeHidden()
  await p.getByRole('button', { name: 'Warstwy' }).tap()
  await expect(p.locator('#panel')).toBeVisible()
  expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await p.screenshot({ path: '../target/mapahtml-telefon.png' })
  expect(errors).toEqual([])
})

test('usługa i jej autor w obrazie tła; plik nie pyta o nią serwera', async ({ app, page, browser }) => {
  await page.route('https://dziala.example/**', (r) => {
    const q = new URL(r.request().url()).searchParams
    return r.fulfill({ body: red(Number(q.get('WIDTH')), Number(q.get('HEIGHT'))), contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } })
  })
  const service = { id: 'dziala', kind: 'wms', label: 'Usługa', group: '', url: 'https://dziala.example/wms', layers: 'a', cors: true, attribution: 'Autor tła', user: true }
  await app.open({ points: [{ id: 'P1', x: 5788420, y: 7500870, h: null }] as never, ui: { services: [service], layers: [{ id: 'dziala', visible: true, opacity: 1 }] } }, VIEW)
  const d = await dialog(app, page)
  await expect(d.getByLabel('Tło')).toHaveValue('image')
  const path = await saved(page)
  const { page: p, asked, errors } = await openFile(browser, path)
  await expect.poll(async () => (await pixel(p, 300, 300))[1]).toBeLessThan(20)
  expect((await pixel(p, 300, 300))[0]).toBeGreaterThan(240)
  await expect(p.locator('#zrodlo')).toContainText('Autor tła')
  await p.getByRole('checkbox', { name: 'Tło' }).uncheck()
  await expect.poll(() => pixel(p, 300, 300)).toEqual([255, 255, 255])
  expect(asked).toEqual([])
  expect(errors).toEqual([])
})
