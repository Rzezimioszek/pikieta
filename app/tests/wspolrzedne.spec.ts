// Pasek współrzędnych: tekst punktu i zasięgu, odczyt wklejonych współrzędnych, skala, przejście i kopiowanie.
import { App, expect, test } from './app'
import { boxText, numbersIn, pointText, readPlace, resOf, scaleOf } from '../src/lib/coordtext'

test('współrzędne jako tekst: punkt, zasięg, stopnie, przecinki dziesiętne, opisy osi', () => {
  expect(pointText([7500833.514, 5788456.486], 'xy')).toBe('5788456.49 7500833.51')
  expect(pointText([7500833.514, 5788456.486], 'en', 3, 101.2)).toBe('7500833.514 5788456.486 101.200')
  expect(boxText([637000, 486000, 638000, 487500], 'en', 0)).toBe('637000,486000,638000,487500')
  expect(boxText([637000, 486000, 638000, 487500], 'xy', 0)).toBe('486000 637000 487500 638000')
  // Tekst skopiowany z programu wraca w to samo miejsce.
  for (const order of ['xy', 'en'] as const) {
    expect(readPlace(pointText([7500833.51, 5788456.49], order), order, true)).toEqual({ kind: 'point', at: [7500833.51, 5788456.49], geo: false })
    expect(readPlace(boxText([637000, 486000, 638000, 487500], order), order, true)).toEqual({ kind: 'box', box: [637000, 486000, 638000, 487500], geo: false })
  }
  expect(numbersIn('5788456,49 7500833,51')).toEqual([5788456.49, 7500833.51])
  expect(numbersIn('637000,486000,638000,487000')).toEqual([637000, 486000, 638000, 487000])
  expect(numbersIn('5788456.49, 7500833.51')).toEqual([5788456.49, 7500833.51])
  // Opisy osi wygrywają z kolejnością.
  expect(readPlace('Y: 7500833.51  X: 5788456.49', 'en', true)).toEqual({ kind: 'point', at: [7500833.51, 5788456.49], geo: false })
  // Z mapy internetowej: szerokość, długość.
  expect(readPlace('52.2297, 21.0122', 'xy', true)).toEqual({ kind: 'point', at: [21.0122, 52.2297], geo: true })
  expect(readPlace('21.0122 52.2297', 'en', true)).toEqual({ kind: 'point', at: [21.0122, 52.2297], geo: true })
  // Z wysokością: punkt.
  expect(readPlace('5788456.49 7500833.51 101.2', 'xy', true)?.kind).toBe('point')
  expect(readPlace('1 2 3 4 5', 'xy', true)).toBeNull()
  expect(readPlace('', 'xy', true)).toBeNull()
  expect(Math.round(scaleOf(resOf(2500)))).toBe(2500)
  expect(Math.round(scaleOf(1))).toBe(3780)
})

test('pasek współrzędnych: skala, przejście do punktu i zasięgu, wskazanie i kopia, schowek', async ({ app, page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await app.open({ crs: 'EPSG:2180' }, App.view(637240, 486760, 1, 2180))
  const bar = page.locator('.coordbar')
  // Bez kursora nad mapą: środek widoku i skala.
  await expect(bar).toContainText('X 486760.00')
  await expect(bar).toContainText('1:3780')
  const menu = async (name: string | RegExp) => {
    await bar.click()
    await page.getByRole('menuitem', { name }).click()
  }
  // Przejście do punktu w skali 1:500.
  await menu(/^Przejdź do współrzędnych albo/)
  const d = page.getByRole('dialog', { name: 'Przejdź do miejsca' })
  await d.getByLabel('Współrzędne albo zasięg').fill('486800 637300')
  await expect(d.locator('.preview')).toContainText('punkt')
  await d.getByLabel('Skala 1:').fill('500')
  await d.getByRole('button', { name: 'Przejdź' }).click()
  await expect(bar).toContainText('X 486800.00')
  await expect(bar).toContainText('Y 637300.00')
  await expect(bar).toContainText('1:500')
  // Kopia zasięgu i powrót do niego ze schowka.
  await menu('Kolejność E N (jak w GIS)')
  await menu(/^Kopiuj zasięg widoku/)
  const box = await page.evaluate(() => navigator.clipboard.readText())
  expect(box).toMatch(/^637\d+\.\d\d,486\d+\.\d\d,637\d+\.\d\d,486\d+\.\d\d$/)
  await page.evaluate(() => navigator.clipboard.writeText('637100,486600,637400,486900'))
  await menu(/^Przejdź do współrzędnych ze schowka/)
  await expect(d.getByLabel('Współrzędne albo zasięg')).toHaveValue('637100,486600,637400,486900')
  await expect(d.locator('.preview')).toContainText('zasięg 300 × 300 m')
  await d.getByLabel('Współrzędne albo zasięg').press('Enter')
  await expect(bar).toContainText('X 486750.00')
  await expect(bar).toContainText('Y 637250.00')
  // Wskazanie: kliknięte miejsce trafia do schowka, a kliknięcie nie robi nic innego.
  await menu('Kolejność X Y (geodezyjna)')
  await menu(/^Wskaż na mapie i kopiuj/)
  await expect(page.locator('.modebar')).toContainText('schowka')
  const m = (await page.locator('.map').boundingBox())!
  await page.mouse.click(m.x + m.width / 2, m.y + m.height / 2)
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/^4867\d\d\.\d\d 6372\d\d\.\d\d$/)
  await expect(page.locator('.modebar')).toHaveCount(0)
  // Kursor nad mapą: jego współrzędne zamiast środka.
  await page.mouse.move(m.x + m.width / 2 + 100, m.y + m.height / 2)
  await expect(bar).not.toContainText('środek')
})
