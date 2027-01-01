// Kontrola pliku GML przed oddaniem: łuki, rzędne GESUT bez obiektu i pole zabudowy, z cofaniem i odtworzeniem.
import { readFileSync } from 'node:fs'
import { expect, test, App } from './app'

const SOURCE = readFileSync(new URL('./data/formats/kontrola.gml', import.meta.url), 'utf8')

test('łuki, rzędna bez obiektu i pole zabudowy: poprawienie, cofnięcie, przeładowanie', async ({ app, page }) => {
  const box = page.getByRole('region', { name: 'Kontrola przed oddaniem pliku' })
  const xml = async () => {
    await page.getByRole('tab', { name: 'Warstwa', exact: true }).click()
    const out = (await app.save(() => page.getByRole('button', { name: 'Eksportuj GML' }).click())).bytes.toString('utf8')
    await page.getByRole('tab', { name: /Kontrola/ }).click()
    return out
  }
  await app.open({}, App.view(7501225, 5789210))
  await app.loadLayer('kontrola.gml')
  await page.getByRole('tab', { name: /Kontrola/ }).click()
  await box.getByRole('button', { name: 'Sprawdź plik' }).click()
  await expect(box).toContainText('4 uwag')
  await expect(box).toContainText('Łuki: 1, okręgi: 1.')
  // Rzędna terenu BDOT500 nie jest rzędną bez obiektu.
  await expect(box).toContainText('Rzędne bez obiektu 1 z 2')
  await expect(box).toContainText('90 m², kontur 100 m²')
  await expect(box.getByLabel(/Obiekt dla rzędnej/).locator('option')).toHaveText([/1,66 m/, /9,49 m/])

  await box.getByRole('button', { name: 'Powiąż' }).click()
  await expect(box).not.toContainText('Rzędne bez obiektu')
  await box.getByRole('button', { name: 'Wpisz 100' }).click()
  await expect(box).not.toContainText('Pole powierzchni zabudowy')
  await box.getByRole('button', { name: 'Zamień wszystkie na łamane' }).click()
  await expect(box).toContainText('bez uwag')
  const fixed = await xml()
  expect(fixed).not.toMatch(/<gml:(Arc|Circle)/)
  expect(fixed).toContain('<ges:rzednaObiektu xlink:href="r2"></ges:rzednaObiektu>')
  expect(fixed).toContain('<egb:powZabudowy uom="m2">100</egb:powZabudowy>')
  // Punkt pomierzony na łuku zostaje wierzchołkiem.
  expect(fixed).toContain(' 5789230.00 7501210.00 ')

  await app.reload()
  await app.openLayer('kontrola.gml')
  expect(await xml()).toBe(fixed)
})

test('cofnięcie przywraca plik znak w znak', async ({ app, page }) => {
  const box = page.getByRole('region', { name: 'Kontrola przed oddaniem pliku' })
  const undo = page.getByRole('button', { name: 'Cofnij' }).first()
  await app.open({}, App.view(7501225, 5789210))
  await app.loadLayer('kontrola.gml')
  await page.getByRole('tab', { name: /Kontrola/ }).click()
  await box.getByRole('button', { name: 'Sprawdź plik' }).click()
  await box.getByRole('button', { name: 'Zamień', exact: true }).first().click()
  await expect(box).toContainText('Łuki: 1, okręgi: 0.')
  await box.getByRole('button', { name: 'Zamień', exact: true }).click()
  await expect(box).not.toContainText('Łuki i okręgi')
  await box.getByRole('button', { name: 'Powiąż' }).click()
  await expect(box).toContainText('1 uwag')
  for (const left of ['2 uwag', '3 uwag', '4 uwag']) {
    await undo.click()
    await expect(box).toContainText(left)
  }
  await page.getByRole('tab', { name: 'Warstwa', exact: true }).click()
  const out = (await app.save(() => page.getByRole('button', { name: 'Eksportuj GML' }).click())).bytes.toString('utf8')
  expect(out).toBe(SOURCE)
})

test('zły zakres odchyłki blokuje zamianę', async ({ app, page }) => {
  const box = page.getByRole('region', { name: 'Kontrola przed oddaniem pliku' })
  await app.open({}, App.view(7501225, 5789210))
  await app.loadLayer('kontrola.gml')
  await page.getByRole('tab', { name: /Kontrola/ }).click()
  await box.getByRole('button', { name: 'Sprawdź plik' }).click()
  await box.getByLabel('odchyłka').fill('0')
  await expect(box.getByRole('button', { name: 'Zamień wszystkie na łamane' })).toBeDisabled()
})
