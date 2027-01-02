// Zbieranie obiektów w terenie: GPS i krzyż, formularz z zasadami, zdjęcie, praca bez sieci i powrót po zamknięciu.
import { App, expect, file, test } from './app'
import { areaOf, crosses, fieldGeojson, lengthOf, photoField } from '../src/lib/fieldgeom'

const HERE = { latitude: 52.2363817970362, longitude: 21.0175668633567, accuracy: 4 }

test('geometria z wierzchołków', () => {
  const v = (x: number, y: number, h: number | null = null) => ({ x, y, h, acc: null })
  const sq = [v(5789200, 7501200), v(5789210, 7501200), v(5789210, 7501220), v(5789200, 7501220)]
  expect(areaOf(sq)).toBeCloseTo(200, 6)
  expect(lengthOf(sq, true)).toBeCloseTo(60, 6)
  expect(lengthOf(sq, false)).toBeCloseTo(40, 6)
  expect(crosses(sq)).toBe(false)
  expect(crosses([sq[0], sq[2], sq[1], sq[3]])).toBe(true)
  expect(JSON.parse(fieldGeojson('Polygon', sq)).coordinates[0]).toHaveLength(5)
  expect(JSON.parse(fieldGeojson('Point', [v(1, 2, 3)])).coordinates).toEqual([2, 1, 3])
  // Wysokość tylko części wierzchołków: żaden jej nie dostaje.
  expect(JSON.parse(fieldGeojson('LineString', [v(1, 2, 3), v(4, 5)])).coordinates).toEqual([[2, 1], [5, 4]])
  const isPhoto = (s: string) => s.endsWith('.jpg')
  expect(photoField([['foto', ''], ['plik', 'a.jpg']], isPhoto)).toBe('plik')
  expect(photoField([['nazwa', ''], ['Zdjęcie', '']], isPhoto)).toBe('Zdjęcie')
  expect(photoField([['nazwa', '']], isPhoto)).toBeUndefined()
})

test.describe('telefon', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })
  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation(HERE)
  })

  test('punkt z GPS, linia i wielobok krzyżem, bez sieci', async ({ app, page, context }) => {
    await app.open({}, App.view(7501200, 5789200, 0.5))
    await page.getByRole('button', { name: 'GPS', exact: true }).click()
    await page.getByRole('button', { name: 'Zbieraj obiekty do warstwy' }).click()
    const bar = page.getByRole('region', { name: 'Zbieranie obiektów w terenie' })
    await expect(bar).toBeVisible()
    await expect(bar.getByText('Pobieram to')).toBeHidden()
    const failed: string[] = []
    page.on('requestfailed', (r) => r.url().includes('/assets/') && failed.push(r.url().split('/').pop()!))
    await context.setOffline(true)
    await bar.getByLabel('Nazwa').fill('Studnie')
    await bar.getByRole('button', { name: 'Utwórz' }).click()
    await bar.getByRole('button', { name: 'Postaw punkt' }).click()
    await expect(bar.getByText('Nowy obiekt: Studnie')).toBeVisible()
    await expect(bar.getByLabel('dokladnosc')).toHaveValue('4')
    await expect(bar.getByLabel('czas')).toHaveValue(/^20\d\d-\d\d-\d\d \d\d:\d\d$/)
    await bar.getByLabel('opis').fill('bez pokrywy')
    await bar.getByLabel('Plik zdjęcia').setInputFiles(file('foto.png'))
    await expect(bar.locator('.thumb img').first()).toBeVisible()
    await page.screenshot({ path: '../target/teren-formularz.png' })
    await bar.getByRole('button', { name: 'Gotowe' }).click()

    // Linia i wielobok krzyżem do tej samej warstwy (GeoPackage przyjmuje każdy rodzaj).
    await bar.getByRole('button', { name: 'Krzyż na mapie' }).click()
    await bar.getByLabel('Rodzaj').selectOption('Polygon')
    const map = page.getByRole('application')
    const add = bar.getByRole('button', { name: 'Dodaj wierzchołek' })
    await add.click()
    for (const [dx, dy] of [[-120, 0], [0, -100]]) {
      await map.focus()
      await page.mouse.move(200, 300)
      await page.mouse.down()
      await page.mouse.move(200 + dx, 300 + dy, { steps: 6 })
      await page.waitForTimeout(250)
      await page.mouse.up()
      await add.click()
    }
    await expect(bar).toContainText('Wierzchołków: 3')
    await page.screenshot({ path: '../target/teren-krzyz.png' })

    // Zamknięcie programu w trakcie: wierzchołki czekają.
    expect(failed, 'pobieranie części programu bez sieci').toEqual([])
    await app.saved()
    await context.setOffline(false)
    // Zbieranie otwarte, zanim warstwa się wczyta: silnik dostaje polecenia dopiero po `puść()`.
    await page.addInitScript(() => {
      const send = Worker.prototype.postMessage
      const held: (() => void)[] = []
      let open = false
      Worker.prototype.postMessage = function (this: Worker, ...a: unknown[]) {
        const go = () => void Reflect.apply(send, this, a)
        if (open) go()
        else held.push(go)
      }
      Object.assign(window, { puść: () => ((open = true), held.forEach((g) => g())) })
    })
    await app.reload()
    await page.getByRole('button', { name: 'GPS', exact: true }).click()
    await page.getByRole('button', { name: 'Zbieraj obiekty do warstwy' }).click()
    await expect(bar).toContainText('Czekam na wczytanie warstwy Studnie')
    await expect(bar).toContainText('Wierzchołków: 3')
    await page.evaluate(() => (window as unknown as { puść: () => void }).puść())
    await expect(bar).toBeVisible()
    await bar.getByRole('button', { name: 'Zakończ obiekt' }).click()
    await expect(bar.getByText('Nowy obiekt: Studnie')).toBeVisible()
    await bar.getByRole('button', { name: 'Gotowe' }).click()
    await bar.getByRole('button', { name: 'Zamknij' }).click()
    await expect(bar).toBeHidden()

    // Oba obiekty są w warstwie, a punkt leży tam, gdzie wskazał GPS.
    const out = await page.evaluate(async () => {
      const d = await new Promise<IDBDatabase>((ok) => (indexedDB.open('pikieta').onsuccess = (e) => ok((e.target as IDBOpenDBRequest).result)))
      return new Promise<{ edits: { op?: string; geo?: string }[] }[]>((ok) => (d.transaction('gml').objectStore('gml').getAll().onsuccess = (e) => ok((e.target as IDBRequest).result)))
    })
    const made = out[0].edits.filter((e) => e.op === 'add').map((e) => JSON.parse(e.geo!))
    expect(made.map((g) => g.type)).toEqual(['Point', 'Polygon'])
    expect(Math.hypot(made[0].coordinates[0] - 7501200, made[0].coordinates[1] - 5789200)).toBeLessThan(0.05)
    expect(made[1].coordinates[0]).toHaveLength(4)
  })

  test('zasady pól, odrzucenie, poziomo i z uśrednianiem', async ({ app, page }) => {
    await page.setViewportSize({ width: 780, height: 390 })
    await app.open({}, App.view(7501200, 5789200, 0.5))
    await page.getByRole('button', { name: 'GPS', exact: true }).click()
    await page.getByRole('button', { name: 'Zbieraj obiekty do warstwy' }).click()
    const bar = page.getByRole('region', { name: 'Zbieranie obiektów w terenie' })
    await bar.getByLabel('Rodzaj').selectOption('LineString')
    await bar.getByRole('button', { name: 'Utwórz' }).click()
    await bar.getByRole('button', { name: 'Krzyż na mapie' }).click()
    await expect(bar.getByRole('button', { name: 'Zakończ obiekt' })).toBeHidden()
    await bar.getByRole('button', { name: 'Dodaj wierzchołek' }).click()
    await expect(bar.getByRole('button', { name: 'Zakończ obiekt' })).toBeDisabled()
    // Drugi raz to samo miejsce: nie powstaje bok o zerowej długości.
    await bar.getByRole('button', { name: 'Dodaj wierzchołek' }).click()
    await expect(bar).toContainText('Wierzchołków: 1')
    await page.screenshot({ path: '../target/teren-poziomo.png' })
    await bar.getByRole('button', { name: 'Moja pozycja' }).click()
    await bar.getByLabel('uśredniaj').selectOption('5')
    await bar.getByRole('button', { name: 'Dodaj wierzchołek' }).click()
    await expect(bar.getByRole('progressbar')).toBeVisible()
    await expect(bar).toContainText('Wierzchołków: 2', { timeout: 9000 })
    await bar.getByRole('button', { name: 'Zakończ obiekt' }).click()
    await bar.getByRole('button', { name: 'Usuń' }).click()
    await expect(bar.getByRole('button', { name: 'Dodaj wierzchołek' })).toBeVisible()
  })
})

test('na komputerze: wymagane pole zatrzymuje „Gotowe”, obiekt można zostawić z brakami', async ({ app, page }) => {
  await app.open({}, App.view(7501200, 5789200, 0.5))
  const layer = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { rodzaj: 'Ł', uwagi: '' }, geometry: { type: 'Point', coordinates: [21.0175, 52.2363] } }] }
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'punkty.geojson', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(layer)) })
  await expect(page.locator('strong.title')).toHaveText('punkty.geojson')
  await app.classes()
  await page.getByText('Formularz i zasady pól').click()
  const design = page.locator('.design')
  await design.getByRole('button', { name: /^rodzaj/ }).click()
  await design.getByLabel('wymagane').check()
  await design.getByLabel(/Lista wartości/).fill('R; grunty orne\nŁ; łąki')
  await design.getByLabel(/Lista wartości/).blur()
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'W terenie' }).click()
  const bar = page.getByRole('region', { name: 'Zbieranie obiektów w terenie' })
  // Komputer stoi na biurku: zaczyna od krzyża i nie pyta o położenie.
  await expect(bar.getByRole('button', { name: 'Krzyż na mapie' })).toHaveAttribute('aria-pressed', 'true')
  await page.screenshot({ path: '../target/teren-komputer.png' })
  await bar.getByRole('button', { name: 'Postaw punkt' }).click()
  await bar.getByRole('button', { name: 'Gotowe' }).click()
  await expect(bar.getByRole('alert').filter({ hasText: 'Do poprawy' })).toHaveText('Do poprawy: rodzaj')
  await expect(bar.getByRole('button', { name: 'Zostaw z brakami' })).toBeVisible()
  await bar.getByLabel('rodzaj').selectOption('R')
  await bar.getByRole('button', { name: 'Gotowe' }).click()
  await expect(bar.getByRole('button', { name: 'Postaw punkt' })).toBeVisible()
  await bar.getByRole('button', { name: 'Zamknij' }).click()
  await expect(page.getByRole('tab', { name: 'punkty.geojson' })).toBeVisible()
  await app.openLayer('punkty.geojson')
  await expect(page.getByRole('cell', { name: 'R', exact: true })).toHaveCount(1)
})
