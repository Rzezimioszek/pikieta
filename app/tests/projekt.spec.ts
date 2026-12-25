// Projekt: cofanie, trwałość, plik, zmiana układu.
import { readFileSync } from 'node:fs'
import { expect, test } from './app'

const POINTS = [
  { id: '1', x: 5788400, y: 7500800, h: 100.5, code: 'gr' },
  { id: '2', x: 5788500, y: 7500900, h: null, code: 'ść' },
]

test('usunięcie punktu, cofnięcie, ponowienie, przeładowanie', async ({ app, page }) => {
  await app.open({ points: POINTS })
  await app.saved()
  await page.getByTitle('Zaznacz wszystkie widoczne').click()
  page.on('dialog', (d) => d.accept())
  await page.getByTitle('Usuń zaznaczone', { exact: true }).click()
  expect((await app.project()).points).toHaveLength(0)
  await page.keyboard.press('Control+z')
  await app.toast(/Cofnięto/)
  expect((await app.project()).points).toEqual(POINTS)
  await page.keyboard.press('Control+y')
  expect((await app.project()).points).toHaveLength(0)
  await page.keyboard.press('Control+z')
  await app.reload()
  expect((await app.project()).points).toEqual(POINTS)
})

test('plik projektu: zapis i otwarcie z warstwą, obliczeniem i raportem', async ({ app, page }) => {
  await app.open({ points: POINTS, calcs: [{ type: 'azimuth', data: { rows: [{ from: '1', to: '2' }] } }] })
  await page.getByRole('button', { name: 'Zapisz w raporcie' }).click()
  await app.loadLayer('dzialki.geojson')
  await app.classes()
  const before = await app.project()
  await app.tab('Projekt')
  const saved = await app.save(() => page.keyboard.press('Control+s'))
  expect(saved.name).toBe('projekt.pikieta')
  page.on('dialog', (d) => d.accept())
  await page.getByRole('button', { name: 'Nowy', exact: true }).click()
  expect((await app.project()).points).toHaveLength(0)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Otwórz', exact: true }).click()
  await (await chooser).setFiles({ name: saved.name, mimeType: 'application/json', buffer: saved.bytes })
  await app.toast(/Otwarto projekt/)
  const after = await app.project()
  expect(after.points).toEqual(before.points)
  expect(after.report).toEqual(before.report)
  expect(after.calcs[0].data).toEqual(before.calcs[0].data)
  await app.openLayer('dzialki.geojson')
  expect(Object.values(await app.classes())).toEqual([2])
})

test('projekt w wersji 1 zapisany na stałe otwiera się', async ({ app, page }) => {
  await app.open()
  await app.tab('Projekt')
  await app.pick(() => page.getByRole('button', { name: 'Otwórz', exact: true }).click(), 'projekt-v1.pikieta')
  await app.toast(/2 pkt, 1 obliczeń, 1 warstw\./)
  const ref = JSON.parse(readFileSync(new URL('./data/formats/projekt-v1.pikieta', import.meta.url), 'utf8'))
  expect((await app.project()).points).toEqual(ref.points)
})

for (const [label, moved] of [
  ['Przelicz', true],
  ['bez przeliczania', false],
] as const) {
  test(`zmiana układu: ${label}`, async ({ app, page }) => {
    await app.open({ points: POINTS })
    await app.tab('Mapa')
    await page.locator('#ribbon-panel').getByRole('combobox').first().selectOption('EPSG:2180')
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(label) }).click()
    const p = await app.project()
    expect(p.crs).toBe('EPSG:2180')
    // gdaltransform: 7500800 5788400 z EPSG:2178.
    expect(p.points[0].x).toBeCloseTo(moved ? REF[1] : POINTS[0].x, 3)
    expect(p.points[0].y).toBeCloseTo(moved ? REF[0] : POINTS[0].y, 3)
  })
}
const REF = [637350.275960091, 486699.842187003]

test('raport: podgląd, TXT i HTML', async ({ app, page }) => {
  await app.open({ points: POINTS, calcs: [{ type: 'azimuth', data: { rows: [{ from: '1', to: '2' }] } }] })
  await page.getByRole('button', { name: 'Zapisz w raporcie' }).click()
  await app.tab('Projekt')
  const txt = (await app.save(() => page.getByRole('button', { name: 'TXT', exact: true }).click())).bytes.toString('utf8')
  expect(txt).toContain('50.0000')
  expect(txt).toContain('141.421')
  const html = (await app.save(() => page.getByRole('button', { name: 'HTML', exact: true }).click())).bytes.toString('utf8')
  expect(html).toContain('<svg')
})

test('przykłady otwierają się z danymi, stylem i wydrukiem', async ({ app, page }) => {
  await app.open()
  await page.getByRole('button', { name: /^Pomiar działki/ }).click()
  await app.toast(/Otwarto projekt dzialka\.pikieta: 10 pkt, 3 obliczeń/)
  await expect(page.getByText('Pole ze współrzędnych').first()).toBeVisible()
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Wydruki' }).click()
  await expect(page.getByRole('dialog', { name: 'Wydruki' }).locator('.sheet')).toContainText('5788402.18')
  await page.keyboard.press('Escape')

  page.on('dialog', (d) => d.accept())
  await app.tab('Projekt')
  await page.getByRole('button', { name: 'Nowy', exact: true }).click()
  await page.getByRole('button', { name: /^Działki przy gazociągu/ }).click()
  await app.toast(/2 warstw/)
  await app.openLayer('Działki')
  expect(await app.classes()).toEqual({ dzialki: 96 })
  await expect(page.locator('.tree')).toContainText('Obręb B')
})
