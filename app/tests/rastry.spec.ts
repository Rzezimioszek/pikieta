// NMT: wysokość to płaszczyzna H = 100 + 0,1·kolumna + 0,05·wiersz, więc wynik można policzyć ręcznie.
import { expect, test } from './app'

/** PL-2000/7 → PL-1992 (gdaltransform). */
const P = [
  { id: '1', x: 5788450, y: 7500850, e: 637398.858233447, n: 486751.182721096 },
  { id: '2', x: 5788400, y: 7500800, e: 637350.275960091, n: 486699.842187003 },
]
const H = (e: number, n: number) => 100 + 0.1 * ((e - 636900) / 20 - 0.5) + 0.05 * ((n - 486500) / 20 - 0.5)
const points = P.map(({ id, x, y }) => ({ id, x, y, h: null, code: '' }))

for (const file of ['nmt.asc', 'nmt.tif']) {
  test(`${file}: wysokości punktów z rastra`, async ({ app, page }) => {
    await app.open({ points })
    const panel = await app.layers()
    await app.pick(() => panel.getByRole('button', { name: 'Wczytaj NMT z pliku' }).click(), file)
    await expect(panel.getByRole('checkbox', { name: `Widoczny: ${file}` })).toBeChecked()
    await page.getByTitle(/Wysokość H z rastra/).click()
    await app.toast(/Wysokość z/)
    const got = (await app.project()).points.map((p: { h: number }) => p.h)
    P.forEach((p, i) => expect(Math.abs(got[i] - H(p.e, p.n)), `H punktu ${p.id}`).toBeLessThan(0.006))
  })
}

test('profil terenu', async ({ app, page }) => {
  await app.open({ points, calcs: [{ type: 'profile', data: { rows: [{ id: '1' }, { id: '2' }], step: '10' } }] })
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Wczytaj NMT z pliku' }).click(), 'nmt.asc')
  await page.getByRole('button', { name: 'Zapisz w raporcie' }).click()
  const text = JSON.stringify((await app.project()).report[0], null, 1)
  for (const p of P) expect(text).toContain(H(p.e, p.n).toFixed(2))
  expect(text + '\n').toMatchSnapshot('profil.json')
})
