// Wyrównanie sieci: punkty stałe i wyznaczane, dodanie do projektu, błąd gruby, wysokości z niwelacji.
import { readFileSync } from 'node:fs'
import { expect, test, type TestPoint } from './app'

const CASES: Record<string, { type: string; data: { rows: Record<string, string>[] } & Record<string, unknown>; points: TestPoint[] }> = JSON.parse(
  readFileSync(new URL('./data/calcs.json', import.meta.url), 'utf8'),
)

test('sieć pozioma: dodane punkty zostają wyznaczane', async ({ app, page }) => {
  const c = CASES['siec-pozioma']
  await app.open({ points: c.points, calcs: [{ type: c.type, data: c.data }] })
  const add = page.getByRole('button', { name: 'Dodaj do projektu' })
  await add.click()
  await expect(add).toBeDisabled()
  const p = await app.project()
  expect(p.points).toHaveLength(5)
  expect(p.calcs[0].data.loose.sort()).toEqual(['N', 'S'])
  await expect(page.getByText('w projekcie', { exact: true })).toHaveCount(2)
})

test('sieć pozioma: błąd gruby jest wskazany i wyłączany', async ({ app, page }) => {
  const c = CASES['siec-pozioma']
  // Długość A–S z błędem 10 cm.
  const rows = structuredClone(c.data.rows)
  rows[1].dist = (Number(rows[1].dist) + 0.1).toFixed(3)
  await app.open({ points: c.points, calcs: [{ type: c.type, data: { ...c.data, rows } }] })
  const alert = page.getByText(/Długość A–S do sprawdzenia/)
  await expect(alert).toBeVisible()
  await page.getByRole('row', { name: /sprawdź/ }).getByRole('checkbox').nth(1).uncheck()
  await expect(alert).toHaveCount(0)
  const p = await app.project()
  expect(p.calcs[0].data.rows[1].skipDist).toBe('1')
})

test('niwelacja: wysokość trafia do punktu projektu, a ponowne przeliczenie nic nie zmienia', async ({ app, page }) => {
  const c = CASES['siec-niwelacyjna']
  const points = [...c.points, { id: 'T', x: 5788450, y: 7500850, h: null, code: '' }]
  await app.open({ points, calcs: [{ type: c.type, data: c.data }] })
  await page.getByRole('button', { name: 'Wpisz wysokości do projektu (1)' }).click()
  await expect(page.getByRole('button', { name: 'Wpisz wysokości do projektu (0)' })).toBeDisabled()
  const p = await app.project()
  expect(p.points.find((q: TestPoint) => q.id === 'T')!.h).toBe(102.002)
  await expect(page.getByText('102.0020')).toBeVisible()
})

test('sieć pozioma z GNSS: wektory i pozycje zgodne z wyrównaniem w numpy, błędny wektor wskazany', async ({ app, page }) => {
  const c = JSON.parse(readFileSync(new URL('../../crates/pikieta-calc/tests/data/siec.json', import.meta.url), 'utf8')).gnss
  type P = { id: string; x: number; y: number; h: number; staly: boolean }
  const points: TestPoint[] = c.dane.punkty.map((p: P) => ({ id: p.id, x: p.x, y: p.y, h: p.h, code: '' }))
  const loose = c.dane.punkty.filter((p: P) => !p.staly).map((p: P) => p.id)
  // Obliczenie zapisane przed dodaniem GNSS: pola pomiarów GNSS dochodzą same.
  const rows = [
    ...c.dane.obserwacje.map((o: { st: string; cel: string; kierunek: number; dlugosc: number }) => ({ st: o.st, set: '', to: o.cel, hz: String(o.kierunek), dist: String(o.dlugosc) })),
    { st: '', set: '', to: '', hz: '', dist: '' },
  ]
  await app.open({ crs: 'EPSG:2178', points, calcs: [{ type: 'network', data: { sigmaDir: '10', sigmaDist: '5', ppm: '2', reduce: 'no', loose, rows } }] })
  await page.getByText('Pomiary GNSS').click()
  const box = page.getByLabel('Wklej pomiary GNSS')
  type V = { od: string; do: string; d: number[]; cov: number[] }
  const line = (v: V) => [v.od, v.do, ...v.d, ...v.cov.map((x) => x.toFixed(9))].join(' ')
  const vectors: V[] = c.dane.wektory
  await box.fill(vectors.map(line).join('\n'))
  await page.getByRole('button', { name: 'Dodaj jako wektory' }).click()
  await box.fill(c.dane.pozycje.map((p: { id: string; x: number; y: number; mm: number }) => `${p.id} ${p.x} ${p.y} ${p.mm}`).join('\n'))
  await page.getByRole('button', { name: 'Dodaj jako pozycje' }).click()
  const card = page.locator('.calc dl.result')
  await expect(card).toContainText(`Obserwacje nadliczbowe${c.wynik.dof}`)
  await expect(card).toContainText(c.wynik.m0.toFixed(2))
  const p1 = c.wynik.punkty['1']
  await expect(page.getByRole('row', { name: new RegExp(`${p1[0].toFixed(2).replace('.', '[.,]')}.*${p1[1].toFixed(2).replace('.', '[.,]')}`) }).first()).toBeVisible()

  // Wektor A–3 z błędem 5 cm.
  const p = await app.project()
  const data = p.calcs[0].data
  expect(data.gnss.vectors).toHaveLength(vectors.length + 1)
  await box.fill(line({ ...vectors[1], d: [vectors[1].d[0], vectors[1].d[1] + 0.05, vectors[1].d[2]] }))
  await page.getByRole('button', { name: 'Dodaj jako wektory' }).click()
  await expect(page.getByText(/Wektor A–3 do sprawdzenia/)).toBeVisible()
  await page.getByLabel('Wyznacz obrót i skalę wektorów').check()
  await expect(card).toContainText('mm/km')
  // Szeroka tabela nie rozpycha okna.
  expect(await page.locator('.calc').first().evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({ path: test.info().outputPath('gnss.png') })
})
