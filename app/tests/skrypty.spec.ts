// Skrypty: przykłady, pytania, cofanie jednym krokiem, błędy z numerem wiersza i granice piaskownicy.
import { App, expect, test } from './app'

const VIEW = App.view(637240, 486760, 0.5, 2180)
async function start(app: App) {
  await app.tab('Analiza')
  await app.page.locator('#ribbon-panel').getByRole('button', { name: 'Skrypty', exact: true }).click()
  const s = app.page.locator('.scripts')
  await expect(s).toBeVisible()
  return s
}

test('numeracja z przykładu: pytania, nowe pole i jedno cofnięcie', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await app.loadLayer('dzialki.geojson')
  await expect(page.locator('strong.title')).toHaveText('dzialki.geojson')
  await app.classes() // skrypt widzi tylko warstwy już wczytane
  const s = await start(app)
  await s.getByLabel('Nowy skrypt').selectOption({ label: 'przykład: Numeracja obiektów' })
  await s.getByRole('button', { name: /^Uruchom/ }).click()
  await expect(s.locator('.ask')).toContainText('Którą warstwę ponumerować?')
  await s.getByRole('button', { name: 'Dalej' }).click()
  await s.getByLabel('Pierwszy numer').fill('100')
  await s.getByLabel('Pierwszy numer').press('Enter')
  await expect(s.getByRole('log')).toContainText(/Ponumerowano: \d+/)
  await expect(s.getByRole('log')).toContainText('Gotowe w')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/skrypt.png` })
  const table = page.locator('.tframe')
  await expect(table).toContainText('nr_kol')
  await expect(table.locator('tbody')).toContainText('100')

  // Jedno Ctrl+Z cofa wartości i pole razem.
  await page.locator('.map').focus()
  await page.keyboard.press('Control+z')
  await expect(table).not.toContainText('nr_kol')

  // Skrypt zostaje po ponownym uruchomieniu programu.
  await app.reload()
  const again = page.locator('.scripts')
  await expect(again.getByLabel('Skrypt', { exact: true }).locator('option')).toContainText(['Wybierz skrypt', 'Numeracja obiektów'])
})

test('polecenia: narzędzie, obiekty, punkty, nowa warstwa, plik i raport', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', points: [{ id: '1', x: 486700, y: 637200, h: 100, code: '' }] }, VIEW)
  await app.loadLayer('dzialki.geojson')
  await expect(page.locator('strong.title')).toHaveText('dzialki.geojson')
  await app.classes() // skrypt widzi tylko warstwy już wczytane
  const s = await start(app)
  await s.getByLabel('Nowy skrypt').selectOption('pusty')
  await s.getByLabel('Kod skryptu').fill(`
const w = await warstwa('dzialki')
const b = await narzedzie('bufor', { warstwa: w, odleglosc: 5 })
const [o] = await b.obiekty()
pisz('bufor', b.liczba === w.liczba, o.geometria.type.endsWith('Polygon'), (await w.pola()).length > 0)
const p = await dodajPunkty([{ nr: 'S1', x: 486710.5, y: '637210,25', kod: 'x' }])
pisz(p, (await punkty()).map((q) => q.nr).join())
const [[e, n]] = await przelicz([[637200, 486700]], 2180, 2178)
pisz(Math.round(e), Math.round(n), (await uklad()).epsg)
const nowa = await nowaWarstwa('kreska', [{ geometria: { type: 'LineString', coordinates: [[637200, 486700], [637250, 486700]] }, pola: { opis: 'źdźbło' } }])
const nr = await nowa.dodaj({ geometria: { type: 'LineString', coordinates: [[637200, 486710], [637250, 486710]] }, pola: { opis: 'druga' } })
await nowa.ustaw(nr, { opis: 'zmieniona' })
pisz((await nowa.obiekty({ geometria: false })).map((x) => x.pola.opis).join())
tabela([{ a: 1, b: 'x' }, { a: 2, b: null }])
await raport('Próba', { kolumny: ['A', 'B'], wiersze: [['x', 1], ['y', 2]] }, 'uwaga')
await zapiszPlik('wynik.csv', 'a;b')
`)
  await s.getByLabel('Kod skryptu').press('Control+Enter')
  await expect(s.locator('.ask')).toContainText('Skrypt chce zapisać plik wynik.csv', { timeout: 30_000 })
  const file = await app.save(() => s.getByRole('button', { name: 'Zapisz…' }).click())
  expect(file.bytes.toString()).toBe('a;b')
  const log = s.getByRole('log')
  await expect(log).toContainText('Gotowe w')
  await expect(log).toContainText('bufor true true true')
  await expect(log).toContainText('{"dodane":1,"zastapione":0} 1,S1')
  await expect(log).toContainText(/75\d{5} 578\d{4} 2180/)
  await expect(log).toContainText('źdźbło,zmieniona')
  await expect(log.locator('table')).toContainText('null')
  const project = await app.project()
  expect(project.points.find((q: { id: string }) => q.id === 'S1')).toMatchObject({ x: 486710.5, y: 637210.25, code: 'x' })
  expect(project.report.at(-1)).toMatchObject({ title: 'Próba', table: { head: ['A', 'B'], right: [false, true] }, notes: ['uwaga'] })
})

test('piaskownica: bez sieci i danych programu, błąd z numerem wiersza, przerwana pętla', async ({ app, page }) => {
  await app.open()
  const s = await start(app)
  await s.getByLabel('Nowy skrypt').selectOption('pusty')
  const code = s.getByLabel('Kod skryptu')
  const run = s.getByRole('button', { name: /^Uruchom/ })
  const log = s.getByRole('log')
  await code.fill(`
const proba = async (f) => { try { await f(); return 'OTWARTE' } catch (e) { return 'zamkniete' } }
pisz('siec', await proba(() => fetch('${new URL(page.url()).origin}/')))
pisz('modul', await proba(() => import('${new URL(page.url()).origin}/x.js')))
pisz('baza', await proba(() => new Promise((ok, no) => { const r = indexedDB.open('x'); r.onsuccess = ok; r.onerror = no })))
pisz('okno', typeof window, typeof document, typeof localStorage)
`)
  await run.click()
  await expect(log).toContainText('Gotowe w')
  await expect(log).toContainText('siec zamkniete')
  await expect(log).toContainText('modul zamkniete')
  await expect(log).toContainText('baza zamkniete')
  await expect(log).toContainText('okno undefined undefined undefined')

  await code.fill('const a = 1\n\nawait warstwa("nie ma takiej")')
  await run.click()
  await expect(log).toContainText('Nie ma warstwy nie ma takiej')
  await code.fill('const a = 1\n\nzle.wywolanie()')
  await run.click()
  await expect(log).toContainText(/Wiersz 3: ReferenceError/)
  await s.getByRole('button', { name: 'Pokaż wiersz 3' }).click()
  await expect(code).toBeFocused()

  await code.fill('while (true) {}')
  await run.click()
  await s.getByRole('button', { name: 'Zatrzymaj' }).click()
  await expect(log).toContainText('Zatrzymano.')
  await expect(run).toBeEnabled()
})
