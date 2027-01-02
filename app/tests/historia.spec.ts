// Zmiany w GML do przekazania: lista, odrzucenie zmiany i zapis z wersjami według rozporządzenia.
import { App, expect, test } from './app'

const height = (n: number) =>
  `<gml:featureMember><ges:GES_Rzedna gml:id="R${n}"><ges:idIIP><ges:GES_IdentyfikatorIIP><ges:lokalnyId>11111111-2222-3333-4444-55555555555${n}</ges:lokalnyId><ges:przestrzenNazw>PL.PZGiK.1234.GESUT</ges:przestrzenNazw><ges:wersjaId>2020-01-01T10:00:00</ges:wersjaId></ges:GES_IdentyfikatorIIP></ges:idIIP><ges:startObiekt>2020-01-01T10:00:00</ges:startObiekt><ges:startWersjaObiekt>2020-01-01T10:00:00</ges:startWersjaObiekt><ges:zrodlo>O</ges:zrodlo><ges:geometria><gml:Point gml:id="g${n}" srsName="urn:ogc:def:crs:EPSG::2178"><gml:pos>5788400.00 7500${800 + n * 20}.00</gml:pos></gml:Point></ges:geometria><ges:rzedna>10${n}.00</ges:rzedna></ges:GES_Rzedna></gml:featureMember>`
const FILE = `<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:ges="geodezyjnaEwidencjaSieciUzbrojeniaTerenu:1.0">${[1, 2, 3].map(height).join('\n')}</gml:FeatureCollection>`

test('zmieniony obiekt dostaje nową wersję, a usunięty datę końca', async ({ app, page }) => {
  await app.open({}, App.view(7500840, 5788400, 0.25))
  await page.getByLabel('GML 2021').check()
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'praca.gml', mimeType: 'application/gml+xml', buffer: Buffer.from(FILE) })
  await expect(page.locator('strong.title')).toHaveText('praca.gml')
  await app.layerTab('Kartowanie')
  const changes = page.getByRole('region', { name: 'Zmiany do przekazania' })
  await expect(changes).toContainText('nie zmieniono żadnego obiektu')

  // Wczytanie przybliża mapę do warstwy, więc obiekty wybieramy z tabeli.
  const pick = async (id: string) => {
    await page.getByRole('row').filter({ has: page.getByRole('cell', { name: id, exact: true }) }).getByRole('cell').first().click()
    await app.layerTab('Obiekt')
  }
  const value = page.getByRole('group', { name: 'rzedna', exact: true }).getByRole('textbox')
  await pick('R1')
  await expect(value).toHaveValue('101.00')
  await value.fill('111,5')
  await value.press('Tab')
  await pick('R2')
  await expect(value).toHaveValue('102.00')
  await value.fill('5')
  await value.press('Tab')
  await pick('R3')
  await expect(value).toHaveValue('103.00')
  await page.getByRole('button', { name: /^Usuń zaznaczone obiekty/ }).click()

  await app.layerTab('Kartowanie')
  await expect(changes.locator('details')).toHaveCount(2)
  await changes.getByText('Zmienione').click()
  await changes.getByText('Usunięte').click()
  await expect(changes.getByRole('button', { name: 'Odrzuć zmiany obiektu' })).toHaveCount(2)
  await changes.getByRole('button', { name: 'Odrzuć zmiany obiektu' }).nth(1).click()
  await expect(changes.getByRole('button', { name: 'Odrzuć zmiany obiektu' })).toHaveCount(1)
  // Przywrócenie usuniętego i cofnięcie tego przywrócenia.
  await changes.getByRole('button', { name: 'Przywróć obiekt' }).click()
  await expect(changes.getByText('Usunięte')).toHaveCount(0)
  await page.getByRole('button', { name: 'Cofnij', exact: true }).click()
  await expect(changes.getByText('Usunięte')).toBeVisible()
  await changes.getByText('Usunięte').click()
  await changes.getByLabel('Powód usunięcia').fill('nie istnieje w terenie')
  await changes.getByLabel('Powód usunięcia').press('Tab')
  await changes.getByLabel('Numer operatu').fill('P.1234.2026.7')

  const check = (text: string, total: number) => {
    expect(text.match(/<ges:GES_Rzedna /g)).toHaveLength(total)
    const one = (id: string) => text.match(new RegExp(`<ges:GES_Rzedna gml:id="${id}".*?</ges:GES_Rzedna>`, 's'))![0]
    const field = (x: string, name: string) => x.match(new RegExp(`<ges:${name}>([^<]*)<`))?.[1]
    const [now, was, gone] = [one('R1'), one('R1_do_[^"]*'), one('R3')]
    expect(field(now, 'rzedna')).toBe('111.5')
    expect(field(was, 'rzedna')).toBe('101.00')
    expect(field(now, 'startWersjaObiekt')).toBe(field(was, 'koniecWersjaObiekt'))
    expect(field(now, 'startObiekt')).toBe('2020-01-01T10:00:00')
    expect(field(now, 'numerOperatu')).toBe('P.1234.2026.7')
    expect(field(was, 'koniecObiekt')).toBeUndefined()
    expect(field(gone, 'koniecObiekt')).toBe(field(gone, 'koniecWersjaObiekt'))
  }
  const whole = await app.save(() => changes.getByRole('button', { name: 'Cały plik z historią' }).click())
  expect(whole.name).toBe('praca_historia.gml')
  check(whole.bytes.toString(), 4)
  const only = await app.save(() => changes.getByRole('button', { name: 'Same zmiany' }).click())
  expect(only.name).toBe('praca_zmiany.gml')
  check(only.bytes.toString(), 3)
  expect(only.bytes.toString()).not.toContain('gml:id="R2"')
  const csv = (await app.save(() => changes.getByRole('button', { name: 'Wykaz zmian' }).click())).bytes.toString()
  expect(csv).toContain('"zmieniony";"GES_Rzedna";"R1"')
  expect(csv).toMatch(/"usunięty";"GES_Rzedna";"R3";.*"nie istnieje w terenie"/)
  await page.screenshot({ path: '../target/historia.png' })

  // Po ponownym uruchomieniu zmiany są te same.
  await app.reload()
  await app.openLayer('praca.gml')
  await app.layerTab('Kartowanie')
  await expect(changes.locator('details')).toHaveCount(2)
  await expect(changes.getByLabel('Numer operatu')).toHaveValue('P.1234.2026.7')
})
