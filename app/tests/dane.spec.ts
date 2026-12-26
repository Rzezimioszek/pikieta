// Warstwy z plików innych niż GML: typy pól, zmiany po stałym identyfikatorze, projekt i duże warstwy.
import { App, expect, test } from './app'

const xml = async (app: App) => (await app.save(() => app.page.getByRole('button', { name: 'Eksportuj GML' }).click())).bytes.toString('utf8')

test('typ pola pilnuje wartości, a zmiana przeżywa przeładowanie', async ({ app, page }) => {
  await app.open()
  await app.loadLayer('dzialki.gpkg')
  await app.classes()
  await page.getByTitle('Tryb edycji atrybutów').click()
  const area = page.getByLabel(/^poleEwidencyjne, wiersz 1$/)
  await expect(area).toHaveValue('1')
  await area.fill('dużo')
  await area.press('Enter')
  await app.toast(/poleEwidencyjne przyjmuje liczby/)
  await expect(area).toHaveValue('1')
  await area.fill('2,5')
  await area.press('Enter')
  await expect(area).toHaveValue('2.5')
  await page.getByRole('button', { name: 'Cofnij' }).first().click()
  await app.toast(/Cofnięto/)
  await expect(area).toHaveValue('1')
  const kw = page.getByLabel(/^numerKW, wiersz 2$/)
  await kw.fill('TE1S/1/1')
  await kw.press('Enter')
  await expect(page.locator('.result').first()).toContainText('zmiany niezapisane')
  await app.reload()
  await app.openLayer('dzialki.gpkg')
  await app.classes()
  const text = await xml(app)
  expect(text).toMatch(/12\/2<\/w:idDzialki><w:numerKW>TE1S\/1\/1</)
  expect(text).toContain('<w:poleEwidencyjne>1</w:poleEwidencyjne>')
})

test('usunięcie, przeładowanie, projekt z warstwą i zmianami', async ({ app, page }) => {
  await app.open({}, App.view(7500900, 5788450))
  await app.loadLayer('dzialki.fgb')
  await app.classes()
  const row = page.locator('tbody tr').filter({ hasText: '12/2' })
  await row.locator('td').nth(1).click()
  await page.getByTitle(/Usuń zaznaczone obiekty/).first().click()
  await app.toast(/Usunięto 1 obiektów/)
  await expect(page.locator('.tframe footer', { hasText: 'widoczne: 1' })).toBeVisible()
  await app.tab('Projekt')
  const saved = await app.save(() => page.getByRole('button', { name: 'Zapisz', exact: true }).first().click())
  const layer = JSON.parse(saved.bytes.toString('utf8')).gml[0]
  expect(layer).toMatchObject({ name: 'dzialki.fgb', files: [{ name: 'dzialki.fgb' }], edits: [{ op: 'delete' }] })
  // Identyfikator to skrót treści, więc trafi w ten sam obiekt także w innej kolejności.
  expect(layer.edits[0].id).toMatch(/^t[0-9a-f]{16}$/)
  await app.layerTab('Warstwa')
  await page.getByRole('button', { name: 'Usuń', exact: true }).first().click()
  page.on('dialog', (d) => d.accept())
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Otwórz', exact: true }).first().click()
  await (await chooser).setFiles({ name: 'p.pikieta', mimeType: 'application/json', buffer: saved.bytes })
  await app.openLayer('dzialki.fgb')
  expect(await app.classes()).toEqual({ dzialki: 1 })
  expect(await xml(app)).not.toContain('12/2')
})

/** Siatka kwadratów 8 × 8 m co 10 m w PL-2000/7. */
function grid(side: number) {
  const features = []
  for (let i = 0; i < side; i++)
    for (let j = 0; j < side; j++) {
      const [x, y] = [7500000 + i * 10, 5788000 + j * 10]
      const ring = [[x, y], [x + 8, y], [x + 8, y + 8], [x, y + 8], [x, y]]
      features.push({ type: 'Feature', properties: { numer: `${i}/${j}`, kod: i * side + j }, geometry: { type: 'Polygon', coordinates: [ring] } })
    }
  return Buffer.from(JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:2178' } }, features }))
}

test('duża warstwa: wycinek mapy, tabela, zaznaczanie i edycja', async ({ app, page }) => {
  // Bez karty graficznej (CI, tryb bez okna) samo rysowanie 62 500 wieloboków zajmuje kilkanaście sekund.
  test.slow()
  await app.open()
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'siatka.geojson', mimeType: 'application/json', buffer: grid(250) })
  expect(await app.classes()).toEqual({ siatka: 62500 })
  const info = page.locator('.result').first()
  await expect(info).toContainText('62 500 w widoku, małe uproszczone')
  await expect(page.locator('.tframe footer')).toContainText('widoczne: 62 500')

  // Tabela: sortowanie i szukanie w silniku, przewijanie na koniec dociąga wiersze.
  await page.getByRole('button', { name: 'kod', exact: true }).click()
  await page.getByRole('button', { name: /^kod/ }).click()
  await expect(page.locator('tbody tr:not(.spacer)').first()).toContainText('62499')
  await page.locator('.wrap').first().evaluate((e) => (e.scrollTop = e.scrollHeight))
  await expect(page.locator('tbody tr:not(.spacer)').last()).toContainText('0/0')
  await page.getByLabel('Szukaj obiektu').fill('124/125')
  await expect(page.locator('.tframe footer')).toContainText('widoczne: 1')
  await page.locator('tbody tr').filter({ hasText: '124/125' }).locator('td').nth(1).dblclick()

  // Po przybliżeniu widać tylko obiekty z widoku, a kliknięcie trafia w ten sam obiekt co w tabeli.
  await app.layerTab('Warstwa')
  await expect(info).not.toContainText('62 500 w widoku')
  await page.getByPlaceholder(/Działka, adres/).fill(App.view(7501244, 5789254, 0.1))
  await page.getByPlaceholder(/Działka, adres/).press('Enter')
  await page.waitForTimeout(800)
  await page.mouse.click(...(await app.at([7501244, 5789254], [7501254, 5789254], 0.1)))
  await expect(page.getByLabel('numer', { exact: true })).toHaveValue('125/125')
  await page.getByRole('button', { name: 'Edytuj geometrię' }).click()
  await expect(page.getByRole('toolbar', { name: 'Edycja geometrii' })).toBeVisible()
  await page.waitForTimeout(300)
  const v = await app.at([7501244, 5789254], [7501250, 5789250], 0.1)
  await page.mouse.move(...v)
  await page.mouse.down()
  await page.mouse.move(v[0] - 10, v[1] + 10, { steps: 5 })
  await page.mouse.up()
  await app.layerTab('Warstwa')
  await expect(info).toContainText('zmiany niezapisane')
  await page.keyboard.press('Escape')
  await app.reload()
  await app.openLayer('siatka.geojson')
  await app.classes()
  const text = await xml(app)
  const edited = text.split('\n').find((l) => l.includes('<w:numer>125/125<'))
  // Przesunięty wierzchołek z dokładnością do piksela, pozostałe bez zmian.
  expect(edited).toMatch(/<gml:posList>578924[89][.\d]* 750124[89][.\d]* 5789250 7501258 5789258 7501258 5789258 7501250 /)
  expect(text.split('<w:numer>').length - 1).toBe(62500)
})

test('moduł formatów pobiera się dopiero przy pierwszym takim pliku', async ({ app, page }) => {
  const seen: string[] = []
  page.on('request', (r) => seen.push(r.url()))
  await app.open()
  await app.loadLayer('egib.gml')
  await app.classes()
  expect(seen.filter((u) => u.includes('dane'))).toEqual([])
  await app.loadLayer('dzialki.kml')
  await expect(page.locator('strong.title')).toHaveText('dzialki.kml')
  await app.classes()
  expect(seen.some((u) => /dane.*\.wasm/.test(u))).toBe(true)
})

test('wspólny wierzchołek: zmiana przechodzi na sąsiadów i drugą warstwę, a cofa się jednym krokiem', async ({ app, page }) => {
  const [E, N] = [7501200, 5789200]
  const square = (nr: string, x: number, y: number) => ({
    type: 'Feature', properties: { nr },
    geometry: { type: 'Polygon', coordinates: [[[x, y], [x + 10, y], [x + 10, y + 10], [x, y + 10], [x, y]].map(([a, b]) => [E + a, N + b])] },
  })
  const crs = { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2178' } }
  const parcels = { type: 'FeatureCollection', crs, features: [square('1', -10, -10), square('2', 0, -10), square('3', -10, 0), square('4', 0, 0), square('5', 30, 30)] }
  const marks = { type: 'FeatureCollection', crs, features: [{ type: 'Feature', properties: { znak: 'z' }, geometry: { type: 'Point', coordinates: [E, N] } }] }
  await app.open({}, App.view(E, N, 0.05))
  const load = async (name: string, data: object) => {
    await app.tab('Projekt')
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
    await (await chooser).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) })
    await expect(page.locator('strong.title')).toHaveText(name)
  }
  /** Wierzchołki obiektu z eksportu, względem środka. */
  const read = async (layer: string) => {
    await app.openLayer(layer)
    await app.layerTab('Warstwa')
    const { bytes } = await app.save(() => page.getByLabel('Zapisz jako').selectOption('geojson'))
    const f = JSON.parse(bytes.toString()).features as { geometry: { coordinates: number[][][] } }[]
    return f.map((x) => JSON.stringify(x.geometry.coordinates))
  }
  await load('znaki.geojson', marks)
  const start = (await read('znaki.geojson'))[0]
  await load('dzialki.geojson', parcels)
  await page.getByPlaceholder(/Działka, adres/).fill(App.view(E, N, 0.05))
  await page.getByPlaceholder(/Działka, adres/).press('Enter')
  await page.waitForTimeout(800)
  await page.mouse.click(...(await app.at([E, N], [E - 5, N - 5], 0.05)))
  await expect(page.locator('.props')).toContainText('nr')
  await page.getByLabel('Wspólne wierzchołki').selectOption('all')
  await page.getByRole('button', { name: 'Edytuj geometrię' }).click()
  await page.waitForTimeout(300)
  const drag = async (a: [number, number], b: [number, number]) => {
    await page.mouse.move(...(await app.at([E, N], [E + a[0], N + a[1]], 0.05)))
    await page.mouse.down()
    await page.mouse.move(...(await app.at([E, N], [E + b[0], N + b[1]], 0.05)), { steps: 5 })
    await page.mouse.up()
  }
  // Eksport GeoJSON jest w WGS 84.
  await drag([0, 0], [2, 1])
  await app.toast(/wspólnych wierzchołkach: 4/)
  // Drugi wierzchołek na wspólnym boku działek 1 i 2.
  await drag([1, -4.5], [-1, -5])
  await app.toast(/wspólnych wierzchołkach: 1/)
  await page.keyboard.press('Escape')
  const moved = await read('dzialki.geojson')
  const count = (s: string) => s.split('],[').length
  expect(moved.map(count)).toEqual([6, 6, 5, 5, 5])
  const mark = JSON.parse((await read('znaki.geojson'))[0]) as number[]
  expect(JSON.stringify(mark)).not.toBe(start)
  const text = mark.slice(0, 2).join(',')
  for (const s of moved.slice(0, 4)) expect(s).toContain(text)
  expect(moved[4]).not.toContain(text)

  await page.locator('.map').click({ position: { x: 5, y: 300 } })
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(500)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(500)
  expect((await read('dzialki.geojson')).map(count)).toEqual([5, 5, 5, 5, 5])
  expect(await read('znaki.geojson')).toEqual([start])
})
