// NMT: wysokość to płaszczyzna H = 100 + 0,1·kolumna + 0,05·wiersz, więc wynik można policzyć ręcznie.
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { App, expect, file, test } from './app'

/** PL-2000/7 → PL-1992 (gdaltransform). */
const P = [
  { id: '1', x: 5788450, y: 7500850, e: 637398.858233447, n: 486751.182721096 },
  { id: '2', x: 5788400, y: 7500800, e: 637350.275960091, n: 486699.842187003 },
]
const H = (e: number, n: number) => 100 + 0.1 * ((e - 636900) / 20 - 0.5) + 0.05 * ((n - 486500) / 20 - 0.5)
const points = P.map(({ id, x, y }) => ({ id, x, y, h: null, code: '' }))

for (const file of ['nmt.asc', 'nmt.tif']) {
  test(`${file}: wysokości punktów z rastra`, async ({ app, page }) => {
    await app.open({ points })
    const panel = await app.layers()
    await app.pick(() => panel.getByRole('button', { name: 'Dodaj plik' }).click(), file)
    await expect(panel.getByRole('checkbox', { name: `Widoczny: ${file}` })).toBeChecked()
    await page.getByTitle(/Wysokość H z rastra/).click()
    await app.toast(/Wysokość z/)
    const got = (await app.project()).points.map((p: { h: number }) => p.h)
    P.forEach((p, i) => expect(Math.abs(got[i] - H(p.e, p.n)), `H punktu ${p.id}`).toBeLessThan(0.006))
  })
}

test('profil terenu', async ({ app, page }) => {
  await app.open({ points, calcs: [{ type: 'profile', data: { rows: [{ id: '1' }, { id: '2' }], step: '10' } }] })
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Dodaj plik' }).click(), 'nmt.asc')
  await page.locator('.bubbles .bubble').first().click()
  await page.getByRole('button', { name: 'Zapisz w raporcie' }).click()
  const text = JSON.stringify((await app.project()).report[0], null, 1)
  for (const p of P) expect(text).toContain(H(p.e, p.n).toFixed(2))
  expect(text + '\n').toMatchSnapshot('profil.json')
})

// --- Rastry i chmury punktów z silnika (pliki z crates/pikieta-grid/tests/data) ---

const LOAD = 'Dodaj plik'
async function add(app: App, ...names: string[]) {
  const panel = await app.layers()
  for (const n of names) {
    await app.pick(() => panel.getByRole('button', { name: LOAD }).click(), n)
    await expect(app.page.locator('strong.title')).toHaveText(n)
  }
}
/** Kolor środka mapy. */
async function middle(page: Page): Promise<number[]> {
  const b = (await page.locator('.map').boundingBox())!
  const shot = await page.screenshot({ clip: { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2), width: 1, height: 1 } })
  return page.evaluate(async (src) => {
    const img = new Image()
    img.src = src
    await img.decode()
    const g = document.createElement('canvas').getContext('2d')!
    g.drawImage(img, 0, 0)
    return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  }, `data:image/png;base64,${shot.toString('base64')}`)
}

test('raster: kafle na mapie, zmiana stylu, dane o pliku', async ({ app, page }) => {
  // Środek komórki, w której zdjęcie ma kolor 200, 100, 50 (EPSG:2180: 637300, 486850).
  await app.open({ crs: 'EPSG:2180' }, App.view(637300, 486850, 0.5, 2180))
  await add(app, 'zdjecie.tif')
  await expect(page.locator('.raster')).toContainText('40 × 30')
  await expect.poll(() => middle(page)).toEqual([200, 100, 50])
  await add(app, 'teren.tif')
  await expect.poll(async () => (await middle(page)).join()).not.toBe('200,100,50')
  const relief = await middle(page)
  await page.locator('.raster').getByLabel('Rodzaj').selectOption('shade')
  await expect.poll(async () => new Set(await middle(page)).size, 'cieniowanie jest szare').toBe(1)
  expect(relief).not.toEqual(await middle(page))
})

test('analizy terenu: spadki, warstwice i kalkulator dają nowe warstwy', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, App.view(637300, 486800, 1, 2180))
  await add(app, 'teren.tif')
  const run = async (op: string) => {
    await page.locator('.raster').getByLabel('Operacja').selectOption(op)
    await page.locator('.raster').getByRole('button', { name: 'Wykonaj' }).click()
  }
  await run('slope')
  await app.toast(/Spadki: gotowe, warstwa teren_slope\.tif/)
  await run('calc')
  await expect(page.locator('.raster')).toContainText('A = teren.tif')
  await app.toast(/Kalkulator rastrów: gotowe/)
  await page.locator('.raster').getByLabel('Operacja').selectOption('contour')
  await page.locator('.raster').getByLabel('Odstęp [m]').fill('2.5')
  await page.locator('.raster').getByRole('button', { name: 'Wykonaj' }).click()
  // gdal_contour: 57 linii.
  expect(await app.classes()).toEqual({ teren_contour: 57 })
  await app.layers()
  await expect(page.locator('.tree .name')).toContainText(['teren_contour.fgb'])
})

test('błąd operacji zostaje w panelu', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, App.view(0, 0, 1, 2180))
  await add(app, 'teren.tif')
  const r = page.locator('.raster')
  // Po wczytaniu mapa pokazuje raster: trzeba od niego odjechać.
  await page.getByPlaceholder(/Działka, adres/).fill(App.view(300000, 300000, 1, 2180))
  await page.getByPlaceholder(/Działka, adres/).press('Enter')
  await page.waitForTimeout(600)
  await r.getByLabel('Operacja').selectOption('clip')
  await r.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(r.getByRole('alert')).toContainText('Obszar leży poza rastrem')
  await r.getByLabel('Operacja').selectOption('contour')
  await r.getByLabel('Odstęp [m]').fill('0.0001')
  await r.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(r.getByRole('alert')).toContainText('ponad 5000')
})

test('chmura punktów: klasy, kolory i model terenu pod dachem', async ({ app, page }) => {
  // Środek dachu: E 637025, N 487025; grunt pod nim ma H = 102,5.
  await app.open({ crs: 'EPSG:2180', points: [{ id: '1', x: 487025, y: 637025, h: null, code: '' }], ui: { pointsVisible: false } }, App.view(637025, 487025, 0.1, 2180))
  await add(app, 'chmura.las')
  const r = page.locator('.raster')
  await expect(r).toContainText('3700')
  await expect(r).toContainText('6 budynki')
  await r.getByLabel('Wielkość punktu').fill('12')
  await r.getByLabel('Wielkość punktu').press('Enter')
  await expect.poll(() => middle(page), 'dach w kolorze ze zdjęć').toEqual([255, 0, 0])
  await r.getByRole('checkbox', { name: '6 budynki' }).uncheck()
  await expect.poll(() => middle(page), 'grunt po ukryciu budynków').toEqual([90, 60, 30])
  await r.getByRole('combobox', { name: 'Kolor' }).selectOption('class')
  await expect.poll(() => middle(page)).toEqual([166, 118, 73])
  await r.getByRole('button', { name: 'Wykonaj' }).click()
  await app.toast(/Model wysokościowy z punktów: gotowe/)
  await page.getByTitle(/Wysokość H z rastra/).click()
  await app.toast(/Wysokość z chmura_dtm/)
  expect((await app.project()).points[0].h).toBeCloseTo(102.5, 1)
  // Model pokrycia ma własną nazwę, a drugi taki sam dostaje numer: w kalkulatorze muszą się różnić.
  const panel = await app.layers()
  for (const name of ['chmura_dsm.tif', 'chmura_dsm_2.tif']) {
    await panel.getByRole('button', { name: /chmura\.las/ }).first().click()
    await r.getByRole('checkbox', { name: 'tylko grunt (klasa 2)' }).uncheck()
    await r.getByRole('combobox', { name: 'Metoda' }).last().selectOption('max')
    await r.getByRole('button', { name: 'Wykonaj' }).last().click()
    await expect(panel.getByRole('checkbox', { name: `Widoczny: ${name}` })).toBeChecked({ timeout: 15_000 })
  }
})

test('GeoTIFF spod adresu: pobierane są kawałki, warstwa wraca po przeładowaniu', async ({ app, page }) => {
  const bytes = readFileSync(file('teren.tif'))
  let ranges = 0
  await page.route('https://dane.example/teren.tif', (route) => {
    const m = /bytes=(\d+)-(\d+)/.exec(route.request().headers().range ?? '')
    if (!m) return route.fulfill({ body: bytes })
    ranges++
    const [a, b] = [Number(m[1]), Math.min(Number(m[2]), bytes.length - 1)]
    return route.fulfill({
      status: 206,
      body: bytes.subarray(a, b + 1),
      headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range', 'content-range': `bytes ${a}-${b}/${bytes.length}` },
    })
  })
  await app.open({ crs: 'EPSG:2180' }, App.view(637300, 486800, 1, 2180))
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Z adresu' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByLabel('Adres usługi').fill('https://dane.example/teren.tif')
  await dlg.getByRole('button', { name: 'Sprawdź usługę' }).click()
  await expect(page.locator('strong.title')).toHaveText('teren.tif')
  await expect.poll(async () => (await middle(page)).join()).not.toBe('255,255,255')
  expect(ranges).toBeGreaterThan(0)
  await app.reload()
  await app.layers()
  await expect(page.locator('.tree .name')).toContainText(['teren.tif'])
})

test('ortofotomapa EWMAPY (EVR): kafle, przezroczystość, układ z współrzędnych', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2178' }, App.view(7500864, 5788464, 0.5))
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Dodaj plik' }).click(), 'orto.evr')
  await expect(page.locator('strong.title')).toHaveText('orto.evr')
  await expect(page.locator('.raster')).toContainText('EVR')
  await expect(page.locator('.raster')).toContainText('PL-2000 strefa 7')
  await expect(page.locator('.raster')).toContainText('Ortofotomapa EWMAPY')
  await expect(page.locator('.raster').getByRole('button', { name: 'Wykonaj' })).toHaveCount(0)
  const box = page.getByPlaceholder(/Działka, adres/)
  await box.fill(App.view(7500864, 5788464, 0.5))
  await box.press('Enter')
  const color = async (e: number, n: number) => {
    const [x, y] = await app.at([7500864, 5788464], [e, n], 0.5)
    const shot = await page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 } })
    return page.evaluate(async (src) => {
      const img = new Image()
      img.src = src
      await img.decode()
      const g = document.createElement('canvas').getContext('2d')!
      g.drawImage(img, 0, 0)
      return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)]
    }, `data:image/png;base64,${shot.toString('base64')}`)
  }
  // Lewy górny kafel czerwony, prawy górny pusty (tło mapy), w dolnym lewym zielona połowa.
  await expect.poll(async () => (await color(7500816, 5788512))[0]).toBeGreaterThan(180)
  const empty = await color(7500900, 5788512)
  expect(empty[0]).toBeGreaterThan(200)
  expect(empty[1]).toBeGreaterThan(200)
  await expect.poll(async () => (await color(7500850, 5788440))[1]).toBeGreaterThan(120)

  // Krycie: czerwień przebija się przez białe tło mapy.
  await panel.getByRole('button', { name: 'Ustawienia: orto.evr' }).click()
  await panel.getByLabel('Krycie: orto.evr').fill('0.5')
  await expect.poll(async () => (await color(7500816, 5788512))[1]).toBeGreaterThan(90)

  // Zapis jako GeoTIFF: te same kafle JPEG, plik da się wczytać z powrotem.
  const tif = await app.save(() => page.locator('.raster').getByRole('button', { name: 'Zapisz jako GeoTIFF' }).click())
  expect(tif.name).toBe('orto.tif')
  expect(tif.bytes.subarray(0, 4).toString('latin1')).toBe('II*\0')
})

test('raster: kolor przezroczysty wskazany na mapie i maski z prostokąta', async ({ app, page }) => {
  const C: [number, number] = [637300, 486850]
  await app.open({ crs: 'EPSG:2180' }, App.view(...C, 0.5, 2180))
  await add(app, 'zdjecie.tif')
  const raster = page.locator('.raster')
  await expect.poll(() => middle(page)).toEqual([200, 100, 50])
  const mid = await app.at(C, C, 0.5)

  // Kolor spod kliknięcia znika z mapy, a po usunięciu wraca.
  await raster.getByRole('button', { name: 'Wskaż kolor na mapie' }).click()
  await page.mouse.click(...mid)
  await expect(raster.locator('code')).toHaveText('#c86432')
  await expect.poll(async () => (await middle(page)).join()).not.toBe('200,100,50')
  await raster.getByRole('button', { name: 'Usuń kolor #c86432' }).click()
  await expect.poll(() => middle(page)).toEqual([200, 100, 50])

  // Prostokąt wokół środka: „poza” zostawia środek i ukrywa resztę, „wnętrze” odwrotnie, wyłączona maska nic nie robi.
  const far = async () => {
    const [x, y] = await app.at(C, [C[0] + 20, C[1]], 0.5)
    const shot = await page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 } })
    return shot.toString('base64')
  }
  const rasterFar = await far()
  await raster.getByRole('button', { name: 'Narysuj prostokąt' }).click()
  await page.mouse.click(...(await app.at(C, [C[0] - 5, C[1] - 5], 0.5)))
  await page.mouse.click(...(await app.at(C, [C[0] + 5, C[1] + 5], 0.5)))
  await expect(raster.getByRole('checkbox', { name: 'Narysowany obszar 1' })).toBeChecked()
  await expect.poll(far, 'poza prostokątem rastra nie widać').not.toBe(rasterFar)
  await expect.poll(() => middle(page)).toEqual([200, 100, 50])
  await raster.getByLabel('Działanie maski Narysowany obszar 1').selectOption('inside')
  await expect.poll(async () => (await middle(page)).join()).not.toBe('200,100,50')
  await expect.poll(far, 'poza prostokątem raster wraca').toBe(rasterFar)
  await raster.getByRole('checkbox', { name: 'Narysowany obszar 1' }).uncheck()
  await expect.poll(() => middle(page)).toEqual([200, 100, 50])
  await raster.getByRole('checkbox', { name: 'Narysowany obszar 1' }).check()
  await expect.poll(async () => (await middle(page)).join()).not.toBe('200,100,50')
})

test('Dodaj plik: warstwa i raster naraz, każdy właściwą drogą', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, App.view(637300, 486850, 1, 2180))
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Dodaj plik' }).click(), 'zdjecie.tif', 'dzialki.dwg')
  await expect(panel.getByRole('checkbox', { name: 'Widoczny: zdjecie.tif' })).toBeChecked()
  await expect(page.locator('.tree .name')).toContainText(['dzialki.dwg'], { timeout: 15_000 })
})

test('cięcie rastra na kafle: siatka, usunięcie kafla, zmniejszenie i zapis w ZIP', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, App.view(637300, 486850, 0.5, 2180))
  await add(app, 'zdjecie.tif')
  const raster = page.locator('.raster')
  await raster.getByLabel('Bok kafla [m]').fill('100')
  const count = Number((await raster.getByText(/^\d+ kafli$/).textContent())!.split(' ')[0])
  expect(count).toBeGreaterThan(1)
  await raster.getByRole('button', { name: 'Pokaż siatkę' }).click()
  await expect.poll(async () => Object.values(await app.classes()).reduce((a, b) => a + b, 0)).toBe(count)

  // Pierwszy kafel zaznaczony w tabeli: usunięty; drugi zmniejszony do kwadratu 40 m.
  const rows = page.locator('.tframe tbody tr:not(.spacer)')
  await rows.first().locator('td').nth(1).click()
  await page.getByRole('button', { name: /^Usuń/ }).first().click()
  await expect.poll(async () => Object.values(await app.classes()).reduce((a, b) => a + b, 0)).toBe(count - 1)
  await rows.first().locator('td').nth(1).click()
  await (await app.layers()).getByTitle('Pokaż styl i operacje').filter({ hasText: 'zdjecie.tif' }).click()
  await raster.getByLabel('Nowy bok zaznaczonych [m]').fill('40')
  await raster.getByRole('button', { name: 'Zmniejsz (1)' }).click()
  await app.toast(/Zmniejszono 1 kafli/)

  const zip = await app.save(() => raster.getByRole('button', { name: `Tnij (${count - 1} kafli)` }).click())
  expect(zip.name).toBe('zdjecie_kafle.zip')
  const names = [...zip.bytes.toString('latin1').matchAll(/PK\x01\x02[\s\S]{42}(zdjecie_\d+\.tif)/g)].map((m) => m[1])
  expect(names.length).toBe(count - 1)
})

test('MBTiles: zapis rastra i warstwy, ponowne wczytanie obrazu i kafli wektorowych', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' })
  await add(app, 'zdjecie.tif')
  const panel = await app.layers()
  await page.getByRole('button', { name: 'Pokaż', exact: true }).first().click()
  await page.getByLabel('Poziom').selectOption('16')
  const map = await app.save(() => page.getByRole('button', { name: 'Zapisz jako MBTiles' }).click())
  expect(map.name).toBe('zdjecie.mbtiles')
  expect(map.bytes.subarray(0, 15).toString()).toBe('SQLite format 3')
  const load = async (f: { name: string; bytes: Buffer }) => {
    const chooser = page.waitForEvent('filechooser')
    await panel.getByRole('button', { name: LOAD }).click()
    await (await chooser).setFiles({ name: f.name, mimeType: 'application/octet-stream', buffer: f.bytes })
    await expect(page.locator('strong.title')).toHaveText(f.name)
  }
  await load(map)
  await expect(page.locator('.raster')).toContainText('FormatMBTiles')
  // Sam obraz z kafli, bez oryginału pod spodem.
  await panel.getByRole('checkbox', { name: 'Widoczny: zdjecie.tif' }).uncheck()
  await page.getByRole('button', { name: 'Pokaż', exact: true }).first().click()
  await expect(async () => {
    const [r, g, b] = await middle(page)
    expect(Math.abs(r - 200) + Math.abs(g - 100) + Math.abs(b - 50)).toBeLessThan(20)
  }).toPass({ timeout: 15_000 })

  // Warstwa jako kafle wektorowe: ten sam przycisk rozpoznaje obiekty.
  await add(app, 'dzialki.fgb')
  await app.layerTab('Warstwa')
  const vec = await app.save(() => page.getByLabel('Zapisz jako').selectOption('pmtiles'))
  expect(vec.name).toMatch(/\.pmtiles$/)
  await load({ ...vec, name: 'kafle.pmtiles' })
  expect(Object.values(await app.classes()).reduce((a, b) => a + b, 0)).toBeGreaterThan(0)
})

test('mały raster na mapie oddalonej do setek kilometrów nie zatrzymuje strony', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, App.view(637200, 486750, 1, 2180))
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Dodaj plik' }).click(), 'teren.tif')
  await expect(page.locator('strong.title')).toHaveText('teren.tif')
  // Najdłuższa przerwa w pracy strony przy oddalaniu.
  await page.evaluate(() => {
    const w = window as unknown as { gap: number }
    w.gap = 0
    let last = performance.now()
    setInterval(() => {
      const now = performance.now()
      w.gap = Math.max(w.gap, now - last)
      last = now
    }, 20)
  })
  const box = (await page.locator('.map').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  for (let i = 0; i < 25; i++) {
    await page.mouse.wheel(0, 600)
    await page.waitForTimeout(60)
  }
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => (window as unknown as { gap: number }).gap)).toBeLessThan(1500)
})
