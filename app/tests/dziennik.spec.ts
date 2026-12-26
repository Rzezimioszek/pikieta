// Dziennik z pliku instrumentu, przekazanie do tachimetrii i sieci, zmiana wysokości punktów w projekcie.
import { App, expect, test } from './app'

const known = [
  { id: 'S1', x: 5788400, y: 7500100, h: 100, code: '' },
  { id: 'A1', x: 5788500, y: 7500100, h: 101, code: '' },
]
// Nawiązanie A1 (północ, 100 m) i pikieta 5 na wschód, 50 m poziomo; oba położenia, 2c = 20 cc.
const GSI = `110001+000000S1 84..10+07500100 85..10+57884000 86..10+00100000 88..10+00001500
110002+000000A1 21.322+01000000 22.322+10000000 31..00+00100000 87..10+00001500
110003+00000005 21.322+11000000 22.322+10000000 31..00+00050000 87..10+00001500 71....+0000slup
110004+00000005 21.322+31000200 22.322+30000000 31..00+00050002 87..10+00001500
110005+000000A1 21.322+21000200 22.322+30000000 31..00+00100000 87..10+00001500
110006+000000P9 81..10+07500200 82..10+57884500 83..10+00099500
`

async function load(app: App, name: string, text: string) {
  const chooser = app.page.waitForEvent('filechooser')
  await app.page.getByRole('button', { name: 'Wczytaj plik z instrumentu' }).click()
  await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
}

test('GSI: średnie z położeń, punkty z pliku, tachimetria i sieć', async ({ app, page }) => {
  await app.open({ points: known, calcs: [{ type: 'fieldbook', data: { rows: [{ st: '', set: '', hi: '', to: '', hc: '', hz: '', v: '', s: '', code: '' }] } }] })
  await load(app, 'pomiar.gsi', GSI)
  await app.toast('pomiar.gsi: Leica GSI, odczyty: 4.')
  const tool = page.locator('.tool')
  await expect(tool).toContainText('10.0010')
  await expect(tool).toContainText('110.0010')
  await expect(tool).toContainText('20.0')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/dziennik.png` })
  await tool.getByRole('button', { name: 'Dodaj punkty z pliku (2)' }).click()
  await app.toast(/Dodano punkt P9; pominięto 1 istniejących/)

  await tool.getByRole('button', { name: 'Do tachimetrii' }).click()
  await expect(tool.getByRole('button', { name: 'Tachimetria ze st. S1' })).toBeVisible()
  await tool.getByRole('button', { name: 'Dodaj do projektu' }).click()
  const p = (await app.project()).points.find((x: { id: string }) => x.id === '5')
  expect(p.code).toBe('slup')
  expect(Math.hypot(p.x - 5788400, p.y - 7500150.001)).toBeLessThan(0.002)
  expect(p.h).toBeCloseTo(100, 2)

  // Z powrotem do dziennika i dalej do wyrównania.
  await page.getByRole('button', { name: 'Dziennik: S1', exact: true }).click()
  await tool.getByRole('button', { name: 'Do wyrównania sieci' }).click()
  const calcs = (await app.project()).calcs
  expect(calcs[0].type).toBe('network')
  expect(calcs[0].data.rows.slice(0, 2)).toMatchObject([{ st: 'S1', to: 'A1', hz: '10.00100', dist: '100.0000' }, { st: 'S1', to: '5', dist: '50.0010' }])
})

test('nieznany plik: komunikat, dane zostają', async ({ app, page }) => {
  await app.open({ calcs: [{ type: 'fieldbook', data: { rows: [{ st: 'S', set: '1', hi: '', to: 'A', hc: '', hz: '10', v: '', s: '', code: '' }, { st: '', set: '', hi: '', to: '', hc: '', hz: '', v: '', s: '', code: '' }] } }] })
  await load(app, 'notatka.txt', 'ala ma kota\n1 2 3\n')
  await app.toast(/notatka\.txt: Nie rozpoznano pliku/)
  await expect(page.locator('.tool')).toContainText('10.0000')
})

test('zmiana układu wysokości w projekcie i cofnięcie', async ({ app, page }) => {
  await app.open({ points: known, calcs: [{ type: 'heights', data: { dir: 'up', rows: [{ id: '', h: '' }] } }] })
  await page.getByRole('button', { name: 'Wszystkie punkty z wysokością' }).click()
  await expect(page.locator('.tool')).toContainText('+0.1')
  await page.getByRole('button', { name: 'Zmień w projekcie' }).click()
  await app.toast(/Zmieniono wysokości 2 punktów na PL-EVRF2007-NH/)
  const h = async () => (await app.project()).points.map((p: { h: number }) => p.h)
  const now = await h()
  expect(now[0]).toBeGreaterThan(100.17)
  expect(now[0]).toBeLessThan(100.19)
  await page.locator('.map').click({ position: { x: 300, y: 300 } })
  await page.keyboard.press('Control+z')
  await expect.poll(h).toEqual([100, 101])
})
