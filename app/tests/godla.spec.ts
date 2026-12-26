// Godła arkuszy 1992, 2000 i 1965: zgodność z usługami GUGiK, odczyt z tekstu, siatka dla obszaru, okno programu.
import { readFileSync } from 'node:fs'
import { findSheets, parseSheet, SHEET_SCALES, sheetAt, sheetsIn, zone65, type SheetGrid } from '../src/lib/pl/sheets'
import { App, expect, test } from './app'

type Row = { p: [number, number] } & Partial<Record<SheetGrid, [string, number, number, number]>>
/** Odpowiedzi usług PUWG1992, PUWG2000 i PUWG1965 w losowych miejscach, ze współrzędnymi z PROJ. */
const SAMPLE = JSON.parse(readFileSync(new URL('./data/godla.json', import.meta.url), 'utf8')) as Row[]

test('godła w 130 miejscach zgodne z usługami GUGiK', () => {
  let [n, close] = [0, 0]
  for (const row of SAMPLE)
    for (const grid of ['1992', '2000', '1965'] as const) {
      const want = row[grid]
      if (!want) continue
      const [name, scale, e, north] = want
      const p = grid === '1992' ? row.p : [e, north]
      // Przeliczenie do układu 1965 bez siatki korekt ma błąd rzędu metra: tuż przy ramce może wyjść sąsiad.
      const [w, b, r, t] = parseSheet(name)!.box
      const edge = Math.min(p[0] - w, r - p[0], p[1] - b, t - p[1])
      if (grid === '1965' && Math.abs(edge) < 1.5) {
        close++
        continue
      }
      expect(sheetAt(grid, scale, p, Number(name[0]))?.name, `${grid} ${name}`).toBe(name)
      // Ramka z godła zawiera miejsce, a w drugą stronę jej środek daje to samo godło we wszystkich skalach.
      const s = parseSheet(name)!
      expect([s.grid, s.scale]).toEqual([grid, scale])
      expect(p[0] >= s.box[0] && p[0] <= s.box[2] && p[1] >= s.box[1] && p[1] <= s.box[3]).toBe(true)
      for (const k of SHEET_SCALES[grid]) {
        const x = sheetAt(grid, k, p, Number(name[0]))!
        expect(x.scale).toBe(k)
        expect(sheetAt(grid, k, [(x.box[0] + x.box[2]) / 2, (x.box[1] + x.box[3]) / 2], Number(name[0]))?.name).toBe(x.name)
        expect(parseSheet(x.name)).toEqual(x)
      }
      n++
    }
  const old = SAMPLE.filter((r) => r['1965'])
  expect(old.filter((r) => zone65(...r.p) === Number(r['1965']![0][0])).length / old.length).toBeGreaterThan(0.93)
  expect(n).toBeGreaterThan(350)
  expect(close).toBeLessThan(5)
})

test('odczyt godeł z tekstu i nazw plików, siatka dla obszaru', () => {
  const names = (t: string) => findSheets(t).map((s) => s.name)
  expect(names('78049_1196636_N-34-139-A-c-1-3.tif\n77909_1385184_7.123.11.13.laz, 242.431.1321; N-34 i N-34-XXVI oraz 192.168.1.1')).toEqual(['N-34-139-A-c-1-3', '7.123.11.13', '242.431.132.1', 'N-34', 'N-34-XXVI'])
  expect(parseSheet('n 34 139 a C 1 3')?.name).toBe('N-34-139-A-c-1-3')
  expect(parseSheet('8.126.09.03')?.name).toBe('8.126.9.03')
  for (const bad of ['N-34-145', 'N-34-139-E', '7.123.11.26', '612.111', '7.123', '242.531', 'działka 7']) expect(parseSheet(bad), bad).toBeNull()
  // Arkusz z prawdziwego skorowidza: ramka 1:5000 z ortofotomapy to wycinek 7,5′ × 5′ / 4.
  const s = parseSheet('N-34-139-A-c-1-3')!
  expect(s.box[2] - s.box[0]).toBeCloseTo(0.5 / 16, 9)
  // Dokładnie jeden arkusz 1:10 000 podzielony na 25, bez sąsiadów stykających się brzegiem.
  const big = parseSheet('7.123.11')!
  const small = sheetsIn('2000', 2000, big.box, 7)
  expect(small.map((x) => x.name)).toEqual(Array.from({ length: 25 }, (_, i) => `7.123.11.${String(i + 1).padStart(2, '0')}`))
  expect(sheetsIn('1992', 5000, parseSheet('N-34-139-A-c-1')!.box).map((x) => x.name)).toEqual([1, 2, 3, 4].map((i) => `N-34-139-A-c-1-${i}`))
  expect(sheetsIn('1965', 500, parseSheet('242.431')!.box, 2, 100)).toHaveLength(101)
})

test('okno arkuszy: lista z nazw plików jako warstwa, siatka dla widoku, układ 1965, wyszukiwarka i menu mapy', async ({ app, page }) => {
  // Narożnik arkusza 7.123.11 (E 7420–7428 km, N 5535–5540 km); widok w jego środku.
  await app.open({ crs: 'EPSG:2178' }, App.view(7424000, 5537500, 4))
  await app.tab('Usługi sieciowe')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Arkusze', exact: true }).click()
  const tool = page.locator('.tool')
  await tool.getByLabel('Godła arkuszy').fill('77909_1385184_7.123.11.13.laz\n77909_1385185_7.123.11.14.laz')
  await expect(tool.getByRole('button', { name: '7.123.11.14' })).toBeVisible()
  await tool.getByRole('button', { name: 'Utwórz warstwę (2)' }).click()
  await expect(page.locator('strong.title')).toHaveText('Arkusze z listy.geojson')
  const rows = async () => (await page.locator('.dt-body, table tbody').first().innerText()).replace(/\s+/g, ' ')
  await expect.poll(rows).toContain('7.123.11.13')

  await tool.getByLabel('Układ').selectOption('1965')
  await tool.getByLabel('Skala').selectOption('10000')
  await tool.getByRole('button', { name: 'Utwórz siatkę' }).click()
  await expect(page.locator('strong.title')).toHaveText('Sekcje układ 1965 1-10000.geojson')
  await tool.getByLabel('Układ').selectOption('1992')
  await tool.getByLabel('Skala').selectOption('10000')
  await tool.getByRole('button', { name: 'Utwórz siatkę' }).click()
  await expect(page.locator('strong.title')).toHaveText('Sekcje PL-1992 1-10000.geojson')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/arkusze-okno.png` })

  await tool.getByRole('button', { name: 'Zwiń do bąbelka' }).click()
  const find = page.getByLabel('Znajdź działkę, adres albo jednostkę')
  await find.fill('7.123.11')
  await find.press('Enter')
  await expect(page.getByText('Arkusz 7.123.11')).toBeVisible()
  await page.getByText('Arkusz 7.123.11').click()

  // Menu mapy: godła miejsca pod kursorem i Street View.
  const b = (await page.locator('.map').boundingBox())!
  await page.mouse.click(b.x + b.width / 2, b.y + b.height * 0.5, { button: 'right' })
  const items = page.getByRole('menuitem')
  if (!(await items.filter({ hasText: 'Godła arkuszy' }).count())) await page.keyboard.press('Escape')
  await expect(items.filter({ hasText: 'Street View' })).toBeVisible()
  await items.filter({ hasText: 'Godła arkuszy' }).click()
  await expect(tool.getByText('Arkusze wskazanego miejsca')).toBeVisible()
  if (process.env.ZRZUT) (await page.waitForTimeout(1500), await page.screenshot({ path: `${process.env.ZRZUT}/arkusze-mapa.png` }))
  await expect(tool.getByRole('button', { name: /^7\.123\.11\.\d\d$/ }).last()).toBeVisible()
})
