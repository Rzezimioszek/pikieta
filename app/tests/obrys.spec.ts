// Obrys widocznych pikseli rastra: maska, plamki, pierścienie i warstwa w programie.
import { App, expect, test } from './app'
import { area, assemble, cleanMask, traceMask } from '../src/lib/maskpoly'

/** Maska z napisu: `#` widoczny piksel. */
function grid(rows: string[]) {
  const [w, h] = [rows[0].length, rows.length]
  return { w, h, mask: Uint8Array.from(rows.join('').split(''), (c) => (c === '#' ? 1 : 0)) }
}
/** Wieloboki w układzie mapy: kolumna w prawo, wiersz w górę. */
const polygons = (g: ReturnType<typeof grid>) => assemble(traceMask(g.mask, g.w, g.h).map((r) => r.map(([x, y]) => [x, g.h - y])))

test('obrys pikseli: otwory, piksele stykające się rogiem, plamki', () => {
  const g = grid([
    '..........',
    '.######...',
    '.#....#...',
    '.#.##.#.#.',
    '.#....#...',
    '.######...',
    '..........',
  ])
  const p = polygons(g)
  // Ramka z otworem, w otworze wyspa, a obok samotny piksel.
  expect(p.length).toBe(3)
  const frame = p.find((x) => x.length === 2)!
  expect(area(frame[0])).toBe(30)
  expect(area(frame[1])).toBe(-12)
  // Prostokąt ma cztery narożniki i domknięcie, bez punktów na prostych.
  expect(frame[0].length).toBe(5)
  // Piksele stykające się tylko rogiem to dwa wieloboki.
  expect(polygons(grid(['#.', '.#'])).length).toBe(2)
  expect(polygons(grid(['.#', '#.'])).length).toBe(2)

  // Małe plamki znikają: otwór 1 piksela się wypełnia, samotny piksel znika, duży otwór i tło przy brzegu zostają.
  const c = grid([
    '..........',
    '.########.',
    '.#.######.',
    '.########.',
    '.###...##.',
    '.###...##.',
    '.########.',
    '.......#..',
  ])
  const lone = grid(['..........', '.......#..', '..........'])
  cleanMask(c.mask, c.w, c.h, 3)
  cleanMask(lone.mask, lone.w, lone.h, 3)
  const q = polygons(c)
  expect(q.length).toBe(1)
  expect(q[0].length).toBe(2)
  expect(-area(q[0][1])).toBe(6)
  expect([...lone.mask].every((v) => v === 0)).toBe(true)
})

test('obrys rastra jako warstwa: piksele bez danych to otwory, małe znikają', async ({ app, page }) => {
  // Siatka 20 × 12 komórek po 2 m: ramka bez danych na brzegu, duży otwór i jedna samotna komórka bez danych.
  const rows = Array.from({ length: 12 }, (_, r) =>
    Array.from({ length: 20 }, (_, c) => {
      const edge = r === 0 || c === 0 || r === 11 || c === 19
      const hole = r >= 4 && r <= 7 && c >= 4 && c <= 9
      const speck = r === 5 && c === 14
      return edge || hole || speck ? -9999 : 100 + r + c
    }).join(' '),
  )
  const asc = ['ncols 20', 'nrows 12', 'xllcorner 637200', 'yllcorner 486700', 'cellsize 2', 'NODATA_value -9999', ...rows].join('\n')
  await app.open({ crs: 'EPSG:2180' }, App.view(637220, 486712, 0.1, 2180))
  const panel = await app.layers()
  const chooser = page.waitForEvent('filechooser')
  await panel.getByRole('button', { name: 'Dodaj plik' }).click()
  await (await chooser).setFiles({ name: 'maska.asc', mimeType: 'text/plain', buffer: Buffer.from(asc) })
  await expect(page.locator('strong.title')).toHaveText('maska.asc')
  const box = page.locator('section.fx')
  await box.getByLabel('Pomijaj plamki mniejsze niż [m²]').fill('10')
  await box.getByRole('button', { name: 'Utwórz warstwę z obrysem' }).click()
  await expect(page.locator('strong.title')).toHaveText('maska_obrys.geojson', { timeout: 20_000 })
  expect(await app.classes()).toEqual({ maska_obrys: 1 })
  const { bytes } = await app.save(() => page.getByLabel('Zapisz jako').selectOption('csv'))
  const csv = bytes.toString()
  // Zewnętrzny 18 × 10 komórek, otwór 6 × 4; samotna komórka wypełniona.
  expect(csv).toMatch(/POLYGON ?\(\([^)]*\),\s*\([^)]*\)\)/)
  expect(csv).toContain('637202 486702')
  expect(csv).toContain('637238 486722')
  expect(csv).toContain(String((18 * 10 - 6 * 4) * 4))
})
