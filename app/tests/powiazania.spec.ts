// Powiązania obiektów w GML (EGiB): rozwijanie, przejście i powrót, a w tabeli widok formularza.
import { expect, test } from './app'

async function parcel(app: import('./app').App) {
  const { page } = app
  await app.open()
  await app.loadLayer('egib-wypis.gml')
  await app.classes()
  await page.getByLabel('Klasa obiektów').selectOption('EGB_DzialkaEwidencyjna')
  await page.locator('.tframe tbody').getByText('10/1', { exact: true }).first().click()
  await app.layerTab('Obiekt')
  return page.locator('.picked')
}

test('właściciel działki: rozwinięcie w atrybucie, przejście do osoby i powrót', async ({ app, page }) => {
  page.setDefaultTimeout(5000)
  const panel = await parcel(app)
  // Atrybut pokazuje numer jednostki rejestrowej, a nie identyfikator odwołania.
  await panel.getByRole('button', { name: /^G5/ }).click()
  await expect(panel).toContainText('grupaRejestrowa')
  await expect(panel).toContainText('Nie ma w tym pliku: urn:pzgik:id:')
  await panel.getByRole('button', { name: /^Udziały we własności/ }).click()
  await panel.getByRole('button', { name: /^1\/2/ }).first().click()
  await panel.getByRole('button', { name: /^Przykładowa Anna/ }).click()
  await expect(panel).toContainText('00000000001')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/powiazania.png` })
  await panel.getByRole('button', { name: 'Przejdź do obiektu Przykładowa Anna' }).click()
  await expect(panel.locator('dl.card')).toContainText('Osoby fizyczne')
  await expect(page.getByLabel('Klasa obiektów')).toHaveValue('EGB_OsobaFizyczna')
  await expect(panel.getByRole('textbox', { name: /pierwszyCzlonNazwiska/ })).toHaveValue('Przykładowa')
  await panel.getByRole('button', { name: 'Wróć do: 10/1' }).click()
  await expect(panel.locator('dl.card')).toContainText('Działki')
  // Punkty graniczne jednym przyciskiem na mapie i w tabeli.
  await panel.getByRole('button', { name: /^Punkty graniczne/ }).click()
  await panel.getByRole('button', { name: 'Zaznacz wszystkie' }).click()
  await expect(page.locator('.picked h3')).toContainText('1 z 4')
})

test('tabela jako formularz: lista według kolumny, następny obiekt, zmiana atrybutu', async ({ app, page }) => {
  page.setDefaultTimeout(5000)
  await parcel(app)
  await page.getByRole('button', { name: /^Widok formularza/ }).click()
  const form = page.getByRole('region', { name: 'Atrybuty wybranego obiektu' })
  await expect(form.locator('header')).toContainText('10/1')
  await page.getByLabel('Lista według').selectOption('idDzialki')
  await expect(page.locator('.objects tbody')).toContainText('999999_9.0001.10/2')
  await form.getByRole('button', { name: 'Następny obiekt' }).click()
  await expect(form.locator('header')).toContainText('10/2')
  await expect(form.locator('header')).toContainText('2 z 2')
  await form.getByRole('textbox', { name: /poleEwidencyjne/ }).fill('0.1760')
  await form.getByRole('textbox', { name: /poleEwidencyjne/ }).press('Enter')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/formularz.png` })
  await page.getByRole('button', { name: /^Widok formularza/ }).click()
  await expect(page.locator('.tframe tbody')).toContainText('0.1760')
  // Ustawienie zostaje po ponownym otwarciu.
  await page.getByRole('button', { name: /^Widok formularza/ }).click()
  expect((await app.ui()).tableForm).toBe(true)
})
