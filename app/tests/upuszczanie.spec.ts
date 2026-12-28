// Pliki upuszczone na okno programu, pasek pobierania i karty właściwości przypięte nad listą atrybutów.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, file, test } from './app'

/** Upuszcza pliki na środek mapy tak, jak robi to przeglądarka. */
async function dropFiles(page: Page, ...files: { name: string; bytes: Buffer }[]) {
  const data = await page.evaluateHandle((list) => {
    const d = new DataTransfer()
    for (const f of list) d.items.add(new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name))
    return d
  }, files.map((f) => ({ name: f.name, b64: f.bytes.toString('base64') })))
  const map = page.locator('.map')
  await map.dispatchEvent('dragover', { dataTransfer: data })
  await expect(page.getByText('Upuść plik, żeby go wczytać')).toBeVisible()
  await map.dispatchEvent('drop', { dataTransfer: data })
  await expect(page.getByText('Upuść plik, żeby go wczytać')).toHaveCount(0)
}
const data = (name: string) => ({ name, bytes: readFileSync(file(name)) })

test('upuszczone pliki: warstwa, raster, punkty i projekt', async ({ app, page }) => {
  await app.open()
  await dropFiles(page, data('egib.gml'), data('nmt.asc'))
  await expect((await app.layers()).getByText('egib.gml').first()).toBeVisible({ timeout: 15_000 })
  await expect((await app.layers()).getByText('nmt.asc').first()).toBeVisible({ timeout: 15_000 })
  // Wykaz punktów i CSV bez geometrii idą do okna podglądu, CSV z WKT jest warstwą.
  await dropFiles(page, { name: 'pkt.csv', bytes: Buffer.from('1;5788400.00;7500800.00\n2;5788410.00;7500800.00\n') })
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('pkt.csv')
  await dialog.getByRole('button', { name: /^Wczytaj|^Importuj|^Dodaj/ }).first().click()
  await expect.poll(async () => (await app.project()).points.length).toBe(2)
  await dropFiles(page, data('dzialki.csv'))
  await expect((await app.layers()).getByText('dzialki').first()).toBeVisible({ timeout: 15_000 })
  await dropFiles(page, { name: 'cos.xyzq', bytes: Buffer.from('?') })
  await app.toast('nieobsługiwany rodzaj pliku')
  page.once('dialog', (d) => d.accept())
  await dropFiles(page, data('projekt-v1.pikieta'))
  await app.toast('Otwarto projekt projekt-v1.pikieta')
})

test('karty właściwości zostają widoczne przy długiej liście atrybutów', async ({ app, page }) => {
  page.setDefaultTimeout(4000)
  await app.open()
  await app.loadLayer('egib.gml')
  await app.classes()
  await page.locator('.docktabs').getByRole('tab', { name: /egib/ }).click()
  await page.getByLabel('Klasa obiektów').selectOption('EGB_DzialkaEwidencyjna')
  await page.locator('.tframe tbody').getByText('12/1', { exact: true }).click()
  await app.layerTab('Obiekt')
  await page.setViewportSize({ width: 1200, height: 560 })
  const body = page.locator('.layerdoc .body')
  await expect(page.locator('.picked')).toBeVisible()
  await body.evaluate((e) => (e.scrollTop = e.scrollHeight))
  expect(await body.evaluate((e) => e.scrollTop)).toBeGreaterThan(50)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/karty.png` })
  await expect(page.getByRole('tab', { name: 'Warstwa', exact: true })).toBeInViewport({ ratio: 1 })
  await page.getByRole('tab', { name: 'Warstwa', exact: true }).click({ timeout: 2000 })
  await expect(page.locator('.classes')).toBeVisible()
})

test('pobieranie pokazuje ilość danych, czas i daje się przerwać', async ({ app, page }) => {
  // Prawdziwy serwer, bo treść ma przychodzić porcjami.
  const page1 = Buffer.from('<wfs:FeatureCollection numberMatched="1500" numberReturned="1000">'.padEnd(2_000_000))
  const server = createServer((_, res) => {
    res.writeHead(200, { 'content-type': 'text/xml', 'access-control-allow-origin': '*', 'content-length': page1.length * 2 })
    res.write(page1)
  }).listen(0)
  const port = (server.address() as AddressInfo).port
  await page.route(/UslugaZbiorcza/, (r) => r.fulfill({ status: 307, headers: { location: `http://localhost:${port}/`, 'access-control-allow-origin': '*' } }))
  try {
    await app.open({ ui: { active: { kind: 'download' } } })
    await page.getByLabel('Bieżący widok mapy').check()
    page.on('dialog', (d) => d.accept())
    await page.getByRole('button', { name: /^Pobierz/ }).last().click()
    const bar = page.locator('.transfer')
    await expect(bar).toContainText('50% · 2 z 4 MB')
    await expect(bar).toBeInViewport({ ratio: 1 })
    await expect(bar).toContainText(/0:0[1-9]/)
    if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/pobieranie.png` })
    await page.getByRole('button', { name: 'Anuluj', exact: true }).click()
    await expect(page.locator('.download .status')).toHaveText('Anulowano.')
    await expect(bar).toHaveCount(0)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
