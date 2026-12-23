// Projekt poza Polską: wybór układu, przeliczenie punktów, warstwy, redukcje i ponowne otwarcie.
import { App, expect, test } from './app'
import { fileURLToPath } from 'node:url'
import { sampleGrid } from './siatka1965'

const data = (n: string) => fileURLToPath(new URL(`../../crates/pikieta-data/tests/data/pliki/${n}`, import.meta.url))

async function choose(app: App, query: string, name: RegExp) {
  const { page } = app
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByLabel('Układ współrzędnych').selectOption('other')
  const dlg = page.getByRole('dialog')
  await dlg.getByLabel('Szukaj układu').fill(query)
  await dlg.getByRole('button', { name }).first().click()
}
async function load(app: App, path: string) {
  await app.tab('Projekt')
  const c = app.page.waitForEvent('filechooser')
  await app.page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await c).setFiles(path)
}

test('projekt w Niemczech: warstwa, GML w UTM, mapa i przeładowanie', async ({ app, page }) => {
  await app.open()
  await choose(app, '25832', /UTM zone 32N/)
  await expect(page.locator('.crs').first()).toContainText('ETRS89 / UTM zone 32N')
  await load(app, data('linie.gpkg'))
  expect(await app.classes()).toEqual({ linie: 2 })
  await expect(page.locator('.result').first()).not.toContainText('przeliczony')
  const at = async () => (await app.save(() => page.getByRole('button', { name: 'Eksportuj GML' }).click())).bytes.toString('utf8')
  // Oś wschód–północ, tak jak w definicji EPSG:25832.
  expect(await at()).toContain('EPSG::25832"><gml:posList>500000 5600000 500100 5600050')
  // GML z polskiego układu przelicza pełny silnik.
  await app.loadLayer('egib.gml')
  await app.classes()
  await page.locator('.calc').getByRole('button', { name: 'Pokaż', exact: true }).click()
  await page.waitForTimeout(500)
  const dxf = await app.save(() => page.locator('.calc').getByRole('button', { name: 'DXF', exact: true }).click())
  // Obręb z PL-2000/7 w UTM 32: wschód ok. 1 300 000 m.
  expect(dxf.bytes.toString('latin1')).toMatch(/\n12[0-9]{5}\.|\n13[0-9]{5}\./)
  await app.reload()
  await expect(page.locator('.crs').first()).toContainText('UTM zone 32N')
  await app.openLayer('linie.gpkg')
  expect(await app.classes()).toEqual({ linie: 2 })
})

test('punkty przeliczone do innego układu wracają bez zmian', async ({ app, page }) => {
  const points = [
    { id: '1', x: 5788456.49, y: 7500833.51, h: 100, code: '' },
    { id: '2', x: 5788556.49, y: 7500933.51, h: null, code: 'a' },
  ]
  await app.open({ points })
  await choose(app, '25834', /UTM zone 34N/)
  await page.getByRole('button', { name: /Przelicz punkty do nowego układu/ }).click()
  await app.toast(/Przeliczono 2 pkt/)
  const utm = (await app.project()).points
  // cs2cs EPSG:2178 EPSG:25834
  expect(utm[0].x).toBeCloseTo(5786586.675, 2)
  expect(utm[0].y).toBeCloseTo(500833.241, 2)
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByLabel('Układ współrzędnych').selectOption('EPSG:2178')
  await page.getByRole('button', { name: /Przelicz punkty do nowego układu/ }).click()
  await expect.poll(async () => (await app.project()).crs).toBe('EPSG:2178')
  for (const [i, p] of (await app.project()).points.entries()) {
    expect(p.x).toBeCloseTo(points[i].x, 3)
    expect(p.y).toBeCloseTo(points[i].y, 3)
  }
})

test('punktu spoza zasięgu układu nie da się przeliczyć po cichu', async ({ app, page }) => {
  await app.open({ points: [{ id: 'X', x: 1e9, y: 1e9, h: null, code: '' }] })
  await choose(app, '27700', /British National Grid/)
  await page.getByRole('button', { name: /Przelicz punkty do nowego układu/ }).click()
  await app.toast(/Nie zmieniono układu: 1 pkt/)
  expect((await app.project()).crs).toBe('EPSG:2178')
})

test('układ w stopach albo stopniach nie trafia na listę', async ({ app, page }) => {
  await app.open()
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByLabel('Układ współrzędnych').selectOption('other')
  const dlg = page.getByRole('dialog')
  await dlg.getByLabel('Szukaj układu').fill('4326')
  await expect(dlg.getByText('Brak układu płaskiego')).toBeVisible()
  await dlg.getByRole('button', { name: 'Anuluj' }).click()
})

test('układ 1965: bez siatki z dokładnością metra, z siatką użytkownika dokładnie', async ({ app, page }) => {
  test.slow()
  const points = [{ id: '1', x: 5788456.49, y: 7500833.51, h: 100, code: '' }]
  await app.open({ points })
  await choose(app, '1965', /1965 \/ 1 /)
  const dlg = page.getByRole('dialog')
  await expect(dlg).toContainText('Dokładność przeliczenia według bazy EPSG: ok. 1,1 m.')
  await dlg.getByRole('button', { name: /Przelicz punkty do nowego układu/ }).click()
  await app.toast(/Przeliczono 1 pkt/)
  const plain = (await app.project()).points[0]
  // pikieta transformuj 2178 3120 5788456.49 7500833.51
  expect(plain.x).toBeCloseTo(5645544.041, 2)
  expect(plain.y).toBeCloseTo(4632263.908, 2)
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByLabel('Układ współrzędnych').selectOption('EPSG:2178')

  // Plik, który nie jest siatką, i właściwy plik.
  const pick = async (name: string, buffer: Buffer) => {
    const c = page.waitForEvent('filechooser')
    await dlg.getByRole('button', { name: 'Wskaż PL_grid_001.bin' }).click()
    await (await c).setFiles({ name, mimeType: 'application/octet-stream', buffer })
  }
  await pick('zly.bin', Buffer.from('abc'))
  await app.toast(/To nie jest siatka PL_grid_001.bin/)
  await pick('PL_grid_001.bin', sampleGrid())
  await app.toast(/Siatka korekt układu 1965 jest włączona/)
  await expect(dlg).toContainText('dokładność ok. 2 cm')
  await expect(dlg).not.toContainText('Dokładność przeliczenia według bazy EPSG')
  await dlg.getByRole('button', { name: /Przelicz punkty do nowego układu/ }).click()
  await app.toast(/Przeliczono 1 pkt/)
  // Polecenie `pikieta transformuj 2178 3120` z tą samą siatką daje 5645543.7300 4632264.1144, a bez niej
  // 5645544.0410 4632263.9080: powrót z siatką różni się od początku o tę samą odległość.
  const back = (await app.project()).points[0]
  expect(Math.hypot(back.x - points[0].x, back.y - points[0].y)).toBeCloseTo(Math.hypot(0.311, 0.2064), 2)

  // Po ponownym otwarciu programu siatka dalej działa.
  await app.reload()
  await choose(app, '1965', /1965 \/ 1 /)
  await expect(dlg).toContainText('dokładność ok. 2 cm')
  await dlg.getByRole('button', { name: /Przelicz punkty do nowego układu/ }).click()
  await app.toast(/Przeliczono 1 pkt/)
  const again = (await app.project()).points[0]
  expect(again.x).toBeCloseTo(plain.x, 2)
  expect(again.y).toBeCloseTo(plain.y, 2)
})
