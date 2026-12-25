// Rysowanie precyzyjne: przyciąganie, wpisana długość, kąt i współrzędne.
import { App, expect, test } from './app'
import { azimuth, snapAt, solve, type Seg, type SnapKind } from '../src/lib/precise'

const [E, N] = [637240, 486760]
const all = new Set<SnapKind>(['vertex', 'cross', 'middle', 'perp', 'edge'])
const only = (...k: SnapKind[]) => new Set(k)
const r = (p: number[]) => p.map((v) => Math.round(v * 1000) / 1000 + 0)

test('geometria: przyciąganie do charakterystycznych miejsc', () => {
  const segs: Seg[] = [[[0, 0], [10, 0]], [[4, -5], [4, 5]]]
  expect(snapAt([0.4, 0.3], 1, segs, [], all, null)).toEqual({ at: [0, 0], kind: 'vertex' })
  expect(snapAt([4.3, 0.2], 1, segs, [], all, null)).toEqual({ at: [4, 0], kind: 'cross' })
  expect(snapAt([5.2, 0.3], 1, segs, [], all, null)).toEqual({ at: [5, 0], kind: 'middle' })
  expect(snapAt([7.2, 0.3], 1, segs, [], all, [7, 20])).toEqual({ at: [7, 0], kind: 'perp' })
  expect(snapAt([8.2, 0.3], 1, segs, [], all, null)).toEqual({ at: [8.2, 0], kind: 'edge' })
  expect(snapAt([8.2, 3], 1, segs, [], all, null)).toBeNull()
  // Wyłączone rodzaje nie działają; punkt projektu to też wierzchołek.
  expect(snapAt([0.4, 0.3], 1, segs, [], only('edge'), null)).toEqual({ at: [0.4, 0], kind: 'edge' })
  expect(snapAt([20.5, 20], 1, [], [[20, 20]], all, null)).toEqual({ at: [20, 20], kind: 'vertex' })
})

test('geometria: długość, azymut, kąt, krok kierunku i współrzędne', () => {
  const go = (p: number[], g: Parameters<typeof solve>[5], last: number[] | null = [0, 0], prev: number[] | null = null, segs: Seg[] = []) => r(solve(p, 1, segs, [], all, g, last, prev).at)
  expect([azimuth([0, 0], [1, 0]), azimuth([0, 0], [0, -1]), azimuth([0, 0], [-1, 0])]).toEqual([100, 200, 300])
  expect(go([3, 4], { distance: 10 })).toEqual([6, 8])
  expect(go([3, 4], { distance: 10, angle: 100 })).toEqual([10, 0])
  expect(go([3, 4], { angle: 0 })).toEqual([0, 4])
  // Kąt w prawo od poprzedniego punktu: idąc na wschód 200 to na wprost, 100 w lewo (na północ).
  expect(go([3, 4], { distance: 5, angle: 200, relative: true }, [0, 0], [-10, 0])).toEqual([5, 0])
  expect(go([3, 4], { distance: 5, angle: 100, relative: true }, [0, 0], [-10, 0])).toEqual([0, 5])
  expect(go([9, 1], { step: 100 })).toEqual([9, 0])
  expect(go([-3, 9], { step: 100 }, [0, 0], [-7, -7])).toEqual([-6, 6])
  // Na stałym kierunku zatrzymuje przecięcie z krawędzią.
  expect(go([9, 1], { step: 100 }, [0, 0], null, [[[9.5, -5], [9.5, 5]]])).toEqual([9.5, 0])
  expect(go([9, 1], { x: 50 })).toEqual([9, 50])
  expect(go([9, 1], { x: 50, y: 70 }, null)).toEqual([70, 50])
  expect(go([9, 1], { dx: 3, dy: -2 }, [100, 200])).toEqual([98, 203])
})

test('polilinia z wartości: współrzędne, długość i kąt, krótki odcinek i Enter', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, App.view(E, N, 0.5, 2180))
  await (await app.layers()).getByRole('button', { name: 'Utwórz plik' }).click()
  const d = page.getByRole('dialog')
  await d.getByRole('textbox', { name: 'Nazwa', exact: true }).fill('Szkic')
  await d.getByLabel('Geometria').selectOption({ label: 'linie' })
  await d.getByLabel('Format zapisu').selectOption('geojson')
  await d.getByRole('button', { name: 'Utwórz i rysuj' }).click()
  const bar = page.getByRole('group', { name: 'Następny wierzchołek' })
  await bar.getByLabel('Sposób podawania').selectOption('xy')
  await bar.getByLabel('X [m]').fill(String(N))
  await bar.getByLabel('Y [m]').fill(`${E - 40}`)
  await bar.getByLabel('Y [m]').press('Enter')
  // Pole puste po dodaniu; dalej długość i azymut.
  await expect(bar.getByLabel('X [m]')).toHaveValue('')
  await bar.getByLabel('Sposób podawania').selectOption('polar')
  await bar.getByLabel('Długość [m]').fill('25,5')
  await bar.getByLabel('Azymut [g]').fill('100')
  await bar.getByRole('button', { name: 'Dodaj wierzchołek' }).click()
  // Kąt od poprzedniego punktu: 100 g w prawo od kierunku na zachód to północ.
  await bar.getByLabel('od poprzedniego punktu').check()
  await bar.getByLabel('Długość [m]').fill('10')
  await bar.getByLabel('Kąt [g]').fill('100')
  await bar.getByLabel('Kąt [g]').press('Enter')
  // Odcinek krótszy niż promień kończenia, z długością wpisaną od razu na mapie i kliknięciem kierunku.
  await bar.getByLabel('od poprzedniego punktu').uncheck()
  await bar.getByLabel('Kierunek').selectOption('100')
  await page.locator('.map').focus()
  await page.keyboard.type('0.5')
  await expect(bar.getByLabel('Długość [m]')).toHaveValue('0.5')
  await page.mouse.move(...(await app.at([E, N], [E + 30, N + 12], 0.5)))
  await expect(bar.getByLabel('Azymut [g]')).toHaveAttribute('placeholder', /^100[.,]0/)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/precyzja.png` })
  await page.mouse.click(...(await app.at([E, N], [E + 30, N + 12], 0.5)))
  await expect(bar.getByLabel('Długość [m]')).toHaveValue('')
  await page.locator('.map').focus()
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await app.classes()).Szkic ?? 0).toBe(1)
  await page.keyboard.press('Escape')
  const { bytes } = await app.save(() => page.getByLabel('Zapisz jako').selectOption('csv'))
  const wkt = bytes.toString().split(/\r?\n/).find((l) => l.includes('LINESTRING'))!
  expect([...wkt.matchAll(/([\d.]+) ([\d.]+)/g)].map((m) => r([+m[1] - E, +m[2] - N]))).toEqual([[-40, 0], [-14.5, 0], [-14.5, 10], [-14, 10]])
})
