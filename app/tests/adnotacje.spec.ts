// Adnotacje: rysowanie, wymiar, przeciąganie, cofanie, zapis w projekcie i na wydruku.
import { App, expect, test } from './app'

const C: [number, number] = [7501200, 5789200]

test('opis ze strzałką i wymiar: rysowanie, przesunięcie, cofnięcie, przeładowanie', async ({ app, page }) => {
  const points = [
    { id: '1', x: C[1] - 30, y: C[0] - 60, h: null, code: '' },
    { id: '2', x: C[1] - 30, y: C[0] - 20, h: null, code: '' },
  ]
  await app.open({ points }, App.view(...C, 0.25))
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Adnotacje' }).click()
  const w = page.locator('.notes')
  const click = async (p: [number, number]) => page.mouse.click(...(await app.at(C, p, 0.25)))
  await app.settled()
  // Karta wstążki zamiast okna, które zasłaniałoby mapę.
  await expect(page.getByRole('tab', { name: 'Adnotacje' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.bubble')).toHaveCount(0)

  await w.getByRole('button', { name: 'Opis ze strzałką' }).click()
  await click([C[0] - 60, C[1] + 20])
  await page.waitForTimeout(300)
  await click([C[0] - 40, C[1] + 40])
  await w.getByLabel('Treść adnotacji 1').fill('studnia\nbez pokrywy')

  // Wymiar przyciąga się do punktów projektu odległych o 40 m.
  await page.waitForTimeout(300)
  await w.getByRole('button', { name: 'Wymiar' }).click()
  await click([C[0] - 60.8, C[1] - 29.2])
  await page.waitForTimeout(300)
  await click([C[0] - 19.2, C[1] - 30.8])
  await expect(w.getByLabel(/Treść adnotacji/)).toHaveCount(2)
  const notes = async () => (await app.project()).notes as { kind: string; at: number[][]; text: string }[]
  let list = await notes()
  expect(list.map((n) => n.kind)).toEqual(['text', 'dim'])
  expect(list[0].text).toBe('studnia\nbez pokrywy')
  expect(list[1].at).toEqual([[C[0] - 60, C[1] - 30], [C[0] - 20, C[1] - 30]])
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/adnotacje.png` })

  // Koniec opisu przeciągnięty o 10 m na wschód; Ctrl+Z go przywraca.
  const [from, to] = [await app.at(C, [C[0] - 40, C[1] + 40], 0.25), await app.at(C, [C[0] - 30, C[1] + 40], 0.25)]
  await page.mouse.move(...from)
  await page.mouse.down()
  await page.mouse.move(...to, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => Math.round((await notes())[0].at[1][0] - C[0])).toBe(-30)
  await page.locator('.map').focus()
  await page.keyboard.press('Control+z')
  await expect.poll(async () => Math.round((await notes())[0].at[1][0] - C[0])).toBe(-40)

  await app.reload()
  list = await notes()
  expect(list).toHaveLength(2)
  await app.tab('Adnotacje')
  await w.getByTitle('Usuń adnotację 1').click()
  await expect.poll(async () => (await notes()).length).toBe(1)

  // Bez adnotacji karta znika po przejściu na inną.
  await w.getByTitle('Usuń adnotację 1').click()
  await expect(page.getByRole('tab', { name: 'Adnotacje' })).toBeVisible()
  await app.tab('Projekt')
  await expect(page.getByRole('tab', { name: 'Adnotacje' })).toHaveCount(0)
})

test('okno adnotacji z zapisanego stanu przechodzi na kartę, obok karty edycji', async ({ app, page }) => {
  await app.open({ ui: { active: { kind: 'notes' }, bubbles: ['notes'] } }, App.view(...C, 0.25))
  await expect(page.getByRole('tab', { name: 'Adnotacje' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.bubble')).toHaveCount(0)
  await expect(page.locator('.notes')).toHaveCount(1)
  await app.loadLayer('dzialki.geojson')
  await page.locator('#ribbon-tab-map').click()
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Adnotacje' }).click()
  const [a, b] = [(await page.getByRole('tab', { name: 'Edycja' }).boundingBox())!, (await page.getByRole('tab', { name: 'Adnotacje' }).boundingBox())!]
  expect(Math.abs(a.y - b.y)).toBeLessThan(2)
  expect(a.x + a.width).toBeLessThanOrEqual(b.x + 1)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/karty.png` })
})
