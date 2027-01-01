// Adresy z tabeli: kolumny, zapytania, ocena odpowiedzi i okno z poprawkami.
import { expect, test } from './app'
import { addressOf, candidates, guessColumns, judge, parseAddress, queries, splitRows } from '../src/lib/pl/addresses'

type R = { city: string; street?: string; number?: string; code?: string; unit?: [string, string, string]; x: number; y: number }
const answer = (...r: R[]) =>
  JSON.stringify({ type: 'address', results: r.length ? Object.fromEntries(r.map((o, i) => [i + 1, { city: o.city, street: o.street ?? null, number: o.number ?? null, code: o.code ?? null, jednostka: o.unit ? `{Polska,${o.unit.join(',')}}` : null, x: String(o.x), y: String(o.y), accuracy: '1' }])) : null })
const empty = { city: '', street: '', number: '', code: '', commune: '' }

test('adres w jednej komórce: różne zapisy', () => {
  const radzymin = { city: 'Radzymin', street: 'ul. Długa', number: '5', code: '05-250' }
  expect(parseAddress('ul. Długa 5, 05-250 Radzymin')).toMatchObject(radzymin)
  expect(parseAddress('05-250 Radzymin ul. Długa 5')).toMatchObject(radzymin)
  expect(parseAddress('Radzymin, Długa 5A m. 12')).toMatchObject({ city: 'Radzymin', street: 'Długa', number: '5A' })
  expect(parseAddress('Dąbrowa 12')).toMatchObject({ city: 'Dąbrowa', street: '', number: '12' })
  expect(parseAddress('Łódź, Piotrkowska 104 a')).toMatchObject({ city: 'Łódź', street: 'Piotrkowska', number: '104a' })
  expect(queries({ ...empty, city: 'Warszawa', street: 'ul. Marszałkowska', number: '10/16' }).map((q) => q.text)).toEqual(['Warszawa, Marszałkowska 10/16', 'Warszawa, Marszałkowska 10', 'Warszawa, Marszałkowska'])
  expect(queries({ ...empty, city: 'Dąbrowa', street: 'Dąbrowa', number: '3' }).map((q) => q.text)).toEqual(['Dąbrowa 3'])
  expect(queries({ ...empty, street: 'Długa', number: '3' })).toEqual([])
})

test('podział tabeli i rozpoznanie kolumn', () => {
  const t = splitRows('Nazwa;Miejscowość;Ulica;Nr domu;Kod pocztowy;Gmina\n"A; B";Radzymin;Długa;5;05-250;Radzymin\n')
  expect(t[1][0]).toBe('A; B')
  const g = guessColumns(t)
  expect(g).toEqual({ header: true, columns: { city: 1, street: 2, number: 3, code: 4, commune: 5 } })
  expect(addressOf(t[1], g.columns)).toEqual({ city: 'Radzymin', street: 'Długa', number: '5', code: '05-250', commune: 'Radzymin' })
  // Przecinek jest częścią adresu, a nie separatorem.
  const one = splitRows('Radzymin, Długa 5\nDąbrowa 12\n')
  expect(one).toEqual([['Radzymin, Długa 5'], ['Dąbrowa 12']])
  expect(guessColumns(one)).toEqual({ header: false, columns: { whole: 0 } })
  expect(splitRows('a,b\r\n"x, y",2\r\n')).toEqual([['a', 'b'], ['x, y', '2']])
})

test('ocena: dopasowanie, kilka miejscowości, podobna ulica', () => {
  const a = { ...empty, city: 'Kraków', street: 'ul. Floriańska', number: '15' }
  const both = candidates(answer({ city: 'Kraków', street: 'Ariańska', number: '15', x: 1, y: 1 }, { city: 'Kraków', street: 'Floriańska', number: '15', x: 900, y: 900 }))
  expect(judge(a, both)).toMatchObject({ state: 'found', list: [{ street: 'Floriańska' }, { street: 'Ariańska' }] })
  expect(judge(a, both.slice(0, 1)).state).toBe('check')
  // „Plac Kościuszki” to w rejestrze „Tadeusza Kościuszki”.
  expect(judge({ ...empty, city: 'Radzymin', street: 'Plac Kościuszki', number: '2' }, candidates(answer({ city: 'Radzymin', street: 'Tadeusza Kościuszki', number: '2', x: 1, y: 1 }))).state).toBe('found')
  const villages = candidates(answer({ city: 'Dąbrowa', number: '12', code: '07-120', unit: ['mazowieckie', 'węgrowski', 'Korytnica'], x: 1, y: 1 }, { city: 'Dąbrowa', number: '12', code: '97-352', unit: ['łódzkie', 'piotrkowski', '"Łęki Szlacheckie"'], x: 9000, y: 1 }))
  const d = { ...empty, city: 'Dąbrowa', number: '12' }
  expect(judge(d, villages).state).toBe('many')
  expect(judge({ ...d, code: '97-352' }, villages)).toMatchObject({ state: 'found', list: [{ code: '97-352' }, {}] })
  expect(judge({ ...d, commune: 'Łęki Szlacheckie' }, villages)).toMatchObject({ state: 'found', list: [{ code: '97-352' }, {}] })
  // Jedyna taka wieś, ale kod z tabeli jest z innej części kraju.
  expect(judge({ ...d, code: '30-001' }, villages.slice(0, 1)).state).toBe('check')
  expect(judge(d, []).state).toBe('none')
})

test('okno: postęp, poprawki, warstwa z kolumnami tabeli i reszta do pliku', async ({ app, page }) => {
  const asked: string[] = []
  await page.route(/services\.gugik\.gov\.pl\/uug/, (route) => {
    const q = new URL(route.request().url()).searchParams.get('address')!
    asked.push(q)
    const r: R[] =
      q === 'Radzymin, Długa 5' ? [{ city: 'Radzymin', street: 'Długa', number: '5', x: 648419, y: 507961 }]
      : q === 'Dąbrowa 12' ? [{ city: 'Dąbrowa', number: '12', code: '07-120', x: 689751, y: 504861 }, { city: 'Dąbrowa', number: '12', code: '97-352', x: 558579, y: 380000 }]
      : q === 'Radzymin, Krótka' ? [{ city: 'Radzymin', street: 'Krótka', x: 648500, y: 508000 }]
      : q === 'Radzymin, Lipowa 7' ? [{ city: 'Radzymin', street: 'Lipowa', number: '7', x: 648600, y: 508100 }]
      : []
    return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: answer(...r) })
  })
  await app.open()
  await app.tab('Usługi sieciowe')
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Adresy z tabeli' }).click()
  const csv = 'Klient;Miejscowość;Ulica;Nr\nA;Radzymin;Długa;5\nB;Dąbrowa;;12\nC;Radzymin;Krótka;99\nD;Radzymin;Lipow;7\nE;Nigdzie;;1\n'
  await (await chooser).setFiles({ name: 'klienci.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  const d = page.getByRole('dialog', { name: 'Adresy z tabeli: klienci.csv' })
  await expect(d.getByText('Radzymin, Długa 5 · Dąbrowa 12', { exact: false })).toBeVisible()
  await d.getByRole('button', { name: 'Szukaj adresów (5)' }).click()
  await expect(d.getByRole('status')).toHaveText('Sprawdzone: 5 z 5. Z położeniem: 1.')
  // Do usługi idą same adresy.
  expect(asked.join()).not.toMatch(/Klient|\bA\b/)
  await expect(d.getByRole('listitem')).toHaveCount(4)
  await d.getByLabel('Miejsce dla Dąbrowa 12').selectOption('1')
  await d.getByLabel('Miejsce dla Radzymin, Krótka 99').selectOption('0')
  const wrong = d.getByRole('listitem').nth(2)
  await wrong.getByLabel('Szukany adres').fill('Radzymin, Lipowa 7')
  await wrong.getByRole('button', { name: 'Szukaj ponownie' }).click()
  await expect(d.getByRole('status')).toHaveText('Sprawdzone: 5 z 5. Z położeniem: 4.')
  await page.screenshot({ path: '../target/adresy.png' })
  const rest = await app.save(() => d.getByRole('button', { name: 'Zapisz resztę (CSV)' }).click())
  expect(rest.bytes.toString('utf8')).toBe('\ufeffKlient;Miejscowość;Ulica;Nr;powód\r\nE;Nigdzie;;1;nie znaleziono\r\n')
  await d.getByRole('button', { name: 'Dodaj do mapy (4)' }).click()
  await app.openLayer('Adresy: klienci')
  await expect(page.getByRole('row').filter({ hasText: 'środek ulicy' })).toContainText('Krótka')
  await expect(page.getByRole('row').filter({ hasText: 'wskazany ręcznie' })).toHaveCount(2)
  await expect(page.getByRole('row').filter({ hasText: 'automatycznie' })).toContainText('Radzymin, Długa 5')
})
