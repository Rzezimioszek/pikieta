// Wczytanie i zapis każdego formatu. Pliki zrobił GDAL z działek przykładowego EGiB (tests/data/formats).
import { App, expect, file, test } from './app'
import { readFileSync } from 'node:fs'

/** Dwie działki 100 × 100 m w PL-2000/7: skrajne współrzędne. */
const EXTENT = [5788400, 7500800, 5788500, 7501000]

/** Wszystkie współrzędne X Y z wyeksportowanego GML. */
function coords(gml: string): number[][] {
  const out: number[][] = []
  for (const m of gml.matchAll(/<gml:pos(?:List)?[^>]*>([^<]+)</g)) {
    const n = m[1].trim().split(/\s+/).map(Number)
    for (let i = 0; i + 1 < n.length; i += 2) out.push([n[i], n[i + 1]])
  }
  return out
}
const box = (c: number[][]) => [Math.min(...c.map((p) => p[0])), Math.min(...c.map((p) => p[1])), Math.max(...c.map((p) => p[0])), Math.max(...c.map((p) => p[1]))]

const exportGml = (app: App) => app.save(() => app.page.getByRole('button', { name: 'Eksportuj GML' }).click())

for (const [name, attr] of [
  ['dzialki.geojson', '999999_9.0101.12/1'],
  ['dzialki.kml', '999999_9.0101.12/1'],
  ['dzialki.fgb', '999999_9.0101.12/1'],
  ['dzialki.csv', '999999_9.0101.12/1'],
  ['dzialki-shp.zip', '999999_9.0101.12/1'],
  ['dzialki.gpkg', '999999_9.0101.12/1'],
  ['dzialki.dxf', ''],
  ['dzialki.dwg', ''],
]) {
  test(`wczytanie ${name}: obiekty, atrybuty i współrzędne`, async ({ app }) => {
    await app.open()
    await app.loadLayer(name)
    const n = Object.values(await app.classes()).reduce((a, b) => a + b, 0)
    expect(n).toBe(2)
    const gml = (await exportGml(app)).bytes.toString('utf8')
    if (attr) {
      expect(gml).toContain(attr)
      expect(gml, 'znaki specjalne w atrybucie').toMatch(/&lt;nawiasami(&gt;|>) &amp; znakami/)
    }
    box(coords(gml)).forEach((v, i) => expect(Math.abs(v - EXTENT[i]), `zasięg ${i}`).toBeLessThan(0.002))
  })
}

test('wczytanie GPX: punkty', async ({ app }) => {
  await app.open()
  await app.loadLayer('punkty.gpx')
  expect(Object.values(await app.classes()).reduce((a, b) => a + b, 0)).toBe(6)
})

test('GeoPackage z kilkoma warstwami: wybór w oknie', async ({ app, page }) => {
  await app.open()
  await app.loadLayer('dwie-warstwy.gpkg')
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByRole('button', { name: 'Wczytaj (0)' })).toBeDisabled()
  await dlg.getByLabel(/srodki/).check()
  await dlg.getByRole('button', { name: 'Wczytaj (1)' }).click()
  await expect(page.locator('strong.title')).toHaveText('dwie-warstwy: srodki')
  expect(await app.classes()).toEqual({ srodki: 2 })
  // Wybrana warstwa wraca po przeładowaniu, druga nie.
  await app.reload()
  await app.openLayer('dwie-warstwy: srodki')
  expect(await app.classes()).toEqual({ srodki: 2 })
})

test('GeoPackage: wszystkie warstwy naraz, a długa nazwa nie rozpycha listy', async ({ app, page }) => {
  await app.open()
  await app.loadLayer('dwie-warstwy.gpkg')
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('button', { name: 'Zaznacz wszystkie' }).click()
  await expect(dlg.getByRole('button', { name: 'Wczytaj (2)' })).toBeEnabled()
  await dlg.getByRole('button', { name: 'Odznacz wszystkie' }).click()
  await expect(dlg.getByRole('button', { name: 'Wczytaj (0)' })).toBeDisabled()
  const wide = await dlg.locator('.list').evaluate((el) => {
    el.querySelector('.t')!.textContent = '_NIESTANDARDOWE_ges_GES_UrzadzenieTechniczneZwiazane'.repeat(3)
    return el.scrollWidth - el.clientWidth
  })
  expect(wide).toBeLessThanOrEqual(0)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/gpkg.png` })
  await dlg.getByRole('button', { name: 'Zaznacz wszystkie' }).click()
  await dlg.getByRole('button', { name: 'Wczytaj (2)' }).click()
  await expect(dlg).toBeHidden()
  await expect(page.locator('strong.title')).toContainText('dwie-warstwy: ')
})

for (const name of ['uszkodzony.gml', 'uszkodzony.fgb', 'uszkodzony.geojson']) {
  test(`${name}: komunikat, a program działa dalej`, async ({ app, page }) => {
    await app.open()
    await app.loadLayer(name)
    await expect(page.locator('.toast.error, .calc p.error').first()).toBeVisible()
    await app.loadLayer('dzialki.geojson')
    expect(Object.values(await app.classes())).toEqual([2])
  })
}

test('eksport warstwy do każdego formatu i ponowne wczytanie', async ({ app, page }) => {
  await app.open()
  await app.loadLayer('dzialki.geojson')
  await app.classes()
  const saveAs = page.getByLabel('Zapisz jako')
  const formats = await saveAs.locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value).filter(Boolean))
  expect(formats).toEqual(['geojson', 'kml', 'gpx', 'csv', 'shp', 'fgb', 'parquet', 'gpkg', 'mbtiles', 'pmtiles'])
  for (const f of formats) {
    const { name, bytes } = await app.save(() => saveAs.selectOption(f))
    expect(bytes.length, f).toBeGreaterThan(100)
    const layers = page.locator('.classes li')
    await app.tab('Projekt')
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
    await (await chooser).setFiles({ name: `ponownie-${name}`, mimeType: 'application/octet-stream', buffer: bytes })
    // Shapefile z ZIP dostaje nazwę pliku .shp z archiwum, więc czekamy tylko na inną warstwę.
    await expect(page.locator('strong.title'), f).not.toHaveText('dzialki.geojson', { timeout: 15_000 })
    await expect(layers.first()).toBeVisible()
    // Kafle wektorowe tną obiekty na granicach i zaokrąglają współrzędne do siatki kafla (ok. 9 cm).
    const tiles = f.endsWith('tiles')
    const n = Object.values(await app.classes()).reduce((a, b) => a + b, 0)
    expect(n, `obiekty po ponownym wczytaniu ${f}`)[tiles ? 'toBeGreaterThanOrEqual' : 'toBe'](2)
    // Nazwa bez dwóch rozszerzeń (dawniej dzialki.geojson.zip).
    expect(name).toBe(`dzialki.${f === 'shp' ? 'zip' : f}`)
    if (f !== 'gpx') {
      const gml = (await exportGml(app)).bytes.toString('utf8')
      expect(gml, f).toContain('999999_9.0101.12/2')
      box(coords(gml)).forEach((v, i) => expect(Math.abs(v - EXTENT[i]), `${f}: zasięg ${i}`).toBeLessThan(tiles ? 0.1 : 0.002))
    }
    await page.getByRole('button', { name: 'Usuń', exact: true }).click()
    await app.openLayer('dzialki.geojson')
  }
})

for (const name of ['wykaz.txt', 'wykaz.xlsx', 'wykaz.ods']) {
  test(`wykaz współrzędnych ${name}`, async ({ app, page }) => {
    await app.open()
    await app.tab('Projekt')
    await app.pick(() => page.getByRole('button', { name: 'Wczytaj', exact: true }).click(), name)
    const dlg = page.getByRole('dialog')
    await expect(dlg.getByText('wszystkie punkty leżą')).toBeVisible()
    await dlg.locator('button.primary').click()
    const { points } = await app.project()
    expect(points).toEqual([
      { id: '101', x: 5788400, y: 7500800, h: 101.5, code: 'gr' },
      { id: '102', x: 5788500, y: 7500800, h: 102.1, code: 'gr' },
      { id: '103', x: 5788500, y: 7500900, h: 103.25, code: 'dąb' },
      { id: '104', x: 5788400, y: 7500900, h: null, code: '' },
    ])
    const txt = await app.save(() => page.getByRole('button', { name: 'Zapisz', exact: true }).nth(1).click())
    expect(txt.bytes.toString('utf8')).toContain('dąb')
    const dxf = await app.save(() => page.getByRole('button', { name: 'Punkty', exact: true }).click())
    expect(dxf.bytes.toString('latin1')).toContain('NUMERY')
  })
}

test('EGiB: eksport bez zmian jest identyczny bajt w bajt', async ({ app }) => {
  await app.open()
  await app.loadLayer('egib.gml')
  expect(await app.classes()).toMatchObject({ 'Działki': 2 })
  expect((await exportGml(app)).bytes.equals(readFileSync(file('egib.gml')))).toBe(true)
})

test('format tylko dla wersji na komputer: jasny komunikat', async ({ app, page }) => {
  await app.open()
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'mapa.dgn', mimeType: 'application/octet-stream', buffer: Buffer.from('x') })
  await app.toast('mapa.dgn: ten format otworzysz w wersji na komputer.')
  await expect(page.getByRole('button', { name: 'Geobaza' })).toHaveCount(0)
})
