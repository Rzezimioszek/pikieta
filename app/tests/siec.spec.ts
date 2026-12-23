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
