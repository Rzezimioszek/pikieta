// Wykaz zmian danych ewidencyjnych: dwa pliki EGiB i ta sama warstwa przed zmianą i po niej.
import { readFileSync } from 'node:fs'
import { App, expect, file, test } from './app'

const EGIB = readFileSync(file('egib.gml'), 'utf8')

async function add(app: App, name: string, text: string) {
  await app.tab('Projekt')
  const chooser = app.page.waitForEvent('filechooser')
  await app.page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name, mimeType: 'application/gml+xml', buffer: Buffer.from(text) })
  await expect(app.page.locator('strong.title')).toHaveText(name)
}
const task = async (app: App) => {
  await app.page.keyboard.press('Control+k')
  await app.page.getByLabel('Szukaj zadania').fill('klasouzytki')
  await app.page.keyboard.press('Enter')
  return app.page.locator('.tool')
}

test('dwa pliki: zmiana numeru, księgi i użytków, raport i zaznaczenie', async ({ app, page }) => {
  await app.open()
  await add(app, 'stary.gml', EGIB)
  const next = EGIB.replace('>999999_9.0101.12/1<', '>999999_9.0101.12/7<').replace('TE1S/00012345/6', 'TE1S/00099999/9').replace('<egb:OFU>B</egb:OFU>', '<egb:OFU>Bi</egb:OFU>')
  expect(next).not.toBe(EGIB)
  await add(app, 'nowy.gml', next)
  const tool = await task(app)
  await tool.getByLabel('Stan dotychczasowy').selectOption({ label: 'stary.gml' })
  await tool.getByLabel('Stan nowy').selectOption({ label: 'nowy.gml' })
  await tool.getByRole('button', { name: 'Porównaj' }).click()
  await expect(tool.getByRole('status')).toContainText('zmiana numeru: 1')
  await expect(tool.getByText('999999_9.0101.12/1', { exact: true })).toBeVisible()
  await expect(tool.getByText('999999_9.0101.12/7', { exact: true })).toBeVisible()
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/wykaz.png` })
  await tool.getByRole('button', { name: 'Zaznacz na mapie' }).click()
  await tool.getByRole('button', { name: 'Zapisz w raporcie' }).click()
  const row = (await app.project()).report[0].table.rows[0]
  expect(row.slice(0, 3)).toEqual(['1. zmiana numeru', '999999_9.0101.12/1', 'TE1S/00012345/6'])
  expect(row).toContain('TE1S/00099999/9')
  expect(row).toContain('Bi')
})

test('jedna warstwa: stan z pliku i po edycji atrybutu', async ({ app, page }) => {
  await app.open()
  await add(app, 'egib.gml', EGIB)
  const tool = await task(app)
  await tool.getByRole('button', { name: 'Porównaj' }).click()
  await expect(tool.getByText('Nie ma zmian.')).toBeVisible()
  await tool.getByRole('button', { name: 'Zwiń do bąbelka' }).click()

  await page.getByLabel('Klasa obiektów').selectOption('EGB_DzialkaEwidencyjna')
  await page.getByTitle('Tryb edycji atrybutów').click()
  const kw = page.getByLabel(/^numerKW, wiersz 1$/)
  await kw.fill('TE1S/00055555/5')
  await kw.press('Enter')
  await page.locator('.bubble').click()
  await tool.getByRole('button', { name: 'Porównaj' }).click()
  await expect(tool.getByRole('status')).toContainText('zmiana danych: 1')
  await expect(tool.getByText('1. zmiana danych: księga wieczysta')).toBeVisible()
  await expect(tool.getByText('TE1S/00055555/5')).toBeVisible()
})
